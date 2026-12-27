# Migration: `0007_api_keys`

- **Migration ID / filename:** `0007_api_keys.sql`
- **Timestamp:** journal `1798051187018` (generated 2026-12-25)
- **Description:** Create `api_keys` (`uuid` PK `DEFAULT gen_random_uuid()`, nullable `org_id`, `team_id`, `name`, `key_hash`, `prefix`, `rpm_limit`, `revoked_at` timestamptz, audit columns) and add the confirmed `api_keys_key_hash_unique` unique constraint on `key_hash`. Four foreign keys: `org_id` → `orgs.id` and `team_id` → `teams.id` (`ON DELETE NO ACTION ON UPDATE NO ACTION`), `created_by`/`updated_by` → `users.id` (`ON DELETE SET NULL ON UPDATE NO ACTION`). Only the primary-key and unique-constraint indexes; `revoked_at` is set on revoke instead of deleting rows.
- **Reason / requirement IDs:** KY-01 S8 — hashed gateway API keys with show-once creation, prefix listing and revoke on `/keys`.
- **Schema files changed:** `src/lib/db/schema.ts`
- **Migration files generated:** `drizzle/0007_api_keys.sql`, `drizzle/meta/0007_snapshot.json`, `drizzle/meta/_journal.json`
- **Reviewed by / date:** OpenCode automated review, 2026-12-25. Generated SQL inspected; no hand edits. Unique `key_hash` exception confirmed again before generating.
- **Applied to DEV:** 2026-12-25 via drizzle-kit migrate with DEV `DATABASE_URL` loaded from `.env.local`, after explicit approval. Read-only verification passed: 12 columns with nullable non-PK columns and audit defaults; 4 FKs with expected delete rules (`a` for `org_id`/`team_id`, `n` for audit columns); unique constraint `api_keys_key_hash_unique`; only `api_keys_pkey` and the unique-constraint index; Drizzle history row `created_at=1798051187018` sha256 `22388fbefa7a7cf67cf991a79f88c5e10856a2ec7348b2512f27dd10076d3eb9` matches the generated file.
- **Applied to QA/UAT/PROD:** Not applied. Each needs separate explicit approval before applying the same reviewed SQL.
- **Rollback/corrective migration reference:** None. If correction is needed after apply, use a new forward migration.
- **Notes:** Schema rules checked (nullable non-PK columns, four audit columns with audit FKs, required PK and approved unique exception only). Tests create and clean up only `test_s8_`-prefixed users/orgs/memberships/teams/keys and `E2E Key ` keys (plus their E2E test-user team/keys) in DEV; full keys are never stored or logged.
