# PROJECT_CONTEXT.md

> **Authoritative project handover document for LLM Gateway v1.**
> Last updated: 2026-12-12 (local workspace inspection; DEV DB connectivity verification added)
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

**Current reality (verified in repo):** the initial Next.js scaffold and a minimal Groq chat-completion forwarding slice exist. A minimal DEV-only Neon PostgreSQL connectivity verification script (`scripts/verify-db.mjs`, uses `@neondatabase/serverless`, runs `SELECT 1`) exists and passed locally when `DATABASE_URL` was configured. Drizzle ORM/Drizzle Kit migration framework is now configured (Neon HTTP adapter, `drizzle.config.ts`, empty schema placeholder, migration commands, governance docs). No application DB tables/schema migrations have been generated or applied, and no request logging, auth, rate limiting, budget enforcement, Redis, dashboard data, payments, or real automated tests are implemented yet.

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

Upstash Redis + `@upstash/ratelimit`, Zod, Vitest, Playwright, GitHub Actions CI, Auth.js/Clerk, Razorpay, shadcn/ui/Recharts (dashboard), Gemini provider integration. No app DB runtime module, no application schema tables, no generated/applied application migrations yet.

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
            route.ts          # POST forwarding handler
test.mjs                      # manual local smoke script (OpenAI SDK)
```

### Architecture (current implemented slice)

- **Single Next.js App Router app** (`src/app` structure, not `app/`).
- **Gateway endpoint:** `POST /api/v1/chat/completions` implemented as a Route Handler (`src/app/api/v1/chat/completions/route.ts`).
- **Flow implemented:** parse JSON body -> basic structural validation (`model` non-empty string, `messages` non-empty array) -> read `GROQ_API_KEY` from env -> forward request to Groq `https://api.groq.com/openai/v1/chat/completions` via native `fetch` -> return upstream response body/status/content-type passthrough.
- **Error handling implemented:** invalid JSON / invalid basic shape => 400 OpenAI-style error; missing `GROQ_API_KEY` => 500 OpenAI-style error; fetch/network failure => 502 OpenAI-style error.
- **DB connectivity verification (DEV-only):** `scripts/verify-db.mjs` loads `DATABASE_URL` from environment, creates a Neon SQL client (`@neondatabase/serverless`), executes `SELECT 1 AS ok`, and exits non-zero on missing config/unexpected result/error. It prints safe messages only (no connection string/credentials).
- **Migration framework (DEV/framework only):** `drizzle.config.ts` uses `defineConfig` with PostgreSQL dialect, schema `./src/lib/db/schema.ts`, output `./drizzle`, and `dbCredentials.url = process.env.DATABASE_URL ?? ""` (no hardcoded credentials). `src/lib/db/schema.ts` is an empty placeholder (exports no tables). Governance/docs: `Migration.txt`, `Migrations History/README.md`.
- **Not implemented:** gateway key auth, rate limit, budget check, model registry lookup/routing, request logging, cost calc, tags, streaming, dashboard, app DB runtime integration, application tables/migrations (including `request_logs`), Redis, auth, payments.

### Important structure note (doc/code mismatch)

`docs/CLAUDE.md`/PRD examples show `app/api/...`; actual project uses `src/app/api/...` (`tsconfig` path alias `@/* -> ./src/*`). Future tasks should follow the existing `src/app` layout.

## 5. Features implemented and verified

| Feature | Status | Evidence / verification |
|---|---|---|
| Next.js App Router project scaffold (TS strict, Tailwind, ESLint, src layout) | Implemented, Verified | Files present (`package.json`, `tsconfig.json` strict=true, `src/app/*`). `npm run lint` and `npm run build` passed during this session (2026-12-12). |
| `POST /api/v1/chat/completions` Groq forwarding route (minimal GW-01/GW-06 slice) | Implemented, Tested (static checks), Partially verified | Code inspected in `src/app/api/v1/chat/completions/route.ts`. `npm run lint` and `npm run build` passed on 2026-12-12; build listed `ƒ /api/v1/chat/completions` as dynamic route. No automated runtime test in repo; local manual E2E was previously reported by user (see section 6/15). |
| Basic request validation (JSON object, non-empty `model`, non-empty `messages`) | Implemented, Verified by code inspection + build/lint | Code inspected. No dedicated unit tests. |
| OpenAI-style error responses for 400/500/502 local gateway errors | Implemented, Verified by code inspection | `errorResponse()` in route returns `{error:{message,type,code}}`. |
| Upstream response passthrough (status/body/content-type) | Implemented, Verified by code inspection | Route reads `upstream.arrayBuffer()` and returns `new Response(...)` with upstream status and content-type. |
| Manual local test script using OpenAI SDK (`test.mjs`) | Implemented, Verified by code inspection | Uses `openai` SDK with `baseURL: http://localhost:3000/api/v1`; model `openai/gpt-oss-20b`. |
| `.env.example` placeholders for required env var names | Implemented, Verified | File contains `GROQ_API_KEY=` and `DATABASE_URL=` only (no values/secrets); not tracked by git (`.gitignore` uses `.env*`). |
| DEV PostgreSQL connectivity verification script (`scripts/verify-db.mjs`, Neon) | Implemented, Tested, Verified (local) | Uses `@neondatabase/serverless` and `SELECT 1`; `node --env-file=.env.local scripts/verify-db.mjs` passed on 2026-12-12 when local `DATABASE_URL` was configured. No secrets printed. |
| Drizzle migration framework configured (DEV) | Implemented, Verified (config/commands) | `drizzle-orm` + `drizzle-kit` installed; `drizzle.config.ts` + empty `src/lib/db/schema.ts` + `Migration.txt` + `Migrations History/README.md` created; `db:generate/db:migrate/db:status` scripts added. `npm run db:generate -- --name should_not_create` reported `0 tables` / no schema changes (no migration created). `db:migrate`/`db:status` not executed. |

