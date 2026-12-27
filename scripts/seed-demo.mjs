/**
 * SD-01 demo seed for "Acme Corp (demo)".
 *
 * Run with: node --env-file=.env.local scripts/seed-demo.mjs
 *
 * Default mode is a read-only dry run. Writing and cleaning require
 * --yes-dev. The script refuses to run when NODE_ENV=production, and prints
 * only the target database hostname and database name (never credentials).
 *
 * The full API key is never printed or stored: keys are created through the
 * existing data layer (sha256 hash + prefix only) and the returned key value
 * is discarded immediately.
 */

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/nextjs/server");

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

// Resolve the project's `@/` alias and extensionless TS imports so the script
// can reuse the existing data-layer, role, key and cost modules directly.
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

const { parseUsdToInr } = await import("../src/lib/gateway/cost.ts");
const { describeDbError } = await import("../src/lib/db/errors.ts");
const { getOrCreateUser } = await import("../src/lib/db/users.ts");
const { createApiKey } = await import("../src/lib/db/api-keys.ts");
const { ROLES, requireValidRole } = await import("../src/lib/auth/roles.ts");
const {
  DEFAULT_DAYS,
  DEMO_ORG_NAME,
  DEMO_SEED,
  DEMO_USER_TAGS,
  FEATURE_TAG_PATTERN,
  REVOKED_KEY_NAME,
  TEAM_DEFINITIONS,
  generateDemoSeedTraffic,
} = await import("./lib/seed-demo-generator.mjs");

const INSERT_CHUNK_SIZE = 500;
const LOG_COLUMNS = [
  "org_id",
  "team_id",
  "key_id",
  "model",
  "provider",
  "prompt_tokens",
  "completion_tokens",
  "cost_inr",
  "latency_ms",
  "status",
  "user_tag",
  "feature_tag",
  "created_at",
];
const IST_OFFSET_MS = 330 * 60 * 1000;
const KEY_NAME_PREFIX = "seed: ";

class SeedError extends Error {
  constructor(message) {
    super(message);
    this.name = "SeedError";
  }
}

function fail(message) {
  throw new SeedError(message);
}

function parseCli(argv) {
  const options = {
    yesDev: false,
    clean: false,
    days: DEFAULT_DAYS,
    clerkUserId: null,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--yes-dev") {
      options.yesDev = true;
      continue;
    }

    if (arg === "--clean") {
      options.clean = true;
      continue;
    }

    if (arg === "--days") {
      const value = argv[index + 1];
      index += 1;
      if (!value || !/^\d+$/.test(value.trim())) {
        fail("--days requires a positive integer.");
      }
      const days = Number(value);
      if (!Number.isInteger(days) || days < 1) {
        fail("--days requires a positive integer.");
      }
      options.days = days;
      continue;
    }

    if (arg === "--clerk-user-id") {
      const value = argv[index + 1]?.trim();
      index += 1;
      if (!value) {
        fail("--clerk-user-id requires a non-empty value.");
      }
      options.clerkUserId = value;
      continue;
    }

    fail(`Unknown argument: ${arg}`);
  }

  return options;
}

function parseTargetDatabase() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    fail("DATABASE_URL is required.");
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    fail("DATABASE_URL is not a valid URL.");
  }

  const hostname = parsed.hostname;
  const database = decodeURIComponent(
    parsed.pathname.replace(/^\//, "") || "(default)",
  );
  if (!hostname) {
    fail("DATABASE_URL does not contain a hostname.");
  }

  return { databaseUrl, hostname, database };
}

function formatIst(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return "—";
  }

  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return `${shifted.toISOString().slice(0, 19).replace("T", " ")} IST`;
}

function isUniqueViolation(error) {
  let current = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return false;
    }

    if (current.code === "23505") {
      return true;
    }

    current = current.cause ?? current.sourceError;
  }

  return false;
}

