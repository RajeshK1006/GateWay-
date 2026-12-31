import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  calculateCostInr,
  parseUsdToInr,
} from "../../src/lib/gateway/cost.ts";
import {
  authHeaders,
  getGatewayTestOwnership,
} from "../helpers/gateway-test-key.mjs";
import {
  assertRejectedLog,
  countLogs,
  createStubProvider,
  postJson,
  readPricing,
  runId,
  startNextServer,
  waitForLog,
  waitForLogs,
  waitForNoLog,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const logFailureMarker =
  "[request-logging] failed to write request_logs row";
const gatewayOwnership = getGatewayTestOwnership();

if (!process.env.GROQ_API_KEY) {
  throw new Error(
    "GROQ_API_KEY is required for the live Groq success test. Configure .env.local first.",
  );
}

describe(
  "normal gateway (live Groq, DEV database)",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer();
    });

    after(async () => {
      await server?.stop();
    });

    it("GW-08: successful Groq request inserts a complete log row", async () => {
      const tag = `gw-test-success-${runId}`;
      const modelName = "openai/gpt-oss-20b";
      const model = `groq/${modelName}`;

      const result = await postJson(
        server.baseUrl,
        {
          model,
          messages: [
            { role: "user", content: "Reply with the single word: ok" },
          ],
        },
        { ...authHeaders(), "x-gw-user": tag, "x-gw-feature": "logging-test" },
      );

      assert.equal(result.status, 200);
      assert.ok(Array.isArray(result.json?.choices));

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.status, 200);
      assert.equal(row.model, modelName);
      assert.equal(row.provider, "groq");
      assert.ok(
        row.prompt_tokens > 0,
        `expected prompt_tokens > 0, got ${row.prompt_tokens}`,
      );
      assert.ok(
        row.completion_tokens > 0,
        `expected completion_tokens > 0, got ${row.completion_tokens}`,
      );
      // Pricing is seeded outside this test suite. When the migration is
      // applied, the seed is executed and USD_TO_INR is valid, a priced Groq
      // model must produce a non-zero six-decimal INR cost.
      const pricing = await readPricing("groq", modelName);
      const usdToInr = parseUsdToInr(process.env.USD_TO_INR);
      if (usdToInr !== null && pricing) {
        assert.ok(Number(row.cost_inr) > 0);
      } else {
        assert.equal(row.cost_inr, "0.000000");
      }
      assert.ok(row.latency_ms >= 0);
      assert.equal(row.user_tag, tag);
      assert.equal(row.feature_tag, "logging-test");
      assert.equal(row.org_id, gatewayOwnership.orgId);
      assert.equal(row.team_id, gatewayOwnership.teamId);
      assert.equal(row.key_id, gatewayOwnership.keyId);
      assert.equal(row.created_by, null);
      assert.equal(row.updated_by, null);
    });

    it("GW-08: invalid JSON is rejected and logged", async () => {
      const tag = `gw-test-invalid-json-${runId}`;

      const result = await postJson(
        server.baseUrl,
        undefined,
        { ...authHeaders(), "x-gw-user": tag },
        "{",
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, gatewayOwnership);
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });

    it("GW-08: invalid request body is rejected and logged", async () => {
      const tag = `gw-test-invalid-body-${runId}`;

      const result = await postJson(
        server.baseUrl,
        { messages: [] },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, gatewayOwnership);
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });
  },
);

