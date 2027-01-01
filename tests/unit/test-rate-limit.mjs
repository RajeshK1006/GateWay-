/**
 * S13 (GW-03): pure unit tests for the Redis breaker, rate-limit helpers and
 * key-cache value/key shape. No network, database or Upstash connection.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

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

const {
  createCircuitBreaker,
  DEFAULT_REDIS_KEY_PREFIX,
  describeRedisError,
  getRedisKeyPrefix,
  REDIS_BREAKER_OPEN_MS,
  REDIS_TIMEOUT_MS,
} = await import("../../src/lib/redis.ts");
const {
  buildKeyCacheKey,
  KEY_CACHE_TTL_SECONDS,
  parseCachedKeyValue,
  toCachedKeyValue,
} = await import("../../src/lib/gateway/key-cache.ts");
const {
  normalizeRpmLimit,
  RATE_LIMIT_DEFAULT_RPM,
  RATE_LIMIT_ERROR_CODE,
  RATE_LIMIT_ERROR_TYPE,
  retryAfterSeconds,
} = await import("../../src/lib/gateway/rate-limit.ts");

describe("Redis circuit breaker (pure unit)", () => {
  it("uses the approved timeout, breaker and cache TTL constants", () => {
    assert.equal(REDIS_TIMEOUT_MS, 500);
    assert.equal(REDIS_BREAKER_OPEN_MS, 30_000);
    assert.equal(KEY_CACHE_TTL_SECONDS, 60);
    assert.equal(RATE_LIMIT_DEFAULT_RPM, 60);
  });

  it("opens for 30 s after a failure using the injected clock, then retries once", () => {
    let now = 1_000;
    const opened = [];
    const breaker = createCircuitBreaker({
      now: () => now,
      onOpen: (category) => opened.push({ at: now, category }),
    });

    assert.equal(breaker.canAttempt(), true);
    assert.equal(breaker.isOpen(), false);

    breaker.recordFailure("timeout");
    assert.equal(breaker.isOpen(), true);
    assert.equal(breaker.canAttempt(), false);
    assert.equal(breaker.openUntil(), 1_000 + 30_000);
    assert.deepEqual(opened, [{ at: 1_000, category: "timeout" }]);

    // Duplicate failure signals in the same open period do not re-log.
    breaker.recordFailure("timeout");
    assert.equal(opened.length, 1);

    now = 1_000 + 29_999;
    assert.equal(breaker.isOpen(), true);
    assert.equal(breaker.canAttempt(), false);

    // At exactly 30 s the breaker allows a trial request again.
    now = 1_000 + 30_000;
    assert.equal(breaker.isOpen(), false);
    assert.equal(breaker.canAttempt(), true);

    breaker.recordSuccess();
    assert.equal(breaker.isOpen(), false);
    assert.equal(breaker.openUntil(), 0);

    // A later failure opens and logs in a new open period.
    now += 5_000;
    breaker.recordFailure("network");
    assert.equal(breaker.isOpen(), true);
    assert.equal(opened.length, 2);
    assert.deepEqual(opened[1], {
      at: 36_000,
      category: "network",
    });
  });

  it("defaults to a 30 s open period without a custom clock", () => {
    const breaker = createCircuitBreaker();
    const before = Date.now();
    breaker.recordFailure("unknown");
    assert.equal(breaker.isOpen(), true);
    assert.ok(breaker.openUntil() >= before + 30_000);
    assert.ok(breaker.openUntil() <= Date.now() + 30_000);
  });
});

describe("rate limit helpers (pure unit)", () => {
  it("computes Retry-After as whole seconds, never less than 1", () => {
    assert.equal(retryAfterSeconds(10_000, 10_000), 1);
    assert.equal(retryAfterSeconds(9_000, 10_000), 1);
    assert.equal(retryAfterSeconds(10_001, 10_000), 1);
    assert.equal(retryAfterSeconds(11_001, 10_000), 2);
    assert.equal(retryAfterSeconds(12_500, 10_000), 3);
    assert.equal(retryAfterSeconds(69_999, 10_000), 60);
    assert.equal(retryAfterSeconds(Number.NaN, 10_000), 1);
  });

  it("defaults NULL/invalid rpm_limit values to 60 and keeps positive integers", () => {
    assert.equal(normalizeRpmLimit(null), 60);
    assert.equal(normalizeRpmLimit(undefined), 60);
    assert.equal(normalizeRpmLimit(0), 60);
    assert.equal(normalizeRpmLimit(-5), 60);
    assert.equal(normalizeRpmLimit(1.5), 60);
    assert.equal(normalizeRpmLimit(Number.NaN), 60);
    assert.equal(normalizeRpmLimit(1), 1);
    assert.equal(normalizeRpmLimit(3), 3);
    assert.equal(normalizeRpmLimit(60), 60);
    assert.equal(normalizeRpmLimit(120), 120);
  });

  it("uses OpenAI's documented rate-limit error type and code", () => {
    assert.equal(RATE_LIMIT_ERROR_TYPE, "requests");
    assert.equal(RATE_LIMIT_ERROR_CODE, "rate_limit_exceeded");
  });
});

describe("key cache key/value shape (pure unit)", () => {
  const rawKey = `gw_live_${"unitsecret".repeat(4)}unit`;
  const hash = createHash("sha256").update(rawKey).digest("hex");

  it("builds the cache key from the sha256 hash under the gw: prefix", () => {
    assert.equal(buildKeyCacheKey(hash), `gw:key:${hash}`);
    assert.equal(
      buildKeyCacheKey(hash, "gw:test_s13_run:"),
      `gw:test_s13_run:key:${hash}`,
    );
    assert.equal(buildKeyCacheKey(hash).includes(rawKey), false);
    assert.equal(buildKeyCacheKey(hash).includes("gw_live_"), false);
  });

  it("rejects raw keys and non-sha256 values as cache keys", () => {
    assert.throws(() => buildKeyCacheKey(rawKey));
    assert.throws(() => buildKeyCacheKey(hash.slice(0, 63)));
    assert.throws(() => buildKeyCacheKey(`${hash}0`));
    assert.throws(() => buildKeyCacheKey(hash.toUpperCase()));
    assert.throws(() => buildKeyCacheKey(""));
  });

  it("stores only keyId, orgId, teamId, rpmLimit and revoked (no secrets)", () => {
    const value = toCachedKeyValue({
      keyId: "key-1",
      orgId: "org-1",
      teamId: "team-1",
      rpmLimit: 3,
      revoked: false,
      // Extra fields must be dropped even if a caller passes them.
      key: rawKey,
      hash,
      token: "unit-token-secret",
    });

    assert.deepEqual(Object.keys(value).sort(), [
      "keyId",
      "orgId",
      "revoked",
      "rpmLimit",
      "teamId",
    ]);
    assert.deepEqual(value, {
      keyId: "key-1",
      orgId: "org-1",
      teamId: "team-1",
      rpmLimit: 3,
      revoked: false,
    });

    const serialized = JSON.stringify(value);
    assert.equal(serialized.includes(rawKey), false);
    assert.equal(serialized.includes(hash), false);
    assert.equal(serialized.includes("unit-token-secret"), false);
    assert.equal(serialized.includes("gw_live_"), false);
  });

  it("parses valid cached values and rejects malformed ones", () => {
    const value = {
      keyId: "key-1",
      orgId: "org-1",
      teamId: null,
      rpmLimit: null,
      revoked: true,
    };
    assert.deepEqual(parseCachedKeyValue(value), value);
    assert.deepEqual(parseCachedKeyValue(JSON.stringify(value)), value);

    const withExtra = parseCachedKeyValue({
      ...value,
      apiKey: rawKey,
      token: "unit-token-secret",
    });
    assert.deepEqual(withExtra, value);
    assert.equal(JSON.stringify(withExtra).includes("unit-token-secret"), false);

    assert.equal(parseCachedKeyValue(null), null);
    assert.equal(parseCachedKeyValue("not-json"), null);
    assert.equal(parseCachedKeyValue([]), null);
    assert.equal(parseCachedKeyValue({ ...value, keyId: "" }), null);
    assert.equal(parseCachedKeyValue({ ...value, revoked: "no" }), null);
    assert.equal(parseCachedKeyValue({ ...value, rpmLimit: "3" }), null);
    assert.equal(parseCachedKeyValue({ ...value, orgId: 7 }), null);
  });
});

describe("Redis error categories and prefix (pure unit)", () => {
  it("maps timeouts and network failures to fixed safe categories", () => {
    assert.equal(
      describeRedisError(
        Object.assign(new Error("anything"), { name: "TimeoutError" }),
      ),
      "timeout",
    );
    assert.equal(
      describeRedisError(
        Object.assign(new Error("Connect Timeout Error"), {
          code: "UND_ERR_CONNECT_TIMEOUT",
        }),
      ),
      "timeout",
    );

    const wrapped = new TypeError("fetch failed");
    wrapped.cause = Object.assign(new Error("getaddrinfo ENOTFOUND"), {
      code: "ENOTFOUND",
    });
    assert.equal(describeRedisError(wrapped), "network");
    assert.equal(
      describeRedisError(
        Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), {
          code: "ECONNREFUSED",
        }),
      ),
      "network",
    );
  });

  it("never leaks a URL, token or key in the returned category", () => {
    const secretMessage =
      "request to https://secret-host.upstash.io failed with token unit-token-123 for gw_live_secret";
    const auth = describeRedisError(new Error(`UNAUTHORIZED ${secretMessage}`));
    const unknown = describeRedisError(new Error(secretMessage));

    assert.equal(auth, "auth");
    assert.equal(unknown, "unknown");
    for (const category of [auth, unknown]) {
      assert.equal(category.includes("secret"), false);
      assert.equal(category.includes("token"), false);
      assert.equal(category.includes("http"), false);
    }
  });

  it("uses gw: by default and accepts a per-run test prefix only in the gw: namespace", () => {
    const original = process.env.GATEWAY_REDIS_PREFIX;
    try {
      delete process.env.GATEWAY_REDIS_PREFIX;
      assert.equal(getRedisKeyPrefix(), DEFAULT_REDIS_KEY_PREFIX);
      assert.equal(getRedisKeyPrefix(), "gw:");

      process.env.GATEWAY_REDIS_PREFIX = "gw:test_s13_abc-123:";
      assert.equal(getRedisKeyPrefix(), "gw:test_s13_abc-123:");

      for (const invalid of [
        "",
        "gw:",
        "other:test:",
        "gw:nocolon",
        "gw:bad space:",
        "test:",
      ]) {
        process.env.GATEWAY_REDIS_PREFIX = invalid;
        assert.equal(
          getRedisKeyPrefix(),
          DEFAULT_REDIS_KEY_PREFIX,
          `expected fallback for ${JSON.stringify(invalid)}`,
        );
      }
    } finally {
      if (original === undefined) {
        delete process.env.GATEWAY_REDIS_PREFIX;
      } else {
        process.env.GATEWAY_REDIS_PREFIX = original;
      }
    }
  });
});
