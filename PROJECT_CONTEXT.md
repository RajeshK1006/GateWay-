# PROJECT_CONTEXT.md

Current state only; read `AGENTS.md` first. Last updated: 2026-12-22 (S6a Clerk auth wiring on `feature/au-01-clerk-auth`; PR into `dev` pending). Older detail and dated history: `docs/history/PROJECT_HISTORY.md`.

Status vocabulary: **Implemented** (code exists) · **Tested** (tests run) · **Verified** (confirmed with evidence) · **Pending** (not started) · **In progress** (partial) · **Blocked** (needs decision/input).

## Branch and promotion state

| Branch | Commit | State |
|---|---|---|
| `main` | `8061e78` (PR #5) | Stable. PRs #1–#5 squash-merged: `d1c9ca6`, `9e7d34b`, `78394fe`, `bc59f1f`, `8061e78`. |
| `dev` | `703cbbd` (PR #11) | Integration branch; PR #9 added the dev-branch workflow, PR #10 split docs by topic, PR #11 moved standalone tests into `tests/`. |
| `feature/au-01-clerk-auth` | from `703cbbd` | S6a Clerk auth wiring; PR into `dev` pending review/merge. |
| `qa` | `69e0560` (PR #6) | Promotion merge commit; contains `8061e78`. |
| `uat` | `84c32f7` (PR #7) | Promotion merge commit; contains `8061e78`. |
| `prod` | `cc2b241` (PR #8) | Promotion merge commit; contains `8061e78`. |
| `master` | `415423d` | Initial publication; unused. |

Local `main`, `dev`, `master` match origin; local `qa`, `uat`, `prod` are behind (`2452df7`, `260099e`, `fc0487c`). Only remote is `origin`; old feature/fix tips preserved. No deployment exists.

## Migrations applied per environment

- **DEV:** `0000_request_logs`, `0001_models`, `0002_models_provider_model_unique` applied and verified; approved pricing seed executed (2 rows: groq `openai/gpt-oss-20b`, `openai/gpt-oss-120b`).
- **QA, UAT, PROD:** none applied; seed never run. Rules and details: `docs/database.md`.

## Features implemented and verified

- **GW-01/GW-06 gateway** `POST /api/v1/chat/completions`: 400 `invalid_request` on invalid JSON/body, OpenAI error shape, provider forwarding with server-side key, upstream status/body/content-type passthrough.
- **GW-05 model routing:** `<provider>/<model_name>` split at the first `/`, exact `models` lookup, configured providers only (`groq`); 400 `model_not_found` with sorted valid ids; 503 `model_lookup_unavailable` on missing/failed DB; provider never called on rejection.
- **GW-08/GW-10 logging:** one metadata-only `request_logs` row per request via `after()`; never throws; `x-gw-user`/`x-gw-feature` tags stored.
- **GW-09 cost:** `models` pricing table, `cost_inr` stored `numeric(12,6)` via exact BigInt math, `/logs` Cost rounded half-up to 4 decimals, approved seed script.
- **DB resilience:** `describeDbError()` safe categories; `withDbRetry()` one retry for timeout/network only on model lookup/listing, `/logs` queries and the log insert.
- **AU-01 S6a (Clerk auth wiring):** Clerk dev instance, `/sign-in` and `/sign-up` pages with shared dark/Geist appearance; `src/proxy.ts` protects `/logs`, `/teams`, `/keys` while `/`, auth pages and `/api/v1/*` stay public; `/logs` re-checks server `auth()`; header shows signed-in nav + Clerk user menu or a signed-out `Sign in` link; login/logout redirects. No DB tables or user/org provisioning yet (S6b/S6c).
- **DB-02/DB-03 `/logs`:** server-rendered, newest-first, 50-row offset pagination, IST timestamps, status badges; URL filters (exact model, exact status, inclusive IST date range, 100-char search across model/user tag/feature tag); filter-preserving pagination.
- **UI Slice 1–3:** neutral dark design system, `type-*` typography, header/nav, brand mark and SVG favicon, minimal home page.
- **Error experience:** branded `error.tsx`, `global-error.tsx`, `not-found.tsx`; digest-only, no raw messages.
- **Tooling:** Drizzle migrations (3 applied in DEV), shadcn/ui, Clerk + `@clerk/testing`, Playwright (1.66.0, Chromium only; signed-in global Clerk state + signed-out auth spec), Node `node:test` suites.

**Not implemented:** GW-02 key auth, GW-03 rate limit, GW-04 budget, GW-07 streaming; AU-01 S6b (`users` + audit FKs) and S6c (orgs/memberships + first-visit provisioning); TM-01, KY-01, RB-01; DB-01 KPIs/charts; PY-01; Zod validation. No Redis, Auth.js, Razorpay, Recharts, Gemini, Vitest or GitHub Actions.

## Test suites and latest counts

| Suite | Files | Latest result |
|---|---|---|
| `npm run test:auth` | `tests/integration/test-auth.mjs` | 6/6 (2026-12-22) |
| `npm run test:db-resilience` | `tests/unit/test-db-resilience.mjs` | 9/9 (2026-12-22) |
| `npm run test:cost` | `tests/unit/test-cost.mjs` | 24/24 (2026-12-22) |
| `npm run test:logging` | `tests/integration/test-logging.mjs` | 12/12 (2026-12-22) |
| `npm run test:routing` | `tests/integration/test-routing.mjs` | 8/8 (2026-12-22) |
| `npm run test:logs` | `tests/integration/test-logs.mjs`, `tests/integration/test-log-filters.mjs` | 26/26 (2026-12-22) |
| `npm run test:log-filters` | `tests/integration/test-log-filters.mjs` | 20/20 (2026-12-22) |
| `npm run test:models` | `tests/integration/test-models.mjs` | 2/2 (2026-12-22) |
| `npm run test:errors` | `tests/integration/test-errors.mjs` | 3/3 (2026-12-22) |
| `npm run test:e2e` | `e2e/smoke.spec.ts`, `e2e/auth.spec.ts` | 12/12 in 36.2s (2026-12-22) |

All suites above, `npm run lint`, `npx tsc --noEmit` and `npm run build` passed on 2026-12-22. Manual Chromium checks passed at 1440×1000 and Pixel 5 (signed-out `/logs` redirect, sign-in, sign-out, sign-up with throwaway Clerk test user then deleted, header states, 0 overflow, clean console/network). Rules and file map: `docs/testing.md`.

## Open known issues

- `/logs` now requires Clerk sign-in, but any signed-in user still sees all rows: no `users`/`orgs`/`memberships` tables, no first-visit provisioning and no org scoping yet (S6b/S6c/S10). Do not deploy it publicly until S10.
- No gateway auth, rate limiting or budget enforcement; `org_id`/`team_id`/`key_id` stay NULL in logs. No streaming (GW-07).
- Clerk is a development instance (strict usage limits; not for production). Node `/logs` tests and Playwright require the Clerk/E2E env vars and network access to Clerk; missing env or unreachable Clerk fails the suites.
- `scripts/seed-models.mjs` is repeatable but not concurrency-safe.
- `/logs`: offset pagination; two reads per request; leading-wildcard `ILIKE` search (no index); no provider, tags, team or user columns; horizontal table scroll on narrow screens.
- Pre-existing production `next start` logs `[logs] failed to load request logs (...)` once per `/logs` request though the page renders; not in `next dev`.
- `tests/integration/test-errors.mjs` is a legacy CDP harness updated to load `.env.local` and follow signed-out auth behavior; E2E covers smoke + auth journeys only; no CI workflow. `scripts/try-gateway.mjs` is manual (local server, Groq key, network).
- `USD_TO_INR` exists only in ignored `.env.local`; absent rate records `cost_inr = 0`. Build has a lockfile-root warning; not addressed.

## Decisions pending

None from `docs/plans/week2.md` §12: all confirmed 2026-12-22 (Clerk dev instance; orgs/roles in our tables; just-in-time rows, no webhooks; audit FKs on all tables in S6b; unique exceptions approved; `@clerk/nextjs`, `@clerk/testing`, Zod approved; S6a/S6b/S6c split and `0003`–`0007` renumbering). See `docs/plans/week2.md` §2/§12.

Deploy to Vercel only after Week 2 gateway key auth (GW-02).

## Exact next task

1. Review/merge the S6a PR into `dev`.
2. Week 2 slice S6b — `users` table (`0003_users`) + audit-column FKs on all tables (`0004_audit_user_fks`) per `docs/plans/week2.md`; migration application to DEV needs explicit approval.
