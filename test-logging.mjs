import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import {
  calculateCostInr,
  parseUsdToInr,
} from "./src/lib/gateway/cost.ts";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const nextBin = path.join(
  projectRoot,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const realDatabaseUrl = process.env.DATABASE_URL?.trim();
const logFailureMarker =
  "[request-logging] failed to write request_logs row";

if (!realDatabaseUrl) {
  throw new Error(
    "DATABASE_URL is required. Run this test with: npm run test:logging",
  );
}

if (!process.env.GROQ_API_KEY) {
  throw new Error(
    "GROQ_API_KEY is required for the live Groq success test. Configure .env.local first.",
  );
}

const sql = neon(realDatabaseUrl);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Pricing is optional until the generated migration is applied and the seed is
 * executed. Missing table/rows are treated as "no pricing" for these tests.
 */
async function readPricing(provider, modelName) {
  try {
    const rows = await sql.query(
      `select input_usd_per_m::text as input_price,
              output_usd_per_m::text as output_price
         from public.models
        where provider = $1 and model_name = $2
        limit 2`,
      [provider, modelName],
    );

    return rows.length === 1 ? rows[0] : null;
  } catch {
    return null;
  }
}

function wrongPasswordDatabaseUrl() {
  const url = new URL(realDatabaseUrl);
  url.password = `wrong-${runId}`;
  return url.toString();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function createStubProvider() {
  let mode = "usage";

  const server = createHttpServer((request, response) => {
    request.resume();

    request.on("end", () => {
      if (mode === "error") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: {
              message: "stub provider failure",
              type: "server_error",
              code: "stub_error",
            },
          }),
        );
        return;
      }

      const body = {
        id: "chatcmpl-stub",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: "stub-model",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "stub response" },
            finish_reason: "stop",
          },
        ],
      };

      if (mode === "usage") {
        body.usage = {
          prompt_tokens: 11,
          completion_tokens: 5,
          total_tokens: 16,
        };
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });

  const port = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });

  return {
    url: `http://127.0.0.1:${port}/chat/completions`,
    setMode(nextMode) {
      mode = nextMode;
    },
    async close() {
      if (!server.listening) {
        return;
      }
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function waitForServer(baseUrl, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("Next.js dev server exited before becoming ready.");
    }

    try {
      await fetch(baseUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(2000),
      });
      return;
    } catch {
      // Server is still starting.
    }

    await sleep(500);
  }

  throw new Error("Next.js dev server did not become ready in time.");
}

function stopNextServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };

    child.once("exit", finish);

    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }

    setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
      finish();
    }, 10000).unref();
  });
}

async function startNextServer(envOverrides = {}) {
  const port = await getFreePort();
  const child = spawn(
    process.execPath,
    [nextBin, "dev", "-p", String(port)],
    {
      cwd: projectRoot,
      env: { ...process.env, ...envOverrides },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await waitForServer(baseUrl, child, 120000);
  } catch (error) {
    await stopNextServer(child);
    throw error;
  }

  return {
    baseUrl,
    getLogs: () => logs,
    stop: () => stopNextServer(child),
  };
}

async function findLatestLog(tag) {
  const rows = await sql.query(
    `select id, org_id, team_id, key_id, model, provider, prompt_tokens,
            completion_tokens, cost_inr, latency_ms, status, user_tag,
            feature_tag, created_by, updated_by, created_at, updated_at
       from public.request_logs
      where user_tag = $1
      order by id desc
      limit 1`,
    [tag],
  );

  return rows[0] ?? null;
}

async function countLogs(tag) {
  const rows = await sql.query(
    "select count(*)::int as count from public.request_logs where user_tag = $1",
    [tag],
  );

  return rows[0]?.count ?? 0;
}

async function waitForLog(tag, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const row = await findLatestLog(tag);
      if (row) {
        return row;
      }
    } catch (error) {
      lastError = error;
    }

    await sleep(250);
  }

  if (lastError) {
    throw lastError;
  }

  return null;
}

async function waitForNoLog(tag, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if ((await countLogs(tag)) > 0) {
      return false;
    }
    await sleep(250);
  }

  return true;
}

async function waitForLogs(server, marker, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (server.getLogs().includes(marker)) {
      return true;
    }
    await sleep(250);
  }

  return server.getLogs().includes(marker);
}

