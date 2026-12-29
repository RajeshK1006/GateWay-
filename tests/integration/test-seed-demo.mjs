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
const FULL_KEY_PATTERN = /gw_live_[A-Za-z0-9_-]{43}/;
const REVOKED_KEY_NAME = "seed: Old CI key";
const REVOKED_KEY_DAYS_AGO = 10;
const SEED_DAYS = "3";

const DEMO_ORGS = [
  {
    name: "Acme Corp (demo)",
    teams: ["Data Science", "Platform", "Search", "Support Bot"],
    revokedTeam: "Platform",
    domain: "acme.example",
    clerkUserId: `${TEST_PREFIX}${runId}_acme`,
  },
  {
    name: "Nimbus Health (demo)",
    teams: ["Clinical Notes", "Patient Chat", "Research"],
    revokedTeam: "Clinical Notes",
    domain: "nimbus.example",
    clerkUserId: `${TEST_PREFIX}${runId}_nimbus`,
  },
  {
    name: "Kirana Retail (demo)",
    teams: ["Catalog", "Customer Support", "Marketing"],
    revokedTeam: "Catalog",
    domain: "kirana.example",
    clerkUserId: `${TEST_PREFIX}${runId}_kirana`,
  },
  {
    name: "Orbit Fintech (demo)",
    teams: ["Compliance", "Engineering", "Risk", "Support"],
    revokedTeam: "Risk",
    domain: "orbit.example",
    clerkUserId: `${TEST_PREFIX}${runId}_orbit`,
  },
];

const userNormal = `${TEST_PREFIX}${runId}_normal`;
const clerkUserIdsArg = DEMO_ORGS.map((org) => org.clerkUserId).join(",");

let normalOrg;
let lastWriteOutput = "";
let extraLogId = null;
let modelProviderByModel = new Map();

