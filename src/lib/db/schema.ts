import { sql } from "drizzle-orm";
import {
  bigint,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Dashboard users, keyed by Clerk's user id.
 *
 * A unique constraint on clerk_user_id prevents concurrent first visits from
 * creating two user rows. This is an approved data-correctness exception to
 * the project's minimal-index rule. All non-primary-key columns remain
 * nullable by project rule.
 */
export const users = pgTable(
  "users",
  {
    id: bigint("id", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    clerkUserId: text("clerk_user_id"),
    email: text("email"),
    name: text("name"),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    unique("users_clerk_user_id_unique").on(table.clerkUserId),
    foreignKey({
      name: "users_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "users_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * Model pricing records used by GW-09 cost calculation.
 *
 * The same model name may exist for different providers with different prices.
 * A data-correctness unique index prevents duplicate (provider, model_name)
 * rows; NULLs are not distinct, so NULL values are also treated as duplicates.
 * This is an approved exception to the project's minimal-index rule.
 * All non-primary-key columns remain nullable by project rule and values are
 * supplied by the seed script / application logic.
 */
export const models = pgTable(
  "models",
  {
    id: bigint("id", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    provider: text("provider"),
    modelName: text("model_name"),
    inputUsdPerM: numeric("input_usd_per_m", { precision: 12, scale: 6 }),
    outputUsdPerM: numeric("output_usd_per_m", { precision: 12, scale: 6 }),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    unique("models_provider_model_name_unique")
      .on(table.provider, table.modelName)
      .nullsNotDistinct(),
    foreignKey({
      name: "models_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "models_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * Customer organizations. Each user owns one org in v1.
 *
 * `id` is a random UUID; all other columns and audit columns stay nullable by
 * project rule. `plan` is written by the app ('free' in v1). Audit FKs point
 * at `users.id` with ON DELETE SET NULL.
 */
export const orgs = pgTable(
  "orgs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name"),
    plan: text("plan"),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "orgs_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "orgs_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * Teams owned by an organization. Each team has a monthly INR budget.
 *
 * `id` is a random UUID; all other columns and audit columns stay nullable by
 * project rule. Duplicate team names are rejected in the app (trimmed,
 * case-insensitive) rather than by a database constraint, so no unique
 * constraints or secondary indexes exist here. `org_id` and audit FKs use
 * ON DELETE NO ACTION and ON DELETE SET NULL respectively.
 */
export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id"),
    name: text("name"),
    monthlyBudgetInr: numeric("monthly_budget_inr", {
      precision: 12,
      scale: 2,
    }),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "teams_org_id_orgs_id_fk",
      columns: [table.orgId],
      foreignColumns: [orgs.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "teams_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "teams_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * Which user belongs to which org and in what role.
 *
 * The (org_id, user_id) unique constraint is an approved data-correctness
 * exception. A partial unique index on user_id WHERE role = 'owner' (also an
 * approved exception) ensures concurrent first visits cannot create two owned
 * orgs for one user. The org_id/user_id/team_id FKs use ON DELETE NO ACTION so
 * deleting an org, user or team never silently removes memberships. Audit FKs
 * point at users.id with ON DELETE SET NULL.
 */
export const memberships = pgTable(
  "memberships",
  {
    id: bigint("id", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    orgId: uuid("org_id"),
    userId: bigint("user_id", { mode: "number" }),
    role: text("role"),
    teamId: uuid("team_id"),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    unique("memberships_org_id_user_id_unique").on(
      table.orgId,
      table.userId,
    ),
    uniqueIndex("memberships_one_owned_org_per_user")
      .on(table.userId)
      .where(sql`${table.role} = 'owner'`),
    foreignKey({
      name: "memberships_org_id_orgs_id_fk",
      columns: [table.orgId],
      foreignColumns: [orgs.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "memberships_user_id_users_id_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "memberships_team_id_teams_id_fk",
      columns: [table.teamId],
      foreignColumns: [teams.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "memberships_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "memberships_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * API keys issued for a team inside an organization.
 *
 * Only a sha256 hash of the full key is stored; the full key is returned to
 * the caller once at creation. The unique constraint on key_hash (approved
 * data-correctness exception) makes gateway lookup return at most one row.
 * All non-primary-key columns and audit columns stay nullable by project rule.
 * `org_id`/`team_id` FKs use ON DELETE NO ACTION and audit FKs point at
 * `users.id` with ON DELETE SET NULL. `rpm_limit` is stored now and enforced
 * in Week 3; revoke sets `revoked_at` (no deletes).
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orgId: uuid("org_id"),
    teamId: uuid("team_id"),
    name: text("name"),
    keyHash: text("key_hash"),
    prefix: text("prefix"),
    rpmLimit: integer("rpm_limit"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    unique("api_keys_key_hash_unique").on(table.keyHash),
    foreignKey({
      name: "api_keys_org_id_orgs_id_fk",
      columns: [table.orgId],
      foreignColumns: [orgs.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "api_keys_team_id_teams_id_fk",
      columns: [table.teamId],
      foreignColumns: [teams.id],
    })
      .onDelete("no action")
      .onUpdate("no action"),
    foreignKey({
      name: "api_keys_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "api_keys_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);

/**
 * One row per gateway request.
 *
 * This table stores metadata only: no prompt/response content, headers, API
 * keys or provider secrets. All non-primary-key columns are nullable by
 * project rule; the logging implementation and defaults supply values.
 */
export const requestLogs = pgTable(
  "request_logs",
  {
    id: bigint("id", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    orgId: uuid("org_id"),
    teamId: uuid("team_id"),
    keyId: uuid("key_id"),
    model: text("model"),
    provider: text("provider"),
    promptTokens: integer("prompt_tokens").default(0),
    completionTokens: integer("completion_tokens").default(0),
    costInr: numeric("cost_inr", { precision: 12, scale: 6 }).default("0"),
    latencyMs: integer("latency_ms"),
    status: integer("status"),
    userTag: text("user_tag"),
    featureTag: text("feature_tag"),
    createdBy: bigint("created_by", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedBy: bigint("updated_by", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("request_logs_org_created_at_idx").on(
      table.orgId,
      table.createdAt.desc(),
    ),
    index("request_logs_org_team_created_at_idx").on(
      table.orgId,
      table.teamId,
      table.createdAt.desc(),
    ),
    foreignKey({
      name: "request_logs_created_by_users_id_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
    foreignKey({
      name: "request_logs_updated_by_users_id_fk",
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    })
      .onDelete("set null")
      .onUpdate("no action"),
  ],
);
