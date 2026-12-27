import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  projectRoot,
  realDatabaseUrl,
  runId,
  sql,
} from "../helpers/test-logs-helpers.mjs";

const TEST_PREFIX = "test_sd01_";
const DEMO_ORG_NAME = "Acme Corp (demo)";
const FULL_KEY_PATTERN = /gw_live_[A-Za-z0-9_-]{43}/;
const TEAM_NAMES = ["Data Science", "Platform", "Search", "Support Bot"];
const REVOKED_KEY_NAME = "seed: Old CI key";
const REVOKED_KEY_DAYS_AGO = 10;

const userA = `${TEST_PREFIX}${runId}_a`;
const userB = `${TEST_PREFIX}${runId}_b`;

let normalOrg;
let demoOrgId = null;
let lastWriteOutput = "";
let extraLogId = null;

function runSeed(args, envOverrides = {}) {
  const result = spawnSync(
    process.execPath,
    ["--env-file=.env.local", "scripts/seed-demo.mjs", ...args],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, ...envOverrides },
      timeout: 120000,
    },
  );

  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  };
}

function assertNoSecretsInOutput(text) {
  const databaseUrl = new URL(realDatabaseUrl);
  assert.equal(text.includes(realDatabaseUrl), false);
  if (databaseUrl.password) {
    assert.equal(
      text.includes(databaseUrl.password),
      false,
      "output must not contain the DB password",
    );
    assert.equal(
      text.includes(decodeURIComponent(databaseUrl.password)),
      false,
      "output must not contain the decoded DB password",
    );
  }
  assert.equal(
    FULL_KEY_PATTERN.test(text),
    false,
    "output must not contain a full API key",
  );
}

async function cleanupTestData() {
  if (extraLogId !== null) {
    await sql.query("delete from public.request_logs where id = $1::bigint", [
      extraLogId,
    ]);
    extraLogId = null;
  }

  const userRows = await sql.query(
    "select id::text as id from public.users where clerk_user_id like $1",
    [`${TEST_PREFIX}%`],
  );

  for (const row of userRows) {
    const userId = row.id;
    const membershipRows = await sql.query(
      "select distinct org_id from public.memberships where user_id = $1::bigint",
      [userId],
    );

    for (const membership of membershipRows) {
      const orgId = membership.org_id;
      await sql.query("delete from public.request_logs where org_id = $1", [
        orgId,
      ]);
      await sql.query("delete from public.api_keys where org_id = $1", [
        orgId,
      ]);
      await sql.query("delete from public.memberships where org_id = $1", [
        orgId,
      ]);
      await sql.query("delete from public.teams where org_id = $1", [orgId]);
      await sql.query("delete from public.orgs where id = $1", [orgId]);
    }

    await sql.query(
      "delete from public.memberships where user_id = $1::bigint",
      [userId],
    );
    await sql.query("delete from public.users where id = $1::bigint", [
      userId,
    ]);
  }
}

