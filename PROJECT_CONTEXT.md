# PROJECT_CONTEXT.md

Current state only; read `AGENTS.md` first. Last updated: 2026-12-23 (S6c orgs/memberships + first-visit org provisioning on `feature/au-01-org-provisioning`; PR into `dev` pending). Older detail and dated history: `docs/history/PROJECT_HISTORY.md`.

Status vocabulary: **Implemented** (code exists) · **Tested** (tests run) · **Verified** (confirmed with evidence) · **Pending** (not started) · **In progress** (partial) · **Blocked** (needs decision/input).

## Branch and promotion state

| Branch | Commit | State |
|---|---|---|
| `main` | `8061e78` (PR #5) | Stable. PRs #1–#5 squash-merged: `d1c9ca6`, `9e7d34b`, `78394fe`, `bc59f1f`, `8061e78`. |
| `dev` | `10f689b` (PR #13) | Integration branch; PR #12 merged S6a Clerk auth wiring, PR #13 merged S6b users + audit FKs. |
| `feature/au-01-org-provisioning` | from `10f689b` | S6c `orgs`/`memberships` + first-visit org provisioning; PR into `dev` pending review/merge. |
| `qa` | `69e0560` (PR #6) | Promotion merge commit; contains `8061e78`. |
| `uat` | `84c32f7` (PR #7) | Promotion merge commit; contains `8061e78`. |
| `prod` | `cc2b241` (PR #8) | Promotion merge commit; contains `8061e78`. |
| `master` | `415423d` | Initial publication; unused. |

Local `main`, `dev`, `master` match origin; local `qa`, `uat`, `prod` are behind (`2452df7`, `260099e`, `fc0487c`). Only remote is `origin`; old feature/fix tips preserved. No deployment exists.

## Migrations applied per environment

- **DEV:** `0000_request_logs`, `0001_models`, `0002_models_provider_model_unique`, `0003_users`, `0004_audit_user_fks`, `0005_orgs_memberships` applied and verified; approved pricing seed executed (2 rows: groq `openai/gpt-oss-20b`, `openai/gpt-oss-120b`).
- **QA, UAT, PROD:** none applied; seed never run. Rules and details: `docs/database.md`.

## Features implemented and verified

- **GW-01/GW-06 gateway** `POST /api/v1/chat/completions`: 400 `invalid_request` on invalid JSON/body, OpenAI error shape, provider forwarding with server-side key, upstream status/body/content-type passthrough.
- **GW-05 model routing:** `<provider>/<model_name>` split at the first `/`, exact `models` lookup, configured providers only (`groq`); 400 `model_not_found` with sorted valid ids; 503 `model_lookup_unavailable` on missing/failed DB; provider never called on rejection.
- **GW-08/GW-10 logging:** one metadata-only `request_logs` row per request via `after()`; never throws; `x-gw-user`/`x-gw-feature` tags stored. `org_id`/`team_id`/`key_id` stay NULL until auth.
- **GW-09 cost:** `models` pricing table, `cost_inr` stored `numeric(12,6)` via exact BigInt math, `/logs` Cost rounded half-up to 4 decimals, approved seed script.
- **DB resilience:** `describeDbError()` safe categories; `withDbRetry()` one retry for timeout/network only on model lookup/listing, `/logs` queries, user/org reads and the log insert; org create not retried.
- **AU-01 S6a (Clerk auth wiring):** Clerk dev instance, `/sign-in` and `/sign-up` pages with shared dark/Geist appearance; `src/proxy.ts` protects `/logs`, `/teams`, `/keys` while `/`, auth pages and `/api/v1/*` stay public; `/logs` re-checks server `auth()`; header shows signed-in nav + Clerk user menu or a signed-out `Sign in` link; login/logout redirects.
- **AU-01 S6b (users + audit FKs):** `users` table with unique `clerk_user_id`; six `created_by`/`updated_by` → `users.id` FKs on `users`, `models`, `request_logs` (`ON DELETE SET NULL`, no FK indexes); `getOrCreateUser(clerkUserId, loadProfile)` selects first and calls Clerk `currentUser()` only when the row is missing; `/logs` provisions the row and redirects signed out or shows the generic error state on failure. Email/name are insert-only.
- **AU-01 S6c (orgs/memberships):** `orgs` + `memberships` tables (`0005_orgs_memberships`): unique `(org_id, user_id)`, approved partial unique index `memberships_one_owned_org_per_user` on `user_id WHERE role = 'owner'`, FKs with `org_id`/`user_id` `ON DELETE NO ACTION` and audit FKs `ON DELETE SET NULL`; `src/lib/auth/roles.ts` (`ROLES`, `normalizeRole`, `requireValidRole`) enforces `owner`/`team_lead` normalization on writes and normalized comparison on reads; `getOrCreateOwnedOrg()` selects the user's owner membership or creates org (`plan = 'free'`, `<first name>'s org` / email-local-part / `My org`, audit user ids) + owner membership in one atomic SQL CTE, re-selecting on unique violation (no orphan orgs, no interactive transaction); `getCurrentMembership()` (React `cache()`) returns `{ userId, orgId, role }`; `/logs` provisions membership and keeps the generic error state + safe `[logs] failed to provision user` log.
- **DB-02/DB-03 `/logs`:** server-rendered, newest-first, 50-row offset pagination, IST timestamps, status badges; URL filters (exact model, exact status, inclusive IST date range, 100-char search across model/user tag/feature tag); filter-preserving pagination.
- **UI Slice 1–3:** neutral dark design system, `type-*` typography, header/nav, brand mark and SVG favicon, minimal home page.
- **Error experience:** branded `error.tsx`, `global-error.tsx`, `not-found.tsx`; digest-only, no raw messages.
- **Tooling:** Drizzle migrations (6 applied in DEV), shadcn/ui, Clerk + `@clerk/testing`, Playwright (1.66.0, Chromium only; signed-in global Clerk state + signed-out auth spec), Node `node:test` suites, `*.sql text eol=lf` to keep migration hashes stable on Windows.

**Not implemented:** GW-02 key auth, GW-03 rate limit, GW-04 budget, GW-07 streaming; TM-01 teams (S7), KY-01 keys (S8), RB-01; DB-01 KPIs/charts; PY-01; SD-01 seed; Zod validation. No Redis, Auth.js, Razorpay, Recharts, Gemini, Vitest or GitHub Actions.

## Test suites and latest counts

| Suite | Files | Latest result |
|---|---|---|
| `npm run test:auth` | `tests/integration/test-auth.mjs` | 6/6 (2026-12-23) |
| `npm run test:users` | `tests/integration/test-users.mjs` | 10/10 (2026-12-23) |
| `npm run test:orgs` | `tests/integration/test-orgs.mjs` | 11/11 (2026-12-23) |
| `npm run test:roles` | `tests/unit/test-roles.mjs` | 3/3 (2026-12-23) |
| `npm run test:db-resilience` | `tests/unit/test-db-resilience.mjs` | 9/9 (2026-12-23) |
| `npm run test:cost` | `tests/unit/test-cost.mjs` | 24/24 (2026-12-23) |
| `npm run test:logging` | `tests/integration/test-logging.mjs` | 12/12 (2026-12-23) |
| `npm run test:routing` | `tests/integration/test-routing.mjs` | 8/8 (2026-12-23) |
| `npm run test:logs` | `tests/integration/test-logs.mjs`, `tests/integration/test-log-filters.mjs` | 26/26 (2026-12-23) |
| `npm run test:log-filters` | `tests/integration/test-log-filters.mjs` | 20/20 (2026-12-23) |
| `npm run test:models` | `tests/integration/test-models.mjs` | 2/2 (2026-12-23) |
| `npm run test:errors` | `tests/integration/test-errors.mjs` | 3/3 (2026-12-23) |
| `npm run test:e2e` | `e2e/smoke.spec.ts`, `e2e/auth.spec.ts` | 12/12 (2026-12-23) |

All suites above, `npm run lint`, `npx tsc --noEmit` and `npm run build` passed on 2026-12-23. Playwright reported 12/12 passed with no browser console errors, uncaught page errors, failed network requests or unexpected 4xx/5xx. Manual browser sign-in with the user's own account was not performed because no non-test Clerk credentials are available locally; read-only DEV queries confirmed the E2E account's single owned org/membership (ids only). Rules and file map: `docs/testing.md`.

## Open known issues

- `/logs` requires Clerk sign-in and creates the signed-in user's `users` row plus their owned org/owner membership, but any signed-in user still sees all rows: no org scoping yet (S10). Do not deploy it publicly until S10. Existing users with a row but no org get their org on their next visit; no backfill.
- `users.email`/`users.name` are captured on first visit only and not synced on later visits. No indexes exist on audit FK columns, so deleting a user scans `request_logs` (accepted for now, revisit with real data).
- Membership role writes must go through `requireValidRole()`/`normalizeRole()` because the partial unique index matches `role = 'owner'` exactly; no team memberships exist yet (`team_lead` arrives with S7+). Deleting a user or org is blocked by `memberships` `NO ACTION` FKs until memberships are removed first.
- No gateway auth, rate limiting or budget enforcement; `org_id`/`team_id`/`key_id` stay NULL in logs. No streaming (GW-07).
- Clerk is a development instance (strict usage limits; not for production). Node `/logs` tests and Playwright require the Clerk/E2E env vars and network access to Clerk; missing env or unreachable Clerk fails the suites.
- `scripts/seed-models.mjs` is repeatable but not concurrency-safe.
- `/logs`: offset pagination; two reads per request; leading-wildcard `ILIKE` search (no index); no provider, tags, team or user columns; horizontal table scroll on narrow screens.
- Pre-existing production `next start` logs `[logs] failed to load request logs (...)` once per `/logs` request though the page renders; not in `next dev`.
- `tests/integration/test-errors.mjs` is a legacy CDP harness updated to load `.env.local` and follow signed-out auth behavior; E2E covers smoke + auth journeys only; no CI workflow. `scripts/try-gateway.mjs` is manual (local server, Groq key, network).
- `USD_TO_INR` exists only in ignored `.env.local`; absent rate records `cost_inr = 0`. Build has a lockfile-root warning; not addressed.

## Decisions pending

None from `docs/plans/week2.md` §12: all confirmed 2026-12-22 (Clerk dev instance; orgs/roles in our tables; just-in-time rows, no webhooks; audit FKs on all tables in S6b; unique exceptions approved, partial unique owner index approved 2026-12-23; `@clerk/nextjs`, `@clerk/testing`, Zod approved; S6a/S6b/S6c split and `0003`–`0007` renumbering). See `docs/plans/week2.md` §2/§12.

Deploy to Vercel only after Week 2 gateway key auth (GW-02).

## Exact next task

1. Review/merge the S6c PR into `dev`.
2. Week 2 slice S7 — `teams` table (`0006_teams`, plus `memberships.team_id` FK) and `/teams` page per `docs/plans/week2.md`; migration application to DEV needs explicit approval.
