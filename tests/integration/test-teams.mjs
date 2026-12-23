import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getClerkTestUser } from "../helpers/clerk-test-session.mjs";
import {
  assertNoSecrets,
  fetchTeamsPage,
  projectRoot,
  realDatabaseUrl,
  runId,
  sleep,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const TEST_PREFIX = "test_s7_";
const TEST_ORG_PREFIX = "test_s7_org_";
const TEAM_PREFIX = "test_s7_";
const E2E_TEAM_PREFIX = "E2E Team ";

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
  await sql.query(
    "delete from public.teams where name like $1 or name like $2",
    [`${TEAM_PREFIX}%`, `${E2E_TEAM_PREFIX}%`],
  );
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
    [clerkUserId, `${clerkUserId}@example.test`, `S7 ${label}`],
  );
  const userId = Number(userRows[0].id);
  const orgRows = await sql.query(
    `insert into public.orgs (name, plan, created_by, updated_by)
     values ($1, 'free', $2, $2)
     returning id`,
    [`${TEST_ORG_PREFIX}${runId}-${label}`, userId],
  );

  return { clerkUserId, userId, orgId: orgRows[0].id };
}

async function readTeamRow(id) {
  const rows = await sql.query(
    `select id, org_id, name, monthly_budget_inr::text as monthly_budget_inr,
            created_by, updated_by, created_at
       from public.teams
      where id = $1`,
    [id],
  );

  return rows[0] ?? null;
}

