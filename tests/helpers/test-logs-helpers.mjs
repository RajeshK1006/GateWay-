/**
 * Shared helpers for the gateway and `/logs` Node test suites.
 *
 * Filter-specific helpers live in `test-log-filters.mjs`; this module holds
 * the server lifecycle, stub provider, gateway/log HTTP fetch and read-only
 * DEV database utilities used by `test-logging.mjs`, `test-routing.mjs`,
 * `test-logs.mjs`, `test-log-filters.mjs` and `test-models.mjs`.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import {
  getClerkTestAuthHeaders,
  getClerkTestUser,
} from "./clerk-test-session.mjs";

export const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const nextBin = path.join(
  projectRoot,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);

export const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export const realDatabaseUrl = process.env.DATABASE_URL?.trim();

if (!realDatabaseUrl) {
  throw new Error(
    "DATABASE_URL is required. Run the command with --env-file=.env.local (for example: npm run test:models).",
  );
}

export const sql = neon(realDatabaseUrl);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function wrongPasswordDatabaseUrl() {
  const url = new URL(realDatabaseUrl);
  url.password = `wrong-${runId}`;
  return url.toString();
}

export function getFreePort() {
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

export async function waitForServer(baseUrl, child, timeoutMs) {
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

export function stopNextServer(child) {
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

async function startNextProcess(command, envOverrides, label, timeoutMs) {
  const port = await getFreePort();
  const child = spawn(
    process.execPath,
    [nextBin, command, "-p", String(port)],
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
    await waitForServer(baseUrl, child, timeoutMs);
  } catch (error) {
    await stopNextServer(child);
    const detail = logs.trim();
    throw new Error(
      `${error.message}${detail ? `\n--- ${label} output ---\n${detail}` : ""}`,
    );
  }

  return {
    baseUrl,
    getLogs: () => logs,
    stop: () => stopNextServer(child),
  };
}

export async function startNextServer(envOverrides = {}) {
  return startNextProcess("dev", envOverrides, "next dev", 120000);
}

export function buildProductionApp() {
  const result = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: projectRoot,
    env: process.env,
    encoding: "utf8",
    timeout: 10 * 60 * 1000,
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  });

  assert.equal(
    result.status,
    0,
    `next build failed\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  );
}

export async function startProductionNextServer(envOverrides = {}) {
  return startNextProcess("start", envOverrides, "next start", 80000);
}

/**
 * Local OpenAI-compatible stub provider used by the gateway test suites.
 *
 * It records every received request and response so routing tests can assert
 * the forwarded body and passthrough without calling a real provider.
 */
