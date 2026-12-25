import { createHash, randomBytes } from "node:crypto";

export const API_KEY_PREFIX = "gw_live_";
export const API_KEY_PREFIX_LENGTH = 12;
export const API_KEY_BODY_LENGTH = 43;

export type GeneratedApiKey = {
  key: string;
  hash: string;
  prefix: string;
};

/**
 * Hash an API key with sha256 as lowercase hex.
 *
 * The key has high entropy (32 random bytes), so no salt is needed. Shared
 * with the gateway key lookup in S9.
 */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Generate a new gateway API key, its stored sha256 hash and its display
 * prefix. The full key is returned only to the caller; it is never logged.
 */
export function generateApiKey(): GeneratedApiKey {
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return {
    key,
    hash: hashApiKey(key),
    prefix: key.slice(0, API_KEY_PREFIX_LENGTH),
  };
}
