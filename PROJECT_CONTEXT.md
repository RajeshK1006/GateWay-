# PROJECT_CONTEXT.md

> **Authoritative project handover document for LLM Gateway v1.**
> Last updated: 2026-12-12 (permanent Git/GitHub workflow documented; initial publication not executed)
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

**Current reality (verified in repo):** the initial Next.js scaffold and a Groq chat-completion forwarding slice exist. Drizzle ORM/Drizzle Kit is configured with a runtime Neon HTTP client (`src/lib/db/index.ts`). `request_logs` was applied to **Neon DEV** and is now written by the gateway: successful requests, validation rejections, provider errors, and network failures each produce one metadata-only row via `after()` from `next/server`; missing/unavailable DB and insert failures never affect the gateway response. Tokens are captured from upstream `usage`; `cost_inr` is `0` until GW-09 adds the models/price table. A repeatable Node built-in integration suite (`test-logging.mjs`) covers all logging scenarios and passed 10/10 on 2026-12-12. Task 6 added shadcn/ui and the initial `/logs` page: a server-rendered, newest-first, 50-row paginated metadata table with empty/error states, IST timestamps, and read-only integration coverage (`test-logs.mjs`, 5/5 passing). UI Slice 1 then applied the permanent neutral dark design system (graphite surfaces, neutral text, restrained cool blue accent): centralized `type-*` typography, site header with active navigation, custom brand mark and SVG icon, and a minimal home page; the existing `/logs` presentation was restyled to match. The initially proposed warm palette was replaced at the user's request. UI Slice 2 then added branded route-level and root-level error boundaries plus a 404 page that reuse the same design system, expose only the framework `digest`, and keep raw exception messages out of the UI. It also added `test-errors.mjs` (`npm run test:errors`), a Node built-in + headless-Chrome suite that verifies the 404 page and both error boundaries from temporary isolated copies. UI Slice 3 then added server-side `/logs` filtering by exact model, exact HTTP status, inclusive IST date range and a 100-character search across model, user tag and feature tag, with combined AND filters, filter-preserving pagination, safe fallbacks for invalid URLs, active-filter display and a shadcn filter bar; the combined `npm run test:logs` suite (page tests in `test-logs.mjs`, filter tests in `test-log-filters.mjs`, shared helpers in `test-logs-helpers.mjs`) now passes 25/25. The page is not authenticated or org-scoped yet. No gateway auth, rate limiting, budget enforcement, Redis, other dashboard pages, payments, streaming, or CI test suite is implemented yet.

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
| Playwright Test (`@playwright/test`) | `1.66.0` (devDependency) | `package.json`; Chromium only installed via `npx playwright install chromium`; `playwright.config.ts`, `e2e/smoke.spec.ts` |
| OpenAI SDK (`openai`) | `^7.72.0` (devDependency) | `package.json`; used by `test.mjs` |
| Node.js (local machine) | `v26.13.1` | `node -v` on 2026-12-12 |
| npm (local machine) | `10.8.1` | `npm -v` on 2026-12-12 |
| shadcn/ui | `shadcn@^4.24.1` (CLI/runtime CSS), `radix-ui@^1.8.4`, `cn@^0.5.2`, `class-variance-authority@^0.7.1`, `lucide-react@^1.90.0`, `tw-animate-css@^1.4.0` | `package.json`, `components.json`, `src/components/ui/*`; installed after explicit user approval on 2026-12-12 |

### Configured during project setup (framework only)

- Drizzle ORM (`drizzle-orm@^0.45.4`) + Drizzle Kit (`drizzle-kit@^0.31.11`) installed.
- `drizzle.config.ts` configured (PostgreSQL dialect, `./src/lib/db/schema.ts`, output `./drizzle`, `DATABASE_URL` from env).
- Migration commands configured (`db:generate`, `db:migrate`, `db:status`); **no migration was applied**.

### Planned by docs but NOT installed/implemented

Upstash Redis + `@upstash/ratelimit`, Zod, Vitest, GitHub Actions CI, Auth.js/Clerk, Razorpay, Recharts (dashboard charts), Gemini provider integration. Playwright is now installed for browser E2E (see above). shadcn/ui is now installed (Task 6); Recharts itself is not. `request_logs` is applied in DEV only; QA/UAT/PROD have not been migrated.

## 4. Current architecture and folder structure

### Actual folder structure (verified)

```text
AGENTS.md
PROJECT_CONTEXT.md (this file)
README.md
package.json
package-lock.json
components.json               # shadcn/ui configuration (radix-nova preset)
next.config.ts
tsconfig.json
eslint.config.mjs
next-env.d.ts
playwright.config.ts           # Playwright: two Chromium projects, webServer on 127.0.0.1:3100, dev-server guard
e2e/
  smoke.spec.ts               # runtime-monitored smoke journeys: home/navigation, /logs filters, intentional 404
.env.example                  # placeholders only; not tracked
.env.local                    # exists locally; ignored/untracked (contents not inspected)
drizzle.config.ts
drizzle/                      # reviewed migrations (0000_request_logs)
docs/
  CLAUDE.md
  brd.md
  prd.md
public/                       # default Next.js SVG assets
scripts/
  verify-db.mjs               # DEV DB connectivity check (SELECT 1)
src/
  app/
    icon.svg                  # handcrafted SVG favicon (replaces favicon.ico)
    globals.css
    layout.tsx
    page.tsx                  # minimal branded landing page
    error.tsx                 # route-level client error boundary
    global-error.tsx          # root-level client error boundary (own html/body)
    not-found.tsx             # branded 404 page (server component + metadata)
    logs/
      page.tsx                # /logs shell, metadata, Suspense fallback
      logs-content.tsx        # awaits searchParams, parses filters, queries DB, empty/error/pagination states
      logs-filters.tsx        # client filter bar: search, model/status, IST dates, apply/clear
      request-logs-table.tsx  # presentational shadcn table + IST formatting + status badges
    api/
      v1/
        chat/
          completions/
            route.ts          # POST forwarding handler + after() logging
  components/
    brand-mark.tsx            # handcrafted inline SVG brand mark
    site-header.tsx           # sticky header: brand link + primary navigation
    nav-links.tsx             # client nav with usePathname + aria-current
    ui/
      badge.tsx               # shadcn Badge primitive (type-meta base)
      button.tsx              # shadcn Button primitive (type-control base)
      input.tsx               # shadcn Input primitive (UI Slice 3, user-approved)
      label.tsx               # shadcn Label primitive (UI Slice 3, user-approved)
      select.tsx              # shadcn Select primitive (UI Slice 3, user-approved)
      skeleton.tsx            # shadcn Skeleton primitive
      table.tsx               # shadcn Table primitive (type-table bases, container props)
  lib/
    utils.ts                  # shadcn cn helper re-export
    logs/
      filters.ts              # pure /logs URL validation, IST date bounds, safe href builder
    db/
      index.ts                # lazy Drizzle/Neon HTTP client (DATABASE_URL)
      schema.ts               # request_logs Drizzle table + indexes
      request-logs.ts         # paginated filtered read query, page validation, distinct filter options
    gateway/
      log.ts                  # metadata-only request_logs writer (never throws)
test.mjs                      # manual local smoke script (OpenAI SDK)
test-logging.mjs              # repeatable Node built-in logging integration suite
test-logs.mjs                 # Node built-in /logs page shell, pagination and DB-failure suite (DB-02)
test-log-filters.mjs          # Node built-in /logs filter URL rules and behavior suite (DB-03)
test-logs-helpers.mjs         # shared server lifecycle, fetch and read-only DEV DB helpers for /logs tests
test-errors.mjs               # Node built-in + headless-Chrome UI Slice 2 error/404 suite
```

### Architecture (current implemented slice)

