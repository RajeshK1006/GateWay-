# PROJECT_CONTEXT.md

> **Authoritative project handover document for LLM Gateway v1.**
> Last updated: 2026-12-12 10:47 +05:30 (Task 5 gateway request logging implemented, tested, and verified in Neon DEV)
> Maintainer rule: update this file after every completed implementation task. Never invent state. Preserve history.

## Status vocabulary

- **Implemented**: code exists in the repository.
- **Tested**: automated/manual tests or checks were executed.
- **Verified**: implementation was inspected and the relevant check/test result was confirmed (with evidence noted).
- **Pending**: not started / not present.
- **In progress**: partially implemented and not complete.
- **Blocked**: cannot proceed without an external decision/input/fix.

---

## 1. Project overview and objectives

**Project:** LLM Gateway v1 (portfolio project).

**Goal (from `docs/CLAUDE.md` / `docs/brd.md` / `docs/prd.md`):** Build a smaller Helicone-like, OpenAI-compatible LLM gateway with a cost dashboard. A developer should be able to point the official OpenAI SDK at the gateway by changing only `baseURL` and `apiKey`. The gateway should authenticate gateway keys, enforce rate limits and team budgets, forward requests to upstream LLM providers using server-side provider keys, return upstream responses unchanged, and log usage/cost/latency for dashboard visibility.

**Business objective (BRD):** Give a CTO spend visibility by team/user/model, stop overspending before it happens (402 before provider call), enable two-line SDK adoption, and support a Razorpay-upgrade path (planned). Portfolio objective: live demo, clear architecture, end-to-end quality signal.

**Current reality (verified in repo):** the initial Next.js scaffold and a Groq chat-completion forwarding slice exist. Drizzle ORM/Drizzle Kit is configured with a runtime Neon HTTP client (`src/lib/db/index.ts`). `request_logs` was applied to **Neon DEV** and is now written by the gateway: successful requests, validation rejections, provider errors, and network failures each produce one metadata-only row via `after()` from `next/server`; missing/unavailable DB and insert failures never affect the gateway response. Tokens are captured from upstream `usage`; `cost_inr` is `0` until GW-09 adds the models/price table. A repeatable Node built-in integration suite (`test-logging.mjs`) covers all logging scenarios and passed 10/10 on 2026-12-12. No gateway auth, rate limiting, budget enforcement, Redis, dashboard, payments, streaming, or CI test suite is implemented yet.

## 2. Business and product requirements references

| Reference | Location | Notes |
|---|---|---|
| Primary working instructions / technical decisions | `docs/CLAUDE.md` | Present. Contains stack, folder layout, data model, gateway contract, requirement IDs, build order, non-negotiables. |
| BRD (Markdown copy in repo) | `docs/brd.md` | Present. Source states "LLM Gateway v1 — BRD & PRD", pages 1-6 represented. |
| PRD (Markdown copy in repo) | `docs/prd.md` | Present. Source states pages 5-20 represented; includes architecture/data model/code samples/build plan. |
| Combined BRD+PRD PDF requested by task | `docs/LLM Gateway v1 — BRD & PRD.pdf` | **Not found in repository** (verified by file lookup on 2026-12-12). Requirements were cross-checked against `docs/brd.md` and `docs/prd.md`; no PDF-only requirements were invented. |
| Agent rules | `AGENTS.md` | Present; contains Next.js-generated sections + project instructions (project section modified in working tree at time of this update). |

## 3. Technology stack and installed versions

### Installed (from `package.json` / lockfile present)

| Component | Version / status | Evidence |
|---|---|---|
| Next.js | `16.5.1` | `package.json` dependency |
| React | `19.3.1` | `package.json` |
| React DOM | `19.3.1` | `package.json` |
| TypeScript | `^5` (installed via lockfile) | `package.json` devDependency |
| Tailwind CSS | `4.3.3` | `package.json` devDependency |
| @tailwindcss/turbopack | `4.3.3` | `package.json` devDependency |
| ESLint | `^10` | `package.json` devDependency |
| eslint-config-next | `16.5.1` | `package.json` devDependency |
| OpenAI SDK (`openai`) | `^7.72.0` (devDependency) | `package.json`; used by `test.mjs` |
| Node.js (local machine) | `v26.13.1` | `node -v` on 2026-12-12 |
| npm (local machine) | `10.8.1` | `npm -v` on 2026-12-12 |

### Configured in this task (framework only)

- Drizzle ORM (`drizzle-orm@^0.45.4`) + Drizzle Kit (`drizzle-kit@^0.31.11`) installed.
- `drizzle.config.ts` configured (PostgreSQL dialect, `./src/lib/db/schema.ts`, output `./drizzle`, `DATABASE_URL` from env).
- Migration commands configured (`db:generate`, `db:migrate`, `db:status`); **no migration was applied**.

### Planned by docs but NOT installed/implemented

Upstash Redis + `@upstash/ratelimit`, Zod, Vitest, Playwright, GitHub Actions CI, Auth.js/Clerk, Razorpay, shadcn/ui/Recharts (dashboard), Gemini provider integration. No app DB runtime module. `request_logs` is applied in DEV only; QA/UAT/PROD have not been migrated.