async function postJson(baseUrl, payload, headers = {}, rawBody) {
  const response = await fetch(`${baseUrl}/api/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: rawBody ?? JSON.stringify(payload),
    signal: AbortSignal.timeout(60000),
  });

  const text = await response.text();
  let json = null;

  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: response.status, text, json };
}

function assertRejectedLog(row, expectedStatus) {
  assert.ok(row, "expected a request_logs row");
  assert.equal(row.status, expectedStatus);
  assert.equal(row.prompt_tokens, 0);
  assert.equal(row.completion_tokens, 0);
  assert.equal(Number(row.cost_inr), 0);
  assert.equal(row.org_id, null);
  assert.equal(row.team_id, null);
  assert.equal(row.key_id, null);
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
      const model = "openai/gpt-oss-20b";

      const result = await postJson(
        server.baseUrl,
        {
          model,
          messages: [
            { role: "user", content: "Reply with the single word: ok" },
          ],
        },
        { "x-gw-user": tag, "x-gw-feature": "logging-test" },
      );

      assert.equal(result.status, 200);
      assert.ok(Array.isArray(result.json?.choices));

      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row");
      assert.equal(row.status, 200);
      assert.equal(row.model, model);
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
      // model must produce a non-zero four-decimal INR cost.
      const pricing = await readPricing("groq", model);
      const usdToInr = parseUsdToInr(process.env.USD_TO_INR);
      if (usdToInr !== null && pricing) {
        assert.ok(Number(row.cost_inr) > 0);
      } else {
        assert.equal(Number(row.cost_inr), 0);
      }
      assert.ok(row.latency_ms >= 0);
      assert.equal(row.user_tag, tag);
      assert.equal(row.feature_tag, "logging-test");
      assert.equal(row.org_id, null);
      assert.equal(row.team_id, null);
      assert.equal(row.key_id, null);
      assert.equal(row.created_by, null);
      assert.equal(row.updated_by, null);
    });

    it("GW-08: invalid JSON is rejected and logged", async () => {
      const tag = `gw-test-invalid-json-${runId}`;

      const result = await postJson(
        server.baseUrl,
        undefined,
        { "x-gw-user": tag },
        "{",
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400);
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });

    it("GW-08: invalid request body is rejected and logged", async () => {
      const tag = `gw-test-invalid-body-${runId}`;

      const result = await postJson(
        server.baseUrl,
        { messages: [] },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 400);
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
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(row.status, 200);
      assert.equal(row.model, "stub-model");
      assert.equal(row.provider, "groq");
      assert.equal(row.prompt_tokens, 0);
      assert.equal(row.completion_tokens, 0);
      assert.equal(Number(row.cost_inr), 0);
    });

    it("GW-08: provider non-2xx response is passed through and its status is logged", async () => {
      stub.setMode("error");
      const tag = `gw-test-provider-503-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.code, "stub_error");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 503);
      assert.equal(row.model, "stub-model");
      assert.equal(row.provider, "groq");
    });

    it("GW-10: x-gw-user and x-gw-feature are stored", async () => {
      stub.setMode("usage");
      const tag = `gw-test-tags-${runId}`;
      const feature = `feature-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag, "x-gw-feature": feature },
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
      const model = "openai/gpt-oss-20b";

      const result = await postJson(
        server.baseUrl,
        {
          model,
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 200);

      const row = await waitForLog(tag);
      assert.ok(row);
      const pricing = await readPricing("groq", model);
      const usdToInr = parseUsdToInr(process.env.USD_TO_INR);

      if (!pricing || usdToInr === null) {
        // Without a valid exchange rate the gateway safely records zero cost.
        assert.equal(Number(row.cost_inr), 0);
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
      // numeric(12,6) returns trailing zeroes (for example 0.000200) while
      // calculateCostInr returns a four-decimal string (0.0002); compare the
      // amount, not the raw textual representation.
      assert.equal(Number(row.cost_inr), Number(expected.costInr));
    });

    it("GW-08: only metadata is stored, never prompt/response/credentials", async () => {
      stub.setMode("usage");
      const tag = `gw-test-privacy-${runId}`;
      const promptMarker = `PROMPT_MARKER_${runId}`;
      const keyMarker = `gw_test_key_should_not_be_stored_${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "stub-model",
          messages: [{ role: "user", content: promptMarker }],
        },
        {
          "x-gw-user": tag,
          authorization: `Bearer ${keyMarker}`,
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
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 502);
      assert.equal(result.json?.error?.code, "provider_unreachable");

      const row = await waitForLog(tag);
      assertRejectedLog(row, 502);
      assert.equal(row.model, "stub-model");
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
          model: "openai/gpt-oss-20b",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.equal(result.json?.choices?.[0]?.message?.content, "stub response");

      const row = await waitForLog(tag);
      assert.ok(row);
      assert.equal(Number(row.cost_inr), 0);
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
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-08: gateway response is unaffected and no log row is written", async () => {
      stub.setMode("usage");
      const tag = `gw-test-no-db-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.equal(
        result.json?.choices?.[0]?.message?.content,
        "stub response",
      );
      assert.equal(await waitForNoLog(tag), true);
      assert.equal(server.getLogs().includes(logFailureMarker), false);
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
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-08: gateway response is unaffected and the insert failure is isolated", async () => {
      stub.setMode("usage");
      const tag = `gw-test-bad-db-${runId}`;

      const result = await postJson(
        server.baseUrl,
        {
          model: "stub-model",
          messages: [{ role: "user", content: "hi" }],
        },
        { "x-gw-user": tag },
      );

      assert.equal(result.status, 200);
      assert.equal(
        result.json?.choices?.[0]?.message?.content,
        "stub response",
      );

      const markerSeen = await waitForLogs(server, logFailureMarker);
      assert.ok(
        markerSeen,
        "expected the isolated database error marker in server logs",
      );
      assert.equal(await countLogs(tag), 0);
    });
  },
);
