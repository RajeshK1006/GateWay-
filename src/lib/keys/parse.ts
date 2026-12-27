import { API_KEY_BODY_LENGTH, API_KEY_PREFIX } from "@/lib/keys/generate";

/**
 * Extract a gateway API key from the request's Authorization header.
 *
 * The scheme "Bearer" is case-insensitive, followed by exactly one space and
 * the key. Only keys matching the exact generated format are returned; any
 * missing, malformed or differently formatted header returns null.
 */
export function extractApiKey(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization) {
    return null;
  }

  const match = /^Bearer (.+)$/i.exec(authorization);
  if (!match) {
    return null;
  }

  const key = match[1];
  return API_KEY_PATTERN.test(key) ? key : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const API_KEY_PATTERN = new RegExp(
  `^${escapeRegExp(API_KEY_PREFIX)}[A-Za-z0-9_-]{${API_KEY_BODY_LENGTH}}$`,
);
