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
  createStubProvider,
  postJson,
  readPricing,
  runId,
  sql,
  startNextServer,
  waitForLog,
} from "../helpers/test-logs-helpers.mjs";

const gatewayOwnership = getGatewayTestOwnership();
const fixtureModelName = `test_gw05_openai_${runId}`;
const fixtureModelId = `openai/${fixtureModelName}`;
const logTagPrefix = `gw-test-providers-${runId}`;

async function insertFixtureModel() {
  await sql.query(
    "delete from public.models where provider = 'openai' and model_name = $1",
    [fixtureModelName],
  );
  await sql.query(
    `insert into public.models
       (provider, model_name, input_usd_per_m, output_usd_per_m)
     values ('openai', $1, '1.000000', '2.000000')`,
    [fixtureModelName],
  );
}

async function deleteFixtureModel() {
  await sql.query(
    "delete from public.models where provider = 'openai' and model_name = $1",
    [fixtureModelName],
  );
}

async function deleteTestLogs() {
  await sql.query(
    "delete from public.request_logs where user_tag like $1",
    [`${logTagPrefix}%`],
  );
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

async function readValidModelIdsForConfiguredProviders() {
  const rows = await sql.query(
    `select provider, model_name
       from public.models
      where provider in ('groq', 'gemini', 'openai')
        and model_name is not null`,
  );

  return rows.map((row) => `${row.provider}/${row.model_name}`).sort();
}

async function assertSeededCost(row, provider, modelName) {
  const pricing = await readPricing(provider, modelName);
  assert.ok(pricing, `expected seeded pricing for ${provider}/${modelName}`);
  const usdToInr = parseUsdToInr(process.env.USD_TO_INR);
  assert.ok(usdToInr !== null, "expected USD_TO_INR in .env.local");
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
}

describe(
  "GW-05 multi-provider routing (stub providers, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let groqStub;
    let geminiStub;
    let openaiStub;

    before(async () => {
      await insertFixtureModel();
      groqStub = await createStubProvider();
      geminiStub = await createStubProvider();
      openaiStub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: groqStub.url,
        GEMINI_CHAT_COMPLETIONS_URL: geminiStub.url,
        OPENAI_CHAT_COMPLETIONS_URL: openaiStub.url,
        GROQ_API_KEY: "stub-groq-key",
        GEMINI_API_KEY: "stub-gemini-key",
        OPENAI_API_KEY: "stub-openai-key",
      });
    });

    after(async () => {
      try {
        await server?.stop();
      } finally {
        await Promise.allSettled([
          groqStub?.close(),
          geminiStub?.close(),
          openaiStub?.close(),
        ]);
        await deleteTestLogs();
        await deleteFixtureModel();
      }
    });

    it("GW-05: Gemini route reaches the Gemini stub and logs hidden thinking tokens as completion with seeded cost", async () => {
      groqStub.reset();
      geminiStub.reset();
      openaiStub.reset();
      geminiStub.setUsage({
        prompt_tokens: 11,
        completion_tokens: 1,
        total_tokens: 62,
      });
      const payload = {
        model: "gemini/gemini-3.1-flash-lite",
        messages: [{ role: "user", content: "hi" }],
        temperature: 0.2,
        max_tokens: 8,
      };
      const tag = `${logTagPrefix}-gemini-thinking`;

      const result = await postJson(server.baseUrl, payload, {
        ...authHeaders(),
        "x-gw-user": tag,
      });

      assert.equal(result.status, 200);
      assert.ok(result.contentType?.includes("application/json"));
      assert.deepEqual(result.json, geminiStub.getResponses()[0]);
      assert.equal(geminiStub.getRequestCount(), 1);
      assert.equal(groqStub.getRequestCount(), 0);
      assert.equal(openaiStub.getRequestCount(), 0);

      const received = geminiStub.getRequests()[0];
      assert.equal(received.headers.authorization, "Bearer stub-gemini-key");
      assert.deepEqual(received.body, {
        ...payload,
        model: "gemini-3.1-flash-lite",
      });

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.status, 200);
      assert.equal(row.provider, "gemini");
      assert.equal(row.model, "gemini-3.1-flash-lite");
      assert.equal(row.prompt_tokens, 11);
      assert.equal(row.completion_tokens, 51);
      assert.equal(row.org_id, gatewayOwnership.orgId);
      assert.equal(row.team_id, gatewayOwnership.teamId);
      assert.equal(row.key_id, gatewayOwnership.keyId);
      await assertSeededCost(row, "gemini", "gemini-3.1-flash-lite");
    });

    it("GW-05: Gemini normal usage keeps completion_tokens as-is and logs seeded cost", async () => {
      groqStub.reset();
      geminiStub.reset();
      openaiStub.reset();
      geminiStub.setUsage({
        prompt_tokens: 11,
        completion_tokens: 5,
        total_tokens: 16,
      });
      const tag = `${logTagPrefix}-gemini-normal`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "gemini/gemini-3.5-flash-lite",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.deepEqual(result.json, geminiStub.getResponses()[0]);
      assert.equal(geminiStub.getRequestCount(), 1);
      assert.equal(groqStub.getRequestCount(), 0);
      assert.equal(openaiStub.getRequestCount(), 0);

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.provider, "gemini");
      assert.equal(row.model, "gemini-3.5-flash-lite");
      assert.equal(row.prompt_tokens, 11);
      assert.equal(row.completion_tokens, 5);
      await assertSeededCost(row, "gemini", "gemini-3.5-flash-lite");
    });

    it("GW-05: Groq routing is unchanged, reasoning stays in completion_tokens and refreshed price is used", async () => {
      groqStub.reset();
      geminiStub.reset();
      openaiStub.reset();
      groqStub.setUsage({
        prompt_tokens: 75,
        completion_tokens: 20,
        total_tokens: 95,
        completion_tokens_details: { reasoning_tokens: 18 },
      });
      const payload = {
        model: "groq/openai/gpt-oss-120b",
        messages: [{ role: "user", content: "hi" }],
      };
      const tag = `${logTagPrefix}-groq-reasoning`;

      const result = await postJson(server.baseUrl, payload, {
        ...authHeaders(),
        "x-gw-user": tag,
      });

      assert.equal(result.status, 200);
      assert.deepEqual(result.json, groqStub.getResponses()[0]);
      assert.equal(groqStub.getRequestCount(), 1);
      assert.equal(geminiStub.getRequestCount(), 0);
      assert.equal(openaiStub.getRequestCount(), 0);
      assert.equal(
        groqStub.getRequests()[0].headers.authorization,
        "Bearer stub-groq-key",
      );
      assert.deepEqual(groqStub.getRequests()[0].body, {
        ...payload,
        model: "openai/gpt-oss-120b",
      });

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.provider, "groq");
      assert.equal(row.model, "openai/gpt-oss-120b");
      assert.equal(row.prompt_tokens, 75);
      assert.equal(row.completion_tokens, 20);
      const pricing = await readPricing("groq", "openai/gpt-oss-120b");
      assert.ok(pricing);
      assert.equal(Number(pricing.input_price), 0.33);
      assert.equal(Number(pricing.output_price), 0.71);
      await assertSeededCost(row, "groq", "openai/gpt-oss-120b");
    });

    it("GW-05: OpenAI route reaches the OpenAI stub and logs completion_tokens as-is with fixture price", async () => {
      groqStub.reset();
      geminiStub.reset();
      openaiStub.reset();
      openaiStub.setUsage({
        prompt_tokens: 11,
        completion_tokens: 5,
        total_tokens: 16,
        completion_tokens_details: { reasoning_tokens: 4 },
      });
      const tag = `${logTagPrefix}-openai`;

      const result = await postJson(
        server.baseUrl,
        {
          model: fixtureModelId,
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.deepEqual(result.json, openaiStub.getResponses()[0]);
      assert.equal(openaiStub.getRequestCount(), 1);
      assert.equal(groqStub.getRequestCount(), 0);
      assert.equal(geminiStub.getRequestCount(), 0);
      const received = openaiStub.getRequests()[0];
      assert.equal(received.headers.authorization, "Bearer stub-openai-key");
      assert.deepEqual(received.body, {
        model: fixtureModelName,
        messages: [{ role: "user", content: "hi" }],
      });

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.status, 200);
      assert.equal(row.provider, "openai");
      assert.equal(row.model, fixtureModelName);
      assert.equal(row.prompt_tokens, 11);
      assert.equal(row.completion_tokens, 5);
      assert.equal(row.org_id, gatewayOwnership.orgId);
      assert.equal(row.team_id, gatewayOwnership.teamId);
      assert.equal(row.key_id, gatewayOwnership.keyId);
      await assertSeededCost(row, "openai", fixtureModelName);
    });

    it("GW-05: valid model ids include configured Groq, Gemini and OpenAI rows", async () => {
      groqStub.reset();
      geminiStub.reset();
      openaiStub.reset();
      const tag = `${logTagPrefix}-valid-ids`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "gemini/does-not-exist",
          messages: [{ role: "user", content: "hi" }],
        },
        { ...authHeaders(), "x-gw-user": tag },
      );

      const validIds = await readValidModelIdsForConfiguredProviders();
      for (const seededId of [
        "groq/openai/gpt-oss-20b",
        "groq/openai/gpt-oss-120b",
        "groq/qwen/qwen3.8-27b",
        "gemini/gemini-3-flash-preview",
        "gemini/gemini-3.1-flash-lite",
        "gemini/gemini-3.5-flash-lite",
        "gemini/gemini-3.6-flash",
        "gemini/gemini-4-hydrogen",
        "gemini/gemini-helium",
      ]) {
        assert.ok(validIds.includes(seededId), `expected ${seededId}`);
      }
      assert.ok(validIds.includes(fixtureModelId));
      await assertModelNotFound(result, "gemini/does-not-exist", validIds);
      assert.equal(groqStub.getRequestCount(), 0);
      assert.equal(geminiStub.getRequestCount(), 0);
      assert.equal(openaiStub.getRequestCount(), 0);

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, gatewayOwnership);
      assert.equal(row.model, "gemini/does-not-exist");
      assert.equal(row.provider, null);
    });
  },
);