## 4. Current architecture and folder structure

### Actual folder structure (verified)

```text
AGENTS.md
PROJECT_CONTEXT.md (this file)
README.md
package.json
package-lock.json
next.config.ts
tsconfig.json
eslint.config.mjs
next-env.d.ts
.env.example                  # placeholders only; not tracked
.env.local                    # exists locally; ignored/untracked (contents not inspected)
docs/
  CLAUDE.md
  brd.md
  prd.md
public/                       # default Next.js SVG assets
scripts/
  verify-db.mjs               # DEV DB connectivity check (SELECT 1)
src/
  app/
    favicon.ico
    globals.css
    layout.tsx
    page.tsx                  # default create-next-app page (unmodified starter)
    api/
      v1/
        chat/
          completions/
            route.ts          # POST forwarding handler + after() logging
  lib/
    db/
      index.ts                # lazy Drizzle/Neon HTTP client (DATABASE_URL)
      schema.ts               # request_logs Drizzle table + indexes
    gateway/
      log.ts                  # metadata-only request_logs writer (never throws)
test.mjs                      # manual local smoke script (OpenAI SDK)
test-logging.mjs              # repeatable Node built-in logging integration suite
```

### Architecture (current implemented slice)

- **Single Next.js App Router app** (`src/app` structure, not `app/`).
- **Gateway endpoint:** `POST /api/v1/chat/completions` implemented as a Route Handler (`src/app/api/v1/chat/completions/route.ts`).
- **Flow implemented:** parse JSON body -> basic structural validation (`model` non-empty string, `messages` non-empty array) -> read `GROQ_API_KEY` from env -> forward request to Groq `https://api.groq.com/openai/v1/chat/completions` via native `fetch` -> return upstream response body/status/content-type passthrough -> schedule one `request_logs` insert with `after()`.
- **Error handling implemented:** invalid JSON / invalid basic shape => 400 OpenAI-style error; missing `GROQ_API_KEY` => 500 OpenAI-style error; fetch/network failure => 502 OpenAI-style error. Every rejected/failed request is also logged with zero tokens and cost.
- **Request logging (GW-08/GW-10, DEV):** `src/lib/gateway/log.ts` writes metadata only (`model`, `provider`, `prompt_tokens`, `completion_tokens`, `cost_inr`, `latency_ms`, `status`, `user_tag`, `feature_tag`). `org_id`, `team_id`, `key_id`, `created_by`, `updated_by` stay `NULL` until auth exists. `cost_inr` is always `0.000000` until GW-09. `after()` is best-effort and `logRequest()` catches all errors, so logging never blocks or fails the response. The optional `GROQ_CHAT_COMPLETIONS_URL` env var exists only as a test override; default behavior is unchanged.
- **Runtime DB client:** `src/lib/db/index.ts` lazily creates a Drizzle client with `drizzle-orm/neon-http` and `@neondatabase/serverless`. A missing/blank `DATABASE_URL` skips logging instead of failing the request.
- **DB connectivity verification (DEV-only):** `scripts/verify-db.mjs` loads `DATABASE_URL` from environment, creates a Neon SQL client (`@neondatabase/serverless`), executes `SELECT 1 AS ok`, and exits non-zero on missing config/unexpected result/error. It prints safe messages only (no connection string/credentials).
- **Migration/schema:** `drizzle.config.ts` uses PostgreSQL dialect, schema `./src/lib/db/schema.ts`, output `./drizzle`, and `dbCredentials.url = process.env.DATABASE_URL ?? ""` (no hardcoded credentials). `request_logs` has 17 columns, 2 secondary indexes, 0 FKs, and is applied in DEV. Governance/docs: `Migration.txt`, `Migrations History/README.md`.
- **Not implemented:** gateway key auth, rate limit, budget check, model registry lookup/routing, real cost calculation, streaming, dashboard, Redis, auth, payments, CI/Playwright/Vitest suites.

### Important structure note (doc/code mismatch)

`docs/CLAUDE.md`/PRD examples show `app/api/...`; actual project uses `src/app/api/...` (`tsconfig` path alias `@/* -> ./src/*`). Future tasks should follow the existing `src/app` layout.

## 5. Features implemented and verified

