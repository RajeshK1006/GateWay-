/**
 * S13 (GW-03): gateway per-key sliding-window rate limiting (real Upstash
 * Redis, stub provider, DEV database) and 60 s key cache + revoke invalidation.
 *
 * Every Redis key created by this suite lives under a per-run prefix
 * (`gw:test_s13_<runId>:`) and is deleted in cleanup. Every test row is
 * `test_s13_`-prefixed and deleted in FK order. Full API keys stay in memory
 * and are never printed.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createStubProvider,
  postJson,
  projectRoot,
  runId,
  sql,
  startNextServer,
  waitForLog,
  waitForLogs,
  assertRejectedLog,
} from "../helpers/test-logs-helpers.mjs";
import {
  createHangingUpstashEndpoint,
  createTestRedisClient,
  deleteKeysByPrefix,
  listKeysByPrefix,
} from "../helpers/redis-test-helper.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

const TEST_PREFIX = "test_s13_";
const REDIS_PREFIX = `gw:test_s13_${runId}:`;
// The test process also calls revokeApiKey(), so it must use the same
// per-run Redis prefix as the spawned Next.js servers.
process.env.GATEWAY_REDIS_PREFIX = REDIS_PREFIX;

const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
const { getOrCreateOwnedOrg } = await import("../../src/lib/db/orgs.ts");
const { createTeam } = await import("../../src/lib/db/teams.ts");
const { createApiKey, revokeApiKey } = await import(
  "../../src/lib/db/api-keys.ts"
);
const { hashApiKey } = await import("../../src/lib/keys/generate.ts");

const VALID_PAYLOAD = {
  model: "groq/openai/gpt-oss-20b",
  messages: [{ role: "user", content: "hi" }],
};

const createdOrgs = [];
const trackedSecrets = new Set();

function trackSecret(value) {
  if (typeof value === "string" && value.length > 0) {
    trackedSecrets.add(value);
  }
}

function tag(label) {
  return `${TEST_PREFIX}${runId}_${label}`;
}

async function createTestKey(label, rpmLimit) {
  const clerkUserId = `${TEST_PREFIX}${label}_${runId}`;
  const user = await getOrCreateUser(clerkUserId, async () => ({
    email: `${clerkUserId}@example.test`,
    name: clerkUserId,
  }));
  const owned = await getOrCreateOwnedOrg(user);
  const team = await createTeam(owned.orgId, user.id, {
    name: `${TEST_PREFIX}${label}_team_${runId}`,
    monthlyBudgetInr: "5000.00",
  });
  const created = await createApiKey(owned.orgId, user.id, {
    teamId: team.id,
    name: `${TEST_PREFIX}${label}_key_${runId}`,
  });

  if (rpmLimit !== null && rpmLimit !== 60) {
    await sql.query("update public.api_keys set rpm_limit = $1 where id = $2", [
      rpmLimit,
      created.apiKey.id,
    ]);
  }

  trackSecret(created.key);
  const record = {
    label,
    userId: user.id,
    orgId: owned.orgId,
    teamId: team.id,
    keyId: created.apiKey.id,
    key: created.key,
    hash: hashApiKey(created.key),
    rpmLimit,
  };
  createdOrgs.push(record);
  return record;
}

async function send(baseUrl, apiKey, extraHeaders = {}) {
  return postJson(baseUrl, VALID_PAYLOAD, {
    authorization: `Bearer ${apiKey}`,
    ...extraHeaders,
  });
}

function readCachedValue(raw) {
  return typeof raw === "string" ? JSON.parse(raw) : raw;
}

function unavailableLogLines(server) {
  return server
    .getLogs()
    .split(/\r?\n/)
    .filter((line) => line.includes("[gateway] rate limit unavailable ("));
}

describe(
  "GW-03 per-key rate limiting (Upstash Redis, stub provider, DEV database)",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let redis;
    let limit3Key;
    let limit5Key;
    let revokeKey;

    before(async () => {
      redis = createTestRedisClient();
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
      });
      limit3Key = await createTestKey("limit3", 3);
      limit5Key = await createTestKey("limit5", 5);
      revokeKey = await createTestKey("revoke", 3);
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-03: rpm_limit=3 allows requests 1-3, returns 429 on request 4 (OpenAI body + headers), skips the provider and logs an owned cost-0 row", async () => {
      for (let index = 1; index <= 3; index += 1) {
        stub.reset();
        stub.setMode("usage");
        const result = await send(server.baseUrl, limit3Key.key, {
          "x-gw-user": tag(`limit3_${index}`),
        });

        assert.equal(result.status, 200);
        assert.equal(stub.getRequestCount(), 1);
      }

      stub.reset();
      stub.setMode("usage");
      const limited = await send(server.baseUrl, limit3Key.key, {
        "x-gw-user": tag("limit3_4"),
      });

      assert.equal(limited.status, 429);
      assert.equal(stub.getRequestCount(), 0);
      assert.deepEqual(Object.keys(limited.json), ["error"]);
      assert.deepEqual(Object.keys(limited.json.error).sort(), [
        "code",
        "message",
        "type",
      ]);
      assert.equal(limited.json.error.type, "requests");
      assert.equal(limited.json.error.code, "rate_limit_exceeded");
      assert.equal(typeof limited.json.error.message, "string");
      assert.ok(
        limited.json.error.message.includes("Rate limit exceeded"),
        `expected a rate limit message, got: ${limited.json.error.message}`,
      );

      assert.equal(limited.headers.get("x-ratelimit-limit-requests"), "3");
      assert.equal(limited.headers.get("x-ratelimit-remaining-requests"), "0");
      const retryAfter = Number(limited.headers.get("retry-after"));
      assert.ok(
        Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60,
        `expected whole-second Retry-After in [1, 60], got ${limited.headers.get("retry-after")}`,
      );

      const row = await waitForLog(tag("limit3_4"));
      assertRejectedLog(row, 429, {
        orgId: limit3Key.orgId,
        teamId: limit3Key.teamId,
        keyId: limit3Key.keyId,
      });
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });

    it("GW-03: two keys with different rpm_limit values do not share limiter state", async () => {
      // The rpm_limit=3 key is still blocked in its window.
      stub.reset();
      stub.setMode("usage");
      const stillBlocked = await send(server.baseUrl, limit3Key.key, {
        "x-gw-user": tag("limit3_still_blocked"),
      });
      assert.equal(stillBlocked.status, 429);
      assert.equal(
        stillBlocked.headers.get("x-ratelimit-limit-requests"),
        "3",
      );
      assert.equal(stub.getRequestCount(), 0);

      // The rpm_limit=5 key has its own window and own limit.
      for (let index = 1; index <= 5; index += 1) {
        stub.reset();
        stub.setMode("usage");
        const result = await send(server.baseUrl, limit5Key.key, {
          "x-gw-user": tag(`limit5_${index}`),
        });

        assert.equal(result.status, 200);
        assert.equal(stub.getRequestCount(), 1);
      }

      stub.reset();
      stub.setMode("usage");
      const limited = await send(server.baseUrl, limit5Key.key, {
        "x-gw-user": tag("limit5_6"),
      });

      assert.equal(limited.status, 429);
      assert.equal(stub.getRequestCount(), 0);
      assert.equal(limited.json?.error?.type, "requests");
      assert.equal(limited.json?.error?.code, "rate_limit_exceeded");
      assert.equal(limited.headers.get("x-ratelimit-limit-requests"), "5");
      assert.equal(limited.headers.get("x-ratelimit-remaining-requests"), "0");
      const retryAfter = Number(limited.headers.get("retry-after"));
      assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1);

      const row = await waitForLog(tag("limit5_6"));
      assertRejectedLog(row, 429, {
        orgId: limit5Key.orgId,
        teamId: limit5Key.teamId,
        keyId: limit5Key.keyId,
      });
    });

    it("GW-03: key lookup is cached under gw:key:<sha256> for 60 s and the cache never holds the raw key", async () => {
      const cacheKey = `${REDIS_PREFIX}key:${limit3Key.hash}`;
      const raw = await redis.get(cacheKey);
      assert.ok(raw, "expected a cached key record after requests");

      const value = readCachedValue(raw);
      assert.deepEqual(Object.keys(value).sort(), [
        "keyId",
        "orgId",
        "revoked",
        "rpmLimit",
        "teamId",
      ]);
      assert.equal(value.keyId, limit3Key.keyId);
      assert.equal(value.orgId, limit3Key.orgId);
      assert.equal(value.teamId, limit3Key.teamId);
      assert.equal(value.rpmLimit, 3);
      assert.equal(value.revoked, false);

      const ttl = await redis.ttl(cacheKey);
      assert.ok(ttl > 0 && ttl <= 60, `expected 60 s TTL, got ${ttl}`);

      const serialized = JSON.stringify(value);
      assert.equal(serialized.includes(limit3Key.key), false);
      assert.equal(serialized.includes("gw_live_"), false);

      const keys = await listKeysByPrefix(redis, REDIS_PREFIX);
      assert.ok(keys.includes(cacheKey), "expected cache key under test prefix");
      assert.ok(
        keys.some((key) =>
          key.startsWith(`${REDIS_PREFIX}rl:${limit3Key.keyId}:`),
        ),
        "expected sliding-window key under test prefix",
      );
      for (const key of keys) {
        assert.ok(key.startsWith(REDIS_PREFIX));
        assert.equal(key.includes(limit3Key.key), false);
        assert.equal(key.includes("gw_live_"), false);
      }

      // Unknown keys are never cached.
      const unknownKey = `gw_live_${randomBytes(32).toString("base64url")}`;
      trackSecret(unknownKey);
      stub.reset();
      stub.setMode("usage");
      const unknownResult = await send(server.baseUrl, unknownKey, {
        "x-gw-user": tag("unknown"),
      });

      assert.equal(unknownResult.status, 401);
      assert.equal(unknownResult.json?.error?.code, "invalid_api_key");
      assert.equal(stub.getRequestCount(), 0);
      assert.equal(
        await redis.get(`${REDIS_PREFIX}key:${hashApiKey(unknownKey)}`),
        null,
      );
    });

    it("GW-03: revoking a cached key deletes its cache entry, the next request is 401, and a new key works on its first request", async () => {
      stub.reset();
      stub.setMode("usage");
      const first = await send(server.baseUrl, revokeKey.key, {
        "x-gw-user": tag("revoke_before"),
      });
      assert.equal(first.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const cacheKey = `${REDIS_PREFIX}key:${revokeKey.hash}`;
      assert.ok(await redis.get(cacheKey), "expected revoke key to be cached");

      await revokeApiKey(revokeKey.orgId, revokeKey.userId, revokeKey.keyId);
      assert.equal(
        await redis.get(cacheKey),
        null,
        "revoke must delete the cached key entry",
      );

      stub.reset();
      stub.setMode("usage");
      const denied = await send(server.baseUrl, revokeKey.key, {
        "x-gw-user": tag("revoke_after"),
      });
      assert.equal(denied.status, 401);
      assert.deepEqual(denied.json, {
        error: {
          message: "Invalid API key provided.",
          type: "invalid_request_error",
          code: "invalid_api_key",
        },
      });
      assert.equal(stub.getRequestCount(), 0);

      // A brand-new key is never confused with a cached unknown key and works
      // on its very first request.
      const newKey = await createTestKey("new_after_revoke", 3);
      stub.reset();
      stub.setMode("usage");
      const created = await send(server.baseUrl, newKey.key, {
        "x-gw-user": tag("new_key_first"),
      });
      assert.equal(created.status, 200);
      assert.equal(stub.getRequestCount(), 1);
      const newCached = await redis.get(
        `${REDIS_PREFIX}key:${newKey.hash}`,
      );
      assert.ok(newCached, "expected the new key to be cached after its first request");
      assert.equal(readCachedValue(newCached).keyId, newKey.keyId);
    });
  },
);

describe(
  "GW-03 fail open when Redis is unreachable",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let endpoint;
    let failOpenKey;
    const fakeToken = `fake-s13-token-${runId}`;
    const realUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const realToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

    before(async () => {
      endpoint = await createHangingUpstashEndpoint();
      stub = await createStubProvider();
      failOpenKey = await createTestKey("failopen", 2);
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
        UPSTASH_REDIS_REST_URL: endpoint.url,
        UPSTASH_REDIS_REST_TOKEN: fakeToken,
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
      await endpoint?.close();
    });

    it("GW-03: Redis timeout fails open (200), opens the breaker, logs one safe line, makes no further Redis attempts, and logs no secrets", async () => {
      stub.reset();
      stub.setMode("usage");
      const first = await send(server.baseUrl, failOpenKey.key, {
        "x-gw-user": tag("failopen_1"),
      });

      assert.equal(first.status, 200);
      assert.equal(stub.getRequestCount(), 1);
      assert.equal(endpoint.getHits(), 1);

      assert.equal(
        await waitForLogs(server, "[gateway] rate limit unavailable ("),
        true,
      );
      const linesAfterFirst = unavailableLogLines(server);
      assert.equal(linesAfterFirst.length, 1);
      assert.match(
        linesAfterFirst[0],
        /\[gateway\] rate limit unavailable \((timeout|network|auth|config|unknown)\)/,
      );

      // rpm_limit is 2, yet all later requests are allowed because Redis is
      // skipped while the 30 s breaker is open. The fake endpoint received
      // only the first request: later requests do not wait on a Redis timeout.
      for (let index = 2; index <= 4; index += 1) {
        stub.reset();
        stub.setMode("usage");
        const result = await send(server.baseUrl, failOpenKey.key, {
          "x-gw-user": tag(`failopen_${index}`),
        });

        assert.equal(result.status, 200);
        assert.equal(stub.getRequestCount(), 1);
      }

      assert.equal(
        endpoint.getHits(),
        1,
        "breaker-open requests must not call Redis again",
      );
      assert.equal(unavailableLogLines(server).length, 1);

      const logs = server.getLogs();
      for (const secret of trackedSecrets) {
        assert.equal(
          logs.includes(secret),
          false,
          "server logs must not contain API key material",
        );
      }
      assert.equal(logs.includes(fakeToken), false);
      if (realUrl) {
        assert.equal(logs.includes(realUrl), false);
      }
      if (realToken) {
        assert.equal(logs.includes(realToken), false);
      }
    });
  },
);

describe(
  "GW-03 with Upstash env vars unset",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let unsetKey;

    before(async () => {
      stub = await createStubProvider();
      unsetKey = await createTestKey("unset", 1);
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
        UPSTASH_REDIS_REST_URL: "",
        UPSTASH_REDIS_REST_TOKEN: "",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-03: with Redis env vars unset the gateway behaves as before (no cache, no rate limit) and logs one safe not_configured line", async () => {
      stub.reset();
      stub.setMode("usage");

      // rpm_limit is 1, so a second request would be 429 if rate limiting ran.
      for (let index = 1; index <= 2; index += 1) {
        const result = await send(server.baseUrl, unsetKey.key, {
          "x-gw-user": tag(`unset_${index}`),
        });
        assert.equal(result.status, 200);
        assert.equal(stub.getRequestCount(), index);
      }

      assert.equal(
        await waitForLogs(server, "[gateway] rate limit unavailable ("),
        true,
      );
      const lines = unavailableLogLines(server);
      assert.equal(lines.length, 1);
      assert.match(
        lines[0],
        /\[gateway\] rate limit unavailable \(not_configured\)/,
      );

      // No key-cache or rate-limit entry is written for this key under the
      // per-run prefix while Redis is disabled.
      const redis = createTestRedisClient();
      assert.equal(
        await redis.get(`${REDIS_PREFIX}key:${unsetKey.hash}`),
        null,
      );
      const keys = await listKeysByPrefix(redis, REDIS_PREFIX);
      assert.equal(
        keys.some((key) =>
          key.startsWith(`${REDIS_PREFIX}rl:${unsetKey.keyId}`),
        ),
        false,
      );
    });
  },
);

after(async () => {
  await sql.query("delete from public.request_logs where user_tag like $1", [
    `${TEST_PREFIX}${runId}%`,
  ]);

  for (const org of createdOrgs) {
    await sql.query("delete from public.api_keys where org_id = $1", [
      org.orgId,
    ]);
    await sql.query(
      "delete from public.memberships where org_id = $1 or user_id = $2",
      [org.orgId, org.userId],
    );
    await sql.query("delete from public.teams where org_id = $1", [org.orgId]);
    await sql.query("delete from public.orgs where id = $1", [org.orgId]);
    await sql.query("delete from public.users where id = $1", [org.userId]);
  }

  const redis = createTestRedisClient();
  await deleteKeysByPrefix(redis, REDIS_PREFIX);
  const remaining = await listKeysByPrefix(redis, REDIS_PREFIX);
  assert.deepEqual(remaining, [], "expected all per-run Redis keys to be deleted");
});
