import { Redis } from "@upstash/redis";

/**
 * Shared Upstash Redis access for the gateway (S13).
 *
 * - The client is created lazily from UPSTASH_REDIS_REST_URL and
 *   UPSTASH_REDIS_REST_TOKEN. If either is missing/blank, Redis is disabled
 *   and the gateway behaves as it did before S13 (rate limit and key cache off).
 * - Every Redis request has a short timeout and no SDK retries.
 * - A per-process circuit breaker skips Redis for 30 s after an error or
 *   timeout, so an outage never adds a timeout wait to every request.
 * - Logs only contain fixed safe categories, never a URL, token or Redis key.
 */

export const DEFAULT_REDIS_KEY_PREFIX = "gw:";
export const REDIS_TIMEOUT_MS = 500;
export const REDIS_BREAKER_OPEN_MS = 30_000;

export type RedisErrorCategory =
  | "timeout"
  | "network"
  | "auth"
  | "config"
  | "unknown";

export type RedisCallResult<T> =
  | { ok: true; value: T }
  | { ok: false; category: RedisErrorCategory | "not_configured" | "breaker_open"; attempted: boolean };

export type CircuitBreaker = {
  canAttempt(): boolean;
  isOpen(): boolean;
  openUntil(): number;
  recordSuccess(): void;
  recordFailure(category: RedisErrorCategory): void;
};

type ErrorRecord = Record<string, unknown>;

const TIMEOUT_CODES = new Set([
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "ECONNABORTED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_ABORTED",
]);

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "EAI_AGAIN",
  "UND_ERR_CLOSED",
  "UND_ERR_DESTROYED",
  "UND_ERR_SOCKET",
]);

const TIMEOUT_NAMES = new Set([
  "TimeoutError",
  "AbortError",
  "ConnectTimeoutError",
  "HeadersTimeoutError",
  "BodyTimeoutError",
]);

function errorChain(error: unknown): ErrorRecord[] {
  const chain: ErrorRecord[] = [];
  const seen = new Set<object>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && chain.length < 6) {
    const current = queue.shift();
    if (typeof current !== "object" || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    const record = current as ErrorRecord;
    chain.push(record);
    if (record.cause !== undefined) {
      queue.push(record.cause);
    }
    if (record.sourceError !== undefined) {
      queue.push(record.sourceError);
    }
  }

  return chain;
}

/**
 * Classify a Redis failure into a fixed safe category. The original error
 * message is never returned or logged because it can contain URLs, tokens or
 * Redis key names.
 */
export function describeRedisError(error: unknown): RedisErrorCategory {
  const chain = errorChain(error);

  for (const node of chain) {
    const name = typeof node.name === "string" ? node.name : "";
    if (TIMEOUT_NAMES.has(name)) {
      return "timeout";
    }
    const code =
      typeof node.code === "string" ? node.code.trim().toUpperCase() : "";
    if (TIMEOUT_CODES.has(code)) {
      return "timeout";
    }
  }

  for (const node of chain) {
    const code =
      typeof node.code === "string" ? node.code.trim().toUpperCase() : "";
    if (NETWORK_CODES.has(code)) {
      return "network";
    }
  }

  for (const node of chain) {
    const message = typeof node.message === "string" ? node.message : "";
    if (/timeout|timed out|time out/i.test(message)) {
      return "timeout";
    }
    if (/unauthorized|wrongpass|\bnoauth\b|invalid.*token/i.test(message)) {
      return "auth";
    }
    if (
      /\burl\b.*invalid|invalid.*\burl\b|UrlError|redis client was initialized without/i.test(
        message,
      )
    ) {
      return "config";
    }
    if (
      /fetch failed|socket hang up|econnrefused|econnreset|enotfound|getaddrinfo|connection (?:reset|refused|closed)/i.test(
        message,
      )
    ) {
      return "network";
    }
  }

  return "unknown";
}

/**
 * Create an in-memory circuit breaker with an injectable clock (for unit
 * tests). It opens on a Redis failure for `openMs` (30 s by default), skips
 * Redis while open, and allows one trial after the period expires. `onOpen`
 * fires at most once per open period.
 */
