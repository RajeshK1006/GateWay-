/**
 * SD-01 demo seed for four demo customer organizations:
 * Acme Corp (demo), Nimbus Health (demo), Kirana Retail (demo), Orbit Fintech (demo).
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
  CATALOGUE_MODELS,
  DEFAULT_DAYS,
  DEMO_ORGS,
  FEATURE_TAG_PATTERN,
  REVOKED_KEY_NAME,
  generateDemoSeedTraffic,
  microsToDecimal6,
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
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROVIDER_ENV_KEYS = {
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
};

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
    clerkUserIds: null,
  };
  const clerkUserIds = [];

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
      clerkUserIds.push(value);
      continue;
    }

    if (arg === "--clerk-user-ids") {
      const value = argv[index + 1]?.trim();
      index += 1;
      if (!value) {
        fail("--clerk-user-ids requires 4 comma-separated values.");
      }
      for (const id of value.split(",")) {
        const trimmed = id.trim();
        if (!trimmed) {
          fail("--clerk-user-ids requires 4 comma-separated values.");
        }
        clerkUserIds.push(trimmed);
      }
      continue;
    }

    fail(`Unknown argument: ${arg}`);
  }

  if (clerkUserIds.length > 0) {
    if (clerkUserIds.length !== DEMO_ORGS.length) {
      fail(
        `--clerk-user-id/--clerk-user-ids requires exactly ${DEMO_ORGS.length} Clerk user ids (one per demo org).`,
      );
    }
    options.clerkUserIds = clerkUserIds;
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

function resolveDemoOwnerEmails() {
  const raw = process.env.SEED_DEMO_EMAILS;
  if (raw === undefined || raw.trim() === "") {
    fail(
      `SEED_DEMO_EMAILS is required with exactly ${DEMO_ORGS.length} comma-separated emails (${DEMO_ORGS.map((org) => org.name).join(", ")}).`,
    );
  }

  const emails = raw.split(",").map((email) => email.trim());
  if (emails.length !== DEMO_ORGS.length) {
    fail(
      `SEED_DEMO_EMAILS must contain exactly ${DEMO_ORGS.length} comma-separated emails; found ${emails.length}.`,
    );
  }

  // SEED_DEMO_EMAIL stays supported as a fallback for Acme (first entry) only.
  if (!emails[0]) {
    const fallback = process.env.SEED_DEMO_EMAIL?.trim();
    if (fallback) {
      emails[0] = fallback;
    }
  }

  if (emails.some((email) => !EMAIL_PATTERN.test(email))) {
    fail(
      `SEED_DEMO_EMAILS must contain exactly ${DEMO_ORGS.length} valid email addresses.`,
    );
  }

  return emails;
}

async function resolveIdentities(options) {
  if (options.clerkUserIds) {
    return DEMO_ORGS.map((org, index) => {
      const clerkUserId = options.clerkUserIds[index];
      return {
        orgName: org.name,
        email: `${clerkUserId}@example.test`,
        clerkUserId,
        loadProfile: async () => ({
          email: `${clerkUserId}@example.test`,
          name: clerkUserId,
        }),
      };
    });
  }

  const emails = resolveDemoOwnerEmails();
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey) {
    fail(
      "CLERK_SECRET_KEY is required to look up SEED_DEMO_EMAILS through Clerk.",
    );
  }

  let client;
  try {
    client = createClerkClient({ secretKey });
  } catch {
    fail(
      "Unable to create Clerk client for SEED_DEMO_EMAILS lookup (check CLERK_SECRET_KEY).",
    );
  }

  const identities = [];
  for (let index = 0; index < emails.length; index += 1) {
    const email = emails[index];
    let user;
    try {
      const result = await client.users.getUserList({
        emailAddress: [email],
        limit: 1,
      });
      user = result.data?.[0];
    } catch {
      fail(
        `Unable to look up "${email}" through Clerk (check CLERK_SECRET_KEY and connectivity).`,
      );
    }

    if (!user) {
      fail(`No Clerk user matches "${email}".`);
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

    identities.push({
      orgName: DEMO_ORGS[index].name,
      email: primaryEmail,
      clerkUserId: user.id,
      loadProfile: async () => ({ email: primaryEmail, name }),
    });
  }

  return identities;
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

async function selectOwnedOrgs(sql, userId) {
  const ownerRole = requireValidRole(ROLES.OWNER);
  return sql.query(
    `select o.id, o.name
       from public.memberships m
       join public.orgs o on o.id = m.org_id
      where m.user_id = $1 and lower(trim(m.role)) = $2
      order by m.id`,
    [userId, ownerRole],
  );
}

function assertNoConflictingOwnedOrg(ownedOrgs, expectedName) {
  const conflicting = ownedOrgs.find((org) => org.name !== expectedName);
  if (conflicting) {
    fail(
      `Refusing to seed: this owner already owns the org "${conflicting.name}", not "${expectedName}". Nothing was changed.`,
    );
  }

  return ownedOrgs.find((org) => org.name === expectedName) ?? null;
}

function getConfiguredProviders() {
  const configured = new Set();
  for (const [provider, envName] of Object.entries(PROVIDER_ENV_KEYS)) {
    if (process.env[envName]?.trim()) {
      configured.add(provider);
    }
  }
  return configured;
}

function assertRequiredProvidersConfigured(configuredProviders) {
  const missing = [];
  for (const model of CATALOGUE_MODELS) {
    if (!configuredProviders.has(model.provider)) {
      const envName = PROVIDER_ENV_KEYS[model.provider];
      const marker = `${model.provider} (missing ${envName})`;
      if (!missing.includes(marker)) {
        missing.push(marker);
      }
    }
  }

  if (missing.length > 0) {
    fail(
      `Required demo-seed providers are not configured locally: ${missing.join(", ")}.`,
    );
  }
}

async function loadModels(sql, configuredProviders) {
  const rows = await sql.query(
    `select provider, model_name,
            input_usd_per_m::text as input_usd_per_m,
            output_usd_per_m::text as output_usd_per_m
       from public.models
      where provider is not null and model_name is not null`,
  );

  return rows
    .filter((row) => configuredProviders.has(row.provider))
    .map((row) => ({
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

async function createDemoOrg(sql, userId, orgName) {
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
      [orgName, userId, ownerRole],
    );

    if (!rows[0]?.org_id) {
      throw new Error("Org provisioning failed.");
    }

    return rows[0].org_id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = assertNoConflictingOwnedOrg(
        await selectOwnedOrgs(sql, userId),
        orgName,
      );
      if (winner) {
        return winner.id;
      }
    }

    throw error;
  }
}

async function createTeams(sql, orgId, userId, teamDefinitions) {
  const teams = [];

  for (const definition of teamDefinitions) {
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

async function createRevokedCiKey(orgId, userId, teamId, teamName) {
  const { apiKey } = await createApiKey(orgId, userId, {
    teamId,
    name: REVOKED_KEY_NAME,
  });

  // The full key returned once by createApiKey is discarded here and never
  // printed, stored or returned.
  return {
    name: REVOKED_KEY_NAME,
    teamName,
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

function sortedEntries(map) {
  return [...map.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

function placeholderId(orgIndex, slot) {
  const suffix = (orgIndex + 1) * 1000 + slot;
  return `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
}

function buildPlaceholderMapping(org, orgIndex) {
  const orgId = placeholderId(orgIndex, 1);
  const teams = org.teams.map((definition, teamIndex) => ({
    name: definition.name,
    id: placeholderId(orgIndex, 100 + teamIndex),
    keyId: placeholderId(orgIndex, 200 + teamIndex),
  }));
  const revokedKey = {
    teamName: org.revokedKeyTeam,
    keyId: placeholderId(orgIndex, 250),
  };
  return { orgId, teams, revokedKey };
}

function generateOrgResult({ org, options, models, now, mapping }) {
  try {
    return generateDemoSeedTraffic({
      org,
      days: options.days,
      now,
      models,
      usdToInr: options.usdToInr,
      orgId: mapping.orgId,
      teams: mapping.teams,
      revokedKey: mapping.revokedKey,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

function costToMicros(costInr) {
  const [wholePart, fractionPart = ""] = String(costInr).split(".");
  const fraction = (fractionPart + "000000").slice(0, 6);
  return BigInt(wholePart) * 1_000_000n + BigInt(fraction);
}

function printOrgReport(
  result,
  { ownerEmail, hostname, database, includeSamples, index, total, mode },
) {
  const byTeam = countBy(result.rows, (row) => row.teamName);
  const byProvider = countBy(result.rows, (row) => row.provider);
  const byModel = countBy(
    result.rows,
    (row) => `${row.provider}/${row.model}`,
  );
  const byStatus = countBy(result.rows, (row) => row.status);

  console.log("");
  console.log(
    `=== Org ${index + 1}/${total}: ${result.orgName} (owner=${ownerEmail}) ===`,
  );
  console.log(`Target DB: host=${hostname} database=${database}`);
  if (index === 0) {
    console.log(
      mode === "dry-run"
        ? "Mode: dry run (no writes; pass --yes-dev to write)"
        : "Mode: write (--yes-dev)",
    );
  }
  console.log(`Rows: ${result.rowCount}`);
  console.log(
    `Date range (IST): ${formatIst(result.dateRange.start)} -> ${formatIst(result.dateRange.end)}`,
  );
  console.log(
    `User tags: ${result.userTags.length} (@${result.userDomain})`,
  );

  console.log("Rows by team:");
  for (const team of result.teams) {
    console.log(`  ${team.name}: ${byTeam.get(team.name) ?? 0}`);
  }

  console.log("Rows by provider:");
  for (const [provider, count] of sortedEntries(byProvider)) {
    console.log(`  ${provider}: ${count}`);
  }

  console.log("Rows by model:");
  for (const [modelKey, count] of sortedEntries(byModel)) {
    console.log(`  ${modelKey}: ${count}`);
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
    `Revoked key: ${result.revokedKey.name} (team=${result.revokedKey.teamName}, revoked_at=${formatIst(result.revokedKey.revokedAt)}, 401 rows=${result.revokedKey.row401Count})`,
  );
  console.log("Team spend this month and calibrated budgets:");
  for (const team of result.teams) {
    console.log(
      `  ${team.name}: spend INR ${team.spendMonthInr}, budget INR ${team.monthlyBudgetInr}, ratio ${team.budgetRatioPercent}% (target ~${team.targetRatioPercent}%)`,
    );
  }

  if (includeSamples && result.rows.length > 0) {
    const indices = [];
    const candidates = [
      0,
      Math.floor((result.rows.length - 1) / 2),
      result.rows.length - 1,
    ];
    for (const rowIndex of candidates) {
      if (!indices.includes(rowIndex)) {
        indices.push(rowIndex);
      }
    }

    console.log("Sample rows (no keys):");
    for (const rowIndex of indices) {
      const row = result.rows[rowIndex];
      console.log(
        `  ${formatIst(row.createdAt)} | team=${row.teamName} | feature=${row.featureTag} | user=${row.userTag} | provider=${row.provider} | model=${row.model} | status=${row.status} | prompt=${row.promptTokens} | completion=${row.completionTokens} | cost=INR ${row.costInr} | latency=${row.latencyMs}ms`,
      );
    }
  }
}

function printGrandTotals(results) {
  let totalRows = 0;
  let totalSpendMicros = 0n;
  const rowsByModel = new Map();

  for (const { result } of results) {
    totalRows += result.rowCount;
    totalSpendMicros += costToMicros(result.totalSpendMonthInr);
    for (const row of result.rows) {
      const key = `${row.provider}/${row.model}`;
      rowsByModel.set(key, (rowsByModel.get(key) ?? 0) + 1);
    }
  }

  const catalogueKeys = CATALOGUE_MODELS.map(
    (model) => `${model.provider}/${model.modelName}`,
  );
  const missing = catalogueKeys.filter((key) => !rowsByModel.has(key));

  console.log("");
  console.log("=== Grand totals across all orgs ===");
  console.log(`Total rows: ${totalRows}`);
  console.log(
    `Total spend this month (IST): INR ${microsToDecimal6(totalSpendMicros)}`,
  );
  console.log("Rows by model (all orgs):");
  for (const [modelKey, count] of [...rowsByModel.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    console.log(`  ${modelKey}: ${count}`);
  }
  console.log(
    `Models covered: ${catalogueKeys.length - missing.length}/${catalogueKeys.length}${missing.length > 0 ? ` (missing: ${missing.join(", ")})` : ""}`,
  );
}

function checkExistingOwnerConflicts(existingUsers) {
  for (let index = 0; index < existingUsers.length; index += 1) {
    const existing = existingUsers[index];
    if (!existing) {
      continue;
    }
    assertNoConflictingOwnedOrg(existing.ownedOrgs, DEMO_ORGS[index].name);
  }
}

async function loadPreparedModels(sql) {
  const configuredProviders = getConfiguredProviders();
  assertRequiredProvidersConfigured(configuredProviders);
  const models = await loadModels(sql, configuredProviders);
  if (models.length === 0) {
    fail("No configured-provider models found in public.models.");
  }
  return models;
}

async function runDryRun(sql, options, identities, target) {
  const existingUsers = [];
  for (const identity of identities) {
    const user = await findUserByClerkId(sql, identity.clerkUserId);
    existingUsers.push(
      user ? { ...user, ownedOrgs: await selectOwnedOrgs(sql, user.id) } : null,
    );
  }
  checkExistingOwnerConflicts(existingUsers);

  const models = await loadPreparedModels(sql);
  const now = new Date();

  const results = DEMO_ORGS.map((org, index) => {
    const mapping = buildPlaceholderMapping(org, index);
    return {
      result: generateOrgResult({
        org,
        options,
        models,
        now,
        mapping,
      }),
      ownerEmail: identities[index].email,
    };
  });

  results.forEach(({ result, ownerEmail }, index) => {
    printOrgReport(result, {
      ownerEmail,
      hostname: target.hostname,
      database: target.database,
      includeSamples: true,
      index,
      total: results.length,
      mode: "dry-run",
    });
  });
  printGrandTotals(results);
}

async function runWrite(sql, options, identities, target) {
  const existingUsers = [];
  for (const identity of identities) {
    const user = await findUserByClerkId(sql, identity.clerkUserId);
    existingUsers.push(
      user ? { ...user, ownedOrgs: await selectOwnedOrgs(sql, user.id) } : null,
    );
  }
  checkExistingOwnerConflicts(existingUsers);

  const models = await loadPreparedModels(sql);
  const now = new Date();

  // Validate every org profile before writing anything.
  for (let index = 0; index < DEMO_ORGS.length; index += 1) {
    const org = DEMO_ORGS[index];
    generateOrgResult({
      org,
      options,
      models,
      now,
      mapping: buildPlaceholderMapping(org, index),
    });
  }

  const results = [];

  for (let index = 0; index < DEMO_ORGS.length; index += 1) {
    const org = DEMO_ORGS[index];
    const identity = identities[index];
    const user = await getOrCreateUser(
      identity.clerkUserId,
      identity.loadProfile,
    );
    const ownedOrgs = await selectOwnedOrgs(sql, user.id);
    const existing = assertNoConflictingOwnedOrg(ownedOrgs, org.name);

    if (existing) {
      // Re-run: remove this demo org's previous seed data before re-seeding.
      await cleanupDemoOrg(sql, existing.id);
    }

    const orgId = await createDemoOrg(sql, user.id, org.name);

    try {
      const teams = await createTeams(sql, orgId, user.id, org.teams);
      const ownership = await createTeamKeys(orgId, user.id, teams);
      const revokedTeam = ownership.find(
        (team) => team.name === org.revokedKeyTeam,
      );
      if (!revokedTeam) {
        throw new Error(
          `Revoked key team "${org.revokedKeyTeam}" was not created for ${org.name}.`,
        );
      }
      const revokedKey = await createRevokedCiKey(
        orgId,
        user.id,
        revokedTeam.id,
        org.revokedKeyTeam,
      );

      const result = generateOrgResult({
        org,
        options,
        models,
        now,
        mapping: { orgId, teams: ownership, revokedKey },
      });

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

      results.push({ result, ownerEmail: identity.email });
    } catch (error) {
      await cleanupDemoOrg(sql, orgId).catch(() => {});
      throw error;
    }
  }

  results.forEach(({ result, ownerEmail }, index) => {
    printOrgReport(result, {
      ownerEmail,
      hostname: target.hostname,
      database: target.database,
      includeSamples: false,
      index,
      total: results.length,
      mode: "write",
    });
  });
  printGrandTotals(results);
}

async function runClean(sql, identities, target) {
  console.log(`Target DB: host=${target.hostname} database=${target.database}`);
  console.log("Mode: clean (--clean --yes-dev)");

  const states = [];
  for (let index = 0; index < DEMO_ORGS.length; index += 1) {
    const identity = identities[index];
    const user = await findUserByClerkId(sql, identity.clerkUserId);
    const ownedOrgs = user ? await selectOwnedOrgs(sql, user.id) : [];
    assertNoConflictingOwnedOrg(ownedOrgs, DEMO_ORGS[index].name);
    states.push({ org: DEMO_ORGS[index], identity, user, ownedOrgs });
  }

  for (const state of states) {
    const { org, identity, user, ownedOrgs } = state;
    if (!user) {
      console.log(
        `No user row found for owner ${identity.email} (${org.name}); nothing to clean.`,
      );
      continue;
    }

    const existing = ownedOrgs.find((row) => row.name === org.name) ?? null;
    if (!existing) {
      console.log(
        `No "${org.name}" org found for owner ${identity.email}; nothing to clean.`,
      );
      continue;
    }

    const deleted = await cleanupDemoOrg(sql, existing.id);
    console.log(
      `Cleaned "${org.name}" (owner=${identity.email}): request_logs=${deleted.requestLogs}, api_keys=${deleted.apiKeys}, memberships=${deleted.memberships}, teams=${deleted.teams}, orgs=${deleted.orgs}.`,
    );
  }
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

  if (!options.clerkUserIds) {
    // Validate SEED_DEMO_EMAILS early (before touching the database).
    resolveDemoOwnerEmails();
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

  const identities = await resolveIdentities(options);
  const sql = neon(target.databaseUrl);

  if (options.clean) {
    await runClean(sql, identities, target);
    return;
  }

  options.usdToInr = usdToInr;
  if (options.yesDev) {
    await runWrite(sql, options, identities, target);
  } else {
    await runDryRun(sql, options, identities, target);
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