| Feature | Status | Evidence / verification |
|---|---|---|
| Next.js App Router project scaffold (TS strict, Tailwind, ESLint, src layout) | Implemented, Verified | Files present (`package.json`, `tsconfig.json` strict=true, `src/app/*`). `npm run lint` and `npm run build` passed during this session (2026-12-12). |
| `POST /api/v1/chat/completions` Groq forwarding route (GW-01/GW-06 slice) | Implemented, Tested, Verified | Code inspected in `src/app/api/v1/chat/completions/route.ts`. `npm run lint` and `npm run build` passed on 2026-12-12. The Task 5 suite made a live Groq request through the route and received a normal OpenAI-compatible response; the upstream response body/status/content-type passthrough is preserved. |
| Basic request validation (JSON object, non-empty `model`, non-empty `messages`) | Implemented, Verified by code inspection + build/lint | Code inspected. No dedicated unit tests. |
| OpenAI-style error responses for 400/500/502 local gateway errors | Implemented, Verified by code inspection | `errorResponse()` in route returns `{error:{message,type,code}}`. |
| Upstream response passthrough (status/body/content-type) | Implemented, Verified by code inspection | Route reads `upstream.arrayBuffer()` and returns `new Response(...)` with upstream status and content-type. |
| Manual local test script using OpenAI SDK (`test.mjs`) | Implemented, Verified by code inspection | Uses `openai` SDK with `baseURL: http://localhost:3000/api/v1`; model `openai/gpt-oss-20b`. |
| `.env.example` placeholders for required env var names | Implemented, Verified | File contains `GROQ_API_KEY=` and `DATABASE_URL=` only (no values/secrets); not tracked by git (`.gitignore` uses `.env*`). |
| DEV PostgreSQL connectivity verification script (`scripts/verify-db.mjs`, Neon) | Implemented, Tested, Verified (local) | Uses `@neondatabase/serverless` and `SELECT 1`; `node --env-file=.env.local scripts/verify-db.mjs` passed on 2026-12-12 when local `DATABASE_URL` was configured. No secrets printed. |
| Drizzle migration framework configured (DEV) | Implemented, Verified (config/commands) | `drizzle-orm` + `drizzle-kit` installed; `drizzle.config.ts` + empty `src/lib/db/schema.ts` + `Migration.txt` + `Migrations History/README.md` created; `db:generate/db:migrate/db:status` scripts added. `npm run db:generate -- --name should_not_create` reported `0 tables` / no schema changes (no migration created). `db:migrate`/`db:status` not executed. |
| `request_logs` Drizzle schema + migration `0000_request_logs` | Implemented, Generated, Reviewed, Applied to DEV, Verified | `src/lib/db/schema.ts` defines 17 columns + 2 indexes; `drizzle/0000_request_logs.sql` + `drizzle/meta/0000_snapshot.json` + `_journal.json` generated. Audit columns `created_by`/`updated_by` are `bigint` user IDs. Applied to Neon DEV on 2026-12-12 via `npm run db:migrate`; read-only catalog verification confirmed 17 columns with approved types/defaults, all non-PK columns nullable, `bigint` identity PK, exactly 2 secondary indexes, 0 FKs, and 1 applied row in `drizzle.__drizzle_migrations` (`created_at=1797049855129`). |
| GW-08 gateway request logging (success, rejections, failures) | Implemented, Tested, Verified in DEV | `src/app/api/v1/chat/completions/route.ts` schedules one `after()` insert per request; `src/lib/gateway/log.ts` writes metadata only and never throws; `src/lib/db/index.ts` lazily creates the Drizzle/Neon client. `npm run test:logging` passed 10/10: live Groq success, invalid JSON, invalid body, missing usage, provider 503, network failure, tags, privacy, missing DB, and insert failure. Read-only SQL confirmed the expected 8 rows; missing-DB and insert-failure cases wrote 0 rows. |
| GW-10 `x-gw-user` / `x-gw-feature` tags | Implemented, Tested, Verified | Route normalizes both headers and stores them as `user_tag` / `feature_tag`. The tags test confirmed exact stored values; missing headers remain `NULL`. |
| Repeatable logging integration test (`test-logging.mjs`) | Implemented, Tested, Verified | Uses Node's built-in `node:test` runner, spawns isolated `next dev` servers, a local stub provider, and read-only Neon queries. Documented command: `npm run test:logging`. No testing dependency added. |

## 6. Features implemented but not yet verified

| Feature | Status | Why not fully verified |
|---|---|---|
| Vercel deployment (Week 1 Task 1 includes push/deploy) | Pending / unknown | No Vercel config/evidence in repo except `.vercel` ignore rule; git has no remote configured in this workspace and no deployment record. |

## 7. Features currently in progress

- None. (Last completed task: Task 5 gateway request logging; docs updated in this same task.)

## 8. Features not yet implemented

### Gateway (from CLAUDE/PRD)
- **GW-02** Gateway key auth (`gw_live_...`, hash lookup). **Pending.**
- **GW-03** Per-key rate limit (Redis). **Pending.**
- **GW-04** Team monthly budget enforcement (402 before provider). **Pending.**
- **GW-05** Model lookup/routing via `models` table. **Pending.**
- **GW-07** Streaming (`stream: true`) with usage capture. **Pending.**
- **GW-09** Cost calculation in INR. **Pending** (Task 5 logs the approved `0` default until the `models` price table exists).
- Full Zod request validation / 1MB body limit / robust error mapping for all contract cases. **Pending.**

### Auth/access/dashboard/payments/data
- **AU-01/TM-01/KY-01/RB-01** auth, teams/budgets, key management, role access. **Pending.**
- **DB-01/DB-02** dashboard KPIs/charts/log table. **Pending.**
- **PY-01** Razorpay plans/webhook. **Pending.**
- **SD-01** seed script. **Pending.**

