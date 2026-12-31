import { Ratelimit } from "@upstash/ratelimit";
import type { Redis } from "@upstash/redis";
import {
  callRedis,
  getRedis,
  getRedisKeyPrefix,
  REDIS_TIMEOUT_MS,
} from "@/lib/redis";

/**
 * Per-key sliding-window rate limit (S13, GW-03).
 *
 * Each API key is limited to its own `rpm_limit` requests per 60 s (default 60
 * when NULL). One @upstash/ratelimit instance is kept per limit value so keys
 * with different limits never share a limiter's configured cap. Redis failures
 * fail open: the request is allowed and the breaker logs once.
 */

export const RATE_LIMIT_WINDOW = "60 s";
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_DEFAULT_RPM = 60;
export const RATE_LIMIT_ERROR_TYPE = "requests";
export const RATE_LIMIT_ERROR_CODE = "rate_limit_exceeded";

export type RateLimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      limit: number;
      remaining: number;
      reset: number;
    };

export function normalizeRpmLimit(value: number | null | undefined): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0
    ? value
    : RATE_LIMIT_DEFAULT_RPM;
}

/** Whole seconds until reset, always at least 1. */
export function retryAfterSeconds(
  resetMs: number,
  nowMs: number = Date.now(),
): number {
  if (!Number.isFinite(resetMs)) {
    return 1;
  }
  return Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
}

const limiters = new Map<string, Ratelimit>();

function getLimiter(redis: Redis, limit: number): Ratelimit {
  const prefix = `${getRedisKeyPrefix()}rl`;
  const cacheKey = `${prefix}:${limit}`;
  const existing = limiters.get(cacheKey);
  if (existing) {
    return existing;
  }

  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(limit, RATE_LIMIT_WINDOW),
    prefix,
    timeout: REDIS_TIMEOUT_MS,
    ephemeralCache: false,
    analytics: false,
    enableProtection: false,
  });
  limiters.set(cacheKey, limiter);
  return limiter;
}

export async function checkRateLimit(input: {
  keyId: string;
  rpmLimit: number | null;
}): Promise<RateLimitDecision> {
  const limit = normalizeRpmLimit(input.rpmLimit);

  // getRedis logs the missing-config warning once; callRedis skips Redis while
  // the breaker is open.
  if (!getRedis()) {
    return { allowed: true };
  }

  const result = await callRedis(async (redis) => {
    const limiter = getLimiter(redis, limit);
    const response = await limiter.limit(input.keyId);
    if (response.reason === "timeout") {
      const error = new Error("Redis rate limit timeout");
      error.name = "TimeoutError";
      throw error;
    }
    return response;
  });

  if (!result.ok) {
    // Fail open when Redis is unavailable, the breaker is open or timed out.
    return { allowed: true };
  }

  if (result.value.success) {
    return { allowed: true };
  }

  return {
    allowed: false,
    limit: result.value.limit > 0 ? result.value.limit : limit,
    remaining: Math.max(0, result.value.remaining),
    reset: result.value.reset,
  };
}
