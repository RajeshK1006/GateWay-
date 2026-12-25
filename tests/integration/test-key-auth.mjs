import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  authHeaders,
  getGatewayTestContext,
} from "../helpers/gateway-test-key.mjs";
import {
  createStubProvider,
  postJson,
  runId,
  startNextServer,
  waitForLog,
  waitForLogs,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const { createApiKey, revokeApiKey } = await import(
  "../../src/lib/db/api-keys.ts"
);

const MODEL_20B = "openai/gpt-oss-20b";
const PREFIXED_20B = `groq/${MODEL_20B}`;
const VALID_PAYLOAD = {
  model: PREFIXED_20B,
  messages: [{ role: "user", content: "hi" }],
};

const capturedServers = [];
const capturedResponseBodies = [];
const trackedSecrets = new Set();

function trackSecret(value) {
  if (typeof value === "string" && value.length > 0) {
    trackedSecrets.add(value);
  }
}

function gatewayKey() {
  return authHeaders().authorization.slice("Bearer ".length);
}

async function sendGateway(baseUrl, payload, headers = {}, rawBody) {
  const authEntry = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "authorization",
  );
  if (typeof authEntry?.[1] === "string") {
    const match = /^Bearer (.+)$/i.exec(authEntry[1]);
    if (match) {
      trackSecret(match[1]);
    } else {
      const separator = authEntry[1].indexOf(" ");
      if (separator >= 0) {
        trackSecret(authEntry[1].slice(separator + 1));
      }
    }
  }

  const result = await postJson(baseUrl, payload, headers, rawBody);
  capturedResponseBodies.push(result.text);
  return result;
}

function assertInvalidApiKey(result) {
  assert.equal(result.status, 401);
  assert.deepEqual(result.json, {
    error: {
      message: "Invalid API key provided.",
      type: "invalid_request_error",
      code: "invalid_api_key",
    },
  });
}

describe(
  "GW-02 key auth (stub provider, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
      });
      capturedServers.push(server);
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-02: no Authorization header returns 401 invalid_api_key and skips the provider", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await sendGateway(server.baseUrl, VALID_PAYLOAD);

      assertInvalidApiKey(result);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-02: wrong auth schemes return 401 and skip the provider", async () => {
      const key = gatewayKey();

      for (const scheme of ["Basic", "Token"]) {
        stub.reset();
        stub.setMode("usage");

        const result = await sendGateway(server.baseUrl, VALID_PAYLOAD, {
          authorization: `${scheme} ${key}`,
        });

        assertInvalidApiKey(result);
        assert.equal(stub.getRequestCount(), 0);
      }
    });

    it("GW-02: a well-formed unknown key returns 401 and skips the provider", async () => {
      stub.reset();
      stub.setMode("usage");
      const unknownKey = `gw_live_${randomBytes(32).toString("base64url")}`;
      trackSecret(unknownKey);

      const result = await sendGateway(server.baseUrl, VALID_PAYLOAD, {
        authorization: `Bearer ${unknownKey}`,
      });

      assertInvalidApiKey(result);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-02: a revoked key returns 401 and skips the provider", async () => {
      stub.reset();
      stub.setMode("usage");
      const context = getGatewayTestContext();
      const sibling = await createApiKey(context.orgId, context.userId, {
        teamId: context.teamId,
        name: `test_s9_sibling_${runId}`,
      });
      trackSecret(sibling.key);
      await revokeApiKey(
        context.orgId,
        context.userId,
        sibling.apiKey.id,
      );

      const result = await sendGateway(server.baseUrl, VALID_PAYLOAD, {
        authorization: `Bearer ${sibling.key}`,
      });

      assertInvalidApiKey(result);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-02: a valid key with a lowercase bearer scheme is accepted", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await sendGateway(server.baseUrl, VALID_PAYLOAD, {
        authorization: `bearer ${gatewayKey()}`,
      });

      assert.equal(result.status, 200);
      assert.equal(stub.getRequestCount(), 1);
    });

    it("GW-02: a valid key calls the stub and passes the response through unchanged", async () => {
      stub.reset();
      stub.setMode("usage");
      const payload = {
        ...VALID_PAYLOAD,
        temperature: 0.2,
        max_tokens: 32,
      };

      const result = await sendGateway(
        server.baseUrl,
        payload,
        { ...authHeaders(), "x-gw-user": `gw-test-key-auth-ok-${runId}` },
      );

      assert.equal(result.status, 200);
      assert.ok(result.contentType?.includes("application/json"));
      assert.deepEqual(result.json, stub.getResponses()[0]);
      assert.equal(stub.getRequestCount(), 1);
      assert.deepEqual(stub.getRequests()[0].body, {
        ...payload,
        model: MODEL_20B,
      });
    });

    it("GW-02: invalid JSON without a key returns 401, not 400", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await sendGateway(
        server.baseUrl,
        undefined,
        {},
        "{",
      );

      assertInvalidApiKey(result);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-02: an unknown model without a key returns 401 and no model list", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await sendGateway(server.baseUrl, {
        model: "groq/does-not-exist",
        messages: [{ role: "user", content: "hi" }],
      });

      assertInvalidApiKey(result);
      assert.equal(result.text.includes("Valid model ids"), false);
      assert.equal(result.text.includes(PREFIXED_20B), false);
      assert.equal(result.text.includes("does-not-exist"), false);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-02: a 401 request writes a request_logs row with 0 tokens", async () => {
      const tag = `gw-test-key-auth-401-${runId}`;

      const result = await sendGateway(
        server.baseUrl,
        VALID_PAYLOAD,
        { "x-gw-user": tag },
      );

      assertInvalidApiKey(result);

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row for the 401 request");
      assert.equal(row.status, 401);
      assert.equal(row.prompt_tokens, 0);
      assert.equal(row.completion_tokens, 0);
      assert.equal(row.cost_inr, "0.000000");
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
      assert.equal(row.org_id, null);
      assert.equal(row.team_id, null);
      assert.equal(row.key_id, null);
    });
  },
);

