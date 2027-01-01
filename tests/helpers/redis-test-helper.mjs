/**
 * Test-only Upstash Redis helpers (S13).
 *
 * Reads UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN from the environment
 * (loaded by `--env-file=.env.local`). Never prints a URL, token or Redis key
 * value. All keys created by the rate-limit integration suite live under a
 * per-run prefix and are removed in cleanup with SCAN + DEL.
 */

import { Redis } from "@upstash/redis";

export function requireUpstashEnv() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (!url || !token) {
    throw new Error(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required for the rate-limit integration suite. Configure .env.local first.",
    );
  }

  return { url, token };
}

export function createTestRedisClient() {
  const { url, token } = requireUpstashEnv();

  return new Redis({
    url,
    token,
    retry: false,
    enableTelemetry: false,
    signal: () => AbortSignal.timeout(5000),
  });
}

/**
 * Return every Redis key matching `<prefix>*` using an iterative SCAN.
 */
export async function listKeysByPrefix(redis, prefix) {
  const keys = [];
  let cursor = "0";

  do {
    const [nextCursor, batch] = await redis.scan(cursor, {
      match: `${prefix}*`,
      count: 100,
    });
    if (Array.isArray(batch)) {
      keys.push(...batch);
    }
    cursor = String(nextCursor);
  } while (cursor !== "0");

  return keys;
}

/**
 * Delete every Redis key matching `<prefix>*`. Returns the number of keys
 * deleted.
 */
export async function deleteKeysByPrefix(redis, prefix) {
  const keys = await listKeysByPrefix(redis, prefix);
  let deleted = 0;

  for (let index = 0; index < keys.length; index += 100) {
    const batch = keys.slice(index, index + 100);
    deleted += await redis.del(...batch);
  }

  return deleted;
}

/**
 * Create a local HTTP endpoint that accepts Upstash REST requests and never
 * responds, so the gateway's Redis timeout (500 ms) fires. Used to exercise
 * fail-open + breaker-open behaviour without touching real Redis.
 */
export async function createHangingUpstashEndpoint() {
  const { createServer } = await import("node:http");
  const sockets = new Set();
  let hits = 0;

  const server = createServer(() => {
    hits += 1;
    // Deliberately never respond; the client aborts after its timeout.
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  const port = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });

  return {
    url: `http://127.0.0.1:${port}`,
    getHits: () => hits,
    async close() {
      server.closeAllConnections?.();
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
