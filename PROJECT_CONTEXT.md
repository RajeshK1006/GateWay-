# PROJECT_CONTEXT.md

Current state only; read `AGENTS.md` first. Last updated: 2026-12-26 (PR #18 merged S10 into `dev`; `chore/lf-line-endings` forces LF line endings; PR into `dev` pending). Older detail and dated history: `docs/history/PROJECT_HISTORY.md`.

Status vocabulary: **Implemented** (code exists) · **Tested** (tests run) · **Verified** (confirmed with evidence) · **Pending** (not started) · **In progress** (partial) · **Blocked** (needs decision/input).

## Branch and promotion state

| Branch | Commit | State |
|---|---|---|
| `main` | `8061e78` (PR #5) | Stable. PRs #1–#5 squash-merged: `d1c9ca6`, `9e7d34b`, `78394fe`, `bc59f1f`, `8061e78`. |
| `dev` | `f79c232` (PR #18) | Integration branch; PR #12 merged S6a Clerk auth wiring, PR #13 merged S6b users + audit FKs, PR #14 merged S6c orgs/memberships + first-visit org provisioning, PR #15 merged S7 teams + `/teams` page, PR #16 merged S8 API keys + `/keys` page, PR #17 merged S9 GW-02 gateway key auth, PR #18 merged S10 GW-08/DB-02 log ownership + org-scoped `/logs`. |
| `chore/lf-line-endings` | from `f79c232` | Forces LF line endings via `.gitattributes`; PR into `dev` pending review/merge. No migration. |
| `qa` | `69e0560` (PR #6) | Promotion merge commit; contains `8061e78`. |
| `uat` | `84c32f7` (PR #7) | Promotion merge commit; contains `8061e78`. |
| `prod` | `cc2b241` (PR #8) | Promotion merge commit; contains `8061e78`. |
| `master` | `415423d` | Initial publication; unused. |

Local `main`, `dev`, `master` match origin; local `qa`, `uat`, `prod` are behind (`2452df7`, `260099e`, `fc0487c`). Only remote is `origin`; old feature/fix tips preserved. No deployment exists.

## Migrations applied per environment

- **DEV:** `0000_request_logs`, `0001_models`, `0002_models_provider_model_unique`, `0003_users`, `0004_audit_user_fks`, `0005_orgs_memberships`, `0006_teams`, `0007_api_keys` applied and verified; approved pricing seed executed (2 rows: groq `openai/gpt-oss-20b`, `openai/gpt-oss-120b`). S9 and S10 add no migration.
- **QA, UAT, PROD:** none applied; seed never run. Rules and details: `docs/database.md`.

## Features implemented and verified

- **GW-01/GW-02/GW-06 gateway** `POST /api/v1/chat/completions`: requires `Authorization: Bearer gw_live_...`; key check runs first (before body read/model lookup), malformed keys rejected without a DB query, exact hash lookup with retry returns ownership for valid or revoked keys; missing/malformed/unknown/revoked → 401 `invalid_api_key` with the same OpenAI shape/message; lookup failure → 503 `key_lookup_unavailable`; provider never called on rejection. Valid keys continue to 400 `invalid_request` on invalid JSON/body, model routing, provider forwarding with server-side key, and upstream status/body/content-type passthrough. Keys are never echoed or logged.
- **GW-05 model routing:** `<provider>/<model_name>` split at the first `/`, exact `models` lookup, configured providers only (`groq`); 400 `model_not_found` with sorted valid ids; 503 `model_lookup_unavailable` on missing/failed DB; provider never called on rejection.
- **GW-08/GW-10 logging:** one metadata-only `request_logs` row per request via `after()`; never throws; `x-gw-user`/`x-gw-feature` tags stored; rejected requests logged with status, 0 tokens, cost 0, null model/provider where body is unread. `org_id`/`team_id`/`key_id` carry the matched key's exact ids for valid keys (all later success/400/503/500/provider errors) and revoked-key 401s; unknown/malformed/missing keys and key-lookup failures log empty ownership. Old Week 1 rows stay in the DB with NULL ownership and are hidden from `/logs`.
- **GW-09 cost:** `models` pricing table, `cost_inr` stored `numeric(12,6)` via exact BigInt math, `/logs` Cost rounded half-up to 4 decimals, approved seed script.
- **DB resilience:** `describeDbError()` safe categories; `withDbRetry()` one retry for timeout/network only on key lookup, model lookup/listing, `/logs` and teams reads, user/org reads and the log insert; org/team creates not retried. Gateway key lookup logs `[gateway] key lookup failed (...)` safely.
- **AU-01 S6a (Clerk auth wiring):** Clerk dev instance, `/sign-in` and `/sign-up` pages with shared dark/Geist appearance; `src/proxy.ts` protects `/logs`, `/teams`, `/keys` while `/`, auth pages and `/api/v1/*` stay public; `/logs` re-checks server `auth()`; header shows signed-in nav + Clerk user menu or a signed-out `Sign in` link; login/logout redirects.
- **AU-01 S6b (users + audit FKs):** `users` table with unique `clerk_user_id`; six `created_by`/`updated_by` → `users.id` FKs on `users`, `models`, `request_logs` (`ON DELETE SET NULL`, no FK indexes); `getOrCreateUser(clerkUserId, loadProfile)` selects first and calls Clerk `currentUser()` only when the row is missing; `/logs` provisions the row and redirects signed out or shows the generic error state on failure. Email/name are insert-only.
- **AU-01 S6c (orgs/memberships):** `orgs` + `memberships` tables (`0005_orgs_memberships`): unique `(org_id, user_id)`, approved partial unique index `memberships_one_owned_org_per_user` on `user_id WHERE role = 'owner'`, FKs with `org_id`/`user_id` `ON DELETE NO ACTION` and audit FKs `ON DELETE SET NULL`; `src/lib/auth/roles.ts` (`ROLES`, `normalizeRole`, `requireValidRole`) enforces `owner`/`team_lead` normalization on writes and normalized comparison on reads; `getOrCreateOwnedOrg()` selects the user's owner membership or creates org (`plan = 'free'`, `<first name>'s org` / email-local-part / `My org`, audit user ids) + owner membership in one atomic SQL CTE, re-selecting on unique violation (no orphan orgs, no interactive transaction); `getCurrentMembership()` (React `cache()`) returns `{ userId, orgId, role }`; `/logs` provisions membership and keeps the generic error state + safe `[logs] failed to provision user` log.
- **TM-01 S7 (teams):** `teams` table + nullable `memberships.team_id` FK (`0006_teams`; only `teams_pkey` index, no unique constraints); `src/lib/teams/validation.ts` Zod validation (trimmed name 1–60 chars, INR budget ₹1–₹1,00,00,000, max 2 decimals, canonical `"5000.00"`); `src/lib/db/teams.ts` `listTeams(orgId)` newest-first org-scoped with retry and `createTeam(orgId, userId, input)` (case-insensitive trimmed duplicate-name check within org, audit ids, no insert retry); `/teams` page re-checks auth, lists the session org's teams with INR/IST formatting and shows a `useActionState` create form for owners only; `createTeamAction` takes `org_id`/`user_id` only from the session, rejects non-owners, returns field errors, calls `revalidatePath("/teams")` and logs safe `describeDbError` markers; `Teams` nav link added after `Request logs` with single-line labels. No edit/delete, plan limits or spend/budget enforcement.
- **KY-01 S8 (API keys):** `api_keys` table (`0007_api_keys`: unique `key_hash` confirmed 2026-12-25, `prefix`, `rpm_limit`, `revoked_at`, `org_id`/`team_id` FKs `NO ACTION`, audit FKs `SET NULL`); `src/lib/keys/generate.ts` (`gw_live_` + `randomBytes(32).toString("base64url")`, sha256 hex, 12-char prefix, `API_KEY_BODY_LENGTH = 43`, `API_KEY_RPM_LIMIT = 60`), `src/lib/keys/validation.ts` (optional trimmed name ≤ 60, uuid `teamId`/key id); `src/lib/db/api-keys.ts` (`listApiKeys` newest-first/org-scoped without `key_hash` + retry; `createApiKey` verifies team-in-org, stores hash/prefix/`rpm_limit = 60`/audit ids, retries once on hash clash; `revokeApiKey` sets `revoked_at` on the org's active key, repeat no-op, other-org/unknown not found); `/keys` page re-checks auth, owner-only `useActionState` create form with show-once copy-now panel + Copy/Done (remount clears key), empty-teams link to `/teams`, prefix table and two-step revoke; `API keys` nav link after `Teams`. No rate limiting, key deletion or edit.
- **GW-02 S9 (gateway key auth):** `src/lib/keys/parse.ts` `extractApiKey()` reads `Authorization`, accepts case-insensitive `Bearer` with exactly one space and validates the exact generated key format built from `generate.ts` constants; malformed keys return 401 without touching the DB. `src/lib/db/api-keys.ts` `findApiKeyByHash()` selects only `id`/`org_id`/`team_id`/`revoked_at` where `key_hash = hash` with `withDbRetry`, never selects/returns `key_hash` or secrets, returns `{ keyId, orgId, teamId, revoked } | null`, and keeps revoked keys distinguishable for attribution. Route rejects missing/malformed/unknown/revoked keys with 401 `invalid_api_key` exact shape/message `Invalid API key provided.` and rejects lookup failures after retry (including missing DB) with 503 `key_lookup_unavailable` and a safe `[gateway] key lookup failed (...)` log; malformed keys never query the DB, provider never called on rejection. Authorization key never logged/echoed. `scripts/try-gateway.mjs` requires `GATEWAY_API_KEY` (clear exit message, no fallback key). Shared `tests/helpers/gateway-test-key.mjs` creates one `test_s9_` user/org/team/key per run, exports exact ownership ids, and cleans up in FK order.
- **GW-08/DB-02 S10 (log ownership + org-scoped `/logs`):** route captures `{ orgId, teamId, keyId }` from `findApiKeyByHash()` and passes it to every later `scheduleLog` call (success, invalid body/model 400s, lookup/500/provider errors); revoked-key 401 logs ownership while returning the identical 401 body as unknown keys; unknown/malformed/missing keys and key-lookup 503 log empty ownership; `log.ts` accepts optional ids and never throws/logs keys. `getRequestLogsPage(orgId, query)` and `getRequestLogsFilterOptions(orgId)` require non-optional `orgId` and AND `org_id = orgId` into count/page/distinct queries; page rows `LEFT JOIN teams` for Team name (`—` when missing). `/logs` `page.tsx` passes session `membership.orgId` into server-only `LogsContent`; org never read from `searchParams`; Team column added (desktop readable, mobile horizontal scroll); empty state says `No requests yet.`; old unowned rows hidden. Shared `tests/helpers/request-log-fixtures.mjs` seeds/cleans per-org `test_s10_` rows; `test:log-ownership` (9) and updated `/logs`/gateway/e2e suites cover ownership, isolation, Team column and fixtures.
- **DB-02/DB-03 `/logs`:** server-rendered, org-scoped to the session's `org_id` (page, count and filter options), newest-first, 50-row offset pagination, IST timestamps, status badges, Team column; URL filters (exact model, exact status, inclusive IST date range, 100-char search across model/user tag/feature tag); filter-preserving pagination.
- **UI Slice 1–3:** neutral dark design system, `type-*` typography, header/nav, brand mark and SVG favicon, minimal home page.
- **Error experience:** branded `error.tsx`, `global-error.tsx`, `not-found.tsx`; digest-only, no raw messages.
- **Tooling:** Drizzle migrations (8 applied in DEV), Zod `4.6.7`, shadcn/ui, Clerk + `@clerk/testing`, Playwright (1.66.0, Chromium only; global setup loads `.env.local`, signs in once, seeds/cleans `test_s10_e2e_smoke` `/logs` fixtures in the E2E org, writes signed-in state; signed-out auth spec + shared `e2e/runtime-monitor.ts`), Node `node:test` suites including `test:log-ownership` and shared `request-log-fixtures.mjs`, `.gitattributes` forcing LF for all text files (keeps migration hashes stable and `test-errors.mjs` working on Windows).

**Not implemented:** GW-03 rate limit, GW-04 budget, GW-07 streaming; RB-01; DB-01 KPIs/charts; PY-01 / team edit-delete; SD-01 seed. No Redis, Auth.js, Razorpay, Recharts, Gemini, Vitest or GitHub Actions.

## Test suites and latest counts

| Suite | Files | Latest result |
|---|---|---|
| `npm run test:log-ownership` | `tests/integration/test-log-ownership.mjs` | 9/9 (2026-12-26) |
| `npm run test:key-auth` | `tests/integration/test-key-auth.mjs` | 12/12 (2026-12-26) |
| `npm run test:team-validation` | `tests/unit/test-team-validation.mjs` | 12/12 (2026-12-26) |
| `npm run test:teams` | `tests/integration/test-teams.mjs` | 12/12 (2026-12-26) |
| `npm run test:api-key-generate` | `tests/unit/test-api-key-generate.mjs` | 12/12 (2026-12-26) |
| `npm run test:api-keys` | `tests/integration/test-api-keys.mjs` | 13/13 (2026-12-26) |
| `npm run test:auth` | `tests/integration/test-auth.mjs` | 6/6 (2026-12-26) |
| `npm run test:users` | `tests/integration/test-users.mjs` | 10/10 (2026-12-26) |
| `npm run test:orgs` | `tests/integration/test-orgs.mjs` | 11/11 (2026-12-26) |
| `npm run test:roles` | `tests/unit/test-roles.mjs` | 3/3 (2026-12-26) |
| `npm run test:db-resilience` | `tests/unit/test-db-resilience.mjs` | 9/9 (2026-12-26) |
| `npm run test:cost` | `tests/unit/test-cost.mjs` | 24/24 (2026-12-26) |
| `npm run test:logging` | `tests/integration/test-logging.mjs` | 12/12 (2026-12-26) |
| `npm run test:routing` | `tests/integration/test-routing.mjs` | 8/8 (2026-12-26) |
| `npm run test:logs` | `tests/integration/test-logs.mjs`, `tests/integration/test-log-filters.mjs` | 26/26 (2026-12-26) |
| `npm run test:log-filters` | `tests/integration/test-log-filters.mjs` | 20/20 (2026-12-26) |
| `npm run test:models` | `tests/integration/test-models.mjs` | 2/2 (2026-12-26) |
| `npm run test:errors` | `tests/integration/test-errors.mjs` | 3/3 (2026-12-26) |
| `npm run test:e2e` | `e2e/smoke.spec.ts`, `e2e/auth.spec.ts`, `e2e/teams.spec.ts`, `e2e/keys.spec.ts` | 18/18 (2026-12-26) |

All suites above were run sequentially on 2026-12-26, and `npm run lint`, `npx tsc --noEmit` and `npm run build` passed on 2026-12-26. Playwright reported 18/18 passed with no browser console errors, uncaught page errors, failed network requests or unexpected 4xx/5xx. Manual API verification on a local dev server: `node --env-file=.env.local scripts/try-gateway.mjs` returned 200 with a real Groq answer using `GATEWAY_API_KEY`; the new row carried the key's org/team/key ids, the owning account's signed-in `/logs` showed it with team name, and the E2E user's `/logs` did not (ids/status codes only; no key printed). DEV check after tests showed 0 leftover `test_s10_` fixture rows. Rules and file map: `docs/testing.md`.

## Open known issues

- `/logs` requires Clerk sign-in, provisions user/org and now filters page, count and filter options by the session's `org_id`; Team column names come from `LEFT JOIN teams` (`—` when missing). Old Week 1 rows with `org_id NULL` remain in DEV but are hidden everywhere on `/logs` (no backfill or deletion); existing users with a row but no org get their org on their next visit. Deploy prerequisites (gateway key auth S9 + org-scoped `/logs` S10) are met; deploy follows the SD-01 seed slice.
- `users.email`/`users.name` are captured on first visit only and not synced on later visits. No indexes exist on audit FK columns, so deleting a user scans `request_logs` (accepted for now). One leftover non-test user row (id 9) has no membership; deleting data needs explicit approval.
- Membership role writes must go through `requireValidRole()`/`normalizeRole()` because the partial unique index matches `role = 'owner'` exactly; no team memberships yet (`memberships.team_id` is always NULL until later). Deleting a user, org or team is blocked by `NO ACTION` FKs until dependents are removed first.
- `/teams` has no edit/delete, pagination or plan limits (PY-01); duplicate team names are checked in application code only, so two simultaneous creates with the same name in one org are not prevented by the database. Team budgets are not enforced against gateway spend yet (Week 3).
- `/keys`: `rpm_limit` is stored as `60` but not enforced yet (Week 3); keys cannot be edited or deleted (revoke only sets `revoked_at`); key rows are owner-only actions but any member can read the org's list (only owner/team_lead roles exist). Full keys exist only in the create response/client panel; never printed or logged. Gateway checks active keys (S9) and attributes valid/revoked-key log rows (S10).
- No gateway rate limiting or budget enforcement yet. No streaming (GW-07).
- Clerk is a development instance (strict usage limits; not for production). Node `/logs`/`teams` tests and Playwright require the Clerk/E2E env vars and network access to Clerk; missing env or unreachable Clerk fails the suites.
- `scripts/seed-models.mjs` is repeatable but not concurrency-safe.
- `/logs`: offset pagination; two reads per request; leading-wildcard `ILIKE` search (no index); no provider, tags or user columns; Team column added; horizontal table scroll on narrow screens (accepted).
- Pre-existing production `next start` logs `[logs] failed to load request logs (...)` once per `/logs` request though the page renders; not in `next dev`.
- `tests/integration/test-errors.mjs` is a legacy CDP harness updated to load `.env.local` and follow signed-out auth behavior; E2E covers smoke + auth + teams + keys journeys only; no CI workflow. `scripts/try-gateway.mjs` is manual (local server, valid `GATEWAY_API_KEY` from `/keys`, Groq key, network).
- `USD_TO_INR` exists only in ignored `.env.local`; absent rate records `cost_inr = 0`. Build has a lockfile-root warning; not addressed.

## Decisions pending

None from `docs/plans/week2.md` §12: all confirmed 2026-12-22 (Clerk dev instance; orgs/roles in our tables; just-in-time rows, no webhooks; audit FKs on all tables in S6b; unique exceptions approved, partial unique owner index approved 2026-12-23; `api_keys.key_hash` confirmed again 2026-12-25; `@clerk/nextjs`, `@clerk/testing`, Zod approved and installed; S6a/S6b/S6c split and `0003`–`0007` renumbering).

Deploy prerequisites are met: gateway key auth (S9) and org-scoped `/logs` (S10) are implemented and verified. Deploy to Vercel follows the SD-01 seed slice (then promote `dev → main → qa → uat → prod`).

## Exact next task

1. Week 2 Weekend slice SD-01 — seed script (`feature/sd-01-seed`): creates a clearly marked demo org, 3-4 teams, keys and ~30 days of realistic `request_logs` across teams/tags/models/statuses with realistic token counts and costs from `models` prices, plus a matching clean-up command; DEV execution needs explicit approval. After SD-01: promote and deploy (`chore/deploy-vercel`).