- **Single Next.js App Router app** (`src/app` structure, not `app/`).
- **Gateway endpoint:** `POST /api/v1/chat/completions` implemented as a Route Handler (`src/app/api/v1/chat/completions/route.ts`).
- **Flow implemented:** parse JSON body -> basic structural validation (`model` non-empty string, `messages` non-empty array) -> read `GROQ_API_KEY` from env -> forward request to Groq `https://api.groq.com/openai/v1/chat/completions` via native `fetch` -> return upstream response body/status/content-type passthrough -> schedule one `request_logs` insert with `after()`.
- **Error handling implemented:** invalid JSON / invalid basic shape => 400 OpenAI-style error; missing `GROQ_API_KEY` => 500 OpenAI-style error; fetch/network failure => 502 OpenAI-style error. Every rejected/failed request is also logged with zero tokens and cost.
- **Request logging (GW-08/GW-10, DEV):** `src/lib/gateway/log.ts` writes metadata only (`model`, `provider`, `prompt_tokens`, `completion_tokens`, `cost_inr`, `latency_ms`, `status`, `user_tag`, `feature_tag`). `org_id`, `team_id`, `key_id`, `created_by`, `updated_by` stay `NULL` until auth exists. `cost_inr` is always `0.000000` until GW-09. `after()` is best-effort and `logRequest()` catches all errors, so logging never blocks or fails the response. The optional `GROQ_CHAT_COMPLETIONS_URL` env var exists only as a test override; default behavior is unchanged.
- **Runtime DB client:** `src/lib/db/index.ts` lazily creates a Drizzle client with `drizzle-orm/neon-http` and `@neondatabase/serverless`. A missing/blank `DATABASE_URL` skips logging instead of failing the request.
- **Request log page with filters (DB-02):** `src/app/logs/page.tsx` renders a static shell and wraps `LogsContent` in `<Suspense>`. `LogsContent` awaits the Next.js 16 `searchParams` promise, validates filters through `src/lib/logs/filters.ts` (search `q`, exact `model`, exact three-digit `status`, inclusive IST `from`/`to`, positive `page`), calls the filtered `getRequestLogsPage()` plus `getRequestLogsFilterOptions()` in `src/lib/db/request-logs.ts`, and renders the shadcn filter bar, active-filter summary, table, empty/error/invalid-range states, or filter-preserving pagination. Filters are combined with AND. The query selects only `id`, `model`, `status`, `prompt_tokens`, `completion_tokens`, `latency_ms`, and `created_at`; orders by `id DESC`; fetches at most 51 rows (`50 + 1`) to compute `hasNextPage`; and uses offset pagination. Search is a capped, escaped `ILIKE` over `model`, `user_tag` and `feature_tag` only. Timestamps are formatted as `en-IN` / `Asia/Kolkata` (IST).
- **UI tooling:** shadcn/ui v4 is installed with the `radix-ui` base and `nova` preset (`components.json`). Tailwind CSS 4 theme tokens live in `src/app/globals.css`, including the neutral dark palette (graphite surfaces, cool blue accent) and semantic `type-*` utilities; `src/app/layout.tsx` always applies the `dark` class. UI Slice 1 adds a sticky `SiteHeader`, `NavLinks` (`/` + `/logs`), a handcrafted `BrandMark`, an `icon.svg`, and a minimal home page. Only the primitives needed so far are installed: `button`, `table`, `badge`, `skeleton`, plus the user-approved `input`, `label` and `select` added for the Slice 3 filter bar.
- **DB connectivity verification (DEV-only):** `scripts/verify-db.mjs` loads `DATABASE_URL` from environment, creates a Neon SQL client (`@neondatabase/serverless`), executes `SELECT 1 AS ok`, and exits non-zero on missing config/unexpected result/error. It prints safe messages only (no connection string/credentials).
- **Migration/schema:** `drizzle.config.ts` uses PostgreSQL dialect, schema `./src/lib/db/schema.ts`, output `./drizzle`, and `dbCredentials.url = process.env.DATABASE_URL ?? ""` (no hardcoded credentials). `request_logs` has 17 columns, 2 secondary indexes, 0 FKs, and is applied in DEV. Governance/docs: `Migration.txt`, `Migrations History/README.md`.
- **Error and not-found experience (UI Slice 2):** `src/app/error.tsx` and `src/app/global-error.tsx` are client error boundaries using Next.js 16's `retry` prop. `global-error.tsx` renders its own `<html>`/`<body>`, imports `globals.css`, and re-instantiates Geist fonts so it stays styled if the root layout fails. Both render generic copy, a "Try again" action, a "Back to home" link and only the framework `digest` as a reference; raw exception messages, stacks, DB errors and internal paths are never displayed. Client-side logging records only the digest (or a plain generic message). `src/app/not-found.tsx` is a server component with `noindex` metadata and home/`/logs` actions. `global-error` deliberately uses full-document navigation because the router may be unavailable, with a scoped `no-html-link-for-pages` lint exception.
- **Error-experience test suite (UI Slice 2):** `test-errors.mjs` (`npm run test:errors`) uses Node's built-in test runner and headless Chrome over CDP. It copies the app into temporary in-repo directories, builds throwaway copies with a dynamic crash route and an isolated client-side crash component, starts `next start`, verifies the 404 page over HTTP plus both error boundaries (rendered UI, digest-only reference, safe `[app]` logs, retry/home actions, desktop/mobile), and deletes every copy. It adds no npm dependency and never commits a crash route.
- **Not implemented:** gateway key auth, rate limit, budget check, model registry lookup/routing, real cost calculation, streaming, remaining dashboard pages/KPI charts, org/team-scoped filters, Redis, auth, payments, CI and Vitest suites (Playwright E2E is installed).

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
| shadcn/ui installed and themed (Task 6) | Implemented, Verified | User approved shadcn/ui and IST timestamps. `npx shadcn@latest init -t next -b radix -p nova` created `components.json`, `src/lib/utils.ts`, `src/components/ui/button.tsx`, and Tailwind 4 theme tokens. `table`, `badge`, and `skeleton` primitives added. `npm run lint` and `npm run build` passed. |
| DB-02 `/logs` request-log page with filters | Implemented, Tested, Verified against Neon DEV | Server-only Drizzle query `src/lib/db/request-logs.ts` selects displayed metadata only, orders by `id DESC`, pages at 50 rows, and fetches 51 to detect a next page. It applies parameterized exact model/status, inclusive IST `from`/`to`, and escaped search (`model`, `user_tag`, `feature_tag`) filters with AND. `src/app/logs/*` renders a static shell + Suspense, a shadcn filter bar, active-filter summary, an accessible table, IST timestamps, numeric alignment, status badges (number always visible), filter-preserving pagination, and generic empty/error/invalid-range states. Missing DB and query failures render a generic error without leaking configuration. `npm run test:logs` passed 25/25. |
| Repeatable `/logs` tests (`test-logs.mjs`, `test-log-filters.mjs`, `test-logs-helpers.mjs`) | Implemented, Tested, Verified | Node built-in `node:test`. `test-logs.mjs` covers the page shell/table or empty state, pagination/invalid-page fallback, missing DB and wrong-password DB. `test-log-filters.mjs` covers DB-03 model/status/search/date filters, IST boundaries, literal wildcards, combined AND, reversed dates, invalid-value fallback, filter-preserving pagination, plus pure URL-building/validation rules. `test-logs-helpers.mjs` holds the shared `next dev` lifecycle, HTTP fetch, read-only DEV queries and assertions. Both files avoid secrets in the HTML. Scripts: `npm run test:logs` (both, sequential) and `npm run test:log-filters` (filter file only). No dependency added. |
| UI Slice 1: neutral dark design system, typography, navigation, brand/favicon, home page | Implemented, Verified | `src/app/globals.css` now defines the neutral dark graphite palette with a restrained cool blue accent (dark is the only active theme), success/warning/danger tokens, and the approved semantic `type-*` utilities. `src/app/layout.tsx` sets the `LLM Gateway` metadata/template, dark `viewport`, skip link and sticky `SiteHeader`. `src/components/{brand-mark,site-header,nav-links}.tsx` provide the handcrafted mark and responsive `/` + `/logs` navigation with `aria-current`. `src/app/icon.svg` replaces `favicon.ico`; `src/app/page.tsx` is a minimal branded landing page; `/logs` presentation and shadcn `button`/`badge`/`table` bases use the type scale and semantic status colours. `npm run lint`, `npm run build`, and `npm run test:logs` (5/5 in an isolated copy) passed; computed-style checks confirmed the type scale, active nav, SVG icon metadata, and no horizontal page overflow at 1440px, 390px or 320px. |
| UI Slice 2: branded error, global-error and not-found experience | Implemented, Verified (production build + headless Chrome; error boundaries tested in an isolated copy) | `src/app/error.tsx` and `src/app/global-error.tsx` use the `retry` prop, show generic copy, a "Try again" action, a "Back to home" link and only `error.digest`; `global-error.tsx` owns `<html>`/`<body>`, imports `globals.css`, re-instantiates Geist fonts and uses full-document links so it survives a root-layout failure. `src/app/not-found.tsx` is a server component with `Page not found` metadata, `noindex`, and home/`/logs` actions. `npm run lint` and `npm run build` passed. Production 404 checks confirmed title, actions and click-through. In an isolated copy with temporary crash routes, the route boundary and root boundary rendered the custom UI with the 28/36/600 type scale, dark surfaces, Geist fonts, digest-only reference, no raw message/stack/secret in the body, correct actions and no page overflow at 1440×1000 and 390×844. |
| UI Slice 2 automated error-experience suite (`test-errors.mjs`) | Implemented, Tested, Verified | `npm run test:errors` passed 3/3. The suite asserts the branded 404 (HTTP 404, title, heading, links, `noindex`, no leak), the route error boundary (UI, digest only, safe `[app]` log, retry stays on the boundary, home recovery, mobile), and the root global-error boundary (standalone document, title/viewport, Geist, brand header, no primary nav, digest only, safe `[app]` log, retry recovery, full-document home recovery, mobile). Temporary copies/routes are created and deleted automatically; no dependency added. |
| UI Slice 3: server-side `/logs` filters | Implemented, Tested, Verified against Neon DEV | `src/lib/logs/filters.ts` validates `q`/`model`/`status`/`from`/`to`/`page`, caps search at 100 characters, converts inclusive IST dates to UTC bounds, flags reversed ranges without swapping, and builds safe filter-preserving hrefs. `src/lib/db/request-logs.ts` applies parameterized Drizzle AND conditions and loads distinct model/status options. `src/app/logs/logs-filters.tsx` uses the approved shadcn `input`/`label`/`select` with explicitly rendered selected text; `logs-content.tsx` adds active-filter display, not-found/invalid-range/filtered-page states, filter-preserving pagination and page-1 reset on filter changes. `npm run test:logs` passed 25/25; lint, TypeScript and production build passed. No schema, migration, dependency or gateway change. |
| Playwright browser E2E infrastructure and smoke suite | Implemented, Tested, Verified | `@playwright/test@1.66.0` + Chromium only. `playwright.config.ts` runs `desktop-chromium` (1440×1000) and `mobile-chromium` (Pixel 5), one worker, no retries, list + HTML reports, and starts its own dev server on `127.0.0.1:3100`. `e2e/smoke.spec.ts` covers home page + primary navigation, `/logs` filter apply/clear, and the branded 404 verified by HTTP status. The shared fixture fails tests on console errors, uncaught page errors, genuine failed requests and unexpected HTTP 4xx/5xx; the intentional 404 is explicitly allowed. `npm run test:e2e` passed 6/6 (8.3s). |

## 6. Features implemented but not yet verified

| Feature | Status | Why not fully verified |
|---|---|---|
| Vercel deployment (Week 1 Task 1 includes push/deploy) | Pending / unknown | No Vercel config/evidence in repo except `.vercel` ignore rule; git has no remote configured in this workspace and no deployment record. |

## 7. Features currently in progress

- None. (Last completed task: UI Slice 3 server-side `/logs` filtering plus the dedicated filter test suite and loading-skeleton key fix. Slice 2 is committed locally at `404561f`; Slice 3 is committed locally and not pushed.)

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
- **DB-01/DB-02** dashboard KPIs/charts/log table. **DB-02 initial `/logs` page implemented with model/status/date/search filters**; authenticated org scoping, team filters and DB-01 KPIs/charts remain pending.
- **PY-01** Razorpay plans/webhook. **Pending.**
- **SD-01** seed script. **Pending.**

