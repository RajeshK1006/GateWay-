import { findApiKeyByHash, type ApiKeyLookupRecord } from "@/lib/db/api-keys";
import { getCachedApiKey, setCachedApiKey } from "@/lib/gateway/key-cache";

/**
 * Gateway key lookup with the 60 s Redis cache.
 *
 * - Cache hit: use the cached ownership/limit/revoked fields.
 * - Cache miss or Redis unavailable: query Postgres with withDbRetry, then
 *   write the found record to the cache (skipped automatically while Redis is
 *   unavailable). Unknown keys are not cached.
 */
export async function findGatewayApiKeyByHash(
  hash: string,
): Promise<ApiKeyLookupRecord | null> {
  const cached = await getCachedApiKey(hash);
  if (cached) {
    return {
      keyId: cached.keyId,
      orgId: cached.orgId,
      teamId: cached.teamId,
      rpmLimit: cached.rpmLimit,
      revoked: cached.revoked,
    };
  }

  const record = await findApiKeyByHash(hash);
  if (record) {
    await setCachedApiKey(hash, record);
  }
  return record;
}
