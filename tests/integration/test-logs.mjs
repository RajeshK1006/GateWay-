import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { formatCostInr } from "../../src/lib/gateway/cost.ts";
import {
  assertNoSecrets,
  assertPageShell,
  assertTableHeadings,
  fetchLogsPage,
  getE2eOwnerOrg,
  readLogCostSummary,
  readLogSummary,
  runId,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";
import {
  cleanupRequestLogFixtures,
  seedRequestLogFixtures,
} from "../helpers/request-log-fixtures.mjs";

describe(
  "request logs page (read-only, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let summary;
    let orgId;
    let fixturePrefix;

    before(async () => {
      server = await startNextServer();
      const owner = await getE2eOwnerOrg(server);
      orgId = owner.orgId;

      const seeded = await seedRequestLogFixtures(sql, {
        orgId,
        fixtureRunId: runId,
        label: "logs_page",
        count: 55,
      });
      fixturePrefix = seeded.prefix;

      summary = await readLogSummary(orgId);
    });

    after(async () => {
      await cleanupRequestLogFixtures(sql, fixturePrefix);
      await server?.stop();
    });

    it("DB-02: renders the newest page with the required metadata columns", async () => {
      const result = await fetchLogsPage(server);

      assert.equal(result.status, 200);
      assertPageShell(result.html);
      assertNoSecrets(result.html);

      if (summary.count === 0) {
        assert.ok(result.html.includes("No requests yet"));
        assert.ok(
          result.html.includes(
            "Create an API key on /keys and send your first request.",
          ),
        );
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

    it("GW-09: renders INR cost formatting from stored values", async () => {
      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);

      const costs = await readLogCostSummary(orgId);
      if (costs.length === 0) {
        return;
      }

      const rendered = costs.map((value) => formatCostInr(value));

      assert.ok(rendered.some((value) => result.html.includes(value)));
    });

    it("DB-02: page 2 is bounded and handles datasets smaller than one page", async () => {
      const result = await fetchLogsPage(server, "?page=2");

      assert.equal(result.status, 200);
      assertPageShell(result.html);
      assertNoSecrets(result.html);

      if (summary.count > 50) {
        assertTableHeadings(result.html);
        assert.ok(
          result.html.replace(/<!--[\s\S]*?-->/g, "").includes("Page 2"),
        );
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
      assert.ok(
        server
          .getLogs()
          .includes("[logs] failed to provision user (auth"),
        "expected a safe database error reason in server logs",
      );
    });
  },
);