describe(
  "GW-02 key auth with a bad DATABASE_URL",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
      });
      capturedServers.push(server);
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-02: malformed keys return 401 without a database lookup", async () => {
      const malformedKeys = [
        "gw_live_short",
        `sk-${runId}-not-a-gateway-key`,
        `gw_live_${"a".repeat(42)}`,
        `gw_live_${"a".repeat(44)}`,
        `gw_live_${"a".repeat(42)}+`,
        `gw_test_${"a".repeat(43)}`,
      ];

      for (const malformedKey of malformedKeys) {
        stub.reset();
        stub.setMode("usage");
        trackSecret(malformedKey);

        const result = await sendGateway(server.baseUrl, VALID_PAYLOAD, {
          authorization: `Bearer ${malformedKey}`,
        });

        assertInvalidApiKey(result);
        assert.equal(stub.getRequestCount(), 0);
      }

      assert.equal(
        server.getLogs().includes("[gateway] key lookup failed"),
        false,
        "malformed keys must not reach the key lookup query",
      );
    });

    it("GW-02: a well-formed key with a bad DATABASE_URL returns 503 key_lookup_unavailable, skips the provider and logs a safe line", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await sendGateway(
        server.baseUrl,
        VALID_PAYLOAD,
        authHeaders(),
      );

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.type, "server_error");
      assert.equal(result.json?.error?.code, "key_lookup_unavailable");
      assert.equal(typeof result.json?.error?.message, "string");
      assert.equal(result.json.error.message.includes("DATABASE_URL"), false);
      assert.equal(result.json.error.message.includes("postgres"), false);
      assert.equal(result.json.error.message.includes("neon"), false);
      assert.equal(result.json.error.message.includes("wrong-"), false);
      assert.equal(stub.getRequestCount(), 0);

      const marker = "[gateway] key lookup failed (auth";
      assert.equal(await waitForLogs(server, marker), true);
      const markerLines = server
        .getLogs()
        .split(/\r?\n/)
        .filter((line) => line.includes("[gateway] key lookup failed"));
      assert.ok(markerLines.length > 0);
      assert.match(
        markerLines[markerLines.length - 1],
        /\[gateway\] key lookup failed \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
      );
    });
  },
);

describe(
  "GW-02 key privacy",
  { concurrency: false },
  () => {
    it("GW-02: captured server logs and all response bodies never contain a key or the text after Bearer", () => {
      assert.ok(trackedSecrets.size > 0, "expected tracked key material");

      const logs = capturedServers.map((server) => server.getLogs()).join("\n");
      for (const secret of trackedSecrets) {
        assert.equal(
          logs.includes(secret),
          false,
          "server logs must not contain key material",
        );
        for (const body of capturedResponseBodies) {
          assert.equal(
            body.includes(secret),
            false,
            "response bodies must not contain key material",
          );
        }
      }
    });
  },
);
