# Migration history

This folder is the **human-readable migration history log** for LLM Gateway v1.

## Purpose
- Track when schema migrations were generated, reviewed, applied, or rolled back/recovered.
- Provide an auditable history for DEV/QA/UAT/PROD promotion.
- Complement (not replace) Drizzle-generated files in `drizzle/`.

## Source of truth vs history
- **Source of truth for migration SQL/metadata:** `drizzle/` (SQL files, `drizzle/meta/_journal.json`, snapshots)
- **Source of truth for schema definition:** `src/lib/db/schema.ts`
- **This folder:** human-maintained history records and indexes

Do **not** duplicate full generated SQL here unless a small excerpt is needed for incident notes.

## Required entry format (for each migration)

Add a row/entry with:
- **Migration ID / filename** (Drizzle-generated name)
- **Timestamp** (from migration filename / generation time)
- **Description**
- **Reason / requirement IDs** (e.g. GW-08)
- **Schema files changed**
- **Migration files generated** (`drizzle/*.sql`, `drizzle/meta/*`)
- **Reviewed by / date**
- **Applied to DEV** (date/time, result)
- **Applied to QA** (date/time, result)
- **Applied to UAT** (date/time, result)
- **Applied to PROD** (date/time, result)
- **Rollback/corrective migration reference** (if any)
- **Notes / incidents**

## Migration log

