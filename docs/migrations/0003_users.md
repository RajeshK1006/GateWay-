# Migration: `0003_users`

- **Migration ID / filename:** `0003_users.sql`
- **Timestamp:** journal `1797962461941` (generated 2026-12-22)
- **Description:** Create `users` with BIGINT identity PK, nullable `clerk_user_id`, `email`, `name` and the four audit columns, plus the approved `users_clerk_user_id_unique` unique constraint on `clerk_user_id`. No other constraints or indexes.
- **Reason / requirement IDs:** AU-01 S6b first-visit user row and race-safe provisioning.
- **Schema files changed:** `src/lib/db/schema.ts`
- **Migration files generated:** `drizzle/0003_users.sql`, `drizzle/meta/0003_snapshot.json`, `drizzle/meta/_journal.json`
- **Reviewed by / date:** OpenCode automated review, 2026-12-22. Generated SQL inspected; no hand edits.
- **Applied to DEV:** 2026-12-22 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`, after explicit approval; `db:status` reported `Everything's fine` and the migration applied successfully. Read-only verification confirmed 8 columns (`id` `bigint` identity ALWAYS `NOT NULL`, all other columns nullable with `now()` defaults on `created_at`/`updated_at`), the unique constraint on `clerk_user_id`, no FK indexes, and a matching Drizzle history row (`created_at=1797962461941`, hash `42fa2f841758e6b70e119ff073978643dfcb2e55bea4ab0432181a1f8f2406d5`).
- **Applied to QA/UAT/PROD:** Not applied.
- **Rollback/corrective migration reference:** None. If correction is needed after apply, use a new forward migration.
- **Notes:** Approved data-correctness exception recorded in `docs/database.md`. `models` and `request_logs` row counts were unchanged by this migration (2 and 254 respectively before `0004`). Audit FKs were added in the separate next migration `0004_audit_user_fks`.
