# Testing and verification

These rules are permanent. They apply to every future change unless I explicitly change them, and cover automated and manual verification. Do not skip them because a change looks small.

## Testing policy

1. **Every new feature or component** must get a dedicated test file with meaningful tests for its expected behaviour.
2. When modifying a component that already has a test file, update that same test file to cover the modified behaviour. Do not create a duplicate test file unnecessarily.
3. When modifying a component that has no test file, create a dedicated test file.
4. Tests must verify actual behaviour, including success, validation, edge and failure cases where appropriate. Do not merely assert file existence or component rendering.
5. Organize automated tests by feature area with one concern per file, and reuse the shared helpers in `tests/helpers/test-logs-helpers.mjs`. Do not duplicate test infrastructure.
6. For UI changes and any change that can affect runtime behaviour, use Playwright browser automation in addition to manual testing. Playwright must launch the actual application in a browser and exercise the important user workflows and interactions, verify desktop and mobile layouts where relevant, and fail on browser console errors, uncaught JavaScript exceptions/page errors and failed network requests.
7. Manual browser testing is also mandatory. Playwright does not replace manual verification of visual appearance, responsiveness and usability.
8. Run the relevant automated tests after every change and the related regression tests where applicable.
9. Fix implementation-caused test failures and browser runtime errors before declaring the task complete.
10. Prefer the existing testing framework and Playwright configuration. Do not install new testing dependencies or configure additional tooling without explicit approval.
11. If Playwright is not installed or configured, stop and report exactly what is missing. Ask for approval before installing dependencies or changing the testing setup.
12. Never claim tests passed unless they were actually executed.

The final report for every task must include the items listed under "Report contents" in `AGENTS.md`.

## Repository testing setup

- Existing automated suites use the Node.js built-in `node:test` runner and the npm scripts below. Do not add Vitest, Jest or any other test framework without approval.
- Folder convention:
  - `tests/unit/` — pure unit tests with no server or database.
  - `tests/integration/` — tests that need a running server, database or other integration infrastructure.
  - `tests/helpers/` — shared helper modules; import them and never duplicate their code.
  - `e2e/` — Playwright specs.
  - New tests go in the folder matching their type (`tests/unit/` for pure tests, `tests/integration/` for server/DB tests) and get an npm script in `package.json`.