async function createNormalOrgUser(clerkUserId, label) {
  const userRows = await sql.query(
    `insert into public.users (clerk_user_id, email, name)
     values ($1, $2, $3)
     returning id`,
    [clerkUserId, `${clerkUserId}@example.test`, `SD01 ${label}`],
  );
  const userId = Number(userRows[0].id);
  const orgRows = await sql.query(
    `insert into public.orgs (name, plan, created_by, updated_by)
     values ($1, 'free', $2, $2)
     returning id`,
    [`${TEST_PREFIX}normal_org_${runId}_${label}`, userId],
  );
  const orgId = orgRows[0].id;
  await sql.query(
    `insert into public.memberships
       (org_id, user_id, role, created_by, updated_by)
     values ($1, $2, 'owner', $2, $2)`,
    [orgId, userId],
  );
  const teamRows = await sql.query(
    `insert into public.teams
       (org_id, name, monthly_budget_inr, created_by, updated_by)
     values ($1, $2, '5000.00', $3, $3)
     returning id`,
    [orgId, `${TEST_PREFIX}normal_team_${runId}_${label}`, userId],
  );
  const teamId = teamRows[0].id;
  const keyHash = createHash("sha256")
    .update(`${TEST_PREFIX}normal-key-${runId}-${label}`)
    .digest("hex");
  const keyRows = await sql.query(
    `insert into public.api_keys
       (org_id, team_id, name, key_hash, prefix, rpm_limit,
        created_by, updated_by)
     values ($1, $2, $3, $4, 'gw_live_nt01', 60, $5, $5)
     returning id`,
    [orgId, teamId, `${TEST_PREFIX}normal_key_${runId}_${label}`, keyHash, userId],
  );
  const keyId = keyRows[0].id;
  const logRows = await sql.query(
    `insert into public.request_logs
       (org_id, team_id, key_id, model, provider, prompt_tokens,
        completion_tokens, cost_inr, latency_ms, status, user_tag,
        feature_tag, created_at)
     values ($1, $2, $3, 'openai/gpt-oss-20b', 'groq', 10, 5,
             '0.000100', 50, 200, $4, $5, now())
     returning id`,
    [
      orgId,
      teamId,
      keyId,
      `${TEST_PREFIX}normal_user_${runId}_${label}`,
      `${TEST_PREFIX}normal_log_${runId}_${label}`,
    ],
  );

  return {
    clerkUserId,
    userId,
    orgId,
    teamId,
    keyId,
    logId: Number(logRows[0].id),
  };
}