## 6. Features implemented but not yet verified

| Feature | Status | Why not fully verified |
|---|---|---|
| End-to-end local gateway call to Groq returning assistant response | Implemented (route+script), Previously reported by user (not independently re-run in this session) | User reported local E2E success after model fix. I did not run `npm run dev` + `node test.mjs` in this session and no captured test artifact/log is stored in repo. Requires local `.env.local` real `GROQ_API_KEY` and network access to Groq. |
| Local dev server startup (`npm run dev`) | Implemented capability (Next.js scripts), Previously reported by user | Not re-run/recorded in this session. |
| Vercel deployment (Week 1 Task 1 includes push/deploy) | Pending / unknown | No Vercel config/evidence in repo except `.vercel` ignore rule; git has no remote configured in this workspace and no deployment record. |

## 7. Features currently in progress

- None. (Last completed task: Drizzle migration framework setup; docs updated in this same task.)

## 8. Features not yet implemented

### Gateway (from CLAUDE/PRD)
- **GW-02** Gateway key auth (`gw_live_...`, hash lookup). **Pending.**
- **GW-03** Per-key rate limit (Redis). **Pending.**
- **GW-04** Team monthly budget enforcement (402 before provider). **Pending.**
- **GW-05** Model lookup/routing via `models` table. **Pending.**
- **GW-07** Streaming (`stream: true`) with usage capture. **Pending.**
- **GW-08** Request logging (Postgres, after response, including rejected requests). **Pending.**
- **GW-09** Cost calculation in INR. **Pending.**
- **GW-10** `x-gw-user` / `x-gw-feature` tags. **Pending.**
- Full Zod request validation / 1MB body limit / robust error mapping for all contract cases. **Pending.**

### Auth/access/dashboard/payments/data
- **AU-01/TM-01/KY-01/RB-01** auth, teams/budgets, key management, role access. **Pending.**
- **DB-01/DB-02** dashboard KPIs/charts/log table. **Pending.**
- **PY-01** Razorpay plans/webhook. **Pending.**
- **SD-01** seed script. **Pending.**

### Infrastructure/quality
- App-integrated Neon Postgres client/module. **Pending.**
- First application schema migration (`request_logs`). **Pending (next task).**
- `request_logs` table / DB logging. **Pending.**
- Upstash Redis. **Pending.**
- Vitest/Playwright/GitHub Actions. **Pending.**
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

## 10. Bugs encountered, root causes and fixes

| Bug / issue | Root cause | Fix | Verification | Status |
|---|---|---|---|---|
| Local gateway test returned HTTP 404 from provider during manual test (reported by user) | `test.mjs` used retired Groq model `llama-3.1-8b-instant`. | Changed model to `openai/gpt-oss-20b` in `test.mjs`. | Code now shows `openai/gpt-oss-20b`. `npm run lint` + `npm run build` passed on 2026-12-12. User previously reported local E2E success after fix (not rerun this session). | Fixed, partially verified |
| `.env.example` was found containing a non-empty placeholder value before commit (safety check) | Unsafe/nonstandard placeholder content. | Replaced with `GROQ_API_KEY=` (empty placeholder) and kept file untracked. | File content verified; `git check-ignore .env.example` confirms ignored; not in commit. | Fixed, Verified |

## 11. Important technical decisions and their reasoning

| Decision | Reasoning | Evidence |
|---|---|---|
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
| Empty `src/lib/db/schema.ts` placeholder (no tables) | Allows framework setup without creating app schema/migrations yet; real schema will be added in next task. | `src/lib/db/schema.ts` |

## 12. Files created, modified and deleted

### Git-committed (current `master` history)

**Commit `8e63653` (Initial commit from Create Next App)**
- Created: `.gitignore`, `AGENTS.md`, `README.md`, `eslint.config.mjs`, `next.config.ts`, `package-lock.json`, `package.json`, `public/*`, `src/app/favicon.ico`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `tsconfig.json`.

