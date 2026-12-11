# Migrations History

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

## Suggested log template

| Migration ID | Timestamp | Description | Requirement IDs | Schema files changed | Generated migration files | Reviewed | DEV | QA | UAT | PROD | Rollback/Corrective | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| _none yet_ | - | - | - | - | - | - | - | - | - | - | - | Migration framework configured; no app migrations generated/applied |

## Rules
- Create/update a history entry whenever a migration is generated, reviewed, applied, or corrected.
- Never delete history entries.
- If a migration is corrected before apply, record the correction and the superseded migration.
- If a migration fails, record the failure, impact, and recovery steps.
- For applied migrations, corrections must be forward migrations (new entry) unless an explicitly approved recovery procedure is documented.
