import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getClerkTestUser } from "../helpers/clerk-test-session.mjs";
import {
  assertNoSecrets,
  fetchKeysPage,
  projectRoot,
  realDatabaseUrl,
  runId,
  sleep,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const TEST_PREFIX = "test_s8_";
const TEST_KEY_NAME_PREFIX = "test_s8_key_";
const E2E_KEY_NAME_PREFIX = "E2E Key ";
const KEY_FORMAT = /^gw_live_[A-Za-z0-9_-]{43}$/;

// Allow Node to import the TypeScript DB functions directly, resolving the
// project's `@/` alias and extensionless relative imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

async function cleanupTestData() {
  // Delete API keys first: org/team FKs are ON DELETE NO ACTION and the test
  // keys reference both. Then memberships, teams, orgs and users.
  await sql.query(
    "delete from public.api_keys where name like $1 or name like $2",
    [`${TEST_PREFIX}%`, `${E2E_KEY_NAME_PREFIX}%`],
  );
  await sql.query("delete from public.teams where name like $1", [
    `${TEST_PREFIX}%`,
  ]);
  await sql.query(
    `delete from public.memberships
      where org_id in (select id from public.orgs where name like $1)
         or user_id in (select id from public.users where clerk_user_id like $1)`,
    [`${TEST_PREFIX}%`],
  );
  await sql.query("delete from public.orgs where name like $1", [
    `${TEST_PREFIX}%`,
  ]);
  await sql.query("delete from public.users where clerk_user_id like $1", [
    `${TEST_PREFIX}%`,
  ]);
}

async function createTestUserAndOrg(label) {
  const clerkUserId = `${TEST_PREFIX}${runId}-${label}`;
  const userRows = await sql.query(
    `insert into public.users (clerk_user_id, email, name)
     values ($1, $2, $3)
     returning id`,
    [clerkUserId, `${clerkUserId}@example.test`, `S8 ${label}`],
  );
  const userId = Number(userRows[0].id);
  const orgRows = await sql.query(
    `insert into public.orgs (name, plan, created_by, updated_by)
     values ($1, 'free', $2, $2)
     returning id`,
    [`${TEST_PREFIX}org_${runId}-${label}`, userId],
  );

  return { clerkUserId, userId, orgId: orgRows[0].id };
}

async function createTestTeam(orgId, userId, name) {
  const rows = await sql.query(
    `insert into public.teams (org_id, name, monthly_budget_inr, created_by, updated_by)
     values ($1, $2, '5000.00', $3, $3)
     returning id, name`,
    [orgId, name, userId],
  );
  return rows[0];
}

async function readApiKeyRow(id) {
  const rows = await sql.query(
    `select id, org_id, team_id, name, key_hash, prefix, rpm_limit,
            revoked_at, created_by, created_at, updated_by, updated_at
       from public.api_keys
      where id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

async function countApiKeysForOrg(orgId) {
  const rows = await sql.query(
    "select count(*)::int as count from public.api_keys where org_id = $1",
    [orgId],
  );
  return rows[0]?.count ?? 0;
}

async function countApiKeysNamed(name) {
  const rows = await sql.query(
    "select count(*)::int as count from public.api_keys where name = $1",
    [name],
  );
  return rows[0]?.count ?? 0;
}

async function readE2eOwner(clerkUserId) {
  const userRows = await sql.query(
    "select id from public.users where clerk_user_id = $1",
    [clerkUserId],
  );
  assert.equal(userRows.length, 1, "expected one E2E user row");

  const userId = Number(userRows[0].id);
  const membershipRows = await sql.query(
    `select org_id
       from public.memberships
      where user_id = $1 and role = 'owner'
      order by id
      limit 1`,
    [userId],
  );
  assert.equal(membershipRows.length, 1, "expected one E2E owner membership");

  return { userId, orgId: membershipRows[0].org_id };
}

describe(
  "api_keys catalog (read-only, DEV database)",
  { concurrency: false },
  () => {
    it("KY-01: public.api_keys has the approved columns and nullability", async () => {
      const columns = await sql.query(
        `select column_name, data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public' and table_name = 'api_keys'
          order by ordinal_position`,
      );

      assert.deepEqual(
        columns.map((column) => ({
          name: column.column_name,
          type: column.data_type,
          nullable: column.is_nullable,
          default: column.column_default,
        })),
        [
          {
            name: "id",
            type: "uuid",
            nullable: "NO",
            default: "gen_random_uuid()",
          },
          { name: "org_id", type: "uuid", nullable: "YES", default: null },
          { name: "team_id", type: "uuid", nullable: "YES", default: null },
          { name: "name", type: "text", nullable: "YES", default: null },
          { name: "key_hash", type: "text", nullable: "YES", default: null },
          { name: "prefix", type: "text", nullable: "YES", default: null },
          {
            name: "rpm_limit",
            type: "integer",
            nullable: "YES",
            default: null,
          },
          {
            name: "revoked_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: null,
          },
          { name: "created_by", type: "bigint", nullable: "YES", default: null },
          {
            name: "created_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
          },
          { name: "updated_by", type: "bigint", nullable: "YES", default: null },
          {
            name: "updated_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
          },
        ],
      );
    });

    it("KY-01: api_keys has the approved key_hash unique constraint and only its indexes", async () => {
      const rows = await sql.query(
        `select c.conname as constraint_name,
                c.contype as constraint_type,
                pg_get_constraintdef(c.oid) as constraint_definition,
                (select array_agg(a.attname order by k.ord)
                   from unnest(c.conkey) with ordinality as k(attnum, ord)
                   join pg_attribute a
                     on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns
           from pg_constraint c
           join pg_class t on t.oid = c.conrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public'
            and t.relname = 'api_keys'
            and c.contype in ('u', 'c')`,
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].constraint_name, "api_keys_key_hash_unique");
      assert.equal(rows[0].constraint_type, "u");
      assert.equal(rows[0].constraint_definition, "UNIQUE (key_hash)");
      const columns = Array.isArray(rows[0].columns)
        ? rows[0].columns
        : String(rows[0].columns).replace(/^\{|\}$/g, "").split(",");
      assert.deepEqual(columns, ["key_hash"]);

      const indexes = await sql.query(
        `select i.relname as index_name
           from pg_index ix
           join pg_class i on i.oid = ix.indexrelid
           join pg_class t on t.oid = ix.indrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public' and t.relname = 'api_keys'
          order by i.relname`,
      );
      assert.deepEqual(
        indexes.map((row) => row.index_name),
        ["api_keys_key_hash_unique", "api_keys_pkey"],
      );
    });

    it("KY-01: api_keys has four FKs with the approved delete rules", async () => {
      const rows = await sql.query(
        `select c.conname as constraint_name,
                c.contype as constraint_type,
                c.confdeltype as delete_action,
                c.confupdtype as update_action,
                pg_get_constraintdef(c.oid) as constraint_definition
           from pg_constraint c
           join pg_class t on t.oid = c.conrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public'
            and c.contype = 'f'
            and t.relname = 'api_keys'
          order by c.conname`,
      );

      const expected = [
        [
          "api_keys_created_by_users_id_fk",
          "n",
          "FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
        [
          "api_keys_org_id_orgs_id_fk",
          "a",
          "FOREIGN KEY (org_id) REFERENCES orgs(id)",
        ],
        [
          "api_keys_team_id_teams_id_fk",
          "a",
          "FOREIGN KEY (team_id) REFERENCES teams(id)",
        ],
        [
          "api_keys_updated_by_users_id_fk",
          "n",
          "FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
      ];

      assert.equal(rows.length, expected.length);
      expected.forEach(([name, deleteAction, definition], index) => {
        const row = rows[index];
        assert.equal(row.constraint_name, name);
        assert.equal(row.constraint_type, "f");
        assert.equal(row.delete_action, deleteAction);
        assert.equal(row.update_action, "a");
        assert.equal(row.constraint_definition, definition);
      });
    });

    it("KY-01: 0007_api_keys is recorded in Drizzle history with the matching hash", async () => {
      const rows = await sql.query(
        `select id, hash, created_at
           from drizzle.__drizzle_migrations
          where created_at = 1798051187018`,
      );

      assert.equal(rows.length, 1);
      const expectedHash = createHash("sha256")
        .update(readFileSync(path.join(projectRoot, "drizzle/0007_api_keys.sql")))
        .digest("hex");
      assert.equal(rows[0].hash, expectedHash);
    });
  },
);

describe(
  "api keys data layer and /keys page (DEV database)",
  { concurrency: false },
  () => {
    let server;
    let e2eUser;
    let e2eOwner;
    let orgA;
    let orgB;
    let teamA;
    let teamB;
    let teamE2e;
    let createApiKey;
    let listApiKeys;
    let revokeApiKey;
    let TeamNotFoundError;
    let ApiKeyNotFoundError;
    let hashApiKey;
    const generatedFullKeys = [];

    before(async () => {
      await cleanupTestData();

      const apiKeysModule = await import("../../src/lib/db/api-keys.ts");
      createApiKey = apiKeysModule.createApiKey;
      listApiKeys = apiKeysModule.listApiKeys;
      revokeApiKey = apiKeysModule.revokeApiKey;
      TeamNotFoundError = apiKeysModule.TeamNotFoundError;
      ApiKeyNotFoundError = apiKeysModule.ApiKeyNotFoundError;
      ({ hashApiKey } = await import("../../src/lib/keys/generate.ts"));

      e2eUser = await getClerkTestUser();
      server = await startNextServer();

      // Provision the E2E user's own org/owner membership through the real app
      // if this is their first visit, then read it.
      const firstVisit = await fetchKeysPage(server);
      assert.equal(firstVisit.status, 200);
      e2eOwner = await readE2eOwner(e2eUser.id);

      orgA = await createTestUserAndOrg("a");
      orgB = await createTestUserAndOrg("b");
      teamA = await createTestTeam(orgA.orgId, orgA.userId, `${TEST_PREFIX}team_a_${runId}`);
      teamB = await createTestTeam(orgB.orgId, orgB.userId, `${TEST_PREFIX}team_b_${runId}`);
    });

    after(async () => {
      await server?.stop();
      await cleanupTestData();
    });

    it("KY-01: createApiKey stores only hash + prefix + rpm_limit 60 + audit ids and never the full key", async () => {
      const created = await createApiKey(orgA.orgId, orgA.userId, {
        teamId: teamA.id,
        name: `${TEST_KEY_NAME_PREFIX}primary_${runId}`,
      });
      generatedFullKeys.push(created.key);

      assert.equal(KEY_FORMAT.test(created.key), true, "key format");
      assert.equal(created.apiKey.prefix, created.key.slice(0, 12));
      assert.equal(created.apiKey.name, `${TEST_KEY_NAME_PREFIX}primary_${runId}`);
      assert.equal(created.apiKey.teamName, teamA.name);
      assert.equal(created.apiKey.rpmLimit, 60);
      assert.equal(created.apiKey.createdAt instanceof Date, true);
      assert.equal(created.apiKey.revokedAt, null);
      assert.equal(
        Object.prototype.hasOwnProperty.call(created.apiKey, "keyHash"),
        false,
      );

      const row = await readApiKeyRow(created.apiKey.id);
      assert.ok(row, "expected the created api_keys row");
      assert.equal(row.org_id, orgA.orgId);
      assert.equal(row.team_id, teamA.id);
      assert.equal(row.name, `${TEST_KEY_NAME_PREFIX}primary_${runId}`);
      assert.equal(row.key_hash, hashApiKey(created.key));
      assert.equal(row.key_hash.length, 64);
      assert.equal(row.key_hash, createHash("sha256").update(created.key).digest("hex"));
      assert.equal(row.prefix, created.key.slice(0, 12));
      assert.equal(row.rpm_limit, 60);
      assert.equal(row.revoked_at, null);
      assert.equal(String(row.created_by), String(orgA.userId));
      assert.equal(String(row.updated_by), String(orgA.userId));

      // Check every column: the full key must never be persisted anywhere.
      for (const [column, value] of Object.entries(row)) {
        if (value === null) {
          continue;
        }
        const text = value instanceof Date ? value.toISOString() : String(value);
        assert.equal(
          text.includes(created.key),
          false,
          `full key must not appear in column ${column}`,
        );
      }
    });

    it("KY-01: createApiKey rejects a team from another org and inserts nothing", async () => {
      const crossName = `${TEST_KEY_NAME_PREFIX}cross_${runId}`;
      const orgABefore = await countApiKeysForOrg(orgA.orgId);
      const orgBBefore = await countApiKeysForOrg(orgB.orgId);

      await assert.rejects(
        () =>
          createApiKey(orgA.orgId, orgA.userId, {
            teamId: teamB.id,
            name: crossName,
          }),
        (error) => {
          assert.equal(error instanceof TeamNotFoundError, true);
          assert.equal(error.message, "Team not found.");
          return true;
        },
      );

      assert.equal(await countApiKeysForOrg(orgA.orgId), orgABefore);
      assert.equal(await countApiKeysForOrg(orgB.orgId), orgBBefore);
      assert.equal(await countApiKeysNamed(crossName), 0);
    });

    it("KY-01: listApiKeys is org-scoped, newest first and never returns key_hash", async () => {
      const first = await createApiKey(orgA.orgId, orgA.userId, {
        teamId: teamA.id,
        name: `${TEST_KEY_NAME_PREFIX}order_a_${runId}`,
      });
      generatedFullKeys.push(first.key);
      await sleep(20);
      const second = await createApiKey(orgA.orgId, orgA.userId, {
        teamId: teamA.id,
        name: `${TEST_KEY_NAME_PREFIX}order_b_${runId}`,
      });
      generatedFullKeys.push(second.key);
      const other = await createApiKey(orgB.orgId, orgB.userId, {
        teamId: teamB.id,
        name: `${TEST_KEY_NAME_PREFIX}order_other_${runId}`,
      });
      generatedFullKeys.push(other.key);

      const listA = await listApiKeys(orgA.orgId);
      const listB = await listApiKeys(orgB.orgId);
      const firstIndex = listA.findIndex((record) => record.id === first.apiKey.id);
      const secondIndex = listA.findIndex((record) => record.id === second.apiKey.id);
      assert.ok(firstIndex >= 0 && secondIndex >= 0);
      assert.ok(
        secondIndex < firstIndex,
        "expected the newer key to appear before the older key",
      );
      assert.equal(listA.some((record) => record.id === other.apiKey.id), false);
      assert.equal(listB.some((record) => record.id === other.apiKey.id), true);
      assert.equal(listA.some((record) => record.id === other.apiKey.id), false);

      const rowA = await readApiKeyRow(first.apiKey.id);
      const serialized = JSON.stringify(listA);
      assert.equal(serialized.includes(rowA.key_hash), false);
      assert.equal(serialized.includes("key_hash"), false);
      assert.equal(serialized.includes("keyHash"), false);

      for (const record of listA) {
        assert.deepEqual(Object.keys(record).sort(), [
          "createdAt",
          "id",
          "name",
          "prefix",
          "revokedAt",
          "rpmLimit",
          "teamName",
        ]);
        assert.equal(record.teamName, teamA.name);
      }
    });

    it("KY-01: revoke sets revoked_at, is a no-op when repeated and rejects another org's key", async () => {
      const target = await createApiKey(orgA.orgId, orgA.userId, {
        teamId: teamA.id,
        name: `${TEST_KEY_NAME_PREFIX}revoke_${runId}`,
      });
      generatedFullKeys.push(target.key);
      const otherOrg = await createApiKey(orgB.orgId, orgB.userId, {
        teamId: teamB.id,
        name: `${TEST_KEY_NAME_PREFIX}revoke_other_${runId}`,
      });
      generatedFullKeys.push(otherOrg.key);

      assert.equal((await readApiKeyRow(target.apiKey.id)).revoked_at, null);
      await revokeApiKey(orgA.orgId, orgA.userId, target.apiKey.id);

      const revoked = await readApiKeyRow(target.apiKey.id);
      assert.ok(revoked.revoked_at, "expected revoked_at to be set");
      assert.equal(String(revoked.updated_by), String(orgA.userId));
      const firstRevokedAt = new Date(revoked.revoked_at).getTime();

      await sleep(30);
      await revokeApiKey(orgA.orgId, orgA.userId, target.apiKey.id);
      const afterSecond = await readApiKeyRow(target.apiKey.id);
      assert.equal(new Date(afterSecond.revoked_at).getTime(), firstRevokedAt);
      assert.equal(String(afterSecond.updated_by), String(orgA.userId));

      await assert.rejects(
        () => revokeApiKey(orgA.orgId, orgA.userId, otherOrg.apiKey.id),
        (error) => {
          assert.equal(error instanceof ApiKeyNotFoundError, true);
          assert.equal(error.message, "API key not found.");
          return true;
        },
      );
      const otherRow = await readApiKeyRow(otherOrg.apiKey.id);
      assert.equal(otherRow.revoked_at, null);

      await assert.rejects(
        () => revokeApiKey(orgA.orgId, orgA.userId, randomUUID()),
        (error) => {
          assert.equal(error instanceof ApiKeyNotFoundError, true);
          return true;
        },
      );
    });

    it("KY-01: signed-in GET /keys shows the team-first empty state and /teams link when the org has no teams", async () => {
      const result = await fetchKeysPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("Create a team first"));
      assert.ok(result.html.includes("API keys belong to a team."));
      assert.ok(result.html.includes('href="/teams"'));
      assert.ok(result.html.includes("Go to teams"));
      assert.ok(result.html.includes("No API keys yet"));
      assert.equal(result.html.includes("Create an API key"), false);
      assertNoSecrets(result.html);
    });

    it("KY-01: signed-in GET /keys renders prefixes and never a full key or key_hash", async () => {
      teamE2e = await createTestTeam(
        e2eOwner.orgId,
        e2eOwner.userId,
        `${TEST_PREFIX}team_e2e_${runId}`,
      );
      const e2eKey = await createApiKey(e2eOwner.orgId, e2eOwner.userId, {
        teamId: teamE2e.id,
        name: `${TEST_KEY_NAME_PREFIX}e2e_page_${runId}`,
      });
      generatedFullKeys.push(e2eKey.key);
      const e2eRow = await readApiKeyRow(e2eKey.apiKey.id);
      const orgAKey = await createApiKey(orgA.orgId, orgA.userId, {
        teamId: teamA.id,
        name: `${TEST_KEY_NAME_PREFIX}hidden_from_e2e_${runId}`,
      });
      generatedFullKeys.push(orgAKey.key);

      const result = await fetchKeysPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("<h1"));
      assert.ok(result.html.includes("API keys"));
      assert.ok(result.html.includes("Create an API key"));
      assert.ok(result.html.includes("API key list"));
      assert.ok(result.html.includes("API keys table"));
      assert.ok(result.html.includes("Rate limit"));
      assert.ok(result.html.includes("Created (IST)"));
      assert.ok(result.html.includes("Status"));
      assert.ok(result.html.includes("Actions"));
      assert.ok(result.html.includes(`data-key-id="${e2eKey.apiKey.id}"`));
      assert.ok(result.html.includes(`data-key-prefix="${e2eKey.apiKey.prefix}"`));
      assert.ok(result.html.includes(`${e2eKey.apiKey.prefix}…`));
      assert.ok(result.html.includes("Active"));
      assert.ok(result.html.includes("60/min"));
      assert.ok(result.html.includes(teamE2e.name));
      assert.equal(result.html.includes(`data-key-id="${orgAKey.apiKey.id}"`), false);
      assert.equal(result.html.includes(e2eKey.key), false);
      assert.equal(
        /gw_live_[A-Za-z0-9_-]{43}/.test(result.html),
        false,
        "HTML must not contain a full API key",
      );
      assert.equal(result.html.includes(e2eRow.key_hash), false);
      assert.equal(result.html.includes("key_hash"), false);
      assert.ok(result.html.includes("Copy this key now") === false);
      assertNoSecrets(result.html);
    });

    it("KY-01: signed-out GET /keys redirects to /sign-in", async () => {
      const response = await fetch(`${server.baseUrl}/keys`, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });

      assert.ok(
        [302, 303, 307, 308].includes(response.status),
        `expected a redirect, got HTTP ${response.status}`,
      );
      const location = response.headers.get("location") ?? "";
      assert.ok(
        location.includes("/sign-in"),
        `expected redirect to /sign-in, got ${location}`,
      );
    });

    it("KY-01: the server logs captured during the suite contain no full key", () => {
      const logs = server.getLogs();

      assert.equal(
        /gw_live_[A-Za-z0-9_-]{43}/.test(logs),
        false,
        "server logs must not contain a full API key",
      );
      for (const key of generatedFullKeys) {
        assert.equal(
          logs.includes(key),
          false,
          "server logs must not contain a generated full key",
        );
      }
    });
  },
);

describe(
  "keys page failure (bad database credentials)",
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

    it("KY-01: shows the generic error state, logs a safe reason and leaks no connection details", async () => {
      const result = await fetchKeysPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("API keys are temporarily unavailable"));
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
      assert.equal(result.html.includes("wrong-"), false);

      const logs = server.getLogs();
      const markerLines = logs
        .split(/\r?\n/)
        .filter((line) => line.includes("[keys] failed to provision user"));
      assert.ok(
        markerLines.length > 0,
        "expected a provisioning failure log line",
      );

      const markerLine = markerLines[markerLines.length - 1];
      assert.match(
        markerLine,
        /\[keys\] failed to provision user \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
      );

      const databaseUrl = new URL(realDatabaseUrl);
      assert.equal(markerLine.includes(databaseUrl.host), false);
      assert.equal(markerLine.includes("postgres://"), false);
      assert.equal(markerLine.includes("postgresql://"), false);
      assert.equal(markerLine.includes(runId), false);
      if (databaseUrl.password) {
        assert.equal(
          markerLine.includes(decodeURIComponent(databaseUrl.password)),
          false,
        );
      }
    });
  },
);