### Infrastructure/quality
- App-integrated Neon Postgres client/module. **Implemented (`src/lib/db/index.ts`).**
- First application schema migration (`request_logs`). **Applied to DEV and verified.**
- `request_logs` table + DB request logging. **Implemented, tested, and verified in DEV.**
- Upstash Redis. **Pending.**
- Vitest/Playwright/GitHub Actions. **Pending** (a Node built-in integration suite exists; it is not yet wired into CI).
- `/logs` page and all dashboard pages. **Pending.**

## 9. Chronological implementation history

| Date (evidence) | Change | Status | Evidence |
|---|---|---|---|
| 2026-12-11 | Initial Next.js app created from Create Next App (scaffold, docs/rules baseline). | Implemented, Verified | Git commit `8e63653` (`Initial commit from Create Next App`) |
| 2026-12-11 23:47:54 +0530 | Week 1 Task 2 slice: added Groq forwarding route, `test.mjs`, `.env.example` placeholder, `openai` devDependency; added docs copies (`docs/CLAUDE.md`, `docs/brd.md`, `docs/prd.md`). | Implemented, Verified (code+git) | Git commit `41f8367` (`feat(GW-01): add Groq chat completion forwarding`) |
| 2026-12-11 (session, reported) | Fixed `test.mjs` model from retired `llama-3.1-8b-instant` to `openai/gpt-oss-20b`; lint/build reported passing; user reported local E2E success. | Implemented/Fixed (model change in repo), E2E reported-not-reindependently-run | Current `test.mjs` uses `openai/gpt-oss-20b`; commit contains final file state. Prior lint/build/E2E reported in conversation; lint/build re-run by agent on 2026-12-12. |
| 2026-12-12 | Created `PROJECT_CONTEXT.md` and updated `AGENTS.md` with permanent maintenance rule. | Implemented, Verified, Committed (local) | Commit `08af190` (`docs: add project context handover`). |
| 2026-12-12 | DEV DB connectivity verification (Neon) configured. | Implemented, Tested, Verified (local) | Added `@neondatabase/serverless` dependency; added `DATABASE_URL=` placeholder to `.env.example`; created `scripts/verify-db.mjs` (`SELECT 1`). Verification: `node --env-file=.env.local scripts/verify-db.mjs` passed; `npm run lint` passed; `npm run build` passed. No Drizzle/tables/migrations; no app route/UI changes. |
| 2026-12-12 | Drizzle migration framework configured (DEV). | Implemented, Verified (config/commands), Not applied | Added `drizzle-orm@^0.45.4` and `drizzle-kit@^0.31.11`; created `drizzle.config.ts` (PostgreSQL + Neon/`DATABASE_URL` env), `src/lib/db/schema.ts` (empty placeholder, no tables), `Migration.txt`, `Migrations History/README.md`; added `db:generate/db:migrate/db:status` scripts. Verified `npm run db:generate -- --name should_not_create` => `0 tables` / no schema changes (no migration created). Did **not** run `db:migrate`/`db:status` against DB. Lint/build passed. No app schema migration generated/applied. |
| 2026-12-12 | Permanent DB schema rules documented. | Implemented (documentation), Pending review | Added permanent DB schema rules to `AGENTS.md`, `docs/CLAUDE.md`, and `Migration.txt`, stating they apply to every table in every environment (not only `request_logs`) and must be checked during migration planning/review; recorded here. No schema/migration/db changes. |
| 2026-12-12 | Audit user-ID columns corrected before first apply; permanent rule added. | Implemented, Verified (schema + generated SQL + read-only DB check), Not applied | `request_logs` schema/migration existed unapplied in the working tree with `text` audit columns. Changed `created_by`/`updated_by` in `src/lib/db/schema.ts` to `bigint` user IDs, deleted the unapplied untracked `drizzle/` output, and regenerated `0000_request_logs.sql` + metadata. Added the permanent user-ID rule to `AGENTS.md`, `docs/CLAUDE.md`, and `Migration.txt`. Read-only DB check: `public.request_logs` absent, `drizzle.__drizzle_migrations` absent. `npm run lint`, `drizzle-kit check`, and `npm run build` passed. No migration applied. |
| 2026-12-12 | Phase 2: user approved `request_logs` design; schema + first migration re-verified. | Verified (schema, generated SQL, metadata, read-only DB state), Not applied | Confirmed 17 columns, `bigint` identity PK, all non-PK columns nullable, approved defaults, exactly 2 indexes, 0 FKs, no `error_code`. `drizzle-kit generate` reported no schema changes; `drizzle-kit check` passed; lint/build passed; read-only DB check still shows no `request_logs` table and no applied migrations. Awaiting explicit approval to apply `0000_request_logs` to DEV. |
| 2026-12-12 10:16 +05:30 | Phase 3: applied `0000_request_logs` to Neon DEV and verified. | Implemented, Tested, Applied to DEV, Verified | Pre-flight identified the Neon target (project/branch/endpoint) and the user confirmed it as DEV; no credentials printed. Ran `npm run db:migrate` (Drizzle Kit, no `push`, no manual DDL) — migrations applied successfully. Read-only catalog verification confirmed: only `request_logs` in `public`; 17 columns with approved types; all non-PK columns nullable; `id` is `bigint` PK `GENERATED ALWAYS AS IDENTITY`; defaults `0`, `0`, `'0'::numeric`, `now()`, `now()`; exactly 2 secondary indexes with `created_at DESC NULLS LAST`; 0 FKs; `drizzle.__drizzle_migrations` has 1 applied row (`created_at=1797049855129`, matching the journal). All checks true. |
| 2026-12-12 10:47 +05:30 | Task 5: gateway request logging (GW-08/GW-10) implemented and verified. | Implemented, Tested, Verified in DEV | Added lazy Drizzle/Neon client (`src/lib/db/index.ts`) and metadata-only `logRequest()` (`src/lib/gateway/log.ts`); instrumented the route to schedule exactly one `after()` insert per request for success and failure paths, preserving the OpenAI-compatible passthrough. Token usage is parsed from upstream JSON; missing usage defaults to 0; `cost_inr` is `0` (GW-09 deferred). Added `test-logging.mjs` + `test:logging` script using Node's built-in test runner. `npm run lint` and `npm run build` passed; `npm run test:logging` passed 10/10. Read-only SQL: 8 expected rows, 17 columns, no content columns; missing-DB and insert-failure cases wrote 0 rows; gateway responses unaffected. No schema change/migration; no dependencies added; no commit/push. |

