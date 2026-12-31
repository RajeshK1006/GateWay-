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
  sql,
  startNextServer,
  waitForLog,
  waitForNoLog,
} from "../helpers/test-logs-helpers.mjs";

const MODEL_20B = "openai/gpt-oss-20b";
const MODEL_120B = "openai/gpt-oss-120b";
const PREFIXED_20B = `groq/${MODEL_20B}`;
const PREFIXED_120B = `groq/${MODEL_120B}`;
const gatewayOwnership = getGatewayTestOwnership();

async function readValidGroqModelIds() {
  const rows = await sql.query(
    `select provider, model_name
       from public.models
      where provider = 'groq' and model_name is not null`,
  );

  return rows.map((row) => `${row.provider}/${row.model_name}`).sort();
}

async function assertModelNotFound(result, requestedModel, expectedValidIds) {
  assert.equal(result.status, 400);
  assert.ok(result.json && typeof result.json === "object");
  assert.deepEqual(Object.keys(result.json), ["error"]);
  const { error } = result.json;
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "type"]);
  assert.equal(error.type, "invalid_request_error");
  assert.equal(error.code, "model_not_found");
  assert.equal(typeof error.message, "string");
  assert.ok(
    error.message.includes(requestedModel),
    `expected message to name "${requestedModel}", got: ${error.message}`,
  );
  assert.ok(
    error.message.includes(
      `Valid model ids: ${expectedValidIds.join(", ")}.`,
    ),
    `expected sorted valid ids, got: ${error.message}`,
  );
}

describe(
  "model routing (stub provider, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let stub;
    let validIds;

    before(async () => {
      validIds = await readValidGroqModelIds();
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        // Keep this suite Groq-only: unset-key providers are not configured,
        // so only Groq ids are valid here (multi-provider ids are covered by
        // `test-providers.mjs`).
        GEMINI_API_KEY: "",
        OPENAI_API_KEY: "",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-05: routes a prefixed model with only model replaced and passes the response through", async () => {
      stub.reset();
      stub.setMode("usage");
      const payload = {
        model: PREFIXED_20B,
        messages: [{ role: "user", content: "hi" }],
        temperature: 0.2,
        max_tokens: 32,
        stream: false,
        user: "gw05-routing-test",
      };

      const result = await postJson(server.baseUrl, payload, {
        ...authHeaders(),
        "x-gw-user": `gw-test-routing-forward-${runId}`,
      });

      assert.equal(result.status, 200);
      assert.ok(result.contentType?.includes("application/json"));
      assert.deepEqual(result.json, stub.getResponses()[0]);

      const requests = stub.getRequests();
      assert.equal(requests.length, 1);
      assert.deepEqual(requests[0].body, {
        ...payload,
        model: MODEL_20B,
      });
    });

    it("GW-05: a model_name containing '/' is split only at the first '/'", async () => {
      stub.reset();
      stub.setMode("usage");
      const payload = {
        model: PREFIXED_120B,
        messages: [{ role: "user", content: "hi" }],
      };

      const result = await postJson(server.baseUrl, payload, {
        ...authHeaders(),
        "x-gw-user": `gw-test-routing-split-${runId}`,
      });

      assert.equal(result.status, 200);
      assert.equal(stub.getRequestCount(), 1);
      assert.deepEqual(stub.getRequests()[0].body, {
        ...payload,
        model: MODEL_120B,
      });
    });

    it("GW-05: a successful routed request logs provider groq, resolved model and GW-09 cost", async () => {
      stub.reset();
      stub.setMode("usage");
      const tag = `gw-test-routing-success-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: PREFIXED_20B,
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag, "x-gw-feature": "routing-test" },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.status, 200);
      assert.equal(row.provider, "groq");
      assert.equal(row.model, MODEL_20B);
      assert.equal(row.prompt_tokens, 11);
      assert.equal(row.completion_tokens, 5);
      assert.equal(row.user_tag, tag);
      assert.equal(row.feature_tag, "routing-test");

      const pricing = await readPricing("groq", MODEL_20B);
      const usdToInr = parseUsdToInr(process.env.USD_TO_INR);

      if (!pricing || usdToInr === null) {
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
      assert.equal(row.cost_inr, expected.costInr);
      assert.ok(Number(row.cost_inr) > 0);
    });

    it("GW-05: unknown model returns 400 model_not_found with valid ids and skips the provider", async () => {
      stub.reset();
      const tag = `gw-test-routing-unknown-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "groq/does-not-exist",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      await assertModelNotFound(result, "groq/does-not-exist", validIds);
      assert.equal(stub.getRequestCount(), 0);

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, gatewayOwnership);
      assert.equal(row.model, "groq/does-not-exist");
      assert.equal(row.provider, null);
    });

    it("GW-05: no '/', '/x' and 'groq/' return 400 model_not_found and skip the provider", async () => {
      for (const model of ["gpt-oss-20b", "/x", "groq/"]) {
        stub.reset();
        const tag = `gw-test-routing-malformed-${runId}-${model.replace(/[^a-z0-9]/gi, "_")}`;

        const result = await postJson(
          server.baseUrl,
          {
            model,
            messages: [{ role: "user", content: "hi" }],
          },
          { ...authHeaders(), "x-gw-user": tag },
        );

        await assertModelNotFound(result, model, validIds);
        assert.equal(stub.getRequestCount(), 0);

        const row = await waitForLog(tag);
        assertRejectedLog(row, 400, gatewayOwnership);
        assert.equal(row.model, model);
        assert.equal(row.provider, null);
      }
    });

    it("GW-05: a known model_name under an unknown provider returns 400 and skips the provider", async () => {
      stub.reset();
      const requestedModel = `foo/${MODEL_20B}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: requestedModel,
          messages: [{ role: "user", content: "hi" }],
        },
        authHeaders(),
      );

      await assertModelNotFound(result, requestedModel, validIds);
      assert.equal(stub.getRequestCount(), 0);
    });

    it("GW-05: an unprefixed old-style model id returns 400 and skips the provider", async () => {
      stub.reset();
      const requestedModel = MODEL_20B;

      const result = await postJson(
        server.baseUrl,
        {
          model: requestedModel,
          messages: [{ role: "user", content: "hi" }],
        },
        authHeaders(),
      );

      await assertModelNotFound(result, requestedModel, validIds);
      assert.equal(stub.getRequestCount(), 0);
    });
  },
);

describe(
  "model routing with missing database",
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

    it("GW-02: missing database returns 503 key_lookup_unavailable, skips the provider and writes no row", async () => {
      stub.setMode("usage");
      const tag = `gw-test-routing-no-db-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: PREFIXED_20B,
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 503);
      assert.deepEqual(Object.keys(result.json), ["error"]);
      assert.equal(result.json.error.type, "server_error");
      assert.equal(result.json.error.code, "key_lookup_unavailable");
      assert.equal(typeof result.json.error.message, "string");
      assert.equal(result.json.error.message.includes("DATABASE_URL"), false);
      assert.equal(result.json.error.message.includes("postgres"), false);
      assert.equal(result.json.error.message.includes("neon"), false);
      assert.equal(stub.getRequestCount(), 0);
      assert.equal(await waitForNoLog(tag), true);
      assert.equal(await countLogs(tag), 0);
      assert.ok(
        server.getLogs().includes("[gateway] key lookup failed ("),
        "expected a safe key lookup error reason in server logs",
      );
    });
  },
);