async function findUser(clerkUserId) {
  const rows = await sql.query(
    "select id::text as id from public.users where clerk_user_id = $1 limit 1",
    [clerkUserId],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

async function readOwnerOrgs(userId) {
  return sql.query(
    `select o.id, o.name, o.plan
       from public.memberships m
       join public.orgs o on o.id = m.org_id
      where m.user_id = $1 and lower(trim(m.role)) = 'owner'
      order by m.id`,
    [userId],
  );
}

async function readDemoState(userId) {
  const orgRows = await readOwnerOrgs(userId);
  const demoOrg = orgRows.find((row) => row.name === DEMO_ORG_NAME) ?? null;
  if (!demoOrg) {
    return {
      org: null,
      orgCount: orgRows.length,
      teams: [],
      keys: [],
      memberships: [],
      logCount: 0,
      seedLogCount: 0,
    };
  }

  const orgId = demoOrg.id;
  const teams = await sql.query(
    `select id, name, monthly_budget_inr::text as monthly_budget_inr
       from public.teams
      where org_id = $1
      order by name`,
    [orgId],
  );
  const keys = await sql.query(
    `select id, org_id, team_id, name, key_hash, prefix, rpm_limit,
            revoked_at, created_by, updated_by
       from public.api_keys
      where org_id = $1
      order by name`,
    [orgId],
  );
  const memberships = await sql.query(
    "select id, org_id, user_id, role from public.memberships where org_id = $1",
    [orgId],
  );
  const counts = await sql.query(
    `select count(*)::int as total,
            count(*) filter (where feature_tag like 'seed:%')::int as seeded
       from public.request_logs
      where org_id = $1`,
    [orgId],
  );

  return {
    org: demoOrg,
    orgCount: orgRows.length,
    teams,
    keys,
    memberships,
    logCount: counts[0]?.total ?? 0,
    seedLogCount: counts[0]?.seeded ?? 0,
  };
}

async function countLogsForOrg(orgId) {
  const rows = await sql.query(
    "select count(*)::int as count from public.request_logs where org_id = $1",
    [orgId],
  );
  return rows[0]?.count ?? 0;
}

describe(
  "SD-01 seed demo script (DEV database)",
  { concurrency: false },
  () => {
    before(async () => {
      await cleanupTestData();
      normalOrg = await createNormalOrgUser(userB, "normal");
    });

    after(async () => {
      await cleanupTestData();
    });

    it("dry run (default) writes nothing and reports a safe summary", async () => {
      const result = runSeed(["--clerk-user-id", userA, "--days", "2"]);

      assert.equal(result.status, 0, result.output);
      assert.match(result.stdout, /Target DB: host=\S+ database=\S+/);
      assert.match(result.stdout, /Mode: dry run/);
      assert.match(result.stdout, /Rows: \d+/);
      assert.match(result.stdout, /Revoked key: seed: Old CI key/);
      assert.match(result.stdout, /revoked_at=\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST/);
      assert.match(result.stdout, /Team spend this month/);
      assert.match(result.stdout, /Sample rows/);
      assertNoSecretsInOutput(result.output);

      assert.equal(await findUser(userA), null);
      const orgs = await sql.query(
        `select o.id
           from public.orgs o
           join public.memberships m on m.org_id = o.id
           join public.users u on u.id = m.user_id
          where u.clerk_user_id = $1`,
        [userA],
      );
      assert.equal(orgs.length, 0);
    });

    it("enforces safety guards: --clean needs --yes-dev and production is refused", () => {
      const cleanGuard = runSeed([
        "--clean",
        "--clerk-user-id",
        userA,
        "--days",
        "2",
      ]);
      assert.notEqual(cleanGuard.status, 0);
      assert.match(cleanGuard.output, /Refusing to clean without --yes-dev/);
      assertNoSecretsInOutput(cleanGuard.output);

      const production = runSeed(
        ["--clerk-user-id", userA, "--days", "2"],
        { NODE_ENV: "production" },
      );
      assert.notEqual(production.status, 0);
      assert.match(production.output, /NODE_ENV=production/);
      assertNoSecretsInOutput(production.output);
    });

    it("creates the demo org, 4 teams, 4 active keys + 1 revoked Old CI key, budgets and ~2 days of rows", async () => {
      const result = runSeed([
        "--yes-dev",
        "--clerk-user-id",
        userA,
        "--days",
        "2",
      ]);

      assert.equal(result.status, 0, result.output);
      assertNoSecretsInOutput(result.output);
      assert.match(result.stdout, /Mode: write/);

      const userId = await findUser(userA);
      assert.ok(userId, "expected the users row to be created");

      const state = await readDemoState(userId);
      assert.ok(state.org, "expected the demo org");
      assert.equal(state.org.name, DEMO_ORG_NAME);
      assert.equal(state.org.plan, "free");
      assert.equal(state.orgCount, 1);
      assert.equal(state.memberships.length, 1);
      assert.equal(state.memberships[0].role, "owner");
      assert.equal(String(state.memberships[0].user_id), String(userId));

      assert.deepEqual(
        state.teams.map((team) => team.name),
        TEAM_NAMES,
      );
      for (const team of state.teams) {
        assert.match(team.monthly_budget_inr, /^\d+\.00$/);
        const budget = Number(team.monthly_budget_inr);
        assert.ok(budget >= 100);
        assert.equal(budget % 50, 0);
      }

      assert.equal(state.keys.length, 5);
      const platformTeam = state.teams.find(
        (team) => team.name === "Platform",
      );
      const oldCiKey = state.keys.find((key) => key.name === REVOKED_KEY_NAME);
      assert.ok(oldCiKey, "expected the revoked Old CI key");
      const activeKeys = state.keys.filter(
        (key) => key.name !== REVOKED_KEY_NAME,
      );
      assert.deepEqual(
        activeKeys.map((key) => key.name),
        TEAM_NAMES.map((name) => `seed: ${name}`),
      );

      const keyByTeamId = new Map();
      for (const key of activeKeys) {
        assert.equal(key.org_id, state.org.id);
        assert.equal(key.rpm_limit, 60);
        assert.equal(key.revoked_at, null);
        assert.match(key.key_hash, /^[0-9a-f]{64}$/);
        assert.match(key.prefix, /^gw_live_[A-Za-z0-9_-]{4}$/);
        assert.equal(String(key.created_by), String(userId));
        assert.equal(String(key.updated_by), String(userId));
        assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(key)), false);
        keyByTeamId.set(key.team_id, key.id);
      }
      assert.equal(keyByTeamId.size, 4);

      assert.equal(oldCiKey.org_id, state.org.id);
      assert.equal(oldCiKey.team_id, platformTeam.id);
      assert.equal(oldCiKey.rpm_limit, 60);
      assert.match(oldCiKey.key_hash, /^[0-9a-f]{64}$/);
      assert.match(oldCiKey.prefix, /^gw_live_[A-Za-z0-9_-]{4}$/);
      assert.equal(String(oldCiKey.created_by), String(userId));
      assert.equal(String(oldCiKey.updated_by), String(userId));
      assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(oldCiKey)), false);
      assert.ok(oldCiKey.revoked_at, "Old CI key must be revoked");
      const revokedAtMs = new Date(oldCiKey.revoked_at).getTime();
      const expectedRevokedMs =
        Date.now() - REVOKED_KEY_DAYS_AGO * 24 * 60 * 60 * 1000;
      assert.ok(
        Math.abs(revokedAtMs - expectedRevokedMs) <= 10 * 60 * 1000,
        "Old CI key revoked_at should be about 10 days ago",
      );
      assert.equal(keyByTeamId.has(oldCiKey.id), false);

      const logs = await sql.query(
        `select id, org_id, team_id, key_id, model, provider,
                prompt_tokens, completion_tokens, cost_inr::text as cost_inr,
                latency_ms, status, user_tag, feature_tag, created_at
           from public.request_logs
          where org_id = $1`,
        [state.org.id],
      );
      assert.ok(logs.length > 300, `expected seeded rows, got ${logs.length}`);
      assert.ok(
        logs.length < 2200,
        `expected ~2 days of rows, got ${logs.length}`,
      );
      assert.equal(state.seedLogCount, logs.length);

      const teamIds = new Set(state.teams.map((team) => team.id));
      const activeKeyIds = new Set(activeKeys.map((key) => key.id));
      const nowMs = Date.now();
      const earliestMs = nowMs - 2 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;
      let seen401 = 0;

      for (const row of logs) {
        assert.equal(row.org_id, state.org.id);
        assert.ok(teamIds.has(row.team_id), "row must belong to a demo team");
        assert.ok(row.feature_tag.startsWith("seed:"));
        assert.match(row.user_tag, /^[a-z]+@acme\.example$/);
        assert.ok(
          ["openai/gpt-oss-20b", "openai/gpt-oss-120b"].includes(row.model),
        );
        assert.equal(row.provider, "groq");
        assert.ok(Number.isInteger(row.latency_ms) && row.latency_ms > 0);
        const createdAt = new Date(row.created_at).getTime();
        assert.ok(createdAt >= earliestMs);
        assert.ok(createdAt <= nowMs + 60_000);

        if (row.status === 401) {
          seen401 += 1;
          assert.equal(row.key_id, oldCiKey.id);
          assert.equal(row.team_id, platformTeam.id);
          assert.equal(activeKeyIds.has(row.key_id), false);
          assert.ok(
            createdAt > revokedAtMs,
            "401 row must be dated after the revoked key's revoked_at",
          );
          assert.equal(row.prompt_tokens, 0);
          assert.equal(row.completion_tokens, 0);
          assert.equal(row.cost_inr, "0.000000");
        } else if (row.status === 200) {
          assert.equal(row.key_id, keyByTeamId.get(row.team_id));
          assert.equal(activeKeyIds.has(row.key_id), true);
          assert.notEqual(row.key_id, oldCiKey.id);
          assert.ok(row.prompt_tokens > 0);
          assert.ok(row.completion_tokens > 0);
          assert.notEqual(row.cost_inr, "0.000000");
        } else {
          assert.ok([400, 502, 503].includes(row.status));
          assert.equal(row.key_id, keyByTeamId.get(row.team_id));
          assert.equal(activeKeyIds.has(row.key_id), true);
          assert.notEqual(row.key_id, oldCiKey.id);
          assert.equal(row.prompt_tokens, 0);
          assert.equal(row.completion_tokens, 0);
          assert.equal(row.cost_inr, "0.000000");
        }
      }
      assert.ok(seen401 > 0, "expected at least one 401 row for the revoked key");

      demoOrgId = state.org.id;
      lastWriteOutput = result.output;
    });

    it("does not store or print a full API key anywhere", async () => {
      assert.ok(demoOrgId, "demo org must be seeded first");
      assert.equal(FULL_KEY_PATTERN.test(lastWriteOutput), false);
      const keys = await sql.query(
        `select id, org_id, team_id, name, key_hash, prefix, rpm_limit,
                revoked_at, created_by, updated_by
           from public.api_keys
          where org_id = $1`,
        [demoOrgId],
      );
      assert.equal(keys.length, 5);

      for (const key of keys) {
        assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(key)), false);
        assert.equal(key.key_hash.startsWith("gw_live_"), false);
        assert.equal(key.key_hash.length, 64);
        assert.equal(key.prefix.length, 12);
      }

      const logs = await sql.query(
        `select id, model, provider, user_tag, feature_tag
           from public.request_logs
          where org_id = $1`,
        [demoOrgId],
      );
      for (const row of logs) {
        assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(row)), false);
      }
    });

    it("re-run replaces previous seed data instead of duplicating it", async () => {
      const userId = await findUser(userA);
      const beforeState = await readDemoState(userId);
      const previousOrgId = beforeState.org.id;
      assert.equal(beforeState.teams.length, 4);
      assert.equal(beforeState.keys.length, 5);
      assert.equal(beforeState.memberships.length, 1);

      const rerun = runSeed([
        "--yes-dev",
        "--clerk-user-id",
        userA,
        "--days",
        "2",
      ]);
      assert.equal(rerun.status, 0, rerun.output);
      assertNoSecretsInOutput(rerun.output);

      const afterState = await readDemoState(userId);
      assert.equal(afterState.orgCount, 1);
      assert.equal(afterState.org.name, DEMO_ORG_NAME);
      assert.equal(afterState.teams.length, 4);
      assert.equal(afterState.keys.length, 5);
      assert.equal(afterState.memberships.length, 1);
      assert.ok(
        Math.abs(afterState.logCount - beforeState.logCount) <= 5,
        `expected ~${beforeState.logCount} rows after re-run, got ${afterState.logCount}`,
      );
      assert.equal(afterState.seedLogCount, afterState.logCount);
      if (previousOrgId !== afterState.org.id) {
        const oldOrg = await sql.query(
          "select id from public.orgs where id = $1",
          [previousOrgId],
        );
        assert.equal(oldOrg.length, 0, "previous demo org should be removed");
      }

      demoOrgId = afterState.org.id;
      lastWriteOutput = rerun.output;
    });

    it("aborts when the user owns a non-demo org and never touches that org", async () => {
      const result = runSeed([
        "--yes-dev",
        "--clerk-user-id",
        userB,
        "--days",
        "2",
      ]);

      assert.notEqual(result.status, 0);
      assert.match(result.output, /Acme Corp \(demo\)/);
      assert.match(result.output, /already owns/);
      assertNoSecretsInOutput(result.output);

      const userId = await findUser(userB);
      assert.equal(userId, normalOrg.userId);
      const ownerOrgs = await readOwnerOrgs(userId);
      assert.equal(ownerOrgs.length, 1);
      assert.equal(ownerOrgs[0].id, normalOrg.orgId);
      assert.notEqual(ownerOrgs[0].name, DEMO_ORG_NAME);

      const teamCount = await sql.query(
        "select count(*)::int as count from public.teams where org_id = $1",
        [normalOrg.orgId],
      );
      const keyCount = await sql.query(
        "select count(*)::int as count from public.api_keys where org_id = $1",
        [normalOrg.orgId],
      );
      assert.equal(teamCount[0].count, 1);
      assert.equal(keyCount[0].count, 1);
      assert.equal(await countLogsForOrg(normalOrg.orgId), 1);

      const originalLog = await sql.query(
        "select id from public.request_logs where id = $1::bigint",
        [normalOrg.logId],
      );
      assert.equal(originalLog.length, 1);
    });

    it("--clean removes exactly the seeded demo data and leaves other orgs untouched", async () => {
      assert.ok(demoOrgId, "demo org must exist before clean");
      const userId = await findUser(userA);
      assert.ok(userId);

      // A non-seed row in the demo org must survive the seed-log delete rule.
      const keyRows = await sql.query(
        "select team_id, id from public.api_keys where org_id = $1 limit 1",
        [demoOrgId],
      );
      const extraRows = await sql.query(
        `insert into public.request_logs
           (org_id, team_id, key_id, model, provider, prompt_tokens,
            completion_tokens, cost_inr, latency_ms, status, user_tag,
            feature_tag, created_at)
         values ($1, $2, $3, 'openai/gpt-oss-20b', 'groq', 10, 5,
                 '0.000100', 50, 200, $4, $5, now())
         returning id`,
        [
          demoOrgId,
          keyRows[0].team_id,
          keyRows[0].id,
          `${TEST_PREFIX}non_seed_user_${runId}`,
          `${TEST_PREFIX}non_seed_log_${runId}`,
        ],
      );
      extraLogId = Number(extraRows[0].id);

      const otherOrgLogsBefore = await sql.query(
        `select count(*)::int as count
           from public.request_logs
          where org_id is not null and org_id <> $1`,
        [demoOrgId],
      );
      const normalOrgLogCountBefore = await countLogsForOrg(normalOrg.orgId);
      const normalOrgTeamCountBefore = (
        await sql.query(
          "select count(*)::int as count from public.teams where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      const normalOrgKeyCountBefore = (
        await sql.query(
          "select count(*)::int as count from public.api_keys where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;

      const clean = runSeed([
        "--clean",
        "--yes-dev",
        "--clerk-user-id",
        userA,
        "--days",
        "2",
      ]);
      assert.equal(clean.status, 0, clean.output);
      assert.match(clean.stdout, /Cleaned "Acme Corp \(demo\)"/);
      assertNoSecretsInOutput(clean.output);

      // The users row is kept; the demo org and its owned rows are gone.
      assert.equal(await findUser(userA), userId);
      const ownerOrgs = await readOwnerOrgs(userId);
      assert.equal(ownerOrgs.length, 0);
      const remainingOrgs = await sql.query(
        "select id from public.orgs where id = $1",
        [demoOrgId],
      );
      assert.equal(remainingOrgs.length, 0);
      for (const table of ["teams", "api_keys", "memberships"]) {
        const rows = await sql.query(
          `select id from public.${table} where org_id = $1`,
          [demoOrgId],
        );
        assert.equal(rows.length, 0, `${table} rows must be deleted`);
      }
      const remainingSeedLogs = await sql.query(
        `select id from public.request_logs
          where org_id = $1 and feature_tag like 'seed:%'`,
        [demoOrgId],
      );
      assert.equal(remainingSeedLogs.length, 0);

      const extraAfter = await sql.query(
        "select id, feature_tag from public.request_logs where id = $1::bigint",
        [extraLogId],
      );
      assert.equal(extraAfter.length, 1);
      assert.equal(extraAfter[0].feature_tag, `${TEST_PREFIX}non_seed_log_${runId}`);

      // Other orgs are untouched (counts before and after match).
      const otherOrgLogsAfter = await sql.query(
        `select count(*)::int as count
           from public.request_logs
          where org_id is not null and org_id <> $1`,
        [demoOrgId],
      );
      assert.equal(
        otherOrgLogsAfter[0].count,
        otherOrgLogsBefore[0].count,
      );
      assert.equal(
        await countLogsForOrg(normalOrg.orgId),
        normalOrgLogCountBefore,
      );
      const normalOrgTeamCountAfter = (
        await sql.query(
          "select count(*)::int as count from public.teams where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      const normalOrgKeyCountAfter = (
        await sql.query(
          "select count(*)::int as count from public.api_keys where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      assert.equal(normalOrgTeamCountAfter, normalOrgTeamCountBefore);
      assert.equal(normalOrgKeyCountAfter, normalOrgKeyCountBefore);

      await sql.query("delete from public.request_logs where id = $1::bigint", [
        extraLogId,
      ]);
      extraLogId = null;
    });
  },
);
