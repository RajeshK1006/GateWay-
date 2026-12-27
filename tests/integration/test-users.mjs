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
  fetchLogsPage,
  projectRoot,
  realDatabaseUrl,
  runId,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

const TEST_USER_PREFIX = "test_s6b_";

// Allow Node to import the TypeScript DB function directly, resolving the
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
      const options = [candidate, `${candidate}.ts`, path.join(candidate, "index.ts")];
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

async function deleteE2eUserRow(clerkUserId) {
  const memberships = await sql.query(
    `delete from public.memberships
      where user_id = (select id from public.users where clerk_user_id = $1)
     returning org_id`,
    [clerkUserId],
  );
  for (const membership of memberships) {
    if (membership.org_id) {
      await sql.query("delete from public.orgs where id = $1", [
        membership.org_id,
      ]);
    }
  }
  await sql.query("delete from public.users where clerk_user_id = $1", [
    clerkUserId,
  ]);
}

async function readUserRows(clerkUserId) {
  return sql.query(
    `select id, clerk_user_id, email, name, created_by, updated_by
       from public.users
      where clerk_user_id = $1
      order by id`,
    [clerkUserId],
  );
}

describe(
  "users catalog (read-only, DEV database)",
  { concurrency: false },
  () => {
    it("AU-01: public.users has the approved columns and nullability", async () => {
      const columns = await sql.query(
        `select column_name, data_type, is_nullable, column_default,
                is_identity, identity_generation
           from information_schema.columns
          where table_schema = 'public' and table_name = 'users'
          order by ordinal_position`,
      );

      assert.deepEqual(
        columns.map((column) => ({
          name: column.column_name,
          type: column.data_type,
          nullable: column.is_nullable,
          default: column.column_default,
          identity: column.is_identity,
          generation: column.identity_generation,
        })),
        [
          {
            name: "id",
            type: "bigint",
            nullable: "NO",
            default: null,
            identity: "YES",
            generation: "ALWAYS",
          },
          {
            name: "clerk_user_id",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            name: "email",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            name: "name",
            type: "text",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            name: "created_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
            name: "created_at",
            type: "timestamp with time zone",
            nullable: "YES",
            default: "now()",
            identity: "NO",
            generation: null,
          },
          {
            name: "updated_by",
            type: "bigint",
            nullable: "YES",
            default: null,
            identity: "NO",
            generation: null,
          },
          {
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

    it("AU-01: users.clerk_user_id has the approved unique constraint", async () => {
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
            and t.relname = 'users'
            and c.contype = 'u'`,
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].constraint_name, "users_clerk_user_id_unique");
      assert.equal(rows[0].constraint_type, "u");
      assert.equal(rows[0].constraint_definition, "UNIQUE (clerk_user_id)");
      const columns = Array.isArray(rows[0].columns)
        ? rows[0].columns
        : String(rows[0].columns).replace(/^\{|\}$/g, "").split(",");
      assert.deepEqual(columns, ["clerk_user_id"]);
    });

    it("AU-01: all six audit user FKs exist with ON DELETE SET NULL", async () => {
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
            and t.relname in ('users', 'models', 'request_logs')
          order by t.relname, c.conname`,
      );

      const expected = [
        ["models", "models_created_by_users_id_fk", "created_by"],
        ["models", "models_updated_by_users_id_fk", "updated_by"],
        [
          "request_logs",
          "request_logs_created_by_users_id_fk",
          "created_by",
        ],
        [
          "request_logs",
          "request_logs_updated_by_users_id_fk",
          "updated_by",
        ],
        ["users", "users_created_by_users_id_fk", "created_by"],
        ["users", "users_updated_by_users_id_fk", "updated_by"],
      ];

      assert.equal(rows.length, expected.length);
      expected.forEach(([table, name, column], index) => {
        const row = rows[index];
        assert.equal(row.table_name, table);
        assert.equal(row.constraint_name, name);
        assert.equal(row.constraint_type, "f");
        assert.equal(row.delete_action, "n");
        assert.equal(row.update_action, "a");
        assert.equal(
          row.constraint_definition,
          `FOREIGN KEY (${column}) REFERENCES users(id) ON DELETE SET NULL`,
        );
      });
    });

    it("AU-01: both S6b migrations are recorded in Drizzle history", async () => {
      const rows = await sql.query(
        `select id, hash, created_at
           from drizzle.__drizzle_migrations
          where created_at in (1797962461941, 1797962476984)
          order by created_at`,
      );

      assert.equal(rows.length, 2);
      const expectedFiles = [
        ["drizzle/0003_users.sql", 1797962461941],
        ["drizzle/0004_audit_user_fks.sql", 1797962476984],
      ];
      expectedFiles.forEach(([file, createdAt], index) => {
        const expectedHash = createHash("sha256")
          .update(readFileSync(path.join(projectRoot, file)))
          .digest("hex");
        assert.equal(String(rows[index].created_at), String(createdAt));
        assert.equal(rows[index].hash, expectedHash);
      });
    });
  },
);

describe(
  "first-visit user provisioning (DEV database)",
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
      await sql.query("delete from public.users where clerk_user_id like $1", [
        `${TEST_USER_PREFIX}%`,
      ]);
    });

    it("AU-01: first signed-in visit creates exactly one users row with Clerk's email", async () => {
      assert.ok(e2eUser?.id, "expected the Clerk E2E test user id");
      assert.ok(e2eUser.email, "expected the Clerk E2E test user email");

      await deleteE2eUserRow(e2eUser.id);
      const before = await readUserRows(e2eUser.id);
      assert.equal(before.length, 0);

      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);

      const rows = await readUserRows(e2eUser.id);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].clerk_user_id, e2eUser.id);
      assert.equal(rows[0].email, e2eUser.email);
      assert.equal(rows[0].created_by, null);
      assert.equal(rows[0].updated_by, null);
    });

    it("AU-01: five concurrent first visits still create exactly one row and all return 200", async () => {
      await deleteE2eUserRow(e2eUser.id);
      const before = await readUserRows(e2eUser.id);
      assert.equal(before.length, 0);

      const results = await Promise.all(
        Array.from({ length: 5 }, () => fetchLogsPage(server)),
      );

      for (const result of results) {
        assert.equal(result.status, 200);
      }

      const rows = await readUserRows(e2eUser.id);
      assert.equal(rows.length, 1);
    });

    it("AU-01: a repeat visit creates no new row and keeps the same id", async () => {
      const before = await readUserRows(e2eUser.id);
      assert.equal(before.length, 1);

      const result = await fetchLogsPage(server);
      assert.equal(result.status, 200);

      const afterRows = await readUserRows(e2eUser.id);
      assert.equal(afterRows.length, 1);
      assert.equal(afterRows[0].id, before[0].id);
    });

    it("AU-01: the DB function's conflict path returns one row for a test clerk id", async () => {
      const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
      const clerkUserId = `${TEST_USER_PREFIX}${runId}`;

      const first = await getOrCreateUser(clerkUserId, async () => ({
        email: `${clerkUserId}@example.test`,
        name: "S6b Test User",
      }));
      const second = await getOrCreateUser(clerkUserId, async () => ({
        email: `${clerkUserId}+changed@example.test`,
        name: "Changed Name",
      }));

      assert.equal(first.id, second.id);
      const rows = await readUserRows(clerkUserId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].email, `${clerkUserId}@example.test`);
      assert.equal(rows[0].name, "S6b Test User");
    });

    it("AU-01: does not call the profile loader when the users row already exists", async () => {
      const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
      const clerkUserId = `${TEST_USER_PREFIX}${runId}-lazy`;
      let loaderCalls = 0;

      const created = await getOrCreateUser(clerkUserId, async () => {
        loaderCalls += 1;
        return {
          email: `${clerkUserId}@example.test`,
          name: "Lazy Loader",
        };
      });
      assert.equal(loaderCalls, 1);

      const existing = await getOrCreateUser(clerkUserId, async () => {
        loaderCalls += 1;
        throw new Error("profile loader must not run for existing rows");
      });

      assert.equal(loaderCalls, 1);
      assert.equal(existing.id, created.id);
      assert.equal(existing.email, `${clerkUserId}@example.test`);
      assert.equal(existing.name, "Lazy Loader");
    });
  },
);

describe(
  "user provisioning failure (bad database credentials)",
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