## 10. Bugs encountered, root causes and fixes

| Bug / issue | Root cause | Fix | Verification | Status |
|---|---|---|---|---|
| Local gateway test returned HTTP 404 from provider during manual test (reported by user) | `test.mjs` used retired Groq model `llama-3.1-8b-instant`. | Changed model to `openai/gpt-oss-20b` in `test.mjs`. | Code now shows `openai/gpt-oss-20b`. `npm run lint` + `npm run build` passed on 2026-12-12. User previously reported local E2E success after fix (not rerun this session). | Fixed, partially verified |
| `.env.example` was found containing a non-empty placeholder value before commit (safety check) | Unsafe/nonstandard placeholder content. | Replaced with `GROQ_API_KEY=` (empty placeholder) and kept file untracked. | File content verified; `git check-ignore .env.example` confirms ignored; not in commit. | Fixed, Verified |

## 11. Important technical decisions and their reasoning

| Decision | Reasoning | Evidence |
|---|---|---|
| Permanent DB schema rules adopted (2026-12-12) | User-approved rules apply to every table in every environment, not only `request_logs`: nullable-by-default columns (except PK NOT NULL); mandatory `created_by/created_at/updated_by/updated_at` audit columns on every table; no ordinary-column NOT NULL without explicit approval; mandatory PKs; minimal initial indexes (add only when justified by real queries/perf); FKs only to existing tables; account for Postgres indexing behavior (PK/unique indexed, FK not auto-indexed); Postgres has no SQL Server-style permanently maintained clustered index (`CLUSTER` is one-time/manual reorder). Check these rules during migration planning and review. | `AGENTS.md`, `docs/CLAUDE.md`, `Migration.txt` |
| `created_by`/`updated_by` store a `bigint` user ID, not text (2026-12-12) | User decision: audit columns must hold the user ID for a standard, joinable/relational design. `bigint` was chosen to match the future `users.id`. A real FK to `users.id` is deferred until the `users` table exists (rule: FKs only to existing tables); until then the columns use the same `bigint` type without an FK. | `AGENTS.md`, `docs/CLAUDE.md`, `Migration.txt`, `src/lib/db/schema.ts`, `drizzle/0000_request_logs.sql` |
| Use Next.js App Router Route Handler for gateway endpoint | Matches project stack and PRD/CLAUDE design; natural place for `POST /api/v1/chat/completions`. | `src/app/api/v1/chat/completions/route.ts` |
| Use native `fetch` for upstream Groq call | Simple, no extra dependency; sufficient for forwarding slice. | Route implementation |
| Passthrough upstream response using `arrayBuffer()` + `new Response()` preserving status/content-type | Meets "return upstream response unchanged" more strictly than JSON re-serialization. | Route implementation |
| Keep gateway OpenAI-error shape for local validation/config/network failures | Consistent client-facing contract; avoids leaking internals/secrets. | `errorResponse()` helper |
| Install `openai` as devDependency | Only needed for local `test.mjs` script currently. | `package.json` |
| Keep `.env.example` placeholder-only and ignored by existing `.env*` rule | Prevent secret leaks; avoid tracking local env templates with sensitive values. | `.env.example`, `.gitignore` |
| Do not implement auth/logging/DB/Redis/rate limit/budget yet | Explicit scope constraint: one small verifiable slice (Week 1 Task 2). | Commit/code scope |
| Use `@neondatabase/serverless` for DEV DB connectivity check | Approved by user; Neon-aligned driver; minimal way to verify `DATABASE_URL` connectivity without introducing Drizzle/schema/migrations in this task. | `package.json`, `scripts/verify-db.mjs` |
| Use `drizzle-orm/neon-http` + Drizzle Kit with PostgreSQL dialect | Matches approved stack and existing Neon serverless driver; suitable for Next.js/serverless; keeps migration config explicit (`drizzle.config.ts` reads `DATABASE_URL` from env). | `drizzle.config.ts`, `package.json` |
| No `drizzle-kit push`; generate/review/apply only | Enforces reviewed SQL migration workflow and safer promotion across environments. | `Migration.txt`, npm scripts |
| Empty `src/lib/db/schema.ts` placeholder initially (superseded) | Allowed framework setup before app schema existed; it now defines `request_logs`, and no further placeholder change is expected. | `src/lib/db/schema.ts` |
| Use `after()` for logging, not awaited request-path work (2026-12-12) | Next.js 16 `after()` runs after the response is sent, so the user never waits on Postgres. It is best-effort, which is acceptable for v1 analytics logging. | `src/app/api/v1/chat/completions/route.ts`, installed Next.js `after.md` |
| Make logging defensive: lazy DB client, missing env skip, catch-all insert (2026-12-12) | A logging failure must never fail or change the gateway response. Lazy creation also means the route can run without `DATABASE_URL`. | `src/lib/db/index.ts`, `src/lib/gateway/log.ts` |
| Store `cost_inr = 0` in Task 5 (2026-12-12) | No `models`/price table exists and the user chose Option A; inventing prices would violate the requirements. GW-09 will replace the placeholder. | `src/lib/gateway/log.ts` |
| Log metadata only; keep `org_id`/`team_id`/`key_id` NULL until auth (2026-12-12) | No key resolution exists yet; inventing customer identifiers would corrupt tenant data. Prompt/response/headers/secrets/IPs are never stored. | Route + `log.ts` |
| Node built-in `node:test` for the repeatable integration suite (2026-12-12) | Avoids adding a testing dependency, matches the user's preference, and still exercises the real route, `after()`, Neon DEV, and failure paths. | `test-logging.mjs`, `package.json` |

