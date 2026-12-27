# Migration: `0004_audit_user_fks`

- **Migration ID / filename:** `0004_audit_user_fks.sql`
- **Timestamp:** journal `1797962476984` (generated 2026-12-22)
- **Description:** Add six foreign keys from `created_by` and `updated_by` to `users.id` on `users` (self-reference), `models` and `request_logs`, each `ON DELETE SET NULL ON UPDATE NO ACTION`, named `<table>_<column>_users_id_fk`. No indexes added on the FK columns.
- **Reason / requirement IDs:** AU-01 S6b permanent audit-column rule (`created_by`/`updated_by` reference `users.id` on all tables, including existing tables via forward migration).
- **Schema files changed:** `src/lib/db/schema.ts`
- **Migration files generated:** `drizzle/0004_audit_user_fks.sql`, `drizzle/meta/0004_snapshot.json`, `drizzle/meta/_journal.json`
- **Reviewed by / date:** OpenCode automated review, 2026-12-22. Generated SQL inspected; no hand edits.
- **Applied to DEV:** 2026-12-22 via `npm run db:migrate` with DEV `DATABASE_URL` loaded from `.env.local`, after explicit approval. Preflight confirmed `created_by`/`updated_by` were NULL on every existing `models` (2 rows) and `request_logs` (254 rows) row. Read-only verification confirmed all six FKs with `confdeltype='n'` and `confupdtype='a'`, the unique constraint still present, no indexes on FK columns, Drizzle history now has 5 rows (including `created_at=1797962476984`, hash `69db9029061a565e308dddbbfa6e1c3a7d6f21f5e3501a7da707688d7d1e1509`), and unchanged `models`/`request_logs` row counts.
- **Applied to QA/UAT/PROD:** Not applied.
- **Rollback/corrective migration reference:** None. If correction is needed after apply, use a new forward migration.
- **Notes:** PostgreSQL does not auto-index foreign-key columns, so deleting a user scans `request_logs` (and the other referencing tables). Accepted for now; revisit with real data. No indexes were created on `created_by`/`updated_by`.
