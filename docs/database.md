# Database: schema rules and migrations

This project uses **Drizzle ORM + Drizzle Kit** for PostgreSQL (Neon) schema migrations.

## Purpose

- Provide a safe, reviewable, version-controlled database migration workflow.
- Ensure the same reviewed SQL migrations are promoted across environments.
- Prevent accidental schema drift or silent migration edits.

## Source of truth

- **Schema source:** `src/lib/db/schema.ts` (and future schema modules it exports)
- **Generated migrations:** `drizzle/` (SQL files + Drizzle metadata/journal/snapshots)
- **Migration framework config:** `drizzle.config.ts`
- **Human-readable migration history log:** `docs/migrations/README.md` (per-migration entries in the same folder)

Do not treat this file as a replacement for Drizzle-generated migration files or metadata.

## Permanent database schema rules

Apply these rules whenever creating or altering database tables, in every environment. These rules are permanent and apply to every table, not only `request_logs`. Check these rules during migration planning and review.

- All columns must be nullable by default, except primary keys, which must be NOT NULL.
- Every table must contain these four audit columns: `created_by`, `created_at`, `updated_by`, `updated_at`.
- `created_by` and `updated_by` must store the **user ID** (`bigint`, matching `users.id`), never a free-text name, email or other display value. When the `users` table exists, these columns must reference `users.id`; until then they use the same `bigint` type without an FK. Apply this to every table, including `request_logs`. Confirmed 2026-12-22: S6b adds these FKs to **all** tables, including existing `models` and `request_logs`, through new forward migration `0004_audit_user_fks` (no silent edits to applied migrations).
- Do not introduce `NOT NULL` constraints on ordinary columns unless I explicitly approve an exception.
- Primary keys are mandatory. Use the appropriate PostgreSQL primary-key strategy.
- Avoid creating too many indexes during initial table creation.
- Do not create secondary indexes automatically just because a column exists or might be queried someday.
- Add indexes only when actual application queries and demonstrated performance requirements justify them.
- Foreign keys should only reference tables that exist. Do not invent relationships to future tables.
- Consider primary-key and foreign-key indexing appropriately, accounting for PostgreSQL's actual indexing behavior (PostgreSQL creates indexes for primary keys and unique constraints; it does not auto-create indexes for foreign-key columns).
- Do not assume PostgreSQL has SQL Server-style permanently maintained clustered indexes. PostgreSQL `CLUSTER` is a one-time physical reorder operation (and not automatically maintained on inserts/updates); treat index choices based on real query patterns.

### Approved exceptions

Approved exceptions (data correctness, not performance) are recorded here; do not extend them to other columns or use them as precedent.

- `models(provider, model_name)` has a unique constraint (enforced by a unique index, `NULLS NOT DISTINCT` since migration `0002`) to prevent duplicate pricing rows for the same provider/model pair. This is an explicit exception to the "no secondary indexes just in case" rule.
- `users.clerk_user_id` has a unique constraint (S6b, migration `0003_users`, applied in DEV 2026-12-22) so concurrent first visits cannot create two users/orgs for the same Clerk user.
- `memberships(org_id, user_id)` has a unique constraint `memberships_org_id_user_id_unique` (S6c, migration `0005_orgs_memberships`, applied in DEV 2026-12-23) so a person has at most one membership per org.
- `memberships_one_owned_org_per_user` is a partial unique index on `memberships(user_id) WHERE role = 'owner'` (S6c, migration `0005_orgs_memberships`, applied in DEV 2026-12-23; approved 2026-12-23). Reason: data correctness — concurrent first visits must not create two owned orgs for one user, while a user can still be a `team_lead` elsewhere. Because the index matches `role = 'owner'` exactly, **role rule:** every role written to `memberships` goes through `normalizeRole()` (`src/lib/auth/roles.ts`) and is rejected (throws) unless the normalized value is exactly `'owner'` or `'team_lead'`; reads compare `normalizeRole(row.role)` against the `ROLES` constants, never raw strings.
- `api_keys.key_hash` has a unique constraint `api_keys_key_hash_unique` on `key_hash` (S8, migration `0007_api_keys`, applied in DEV 2026-12-25) so gateway key lookup by hash always returns at most one row. Approved 2026-12-22 and confirmed again 2026-12-25 before generating the S8 migration.

These constraints exist for data correctness, not query performance; do not extend them as precedent to other columns.

### Current tables and audit foreign keys (DEV)