## 12. Files created, modified and deleted

### Git-committed (current `master` history)

**Commit `8e63653` (Initial commit from Create Next App)**
- Created: `.gitignore`, `AGENTS.md`, `README.md`, `eslint.config.mjs`, `next.config.ts`, `package-lock.json`, `package.json`, `public/*`, `src/app/favicon.ico`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `tsconfig.json`.

**Commit `41f8367` (feat GW-01)**
- Created: `docs/CLAUDE.md`, `docs/brd.md`, `docs/prd.md`, `src/app/api/v1/chat/completions/route.ts`, `test.mjs`.
- Modified: `package.json`, `package-lock.json`.

**Commit `08af190` (docs: add project context handover)**
- Created: `PROJECT_CONTEXT.md`; modified `AGENTS.md`.

**Commit `29dea06` (chore(db): add dev postgres connectivity check)**
- Created: `scripts/verify-db.mjs`; modified `package.json`, `package-lock.json`, `.env.example`.

**Commit `015fd2f` (chore(db): configure drizzle migration framework)**
- Created: `drizzle.config.ts`, `src/lib/db/schema.ts`, `Migration.txt`, `Migrations History/README.md`; modified `package.json`, `package-lock.json`.

**Commit `62dbd9c` (feat(db): add request_logs table and bigint audit user-ID rules (GW-08))**
- Created: `drizzle/0000_request_logs.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0000_snapshot.json`.
- Modified: `AGENTS.md`, `Migration.txt`, `Migrations History/README.md`, `PROJECT_CONTEXT.md`, `docs/CLAUDE.md`, `src/lib/db/schema.ts`.

### Working tree (uncommitted, current)

- Created: `src/lib/db/index.ts`, `src/lib/gateway/log.ts`, `test-logging.mjs`.
- Modified: `package.json`, `src/app/api/v1/chat/completions/route.ts`, `PROJECT_CONTEXT.md`.
- Deleted: none.
- Exists locally but untracked/ignored: `.env.local` (ignored; contains local secret value, not inspected/recorded). `.env.example` remains ignored by `.env*` and is not tracked.
- No schema file or migration was modified in Task 5.

## 13. Dependencies added, removed or upgraded

| Change | Package | Version | Why | Evidence |
|---|---|---|---|---|
| Added (devDependency) | `openai` | `^7.72.0` | Local test script (`test.mjs`) uses official OpenAI SDK. | `package.json`, commit `41f8367` |
| Added (dependency) | `@neondatabase/serverless` | `^1.2.2` | DEV Neon PostgreSQL connectivity verification script (`SELECT 1`) with Neon-aligned driver; approved by user. | `package.json`, `package-lock.json`, `scripts/verify-db.mjs` |
| Added (dependency) | `drizzle-orm` | `^0.45.4` | Runtime ORM/query layer per approved stack; required for Drizzle schema/migrations framework. | `package.json`, `package-lock.json` |
| Added (devDependency) | `drizzle-kit` | `^0.31.11` | Migration generation/status/apply CLI tooling (dev-time). | `package.json`, `package-lock.json` |

No other dependency additions/removals/upgrades were made. **Task 5 added no dependencies**: the runtime DB client reuses `drizzle-orm` + `@neondatabase/serverless`, and the test suite uses Node's built-in `node:test`. (npm install emitted peer-dependency warnings from existing eslint ecosystem; npm reported 4 moderate vulnerabilities during drizzle-kit install — not remediated in this task.)

## 14. Required environment variables (names and purposes only)

