# Migration: `0006_teams`

- **Migration ID / filename:** `0006_teams.sql`
- **Timestamp:** journal `1798046666138` (generated 2026-12-23)
- **Description:** Create `teams` (`uuid` PK `DEFAULT gen_random_uuid()`, nullable `org_id`, `name`, `monthly_budget_inr` `numeric(12,2)`, audit columns) and add nullable `memberships.team_id` (`uuid`). Four foreign keys: `teams.org_id` → `orgs.id` and `memberships.team_id` → `teams.id` (`ON DELETE NO ACTION ON UPDATE NO ACTION`), `teams.created_by`/`updated_by` → `users.id` (`ON DELETE SET NULL ON UPDATE NO ACTION`). Only index is the `teams` primary key; no unique constraints. Duplicate team names are checked in application code (`lower(trim(name))` scoped to the org), not by the database.
- **Reason / requirement IDs:** TM-01 S7 — teams with monthly INR budgets and `/teams` create/list page.
- **Schema files changed:** `src/lib/db/schema.ts`
- **Migration files generated:** `drizzle/0006_teams.sql`, `drizzle/meta/0006_snapshot.json`, `drizzle/meta/_journal.json`
- **Reviewed by / date:** OpenCode automated review, 2026-12-23. Generated SQL inspected; no hand edits. Approved `memberships.team_id` FK added now that `teams` exists.
- **Applied to DEV:** 2026-12-23 via drizzle-kit migrate with DEV `DATABASE_URL` loaded from `.env.local`, after explicit approval. Read-only verification passed: `teams` 8 columns with nullable non-PK columns and `now()` audit defaults; 4 FKs with expected delete rules (`a` for `org_id`/`team_id`, `n` for audit columns); `memberships_team_id_teams_id_fk` present; only `teams_pkey` index on `teams`; Drizzle history row `created_at=1798046666138` sha256 `21d4051d7c3dfe57e9cf5c69e8678a5510f90b3d7bcd8de16a9e973a8021cf55` matches the generated file.
- **Applied to QA/UAT/PROD:** Not applied. Each needs separate explicit approval before applying the same reviewed SQL.
- **Rollback/corrective migration reference:** None. If correction is needed after apply, use a new forward migration.
- **Notes:** Schema rules checked (nullable non-PK columns, four audit columns with audit FKs, PK only; no extra indexes/unique constraints). Data-layer duplicate names are rejected case-insensitively after trimming in the same org; two simultaneous creates with the same name are not prevented by the database. Tests create and clean up only `test_s7_`/`E2E Team `-prefixed team rows in DEV.
