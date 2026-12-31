import { callRedis, getRedisKeyPrefix } from "@/lib/redis";

/**
 * 60 s API key lookup cache (S13).
 *
 * Redis key: `<prefix>key:<sha256 hex hash>` (never the raw API key).
 * Value: only the fields the gateway needs:
 * `{ keyId, orgId, teamId, rpmLimit, revoked }`.
 * Unknown keys (misses) are never cached, so a newly created key works on its
 * first request.
 */

export const KEY_CACHE_TTL_SECONDS = 60;

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

export type CachedApiKey = {
  keyId: string;
  orgId: string | null;
  teamId: string | null;
  rpmLimit: number | null;
  revoked: boolean;
};

export function buildKeyCacheKey(
  hash: string,
  prefix: string = getRedisKeyPrefix(),
): string {
  if (!SHA256_HEX_PATTERN.test(hash)) {
    throw new Error("Key cache key requires a sha256 hex hash.");
  }
  return `${prefix}key:${hash}`;
}

/** Build the exact cache value shape, dropping anything else (no secrets). */
export function toCachedKeyValue(record: CachedApiKey): CachedApiKey {
  return {
    keyId: record.keyId,
    orgId: record.orgId,
    teamId: record.teamId,
    rpmLimit: record.rpmLimit,
    revoked: record.revoked,
  };
}

/** Validate a cached value read from Redis; returns only known safe fields. */
export function parseCachedKeyValue(raw: unknown): CachedApiKey | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (typeof record.keyId !== "string" || record.keyId.length === 0) {
    return null;
  }
  if (!(record.orgId === null || typeof record.orgId === "string")) {
    return null;
  }
  if (!(record.teamId === null || typeof record.teamId === "string")) {
    return null;
  }
  if (
    !(
      record.rpmLimit === null ||
      (typeof record.rpmLimit === "number" && Number.isFinite(record.rpmLimit))
    )
  ) {
    return null;
  }
  if (typeof record.revoked !== "boolean") {
    return null;
  }

  return {
    keyId: record.keyId,
    orgId: record.orgId,
    teamId: record.teamId,
    rpmLimit: record.rpmLimit,
    revoked: record.revoked,
  };
}

export async function getCachedApiKey(hash: string): Promise<CachedApiKey | null> {
  let cacheKey: string;
  try {
    cacheKey = buildKeyCacheKey(hash);
  } catch {
    return null;
  }

  const result = await callRedis((redis) => redis.get(cacheKey));
  if (!result.ok) {
    return null;
  }

  return parseCachedKeyValue(result.value);
}

export async function setCachedApiKey(
  hash: string,
  record: CachedApiKey,
): Promise<void> {
  let cacheKey: string;
  try {
    cacheKey = buildKeyCacheKey(hash);
  } catch {
    return;
  }

  const value = toCachedKeyValue(record);
  await callRedis((redis) =>
    redis.set(cacheKey, value, { ex: KEY_CACHE_TTL_SECONDS }),
  );
}

/**
 * Delete the cache entry for a revoked key's hash. Retries the delete once.
 * Never throws and never logs the hash or key: a failed delete is logged with
 * a fixed safe category only, and the revoke still succeeds (the 60 s TTL
 * limits staleness to at most 60 seconds).
 */
export async function deleteCachedApiKeyByHash(hash: string): Promise<void> {
  let cacheKey: string;
  try {
    cacheKey = buildKeyCacheKey(hash);
  } catch {
    return;
  }

  try {
    const result = await callRedis((redis) => redis.del(cacheKey), {
      retryOnce: true,
    });
    if (!result.ok && result.attempted) {
      console.error(
        `[gateway] key cache invalidation failed (${result.category})`,
      );
    }
  } catch {
    // Never let cache invalidation affect the revoke response.
  }
}