| Variable | Purpose | Where used | Required now | Secret? |
|---|---|---|---|---|
| `GROQ_API_KEY` | Server-side Groq provider API key used to forward chat completion requests upstream. | `src/app/api/v1/chat/completions/route.ts` (`process.env.GROQ_API_KEY`) | Yes, for gateway forwarding to Groq | Yes |
| `DATABASE_URL` | PostgreSQL (Neon DEV) connection string used by the runtime Drizzle client to write `request_logs`, by the connectivity script, and by Drizzle Kit migrations. Missing/blank values skip runtime logging safely. | `src/lib/db/index.ts`; `scripts/verify-db.mjs`; `drizzle.config.ts`; `.env.example` placeholder | Yes, for request logging and DEV DB work | Yes |
| `GROQ_CHAT_COMPLETIONS_URL` | Optional test-only override for the upstream chat-completions URL. Defaults to the real Groq endpoint when unset; used by `test-logging.mjs` to run deterministic stub/network-failure scenarios. | `src/app/api/v1/chat/completions/route.ts` | No (optional) | No |
| `GATEWAY_API_KEY` | Client-side key value passed to OpenAI SDK in local test script; gateway currently does not validate it. Default fallback in script is a non-secret local placeholder. | `test.mjs` (`process.env.GATEWAY_API_KEY ?? "local-test-key"`) | No (optional local override) | No (test placeholder) |

**Migration command env note:** `db:generate` currently reads `drizzle.config.ts` which requires `DATABASE_URL` to be present in the process environment for Drizzle config evaluation. `db:migrate`/`db:status` also require target-environment `DATABASE_URL`. `0000_request_logs` was applied to DEV; QA/UAT/PROD remain unmigrated.

**Not present / not implemented yet (from docs, future):** `USD_TO_INR`, Redis/Auth/Razorpay-related env vars, etc. Do not assume names/values beyond what code/templates currently reference.

## 15. Tests executed and their actual results

| Date | Command / test | Result | Notes |
|---|---|---|---|
| 2026-12-12 (this session) | `npm run lint` | **PASS** | Exited successfully (`eslint` completed with no reported errors). |
| 2026-12-12 (this session) | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack) production build completed; routes included `ƒ /api/v1/chat/completions` (dynamic) and static `/` pages. |
| 2026-12-12 (this session) | `git status --short --branch` / `git log --oneline -n 10` | **Observed** | Confirmed clean-before-doc-task history (`41f8367`, `8e63653`) and current modified/untracked doc files during this task. |
| 2026-12-12 (this session) | `git check-ignore -v .env.local` / `.env.example` | **PASS (ignored)** | Both matched `.gitignore` `.env*` rule; neither tracked. |
| 2026-12-12 (this session) | `node --env-file=.env.local scripts/verify-db.mjs` | **PASS** | Output: `Database connectivity check passed (SELECT 1).` Confirms local `DATABASE_URL` connectivity/query worked; no secret printed. |
| 2026-12-12 (this session) | `npm run lint` (after DB connectivity task changes) | **PASS** | Exited successfully. |
| 2026-12-12 (this session) | `npm run build` (after DB connectivity task changes) | **PASS** | Next.js 16.5.1 (Turbopack) build completed successfully; same route set. |
| Previously reported in conversation (not rerun this session) | `npm run dev` + `node test.mjs` (local E2E against Groq through gateway) | **Reported PASS by user** | Not independently re-verified in this session. Required real local `GROQ_API_KEY` and external Groq availability. |
| Previously reported in conversation (same slice) | `npm run lint` / `npm run build` after model fix | **Reported PASS** | Reconfirmed by agent on 2026-12-12. |
| 2026-12-12 (this session) | Read-only DB state check (`to_regclass` for `public.request_logs` and `drizzle.__drizzle_migrations`) | **PASS (informational)** | Output: `request_logs table: absent`; `drizzle migrations table: not found/unreadable` (i.e. no migration applied). No writes, no secrets printed. |
| 2026-12-12 (this session) | `node --env-file=.env.local ./node_modules/drizzle-kit/bin.cjs generate --config=drizzle.config.ts --name request_logs` | **PASS** | Reported `1 tables`, `request_logs 17 columns 2 indexes 0 fks`, generated `drizzle/0000_request_logs.sql`. |
| 2026-12-12 (this session) | `node --env-file=.env.local ./node_modules/drizzle-kit/bin.cjs check --config=drizzle.config.ts` | **PASS** | Output: `Everything's fine 🐶🔥`. |
| 2026-12-12 (this session) | `npm run lint` (after audit-column change) | **PASS** | Exited successfully with no reported errors. |
| 2026-12-12 (this session) | `npm run build` (after audit-column change) | **PASS** | Next.js 16.5.1 (Turbopack) build completed; same route set (`/`, `/_not-found`, `ƒ /api/v1/chat/completions`). |
| 2026-12-12 10:14 +05:30 | Phase 3 pre-flight: safe `DATABASE_URL` inspection + Neon read-only catalog settings | **PASS (identified, user-confirmed DEV)** | Printed no credentials. Identified Neon project/branch/endpoint and database `neondb`, `public` tables = 0. Because the URL had no environment label, migration was paused and the user explicitly confirmed the target as DEV. |
| 2026-12-12 10:16 +05:30 | `npm run db:migrate` against confirmed DEV | **PASS** | `drizzle-kit migrate` applied `0000_request_logs`; output `migrations applied successfully!`. No `push`, no manual DDL. Informational warning only: `@neondatabase/serverless` websocket note. |
| 2026-12-12 10:16 +05:30 | Read-only post-migration catalog verification | **PASS** | Only `request_logs` in `public`; 17 columns; all non-PK nullable; `bigint` identity PK; approved defaults; exactly 2 secondary indexes; 0 FKs; 1 applied Drizzle migration row with `created_at=1797049855129` matching the journal. All boolean checks true. |
| 2026-12-12 10:47 +05:30 | `npm run lint` (Task 5 logging) | **PASS** | `eslint` exited successfully with no reported errors. |
| 2026-12-12 10:47 +05:30 | `npm run build` (Task 5 logging) | **PASS** | Next.js 16.5.1 (Turbopack) production build succeeded; `ƒ /api/v1/chat/completions` remains dynamic. |
| 2026-12-12 10:47 +05:30 | `npm run test:logging` (Task 5) | **PASS — 10/10** | `node --env-file=.env.local --test test-logging.mjs`: 10 tests, 4 suites, 10 pass, 0 fail, 0 skipped. Covers live Groq success, invalid JSON, invalid body, missing usage, provider 503, network failure, tags, privacy, missing DB, and insert failure. |
| 2026-12-12 10:47 +05:30 | Read-only Neon DEV verification of logged rows | **PASS (informational)** | 17 columns; no prompt/response/content/authorization/api_key/ip columns; 8 expected `gw-test-%` rows with `cost_inr = 0`; missing-DB and insert-failure cases wrote 0 rows. No secrets printed. |

