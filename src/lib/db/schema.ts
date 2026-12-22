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