- `npm run test:logs` runs `tests/integration/test-logs.mjs` and `tests/integration/test-log-filters.mjs` sequentially with `--test-concurrency=1` and `--test-isolation=none` so both files share one Clerk test session per run. `npm run test:log-filters` runs the filter file alone with its own session.
- **Clerk test authentication (Node):** `/logs` tests authenticate through the real Clerk proxy and server `auth()`. `tests/helpers/clerk-test-session.mjs` lazily creates **one** Clerk Backend API session for the E2E test user per test run (`sessions.createSession`), mints a session token (`sessions.getToken`) and sends it as `Authorization: Bearer <token>`; the token is cached and refreshed before its 60-second dev lifetime expires. No browser is used and there is no auth bypass in app code. Required env vars in `.env.local` (see `.env.example`): `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `E2E_CLERK_USER_USERNAME`. Missing env vars, an unreachable Clerk instance or an unknown E2E user fail the suite clearly; never skip or fall back to unauthenticated requests. The session is revoked on cleanup.
- **Clerk test authentication (Playwright):** `e2e/global-setup.ts` loads `.env.local`, runs `@clerk/testing`'s `clerkSetup()` and signs in once as the dedicated E2E Clerk user before tests start, writing `test-results/.auth/clerk-user.json`. `playwright.config.ts` sets that as `use.storageState` so existing signed-in journeys reuse the single session with no test edits; `e2e/auth.spec.ts` overrides an empty storage state for signed-out checks. Required env vars: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `E2E_CLERK_USER_USERNAME`, `E2E_CLERK_USER_PASSWORD`. The setup tries the password strategy, and for Clerk test emails containing `+clerk_test` completes with Clerk's test `email_code` when the dev instance requires client trust; missing env vars, sign-in failure or unreachable Clerk fail the run clearly. No Clerk domain allowlist is configured: the strict fixture still fails on any console error, failed request or unexpected 4xx/5xx, including Clerk FAPI requests.
- Tests that touch Neon DEV must be read-only unless I explicitly approve creating and cleaning up test data. The Playwright smoke journeys stay read-only: they never POST to `/api/v1/chat/completions`. S6b approved `test:users` to delete and recreate only the E2E test user's own `users` row and to insert/clean up `test_s6b_`-prefixed test user rows. S6c approved `test:orgs` to delete and recreate only the E2E test user's own `orgs`/`memberships` rows (keeping its `users` row) and to insert/clean up `test_s6c_`-prefixed test users, orgs and memberships; existing `/logs` suites also provision the E2E user's row and owned org via signed-in visits. S7 approved `test:teams` and `e2e/teams.spec.ts` to create and clean up only `test_s7_`/`E2E Team `-prefixed `teams` rows in DEV (scoped to the E2E user's org); no other teams data is modified.
- `scripts/try-gateway.mjs` is a manual local test script (OpenAI SDK against a running server), not a CI suite.
- **Playwright status (2026-12-12, updated 2026-12-23): installed and configured.** `@playwright/test@1.66.0` is a devDependency and Chromium is the only installed browser. Specs are `e2e/smoke.spec.ts`, `e2e/auth.spec.ts` and `e2e/teams.spec.ts`; `@clerk/testing` (approved 2026-12-22) is a devDependency for the Clerk E2E sign-in. Do not add other browsers, testing frameworks or CI workflow without explicit approval.
- The existing `tests/integration/test-errors.mjs` headless-Chrome/CDP harness predates the Playwright policy and must not be extended. New UI/runtime work must use Playwright. It loads `.env.local` (`npm run test:errors`) so its temporary production build can render the Clerk-backed root layout.

## Test file map

| File | Covers |
| --- | --- |
| `tests/integration/test-logging.mjs` | Gateway request logging (GW-08/GW-10): live Groq success, invalid JSON/body, missing usage, provider errors, network failure, tags, privacy, missing DB, insert failure; priced/unpriced cost paths. |
| `tests/integration/test-routing.mjs` | GW-05 provider-prefixed model routing, `model_not_found` (400), `model_lookup_unavailable` (503) and routed request logging, using the local stub provider and read-only DEV queries. |
| `tests/unit/test-db-resilience.mjs` | Pure unit tests (no database) for `describeDbError` (timeout, network, auth, query/constraint, unknown, secret redaction) and `withDbRetry` (one retry for transient errors, give up after two attempts, no retry for non-transient errors). |
| `tests/unit/test-cost.mjs` | Pure unit tests for GW-09 cost calculation: 6-decimal storage, half-up rounding, display rounding to 4 decimals, rate validation, fallbacks. |
| `tests/integration/test-logs.mjs` | `/logs` page shell, table, pagination, invalid page and database-failure states (DB-02). |
| `tests/integration/test-log-filters.mjs` | `/logs` filter URL rules and filter behaviour (DB-03): model/status/search/date filters, IST boundaries, pagination preservation. |
| `tests/helpers/test-logs-helpers.mjs` | Shared server lifecycle, HTTP fetch (`fetchAuthenticatedPage` with shared Clerk auth, plus `fetchLogsPage`/`fetchTeamsPage`), read-only DEV database and assertion helpers. Import from it; never duplicate its code. |
| `tests/helpers/clerk-test-session.mjs` | Shared backend-API Clerk test session: lazy singleton per run, cached token with expiry refresh, Bearer header helper, E2E test user id/primary email lookup, revoke cleanup, clear failures. |
| `tests/integration/test-auth.mjs` | AU-01 auth route rules (pure) and real app/Clerk proxy checks: signed-out `/logs` redirect, public `/`, `/sign-in`, `/sign-up`, and public gateway `POST /api/v1/chat/completions` not redirected. |
| `tests/integration/test-users.mjs` | AU-01 S6b: `users` catalog (columns/nullability, unique constraint, six audit FKs with `ON DELETE SET NULL`, both migration rows), first-visit/repeat-visit user row, five-way concurrent race, DB-function conflict path for `test_s6b_` users, lazy profile loader not called for existing rows, and bad-DATABASE_URL provisioning failure (generic error state, safe reason log, no connection leaks). |
| `tests/unit/test-roles.mjs` | Pure unit tests for membership roles: `normalizeRole()` case/whitespace normalization and `requireValidRole()` accepting only `owner`/`team_lead` and rejecting other values on write. |
| `tests/integration/test-orgs.mjs` | AU-01 S6c: `orgs`/`memberships` catalog (columns/nullability, seven orgs/memberships FKs including `memberships.team_id` → `teams.id` with delete rules, unique `(org_id, user_id)`, partial unique owner index and predicate, migration history), existing-user first-visit org provisioning, five-way concurrent race (one org/membership, no orphan org), repeat visit, second user via DB function, duplicate owner-membership partial-unique violation, and bad-DATABASE_URL failure (generic error state, safe reason log, no connection leaks). |
| `tests/integration/test-teams.mjs` | TM-01 S7: `teams` schema/catalog and `memberships.team_id` FK migration/hash verification, no extra unique constraints/indexes, `listTeams` org scoping/newest-first order, `createTeam` audit ids/exact budget/trimmed case-insensitive duplicate rejection, same name allowed in another org, signed-in `/teams` page + org-only listing, signed-out redirect, and bad-DATABASE_URL safe error state; creates and cleans up `test_s7_`/`E2E Team ` data in DEV. |
| `tests/unit/test-team-validation.mjs` | Pure unit tests for team input validation: name trimming/length, INR budget format/bounds/decimals (`5000`, `5000.50`, 1, 1,00,00,000, max 2 decimals), rejections and field-level messages. |
| `tests/integration/test-models.mjs` | GW-09 model pricing unique constraint (and backing index) verification against DEV using read-only catalog queries; requires `DATABASE_URL` via `npm run test:models`. |
| `tests/integration/test-errors.mjs` | Branded 404 and error-boundary experience (existing headless-Chrome/CDP harness; predates the Playwright requirement). |
| `e2e/smoke.spec.ts` | Playwright smoke journeys (signed in via stored Clerk state): home page and primary navigation, `/logs` filter apply/clear, intentional 404 verified by HTTP status, Cost column format. |
| `e2e/auth.spec.ts` | Playwright auth journeys: signed-out `/logs` redirect to `/sign-in`, signed-out `/sign-in` render, signed-in header (`Request logs` + Clerk user menu) on desktop and mobile. |
| `e2e/runtime-monitor.ts` | Shared Playwright monitor (console errors, page errors, failed requests, unexpected 4xx/5xx) and `expectNoPageOverflow()` used by `auth.spec.ts` and `teams.spec.ts`. |
| `e2e/teams.spec.ts` | Playwright `/teams` journeys on desktop and mobile: nav link opens `/teams` (labels single-line), create a team with an INR budget and see it in the table, and invalid input shows field-level errors with no overflow; created teams are cleaned up. |
| `e2e/global-setup.ts` | Playwright global setup: validates Clerk/E2E env, runs `@clerk/testing` setup and signs in the E2E user once to `test-results/.auth/clerk-user.json`. |
| `e2e/auth-state.ts` | Constant for the stored Playwright auth state path. |

## npm scripts

`npm run test:logging`, `npm run test:routing`, `npm run test:auth`, `npm run test:users`, `npm run test:orgs`, `npm run test:roles`, `npm run test:team-validation`, `npm run test:teams`, `npm run test:db-resilience`, `npm run test:cost`, `npm run test:logs` (runs `tests/integration/test-logs.mjs` then `tests/integration/test-log-filters.mjs` sequentially with shared Clerk session), `npm run test:log-filters` (filter file only), `npm run test:models`, `npm run test:errors`, `npm run test:e2e`, `npm run test:e2e:headed`, `npm run test:e2e:ui`, `npm run test:e2e:report`.

## Playwright rules

- Config: `playwright.config.ts` runs two Chromium projects — `desktop-chromium` (1440×1000) and `mobile-chromium` (Pixel 5 profile) — with one worker and no retries, a list report plus an HTML report in `playwright-report/`, and starts its own `next dev` server on `localhost:3100` via `webServer`. `localhost` (not `127.0.0.1`) is required for Clerk's development-instance browser handshake.
- Single-dev-server rule: Next.js allows only one `next dev` server per project directory, and a different port does not bypass that restriction. Never start two `next dev` instances in parallel. Do not run Playwright while another `next dev` server is running in this repository; `playwright.config.ts` refuses to start in that case. Run the Next.js test files sequentially (`--test-concurrency=1`).
- Shared fixture: fails a test on browser console errors, uncaught page errors, genuine failed network requests and unexpected HTTP 4xx/5xx responses. Normal navigation aborts and browser-shutdown aborts are ignored. A test that expects a 4xx/5xx response (for example the branded 404) must allow it explicitly with `monitor.allowHttp(...)` and verify the response status.