async function resolveIdentity(options) {
  if (options.clerkUserId) {
    return {
      clerkUserId: options.clerkUserId,
      loadProfile: async () => ({
        email: `${options.clerkUserId}@example.test`,
        name: options.clerkUserId,
      }),
    };
  }

  const email = process.env.SEED_DEMO_EMAIL?.trim();
  if (!email) {
    fail(
      "SEED_DEMO_EMAIL is required unless --clerk-user-id is provided.",
    );
  }

  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey) {
    fail(
      "CLERK_SECRET_KEY is required to look up SEED_DEMO_EMAIL through Clerk.",
    );
  }

  let user;
  try {
    const client = createClerkClient({ secretKey });
    const result = await client.users.getUserList({
      emailAddress: [email],
      limit: 1,
    });
    user = result.data?.[0];
  } catch {
    fail(
      "Unable to look up SEED_DEMO_EMAIL through Clerk (check CLERK_SECRET_KEY and connectivity).",
    );
  }

  if (!user) {
    fail("No Clerk user matches SEED_DEMO_EMAIL.");
  }

  const primaryEmail =
    user.emailAddresses?.find(
      (address) => address.id === user.primaryEmailAddressId,
    )?.emailAddress ??
    user.emailAddresses?.[0]?.emailAddress ??
    email;
  const name =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.username ||
    null;

  return {
    clerkUserId: user.id,
    loadProfile: async () => ({ email: primaryEmail, name }),
  };
}

async function findUserByClerkId(sql, clerkUserId) {
  const rows = await sql.query(
    `select id::text as id, email, name
       from public.users
      where clerk_user_id = $1
      limit 1`,
    [clerkUserId],
  );

  if (!rows[0]) {
    return null;
  }

  return {
    id: Number(rows[0].id),
    email: rows[0].email,
    name: rows[0].name,
  };
}

async function selectOwnedOrg(sql, userId) {
  const ownerRole = requireValidRole(ROLES.OWNER);
  const rows = await sql.query(
    `select o.id, o.name
       from public.memberships m
       join public.orgs o on o.id = m.org_id
      where m.user_id = $1 and lower(trim(m.role)) = $2
      order by m.id
      limit 1`,
    [userId, ownerRole],
  );

  return rows[0] ?? null;
}

function assertNoConflictingOwnedOrg(owned) {
  if (owned && owned.name !== DEMO_ORG_NAME) {
    fail(
      `Refusing to seed: this user already owns the org "${owned.name}", not "${DEMO_ORG_NAME}". Nothing was changed.`,
    );
  }
}

async function loadModels(sql) {
  const rows = await sql.query(
    `select provider, model_name,
            input_usd_per_m::text as input_usd_per_m,
            output_usd_per_m::text as output_usd_per_m
       from public.models
      where provider is not null and model_name is not null`,
  );

  return rows.map((row) => ({
    provider: row.provider,
    modelName: row.model_name,
    inputUsdPerM: row.input_usd_per_m,
    outputUsdPerM: row.output_usd_per_m,
  }));
}

async function cleanupDemoOrg(sql, orgId) {
  const logs = await sql.query(
    `delete from public.request_logs
      where org_id = $1 and feature_tag like $2
      returning id`,
    [orgId, FEATURE_TAG_PATTERN],
  );
  const keys = await sql.query(
    "delete from public.api_keys where org_id = $1 returning id",
    [orgId],
  );
  const memberships = await sql.query(
    "delete from public.memberships where org_id = $1 returning id",
    [orgId],
  );
  const teams = await sql.query(
    "delete from public.teams where org_id = $1 returning id",
    [orgId],
  );
  const orgs = await sql.query(
    "delete from public.orgs where id = $1 returning id",
    [orgId],
  );

  return {
    requestLogs: logs.length,
    apiKeys: keys.length,
    memberships: memberships.length,
    teams: teams.length,
    orgs: orgs.length,
  };
}