- `users` (migration `0003_users`): `id` `bigint` identity primary key (`NOT NULL`); nullable `clerk_user_id`, `email`, `name`; audit columns `created_by` (`bigint`), `created_at` (`timestamptz` default `now()`), `updated_by` (`bigint`), `updated_at` (`timestamptz` default `now()`). Unique constraint `users_clerk_user_id_unique` on `clerk_user_id` (approved data-correctness exception). No other constraints or indexes.
- `orgs` (migration `0005_orgs_memberships`): `id` `uuid` primary key default `gen_random_uuid()` (`NOT NULL`); nullable `name`, `plan` (the app writes `'free'`), audit columns `created_by` (`bigint`), `created_at`, `updated_by` (`bigint`), `updated_at`. Audit FKs `created_by`/`updated_by` → `users.id` `ON DELETE SET NULL ON UPDATE NO ACTION`. No other constraints or indexes.
- `memberships` (migration `0005_orgs_memberships`, `team_id` added by `0006_teams`): `id` `bigint` identity primary key (`NOT NULL`); nullable `org_id` (`uuid`), `user_id` (`bigint`), `role` (`text`), `team_id` (`uuid`), audit columns `created_by` (`bigint`), `created_at`, `updated_by` (`bigint`), `updated_at`. `org_id` → `orgs.id`, `user_id` → `users.id` and `team_id` → `teams.id` with `ON DELETE NO ACTION ON UPDATE NO ACTION` (deleting an org, user or team must never silently remove memberships). Audit FKs `created_by`/`updated_by` → `users.id` `ON DELETE SET NULL`. Unique constraint `memberships_org_id_user_id_unique` on `(org_id, user_id)` and partial unique index `memberships_one_owned_org_per_user` on `(user_id) WHERE role = 'owner'` (both approved exceptions above). Role writes/reads follow the role rule above. `team_id` stays NULL until team memberships arrive; no separate team-membership index yet.
- `teams` (migration `0006_teams`): `id` `uuid` primary key default `gen_random_uuid()` (`NOT NULL`); nullable `org_id` (`uuid`), `name` (`text`), `monthly_budget_inr` (`numeric(12,2)`), audit columns `created_by` (`bigint`), `created_at`, `updated_by` (`bigint`), `updated_at`. `org_id` → `orgs.id` and audit FKs `created_by`/`updated_by` → `users.id`, all `ON DELETE NO ACTION` for `org_id` and `ON DELETE SET NULL` for audit columns. Only index is the primary key. No unique constraint on `(org_id, name)`: duplicate team names are rejected in the data layer by a trimmed, case-insensitive `lower(trim(name))` check scoped to the org (app-level check, not concurrency-safe against two simultaneous creates of the same name).
- `api_keys` (migration `0007_api_keys`): `id` `uuid` primary key default `gen_random_uuid()` (`NOT NULL`); nullable `org_id` (`uuid`), `team_id` (`uuid`), `name` (`text`, optional trimmed max 60), `key_hash` (`text`, sha256 hex only), `prefix` (`text`, first 12 chars of the key), `rpm_limit` (`integer`, app writes `60`), `revoked_at` (`timestamptz`, NULL while active), audit columns `created_by` (`bigint`), `created_at`, `updated_by` (`bigint`), `updated_at`. `org_id` → `orgs.id` and `team_id` → `teams.id` with `ON DELETE NO ACTION ON UPDATE NO ACTION`; audit FKs `created_by`/`updated_by` → `users.id` `ON DELETE SET NULL ON UPDATE NO ACTION`. Unique constraint `api_keys_key_hash_unique` on `key_hash` (approved exception above); only the primary-key and unique-constraint indexes. Full API keys are never stored or logged.
- Audit-column FKs (migration `0004_audit_user_fks`, extended by `0005_orgs_memberships`, `0006_teams` and `0007_api_keys`): `created_by` and `updated_by` on `users`, `models`, `request_logs`, `orgs`, `memberships`, `teams` and `api_keys` reference `users.id` with `ON DELETE SET NULL` and `ON UPDATE NO ACTION` (fourteen foreign keys, named `<table>_<column>_users_id_fk`).
- No indexes were added on the audit FK columns. PostgreSQL does not automatically index foreign-key columns, so deleting a user scans `request_logs` (and the other referencing tables). Accepted for now; revisit with real data if delete performance matters.
- First-visit provisioning: `getCurrentUser()` selects the `users` row by `clerk_user_id` first and only calls Clerk's server `currentUser()` when the row is missing (to get `email`/`name` for the insert). Email and name are not synced on later visits (insert only). `getOrCreateOwnedOrg()` selects the user's owner membership first; if missing it creates the `orgs` row + owner `memberships` row in one atomic SQL statement (data-modifying CTE) so a failed membership insert rolls back the org too; on a unique violation it selects the winner's membership again. Org name is `<first name>'s org`, falling back to `<email local part>'s org`, then `My org`; `plan = 'free'`; `created_by`/`updated_by` are the user's id. The installed Neon HTTP driver has no interactive transactions (`db.transaction` throws); do not use it for provisioning.

