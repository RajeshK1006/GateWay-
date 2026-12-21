import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NeonDbError } from "@neondatabase/serverless";
import {
  describeDbError,
  withDbRetry,
} from "../../src/lib/db/errors.ts";

function withCode(error, code) {
  return Object.assign(error, { code });
}

function neonWrapper(sourceError, message = "Error connecting to database") {
  const error = new NeonDbError(message);
  error.sourceError = sourceError;
  return error;
}

describe("DB error descriptions (pure unit)", () => {
  it("describes timeout errors, including a wrapped undici connect timeout", () => {
    const directTimeout = withCode(
      new Error("Connect Timeout Error"),
      "UND_ERR_CONNECT_TIMEOUT",
    );
    assert.equal(
      describeDbError(directTimeout),
      "timeout: UND_ERR_CONNECT_TIMEOUT",
    );

    const fetchError = new TypeError("fetch failed");
    fetchError.cause = directTimeout;
    const wrapped = neonWrapper(fetchError);
    assert.equal(
      describeDbError(wrapped),
      "timeout: UND_ERR_CONNECT_TIMEOUT",
    );

    const aborted = Object.assign(
      new Error("The operation was aborted due to timeout"),
      { name: "TimeoutError" },
    );
    assert.equal(describeDbError(aborted), "timeout");
  });

  it("describes network errors, including a wrapped fetch failure", () => {
    const reset = withCode(new Error("read ECONNRESET"), "ECONNRESET");
    const fetchError = new TypeError("fetch failed");
    fetchError.cause = reset;
    const wrapped = neonWrapper(fetchError);
    assert.equal(describeDbError(wrapped), "network: ECONNRESET");

    const http503 = new NeonDbError(
      "Server error (HTTP status 503): upstream unavailable",
    );
    assert.equal(describeDbError(http503), "network");
  });

  it("describes auth errors by SQLSTATE or by the password-auth message", () => {
    const authByCode = withCode(
      new NeonDbError("invalid password"),
      "28P01",
    );
    assert.equal(describeDbError(authByCode), "auth: 28P01");

    // Real Neon HTTP proxy shape: empty code/severity, safe message text.
    const passwordAuth = new NeonDbError(
      "password authentication failed for user 'example_user'",
    );
    passwordAuth.code = "";
    passwordAuth.severity = "";
    assert.equal(describeDbError(passwordAuth), "auth");
  });

  it("describes Postgres query and constraint errors with their SQLSTATE", () => {
    const queryError = withCode(
      new NeonDbError('relation "public.missing" does not exist'),
      "42P01",
    );
    assert.equal(describeDbError(queryError), "query: 42P01");

    const constraintError = withCode(
      new NeonDbError("duplicate key value violates unique constraint"),
      "23505",
    );
    assert.equal(describeDbError(constraintError), "query: 23505");
  });

  it("describes unknown errors without echoing arbitrary error details", () => {
    assert.equal(describeDbError(new Error("unexpected failure")), "unknown");
    assert.equal(describeDbError(null), "unknown");
    assert.equal(
      describeDbError(withCode(new Error("odd"), "NOT_A_SAFE_CODE")),
      "unknown",
    );
  });

  it("never leaks connection string, user, password or host from the message", () => {
    const secretUrl = "postgres://user:pass@host.example:5432/neondb";
    const unknownError = new Error(`failed while contacting ${secretUrl}`);
    const timeoutError = new Error(`timeout contacting ${secretUrl}`);

    for (const result of [
      describeDbError(unknownError),
      describeDbError(timeoutError),
    ]) {
      assert.equal(result.includes("postgres://"), false);
      assert.equal(result.includes("postgres"), false);
      assert.equal(result.includes("user"), false);
      assert.equal(result.includes("pass"), false);
      assert.equal(result.includes("host"), false);
      assert.equal(result.includes("@"), false);
    }

    assert.equal(describeDbError(unknownError), "unknown");
    assert.equal(describeDbError(timeoutError), "timeout");
  });
});

describe("DB retry (pure unit)", () => {
  it("retries a transient failure once, after a short delay, then succeeds", async () => {
    let attempts = 0;
    const started = Date.now();

    const result = await withDbRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw withCode(new Error("timed out"), "ETIMEDOUT");
      }
      return "ok";
    });

    const elapsed = Date.now() - started;
    assert.equal(result, "ok");
    assert.equal(attempts, 2);
    assert.ok(elapsed >= 400, `expected a retry delay, got ${elapsed}ms`);
    assert.ok(elapsed < 3000, `retry delay took too long: ${elapsed}ms`);
  });

  it("gives up after 2 total attempts", async () => {
    let attempts = 0;
    const failure = withCode(new Error("connection reset"), "ECONNRESET");

    await assert.rejects(
      withDbRetry(async () => {
        attempts += 1;
        throw failure;
      }),
      (error) => error === failure,
    );

    assert.equal(attempts, 2);
  });

  it("does not retry non-transient errors", async () => {
    const cases = [
      ["query error", withCode(new NeonDbError("missing relation"), "42P01")],
      ["auth error", withCode(new NeonDbError("bad password"), "28P01")],
      [
        "password-auth message",
        new NeonDbError("password authentication failed for user 'example'"),
      ],
      [
        "constraint error",
        withCode(new NeonDbError("duplicate key"), "23505"),
      ],
      ["unknown error", new Error("unexpected failure")],
    ];

    for (const [label, failure] of cases) {
      let attempts = 0;
      await assert.rejects(
        withDbRetry(async () => {
          attempts += 1;
          throw failure;
        }),
        (error) => error === failure,
        label,
      );
      assert.equal(attempts, 1, `${label} must not be retried`);
    }
  });
});
