import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROLES } from "../../src/lib/auth/roles.ts";
import { getClerkTestUser } from "../helpers/clerk-test-session.mjs";
import {
  assertNoSecrets,
  fetchLogsPage,
  projectRoot,
  realDatabaseUrl,
  runId,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const TEST_USER_PREFIX = "test_s6c_";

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

async function readUserRow(clerkUserId) {
  const rows = await sql.query(
    `select id, clerk_user_id, email, name
       from public.users
      where clerk_user_id = $1`,
    [clerkUserId],
  );

  return rows[0] ?? null;
}

async function readMembershipsForUser(clerkUserId) {
  return sql.query(
    `select m.id, m.org_id, m.user_id, m.role, m.created_by, m.updated_by,
            o.name as org_name, o.plan,
            o.created_by as org_created_by, o.updated_by as org_updated_by
       from public.memberships m
       join public.users u on u.id = m.user_id
       left join public.orgs o on o.id = m.org_id
      where u.clerk_user_id = $1
      order by m.id`,
    [clerkUserId],
  );
}

async function deleteE2eOrgAndMembership(clerkUserId) {
  const rows = await sql.query(
    `delete from public.memberships
      where user_id = (select id from public.users where clerk_user_id = $1)
     returning org_id`,
    [clerkUserId],
  );

  for (const row of rows) {
    if (row.org_id) {
      await sql.query("delete from public.orgs where id = $1", [row.org_id]);
    }
  }
}

async function cleanupTestUsers() {
  const users = await sql.query(
    "select id from public.users where clerk_user_id like $1",
    [`${TEST_USER_PREFIX}%`],
  );

  for (const user of users) {
    const memberships = await sql.query(
      "delete from public.memberships where user_id = $1 returning org_id",
      [user.id],
    );
    for (const membership of memberships) {
      if (membership.org_id) {
        await sql.query("delete from public.orgs where id = $1", [
          membership.org_id,
        ]);
      }
    }
  }

  await sql.query("delete from public.users where clerk_user_id like $1", [
    `${TEST_USER_PREFIX}%`,
  ]);
}

async function countOrgs() {
  const rows = await sql.query(
    "select count(*)::int as count from public.orgs",
  );
  return rows[0]?.count ?? 0;
}

async function countMemberships() {
  const rows = await sql.query(
    "select count(*)::int as count from public.memberships",
  );
  return rows[0]?.count ?? 0;
}

async function countOrphanOrgs() {
  const rows = await sql.query(
    `select count(*)::int as count
       from public.orgs o
      where not exists (
        select 1 from public.memberships m where m.org_id = o.id
      )`,
  );
  return rows[0]?.count ?? 0;
}

function expectedOrgName(userRow) {
  const firstName = userRow.name?.trim().split(/\s+/)[0];
  if (firstName) {
    return `${firstName}'s org`;
  }

  const localPart = userRow.email?.split("@")[0]?.trim();
  if (localPart) {
    return `${localPart}'s org`;
  }

  return "My org";
}

describe(
  "orgs and memberships catalog (read-only, DEV database)",
  { concurrency: false },
  () => {
    it("AU-01: public.orgs and public.memberships have the approved columns and nullability", async () => {
      const columns = await sql.query(
        `select table_name, column_name, data_type, is_nullable,
                column_default, is_identity, identity_generation
           from information_schema.columns
          where table_schema = 'public'
            and table_name in ('orgs', 'memberships')
          order by table_name, ordinal_position`,
      );

      assert.deepEqual(
        columns.map((column) => ({
          table: column.table_name,
          name: column.column_name,
          type: column.data_type,
          nullable: column.is_nullable,
          default: column.column_default,
          identity: column.is_identity,
          generation: column.identity_generation,
        })),
        [
          {
            table: "memberships",
            name: "id",
            type: "bigint",
            nullable: "NO",
            default: null,
            identity: "YES",
            generation: "ALWAYS",
          },
          {
            table: "memberships",
            name: "org_id",
            type: "uuid",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "user_id",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "role",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "created_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "created_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "updated_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "updated_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            identity: "NO",
            generation: null,
          },
          {
            table: "memberships",
            name: "team_id",
            type: "uuid",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "id",
            type: "uuid",
            nullable: "NO",
            default: "gen_random_uuid()",
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "name",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "plan",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "created_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "created_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "updated_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            table: "orgs",
            name: "updated_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            identity: "NO",
            generation: null,
          },
        ],
      );
    });

    it("AU-01: all seven orgs/memberships FKs exist with the approved delete rules", async () => {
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
            and t.relname in ('orgs', 'memberships')
          order by t.relname, c.conname`,
      );

      const expected = [
        [
          "memberships",
          "memberships_created_by_users_id_fk",
          "n",
          "FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
        [
          "memberships",
          "memberships_org_id_orgs_id_fk",
          "a",
          "FOREIGN KEY (org_id) REFERENCES orgs(id)",
        ],
        [
          "memberships",
          "memberships_team_id_teams_id_fk",
          "a",
          "FOREIGN KEY (team_id) REFERENCES teams(id)",
        ],
        [
          "memberships",
          "memberships_updated_by_users_id_fk",
          "n",
          "FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
        [
          "memberships",
          "memberships_user_id_users_id_fk",
          "a",
          "FOREIGN KEY (user_id) REFERENCES users(id)",
        ],
        [
          "orgs",
          "orgs_created_by_users_id_fk",
          "n",
          "FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL",
        ],
        [
          "orgs",
          "orgs_updated_by_users_id_fk",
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

    it("AU-01: memberships(org_id, user_id) has the approved unique constraint", async () => {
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
            and t.relname = 'memberships'
            and c.contype = 'u'`,
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].constraint_name, "memberships_org_id_user_id_unique");
      assert.equal(rows[0].constraint_type, "u");
      assert.equal(rows[0].constraint_definition, "UNIQUE (org_id, user_id)");
      const columns = Array.isArray(rows[0].columns)
        ? rows[0].columns
        : String(rows[0].columns).replace(/^\{|\}$/g, "").split(",");
      assert.deepEqual(columns, ["org_id", "user_id"]);
    });

    it("AU-01: memberships_one_owned_org_per_user is a partial unique index on owner", async () => {
      const rows = await sql.query(
        `select i.relname as index_name,
                ix.indisunique as is_unique,
                pg_get_indexdef(ix.indexrelid) as index_definition,
                pg_get_expr(ix.indpred, ix.indrelid) as predicate,
                (select array_agg(a.attname order by k.ord)
                   from unnest(ix.indkey) with ordinality as k(attnum, ord)
                   join pg_attribute a
                     on a.attrelid = ix.indrelid and a.attnum = k.attnum) as columns
           from pg_index ix
           join pg_class i on i.oid = ix.indexrelid
           join pg_class t on t.oid = ix.indrelid
           join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = 'public'
            and t.relname = 'memberships'
            and i.relname = 'memberships_one_owned_org_per_user'`,
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].is_unique, true);
      assert.equal(
        rows[0].index_definition,
        "CREATE UNIQUE INDEX memberships_one_owned_org_per_user ON public.memberships USING btree (user_id) WHERE (role = 'owner'::text)",
      );
      assert.equal(rows[0].predicate, "(role = 'owner'::text)");
      const columns = Array.isArray(rows[0].columns)
        ? rows[0].columns
        : String(rows[0].columns).replace(/^\{|\}$/g, "").split(",");
      assert.deepEqual(columns, ["user_id"]);
    });

    it("AU-01: 0005_orgs_memberships is recorded in Drizzle history", async () => {
      const rows = await sql.query(
        `select id, hash, created_at
           from drizzle.__drizzle_migrations
          where created_at = 1798044426877`,
      );

      assert.equal(rows.length, 1);
      const expectedHash = createHash("sha256")
        .update(readFileSync(path.join(projectRoot, "drizzle/0005_orgs_memberships.sql")))
        .digest("hex");
      assert.equal(rows[0].hash, expectedHash);
    });
  },
);