async function createDemoOrg(sql, userId) {
  const ownerRole = requireValidRole(ROLES.OWNER);

  try {
    const rows = await sql.query(
      `with new_org as (
         insert into public.orgs (name, plan, created_by, updated_by)
         values ($1, 'free', $2, $2)
         returning id
       )
       insert into public.memberships
         (org_id, user_id, role, created_by, updated_by)
       select new_org.id, $2, $3, $2, $2
       from new_org
       returning org_id, role`,
      [DEMO_ORG_NAME, userId, ownerRole],
    );

    if (!rows[0]?.org_id) {
      throw new Error("Org provisioning failed.");
    }

    return rows[0].org_id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await selectOwnedOrg(sql, userId);
      assertNoConflictingOwnedOrg(winner);
      if (winner) {
        return winner.id;
      }
    }

    throw error;
  }
}

async function createTeams(sql, orgId, userId) {
  const teams = [];

  for (const definition of TEAM_DEFINITIONS) {
    const rows = await sql.query(
      `insert into public.teams
         (org_id, name, monthly_budget_inr, created_by, updated_by)
       values ($1, $2, '1.00', $3, $3)
       returning id`,
      [orgId, definition.name, userId],
    );
    teams.push({ name: definition.name, id: rows[0].id });
  }

  return teams;
}

async function createTeamKeys(orgId, userId, teams) {
  const ownership = [];

  for (const team of teams) {
    const { apiKey } = await createApiKey(orgId, userId, {
      teamId: team.id,
      name: `${KEY_NAME_PREFIX}${team.name}`,
    });
    ownership.push({ name: team.name, id: team.id, keyId: apiKey.id });
  }

  return ownership;
}

async function createRevokedCiKey(orgId, userId, platformTeamId) {
  const { apiKey } = await createApiKey(orgId, userId, {
    teamId: platformTeamId,
    name: REVOKED_KEY_NAME,
  });

  // The full key returned once by createApiKey is discarded here and never
  // printed, stored or returned.
  return {
    name: REVOKED_KEY_NAME,
    teamName: "Platform",
    keyId: apiKey.id,
  };
}

async function revokeKeyAt(sql, orgId, userId, keyId, revokedAt) {
  await sql.query(
    `update public.api_keys
        set revoked_at = $2::timestamptz,
            updated_by = $3,
            updated_at = now()
      where id = $1 and org_id = $4`,
    [keyId, revokedAt.toISOString(), userId, orgId],
  );
}

async function insertRequestLogs(sql, rows) {
  for (let start = 0; start < rows.length; start += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(start, start + INSERT_CHUNK_SIZE);
    const params = [];
    const valueTuples = [];

    for (const row of chunk) {
      const offset = params.length;
      params.push(
        row.orgId,
        row.teamId,
        row.keyId,
        row.model,
        row.provider,
        row.promptTokens,
        row.completionTokens,
        row.costInr,
        row.latencyMs,
        row.status,
        row.userTag,
        row.featureTag,
        row.createdAt.toISOString(),
      );
      const placeholders = LOG_COLUMNS.map((_, columnIndex) => {
        const placeholder = `$${offset + columnIndex + 1}`;
        return columnIndex === LOG_COLUMNS.length - 1
          ? `${placeholder}::timestamptz`
          : placeholder;
      });
      valueTuples.push(`(${placeholders.join(", ")})`);
    }

    await sql.query(
      `insert into public.request_logs (${LOG_COLUMNS.join(", ")})
       values ${valueTuples.join(", ")}`,
      params,
    );
  }
}

