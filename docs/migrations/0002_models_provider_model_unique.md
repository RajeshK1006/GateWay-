# Migration: `0002_models_provider_model_unique`

- **Migration ID / filename:** `0002_models_provider_model_unique.sql`
- **Timestamp:** journal `1797436062791` (generated 2026-12-16 21:17:42 +05:30)
- **Description:** Add `models_provider_model_name_unique`, a PostgreSQL unique `NULLS NOT DISTINCT` constraint on `models(provider, model_name)`. PostgreSQL enforces this with a unique index, so duplicate provider/model rows are rejected even when either column is NULL.
- **Reason / requirement IDs:** GW-09 data correctness fix for duplicate model pricing rows.
- **Schema files changed:** `src/lib/db/schema.ts`
- **Migration files generated:** `drizzle/0002_models_provider_model_unique.sql`, `drizzle/meta/0002_snapshot.json`, `drizzle/meta/_journal.json`
- **Reviewed by / date:** OpenCode automated review, 2026-12-16. Generated SQL is `ALTER TABLE "models" ADD CONSTRAINT "models_provider_model_name_unique" UNIQUE NULLS NOT DISTINCT("provider","model_name");`. No column nullability was changed.
- **Applied to DEV:** 2026-12-16 21:27 +05:30 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`, after explicit approval. Pre-apply read-only checks confirmed Neon DEV server version `18.7 (fc890652)` (supports `NULLS NOT DISTINCT`), zero duplicate `(provider, model_name)` groups, and a 2-row `models` snapshot. `db:status` reported `Everything's fine`; no manual DDL was used. Read-only verification after apply confirmed `pg_constraint.contype='u'` for `models_provider_model_name_unique`, its backing index has `indisunique=true`, `indnullsnotdistinct=true` and columns `(provider, model_name)`, Drizzle history has the new row at `created_at=1797436062791` with a hash matching the generated SQL, and the 2 existing `models` rows are byte-for-byte unchanged by count and displayed values.
- **Applied to QA/UAT/PROD:** Not applied.
- **Rollback/corrective migration reference:** None. If correction is needed after apply, use a new forward migration.
- **Notes:** This is an approved data-correctness exception to the project's minimal-index rule, recorded in `AGENTS.md` section 5. `getModelPricing()` keeps its existing "exactly one row" guard; no cost logic or GW-05 routing changed. No `request_logs` change. `scripts/seed-models.mjs` was reviewed after apply: its find/update-or-insert flow remains compatible with the new constraint, its write path was not rerun, and its stale header comment was updated. Status: generated, reviewed, applied and verified in DEV only; QA/UAT/PROD remain un-migrated. No commit, push or PR.