## Model catalogue (DEV, checked 2026-12-28)

Pricing rows in `models` are list prices in USD per million tokens. Counts after the 2026-12-28 DEV seed: **Groq 3, Gemini 6, OpenAI 0 (9 total)**. `scripts/seed-models.mjs` finds rows by `(provider, model_name)`, updates prices for existing rows and inserts missing rows; existing `request_logs.cost_inr` values are never recalculated.

- Price sources (checked **2026-12-28**; `gemini-3.6-flash` re-checked **2027-01-01**):
  - Groq: `https://console.groq.com/docs/models` and per-model pages `https://console.groq.com/docs/model/<id>` (for example `https://console.groq.com/docs/model/openai/gpt-oss-20b`).
  - Gemini: `https://ai.google.dev/gemini-api/docs/pricing`.
  - OpenAI: `https://platform.openai.com/docs/pricing`. No OpenAI models are seeded: the current DEV OpenAI key has no credits (`credit_balance_exhausted` / `insufficient_quota` on every chat probe), and `gpt-5.3-codex` is not supported on `v1/chat/completions`. Enabling OpenAI later needs only the provider key env var and seed rows.
- Seeded rows (input/output USD per million tokens):

| Provider | `model_name` | Input | Output | Source |
| --- | --- | --- | --- | --- |
| `groq` | `openai/gpt-oss-20b` | 0.17 | 0.36 | Groq model pages (refreshed 2026-12-28) |
| `groq` | `openai/gpt-oss-120b` | 0.33 | 0.71 | Groq model pages (refreshed 2026-12-28) |
| `groq` | `qwen/qwen3.8-27b` | 0.80 | 4.00 | Groq model pages (new 2026-12-28) |
| `gemini` | `gemini-3-flash-preview` | 0.50 | 3.00 | Gemini pricing page |
| `gemini` | `gemini-3.1-flash-lite` | 0.25 | 1.50 | Gemini pricing page |
| `gemini` | `gemini-3.5-flash-lite` | 0.30 | 2.50 | Gemini pricing page |
| `gemini` | `gemini-3.6-flash` | 1.50 | 7.50 | Gemini pricing page (updated 2027-01-01) |
| `gemini` | `gemini-4-hydrogen` | 1.50 | 7.50 | Gemini pricing page |
| `gemini` | `gemini-helium` | 1.50 | 7.50 | Gemini pricing page |

gemini-3.6-flash price updated 2027-01-01: $1.50/$7.50 per 1M tokens (standard tier) — DEV `models` row updated; prices are not effective-dated, past `request_logs` keep their stored cost.