function runSeed(args, envOverrides = {}) {
  const result = spawnSync(
    process.execPath,
    ["--env-file=.env.local", "scripts/seed-demo.mjs", ...args],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, ...envOverrides },
      timeout: 180000,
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
      if (!orgId) {
        continue;
      }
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

async function readDemoState(userId, orgName) {
  const orgRows = await readOwnerOrgs(userId);
  const demoOrg = orgRows.find((row) => row.name === orgName) ?? null;
  if (!demoOrg) {
    return {
      org: null,
      orgCount: orgRows.length,
      teams: [],
      keys: [],
      memberships: [],
      logs: [],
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
  const logs = await sql.query(
    `select id, org_id, team_id, key_id, model, provider,
            prompt_tokens, completion_tokens, cost_inr::text as cost_inr,
            latency_ms, status, user_tag, feature_tag, created_at
       from public.request_logs
      where org_id = $1`,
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
    logs,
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

async function readNonDemoCounts() {
  const [orgs] = await sql.query(
    "select count(*)::int as count from public.orgs where coalesce(name, '') not like '%(demo)'",
  );
  const [memberships] = await sql.query(
    `select count(*)::int as count from public.memberships
      where org_id in (select id from public.orgs where coalesce(name, '') not like '%(demo)')`,
  );
  const [teams] = await sql.query(
    `select count(*)::int as count from public.teams
      where org_id in (select id from public.orgs where coalesce(name, '') not like '%(demo)')`,
  );
  const [keys] = await sql.query(
    `select count(*)::int as count from public.api_keys
      where org_id in (select id from public.orgs where coalesce(name, '') not like '%(demo)')`,
  );
  const [logs] = await sql.query(
    `select count(*)::int as count from public.request_logs
      where org_id in (select id from public.orgs where coalesce(name, '') not like '%(demo)')`,
  );
  return {
    orgs: orgs.count,
    memberships: memberships.count,
    teams: teams.count,
    apiKeys: keys.count,
    requestLogs: logs.count,
  };
}

describe(
  "SD-01 multi-org seed demo script (DEV database)",
  { concurrency: false },
  () => {
    before(async () => {
      await cleanupTestData();
      normalOrg = await createNormalOrgUser(userNormal, "normal");
      const modelRows = await sql.query(
        `select provider, model_name
           from public.models
          where provider in ('groq', 'gemini')
          order by provider, model_name`,
      );
      modelProviderByModel = new Map(
        modelRows.map((row) => [row.model_name, row.provider]),
      );
      assert.equal(modelProviderByModel.size, 9);
    });

    after(async () => {
      await cleanupTestData();
    });

    it("dry run (default) writes nothing and reports all four orgs safely", async () => {
      const result = runSeed([
        "--clerk-user-ids",
        clerkUserIdsArg,
        "--days",
        "2",
      ]);

      assert.equal(result.status, 0, result.output);
      assert.match(result.stdout, /Target DB: host=\S+ database=\S+/);
      assert.match(result.stdout, /Mode: dry run/);
      for (let index = 0; index < DEMO_ORGS.length; index += 1) {
        const org = DEMO_ORGS[index];
        assert.match(
          result.stdout,
          new RegExp(
            `=== Org ${index + 1}/4: ${org.name.replace(/[()]/g, "\\$&")} \\(owner=\\S+\\) ===`,
          ),
        );
      }
      assert.match(result.stdout, /Rows: \d+/);
      assert.match(result.stdout, /Rows by team:/);
      assert.match(result.stdout, /Rows by provider:/);
      assert.match(result.stdout, /Rows by model:/);
      assert.match(result.stdout, /Revoked key: seed: Old CI key/);
      assert.match(
        result.stdout,
        /revoked_at=\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST/,
      );
      assert.match(result.stdout, /Team spend this month/);
      assert.match(result.stdout, /Sample rows \(no keys\):/);
      assert.match(result.stdout, /=== Grand totals across all orgs ===/);
      assert.match(result.stdout, /Models covered: 9\/9/);
      assertNoSecretsInOutput(result.output);

      for (const org of DEMO_ORGS) {
        assert.equal(await findUser(org.clerkUserId), null);
      }
      const normalOrgs = await readOwnerOrgs(normalOrg.userId);
      assert.equal(normalOrgs.length, 1);
      assert.equal(normalOrgs[0].id, normalOrg.orgId);
    });

    it("enforces safety guards: --clean needs --yes-dev, production refused, and SEED_DEMO_EMAILS needs exactly 4 valid emails", () => {
      const cleanGuard = runSeed([
        "--clean",
        "--clerk-user-ids",
        clerkUserIdsArg,
        "--days",
        "2",
      ]);
      assert.notEqual(cleanGuard.status, 0);
      assert.match(cleanGuard.output, /Refusing to clean without --yes-dev/);
      assertNoSecretsInOutput(cleanGuard.output);

      const production = runSeed(
        ["--clerk-user-ids", clerkUserIdsArg, "--days", "2"],
        { NODE_ENV: "production" },
      );
      assert.notEqual(production.status, 0);
      assert.match(production.output, /NODE_ENV=production/);
      assertNoSecretsInOutput(production.output);

      for (const badEmails of [
        "",
        "one@example.com,two@example.com,three@example.com",
        "one@example.com,two@example.com,three@example.com,four@example.com,five@example.com",
        "one@example.com,not-an-email,three@example.com,four@example.com",
      ]) {
        const invalid = runSeed(["--days", "2"], {
          SEED_DEMO_EMAILS: badEmails,
        });
        assert.notEqual(invalid.status, 0, `expected failure for ${badEmails}`);
        assert.match(invalid.output, /SEED_DEMO_EMAILS/);
        assertNoSecretsInOutput(invalid.output);
      }

      // SEED_DEMO_EMAIL still works as a fallback for Acme (first entry) only:
      // validation passes and the script proceeds to the Clerk secret check.
      const fallback = runSeed(["--days", "2"], {
        SEED_DEMO_EMAILS:
          ",two@example.com,three@example.com,four@example.com",
        SEED_DEMO_EMAIL: "one@example.com",
        CLERK_SECRET_KEY: "",
      });
      assert.notEqual(fallback.status, 0);
      assert.match(fallback.output, /CLERK_SECRET_KEY is required/);
      assert.doesNotMatch(fallback.output, /SEED_DEMO_EMAILS must/);
      assertNoSecretsInOutput(fallback.output);
    });

    it("creates all four demo orgs with teams, active + revoked keys, budgets and ~3 days of rows", async () => {
      const result = runSeed([
        "--yes-dev",
        "--clerk-user-ids",
        clerkUserIdsArg,
        "--days",
        SEED_DAYS,
      ]);

      assert.equal(result.status, 0, result.output);
      assertNoSecretsInOutput(result.output);
      assert.match(result.stdout, /Mode: write/);

      const unionModels = new Set();
      const nowMs = Date.now();
      const earliestMs =
        nowMs - Number(SEED_DAYS) * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;

      for (const org of DEMO_ORGS) {
        const userId = await findUser(org.clerkUserId);
        assert.ok(userId, `expected users row for ${org.clerkUserId}`);
        const state = await readDemoState(userId, org.name);
        assert.ok(state.org, `expected demo org ${org.name}`);
        assert.equal(state.org.name, org.name);
        assert.equal(state.org.plan, "free");
        assert.equal(state.orgCount, 1);
        assert.equal(state.memberships.length, 1);
        assert.equal(state.memberships[0].role, "owner");
        assert.equal(String(state.memberships[0].user_id), String(userId));

        assert.deepEqual(
          state.teams.map((team) => team.name),
          org.teams,
        );
        for (const team of state.teams) {
          assert.match(team.monthly_budget_inr, /^\d+\.00$/);
          const budget = Number(team.monthly_budget_inr);
          assert.ok(budget >= 100);
          if (budget < 5000) {
            assert.equal(budget % 50, 0);
          } else {
            assert.equal(budget % 500, 0);
          }
        }

        const expectedKeys = org.teams.length + 1;
        assert.equal(state.keys.length, expectedKeys);

        const revokedTeam = state.teams.find(
          (team) => team.name === org.revokedTeam,
        );
        assert.ok(revokedTeam, `missing revoked team ${org.revokedTeam}`);
        const oldCiKey = state.keys.find(
          (key) => key.name === REVOKED_KEY_NAME,
        );
        assert.ok(oldCiKey, `expected revoked Old CI key for ${org.name}`);
        const activeKeys = state.keys.filter(
          (key) => key.name !== REVOKED_KEY_NAME,
        );
        assert.deepEqual(
          activeKeys.map((key) => key.name),
          org.teams.map((name) => `seed: ${name}`),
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
        assert.equal(keyByTeamId.size, org.teams.length);

        assert.equal(oldCiKey.org_id, state.org.id);
        assert.equal(oldCiKey.team_id, revokedTeam.id);
        assert.equal(oldCiKey.rpm_limit, 60);
        assert.match(oldCiKey.key_hash, /^[0-9a-f]{64}$/);
        assert.match(oldCiKey.prefix, /^gw_live_[A-Za-z0-9_-]{4}$/);
        assert.equal(String(oldCiKey.created_by), String(userId));
        assert.equal(String(oldCiKey.updated_by), String(userId));
        assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(oldCiKey)), false);
        assert.ok(oldCiKey.revoked_at, "Old CI key must be revoked");
        const revokedAtMs = new Date(oldCiKey.revoked_at).getTime();
        const expectedRevokedMs =
          nowMs - REVOKED_KEY_DAYS_AGO * 24 * 60 * 60 * 1000;
        assert.ok(
          Math.abs(revokedAtMs - expectedRevokedMs) <= 10 * 60 * 1000,
          "Old CI key revoked_at should be about 10 days ago",
        );
        assert.equal(keyByTeamId.has(oldCiKey.id), false);

        assert.ok(state.logs.length > 100, `${org.name} expected seeded rows`);
        assert.ok(state.logs.length < 2400, `${org.name} expected ~3 days of rows`);
        assert.equal(state.seedLogCount, state.logs.length);

        const teamIds = new Set(state.teams.map((team) => team.id));
        const activeKeyIds = new Set(activeKeys.map((key) => key.id));
        const orgModels = new Set();
        let seen401 = 0;

        for (const row of state.logs) {
          assert.equal(row.org_id, state.org.id);
          assert.ok(teamIds.has(row.team_id), "row must belong to a demo team");
          assert.ok(row.feature_tag.startsWith("seed:"));
          assert.match(
            row.user_tag,
            new RegExp(`^[a-z]+@${org.domain.replace(".", "\\.")}$`),
          );
          assert.ok(
            modelProviderByModel.has(row.model),
            `unknown model ${row.model} in ${org.name}`,
          );
          assert.equal(row.provider, modelProviderByModel.get(row.model));
          assert.equal(row.model.startsWith(`${row.provider}/`), false);
          orgModels.add(row.model);
          assert.ok(Number.isInteger(row.latency_ms) && row.latency_ms > 0);
          const createdAt = new Date(row.created_at).getTime();
          assert.ok(createdAt >= earliestMs);
          assert.ok(createdAt <= nowMs + 60_000);

          if (row.status === 401) {
            seen401 += 1;
            assert.equal(row.key_id, oldCiKey.id);
            assert.equal(row.team_id, revokedTeam.id);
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

        assert.ok(
          seen401 > 0,
          `${org.name} expected at least one 401 row for the revoked key`,
        );
        assert.ok(
          orgModels.size >= 5,
          `${org.name} should use at least 5 models, used ${orgModels.size}`,
        );
        for (const model of orgModels) {
          unionModels.add(model);
        }
        const orgProviders = new Set(
          state.logs.map((row) => row.provider),
        );
        assert.deepEqual([...orgProviders].sort(), ["gemini", "groq"]);
      }

      assert.equal(
        unionModels.size,
        modelProviderByModel.size,
        "all 9 catalogue models should appear across the four orgs",
      );
      lastWriteOutput = result.output;
    });

    it("does not store or print a full API key anywhere", async () => {
      assert.ok(lastWriteOutput, "write run must have happened first");
      assert.equal(FULL_KEY_PATTERN.test(lastWriteOutput), false);

      for (const org of DEMO_ORGS) {
        const userId = await findUser(org.clerkUserId);
        const state = await readDemoState(userId, org.name);
        assert.ok(state.org, `${org.name} must be seeded`);
        assert.equal(state.keys.length, org.teams.length + 1);

        for (const key of state.keys) {
          assert.equal(FULL_KEY_PATTERN.test(JSON.stringify(key)), false);
          assert.equal(key.key_hash.startsWith("gw_live_"), false);
          assert.equal(key.key_hash.length, 64);
          assert.equal(key.prefix.length, 12);
        }

        for (const row of state.logs) {
          assert.equal(
            FULL_KEY_PATTERN.test(
              JSON.stringify([
                row.model,
                row.provider,
                row.user_tag,
                row.feature_tag,
              ]),
            ),
            false,
          );
        }
      }
    });

    it("re-run replaces previous seed data for all four orgs instead of duplicating it", async () => {
      const beforeStates = [];
      for (const org of DEMO_ORGS) {
        const userId = await findUser(org.clerkUserId);
        const state = await readDemoState(userId, org.name);
        assert.equal(state.orgCount, 1);
        assert.equal(state.teams.length, org.teams.length);
        assert.equal(state.keys.length, org.teams.length + 1);
        assert.equal(state.memberships.length, 1);
        beforeStates.push({ org, userId, state });
      }

      const rerun = runSeed([
        "--yes-dev",
        "--clerk-user-ids",
        clerkUserIdsArg,
        "--days",
        SEED_DAYS,
      ]);
      assert.equal(rerun.status, 0, rerun.output);
      assertNoSecretsInOutput(rerun.output);

      for (const { org, userId, state: before } of beforeStates) {
        const afterState = await readDemoState(userId, org.name);
        assert.equal(afterState.orgCount, 1);
        assert.equal(afterState.org.name, org.name);
        assert.equal(afterState.teams.length, org.teams.length);
        assert.equal(afterState.keys.length, org.teams.length + 1);
        assert.equal(afterState.memberships.length, 1);
        assert.ok(
          Math.abs(afterState.logCount - before.logCount) <= 20,
          `${org.name} expected ~${before.logCount} rows after re-run, got ${afterState.logCount}`,
        );
        assert.equal(afterState.seedLogCount, afterState.logCount);
        if (before.org.id !== afterState.org.id) {
          const oldOrg = await sql.query(
            "select id from public.orgs where id = $1",
            [before.org.id],
          );
          assert.equal(oldOrg.length, 0, "previous demo org should be removed");
        }
      }

      lastWriteOutput = rerun.output;
    });

    it("aborts when any owner owns a non-demo org and never touches that org or other orgs", async () => {
      const acmeUser = await findUser(DEMO_ORGS[0].clerkUserId);
      const acmeBefore = await readDemoState(acmeUser, DEMO_ORGS[0].name);
      assert.ok(acmeBefore.org, "Acme must be seeded before the abort test");

      const result = runSeed([
        "--yes-dev",
        "--clerk-user-ids",
        [
          DEMO_ORGS[0].clerkUserId,
          userNormal,
          DEMO_ORGS[2].clerkUserId,
          DEMO_ORGS[3].clerkUserId,
        ].join(","),
        "--days",
        SEED_DAYS,
      ]);

      assert.notEqual(result.status, 0);
      assert.match(result.output, /Nimbus Health \(demo\)/);
      assert.match(result.output, /already owns/);
      assertNoSecretsInOutput(result.output);

      const userId = await findUser(userNormal);
      assert.equal(userId, normalOrg.userId);
      const ownerOrgs = await readOwnerOrgs(userId);
      assert.equal(ownerOrgs.length, 1);
      assert.equal(ownerOrgs[0].id, normalOrg.orgId);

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

      // Abort happens before any org is written: Acme stays unchanged.
      const acmeAfter = await readDemoState(acmeUser, DEMO_ORGS[0].name);
      assert.equal(acmeAfter.org.id, acmeBefore.org.id);
      assert.equal(acmeAfter.logCount, acmeBefore.logCount);
      assert.equal(acmeAfter.teams.length, acmeBefore.teams.length);
      assert.equal(acmeAfter.keys.length, acmeBefore.keys.length);
    });

    it("--clean removes all four demo orgs' seeded data in FK order and leaves non-demo orgs untouched", async () => {
      const demoOrgIds = [];
      for (const org of DEMO_ORGS) {
        const userId = await findUser(org.clerkUserId);
        assert.ok(userId, `expected user row for ${org.name}`);
        const state = await readDemoState(userId, org.name);
        assert.ok(state.org, `expected demo org ${org.name}`);
        assert.ok(state.logCount > 100);
        demoOrgIds.push(state.org.id);
      }

      // A non-seed row in the Acme demo org must survive the seed-log delete rule.
      const keyRows = await sql.query(
        "select team_id, id from public.api_keys where org_id = $1 limit 1",
        [demoOrgIds[0]],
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
          demoOrgIds[0],
          keyRows[0].team_id,
          keyRows[0].id,
          `${TEST_PREFIX}non_seed_user_${runId}`,
          `${TEST_PREFIX}non_seed_log_${runId}`,
        ],
      );
      extraLogId = Number(extraRows[0].id);

      const nonDemoBefore = await readNonDemoCounts();
      const normalLogCountBefore = await countLogsForOrg(normalOrg.orgId);
      const normalTeamCountBefore = (
        await sql.query(
          "select count(*)::int as count from public.teams where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      const normalKeyCountBefore = (
        await sql.query(
          "select count(*)::int as count from public.api_keys where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;

      const clean = runSeed([
        "--clean",
        "--yes-dev",
        "--clerk-user-ids",
        clerkUserIdsArg,
        "--days",
        SEED_DAYS,
      ]);
      assert.equal(clean.status, 0, clean.output);
      for (const org of DEMO_ORGS) {
        assert.ok(
          clean.stdout.includes(`Cleaned "${org.name}"`),
          `expected clean message for ${org.name}`,
        );
      }
      assertNoSecretsInOutput(clean.output);

      for (let index = 0; index < DEMO_ORGS.length; index += 1) {
        const org = DEMO_ORGS[index];
        const orgId = demoOrgIds[index];
        const userId = await findUser(org.clerkUserId);
        assert.ok(userId, `${org.name} user row must be kept`);
        const ownerOrgs = await readOwnerOrgs(userId);
        assert.equal(ownerOrgs.length, 0);

        const remainingOrgs = await sql.query(
          "select id from public.orgs where id = $1",
          [orgId],
        );
        assert.equal(remainingOrgs.length, 0);
        for (const table of ["teams", "api_keys", "memberships"]) {
          const rows = await sql.query(
            `select id from public.${table} where org_id = $1`,
            [orgId],
          );
          assert.equal(rows.length, 0, `${table} rows must be deleted`);
        }
        const remainingSeedLogs = await sql.query(
          `select id from public.request_logs
            where org_id = $1 and feature_tag like 'seed:%'`,
          [orgId],
        );
        assert.equal(remainingSeedLogs.length, 0);
      }

      const extraAfter = await sql.query(
        "select id, feature_tag from public.request_logs where id = $1::bigint",
        [extraLogId],
      );
      assert.equal(extraAfter.length, 1);
      assert.equal(
        extraAfter[0].feature_tag,
        `${TEST_PREFIX}non_seed_log_${runId}`,
      );

      // Non-demo orgs are untouched (counts before and after match).
      const nonDemoAfter = await readNonDemoCounts();
      assert.deepEqual(nonDemoAfter, nonDemoBefore);
      assert.equal(
        await countLogsForOrg(normalOrg.orgId),
        normalLogCountBefore,
      );
      const normalTeamCountAfter = (
        await sql.query(
          "select count(*)::int as count from public.teams where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      const normalKeyCountAfter = (
        await sql.query(
          "select count(*)::int as count from public.api_keys where org_id = $1",
          [normalOrg.orgId],
        )
      )[0].count;
      assert.equal(normalTeamCountAfter, normalTeamCountBefore);
      assert.equal(normalKeyCountAfter, normalKeyCountBefore);

      await sql.query(
        "delete from public.request_logs where id = $1::bigint",
        [extraLogId],
      );
      extraLogId = null;
    });
  },
);