describe(
  "stub provider scenarios",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-08: missing token usage defaults to zero tokens and cost", async () => {
      stub.setMode("no-usage");
      const tag = `gw-test-no-usage-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(row.status, 200);
      assert.equal(row.model, "openai/gpt-oss-20b");
      assert.equal(row.provider, "groq");
      assert.equal(row.prompt_tokens, 0);
      assert.equal(row.completion_tokens, 0);
      assert.equal(row.cost_inr, "0.000000");
    });

    it("GW-08: provider non-2xx response is passed through and its status is logged", async () => {
      stub.setMode("error");
      const tag = `gw-test-provider-503-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.code, "stub_error");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 503, gatewayOwnership);
      assert.equal(row.model, "openai/gpt-oss-20b");
      assert.equal(row.provider, "groq");
    });

    it("GW-10: x-gw-user and x-gw-feature are stored", async () => {
      stub.setMode("usage");
      const tag = `gw-test-tags-${runId}`;
      const feature = `feature-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag, "x-gw-feature": feature },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(row.user_tag, tag);
      assert.equal(row.feature_tag, feature);
      assert.equal(row.prompt_tokens, 11);
      assert.equal(row.completion_tokens, 5);
    });

    it("GW-09: seeded pricing produces a calculated cost when available", async () => {
      stub.setMode("usage");
      const tag = `gw-test-cost-${runId}`;
      const modelName = "openai/gpt-oss-20b";
      const model = `groq/${modelName}`;

      const result = await postJson(
        server.baseUrl,
        {
          model,
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(row.model, modelName);
      assert.equal(row.provider, "groq");
      const pricing = await readPricing("groq", modelName);
      const usdToInr = parseUsdToInr(process.env.USD_TO_INR);

      if (!pricing || usdToInr === null) {
        // Without a valid exchange rate the gateway safely records zero cost.
        assert.equal(row.cost_inr, "0.000000");
        return;
      }

      const expected = calculateCostInr(
        {
          inputUsdPerM: pricing.input_price,
          outputUsdPerM: pricing.output_price,
        },
        {
          promptTokens: row.prompt_tokens,
          completionTokens: row.completion_tokens,
        },
        usdToInr,
      );
      assert.equal(expected.reason, undefined);
      // Both the stored numeric(12,6) value and calculateCostInr now use six
      // decimals, so their text representations can be compared exactly.
      assert.equal(row.cost_inr, expected.costInr);
    });

    it("GW-08: only metadata is stored, never prompt/response/credentials", async () => {
      stub.setMode("usage");
      const tag = `gw-test-privacy-${runId}`;
      const promptMarker = `PROMPT_MARKER_${runId}`;
      const keyMarker = authHeaders().authorization.slice("Bearer ".length);

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: promptMarker }],
        },
        {
          ...authHeaders(),
          "x-gw-user": tag,
        },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      const serialized = JSON.stringify(row);

      assert.equal(serialized.includes(promptMarker), false);
      assert.equal(serialized.includes(keyMarker), false);
      assert.equal(serialized.includes("stub response"), false);
      assert.equal(Object.hasOwn(row, "prompt"), false);
      assert.equal(Object.hasOwn(row, "response"), false);
      assert.equal(Object.hasOwn(row, "ip"), false);
    });

    it("GW-08: network failure returns 502 and is logged", async () => {
      await stub.close();
      stub = null;

      const tag = `gw-test-network-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 502);
      assert.equal(result.json?.error?.code, "provider_unreachable");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 502, gatewayOwnership);
      assert.equal(row.model, "openai/gpt-oss-20b");
      assert.equal(row.provider, "groq");
    });
  },
);

describe(
  "invalid USD_TO_INR",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        USD_TO_INR: "not-a-number",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-09: invalid exchange rate leaves the response intact and records zero cost", async () => {
      stub.setMode("usage");
      const tag = `gw-test-invalid-rate-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.equal(result.json?.choices?.[0]?.message?.content, "stub response");

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(row.model, "openai/gpt-oss-20b");
      assert.equal(row.provider, "groq");
      assert.equal(row.cost_inr, "0.000000");
    });
  },
);

describe(
  "missing database",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        DATABASE_URL: " ",
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        UPSTASH_REDIS_REST_URL: "",
        UPSTASH_REDIS_REST_TOKEN: "",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-02: missing database returns 503 key_lookup_unavailable and no log row is written", async () => {
      stub.setMode("usage");
      const tag = `gw-test-no-db-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.type, "server_error");
      assert.equal(result.json?.error?.code, "key_lookup_unavailable");
      assert.equal(typeof result.json?.error?.message, "string");
      assert.equal(result.json.error.message.includes("DATABASE_URL"), false);
      assert.equal(result.json.error.message.includes("postgres"), false);
      assert.equal(stub.getRequestCount(), 0);
      assert.equal(await waitForNoLog(tag), true);
      assert.equal(server.getLogs().includes(logFailureMarker), false);
      assert.ok(
        server.getLogs().includes("[gateway] key lookup failed ("),
        "expected a safe key lookup error reason in server logs",
      );
    });
  },
);

describe(
  "database insertion failure",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      stub = await createStubProvider();
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        UPSTASH_REDIS_REST_URL: "",
        UPSTASH_REDIS_REST_TOKEN: "",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-02: key lookup failure returns 503, skips the provider and the insert failure is isolated", async () => {
      stub.setMode("usage");
      const tag = `gw-test-bad-db-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.type, "server_error");
      assert.equal(result.json?.error?.code, "key_lookup_unavailable");
      assert.equal(stub.getRequestCount(), 0);
      assert.ok(
        server
          .getLogs()
          .includes("[gateway] key lookup failed (auth"),
        "expected a safe lookup error reason in server logs",
      );

      const markerSeen = await waitForLogs(server, logFailureMarker);
      assert.ok(
        markerSeen,
        "expected the isolated database error marker in server logs",
      );
      assert.ok(
        server
          .getLogs()
          .includes("[request-logging] failed to write request_logs row (auth"),
        "expected a safe insert error reason in server logs",
      );
      assert.equal(await countLogs(tag), 0);
    });
  },
);
