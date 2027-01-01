/**
 * S10 (GW-08 / DB-02): request_logs ownership and `/logs` org scoping.
 *
 * Covers gateway ownership propagation (success, 400s, revoked/unknown keys,
 * lookup failure), data-layer isolation between two test orgs, hiding of
 * org_id NULL legacy rows, the Team column, and signed-in `/logs` org scoping.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  authHeaders,
  getGatewayTestContext,
  getGatewayTestOwnership,
} from "../helpers/gateway-test-key.mjs";
import {
  assertNoSecrets,
  assertPageShell,
  assertRejectedLog,
  assertTableHeadings,
  createStubProvider,
  fetchLogsPage,
  getE2eOwnerOrg,
  postJson,
  runId,
  sql,
  startNextServer,
  waitForLog,
  waitForLogs,
  waitForNoLog,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";
import {
  cleanupRequestLogFixtures,
  insertUnownedLogFixture,
  seedRequestLogFixtures,
  TEST_S10_PREFIX,
} from "../helpers/request-log-fixtures.mjs";

// gateway-test-key.mjs registers the TypeScript import hooks before these
// dynamic imports run.
const { createTeam } = await import("../../src/lib/db/teams.ts");
const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
const { getOrCreateOwnedOrg } = await import("../../src/lib/db/orgs.ts");
const { createApiKey, revokeApiKey } = await import(
  "../../src/lib/db/api-keys.ts"
);
const { getRequestLogsPage, getRequestLogsFilterOptions } = await import(
  "../../src/lib/db/request-logs.ts"
);

const VALID_PAYLOAD = {
  model: "groq/openai/gpt-oss-20b",
  messages: [{ role: "user", content: "hi" }],
};

const NO_FILTERS = {
  q: null,
  model: null,
  status: null,
  from: null,
  to: null,
};

const RUN_PREFIX = `${TEST_S10_PREFIX}${runId}`;
const createdOrgs = [];
let e2eTeamId = null;

async function createIsolatedTestOrg(label) {
  const clerkUserId = `${TEST_S10_PREFIX}${label}_${runId}`;
  const user = await getOrCreateUser(clerkUserId, async () => ({
    email: `${clerkUserId}@example.test`,
    name: clerkUserId,
  }));
  const owned = await getOrCreateOwnedOrg(user);
  const teamName = `${TEST_S10_PREFIX}${label}_team_${runId}`;
  const team = await createTeam(owned.orgId, user.id, {
    name: teamName,
    monthlyBudgetInr: "5000.00",
  });
  const created = await createApiKey(owned.orgId, user.id, {
    teamId: team.id,
    name: `${TEST_S10_PREFIX}${label}_key_${runId}`,
  });

  const record = {
    userId: user.id,
    orgId: owned.orgId,
    teamId: team.id,
    teamName,
    keyId: created.apiKey.id,
  };
  createdOrgs.push(record);
  return record;
}

async function fixtureIdsFor(orgId, featurePrefix) {
  const rows = await sql.query(
    `select id from public.request_logs
      where org_id = $1
        and feature_tag is not null
        and left(feature_tag, length($2)) = $2
      order by id desc`,
    [orgId, featurePrefix],
  );
  return rows.map((row) => Number(row.id));
}

async function cleanupTestData() {
  await cleanupRequestLogFixtures(sql, RUN_PREFIX);

  if (e2eTeamId) {
    await sql.query("delete from public.teams where id = $1", [e2eTeamId]);
  }

  for (const org of createdOrgs) {
    // Delete dependents before orgs/users to respect NO ACTION FKs.
    await sql.query("delete from public.api_keys where org_id = $1", [
      org.orgId,
    ]);
    await sql.query(
      "delete from public.memberships where org_id = $1 or user_id = $2",
      [org.orgId, org.userId],
    );
    await sql.query("delete from public.teams where org_id = $1", [org.orgId]);
    await sql.query("delete from public.orgs where id = $1", [org.orgId]);
    await sql.query("delete from public.users where id = $1", [org.userId]);
  }
}

describe(
  "GW-08 / DB-02 log ownership and /logs org scoping (DEV database)",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let ownership;
    let gatewayContext;
    let orgA;
    let orgB;
    let seededB;
    let bMarker;
    let bModel;
    let unownedModel;
    let unownedFixture;
    let unownedMarker;
    let e2eOwner;
    let e2eTeamName;
    let e2eModel;
    let e2eFixtures;

    before(async () => {
      ownership = getGatewayTestOwnership();
      gatewayContext = getGatewayTestContext();

      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
      });

      orgA = await createIsolatedTestOrg("org_a");
      orgB = await createIsolatedTestOrg("org_b");

      await seedRequestLogFixtures(sql, {
        orgId: orgA.orgId,
        teamId: orgA.teamId,
        keyId: orgA.keyId,
        fixtureRunId: runId,
        label: "org_a",
        count: 12,
        models: ["test_s10_model_a_1", "test_s10_model_a_2"],
        statuses: [200, 400],
      });

      bMarker = `marker_b_${runId}`;
      bModel = `test_s10_model_b_only_${runId}`;
      seededB = await seedRequestLogFixtures(sql, {
        orgId: orgB.orgId,
        teamId: orgB.teamId,
        keyId: orgB.keyId,
        fixtureRunId: runId,
        label: "org_b",
        count: 7,
        models: [bModel],
        statuses: [418],
        marker: bMarker,
      });

      unownedMarker = `marker_unowned_${runId}`;
      unownedModel = `test_s10_unowned_model_${runId}`;
      unownedFixture = await insertUnownedLogFixture(sql, {
        fixtureRunId: runId,
        label: "unowned",
        marker: unownedMarker,
        model: unownedModel,
        status: 299,
      });

      e2eOwner = await getE2eOwnerOrg(server);
      e2eTeamName = `${TEST_S10_PREFIX}e2e_team_${runId}`;
      const e2eTeam = await createTeam(e2eOwner.orgId, e2eOwner.userId, {
        name: e2eTeamName,
        monthlyBudgetInr: "5000.00",
      });
      e2eTeamId = e2eTeam.id;

      e2eModel = `test_s10_e2e_model_${runId}`;
      e2eFixtures = await seedRequestLogFixtures(sql, {
        orgId: e2eOwner.orgId,
        teamId: e2eTeam.id,
        keyId: null,
        fixtureRunId: runId,
        label: "e2e_org",
        count: 6,
        models: [e2eModel],
        statuses: [200, 400],
        marker: `e2e_marker_${runId}`,
      });
    });

    after(async () => {
      await cleanupTestData();
      await server?.stop();
      await stub?.close();
    });

    it("GW-08: valid-key success logs the key's exact org, team and key ids", async () => {
      stub.reset();
      stub.setMode("usage");
      const tag = `${RUN_PREFIX}_ok`;

      const result = await postJson(server.baseUrl, VALID_PAYLOAD, {
        ...authHeaders(),
        "x-gw-user": tag,
        "x-gw-feature": `${RUN_PREFIX}_gw`,
      });

      assert.equal(result.status, 200);
      const row = await waitForLog(tag);
      assert.ok(row, "expected a request_logs row for the 200 request");
      assert.equal(row.status, 200);
      assert.equal(row.model, "openai/gpt-oss-20b");
      assert.equal(row.provider, "groq");
      assert.equal(row.org_id, ownership.orgId);
      assert.equal(row.team_id, ownership.teamId);
      assert.equal(row.key_id, ownership.keyId);
    });

    it("GW-08: valid key + invalid body 400 carries ownership", async () => {
      const tag = `${RUN_PREFIX}_invalid_body`;

      const result = await postJson(
        server.baseUrl,
        { model: "", messages: [] },
        {
          ...authHeaders(),
          "x-gw-user": tag,
          "x-gw-feature": `${RUN_PREFIX}_gw`,
        },
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");
      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, ownership);
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });

    it("GW-08: valid key + unknown model 400 carries ownership", async () => {
      stub.reset();
      stub.setMode("usage");
      const tag = `${RUN_PREFIX}_unknown_model`;
      const requestedModel = "groq/does-not-exist";

      const result = await postJson(
        server.baseUrl,
        {
          model: requestedModel,
          messages: [{ role: "user", content: "hi" }],
        },
        {
          ...authHeaders(),
          "x-gw-user": tag,
          "x-gw-feature": `${RUN_PREFIX}_gw`,
        },
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "model_not_found");
      const row = await waitForLog(tag);
      assertRejectedLog(row, 400, ownership);
      assert.equal(row.model, requestedModel);
      assert.equal(row.provider, null);
    });

    it("GW-08: revoked key 401 is attributed to its org/team/key and matches the unknown-key 401 body", async () => {
      stub.reset();
      stub.setMode("usage");
      const sibling = await createApiKey(
        gatewayContext.orgId,
        gatewayContext.userId,
        {
          teamId: gatewayContext.teamId,
          name: `${TEST_S10_PREFIX}sibling_${runId}`,
        },
      );
      await revokeApiKey(
        gatewayContext.orgId,
        gatewayContext.userId,
        sibling.apiKey.id,
      );

      const revokedTag = `${RUN_PREFIX}_revoked`;
      const unknownTag = `${RUN_PREFIX}_unknown_compare`;
      const unknownKey = `gw_live_${randomBytes(32).toString("base64url")}`;

      const revokedResult = await postJson(server.baseUrl, VALID_PAYLOAD, {
        authorization: `Bearer ${sibling.key}`,
        "x-gw-user": revokedTag,
        "x-gw-feature": `${RUN_PREFIX}_gw`,
      });
      const unknownResult = await postJson(server.baseUrl, VALID_PAYLOAD, {
        authorization: `Bearer ${unknownKey}`,
        "x-gw-user": unknownTag,
        "x-gw-feature": `${RUN_PREFIX}_gw`,
      });

      assert.equal(revokedResult.status, 401);
      assert.equal(unknownResult.status, 401);
      assert.equal(revokedResult.text, unknownResult.text);
      assert.deepEqual(revokedResult.json, unknownResult.json);
      assert.equal(
        revokedResult.json?.error?.message,
        "Invalid API key provided.",
      );

      const revokedRow = await waitForLog(revokedTag);
      assertRejectedLog(revokedRow, 401, {
        orgId: gatewayContext.orgId,
        teamId: gatewayContext.teamId,
        keyId: sibling.apiKey.id,
      });

      const unknownRow = await waitForLog(unknownTag);
      assertRejectedLog(unknownRow, 401, null);
    });

    it("GW-08: unknown key 401 logs empty ownership", async () => {
      stub.reset();
      stub.setMode("usage");
      const tag = `${RUN_PREFIX}_unknown`;
      const unknownKey = `gw_live_${randomBytes(32).toString("base64url")}`;

      const result = await postJson(server.baseUrl, VALID_PAYLOAD, {
        authorization: `Bearer ${unknownKey}`,
        "x-gw-user": tag,
        "x-gw-feature": `${RUN_PREFIX}_gw`,
      });

      assert.equal(result.status, 401);
      assert.equal(result.json?.error?.code, "invalid_api_key");
      const row = await waitForLog(tag);
      assertRejectedLog(row, 401, null);
      assert.equal(row.model, null);
      assert.equal(row.provider, null);
    });

    it("DB-02: getRequestLogsPage returns only the requested org's rows and count", async () => {
      const idsA = await fixtureIdsFor(orgA.orgId, RUN_PREFIX);
      const idsB = await fixtureIdsFor(orgB.orgId, RUN_PREFIX);
      assert.equal(idsA.length, 12);
      assert.equal(idsB.length, 7);

      const pageA = await getRequestLogsPage(orgA.orgId, {
        page: 1,
        filters: NO_FILTERS,
        fromDate: null,
        toDateExclusive: null,
      });
      const pageB = await getRequestLogsPage(orgB.orgId, {
        page: 1,
        filters: NO_FILTERS,
        fromDate: null,
        toDateExclusive: null,
      });

      assert.ok(pageA);
      assert.ok(pageB);
      assert.equal(pageA.rows.length, idsA.length);
      assert.deepEqual(
        pageA.rows.map((row) => Number(row.id)),
        idsA,
      );
      assert.equal(pageB.rows.length, idsB.length);
      assert.deepEqual(
        pageB.rows.map((row) => Number(row.id)),
        idsB,
      );

      const idsASet = new Set(idsA);
      const idsBSet = new Set(idsB);
      assert.equal(
        pageA.rows.some((row) => idsBSet.has(Number(row.id))),
        false,
      );
      assert.equal(
        pageB.rows.some((row) => idsASet.has(Number(row.id))),
        false,
      );
      assert.equal(
        pageA.rows.some((row) => Number(row.id) === unownedFixture.id),
        false,
      );
      assert.equal(
        pageB.rows.some((row) => Number(row.id) === unownedFixture.id),
        false,
      );
    });

    it("DB-03: getRequestLogsFilterOptions only lists the requested org's values", async () => {
      const optionsA = await getRequestLogsFilterOptions(orgA.orgId);
      const optionsB = await getRequestLogsFilterOptions(orgB.orgId);

      assert.ok(optionsA);
      assert.ok(optionsB);
      assert.deepEqual(optionsA.models, [
        "test_s10_model_a_1",
        "test_s10_model_a_2",
      ]);
      assert.deepEqual(optionsA.statuses, [200, 400]);
      assert.deepEqual(optionsB.models, [bModel]);
      assert.deepEqual(optionsB.statuses, [418]);

      assert.equal(optionsA.models.includes(bModel), false);
      assert.equal(optionsA.statuses.includes(418), false);
      assert.equal(optionsA.models.includes(unownedModel), false);
      assert.equal(optionsA.statuses.includes(299), false);
      assert.equal(optionsB.models.includes("test_s10_model_a_1"), false);
      assert.equal(optionsB.statuses.includes(200), false);
      assert.equal(optionsB.models.includes(unownedModel), false);
      assert.equal(optionsB.statuses.includes(299), false);
      assert.equal(
        JSON.stringify(optionsA).includes(bMarker),
        false,
      );
    });

    it("DB-02: signed-in /logs shows only the session org's rows and Team names, never another org or unowned rows", async () => {
      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);
      assertPageShell(result.html);
      assertTableHeadings(result.html);
      assertNoSecrets(result.html);

      const e2eFixtureIds = await fixtureIdsFor(
        e2eOwner.orgId,
        e2eFixtures.prefix,
      );
      const idsB = await fixtureIdsFor(orgB.orgId, RUN_PREFIX);
      assert.equal(e2eFixtureIds.length, 6);
      assert.equal(idsB.length, 7);

      const htmlIds = new Set(
        [...result.html.matchAll(/data-log-id="(\d+)"/g)].map((match) =>
          Number(match[1]),
        ),
      );
      for (const id of e2eFixtureIds) {
        assert.equal(htmlIds.has(id), true, `expected fixture row ${id} in /logs`);
      }
      for (const id of idsB) {
        assert.equal(htmlIds.has(id), false, `another org's row ${id} leaked`);
      }
      assert.equal(htmlIds.has(unownedFixture.id), false);

      assert.ok(result.html.includes(e2eModel));
      assert.ok(result.html.includes(e2eTeamName));
      assert.equal(result.html.includes(bMarker), false);
      assert.equal(result.html.includes(seededB.featureTag), false);
      assert.equal(result.html.includes(bModel), false);
      assert.equal(result.html.includes(unownedMarker), false);
      assert.equal(result.html.includes(unownedModel), false);

      const page = await getRequestLogsPage(e2eOwner.orgId, {
        page: 1,
        filters: NO_FILTERS,
        fromDate: null,
        toDateExclusive: null,
      });
      assert.ok(page);
      assert.ok(page.rows.some((row) => row.teamName === e2eTeamName));
      const pageIds = new Set(page.rows.map((row) => Number(row.id)));
      for (const id of idsB) {
        assert.equal(pageIds.has(id), false);
      }
      assert.equal(pageIds.has(unownedFixture.id), false);

      const options = await getRequestLogsFilterOptions(e2eOwner.orgId);
      assert.ok(options);
      assert.equal(options.models.includes(e2eModel), true);
      assert.equal(options.models.includes(bModel), false);
      assert.equal(options.models.includes(unownedModel), false);
      assert.equal(options.statuses.includes(418), false);
      assert.equal(options.statuses.includes(299), false);
    });
  },
);

describe(
  "GW-08 log ownership with a bad DATABASE_URL",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
        UPSTASH_REDIS_REST_URL: "",
        UPSTASH_REDIS_REST_TOKEN: "",
      });
    });

    after(async () => {
      await server?.stop();
    });

    it("GW-08: key lookup failure returns 503 and writes no row", async () => {
      const tag = `${RUN_PREFIX}_lookup_failure`;

      const result = await postJson(server.baseUrl, VALID_PAYLOAD, {
        ...authHeaders(),
        "x-gw-user": tag,
        "x-gw-feature": `${RUN_PREFIX}_gw`,
      });

      assert.equal(result.status, 503);
      assert.equal(result.json?.error?.code, "key_lookup_unavailable");
      assert.equal(
        await waitForLogs(server, "[gateway] key lookup failed"),
        true,
      );

      // The same unavailable database cannot accept the best-effort insert, so
      // the 503 request must leave no ownership-empty (or owned) row behind.
      assert.equal(await waitForNoLog(tag, 1500), true);
    });
  },
);