describe(
  "first-visit org provisioning (DEV database)",
  { concurrency: false },
  () => {
    let server;
    let e2eUser;

    before(async () => {
      e2eUser = await getClerkTestUser();
      server = await startNextServer();
    });

    after(async () => {
      await server?.stop();
      await cleanupTestUsers();
    });

    it("AU-01: an existing user row with no org gets one org and one owner membership on the next visit", async () => {
      assert.ok(e2eUser?.id, "expected the Clerk E2E test user id");

      let userRow = await readUserRow(e2eUser.id);
      if (!userRow) {
        const firstVisit = await fetchLogsPage(server);
        assert.equal(firstVisit.status, 200);
        userRow = await readUserRow(e2eUser.id);
      }
      assert.ok(userRow, "expected the E2E user's users row to exist");

      await deleteE2eOrgAndMembership(e2eUser.id);
      assert.equal((await readMembershipsForUser(e2eUser.id)).length, 0);

      const orgsBefore = await countOrgs();
      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);

      const memberships = await readMembershipsForUser(e2eUser.id);
      assert.equal(memberships.length, 1);
      assert.equal(memberships[0].role, ROLES.OWNER);
      assert.equal(String(memberships[0].user_id), String(userRow.id));
      assert.equal(String(memberships[0].created_by), String(userRow.id));
      assert.equal(String(memberships[0].updated_by), String(userRow.id));
      assert.equal(String(memberships[0].org_created_by), String(userRow.id));
      assert.equal(String(memberships[0].org_updated_by), String(userRow.id));
      assert.equal(memberships[0].plan, "free");
      assert.equal(memberships[0].org_name, expectedOrgName(userRow));
      assert.equal(await countOrgs(), orgsBefore + 1);
    });

    it("AU-01: five concurrent visits create exactly one org and one owner membership with no orphan org", async () => {
      await deleteE2eOrgAndMembership(e2eUser.id);
      assert.equal((await readMembershipsForUser(e2eUser.id)).length, 0);

      const orgsBefore = await countOrgs();
      const membershipsBefore = await countMemberships();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => fetchLogsPage(server)),
      );

      for (const result of results) {
        assert.equal(result.status, 200);
      }

      const memberships = await readMembershipsForUser(e2eUser.id);
      assert.equal(memberships.length, 1);
      assert.equal(memberships[0].role, ROLES.OWNER);
      assert.equal(await countOrgs(), orgsBefore + 1);
      assert.equal(await countMemberships(), membershipsBefore + 1);
      assert.equal(await countOrphanOrgs(), 0);
    });

    it("AU-01: a repeat visit returns the same org and creates no new rows", async () => {
      const membershipsBefore = await readMembershipsForUser(e2eUser.id);
      assert.equal(membershipsBefore.length, 1);
      assert.equal(await countOrphanOrgs(), 0);
      const orgsBefore = await countOrgs();
      const membershipsCountBefore = await countMemberships();

      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);

      const membershipsAfter = await readMembershipsForUser(e2eUser.id);
      assert.equal(membershipsAfter.length, 1);
      assert.equal(membershipsAfter[0].org_id, membershipsBefore[0].org_id);
      assert.equal(await countOrgs(), orgsBefore);
      assert.equal(await countMemberships(), membershipsCountBefore);
      assert.equal(await countOrphanOrgs(), 0);
    });

    it("AU-01: a second user gets a different owned org via the DB function", async () => {
      const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
      const { getOrCreateOwnedOrg } = await import("../../src/lib/db/orgs.ts");
      const clerkUserId = `${TEST_USER_PREFIX}${runId}`;

      const user = await getOrCreateUser(clerkUserId, async () => ({
        email: `${clerkUserId}@example.test`,
        name: "S6c Test User",
      }));
      assert.ok(user);

      const first = await getOrCreateOwnedOrg(user);
      const second = await getOrCreateOwnedOrg(user);
      assert.equal(first.orgId, second.orgId);
      assert.equal(first.role, ROLES.OWNER);
      assert.equal(second.role, ROLES.OWNER);

      const e2eMemberships = await readMembershipsForUser(e2eUser.id);
      assert.equal(e2eMemberships.length, 1);
      assert.notEqual(first.orgId, e2eMemberships[0].org_id);

      const memberships = await readMembershipsForUser(clerkUserId);
      assert.equal(memberships.length, 1);
      assert.equal(memberships[0].role, ROLES.OWNER);
      assert.equal(String(memberships[0].user_id), String(user.id));
      assert.equal(String(memberships[0].created_by), String(user.id));
      assert.equal(String(memberships[0].updated_by), String(user.id));
      assert.equal(String(memberships[0].org_created_by), String(user.id));
      assert.equal(String(memberships[0].org_updated_by), String(user.id));
      assert.equal(memberships[0].org_name, "S6c's org");
      assert.equal(memberships[0].plan, "free");
    });

    it("AU-01: inserting a second owner membership for the same user fails with the partial-unique violation", async () => {
      const userRow = await readUserRow(e2eUser.id);
      assert.ok(userRow);
      const orgsBefore = await countOrgs();
      const membershipsBefore = await countMemberships();

      await assert.rejects(
        async () => {
          await sql.query(
            `with new_org as (
               insert into public.orgs (name, plan)
               values ('duplicate owner org', 'free')
               returning id
             )
             insert into public.memberships (org_id, user_id, role)
             select new_org.id, $1, 'owner'
             from new_org`,
            [userRow.id],
          );
        },
        (error) => {
          const constraint = String(error?.constraint ?? "");
          const message = String(error?.message ?? "");
          return (
            error?.code === "23505" &&
            (constraint === "memberships_one_owned_org_per_user" ||
              message.includes("memberships_one_owned_org_per_user"))
          );
        },
      );

      assert.equal(await countOrgs(), orgsBefore);
      assert.equal(await countMemberships(), membershipsBefore);
      assert.equal(await countOrphanOrgs(), 0);
    });
  },
);

describe(
  "org provisioning failure (bad database credentials)",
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

    it("AU-01: shows the generic error state, logs a safe reason and leaks no connection details", async () => {
      const result = await fetchLogsPage(server);

      assert.equal(result.status, 200);
      assert.ok(
        result.html.includes("Request logs are temporarily unavailable"),
      );
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
      assert.equal(result.html.includes("wrong-"), false);

      const logs = server.getLogs();
      const markerLines = logs
        .split(/\r?\n/)
        .filter((line) => line.includes("[logs] failed to provision user"));
      assert.ok(
        markerLines.length > 0,
        "expected a provisioning failure log line",
      );

      const markerLine = markerLines[markerLines.length - 1];
      assert.match(
        markerLine,
        /\[logs\] failed to provision user \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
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