Note: `gemini` row names are bare model ids as accepted by the OpenAI-compatible endpoint (the `models/` prefix from Gemini's model list is not stored). Excluded non-chat models and unverified/unpriced candidates are not seeded.

## Required environment variables

- `DATABASE_URL` (secret): PostgreSQL connection string for the target environment (DEV/QA/UAT/PROD).

Rules:

- Never hardcode credentials.
- Never print or log connection strings.
- Never commit `.env.local` or real secrets.
- Use the correct environment's `DATABASE_URL` when applying migrations.

## Approved tools / commands

### Install / setup

- `npm install` (installs dependencies)
- Drizzle packages already configured: `drizzle-orm` (dependency), `drizzle-kit` (devDependency)

### Generate a migration (SQL)

Use generation only. **Do not use `drizzle-kit push`.**

```powershell
# Preferred (explicit config)
npm run db:generate -- --name <descriptive_name>

# Equivalent
npx drizzle-kit generate --config=drizzle.config.ts --name <descriptive_name>
```

Notes:

- Migration filenames follow Drizzle's generated timestamp/ordering convention.
- Review the generated SQL before applying.
- If there are no schema changes, Drizzle may report no changes / produce no migration. Do not create fake migrations.

### Inspect / review generated SQL

```powershell
# List generated migration files
Get-ChildItem drizzle -Recurse

# Review a specific SQL migration
Get-Content drizzle/<migration_file>.sql
```

Also review Drizzle metadata under `drizzle/meta/` (journal/snapshots) when generated. Do not manually invent journal entries or snapshots.

### Check migration status/history (configured command; do not guess)

```powershell
# Requires DATABASE_URL for the target environment
npm run db:status
```

This uses Drizzle Kit's migration status/check command against the configured DB. Run only against the intended environment.

### Apply migrations (configured command; DO NOT run without explicit approval)

```powershell
# Requires DATABASE_URL for the target environment
npm run db:migrate
```

This applies Drizzle migrations from `drizzle/` to the target database. **Never run against QA/UAT/PROD without explicit authorization and environment confirmation.**

## Migration workflow (required)

1. **Plan** the schema change (small, reviewed task; update docs as needed).
2. **Edit schema** in `src/lib/db/schema.ts` (or approved schema modules).
3. **Generate** migration SQL with `npm run db:generate -- --name <name>`.
4. **Review** generated SQL and metadata (`drizzle/` + `drizzle/meta/`).
5. **Record** the migration in `docs/migrations/README.md` (or a new history entry file) with status `generated/reviewed`.
6. **Apply to DEV only** after explicit approval, using DEV `DATABASE_URL`.
7. **Verify** app behavior and DB state.
8. **Promote the same reviewed SQL migration files** to QA/UAT/PROD (no regeneration per environment).
9. **Update docs** (`PROJECT_CONTEXT.md`, and history) with actual results.

## Governance rules (must follow)

- Generate migrations; **never use `drizzle-kit push`** for this project.
- Every schema change must have a reviewed SQL migration.
- Never silently edit an already-applied migration.
- An unapplied migration may be corrected or removed **after review** (and before apply), then regenerated if needed.
- An applied migration must be corrected through a **new forward migration**, except where a formally approved recovery procedure requires restoration.
- Do not assume Drizzle provides automatic rollback. Rollback/recovery is manual and must be planned.
- Promote the same reviewed SQL migration files from DEV to QA, UAT, and PROD. **Do not regenerate migrations independently for each environment.**
- Use the appropriate environment's `DATABASE_URL` when applying migrations.
- Never run production migrations from a local development environment without explicit authorization.
- Keep database credentials out of Git and documentation.

## Failed migration handling

If a migration fails:

1. **Stop** further apply attempts.
2. Capture the exact error and the migration name (no secrets).
3. Inspect DB state and Drizzle migration history tables/status.
4. Determine whether partial changes were applied.
5. **Do not delete applied migration history** to "fix" the problem.
6. Preferred recovery: create a new forward corrective migration after review.
7. If manual DB repair is required, document every step and get explicit approval before running it.

## Rollback / recovery strategy (manual)

Drizzle Kit migrations are forward SQL migrations; **automatic rollback is not assumed**.

Safe recovery options (choose based on review):

- **Forward fix (preferred):** add a new migration that reverses/corrects the change.
- **Restore from backup/snapshot (environment-approved):** use platform backup/restore procedures for DEV/QA/UAT/PROD as appropriate.
- **Manual SQL recovery (high risk):** only with explicit approval, reviewed script, and full record in migration history.

Never "simulate rollback" by deleting an already-applied migration file or metadata.

## Environment promotion rules (DEV -> QA -> UAT -> PROD)

- **DEV:** generate/review/apply first. Verify.
- **QA:** apply the same reviewed migration files with QA `DATABASE_URL`.
- **UAT:** apply the same reviewed migration files with UAT `DATABASE_URL` after QA verification.
- **PROD:** apply the same reviewed migration files with PROD `DATABASE_URL` only after explicit authorization, backup/readiness checks, and approved deployment window.

For every promotion:

- Confirm target environment and `DATABASE_URL` source.
- Confirm migration file list/order.
- Confirm backup/restore path (especially UAT/PROD).
- Record application date/status in `docs/migrations/`.

## History log format (`docs/migrations/`)

For each migration, add a row/entry with: migration ID/filename, timestamp, description, reason/requirement IDs, schema files changed, generated migration files, reviewed by/date, applied to DEV/QA/UAT/PROD (date/time, result), rollback/corrective migration reference, notes/incidents. Do not duplicate full generated SQL there. Never delete history entries; record corrections and failures.

## Current per-environment migration status

| Migration | DEV | QA | UAT | PROD |
| --- | --- | --- | --- | --- |
| `0000_request_logs` | Applied 2026-12-12, verified | Not applied | Not applied | Not applied |
| `0001_models` | Applied 2026-12-14, verified | Not applied | Not applied | Not applied |
| `0002_models_provider_model_unique` | Applied 2026-12-16, verified | Not applied | Not applied | Not applied |
| `0003_users` | Applied 2026-12-22, verified | Not applied | Not applied | Not applied |
| `0004_audit_user_fks` | Applied 2026-12-22, verified | Not applied | Not applied | Not applied |
| `0005_orgs_memberships` | Applied 2026-12-23, verified | Not applied | Not applied | Not applied |
| `0006_teams` | Applied 2026-12-23, verified | Not applied | Not applied | Not applied |
| `0007_api_keys` | Applied 2026-12-25, verified | Not applied | Not applied | Not applied |

All Week 2 migrations through `0007_api_keys` (S8) are applied in DEV only. No further migration is planned yet; S9 gateway key auth adds no migration. QA/UAT/PROD need separate explicit approval before applying the same reviewed migration files.

- Approved pricing seed (`scripts/seed-models.mjs`): executed in DEV only (2026-12-14 insert path, 2026-12-15 update path; refreshed/expanded 2026-12-28 with explicit approval: 2 Groq prices updated, 1 Groq row inserted, 6 Gemini rows inserted, 0 OpenAI rows — 9 rows total, repeated run updated all 9 idempotently; `gemini-3.6-flash` updated 2027-01-01 with explicit approval: $0.75/$3.75 → $1.50/$7.50, verified 9 rows total, only that row changed, past `request_logs` untouched). Not executed in QA/UAT/PROD. Existing `request_logs` keep their stored `cost_inr` values.
- Approved demo seed (SD-01, `scripts/seed-demo.mjs`): executed in DEV only (2026-12-26 single-org Acme, then re-run 2026-12-29 after dry-run review and explicit approval for four `(demo)` customer orgs: `Acme Corp (demo)`, `Nimbus Health (demo)`, `Kirana Retail (demo)`, `Orbit Fintech (demo)`). `SEED_DEMO_EMAILS` must contain exactly four comma-separated emails in org order (`SEED_DEMO_EMAIL` remains an Acme fallback; `--clerk-user-ids` is the test override); demo owners must use `+clerk_test` email addresses (`demo1+clerk_test@example.com` … `demo4+clerk_test@example.com`) so Clerk's test verification code `424242` works on new-device sign-ins. Seeded orgs are linked to users by `users.clerk_user_id`, so changing a Clerk user's email never needs a reseed; if a Clerk user is recreated, re-point the single `users` row's `clerk_user_id` instead of reseeding. Each owner email resolves through the Clerk Backend API; the script aborts if any owner already owns an org other than that row's exact demo name and never touches non-demo orgs. Each org has 3-4 teams (`plan = 'free'`), one active `seed: <team>` key per team plus one revoked `seed: Old CI key` on that org's configured team (`revoked_at` ~10 days before run; all org 401 rows belong to it and are dated strictly after `revoked_at`; active keys have no 401 rows). Each org uses >=5 models across both locally configured providers (Groq + Gemini) and the four orgs together cover all 9 `models` catalogue rows; `model` stores the bare name and `provider` is stored separately; Gemini completion tokens include thinking tokens; `cost_inr` uses the existing `calculateCostInr`/`USD_TO_INR`; ~95% status 200 and non-200 rows have 0 tokens/cost. 2026-12-29 DEV write: Acme 12,174 rows / INR 7,840.88 MTD, Nimbus 6,131 / INR 8,338.84, Kirana 8,060 / INR 3,657.98, Orbit 5,025 / INR 9,300.63 (31,390 rows total, 9/9 models). Team budgets are calibrated from IST month-to-date spend: one team per org ~110% (over), one ~85%, the rest 30-60%, rounded to the nearest INR 50 when target < INR 5,000 (else nearest INR 500), minimum INR 100. `seed:demo:clean` deletes all four demo orgs' seeded data in FK order (`request_logs` `feature_tag LIKE 'seed:%'`, `api_keys`, `memberships`, `teams`, `orgs`) and keeps user rows; re-running the write path replaces prior demo data. No schema change/migration. Never run seed write/clean against QA/UAT/PROD without separate explicit approval; test suites use `test_sd01_`-prefixed users/orgs and clean them up.
- Code on `qa`, `uat` or `prod` does not mean those databases are migrated; each environment needs separate explicit approval before any migration is applied.
- Detailed dates, hashes and verification notes: `docs/migrations/README.md` and the per-migration files in `docs/migrations/`.