### Infrastructure/quality
- App-integrated Neon Postgres client/module. **Implemented (`src/lib/db/index.ts`).**
- First application schema migration (`request_logs`). **Applied to DEV and verified.**
- `request_logs` table + DB request logging. **Implemented, tested, and verified in DEV.**
- Upstash Redis. **Pending.**
- Playwright browser automation. **Installed and configured** (`@playwright/test@1.66.0`, Chromium only, `playwright.config.ts`, `e2e/smoke.spec.ts`, `npm run test:e2e`). Required by the permanent testing policy for all UI and runtime-affecting changes. Existing Node built-in suites cover logging, `/logs`, and the error/404 experience. Vitest/Jest and GitHub Actions remain pending.
- `/logs` page and all dashboard pages. **`/logs` implemented; remaining dashboard pages pending.**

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
| 2026-12-12 (after Task 5 verification) | Task 5 logging work committed locally. | Committed (local only) | Commit `672a91d` (`feat(GW-08): log gateway requests to request_logs after response`). Not pushed. |
| 2026-12-12 11:23 +05:30 | Permanent UI/visual design rules added. | Implemented (documentation), Verified | Added the approved restrained UI rules to `AGENTS.md`, `docs/CLAUDE.md`, and this file. No application code changed. |
| 2026-12-12 12:00 +05:30 | Task 6: shadcn/ui installed and initial `/logs` request-log page implemented. | Implemented, Tested, Verified against Neon DEV; Committed (local only) | User approved shadcn/ui and IST timestamps. Installed shadcn/ui v4 (`radix` base, `nova` preset) and `button`/`table`/`badge`/`skeleton`; fixed the shadcn font-token mapping and added optional table-container props for keyboard scrolling. Added `src/lib/db/request-logs.ts` (50-row offset pagination, `id DESC`, 51-row next-page probe, displayed columns only) and `src/app/logs/{page,logs-content,request-logs-table}.tsx` (static shell + Suspense, IST formatting, accessible table, empty/error/pagination states). Added read-only `test-logs.mjs` + `test:logs`. `npm run lint`, `npm run build` (route `/logs` partial prerender), and `npm run test:logs` (5/5) passed. A production `next start` fetch showed real DEV rows with IST timestamps and status badges. No schema/migration/gateway changes; committed as part of `e80517a`; not pushed. |
| 2026-12-12 12:17 +05:30 | Permanent warm dark visual direction and typography system documented (UI enhancement Phase 1). | Implemented (documentation), Verified | Expanded the permanent UI rules in `AGENTS.md`, `docs/CLAUDE.md` and this file: warm dark direction, charcoal surfaces, restrained accent, typography system (Geist Sans/Mono, `type-*` scale, tabular numerals, sentence case), accessibility and shadcn component policy. No application code, schema, dependency, commit or push changes. Implementation proposal awaits user approval. (The warm direction was superseded the same day; see the neutral dark theme revision entry below.) |
| 2026-12-12 (UI Slice 1 verification) | UI Slice 1: warm dark theme, typography system, header/navigation, brand mark, SVG favicon and minimal home page implemented. | Implemented, Verified; uncommitted | Replaced the neutral shadcn light palette with an initial warm dark theme in `src/app/globals.css` (dark only, semantic success/warning/danger tokens) and added the centralized `type-*` utilities. Added `src/components/brand-mark.tsx`, `site-header.tsx`, `nav-links.tsx`; updated `src/app/layout.tsx` (metadata template, dark viewport/theme colour, skip link, sticky header); added `src/app/icon.svg` and removed `src/app/favicon.ico`; replaced the create-next-app home page with a minimal branded landing; aligned the `/logs` shell, table, empty/error/pagination states and shadcn `button`/`badge`/`table` bases with the type scale and semantic status colours. `npm run lint` and `npm run build` passed; `npm run test:logs` passed 5/5 in an isolated copy (the running local `next dev` holds the project dev lock). Headless-Chrome computed-style checks confirmed 28/36 600 `-0.02em` page titles, correct active nav, `/icon.svg` metadata, `theme-color`, and no page overflow at 1440×1000 and 390×844. No DB/schema/migration/gateway changes, no new dependencies and no commit/push. (The warm palette was replaced by the neutral dark revision immediately below.) |
| 2026-12-12 (UI theme revision) | Replaced the warm dark palette with the requested neutral dark theme and a restrained cool blue accent. | Implemented, Verified; uncommitted | User explicitly rejected the warm charcoal/amber direction and chose a neutral dark theme with a cool blue accent. Updated `src/app/globals.css` (neutral graphite surfaces, neutral text, blue primary/ring/navigation accent, semantic status colours retained), `src/app/layout.tsx` (`theme-color` `#0F0F0F`), and `src/app/icon.svg` (neutral background, light bracket mark, blue centre bar). Updated the permanent UI direction in `AGENTS.md`, `docs/CLAUDE.md` and this file so future work must not reintroduce the warm palette. Re-ran lint/build and the `/logs` suite; computed colours and responsive checks confirmed the neutral surfaces, blue primary, active nav and no page overflow. No DB/schema/migration/gateway changes, no new dependencies and no commit/push. |
| 2026-12-12 (after UI Slice 1 verification) | UI Slice 1 committed locally. | Committed (local only) | Commit `e80517a` (`feat(ui): add request logs page and neutral dark design system`). Not pushed. |
| 2026-12-12 (UI Slice 2 verification) | UI Slice 2: branded error, global-error and not-found experience implemented. | Implemented, Verified; uncommitted | Added `src/app/error.tsx`, `src/app/global-error.tsx` and `src/app/not-found.tsx`. Both boundaries use Next.js 16 `retry`, show generic copy and only `error.digest`, and never render raw messages/stacks; `global-error` owns its `<html>`/`<body>`, imports `globals.css`, re-instantiates Geist fonts and uses full-document home links (scoped `no-html-link-for-pages` lint exception). `not-found` is a server component with `noindex` metadata and home/`/logs` actions. `npm run lint` and `npm run build` passed. Production 404 verified with real click-through to `/` and `/logs`. Because the framework `/_global-error` route serves Next's fallback before hydration, both boundaries were exercised in an isolated in-repo copy with temporary crash routes (deleted afterwards): custom UI, 28/36/600 type scale, dark surfaces, Geist fonts, digest-only reference, no secret/raw message in the body, correct actions and no overflow at 1440×1000 and 390×844. No dependencies, schema, migration, gateway or `/logs` query changes; no commit/push. |
| 2026-12-12 (UI Slice 2 test suite) | Added `test-errors.mjs` and `npm run test:errors` for the Slice 2 error experience. | Implemented, Tested, Verified; uncommitted | Node built-in `node:test` suite with a dependency-free CDP client. It copies the app into temporary in-repo directories (node_modules junction), builds a throwaway route-crash copy and a throwaway global-crash copy, starts `next start`, and drives headless Chrome. It verifies the 404 page over HTTP plus click-through, the route error boundary (safe digest-only UI/logging, retry stays on the boundary, home recovery, mobile), and the root global-error boundary (standalone document, title/viewport/fonts/brand, no root nav, retry and full-document home recovery, mobile). `npm run test:errors` passed 3/3 (final run 45.6s; an earlier warm run took 18.8s); temporary copies were deleted. The first run exposed a test-harness flaw where a one-shot guard let React recover before the boundary mounted; the test now arms recovery from the global-error mount. No dependency, schema, migration, gateway or `/logs` changes; no commit/push. |
| 2026-12-12 (after UI Slice 2 verification) | UI Slice 2 committed locally. | Committed (local only) | Commit `404561f` (`feat(ui): add branded error pages and error-experience tests`). Not pushed. |
| 2026-12-12 (UI Slice 3 verification) | UI Slice 3: server-side `/logs` filtering with URL state implemented. | Implemented, Tested, Verified against Neon DEV; Committed (local only) | User approved adding shadcn `input`/`label`/`select` (no new npm dependency; they use the installed `radix-ui`). Added `src/lib/logs/filters.ts` (pure URL validation, 100-char search cap, IST inclusive date bounds, reversed-range detection without swapping, safe `/logs` URL builder) and `src/app/logs/logs-filters.tsx` (server-renderable filter bar: search, model/status dropdowns from distinct DB values, native date inputs, Apply/Clear, pending state, explicit `SelectValue` text so the selected label is not blank before hydration). Extended `src/lib/db/request-logs.ts` with parameterized Drizzle AND conditions (`model =`, `status =`, `created_at >=` IST start, `created_at <` next IST midnight, escaped `ILIKE` across model/user tag/feature tag only), distinct model/status option queries, and the existing 50-row/51-probe newest-first pagination. Updated `src/app/logs/logs-content.tsx` (active-filter summary, no-match/invalid-range/filtered-page states, filter-preserving pagination, filter changes reset to page 1) and added `data-log-id` row attributes plus a filter-bar skeleton. Extended `test-logs.mjs` from 5 to 25 tests (model/status/search per field, literal `%`/`_`/`\`, IST boundaries, inclusive dates, AND, invalid fallbacks, reversed range, pagination preservation/reset, plus 5 pure URL-rule tests); no new test dependency. See section 15 for the exact results. No schema, migration, dependency, gateway or auth changes; committed locally; not pushed. |
| 2026-12-12 (test split) | Split `/logs` filter coverage into a dedicated `test-log-filters.mjs` and extracted shared test helpers. | Implemented, Tested, Verified against Neon DEV; Committed (local only) | Created `test-log-filters.mjs` (DB-03 integration filters plus the five pure URL-rule tests) and `test-logs-helpers.mjs` (server lifecycle, fetch, read-only DEV DB access, assertions). Reduced `test-logs.mjs` to DB-02 page shell, pagination, invalid-page and missing/wrong-password database tests. `package.json`: `test:logs` now runs both files sequentially with `--test-concurrency=1` (only one `next dev` at a time); added `test:log-filters` for the filter file. Verified: `npm run test:log-filters` 20/20 and `npm run test:logs` 25/25 (5 suites, 0 fail), `npm run lint` pass, `npm run build` pass. Documented the convention in `AGENTS.md` and `docs/CLAUDE.md`. No app, schema, migration, dependency or gateway change; committed locally; not pushed. |
| 2026-12-12 (testing policy documentation) | Permanent testing and browser-verification rules documented. | Implemented (documentation), Verified; uncommitted | Updated `AGENTS.md` (new section 11; section 3 now references it) and `docs/CLAUDE.md` (expanded Testing conventions) with dedicated test-file rules for new/modified components, real behaviour coverage, Playwright browser automation requirements (real app, workflows, desktop/mobile, console errors, uncaught exceptions, failed network requests), mandatory manual browser testing, regression runs, fixing failures before completion, no new testing tooling without approval, the missing-Playwright stop-and-report gate, required final-report contents, never claiming unexecuted passes, and PROJECT_CONTEXT updates. Recorded the policy in this file. Verified Playwright is not installed/configured: no `playwright`/`@playwright/test` dependency, no `playwright.config.*`, no Playwright test directory. No source, existing test, schema, migration, dependency or commit changes. |
| 2026-12-12 (Playwright setup) | Installed and configured Playwright with a runtime-monitored smoke suite. | Implemented, Tested, Verified; committed locally (`7097321`), not pushed | With explicit approval, added `@playwright/test@1.66.0` and installed Chromium only. Created `playwright.config.ts` (desktop 1440×1000 + Pixel 5 Chromium projects, one worker, no retries, list + HTML reports, traces/screenshots/video on failure, `webServer` on `127.0.0.1:3100`, pre-flight guard against a second `next dev`) and `e2e/smoke.spec.ts` (home/navigation, `/logs` filter apply/clear, intentional 404 by HTTP status; shared fixture fails on console errors, page errors, genuine failed requests and unexpected HTTP 4xx/5xx with explicit allowances). Added `test:e2e`, `test:e2e:headed`, `test:e2e:ui`, `test:e2e:report` and Playwright ignores in `.gitignore`. `npm run test:e2e` passed 6/6 (8.3s); lint, `tsc --noEmit`, build and `test:logs` (25/25) also passed. No app feature, schema, migration, existing test or CI change. |
| 2026-12-12 (Playwright commit) | Committed the pending Playwright setup and documentation locally. | Committed (local only) | Commit `7097321` (`test(e2e): add Playwright smoke suite and runtime monitoring`): 8 files changed (+535/−21), including `playwright.config.ts`, `e2e/smoke.spec.ts`, `.gitignore`, `package.json`, `package-lock.json`, `AGENTS.md`, `docs/CLAUDE.md` and `PROJECT_CONTEXT.md`. Staged files were inspected and scanned for secrets before committing; no `.env` file or report artifact was included. Not pushed; no remote configured. |
| 2026-12-12 (Git/GitHub workflow documentation) | Permanent Git and GitHub workflow documented; no Git operations executed. | Implemented (documentation), pending review; uncommitted | Added AGENTS.md section 7 "Git and GitHub workflow (permanent)" with repository credentials rules, initial publication sequence, feature-branch workflow, PR rules (including the GitHub self-approval limitation), branch responsibilities and the strict approval/safety policy. Added the same permanent workflow to docs/CLAUDE.md and recorded it in PROJECT_CONTEXT.md. README.md was inspected but not changed because it has no suitable development-workflow section. No commit, push, remote, branch or PR operation was performed; no application code, test, dependency, schema or migration changed. |

## 10. Bugs encountered, root causes and fixes

| Bug / issue | Root cause | Fix | Verification | Status |
|---|---|---|---|---|
| Local gateway test returned HTTP 404 from provider during manual test (reported by user) | `test.mjs` used retired Groq model `llama-3.1-8b-instant`. | Changed model to `openai/gpt-oss-20b` in `test.mjs`. | Code now shows `openai/gpt-oss-20b`. `npm run lint` + `npm run build` passed on 2026-12-12. User previously reported local E2E success after fix (not rerun this session). | Fixed, partially verified |
| `.env.example` was found containing a non-empty placeholder value before commit (safety check) | Unsafe/nonstandard placeholder content. | Replaced with `GROQ_API_KEY=` (empty placeholder) and kept file untracked. | File content verified; `git check-ignore .env.example` confirms ignored; not in commit. | Fixed, Verified |
| Server-rendered `/logs` model/status selects appeared blank until opened (found during Slice 3 HTML inspection) | Radix `SelectValue` only renders selected item text after `SelectContent` mounts; the selected item is not mounted on the initial server render. | Passed explicit children to `SelectValue` (for example `{model || "All models"}`), which Radix renders whenever the value is non-empty. | Production HTML now contains `All models`/`All statuses` and the active model/status label; `/logs` tests and build pass. | Fixed, Verified |
| React console error: "Encountered two children with the same key, `xl:col-span-2`/`xl:col-span-3`" in the `/logs` loading skeleton (reported by user at runtime) | `filterSkeletonSpans` contains repeated span classes (two `xl:col-span-3`, three `xl:col-span-2`), and the span string was used directly as the React `key`, so siblings shared keys. | Keyed each skeleton cell with the span plus its index (`key={\`${span}-${index}\`}`). The array is static and never reorders, so the index keeps keys unique without changing layout. | `npm run lint` and `npm run build` passed; no further duplicate-key references exist in `src/app/logs/page.tsx`. | Fixed, Verified |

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
| Adopt permanent restrained UI/visual design rules (2026-12-12) | The user explicitly rejected generic AI-generated dashboard styling. All future UI work must follow the permanent rules below unless the user changes them. | `AGENTS.md`, `docs/CLAUDE.md`, this section |
| Install shadcn/ui for dashboard work (2026-12-12) | The user explicitly approved shadcn/ui after the Task 6 plan. Installed the current v4 CLI with the `radix` base and `nova` preset; only the `/logs` primitives are installed so far. This supersedes the earlier "not installed" state. | `components.json`, `package.json`, `src/components/ui/*`, user approval |
| Keep `/logs` server-rendered with Suspense and partial prerendering (2026-12-12) | Next.js 16 Cache Components requires uncached data/request APIs inside a Suspense boundary. Passing the `searchParams` promise into `LogsContent` keeps the page shell prerenderable while fresh logs stream at request time, and the Drizzle client/SQL never reach the browser. | `src/app/logs/page.tsx`, `src/app/logs/logs-content.tsx`, `npm run build` (`/logs` = partial prerender) |
| Paginate request logs with fixed 50-row offset pages (2026-12-12) | PRD DB-02 requires 50 rows per page, newest first. Fetching 51 rows detects `hasNextPage` without `COUNT(*)`, avoids loading the table, and uses the `id` primary-key index with no new index/migration. Offset pagination is acceptable for the initial slice; keyset pagination can replace it if log volume makes offsets expensive. | `src/lib/db/request-logs.ts`, `src/app/logs/logs-content.tsx` |
| Display timestamps in IST with an explicit locale/time zone (2026-12-12) | The user chose IST. Formatting with `en-IN` + `Asia/Kolkata` (and an explicit ` IST` suffix) keeps server-rendered timestamps deterministic and readable. | `src/app/logs/request-logs-table.tsx` |
| Do not invent auth/org scoping for `/logs` (2026-12-12) | Auth and key resolution do not exist yet, so `org_id`/`team_id` are NULL. The query and UI deliberately show global request metadata and do not accept an `org_id` URL parameter. The route must not be exposed publicly until auth/access control is implemented. | `src/lib/db/request-logs.ts`, section 16 limitations |
| Use IST and a native shadcn table, not a client data grid (2026-12-12) | A server-rendered semantic table is enough for a read-only log page, keeps the client bundle small, and follows the restrained UI rules. No sorting/filtering library or oversized dashboard chrome was added. | `src/app/logs/request-logs-table.tsx` |
| Ship the neutral dark theme as dark-only for UI Slice 1 (2026-12-12; revised same day) | The user explicitly rejected the initial warm charcoal/amber direction and chose neutral dark with a cool blue accent. Shipping dark-only avoids an unapproved theme toggle and keeps the slice small; `color-scheme: dark` and the dark `viewport` prevent a light flash. A light variant can be added later if the user requests it. | `src/app/layout.tsx`, `src/app/globals.css`, user instruction |
| Keep navigation and the favicon handcrafted, not generated (2026-12-12) | Only existing routes are linked (`/`, `/logs`); `NavLinks` is a small client component using `usePathname` solely for `aria-current`. The `BrandMark` and `src/app/icon.svg` share the same bracket-and-bar geometry so the browser tab and header stay consistent, with no image dependency. | `src/components/*`, `src/app/icon.svg` |
| Use Next.js 16 `retry` instead of the deprecated `reset` in error boundaries (2026-12-12) | The installed Next.js 16.5.1 docs introduced `retry` in v16.3.0 and deprecate `reset`; using the current prop avoids a legacy API in new UI code. | `node_modules/next/dist/docs/app/api-reference/file-conventions/error.md`, `src/app/error.tsx`, `src/app/global-error.tsx` |
| Make `global-error.tsx` fully self-contained (2026-12-12) | The root boundary can render when the root layout or router is unavailable, so it cannot rely on inherited layout markup, metadata or client navigation. It therefore owns `<html>`/`<body>`, imports `globals.css`, re-instantiates the Geist fonts, applies the `dark` class, defines its own title/viewport, and uses full-document `<a href="/">` links with a narrowly scoped lint exception. | `src/app/global-error.tsx` |
| Display only `error.digest` and log only the digest (2026-12-12) | Raw exception messages can contain database details, internal paths or secrets. The boundaries extract only the framework digest (when present) for user support and log a generic message plus digest; stack traces and `error.message` are never rendered or logged. | `src/app/error.tsx`, `src/app/global-error.tsx` |
| Duplicate the small error-page markup instead of creating a shared component (2026-12-12) | The project rule requires asking before hand-building components shadcn can provide. `global-error` must remain standalone, so sharing a custom layout component would add coupling for little gain; the three pages reuse the existing shadcn `Button`, `BrandMark`, tokens and `type-*` utilities directly. | `src/app/{error,global-error,not-found}.tsx` |
| Keep `/logs` filter parsing in a pure, framework-free module (2026-12-12) | URL rules (page, search length, model length, three-digit HTTP status, real calendar dates, reversed ranges, safe href building) are easy to get wrong and hard to test through JSX. `src/lib/logs/filters.ts` has no React or database imports, so both the server component and the client filter bar share the same rules and Node can unit-test them directly. | `src/lib/logs/filters.ts`, `test-log-filters.mjs` |
| Validate and ignore invalid filter values instead of erroring (2026-12-12) | URLs are user-editable. Malformed statuses, dates, over-long models and invalid pages fall back to "no filter"/page 1 so a typo cannot crash the page or leak SQL details. The one explicit exception is `from > to`, which is shown as an invalid date range and returns no rows rather than silently swapping the dates. | `src/lib/logs/filters.ts`, `src/app/logs/logs-content.tsx` |
| Interpret date filters as inclusive IST calendar days (2026-12-12) | The product displays IST timestamps. `from` becomes an inclusive `created_at >=` IST-midnight instant and `to` becomes an exclusive `created_at <` next-day IST-midnight instant, so both selected days are fully included without timezone drift. IST is a fixed +05:30 offset with no DST. | `src/lib/logs/filters.ts`, `src/lib/db/request-logs.ts`, `test-log-filters.mjs` |
| Search only non-sensitive metadata fields (2026-12-12) | `q` uses escaped `ILIKE` over `model`, `user_tag` and `feature_tag` only, capped at 100 characters. Prompt/response content, credentials and headers are never stored, so they cannot be searched or leaked. `%`, `_` and `\` are escaped so they match literally. | `src/lib/db/request-logs.ts`, `src/lib/logs/filters.ts` |
| Build filter dropdown options from distinct database values (2026-12-12) | `getRequestLogsFilterOptions()` selects distinct non-null models and statuses with the same Drizzle client, so the UI offers only values that exist and never invents a status range. This adds one lightweight read per `/logs` request; at larger volumes a cache or materialized option source can replace it. | `src/lib/db/request-logs.ts`, `src/app/logs/logs-content.tsx` |
| Preserve filters in pagination and reset the page on filter changes (2026-12-12) | Every Previous/Next link is built from the validated filter object, so paging never drops the active filters. The client filter form navigates with `buildLogsHref(filters)` (no `page`), which resets to page 1 for a new filter set. The URL remains the source of truth across refresh and navigation. | `src/lib/logs/filters.ts`, `src/app/logs/logs-filters.tsx`, `src/app/logs/logs-content.tsx` |
| Add shadcn `input`/`label`/`select` only after approval (2026-12-12) | The project rule requires asking before installing shadcn components or hand-building replacements. The user approved these three; they reuse the already-installed `radix-ui` package, so no npm dependency changed. The select is the only client-side control in the otherwise server-rendered filter bar. | `src/components/ui/{input,label,select}.tsx`, user approval |
| Split `/logs` filter tests into a dedicated file with shared helpers (2026-12-12) | Page/infrastructure tests and filter rules grow at different rates and have different failure causes. `test-log-filters.mjs` isolates DB-03 filter behavior and the pure URL rules, while `test-logs.mjs` keeps DB-02 page/pagination/database-failure coverage. `test-logs-helpers.mjs` removes duplicated server lifecycle and read-only DEV helpers. Because Next.js permits only one dev server per directory, `test:logs` runs the two files sequentially with `--test-concurrency=1`. | `test-logs.mjs`, `test-log-filters.mjs`, `test-logs-helpers.mjs`, `package.json`, `AGENTS.md`, `docs/CLAUDE.md` |
| Adopt permanent mandatory testing and browser-verification rules (2026-12-12) | Every new feature or component must have a dedicated behaviour test file; a modified component updates its existing test file instead of creating a duplicate, and a modified component without tests gets one. Tests must cover success, validation, edge and failure behaviour, not mere existence/rendering. UI and runtime-affecting changes require Playwright browser automation (real app, important workflows, desktop/mobile, console errors, uncaught exceptions, failed requests) plus mandatory manual browser verification. Relevant and regression tests run after every change, and implementation-caused failures/runtime errors must be fixed before completion. Prefer existing tooling; no new testing dependency or tooling without explicit approval. If Playwright is missing, stop and report exactly what is missing, then ask before installing. Reports must show executed commands, pass/fail/skipped counts, Playwright results, console/runtime findings, manual testing and remaining limitations; never claim an unexecuted pass. `PROJECT_CONTEXT.md` must be updated after each completed implementation task. Playwright was later installed and configured with explicit approval (see the next row). | `AGENTS.md` section 11, `docs/CLAUDE.md` Testing conventions |
| Install and configure Playwright for browser E2E (2026-12-12) | Installed only `@playwright/test@1.66.0` and Chromium, with explicit user approval. `playwright.config.ts` defines `desktop-chromium` (1440×1000) and `mobile-chromium` (Pixel 5), one worker, no retries, list + HTML reporting, traces/screenshots/video retained on failure, and starts its own `next dev` on `127.0.0.1:3100` (`reuseExistingServer: false`). A pre-flight guard refuses to start Playwright while another `next dev` runs in this repo because a different port does not bypass Next.js's one-dev-server-per-project restriction. `e2e/smoke.spec.ts` covers home + primary navigation, `/logs` filter apply/clear and the intentional 404, and its shared fixture fails on console errors, uncaught page errors, genuine failed requests and unexpected HTTP 4xx/5xx. The smoke journeys are read-only and never POST to the gateway. No application feature, schema, migration or existing test was changed. | `playwright.config.ts`, `e2e/smoke.spec.ts`, `package.json`, `.gitignore`, `AGENTS.md`, `docs/CLAUDE.md` |
| Adopt permanent Git and GitHub workflow (2026-12-12) | The user defined a permanent workflow for the canonical repository `https://github.com/RajeshK1006/GateWay-`. It preserves existing history, publishes initial history to `master`, establishes `main`/`uat`/`qa`/`prod`, and requires a `feature/<kebab-name>` branch per task, a PR targeting `main`, regression tests, and explicit approval before every push, PR, approval or merge. Credentials must never be requested, printed or stored, and self-approval must not be claimed without verifying GitHub settings. The documented initial-publication sequence is not authorization to execute it. | `AGENTS.md` section 7, `docs/CLAUDE.md` Git and GitHub workflow section, this file |

### UI and visual design conventions (permanent, 2026-12-12; direction expanded 2026-12-12)

- Apply these rules to all future UI work unless the user explicitly changes them.
- **Visual direction:** minimalistic, neutral dark, slick and professional — visually appealing without being overdesigned.
- Primary appearance is a neutral dark theme built on carefully chosen graphite/near-black surfaces, neutral typography and a restrained cool blue accent. A light variant may exist, but dark is the default. Do not use the former warm charcoal/amber direction.
- Do not use decorative gradients or gradient backgrounds. Absolutely avoid generic AI-generated dashboard aesthetics.
- Do not use excessive glow, glassmorphism, oversized cards, unnecessary shadows, unnecessary animations or decorative visual elements.
- Maintain strong typography, spacing, alignment and hierarchy; use subtle borders and restrained surface contrast.
- Accent colours are purposeful only (primary actions, active navigation, focus rings, status), never decoration.
- Prioritise accessibility, readability, responsiveness and usability. Data tables are clean, structured and scannable.
- Apply the system consistently to every page, navigation element, form, table, dialog, notification and error state.
- Reuse installed shadcn/ui primitives. Ask before installing new shadcn components, adding UI libraries/dependencies, or hand-building components shadcn can provide.
- **Typography:** Geist Sans (primary) and Geist Mono (numerals/identifiers) are already configured via `next/font/google`; the type system is centralised as semantic `type-*` utilities in `src/app/globals.css`. Weights 400/500/600; sentence case; no arbitrary sizes; `tabular-nums` for IDs/tokens/costs/latency/timestamps; no display sizes above 30px.
- **Type scale:** page title `type-page` 28/36 600 -0.02em; section `type-section` 20/28 600 -0.015em; subheading `type-subheading` 16/24 500 -0.01em; body `type-body` 14/24 400; secondary `type-secondary` 13/20 400; label `type-label` 13/18 500; control `type-control` 13/16 500; table head `type-table-head` 12/16 600 +0.01em; table data `type-table` 13/20 400; meta `type-meta` 12/16 500 +0.01em.
- **Implementation status (2026-12-12, UI Slice 3):** the neutral dark palette with cool blue accent, centralized `type-*` utilities, responsive header/navigation with active state, handcrafted brand mark/SVG favicon, minimal home page, `/logs` presentation and filters, and branded route/global error plus not-found experiences are implemented. The filter bar uses shadcn `input`/`label`/`select` with the centralized type scale and neutral surfaces.

### Git and GitHub workflow (permanent, 2026-12-12)

- The canonical GitHub repository is `https://github.com/RajeshK1006/GateWay-`. The repository's Git username and email are already configured locally; do not change them.
- Never request, print, expose or store Git passwords, tokens or other credentials. Never assume credentials are available; verify the specific operation only when it is explicitly authorized.
- Preserve all existing local commits and history. Never initialize another repository, overwrite history, force-push or discard local commits.

**Initial publication (documented, not authorized or executed):**

1. Preserve all existing local project commits and history.
2. Publish the existing project history to the remote `master` branch.
3. Establish the `main`, `uat`, `qa` and `prod` branches.
4. Verify the branches and commit history after publication.

Inspect the local branch, commit history, remote configuration and GitHub repository state before publication, and report conflicts before proceeding.

**Branch responsibilities (intended only; no automatic promotion, deployment trigger or CI/CD behaviour is defined):**

| Branch | Responsibility |
|---|---|
| `master` | Initial publication of the existing local project history. |
| `main` | Primary integration branch and target for feature PRs. |
| `uat` | UAT environment branch. |
| `qa` | QA environment branch. |
| `prod` | Production environment branch. |

**Feature flow:** synchronize local `main` with remote `main`, create `feature/<short-kebab-name>`, implement only the approved task, follow all testing/Playwright/documentation rules, run regressions, review for unrelated changes, push only after explicit approval, open a PR targeting `main` only after explicit approval, review and merge through GitHub UI, then synchronize `main` before the next feature. Never branch from an outdated `main` or from another feature branch.

**Pull requests:** one feature per PR targeting `main`; the description summarizes the feature, implementation, testing and limitations; do not combine unrelated work; do not merge without the required review/approval policy; do not bypass branch protection or required checks. GitHub generally does not allow the PR author's own review to count as approval. Where one account creates the PR and administers the repository, distinguish formal approval by a separate authorized reviewer from the PR author merging via the GitHub UI where settings permit it; do not claim self-approval is possible without verifying the actual settings.

**Approval and safety:** never commit, push, create a remote, create or delete branches, or open, approve or merge PRs without explicit approval for that specific operation. Permission to implement a feature is not permission to push it; permission to create documentation is not permission to run Git operations. Before a push, show the branch, remote, commits and files; before a PR, show the source branch, target branch and change summary. Stop and wait for approval.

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

**Commit `672a91d` (feat(GW-08): log gateway requests to request_logs after response)**
- Created: `src/lib/db/index.ts`, `src/lib/gateway/log.ts`, `test-logging.mjs`.
- Modified: `package.json`, `src/app/api/v1/chat/completions/route.ts`, `PROJECT_CONTEXT.md`.

**Commit `e80517a` (feat(ui): add request logs page and neutral dark design system)**
- Created: `components.json`, `src/lib/utils.ts`, `src/lib/db/request-logs.ts`, `src/components/ui/{button,table,badge,skeleton}.tsx`, `src/components/{brand-mark,site-header,nav-links}.tsx`, `src/app/logs/{page,logs-content,request-logs-table}.tsx`, `src/app/icon.svg`, `test-logs.mjs`.
- Modified: `AGENTS.md`, `docs/CLAUDE.md`, `PROJECT_CONTEXT.md`, `package.json`, `package-lock.json`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`.
- Deleted: `src/app/favicon.ico` (replaced by `src/app/icon.svg`).

**Commit `404561f` (feat(ui): add branded error pages and error-experience tests)**
- Created: `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/not-found.tsx`, `test-errors.mjs`.
- Modified: `.gitignore` (ignores temporary `.test-errors-*` copies), `package.json` (`test:errors`), `PROJECT_CONTEXT.md`.

### Committed locally (not pushed)

- Created (UI Slice 3): `src/lib/logs/filters.ts`, `src/app/logs/logs-filters.tsx`, `src/components/ui/input.tsx`, `src/components/ui/label.tsx`, `src/components/ui/select.tsx`.
- Created (test split): `test-log-filters.mjs`, `test-logs-helpers.mjs`.
- Modified (UI Slice 3): `src/lib/db/request-logs.ts`, `src/app/logs/logs-content.tsx`, `src/app/logs/page.tsx` (filter-bar skeleton), `src/app/logs/request-logs-table.tsx` (adds `data-log-id` for tests), `test-logs.mjs` (page/infrastructure tests only, filter tests moved out), `package.json` (`test:logs` runs both files sequentially; adds `test:log-filters`), `PROJECT_CONTEXT.md`.
- The Slice 1 and Slice 2 design/error files are committed in `e80517a` and `404561f`.
- Exists locally but untracked/ignored: `.env.local` (ignored; contains local secret values, not inspected/recorded). `.env.example` remains ignored by `.env*` and is not tracked.
- No schema file or migration was modified in UI Slice 3. No package dependency changed; only generated shadcn component files were added.
- Temporary verification artifacts (`.tmp-*` inspection scripts, captured HTML and test output) were deleted and are not part of the repository.

### Playwright setup (committed locally, not pushed)

- Committed locally as `7097321` (`test(e2e): add Playwright smoke suite and runtime monitoring`); not pushed.
- Created: `playwright.config.ts`, `e2e/smoke.spec.ts`.
- Modified: `package.json` (adds `@playwright/test` devDependency and `test:e2e`, `test:e2e:headed`, `test:e2e:ui`, `test:e2e:report` scripts; all existing scripts preserved), `package-lock.json`, `.gitignore` (adds `/playwright-report/`, `/test-results/`, `/blob-report/`, `/playwright/.cache/`), `AGENTS.md` (section 11.5), `docs/CLAUDE.md` (Testing conventions and file map), `PROJECT_CONTEXT.md`.
- No application source, existing test (`test-*.mjs`), schema, migration or CI change. No secrets or environment values were read or printed.
- Chromium is installed locally in the Playwright browser cache (not committed).
- Final verification: `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:logs` (25/25) and `npm run test:e2e` (6/6) all passed on 2026-12-12.

## 13. Dependencies added, removed or upgraded

| Change | Package | Version | Why | Evidence |
|---|---|---|---|---|
| Added (devDependency) | `openai` | `^7.72.0` | Local test script (`test.mjs`) uses official OpenAI SDK. | `package.json`, commit `41f8367` |
| Added (dependency) | `@neondatabase/serverless` | `^1.2.2` | DEV Neon PostgreSQL connectivity verification script (`SELECT 1`) with Neon-aligned driver; approved by user. | `package.json`, `package-lock.json`, `scripts/verify-db.mjs` |
| Added (dependency) | `drizzle-orm` | `^0.45.4` | Runtime ORM/query layer per approved stack; required for Drizzle schema/migrations framework. | `package.json`, `package-lock.json` |
| Added (devDependency) | `drizzle-kit` | `^0.31.11` | Migration generation/status/apply CLI tooling (dev-time). | `package.json`, `package-lock.json` |
| Added (dependency set, user-approved) | `shadcn` | `^4.24.1` | shadcn/ui v4 CLI/runtime CSS entry used by `@import "shadcn/tailwind.css"`. | `package.json`, `components.json`, `src/app/globals.css` |
| Added (dependency, user-approved) | `radix-ui`, `cn`, `class-variance-authority`, `lucide-react`, `tw-animate-css` | `^1.8.4`, `^0.5.2`, `^0.7.1`, `^1.90.0`, `^1.4.0` | Required by the current shadcn/ui v4 initialization and UI primitives (`button`, `table`, `badge`, `skeleton`, `input`, `label`, `select`). | `package.json`, `components.json`, `src/components/ui/*` |
| Added (devDependency, user-approved) | `@playwright/test` | `1.66.0` | Browser E2E automation required by the permanent testing policy; Chromium is the only installed browser. | `package.json`, `package-lock.json`, `playwright.config.ts`, `e2e/smoke.spec.ts` |

No other dependency additions/removals/upgrades were made. **Task 5 added no dependencies**: the runtime DB client reuses `drizzle-orm` + `@neondatabase/serverless`, and the test suite uses Node's built-in `node:test`. **Task 6 added the shadcn/ui dependency set after explicit user approval**; **UI Slice 3 added the generated `input`, `label` and `select` component files using the already-installed `radix-ui` package, so no npm dependency or lockfile entry changed**. **The Playwright setup added only `@playwright/test@1.66.0` after explicit user approval**; Chromium was installed into the local Playwright browser cache. (npm install emitted peer-dependency warnings from the existing eslint ecosystem; npm reported 4 moderate vulnerabilities during drizzle-kit install — not remediated in these tasks.)

## 14. Required environment variables (names and purposes only)

| Variable | Purpose | Where used | Required now | Secret? |
|---|---|---|---|---|
| `GROQ_API_KEY` | Server-side Groq provider API key used to forward chat completion requests upstream. | `src/app/api/v1/chat/completions/route.ts` (`process.env.GROQ_API_KEY`) | Yes, for gateway forwarding to Groq | Yes |
| `DATABASE_URL` | PostgreSQL (Neon DEV) connection string used by the runtime Drizzle client to write and read `request_logs`, by the `/logs` page query, by the connectivity script, and by Drizzle Kit migrations. Missing/blank values skip runtime logging and make `/logs` show its generic unavailable state. | `src/lib/db/index.ts`; `src/lib/db/request-logs.ts`; `scripts/verify-db.mjs`; `drizzle.config.ts`; `.env.example` placeholder; `test-logs.mjs` | Yes, for request logging, the `/logs` page, and DEV DB work | Yes |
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
| 2026-12-12 (Task 6 verification) | `npm run lint` (Task 6 `/logs`) | **PASS** | `eslint` exited successfully with no reported errors. |
| 2026-12-12 (Task 6 verification) | `npm run build` (Task 6 `/logs`) | **PASS** | Next.js 16.5.1 (Turbopack) build succeeded; routes: `/` static, `/_not-found` static, `ƒ /api/v1/chat/completions` dynamic, and `◐ /logs` partial prerender (static shell + dynamic streamed content). |
| 2026-12-12 (Task 6 verification) | `npm run test:logs` (Task 6) | **PASS — 5/5** | Every run passed except one earlier run where a cold Neon request exceeded the 30s client timeout; a single retry-on-timeout was added to the test. Final run: 5 tests, 3 suites, 5 pass, 0 fail. Covers newest page, page 2 bounded/empty behavior, invalid page fallback, missing DB, wrong-password DB, and secret-leak assertions. |
| 2026-12-12 (Task 6 verification) | Manual production `next start` fetch of `/logs` | **PASS (informational)** | HTTP 200; real DEV rows rendered; timestamp `2026-12-12T05:34:11.179Z` displayed as `12 Dec 2026, 11:04:11 IST`; status `502` rendered as a red badge with the number visible; tokens/latency right-aligned. No secrets found. |
| 2026-12-12 (UI Slice 1 verification) | `npm run lint` | **PASS** | `eslint` exited successfully with no reported errors after the theme, layout, home, `/logs` and shadcn base changes. |
| 2026-12-12 (UI Slice 1 verification) | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack) build succeeded; routes: `/` static, `/_not-found` static, `ƒ /api/v1/chat/completions` dynamic, `○ /icon.svg` static, and `◐ /logs` partial prerender. |
| 2026-12-12 (UI Slice 1 verification) | `npm run test:logs` | **PASS — 5/5 (isolated copy)** | A direct run was cancelled because the user's running `next dev` on port 3000 holds Next.js's single dev lock; the suite spawns its own dev servers. Re-ran the same suite in a temporary project copy inside the repo with `node_modules` junctioned: 5 tests, 3 suites, 5 pass, 0 fail. No test or application change was needed. |
| 2026-12-12 (UI Slice 1 verification; theme revised same day) | Production `next start` fetch + headless-Chrome computed-style checks | **PASS (informational)** | Served `/` and `/logs`: titles `LLM Gateway` and `Request logs \| LLM Gateway`, `theme-color #0F0F0F`, `/icon.svg` 200 `image/svg+xml`, correct `aria-current` per route, page `h1` 28px/36px/600 at `-0.56px`, a neutral near-black body background (`lab(4.44 0 0)` with no warm tint), a blue primary action, and no page-level horizontal overflow at 1440×1000, 390×844 or 320×700. At 320px the header wraps the nav to a second row (89px tall) without overflow. The `/logs` table container scrolls horizontally on mobile (356px viewport vs 860px content at 390px; 286px vs 860px at 320px) instead of overflowing the page. Keyboard focus reveals the skip link. |
| 2026-12-12 (UI Slice 2 verification) | `npm run lint` | **PASS** | `eslint` exited successfully. An initial run flagged `@next/next/no-html-link-for-pages` for the two intentional full-document home links in `global-error.tsx`; the file now carries a narrowly scoped, commented disable and the final run passed. |
| 2026-12-12 (UI Slice 2 verification) | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack) build succeeded; routes: `/`, `/_not-found`, `ƒ /api/v1/chat/completions`, `○ /icon.svg`, and `◐ /logs`. The three new files compiled as expected. |
| 2026-12-12 (UI Slice 2 verification) | Production `next start` + headless Chrome: unknown URL | **PASS** | `GET /this-route-does-not-exist` returned HTTP 404 with title `Page not found \| LLM Gateway`, `robots noindex`, `Page not found` heading, `Back to home` (`/`) and `View request logs` (`/logs`), no raw stack/message/secret. Clicking both actions navigated to `/` and `/logs` respectively; `/logs` rendered its table with no page overflow. |
| 2026-12-12 (UI Slice 2 verification) | Isolated-copy route error boundary with temporary crash page | **PASS** | A dynamic route throwing `VERIFY_SECRET_MESSAGE_123` rendered `Something went wrong`, the `Try again` button, a `Back to home` link and a digest-only reference. `VERIFY_SECRET_MESSAGE_123`, raw stacks and sensitive config markers were absent from the DOM; console logging contained only the digest. Computed styles matched the design system; no overflow at 1440×1000 or 390×844. The temporary route/copy was deleted. |
| 2026-12-12 (UI Slice 2 verification) | Isolated-copy root `global-error` boundary with a client child throwing | **PASS** | Making `NavLinks` throw only in the browser triggered the custom global boundary: standalone dark document, `Something went wrong \| LLM Gateway` title, viewport meta, Geist fonts, brand header, `Try again`/`Back to home`, no raw `VERIFY_GLOBAL_SECRET_456` in the body. The page did not rely on the root layout (no primary nav). No overflow at 1440×1000 or 390×844. The temporary change/copy was deleted. |
| 2026-12-12 (UI Slice 2 verification) | Framework `/_global-error` fetch | **Informational** | The internal `/_global-error` route serves Next's built-in fallback HTML before hydration (status 500, title `500: This page couldn't load`), so it is not a valid way to preview the custom boundary. This is why the boundaries were verified via isolated crash routes instead. |
| 2026-12-12 (UI Slice 2 test suite) | `npm run test:errors` | **PASS — 3/3** | Node built-in `node:test` + headless Chrome/CDP. Final run: 3 tests, 2 suites, 3 pass, 0 fail, 0 skipped, 45.6s. Covers the HTTP 404 and its click-through actions, the route error boundary (digest-only UI, safe `[app]` log, retry, home recovery, mobile), and the root global-error boundary (standalone document, title/viewport/fonts/brand, no root nav, retry and full-document home recovery, mobile). Temporary copies were created and deleted automatically. |
| 2026-12-12 (UI Slice 2 test suite) | `npm run lint` (after adding `test-errors.mjs`) | **PASS** | `eslint` exited successfully. No application code was changed for the test suite. |
| 2026-12-12 (UI Slice 2 test suite) | `npm run build` (after adding `test-errors.mjs`) | **PASS** | Next.js 16.5.1 (Turbopack) build succeeded with the same routes: `/`, `/_not-found`, `ƒ /api/v1/chat/completions`, `○ /icon.svg`, `◐ /logs`. |
| 2026-12-12 (UI Slice 3 verification) | `npx tsc --noEmit` | **PASS** | Exited 0 with no TypeScript errors after adding the filter module, client filter bar and filtered Drizzle query. |
| 2026-12-12 (UI Slice 3 verification) | `npm run lint` | **PASS** | `eslint` exited successfully with no reported errors. |
| 2026-12-12 (UI Slice 3 verification) | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack) build succeeded. Routes unchanged: `/` static, `/_not-found` static, `ƒ /api/v1/chat/completions` dynamic, `○ /icon.svg` static, `◐ /logs` partial prerender. |
| 2026-12-12 (UI Slice 3 verification) | `npm run test:logs` | **PASS — 25/25** | `node --env-file=.env.local --test test-logs.mjs`: 25 tests, 4 suites, 25 pass, 0 fail, 0 skipped, 12.0s. Adds read-only DEV coverage for model and status exact filters, `from`/`to` IST boundaries, same-day inclusivity, search across model/user tag/feature tag, literal `%`/`_`/`\`, combined AND, no-match and invalid-range states, invalid-value fallback, filtered pagination preservation, and no active-filter summary when unfiltered. Five pure URL-rule tests cover canonical hrefs, page reset/preservation, trimming/capping, malformed values, repeated params and IST conversion. Existing page-2, missing-DB and wrong-password tests still pass. |
| 2026-12-12 (UI Slice 3 verification) | Production `next start` route checks | **PASS (informational)** | `GET /` = 200 with the `LLM Gateway` heading; `GET /logs` = 200 with 16 rendered DEV rows and visible `All models`/`All statuses`; `GET /logs?from=2026-12-13&to=2026-12-12` = 200 with the invalid-date-range message; `GET /definitely-missing` = 404 with the branded `Page not found`; `GET /api/v1/chat/completions` = 405 (route present). No secrets printed. The live `test:logging` suite was not rerun because it performs a real Groq request and writes new test rows, and Slice 3 did not touch the gateway or logger. |
| 2026-12-12 (UI Slice 3 verification) | Read-only DEV data inspection before testing | **PASS (informational)** | 16 rows, 2 models (`openai/gpt-oss-20b`, `stub-model`), 4 statuses (200/400/502/503), all dated 2026-12-12 IST; no `%`, `_` or `\` in searchable fields; 16 user-tag and 4 feature-tag values. The unfiltered query uses the `request_logs_pkey` index scan; no new index was proposed or created. |
| 2026-12-12 (test split verification) | `npm run test:log-filters` | **PASS — 20/20** | `node --env-file=.env.local --test test-log-filters.mjs`: 20 tests, 2 suites, 20 pass, 0 fail, ~7.0s. Covers the 15 DB-03 filter behavior tests and 5 pure URL-rule tests against read-only DEV. |
| 2026-12-12 (test split verification) | `npm run test:logs` | **PASS — 25/25** | `node --env-file=.env.local --test --test-concurrency=1 test-logs.mjs test-log-filters.mjs`: 25 tests, 5 suites, 25 pass, 0 fail, ~14.2s. The two files run sequentially so only one `next dev` server is active at a time. `npm run lint` and `npm run build` also passed after the split. |
| 2026-12-12 (testing policy documentation) | Documentation-only verification | **No automated tests run (documentation-only task)** | Inspected `package.json`, `node_modules` and the project root: Playwright was not installed or configured at that time (no `playwright`/`@playwright/test` dependency, no `playwright.config.*`, no Playwright test directory). Updated the three documentation files only. No application source, existing test, schema, migration or dependency changed, so no application suite was executed and no pass count is claimed. |
| 2026-12-12 (Playwright setup) | `npm install --save-dev @playwright/test` / `npx playwright install chromium` | **PASS** | Installed `@playwright/test@1.66.0`; `npx playwright --version` reported `1.66.0`. Chromium for Testing `160.0.8195.19` (Playwright chromium v1259) downloaded; no other browser installed. npm emitted existing eslint peer-dependency warnings only. |
| 2026-12-12 (Playwright setup) | `npm run lint` | **PASS** | Initial run flagged `react-hooks/rules-of-hooks` for the fixture's `use` parameter; renamed it to `provide` and the final `eslint` run completed with no errors. |
| 2026-12-12 (Playwright setup) | `npx tsc --noEmit` | **PASS** | Exited 0 with no TypeScript errors for `playwright.config.ts` and `e2e/smoke.spec.ts`. |
| 2026-12-12 (Playwright setup) | `npx playwright test --list` | **PASS** | Listed 6 tests: 3 smoke tests × `desktop-chromium` and `mobile-chromium`. |
| 2026-12-12 (Playwright dev-server guard) | Temporary `next dev` on port 3200 + `npx playwright test --list` | **PASS (guard blocked as intended)** | With another `next dev` running in this repository, the config exited with `Another next dev server is running in this repository.` and did not start the suite. The temporary server was stopped; no node processes remained. This confirms a different port does not bypass Next.js's single-dev-server restriction. |
| 2026-12-12 (Playwright setup) | `npm run test:e2e` | **PASS - 6/6** | `playwright test`: 6 passed, 0 failed, 0 skipped, 8.3s, 1 worker. `desktop-chromium` and `mobile-chromium` each passed home/navigation, `/logs` filter apply/clear and the intentional 404. WebServer started `next dev --hostname 127.0.0.1 --port 3100` (`.env.local` loaded) and stopped afterwards. Shared fixture reported no console errors, page errors, genuine failed requests or unexpected HTTP 4xx/5xx. |
| 2026-12-12 (Playwright setup regression) | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack) build completed; route set unchanged (`/`, `/_not-found`, `ƒ /api/v1/chat/completions`, `/icon.svg`, `◐ /logs`). |
| 2026-12-12 (Playwright setup regression) | `npm run test:logs` | **PASS - 25/25** | 25 tests, 5 suites, 25 pass, 0 fail, 0 skipped (Node built-in `node:test`, sequential `--test-concurrency=1`) against read-only Neon DEV. Existing suites were not modified. |

**Automated suites available:** `npm run test:logging` (Node built-in `node:test`) runs `test-logging.mjs`; it requires `.env.local` with `DATABASE_URL` and `GROQ_API_KEY`, spawns isolated `next dev` servers, and uses a local stub provider for deterministic failure cases. Last run on 2026-12-12: 10 tests, 10 pass, 0 fail. `npm run test:logs` runs `test-logs.mjs` and `test-log-filters.mjs` sequentially with `--test-concurrency=1`; they require `DATABASE_URL` only, start normal/missing-DB/wrong-password dev servers one at a time, perform read-only HTTP checks against DEV, and import the pure TS filter module for URL-rule tests (Node 26 strips the types). `test-logs-helpers.mjs` holds their shared server, fetch and DEV-query helpers. Last run on 2026-12-12: 25 tests, 5 suites, 25 pass, 0 fail. `npm run test:log-filters` runs only the filter file: 20 tests, 2 suites, 20 pass. `npm run test:errors` runs `test-errors.mjs`; it needs no app credentials but requires Node 22+ and Chrome/Chromium/Edge (or `CHROME_PATH`), builds temporary crash copies, and uses headless Chrome over CDP. Last run: 3 tests, 3 pass, 0 fail. `npm run test:e2e` runs `e2e/smoke.spec.ts` with `@playwright/test@1.66.0` and Chromium only; `playwright.config.ts` starts its own `next dev` on `127.0.0.1:3100`, runs `desktop-chromium` and `mobile-chromium` with one worker and no retries, and fails on console errors, page errors, genuine failed requests and unexpected HTTP 4xx/5xx. Last run on 2026-12-12: 6 tests, 6 pass, 0 fail, 0 skipped, 8.3s. Do not run Playwright while another `next dev` server is running in this repository. Vitest/Jest/GitHub Actions remain absent. Playwright is the required browser tool for future UI/runtime changes and is now installed and configured.

## 16. Known issues and limitations

- No gateway authentication/rate limiting/budget enforcement/costing yet (major PRD requirements pending). Request logging exists for the current unauthenticated slice.
- Gateway currently accepts any non-empty `model` and forwards it to Groq only (no model registry, no Gemini routing).
- No streaming support.
- Runtime logging uses a lazy Neon HTTP Drizzle client (`src/lib/db/index.ts`). `request_logs` is applied in DEV; QA/UAT/PROD have not been migrated. Logging is best-effort via `after()`, so a log row may be dropped if the process stops immediately after the response, and `cost_inr` is always `0` until GW-09.
- No Redis integration.
- `/logs` exists but is **not authenticated or org-scoped**: it is publicly reachable and shows metadata for every row in `request_logs`, regardless of `org_id`/`team_id` (both are currently NULL). Do not deploy this route publicly until auth/access control is added. The route intentionally does not accept an `org_id` URL parameter.
- `/logs` shows only model, HTTP status, prompt/completion tokens, latency, and timestamp. It does not yet show cost, provider, tags, or team/user columns. These depend on GW-09 and auth.
- `/logs` filters are applied server-side and are not authenticated or org-scoped. Distinct model/status options are global across all rows, matching the current unscoped page; when auth lands they must be scoped to the authenticated organisation.
- The search filter uses leading-wildcard `ILIKE` across `model`, `user_tag` and `feature_tag`, which cannot use a btree index. This is acceptable at the current DEV volume; add a trigram/full-text index only after real query patterns and performance measurements justify a separate reviewed migration.
- Each `/logs` request performs two reads (distinct filter options plus the 50-row page). If option-query cost becomes material, cache the option sets or fetch them alongside the page; no caching or speculative index was added in Slice 3.
- `/logs` uses offset pagination (50 rows/page) and orders by `id DESC`. Keyset pagination may be needed at larger volumes; no standalone `created_at` index was added.
- shadcn/ui is installed. UI Slice 1 provides a neutral dark-only theme with a cool blue accent, header and primary navigation, but there is no sidebar/dashboard shell and no theme toggle. `--background` etc. retain a neutral light definition that is currently unused; the `dark` class and `color-scheme: dark` are always applied.
- Branded route-level (`error.tsx`), root-level (`global-error.tsx`) and 404 (`not-found.tsx`) experiences are implemented. Because the framework `/_global-error` route serves its fallback before hydration, the boundaries were verified in an isolated in-repo copy with temporary crash routes rather than through a permanently committed crash page. `global-error` cannot use client-side navigation or inherit the root layout, so it duplicates the minimal document/brand header and depends on its own `globals.css` import and font instances. `/logs` still has no authenticated org scoping.
- On narrow screens the `/logs` table relies on horizontal scrolling inside its container (356px visible vs ~860px content at 390px wide). This is intentional for metadata density but may need a responsive column strategy later.
- `test-logs.mjs` and `test-log-filters.mjs` each spawn their own `next dev` servers, so `npm run test:logs` runs them sequentially with `--test-concurrency=1`. They cannot run while another `next dev` holds the project's single dev lock; the Slice 1 verification used an isolated copy. Keep the sequential flag before wiring the suite into CI or running it alongside a dev server.
- The "next page exists" test branch cannot be exercised with the current DEV dataset (fewer than 51 rows). The test asserts the small-dataset branch and switches to the multi-page branch automatically if the table grows past 50 rows. The same limit means filtered multi-page navigation is covered through URL/href rules and an empty filtered page 2 rather than with more than 50 matching rows.
- One earlier `/logs` test run hit a cold-Neon 30s timeout; `test-logs.mjs` now retries once on timeout, but external Neon latency can still make the suite flaky.
- `test-errors.mjs` builds two temporary crash copies and drives headless Chrome over CDP; it needs Node 22+ and Chrome/Chromium/Edge (override with `CHROME_PATH`). If no browser is found, the 404 HTTP assertions still run and the browser-only tests are skipped. It is not wired into CI. This CDP harness predates the permanent testing policy; new UI/runtime work must use Playwright instead.
- Only the logging, `/logs`, error-experience and Playwright smoke suites exist; there are still no unit tests or CI workflow. The Playwright suite is currently a setup-verification smoke suite (3 journeys × 2 projects), not full product-journey coverage; expand it as UI/runtime features land. Playwright is installed and configured, and manual browser verification remains mandatory for UI work.
- `test.mjs` is a manual script, not a CI test; it depends on local server + real Groq key + network.
- `.env.local` exists locally (ignored) and now contains a local `DATABASE_URL` entry (presence only observed; value not inspected/recorded). Real key validity for Groq/DB depends on local config.
- `docs/LLM Gateway v1 — BRD & PRD.pdf` requested by handover instructions is missing; repo has `docs/brd.md` and `docs/prd.md` instead.
- The GitHub repository is documented as `https://github.com/RajeshK1006/GateWay-`, but the local workspace has no configured Git remote yet and nothing has been pushed. Initial publication is pending explicit approval and the pre-publication inspection described in the Git/GitHub workflow.
- Build emits a lockfile-root warning due to detected parent lockfile; not addressed (not part of this task).

## 17. Exact next recommended development task

**Initial GitHub publication (documented, awaiting explicit approval):** publish the existing local history to `https://github.com/RajeshK1006/GateWay-` on `master`, then establish `main`, `uat`, `qa` and `prod`, preserving all local commits. Before executing, inspect the local branch/history/remote configuration and the GitHub repository state, and report any conflicts. This publication is not authorized yet.

**Immediate next task (proposed, awaiting approval):** UI Slice 3 (server-side `/logs` model/status/date/search filtering, the three approved shadcn form primitives, the dedicated filter test suite, and the loading-skeleton key fix) is committed locally and not pushed. Do not start another implementation slice until the user approves.

**Testing prerequisite for the next UI/runtime task:** Playwright plus manual browser verification are now available and required for UI and runtime-affecting changes. Run `npm run test:e2e` after such changes, with no other `next dev` server running in this repository, and perform manual browser verification separately. Do not substitute the legacy CDP harness or an ad-hoc script for Playwright.

**Next product task after UI enhancement (Week 1, task 6 per `docs/CLAUDE.md`):** build the `models` table and GW-09 real cost calculation (INR), then extend `/logs` (and later dashboard views) to show cost without changing the gateway response contract. The user must provide/approve pricing data and the migration.

**Hard prerequisite before any public deployment:** add authentication/access control and filter `/logs` by the authenticated user's `org_id` on the server (never from URL params), including the distinct filter-option queries. The current `/logs` route is a local/demo slice and must not be exposed publicly.

Later dashboard work: DB-02 team/org filters and remaining columns, DB-01 KPI cards/spend charts, then teams/keys pages. Keep the approved restrained UI rules and the existing `src/app` folder layout. Do not change the `request_logs` schema or add indexes without a demonstrated query need and a separate reviewed migration.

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
10. Follow the permanent testing and verification rules in `AGENTS.md` section 11 and the Testing conventions in `docs/CLAUDE.md`. Playwright is installed and configured (`npm run test:e2e`); do not run it while another `next dev` server is running in this repository, and do not add testing dependencies or change the testing setup without approval.
11. Follow the permanent Git and GitHub workflow in `AGENTS.md` section 7 and `docs/CLAUDE.md`. Never perform any Git/GitHub operation (commit, push, remote, branch, PR, approval or merge) without explicit approval for that specific operation. Initial publication to `https://github.com/RajeshK1006/GateWay-` is not yet authorized; inspect the local branch/history/remote and GitHub state first, report conflicts, and preserve all existing history.

Also follow the permanent rule: **PROJECT_CONTEXT.md is the authoritative project handover document. Read it before starting work and update it after every completed implementation task, recording verified changes, tests, limitations and the next recommended task. Preserve chronological history and never invent project state.**
