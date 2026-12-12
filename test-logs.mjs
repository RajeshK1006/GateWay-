import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";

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

if (!realDatabaseUrl) {
  throw new Error(
    "DATABASE_URL is required. Run this test with: npm run test:logs",
  );
}

const sql = neon(realDatabaseUrl);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function fetchLogsPage(server, query = "") {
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

async function readLogSummary() {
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

function assertNoSecrets(html) {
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

function assertPageShell(html) {
  assert.ok(html.includes("<h1"));
  assert.ok(html.includes("Request logs"));
  assert.equal(html.includes("Request logs are temporarily unavailable"), false);
}

function assertTableHeadings(html) {
  assert.ok(html.includes("Timestamp"));
  assert.ok(html.includes("Model"));
  assert.ok(html.includes("Status"));
  assert.ok(html.includes("Prompt tokens"));
  assert.ok(html.includes("Completion tokens"));
  assert.ok(html.includes("Latency"));
}

describe(
  "request logs page (read-only, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let summary;

    before(async () => {
      summary = await readLogSummary();
      server = await startNextServer();
    });

    after(async () => {
      await server?.stop();
    });

    it("DB-02: renders the newest page with the required metadata columns", async () => {
      const result = await fetchLogsPage(server);

      assert.equal(result.status, 200);
      assertPageShell(result.html);
      assertNoSecrets(result.html);

      if (summary.count === 0) {
        assert.ok(result.html.includes("No request logs yet"));
        return;
      }

      assertTableHeadings(result.html);
      assert.ok(result.html.includes("Newest first"));
      assert.ok(result.html.includes("metadata only"));

      const firstRow = summary.rows[0];
      if (firstRow?.model) {
        assert.ok(result.html.includes(firstRow.model));
      }
    });

    it("DB-02: page 2 is bounded and handles datasets smaller than one page", async () => {
      const result = await fetchLogsPage(server, "?page=2");

      assert.equal(result.status, 200);
      assertPageShell(result.html);
      assertNoSecrets(result.html);

      if (summary.count > 50) {
        assertTableHeadings(result.html);
        assert.ok(result.html.includes("Page 2"));
      } else {
        assert.ok(result.html.includes("No request logs on this page"));
        assert.ok(result.html.includes("Back to latest"));
      }
    });

    it("DB-02: invalid page values fall back to the first page", async () => {
      for (const query of ["?page=abc", "?page=0", "?page=-3", "?page=2abc"]) {
        const result = await fetchLogsPage(server, query);

        assert.equal(result.status, 200);
        assertPageShell(result.html);
        if (summary.count > 0) {
          assertTableHeadings(result.html);
        }
        assertNoSecrets(result.html);
        assert.equal(
          result.html.includes("Request logs are temporarily unavailable"),
          false,
        );
      }
    });
  },
);

describe(
  "request logs page with a missing database",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer({ DATABASE_URL: " " });
    });

    after(async () => {
      await server?.stop();
    });

    it("DB-02: shows a generic error without leaking config", async () => {
      const result = await fetchLogsPage(server);

      assert.equal(result.status, 200);
      assert.ok(
        result.html.includes("Request logs are temporarily unavailable"),
      );
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
    });
  },
);

describe(
  "request logs page with a failed database query",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
      });
    });

    after(async () => {
      await server?.stop();
    });

    it("DB-02: shows a generic error without leaking config", async () => {
      const result = await fetchLogsPage(server);

      assert.equal(result.status, 200);
      assert.ok(
        result.html.includes("Request logs are temporarily unavailable"),
      );
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
    });
  },
);