async function countTeamsForOrg(orgId) {
  const rows = await sql.query(
    "select count(*)::int as count from public.teams where org_id = $1",
    [orgId],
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
  "teams catalog (read-only, DEV database)",
  { concurrency: false },
  () => {
    it("TM-01: public.teams and memberships.team_id have the approved columns and nullability", async () => {
      const teamsColumns = await sql.query(
        `select column_name, data_type, is_nullable, column_default,
                numeric_precision, numeric_scale
           from information_schema.columns
          where table_schema = 'public' and table_name = 'teams'
          order by ordinal_position`,
      );

      assert.deepEqual(
        teamsColumns.map((column) => ({
          name: column.column_name,
          type: column.data_type,
          nullable: column.is_nullable,
          default: column.column_default,
          precision: column.numeric_precision,
          scale: column.numeric_scale,
        })),
        [
          {
            name: "id",
            type: "uuid",
            nullable: "NO",
            default: "gen_random_uuid()",
            precision: null,
            scale: null,
          },
          {
            name: "org_id",
            type: "uuid",
            nullable: "YES",
            default: null,
            precision: null,
            scale: null,
          },
          {
            name: "name",
            type: "text",
            nullable: "YES",
            default: null,
            precision: null,
            scale: null,
          },
          {
            name: "monthly_budget_inr",
            type: "numeric",
            nullable: "YES",
            default: null,
            precision: 12,
            scale: 2,
          },
          {
            name: "created_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            precision: 64,
            scale: 0,
          },
          {
            name: "created_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            precision: null,
            scale: null,
          },
          {
            name: "updated_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            precision: 64,
            scale: 0,
          },
          {
            name: "updated_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            precision: null,
            scale: null,
          },
        ],
      );

      const membershipColumns = await sql.query(
        `select column_name, data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'memberships'
            and column_name = 'team_id'`,
      );
      assert.deepEqual(membershipColumns, [
        {
          column_name: "team_id",
          data_type: "uuid",
          is_nullable: "YES",
          column_default: null,
        },
      ]);
    });

    it("TM-01: teams and memberships.team_id FKs exist with the approved delete rules", async () => {
      const rows = await sql.query(
        `select t.relname as table_name,
                c.conname as constraint_name,
                c.contype as constraint_type,
                c.confdeltype as delete_action,
                c.confupdtype as update_action,
                pg_get_constraintdef(c.oid) as constraint_definition
           from pg_constraint c
           join pg_class t on t.oid = c.conrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public'
            and c.contype = 'f'
            and (
              t.relname = 'teams'
              or (t.relname = 'memberships'
                  and c.conname = 'memberships_team_id_teams_id_fk')
            )
          order by t.relname, c.conname`,
      );

      const expected = [
        [
          "memberships",
          "memberships_team_id_teams_id_fk",
          "a",
          "FOREIGN KEY (team_id) REFERENCES teams(id)",
        ],
        [
          "teams",
          "teams_created_by_users_id_fk",
          "n",
          "FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
        [
          "teams",
          "teams_org_id_orgs_id_fk",
          "a",
          "FOREIGN KEY (org_id) REFERENCES orgs(id)",
        ],
        [
          "teams",
          "teams_updated_by_users_id_fk",
          "n",
          "FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
      ];

      assert.equal(rows.length, expected.length);
      expected.forEach(([table, name, deleteAction, definition], index) => {
        const row = rows[index];
        assert.equal(row.table_name, table);
        assert.equal(row.constraint_name, name);
        assert.equal(row.constraint_type, "f");
        assert.equal(row.delete_action, deleteAction);
        assert.equal(row.update_action, "a");
        assert.equal(row.constraint_definition, definition);
      });
    });

    it("TM-01: teams has no extra unique constraints or secondary indexes", async () => {
      const uniqueConstraints = await sql.query(
        `select conname
           from pg_constraint
          where conrelid = 'public.teams'::regclass and contype in ('u', 'c')`,
      );
      assert.equal(uniqueConstraints.length, 0);

      const indexes = await sql.query(
        `select i.relname as index_name
           from pg_index ix
           join pg_class i on i.oid = ix.indexrelid
           join pg_class t on t.oid = ix.indrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public' and t.relname = 'teams'
          order by i.relname`,
      );
      assert.deepEqual(
        indexes.map((row) => row.index_name),
        ["teams_pkey"],
      );
    });

    it("TM-01: 0006_teams is recorded in Drizzle history with the matching hash", async () => {
      const rows = await sql.query(
        `select id, hash, created_at
           from drizzle.__drizzle_migrations
          where created_at = 1798046666138`,
      );

      assert.equal(rows.length, 1);
      const expectedHash = createHash("sha256")
        .update(
          readFileSync(path.join(projectRoot, "drizzle/0006_teams.sql")),
        )
        .digest("hex");
      assert.equal(rows[0].hash, expectedHash);
    });
  },
);

describe(
  "teams data layer and /teams page (DEV database)",
  { concurrency: false },
  () => {
    let server;
    let e2eUser;
    let e2eOwner;
    let orgA;
    let orgB;
    let createTeam;
    let listTeams;
    let DuplicateTeamNameError;

    before(async () => {
      await cleanupTestData();

      const teamsModule = await import("../../src/lib/db/teams.ts");
      createTeam = teamsModule.createTeam;
      listTeams = teamsModule.listTeams;
      DuplicateTeamNameError = teamsModule.DuplicateTeamNameError;

      e2eUser = await getClerkTestUser();
      server = await startNextServer();

      // Provision the E2E user's own org/owner membership through the real app
      // if this is their first visit, then read it.
      const firstVisit = await fetchTeamsPage(server);
      assert.equal(firstVisit.status, 200);
      e2eOwner = await readE2eOwner(e2eUser.id);

      orgA = await createTestUserAndOrg("a");
      orgB = await createTestUserAndOrg("b");
    });

    after(async () => {
      await server?.stop();
      await cleanupTestData();
    });

    it("TM-01: createTeam stores the name, exact INR budget and audit user, and listTeams lists it", async () => {
      const team = await createTeam(orgA.orgId, orgA.userId, {
        name: "test_s7_Platform",
        monthlyBudgetInr: "5000.00",
      });

      assert.equal(team.orgId, orgA.orgId);
      assert.equal(team.name, "test_s7_Platform");
      assert.equal(team.monthlyBudgetInr, "5000.00");
      assert.ok(team.createdAt instanceof Date);

      const row = await readTeamRow(team.id);
      assert.ok(row, "expected the created team row");
      assert.equal(row.org_id, orgA.orgId);
      assert.equal(row.name, "test_s7_Platform");
      assert.equal(row.monthly_budget_inr, "5000.00");
      assert.equal(String(row.created_by), String(orgA.userId));
      assert.equal(String(row.updated_by), String(orgA.userId));

      const listed = await listTeams(orgA.orgId);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, team.id);
      assert.equal(listed[0].name, "test_s7_Platform");
      assert.equal(listed[0].monthlyBudgetInr, "5000.00");
    });

    it("TM-01: listTeams returns newest first and preserves decimal budget precision", async () => {
      const first = await createTeam(orgA.orgId, orgA.userId, {
        name: `test_s7_Order A ${runId}`,
        monthlyBudgetInr: "5000.50",
      });
      await sleep(20);
      const second = await createTeam(orgA.orgId, orgA.userId, {
        name: `test_s7_Order B ${runId}`,
        monthlyBudgetInr: "1234.56",
      });

      const listed = await listTeams(orgA.orgId);
      const firstIndex = listed.findIndex((team) => team.id === first.id);
      const secondIndex = listed.findIndex((team) => team.id === second.id);
      assert.ok(firstIndex >= 0 && secondIndex >= 0);
      assert.ok(
        secondIndex < firstIndex,
        "expected the newer team to appear before the older team",
      );
      assert.equal(listed[firstIndex].monthlyBudgetInr, "5000.50");
      assert.equal(listed[secondIndex].monthlyBudgetInr, "1234.56");

      const row = await readTeamRow(first.id);
      assert.equal(row.monthly_budget_inr, "5000.50");
    });

    it("TM-01: createTeam rejects a duplicate name in the same org case-insensitively after trimming", async () => {
      const name = `test_s7_Dupe ${runId}`;
      await createTeam(orgA.orgId, orgA.userId, {
        name,
        monthlyBudgetInr: "5000.00",
      });
      const countBefore = await countTeamsForOrg(orgA.orgId);

      for (const duplicate of [
        name,
        `  ${name}  `,
        `  ${name.toUpperCase()}  `,
      ]) {
        await assert.rejects(
          () =>
            createTeam(orgA.orgId, orgA.userId, {
              name: duplicate,
              monthlyBudgetInr: "6000.00",
            }),
          (error) => {
            assert.ok(error instanceof DuplicateTeamNameError);
            assert.match(error.message, /already exists/);
            return true;
          },
        );
      }

      assert.equal(await countTeamsForOrg(orgA.orgId), countBefore);
    });

    it("TM-01: the same team name is allowed in another org and listTeams is org-scoped", async () => {
      const name = `test_s7_Shared ${runId}`;
      const teamA = await createTeam(orgA.orgId, orgA.userId, {
        name,
        monthlyBudgetInr: "5000.00",
      });
      const teamB = await createTeam(orgB.orgId, orgB.userId, {
        name,
        monthlyBudgetInr: "7500.25",
      });

      assert.notEqual(teamA.id, teamB.id);
      assert.equal(teamB.orgId, orgB.orgId);
      assert.equal(teamB.monthlyBudgetInr, "7500.25");

      const listA = await listTeams(orgA.orgId);
      const listB = await listTeams(orgB.orgId);
      assert.ok(listA.every((team) => team.orgId === orgA.orgId));
      assert.ok(listB.every((team) => team.orgId === orgB.orgId));
      assert.ok(listA.some((team) => team.id === teamA.id));
      assert.equal(listA.some((team) => team.id === teamB.id), false);
      assert.ok(listB.some((team) => team.id === teamB.id));
      assert.equal(listB.some((team) => team.id === teamA.id), false);
    });

    it("TM-01: signed-in GET /teams renders the page shell and empty state with no secrets", async () => {
      const result = await fetchTeamsPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("<h1"));
      assert.ok(result.html.includes("Teams"));
      assert.ok(result.html.includes("Create a team"));
      assert.ok(result.html.includes("Team name"));
      assert.ok(result.html.includes("Monthly budget"));
      assert.ok(result.html.includes("Team list"));
      assert.equal(
        result.html.includes("Teams are temporarily unavailable"),
        false,
      );
      assertNoSecrets(result.html);

      const count = await countTeamsForOrg(e2eOwner.orgId);
      if (count === 0) {
        assert.ok(result.html.includes("No teams yet"));
      }
    });

    it("TM-01: /teams lists the session org's teams with INR budget and hides other orgs' teams", async () => {
      const name = `test_s7_E2E ${runId}`;
      const hiddenName = `test_s7_Hidden ${runId}`;
      const visible = await createTeam(e2eOwner.orgId, e2eOwner.userId, {
        name,
        monthlyBudgetInr: "5000.00",
      });
      const hidden = await createTeam(orgA.orgId, orgA.userId, {
        name: hiddenName,
        monthlyBudgetInr: "9900.00",
      });

      const result = await fetchTeamsPage(server);

      assert.equal(result.status, 200);
      assertNoSecrets(result.html);
      assert.ok(result.html.includes(`data-team-id="${visible.id}"`));
      assert.ok(result.html.includes(name));
      assert.ok(result.html.includes("₹5,000.00"));
      assert.ok(result.html.includes("Name"));
      assert.ok(result.html.includes("Monthly budget"));
      assert.ok(result.html.includes("Created"));
      assert.equal(result.html.includes(hidden.id), false);
      assert.equal(result.html.includes(hiddenName), false);
      assert.equal(result.html.includes("₹9,900.00"), false);
      assert.equal(result.html.includes("No teams yet"), false);
    });

    it("TM-01: signed-out GET /teams redirects to /sign-in", async () => {
      const response = await fetch(`${server.baseUrl}/teams`, {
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
  },
);

describe(
  "teams page failure (bad database credentials)",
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

    it("TM-01: shows the generic error state, logs a safe reason and leaks no connection details", async () => {
      const result = await fetchTeamsPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("Teams are temporarily unavailable"));
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
      assert.equal(result.html.includes("wrong-"), false);

      const logs = server.getLogs();
      const markerLines = logs
        .split(/\r?\n/)
        .filter((line) => line.includes("[teams] failed to provision user"));
      assert.ok(
        markerLines.length > 0,
        "expected a provisioning failure log line",
      );

      const markerLine = markerLines[markerLines.length - 1];
      assert.match(
        markerLine,
        /\[teams\] failed to provision user \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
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
