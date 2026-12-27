// Production-mode regression checks for Cache Components partial prerender
// pages. Runs `next build`, then `next start` for a healthy and a bad database.
//
// Run with:
//   npm run test:prod-pages
//
// Do not run while another `next dev` or `next build` is using this project.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  assertNoSecrets,
  buildProductionApp,
  fetchKeysPage,
  fetchLogsPage,
  fetchTeamsPage,
  sleep,
  startProductionNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const failedLogLine = /\[(?:logs|teams|keys)\] failed to (?:load|provision)/;

function safeProvisionReason(prefix) {
  return new RegExp(
    `\\[${prefix}\\] failed to provision user \\((?:timeout|network|auth|query|unknown)(?:: [0-9A-Z]{5})?\\)`,
  );
}

before(() => {
  buildProductionApp();
});

describe(
  "production build with a healthy database",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startProductionNextServer();
    });

    after(async () => {
      await server?.stop();
    });

    it("renders /logs, /teams and /keys signed in without false error logs", async () => {
      const logs = await fetchLogsPage(server);
      const teams = await fetchTeamsPage(server);
      const keys = await fetchKeysPage(server);

      for (const result of [logs, teams, keys]) {
        assert.equal(result.status, 200);
        assertNoSecrets(result.html);
      }

      assert.equal(
        logs.html.includes("Request logs are temporarily unavailable"),
        false,
      );
      assert.equal(
        teams.html.includes("Teams are temporarily unavailable"),
        false,
      );
      assert.equal(
        keys.html.includes("API keys are temporarily unavailable"),
        false,
      );

      // Dynamic content must be streamed, not only the static Suspense shell.
      assert.ok(
        logs.html.includes("No requests yet") ||
          logs.html.includes("Timestamp"),
        "expected streamed /logs content",
      );
      assert.ok(teams.html.includes("Team list"));
      assert.ok(keys.html.includes("API key list"));

      await sleep(250);
      const unexpectedLines = server
        .getLogs()
        .split(/\r?\n/)
        .filter((line) => failedLogLine.test(line));

      assert.deepEqual(
        unexpectedLines,
        [],
        `expected no false page error logs, got:\n${unexpectedLines.join("\n")}`,
      );
    });
  },
);

describe(
  "production build with a bad database URL",
  { concurrency: false },
  () => {
    let server;
    let badDatabaseUrl;

    before(async () => {
      badDatabaseUrl = wrongPasswordDatabaseUrl();
      server = await startProductionNextServer({ DATABASE_URL: badDatabaseUrl });
    });

    after(async () => {
      await server?.stop();
    });

    it("shows generic error states and logs safe reasons for /logs, /teams and /keys", async () => {
      const logs = await fetchLogsPage(server);
      const teams = await fetchTeamsPage(server);
      const keys = await fetchKeysPage(server);

      for (const result of [logs, teams, keys]) {
        assert.equal(result.status, 200);
        assert.ok(result.html.includes("Try again"));
        assertNoSecrets(result.html);
      }

      assert.ok(
        logs.html.includes("Request logs are temporarily unavailable"),
      );
      assert.ok(teams.html.includes("Teams are temporarily unavailable"));
      assert.ok(keys.html.includes("API keys are temporarily unavailable"));

      await sleep(250);
      const output = server.getLogs();
      assert.match(output, safeProvisionReason("logs"));
      assert.match(output, safeProvisionReason("teams"));
      assert.match(output, safeProvisionReason("keys"));
      assert.equal(
        output.includes(new URL(badDatabaseUrl).password),
        false,
        "server logs must not contain the database password",
      );
    });
  },
);