export function createCircuitBreaker(
  options: {
    now?: () => number;
    openMs?: number;
    onOpen?: (category: RedisErrorCategory) => void;
  } = {},
): CircuitBreaker {
  const now = options.now ?? Date.now;
  const openMs = options.openMs ?? REDIS_BREAKER_OPEN_MS;
  let openUntilMs = 0;

  const isOpen = () => openUntilMs > 0 && now() < openUntilMs;

  return {
    canAttempt() {
      return !isOpen();
    },
    isOpen,
    openUntil() {
      return openUntilMs;
    },
    recordSuccess() {
      // A success only closes the breaker when it is not inside an open
      // period (or after a half-open trial succeeded).
      if (!isOpen()) {
        openUntilMs = 0;
      }
    },
    recordFailure(category) {
      const current = now();
      const alreadyOpen = openUntilMs > current;
      openUntilMs = current + openMs;
      if (!alreadyOpen) {
        options.onOpen?.(category);
      }
    },
  };
}

const defaultBreaker = createCircuitBreaker({
  onOpen: (category) => {
    console.error(`[gateway] rate limit unavailable (${category})`);
  },
});

export function isRedisBreakerOpen(): boolean {
  return defaultBreaker.isOpen();
}

/** End instant of the current breaker-open period (for once-per-period logs). */
export function getRedisBreakerOpenUntil(): number {
  return defaultBreaker.openUntil();
}

export function markRedisFailure(category: RedisErrorCategory): void {
  defaultBreaker.recordFailure(category);
}

/**
 * Return the Redis key prefix for this process. The application default is
 * `gw:`; tests may set GATEWAY_REDIS_PREFIX to a per-run prefix such as
 * `gw:test_s13_<runId>:`. Invalid values fall back to the application prefix.
 */
export function getRedisKeyPrefix(): string {
  const value = process.env.GATEWAY_REDIS_PREFIX?.trim();
  if (
    value &&
    value !== DEFAULT_REDIS_KEY_PREFIX &&
    value.startsWith("gw:") &&
    value.endsWith(":") &&
    /^gw:[A-Za-z0-9_:-]+:$/.test(value)
  ) {
    return value;
  }
  return DEFAULT_REDIS_KEY_PREFIX;
}

let cachedClient: Redis | null | undefined;
let clientConfigFailed = false;
let unconfiguredLogged = false;

function logUnconfiguredOnce(): void {
  if (unconfiguredLogged) {
    return;
  }
  unconfiguredLogged = true;
  console.warn("[gateway] rate limit unavailable (not_configured)");
}

/**
 * Lazily return the shared Redis client. Returns null when either env var is
 * unset/blank (rate limiting and the key cache are off) or when client
 * configuration is invalid. The missing-config warning is logged once per
 * process.
 */
export function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (!url || !token) {
    logUnconfiguredOnce();
    return null;
  }

  if (cachedClient !== undefined) {
    return cachedClient;
  }
  if (clientConfigFailed) {
    return null;
  }

  try {
    cachedClient = new Redis({
      url,
      token,
      retry: false,
      enableTelemetry: false,
      signal: () => AbortSignal.timeout(REDIS_TIMEOUT_MS),
    });
    return cachedClient;
  } catch (error) {
    clientConfigFailed = true;
    cachedClient = null;
    const category = describeRedisError(error);
    console.error(`[gateway] rate limit unavailable (${category})`);
    return null;
  }
}

/**
 * Run one Redis operation behind the breaker and timeout.
 *
 * Failures never throw: the caller gets `{ ok: false }` and must fail open.
 * With `retryOnce`, the operation itself is attempted a second time before the
 * breaker opens/logs (used for cache invalidation on revoke).
 */
export async function callRedis<T>(
  operation: (redis: Redis) => Promise<T>,
  options: { retryOnce?: boolean } = {},
): Promise<RedisCallResult<T>> {
  const redis = getRedis();
  if (!redis) {
    return { ok: false, category: "not_configured", attempted: false };
  }

  if (!defaultBreaker.canAttempt()) {
    return { ok: false, category: "breaker_open", attempted: false };
  }

  try {
    let value: T;
    try {
      value = await operation(redis);
    } catch (firstError) {
      if (!options.retryOnce) {
        throw firstError;
      }
      value = await operation(redis);
    }

    defaultBreaker.recordSuccess();
    return { ok: true, value };
  } catch (error) {
    const category = describeRedisError(error);
    defaultBreaker.recordFailure(category);
    return { ok: false, category, attempted: true };
  }
}