export async function createStubProvider() {
  let mode = "usage";
  let customUsage;
  const requests = [];
  const responses = [];

  const server = createHttpServer((request, response) => {
    const chunks = [];

    request.on("data", (chunk) => chunks.push(chunk));

    request.on("end", () => {
      let requestBody = null;
      try {
        requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        requestBody = null;
      }

      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: requestBody,
      });

      if (mode === "error") {
        const errorBody = {
          error: {
            message: "stub provider failure",
            type: "server_error",
            code: "stub_error",
          },
        };

        responses.push(errorBody);
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify(errorBody));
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
      } else if (mode === "custom" && customUsage !== undefined) {
        body.usage = customUsage;
      }

      responses.push(body);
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
    setUsage(usage) {
      mode = "custom";
      customUsage = usage;
    },
    getRequests() {
      return requests;
    },
    getRequestCount() {
      return requests.length;
    },
    getResponses() {
      return responses;
    },
    reset() {
      requests.length = 0;
      responses.length = 0;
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

export async function findLatestLog(tag) {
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

export async function countLogs(tag) {
  const rows = await sql.query(
    "select count(*)::int as count from public.request_logs where user_tag = $1",
    [tag],
  );

  return rows[0]?.count ?? 0;
}

export async function waitForLog(tag, timeoutMs = 20000) {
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

export async function waitForNoLog(tag, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if ((await countLogs(tag)) > 0) {
      return false;
    }
    await sleep(250);
  }

  return true;
}

export async function waitForLogs(server, marker, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (server.getLogs().includes(marker)) {
      return true;
    }
    await sleep(250);
  }

  return server.getLogs().includes(marker);
}

export async function postJson(baseUrl, payload, headers = {}, rawBody) {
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

  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    headers: response.headers,
    text,
    json,
  };
}

export function assertRejectedLog(row, expectedStatus, expectedOwnership) {
  assert.ok(row, "expected a request_logs row");
  assert.equal(row.status, expectedStatus);
  assert.equal(row.prompt_tokens, 0);
  assert.equal(row.completion_tokens, 0);
  assert.equal(row.cost_inr, "0.000000");

  if (expectedOwnership === null) {
    assert.equal(row.org_id, null);
    assert.equal(row.team_id, null);
    assert.equal(row.key_id, null);
    return;
  }

  assert.ok(
    expectedOwnership &&
      typeof expectedOwnership === "object" &&
      Object.hasOwn(expectedOwnership, "orgId") &&
      Object.hasOwn(expectedOwnership, "teamId") &&
      Object.hasOwn(expectedOwnership, "keyId"),
    "assertRejectedLog requires expectedOwnership { orgId, teamId, keyId } or null",
  );
  assert.equal(row.org_id, expectedOwnership.orgId);
  assert.equal(row.team_id, expectedOwnership.teamId);
  assert.equal(row.key_id, expectedOwnership.keyId);
}

/**
 * Pricing is optional until the models migration is applied and the seed is
 * executed. Missing table/rows are treated as "no pricing" for the tests.
 */
export async function readPricing(provider, modelName) {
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

export async function fetchAuthenticatedPage(server, pathname) {
  let lastError;

  // Neon can occasionally take longer to answer the first request after an
  // idle period. GET is idempotent, so retry once on a client timeout.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const authHeaders = await getClerkTestAuthHeaders();
      const response = await fetch(`${server.baseUrl}${pathname}`, {
        headers: { accept: "text/html", ...authHeaders },
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });

      return { status: response.status, html: await response.text() };
    } catch (error) {
      lastError = error;

      if (error?.name !== "TimeoutError") {
        throw error;
      }
    }
  }

  const detail = server.getLogs?.().trim().slice(-2000);
  throw new Error(
    `${lastError?.message ?? "Request failed"}${
      detail ? `\n--- next dev output ---\n${detail}` : ""
    }`,
  );
}

export async function fetchLogsPage(server, query = "") {
  return fetchAuthenticatedPage(server, `/logs${query}`);
}

export async function fetchTeamsPage(server) {
  return fetchAuthenticatedPage(server, "/teams");
}

export async function fetchKeysPage(server) {
  return fetchAuthenticatedPage(server, "/keys");
}

export async function fetchDashboardPage(server, query = "") {
  return fetchAuthenticatedPage(server, `/dashboard${query}`);
}

export async function getE2eOwnerOrg(server) {
  const { findOwnerMembershipByClerkUserId } = await import(
    "./request-log-fixtures.mjs"
  );
  const { id: clerkUserId } = await getClerkTestUser();
  let owner = await findOwnerMembershipByClerkUserId(sql, clerkUserId);

  if (!owner && server) {
    // A signed-in `/logs` visit provisions the E2E user's row and owned org.
    await fetchLogsPage(server);
    owner = await findOwnerMembershipByClerkUserId(sql, clerkUserId);
  }

  if (!owner) {
    throw new Error("Unable to resolve the E2E user's owned org in DEV.");
  }

  return owner;
}

export async function readLogSummary(orgId) {
  assert.ok(orgId, "readLogSummary requires an orgId");
  const countRows = await sql.query(
    "select count(*)::int as count from public.request_logs where org_id = $1",
    [orgId],
  );
  const rows = await sql.query(
    `select id, model, status, prompt_tokens, completion_tokens, latency_ms,
            created_at
       from public.request_logs
      where org_id = $1
      order by id desc
      limit 50`,
    [orgId],
  );

  return { count: countRows[0]?.count ?? 0, rows };
}

export function assertNoSecrets(html) {
  const databaseUrl = new URL(realDatabaseUrl);

  assert.equal(html.includes(realDatabaseUrl), false);
  assert.equal(html.includes(databaseUrl.host), false);
  assert.equal(html.includes("DATABASE_URL"), false);
  assert.equal(html.includes("GROQ_API_KEY"), false);
  assert.equal(html.includes("postgres://"), false);
  assert.equal(html.includes("postgresql://"), false);

  if (databaseUrl.password) {
    assert.equal(html.includes(databaseUrl.password), false);
    assert.equal(html.includes(decodeURIComponent(databaseUrl.password)), false);
  }
}

export function assertPageShell(html) {
  assert.ok(html.includes("<h1"));
  assert.ok(html.includes("Request logs"));
  assert.equal(html.includes("Request logs are temporarily unavailable"), false);
}

export function assertTableHeadings(html) {
  assert.ok(html.includes("Timestamp"));
  assert.ok(html.includes("Model"));
  assert.ok(html.includes("Team"));
  assert.ok(html.includes("Status"));
  assert.ok(html.includes("Prompt tokens"));
  assert.ok(html.includes("Completion tokens"));
  assert.ok(html.includes("Cost"));
  assert.ok(html.includes("Latency"));
}

export async function readLogCostSummary(orgId) {
  assert.ok(orgId, "readLogCostSummary requires an orgId");
  const rows = await sql.query(
    `select cost_inr::text as cost_inr
       from public.request_logs
      where org_id = $1
      order by id desc
      limit 50`,
    [orgId],
  );

  return rows.map((row) => row.cost_inr);
}

export const PAGE_SIZE = 50;