| Migration ID | Timestamp | Description | Requirement IDs | Schema files changed | Generated migration files | Reviewed | DEV | QA | UAT | PROD | Rollback/Corrective | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `0000_request_logs` | 2026-12-12 (generated) | Create `request_logs` table (17 columns, 2 indexes, 0 FKs) with `bigint` audit user-ID columns | GW-08 | `src/lib/db/schema.ts` | `drizzle/0000_request_logs.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0000_snapshot.json` | Reviewed; design approved by user 2026-12-12 | Applied 2026-12-12 10:16 +05:30 via `npm run db:migrate`; verified | Not applied | Not applied | Not applied | None | Before first apply, the unapplied migration was corrected from `text` to `bigint` for `created_by`/`updated_by` and regenerated; no prior version was ever applied. FK to `users.id` deferred until the `users` table exists. Applied to user-confirmed Neon DEV; read-only verification confirmed 17 columns, nullable non-PK columns, `bigint` identity PK, approved defaults, exactly 2 secondary indexes, 0 FKs, and 1 Drizzle migration journal row. |
| `0001_models` | 2026-12-14 (generated) | Create `models` table (9 columns, 0 secondary indexes, 0 FKs) with `bigint` identity PK and nullable audit fields | GW-09 | `src/lib/db/schema.ts` | `drizzle/0001_models.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0001_snapshot.json` | Reviewed 2026-12-14 | Applied 2026-12-14 22:05 +05:30 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`; verified via read-only queries | Not applied | Not applied | Not applied | None | See `docs/migrations/0001_models.md`. Status check found only `0001_models` pending (`0000_request_logs` already applied). Verification confirmed 9 exact columns/types, `bigint` identity PK, all non-PK columns nullable, no secondary indexes/FKs/unique constraints, unchanged `request_logs`, and a matching second Drizzle history row. First migrate invocation failed before connecting due an unloaded `DATABASE_URL`; no partial change occurred. Approved DEV pricing seed executed 2026-12-14 22:12 +05:30 via `node --env-file=.env.local scripts/seed-models.mjs`; verified exactly 2 approved rows with no duplicates. Seed rerun 2026-12-15 21:17 +05:30 took the update path and re-verified exactly 2 approved rows, no duplicates and unchanged schema. A user-supplied local rate was later configured only in ignored `.env.local`; a real request stored a non-zero four-decimal cost that `/logs` rendered, and full GW-09 sequential/browser verification passed with no rate value committed. Tagged PBCS SDLC requests later verified both seeded models with non-zero costs (DEV rows 78–79); data-only, no schema change. |
| `0002_models_provider_model_unique` | 2026-12-16 21:17:42 +05:30 (journal `1797436062791`) | Add approved `models(provider, model_name)` unique `NULLS NOT DISTINCT` constraint (enforced by a unique index) for data correctness | GW-09 | `src/lib/db/schema.ts` | `drizzle/0002_models_provider_model_unique.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0002_snapshot.json` | Reviewed 2026-12-16; generated SQL inspected | Applied 2026-12-16 21:27 +05:30 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`; read-only verification passed (`contype='u'`, backing index `indnullsnotdistinct=true` on `(provider, model_name)`, matching new Drizzle history row/hash, 2 `models` rows unchanged) | Not applied | Not applied | Not applied | None | See `docs/migrations/0002_models_provider_model_unique.md`. Generated on the `fix/gw-09-unique-model-rows` branch using `npm run db:generate -- --name models_provider_model_unique`; no hand-edited SQL and no change to 0000/0001. |
| `0003_users` | 2026-12-22 (journal `1797962461941`) | Create `users` table (8 columns, approved unique `clerk_user_id`, 0 FKs at this step) | AU-01 (S6b) | `src/lib/db/schema.ts` | `drizzle/0003_users.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0003_snapshot.json` | Reviewed 2026-12-22; generated SQL inspected | Applied 2026-12-22 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`; read-only verification passed (8 columns/nullability, unique constraint, matching Drizzle history row/hash, `models`/`request_logs` counts unchanged) | Not applied | Not applied | Not applied | None | See `docs/migrations/0003_users.md`. Generated with `npm run db:generate -- --name users`; no hand-edited SQL and no change to 0000–0002. |
| `0004_audit_user_fks` | 2026-12-22 (journal `1797962476984`) | Add six audit-column FKs (`created_by`/`updated_by` → `users.id`) on `users`, `models`, `request_logs`, `ON DELETE SET NULL ON UPDATE NO ACTION`, no FK indexes | AU-01 (S6b) | `src/lib/db/schema.ts` | `drizzle/0004_audit_user_fks.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0004_snapshot.json` | Reviewed 2026-12-22; generated SQL inspected | Applied 2026-12-22 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`; read-only verification passed (6 FKs with `confdeltype='n'`/`confupdtype='a'`, 2 new Drizzle history rows total for S6b, `models`/`request_logs` counts unchanged) | Not applied | Not applied | Not applied | None | See `docs/migrations/0004_audit_user_fks.md`. Preflight confirmed all existing audit user IDs were NULL. No-index trade-off recorded in `docs/database.md`. |
| `0005_orgs_memberships` | 2026-12-23 (journal `1798044426877`) | Create `orgs` and `memberships` (15 columns total, 6 FKs, unique `(org_id, user_id)`, partial unique index on `memberships(user_id) WHERE role = 'owner'`) | AU-01 (S6c) | `src/lib/db/schema.ts` | `drizzle/0005_orgs_memberships.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0005_snapshot.json` | Reviewed 2026-12-23; generated SQL inspected | Applied 2026-12-23 via drizzle-kit migrate with DEV `DATABASE_URL` loaded from `.env.local`; read-only verification passed (columns/nullability, 6 FKs/rules, unique constraint, partial index predicate `(role = 'owner'::text)`, matching Drizzle history row/hash, `users`/`models`/`request_logs` counts unchanged) | Not applied | Not applied | Not applied | None | See `docs/migrations/0005_orgs_memberships.md`. New partial-unique exception approved 2026-12-23 and recorded with role rule in `docs/database.md`. No hand-edited SQL; no change to 0000–0004. |
| `0006_teams` | 2026-12-23 (journal `1798046666138`) | Create `teams` (8 columns, `org_id` → `orgs.id` and two audit FKs, no secondary indexes or unique constraints) and add `memberships.team_id` FK → `teams.id` | TM-01 (S7) | `src/lib/db/schema.ts` | `drizzle/0006_teams.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0006_snapshot.json` | Reviewed 2026-12-23; generated SQL inspected | Applied 2026-12-23 via drizzle-kit migrate with DEV `DATABASE_URL` loaded from `.env.local` after explicit approval; read-only verification passed (8 columns/nullability and defaults, 4 FKs with expected delete rules, only `teams_pkey` index, matching Drizzle history row/hash) | Not applied | Not applied | Not applied | None | See `docs/migrations/0006_teams.md`. Duplicate team names are rejected in app code (trimmed case-insensitive check); no unique constraint was added. No hand-edited SQL; no change to 0000–0005. |
| `0007_api_keys` | 2026-12-25 (journal `1798051187018`) | Create `api_keys` (12 columns, `org_id`/`team_id` FKs, two audit FKs, confirmed unique `key_hash`) | KY-01 (S8) | `src/lib/db/schema.ts` | `drizzle/0007_api_keys.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0007_snapshot.json` | Reviewed 2026-12-25; generated SQL inspected | Applied 2026-12-25 via drizzle-kit migrate with DEV `DATABASE_URL` loaded from `.env.local` after explicit approval; read-only verification passed (columns/nullability and defaults, 4 FKs with expected delete rules, unique constraint `api_keys_key_hash_unique`, only `api_keys_pkey` + unique index, matching Drizzle history row/hash) | Not applied | Not applied | Not applied | None | See `docs/migrations/0007_api_keys.md`. `api_keys_key_hash_unique` exception confirmed 2026-12-25. Revoke sets `revoked_at`; rows are never deleted by the app. No hand-edited SQL; no change to 0000–0006. |

## Rules
- Create/update a history entry whenever a migration is generated, reviewed, applied, or corrected.
- Never delete history entries.
- If a migration is corrected before apply, record the correction and the superseded migration.
- If a migration fails, record the failure, impact, and recovery steps.
- For applied migrations, corrections must be forward migrations (new entry) unless an explicitly approved recovery procedure is documented.
