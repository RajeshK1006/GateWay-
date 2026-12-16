/**
 * Shared helpers for the `/logs` Node test suites.
 *
 * Filter-specific helpers live in `test-log-filters.mjs`; this module only
 * contains the server lifecycle, HTTP fetch and read-only DEV database
 * utilities used by both `/logs` test files.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";

export const projectRoot = path.dirname(fileURLToPath(import.meta.url));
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

export async function startNextServer(envOverrides = {}) {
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
    const detail = logs.trim();
    throw new Error(
      `${error.message}${detail ? `\n--- next dev output ---\n${detail}` : ""}`,
    );
  }

  return {
    baseUrl,
    getLogs: () => logs,
    stop: () => stopNextServer(child),
  };
}

export async function fetchLogsPage(server, query = "") {
  let lastError;

  // Neon can occasionally take longer to answer the first request after an
  // idle period. GET is idempotent, so retry once on a client timeout.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${server.baseUrl}/logs${query}`, {
        headers: { accept: "text/html" },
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

export async function readLogSummary() {
  const countRows = await sql.query(
    "select count(*)::int as count from public.request_logs",
  );
  const rows = await sql.query(
    `select id, model, status, prompt_tokens, completion_tokens, latency_ms,
            created_at
       from public.request_logs
      order by id desc
      limit 50`,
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
  assert.ok(html.includes("Status"));
  assert.ok(html.includes("Prompt tokens"));
  assert.ok(html.includes("Completion tokens"));
  assert.ok(html.includes("Cost"));
  assert.ok(html.includes("Latency"));
}

export async function readLogCostSummary() {
  const rows = await sql.query(
    `select cost_inr::text as cost_inr
       from public.request_logs
      order by id desc
      limit 50`,
  );

  return rows.map((row) => row.cost_inr);
}

export const PAGE_SIZE = 50;