**Automated suite available:** `npm run test:logging` (Node built-in `node:test`) runs `test-logging.mjs`. It requires `.env.local` with `DATABASE_URL` and `GROQ_API_KEY`; it spawns isolated `next dev` servers and uses a local stub provider for deterministic failure cases. Last run on 2026-12-12: 10 tests, 10 pass, 0 fail. Vitest/Playwright/CI are still absent.

## 16. Known issues and limitations

- No gateway authentication/rate limiting/budget enforcement/costing yet (major PRD requirements pending). Request logging exists for the current unauthenticated slice.
- Gateway currently accepts any non-empty `model` and forwards it to Groq only (no model registry, no Gemini routing).
- No streaming support.
- Runtime logging uses a lazy Neon HTTP Drizzle client (`src/lib/db/index.ts`). `request_logs` is applied in DEV; QA/UAT/PROD have not been migrated. Logging is best-effort via `after()`, so a log row may be dropped if the process stops immediately after the response, and `cost_inr` is always `0` until GW-09.
- No Redis integration.
- No dashboard/UI beyond default Next.js starter page.
- Only the logging integration suite exists; no unit tests, Playwright E2E, or CI workflow yet.
- `test.mjs` is a manual script, not a CI test; it depends on local server + real Groq key + network.
- `.env.local` exists locally (ignored) and now contains a local `DATABASE_URL` entry (presence only observed; value not inspected/recorded). Real key validity for Groq/DB depends on local config.
- `docs/LLM Gateway v1 — BRD & PRD.pdf` requested by handover instructions is missing; repo has `docs/brd.md` and `docs/prd.md` instead.
- Repo has no configured git remote in this workspace (push/deploy not evidenced).
- Build emits a lockfile-root warning due to detected parent lockfile; not addressed (not part of this task).

## 17. Exact next recommended development task

**Next task (Week 1, task 5 per `docs/CLAUDE.md`):** Build the `/logs` dashboard page that reads `request_logs` and shows a table of model, provider, tokens, cost, latency, status, user tag, feature tag, and timestamp.

Before implementing: ask for approval to add shadcn/ui (and the specific table components) because `docs/CLAUDE.md` requires approval before adding libraries; reuse the existing Drizzle client and keep reads server-side. Do not change the gateway response contract or the `request_logs` schema in that task. Alternative Week 1 task 6 (`models` table + GW-09 real cost) can be done first if pricing is available.

## 18. NEXT AGENT INSTRUCTIONS

The next agent must:

1. Read `PROJECT_CONTEXT.md` first.
2. Read `docs/CLAUDE.md` for development rules.
3. Consult `docs/LLM Gateway v1 — BRD & PRD.pdf` for product requirements. If it is missing (currently missing in this repo), use `docs/brd.md` and `docs/prd.md` and report the limitation; do not invent requirements.
4. Read `AGENTS.md` and follow its instructions.
5. Inspect actual source code before making assumptions.
6. Continue from the recorded current state.
7. Avoid reimplementing existing functionality.
8. Avoid repeating completed tasks.
9. Update `PROJECT_CONTEXT.md` after completing the next implementation task.

Also follow the permanent rule: **PROJECT_CONTEXT.md is the authoritative project handover document. Read it before starting work and update it after every completed implementation task, recording verified changes, tests, limitations and the next recommended task. Preserve chronological history and never invent project state.**