describe(
  "GW-05 unset provider keys are treated as not configured",
  { concurrency: false },
  () => {
    let server;
    let stub;

    before(async () => {
      await insertFixtureModel();
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GEMINI_CHAT_COMPLETIONS_URL: stub.url,
        OPENAI_CHAT_COMPLETIONS_URL: stub.url,
        GROQ_API_KEY: "stub-groq-key",
        GEMINI_API_KEY: " ",
        OPENAI_API_KEY: "",
      });
    });

    after(async () => {
      try {
        await server?.stop();
      } finally {
        await stub?.close();
        await deleteTestLogs();
        await deleteFixtureModel();
      }
    });

    it("GW-05: unset Gemini and OpenAI keys return 400 model_not_found and are absent from valid ids", async () => {
      const groqRows = await sql.query(
        `select provider, model_name
           from public.models
          where provider = 'groq' and model_name is not null`,
      );
      const validIds = groqRows
        .map((row) => `${row.provider}/${row.model_name}`)
        .sort();

      for (const requestedModel of [
        "gemini/gemini-3.1-flash-lite",
        fixtureModelId,
      ]) {
        stub.reset();
        const tag = `${logTagPrefix}-unset-${requestedModel.replace(/[^a-z0-9]/gi, "_")}`;

        const result = await postJson(
          server.baseUrl,
          {
            model: requestedModel,
            messages: [{ role: "user", content: "hi" }],
          },
          { ...authHeaders(), "x-gw-user": tag },
        );

        await assertModelNotFound(result, requestedModel, validIds);
        assert.equal(stub.getRequestCount(), 0);
        const validListPart =
          result.json.error.message.split("Valid model ids: ")[1] ?? "";
        assert.equal(validListPart.includes("gemini/"), false);
        assert.equal(validListPart.includes(fixtureModelName), false);

        const row = await waitForLog(tag);
        assertRejectedLog(row, 400, gatewayOwnership);
        assert.equal(row.model, requestedModel);
        assert.equal(row.provider, null);
      }
    });
  },
);