function countBy(rows, getKey) {
  const counts = new Map();
  for (const row of rows) {
    const key = getKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function printReport(result, { mode, hostname, database, includeSamples }) {
  const byTeam = countBy(result.rows, (row) => row.teamName);
  const byFeature = countBy(result.rows, (row) => row.featureTag);
  const byModel = countBy(result.rows, (row) => row.model);
  const byStatus = countBy(result.rows, (row) => row.status);

  console.log(`Target DB: host=${hostname} database=${database}`);
  console.log(
    mode === "dry-run"
      ? "Mode: dry run (no writes; pass --yes-dev to write)"
      : "Mode: write (--yes-dev)",
  );
  console.log(`Seed: ${result.seed}, days: ${result.days}`);
  console.log(`Rows: ${result.rowCount}`);
  console.log(
    `Date range (IST): ${formatIst(result.dateRange.start)} -> ${formatIst(result.dateRange.end)}`,
  );
  console.log(`Demo user tags: ${DEMO_USER_TAGS.length} (${DEMO_USER_TAGS[0]} style)`);

  console.log("Rows by team:");
  for (const definition of TEAM_DEFINITIONS) {
    console.log(`  ${definition.name}: ${byTeam.get(definition.name) ?? 0}`);
  }

  console.log("Rows by feature:");
  for (const [feature, count] of [...byFeature.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    console.log(`  ${feature}: ${count}`);
  }

  console.log("Rows by model:");
  for (const [model, count] of [...byModel.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    console.log(`  ${model}: ${count}`);
  }

  console.log("Rows by status:");
  for (const [status, count] of [...byStatus.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    console.log(`  ${status}: ${count}`);
  }

  console.log(
    `Total spend this month (IST): INR ${result.totalSpendMonthInr}`,
  );
  console.log(
    `Revoked key: ${result.revokedKey.name} (team=${result.revokedKey.teamName}, revoked_at=${formatIst(result.revokedKey.revokedAt)}, 401 rows=${byStatus.get(401) ?? 0})`,
  );
  console.log("Team spend this month and calibrated budgets:");
  for (const team of result.teams) {
    console.log(
      `  ${team.name}: spend INR ${team.spendMonthInr}, budget INR ${team.monthlyBudgetInr}, ratio ${team.budgetRatioPercent}% (target ~${team.targetRatioPercent}%)`,
    );
  }

  if (includeSamples) {
    const indices = [];
    for (let index = 0; index < 5 && result.rows.length > 0; index += 1) {
      const rowIndex = Math.round(
        ((result.rows.length - 1) * index) / 4,
      );
      if (!indices.includes(rowIndex)) {
        indices.push(rowIndex);
      }
    }

    console.log("Sample rows (no keys):");
    for (const rowIndex of indices) {
      const row = result.rows[rowIndex];
      console.log(
        `  ${formatIst(row.createdAt)} | team=${row.teamName} | feature=${row.featureTag} | user=${row.userTag} | model=${row.provider}/${row.model} | status=${row.status} | prompt=${row.promptTokens} | completion=${row.completionTokens} | cost=INR ${row.costInr} | latency=${row.latencyMs}ms`,
      );
    }
  }
}

async function runDryRun(sql, options, identity, target) {
  const existingUser = await findUserByClerkId(sql, identity.clerkUserId);
  if (existingUser) {
    assertNoConflictingOwnedOrg(
      await selectOwnedOrg(sql, existingUser.id),
    );
  }

  const models = await loadModels(sql);
  const placeholder = (suffix) =>
    `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
  const teams = TEAM_DEFINITIONS.map((definition, index) => ({
    name: definition.name,
    id: placeholder(100 + index),
    keyId: placeholder(200 + index),
  }));
  const revokedKey = {
    name: REVOKED_KEY_NAME,
    teamName: "Platform",
    keyId: placeholder(250),
  };

  let result;
  try {
    result = generateDemoSeedTraffic({
      days: options.days,
      now: new Date(),
      seed: DEMO_SEED,
      models,
      usdToInr: options.usdToInr,
      orgId: placeholder(1),
      teams,
      revokedKey,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  printReport(result, {
    mode: "dry-run",
    hostname: target.hostname,
    database: target.database,
    includeSamples: true,
  });
}

async function runWrite(sql, options, identity, target) {
  const user = await getOrCreateUser(
    identity.clerkUserId,
    identity.loadProfile,
  );
  const owned = await selectOwnedOrg(sql, user.id);
  assertNoConflictingOwnedOrg(owned);

  if (owned) {
    // Re-run: remove this demo org's previous seed data before re-seeding.
    await cleanupDemoOrg(sql, owned.id);
  }

  const orgId = await createDemoOrg(sql, user.id);
  const now = new Date();

  try {
    const models = await loadModels(sql);
    const teams = await createTeams(sql, orgId, user.id);
    const ownership = await createTeamKeys(orgId, user.id, teams);
    const platformTeam = ownership.find((team) => team.name === "Platform");
    if (!platformTeam) {
      throw new Error("Platform team was not created.");
    }
    const revokedKey = await createRevokedCiKey(
      orgId,
      user.id,
      platformTeam.id,
    );

    let result;
    try {
      result = generateDemoSeedTraffic({
        days: options.days,
        now,
        seed: DEMO_SEED,
        models,
        usdToInr: options.usdToInr,
        orgId,
        teams: ownership,
        revokedKey,
      });
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }

    await revokeKeyAt(
      sql,
      orgId,
      user.id,
      revokedKey.keyId,
      result.revokedKey.revokedAt,
    );
    await insertRequestLogs(sql, result.rows);

    for (const team of result.teams) {
      await sql.query(
        `update public.teams
            set monthly_budget_inr = $2,
                updated_by = $3,
                updated_at = now()
          where id = $1 and org_id = $4`,
        [team.id, team.monthlyBudgetInr, user.id, orgId],
      );
    }

    printReport(result, {
      mode: "write",
      hostname: target.hostname,
      database: target.database,
      includeSamples: false,
    });
  } catch (error) {
    await cleanupDemoOrg(sql, orgId).catch(() => {});
    throw error;
  }
}

async function runClean(sql, identity, target) {
  const user = await findUserByClerkId(sql, identity.clerkUserId);
  console.log(`Target DB: host=${target.hostname} database=${target.database}`);
  console.log("Mode: clean (--clean --yes-dev)");

  if (!user) {
    console.log("No user row found; nothing to clean.");
    return;
  }

  const owned = await selectOwnedOrg(sql, user.id);
  assertNoConflictingOwnedOrg(owned);
  if (!owned) {
    console.log("No demo org found for this user; nothing to clean.");
    return;
  }

  const deleted = await cleanupDemoOrg(sql, owned.id);
  console.log(
    `Cleaned "${DEMO_ORG_NAME}": request_logs=${deleted.requestLogs}, api_keys=${deleted.apiKeys}, memberships=${deleted.memberships}, teams=${deleted.teams}, orgs=${deleted.orgs}.`,
  );
}

async function main() {
  const options = parseCli(process.argv.slice(2));

  if (
    (process.env.NODE_ENV ?? "").trim().toLowerCase() === "production"
  ) {
    fail("Refusing to run seed-demo with NODE_ENV=production.");
  }

  if (options.clean && !options.yesDev) {
    fail("Refusing to clean without --yes-dev.");
  }

  if (!options.clerkUserId && !process.env.SEED_DEMO_EMAIL?.trim()) {
    fail(
      "SEED_DEMO_EMAIL is required unless --clerk-user-id is provided.",
    );
  }

  const target = parseTargetDatabase();

  let usdToInr = null;
  if (!options.clean) {
    usdToInr = parseUsdToInr(process.env.USD_TO_INR);
    if (usdToInr === null) {
      fail(
        "USD_TO_INR is missing or invalid; aborting so demo costs are not seeded as zero.",
      );
    }
  }

  const identity = await resolveIdentity(options);
  const sql = neon(target.databaseUrl);

  if (options.clean) {
    await runClean(sql, identity, target);
    return;
  }

  options.usdToInr = usdToInr;
  if (options.yesDev) {
    await runWrite(sql, options, identity, target);
  } else {
    await runDryRun(sql, options, identity, target);
  }
}

main().catch((error) => {
  if (error instanceof SeedError) {
    console.error(error.message);
  } else {
    console.error(`Seed demo failed: ${describeDbError(error)}`);
  }
  process.exitCode = 1;
});
