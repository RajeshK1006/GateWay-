# PROJECT_CONTEXT.md

Current state only; read `AGENTS.md` first. Last updated: 2026-12-23 (S7 teams + `/teams` page on `feature/tm-01-teams`; PR into `dev` pending). Older detail and dated history: `docs/history/PROJECT_HISTORY.md`.

Status vocabulary: **Implemented** (code exists) · **Tested** (tests run) · **Verified** (confirmed with evidence) · **Pending** (not started) · **In progress** (partial) · **Blocked** (needs decision/input).

## Branch and promotion state

| Branch | Commit | State |
|---|---|---|
| `main` | `8061e78` (PR #5) | Stable. PRs #1–#5 squash-merged: `d1c9ca6`, `9e7d34b`, `78394fe`, `bc59f1f`, `8061e78`. |
| `dev` | `2909eac` (PR #14) | Integration branch; PR #12 merged S6a Clerk auth wiring, PR #13 merged S6b users + audit FKs, PR #14 merged S6c orgs/memberships + first-visit org provisioning. |
| `feature/tm-01-teams` | from `2909eac` | S7 `teams` + `memberships.team_id` + `/teams` page; PR into `dev` pending review/merge. |
| `qa` | `69e0560` (PR #6) | Promotion merge commit; contains `8061e78`. |
| `uat` | `84c32f7` (PR #7) | Promotion merge commit; contains `8061e78`. |
| `prod` | `cc2b241` (PR #8) | Promotion merge commit; contains `8061e78`. |
| `master` | `415423d` | Initial publication; unused. |

Local `main`, `dev`, `master` match origin; local `qa`, `uat`, `prod` are behind (`2452df7`, `260099e`, `fc0487c`). Only remote is `origin`; old feature/fix tips preserved. No deployment exists.

## Migrations applied per environment

- **DEV:** `0000_request_logs`, `0001_models`, `0002_models_provider_model_unique`, `0003_users`, `0004_audit_user_fks`, `0005_orgs_memberships`, `0006_teams` applied and verified; approved pricing seed executed (2 rows: groq `openai/gpt-oss-20b`, `openai/gpt-oss-120b`).
- **QA, UAT, PROD:** none applied; seed never run. Rules and details: `docs/database.md`.

## Features implemented and verified

- **GW-01/GW-06 gateway** `POST /api/v1/chat/completions`: 400 `invalid_request` on invalid JSON/body, OpenAI error shape, provider forwarding with server-side key, upstream status/body/content-type passthrough.
- **GW-05 model routing:** `<provider>/<model_name>` split at the first `/`, exact `models` lookup, configured providers only (`groq`); 400 `model_not_found` with sorted valid ids; 503 `model_lookup_unavailable` on missing/failed DB; provider never called on rejection.
- **GW-08/GW-10 logging:** one metadata-only `request_logs` row per request via `after()`; never throws; `x-gw-user`/`x-gw-feature` tags stored. `org_id`/`team_id`/`key_id` stay NULL until auth.
- **GW-09 cost:** `models` pricing table, `cost_inr` stored `numeric(12,6)` via exact BigInt math, `/logs` Cost rounded half-up to 4 decimals, approved seed script.
- **DB resilience:** `describeDbError()` safe categories; `withDbRetry()` one retry for timeout/network only on model lookup/listing, `/logs` and teams reads, user/org reads and the log insert; org/team creates not retried.
- **AU-01 S6a (Clerk auth wiring):** Clerk dev instance, `/sign-in` and `/sign-up` pages with shared dark/Geist appearance; `src/proxy.ts` protects `/logs`, `/teams`, `/keys` while `/`, auth pages and `/api/v1/*` stay public; `/logs` re-checks server `auth()`; header shows signed-in nav + Clerk user menu or a signed-out `Sign in` link; login/logout redirects.
- **AU-01 S6b (users + audit FKs):** `users` table with unique `clerk_user_id`; six `created_by`/`updated_by` → `users.id` FKs on `users`, `models`, `request_logs` (`ON DELETE SET NULL`, no FK indexes); `getOrCreateUser(clerkUserId, loadProfile)` selects first and calls Clerk `currentUser()` only when the row is missing; `/logs` provisions the row and redirects signed out or shows the generic error state on failure. Email/name are insert-only.
- **AU-01 S6c (orgs/memberships):** `orgs` + `memberships` tables (`0005_orgs_memberships`): unique `(org_id, user_id)`, approved partial unique index `memberships_one_owned_org_per_user` on `user_id WHERE role = 'owner'`, FKs with `org_id`/`user_id` `ON DELETE NO ACTION` and audit FKs `ON DELETE SET NULL`; `src/lib/auth/roles.ts` (`ROLES`, `normalizeRole`, `requireValidRole`) enforces `owner`/`team_lead` normalization on writes and normalized comparison on reads; `getOrCreateOwnedOrg()` selects the user's owner membership or creates org (`plan = 'free'`, `<first name>'s org` / email-local-part / `My org`, audit user ids) + owner membership in one atomic SQL CTE, re-selecting on unique violation (no orphan orgs, no interactive transaction); `getCurrentMembership()` (React `cache()`) returns `{ userId, orgId, role }`; `/logs` provisions membership and keeps the generic error state + safe `[logs] failed to provision user` log.
- **TM-01 S7 (teams):** `teams` table + nullable `memberships.team_id` FK (`0006_teams`; only `teams_pkey` index, no unique constraints); `src/lib/teams/validation.ts` Zod validation (trimmed name 1–60 chars, INR budget ₹1–₹1,00,00,000, max 2 decimals, canonical `"5000.00"`); `src/lib/db/teams.ts` `listTeams(orgId)` newest-first org-scoped with retry and `createTeam(orgId, userId, input)` (case-insensitive trimmed duplicate-name check within org, audit ids, no insert retry); `/teams` page re-checks auth, lists the session org's teams with INR/IST formatting and shows a `useActionState` create form for owners only; `createTeamAction` takes `org_id`/`user_id` only from the session, rejects non-owners, returns field errors, calls `revalidatePath("/teams")` and logs safe `describeDbError` markers; `Teams` nav link added after `Request logs` with single-line labels. No edit/delete, plan limits or spend/budget enforcement.
- **DB-02/DB-03 `/logs`:** server-rendered, newest-first, 50-row offset pagination, IST timestamps, status badges; URL filters (exact model, exact status, inclusive IST date range, 100-char search across model/user tag/feature tag); filter-preserving pagination.
- **UI Slice 1–3:** neutral dark design system, `type-*` typography, header/nav, brand mark and SVG favicon, minimal home page.
- **Error experience:** branded `error.tsx`, `global-error.tsx`, `not-found.tsx`; digest-only, no raw messages.
- **Tooling:** Drizzle migrations (7 applied in DEV), Zod `4.6.7`, shadcn/ui, Clerk + `@clerk/testing`, Playwright (1.66.0, Chromium only; signed-in global Clerk state + signed-out auth spec + shared `e2e/runtime-monitor.ts`), Node `node:test` suites, `*.sql text eol=lf` to keep migration hashes stable on Windows.

**Not implemented:** GW-02 key auth, GW-03 rate limit, GW-04 budget, GW-07 streaming; KY-01 keys (S8), RB-01; DB-01 KPIs/charts; PY-01 / team edit-delete; SD-01 seed. No Redis, Auth.js, Razorpay, Recharts, Gemini, Vitest or GitHub Actions.

## Test suites and latest counts

| Suite | Files | Latest result |
|---|---|---|
| `npm run test:team-validation` | `tests/unit/test-team-validation.mjs` | 12/12 (2026-12-23) |
| `npm run test:teams` | `tests/integration/test-teams.mjs` | 12/12 (2026-12-23) |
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
| `npm run test:e2e` | `e2e/smoke.spec.ts`, `e2e/auth.spec.ts`, `e2e/teams.spec.ts` | 16/16 (2026-12-23) |

All suites above, `npm run lint`, `npx tsc --noEmit` and `npm run build` passed on 2026-12-23. Playwright reported 16/16 passed with no browser console errors, uncaught page errors, failed network requests or unexpected 4xx/5xx. Manual browser verification at 1440×1000 and Pixel 5 (signed-in E2E storage state) covered create-team with ₹5000, validation errors, INR formatting and header nav layout; no console/page/network errors, and all created test teams were removed. Manual sign-in with the maintainer's own account was not performed because no non-test Clerk credentials are available locally. Read-only DEV check: no leftover `test_s7_`/`E2E Team ` teams, test users or test orgs; one non-test-prefixed user row (id 9) without a membership remains untouched. Rules and file map: `docs/testing.md`.

## Open known issues

- `/logs` requires Clerk sign-in and provisions user/org, but any signed-in user still sees all rows: no org scoping yet (S10). Do not deploy it publicly until S10. Existing users with a row but no org get their org on their next visit; no backfill.
- `users.email`/`users.name` are captured on first visit only and not synced on later visits. No indexes exist on audit FK columns, so deleting a user scans `request_logs` (accepted for now). One leftover non-test user row (id 9) has no membership; deleting data needs explicit approval.
- Membership role writes must go through `requireValidRole()`/`normalizeRole()` because the partial unique index matches `role = 'owner'` exactly; no team memberships yet (`memberships.team_id` is always NULL until later). Deleting a user, org or team is blocked by `NO ACTION` FKs until dependents are removed first.
- `/teams` has no edit/delete, pagination or plan limits (PY-01); duplicate team names are checked in application code only, so two simultaneous creates with the same name in one org are not prevented by the database. Team budgets are not enforced against gateway spend yet (Week 3).
- No gateway auth, rate limiting or budget enforcement; `org_id`/`team_id`/`key_id` stay NULL in logs. No streaming (GW-07).
- Clerk is a development instance (strict usage limits; not for production). Node `/logs`/`teams` tests and Playwright require the Clerk/E2E env vars and network access to Clerk; missing env or unreachable Clerk fails the suites.
- `scripts/seed-models.mjs` is repeatable but not concurrency-safe.
- `/logs`: offset pagination; two reads per request; leading-wildcard `ILIKE` search (no index); no provider, tags, team or user columns; horizontal table scroll on narrow screens.
- Pre-existing production `next start` logs `[logs] failed to load request logs (...)` once per `/logs` request though the page renders; not in `next dev`.
- `tests/integration/test-errors.mjs` is a legacy CDP harness updated to load `.env.local` and follow signed-out auth behavior; E2E covers smoke + auth + teams journeys only; no CI workflow. `scripts/try-gateway.mjs` is manual (local server, Groq key, network).
- `USD_TO_INR` exists only in ignored `.env.local`; absent rate records `cost_inr = 0`. Build has a lockfile-root warning; not addressed.

## Decisions pending

None from `docs/plans/week2.md` §12: all confirmed 2026-12-22 (Clerk dev instance; orgs/roles in our tables; just-in-time rows, no webhooks; audit FKs on all tables in S6b; unique exceptions approved, partial unique owner index approved 2026-12-23; `@clerk/nextjs`, `@clerk/testing`, Zod approved and installed; S6a/S6b/S6c split and `0003`–`0007` renumbering). Confirm the `api_keys.key_hash` unique exception again before generating S8.

Deploy to Vercel only after Week 2 gateway key auth (GW-02).

## Exact next task

1. Review/merge the S7 PR into `dev`.
2. Week 2 slice S8 — `api_keys` table (`0007_api_keys`) + `/keys` page (generate shown once, hash + prefix, list, revoke) per `docs/plans/week2.md`; confirm `key_hash` unique exception and get explicit approval before applying to DEV.