**Commit `41f8367` (feat GW-01)**
- Created: `docs/CLAUDE.md`, `docs/brd.md`, `docs/prd.md`, `src/app/api/v1/chat/completions/route.ts`, `test.mjs`.
- Modified: `package.json`, `package-lock.json`.

### Working tree (uncommitted, current)

- Created: `drizzle.config.ts`, `src/lib/db/schema.ts`, `Migration.txt`, `Migrations History/README.md`.
- Modified: `package.json`, `package-lock.json`, `PROJECT_CONTEXT.md`.
- Deleted: none.
- Exists locally but untracked/ignored: `.env.local` (ignored; contains local secret value, not inspected/recorded). `.env.example` remains ignored by `.env*` and is not tracked.

## 13. Dependencies added, removed or upgraded

| Change | Package | Version | Why | Evidence |
|---|---|---|---|---|
| Added (devDependency) | `openai` | `^7.72.0` | Local test script (`test.mjs`) uses official OpenAI SDK. | `package.json`, commit `41f8367` |
| Added (dependency) | `@neondatabase/serverless` | `^1.2.2` | DEV Neon PostgreSQL connectivity verification script (`SELECT 1`) with Neon-aligned driver; approved by user. | `package.json`, `package-lock.json`, `scripts/verify-db.mjs` |
| Added (dependency) | `drizzle-orm` | `^0.45.4` | Runtime ORM/query layer per approved stack; required for Drizzle schema/migrations framework. | `package.json`, `package-lock.json` |
| Added (devDependency) | `drizzle-kit` | `^0.31.11` | Migration generation/status/apply CLI tooling (dev-time). | `package.json`, `package-lock.json` |

No other dependency additions/removals/upgrades were made. (npm install emitted peer-dependency warnings from existing eslint ecosystem; npm reported 4 moderate vulnerabilities during drizzle-kit install — not remediated in this task.)

## 14. Required environment variables (names and purposes only)

| Variable | Purpose | Where used | Required now | Secret? |
|---|---|---|---|---|
| `GROQ_API_KEY` | Server-side Groq provider API key used to forward chat completion requests upstream. | `src/app/api/v1/chat/completions/route.ts` (`process.env.GROQ_API_KEY`) | Yes, for gateway forwarding to Groq | Yes |
| `DATABASE_URL` | PostgreSQL (Neon DEV) connection string for DB connectivity verification; future DB integration/migrations will also use it. | `scripts/verify-db.mjs` (`process.env.DATABASE_URL`); `.env.example` placeholder | Yes, for DB connectivity verification script / future DB tasks | Yes |
| `GATEWAY_API_KEY` | Client-side key value passed to OpenAI SDK in local test script; gateway currently does not validate it. Default fallback in script is a non-secret local placeholder. | `test.mjs` (`process.env.GATEWAY_API_KEY ?? "local-test-key"`) | No (optional local override) | No (test placeholder) |

**Migration command env note:** `db:generate` currently reads `drizzle.config.ts` which requires `DATABASE_URL` to be present in the process environment for Drizzle config evaluation. `db:migrate`/`db:status` also require target-environment `DATABASE_URL`; they were configured but not executed.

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

**No automated test suites exist yet** (no Vitest/Playwright config or test files found).

## 16. Known issues and limitations

- No gateway authentication/rate limiting/budget enforcement/logging/costing yet (major PRD requirements pending).
- Gateway currently accepts any non-empty `model` and forwards it to Groq only (no model registry, no Gemini routing).
- No streaming support.
- DB connectivity is only a standalone DEV verification script; no app runtime DB module, no Drizzle schema/migrations, no tables, no request logging.
- No Redis integration.
- No dashboard/UI beyond default Next.js starter page.
- No automated tests (unit/integration/e2e/CI).
- `test.mjs` is a manual script, not a CI test; it depends on local server + real Groq key + network.
- `.env.local` exists locally (ignored) and now contains a local `DATABASE_URL` entry (presence only observed; value not inspected/recorded). Real key validity for Groq/DB depends on local config.
- `docs/LLM Gateway v1 — BRD & PRD.pdf` requested by handover instructions is missing; repo has `docs/brd.md` and `docs/prd.md` instead.
- Repo has no configured git remote in this workspace (push/deploy not evidenced).
- Build emits a lockfile-root warning due to detected parent lockfile; not addressed (not part of this task).

## 17. Exact next recommended development task

**Next task (Week 1, Task 3 per `docs/CLAUDE.md`):** Add Neon Postgres + a `request_logs` table, and write one row per request from the gateway route (minimal logging slice, still no auth/dashboard).

Before implementing: confirm DB provider/setup choice details (Neon connection string env name), inspect installed Next.js/Drizzle docs for current APIs, and plan the smallest verifiable slice (schema/migration + insert log row after response) without adding unrelated features.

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
