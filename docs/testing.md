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
- `npm run test:logs` runs `tests/integration/test-logs.mjs` and `tests/integration/test-log-filters.mjs` sequentially with `--test-concurrency=1`.
- Tests that touch Neon DEV must be read-only unless I explicitly approve creating and cleaning up test data. The Playwright smoke journeys stay read-only: they never POST to `/api/v1/chat/completions`.
- `scripts/try-gateway.mjs` is a manual local test script (OpenAI SDK against a running server), not a CI suite.
- **Playwright status (2026-12-12): installed and configured.** `@playwright/test@1.66.0` is a devDependency and Chromium is the only installed browser. The suite is `e2e/smoke.spec.ts`. Do not add other browsers, testing frameworks or CI workflow without explicit approval.
- The existing `tests/integration/test-errors.mjs` headless-Chrome/CDP harness predates the Playwright policy and must not be extended. New UI/runtime work must use Playwright.

## Test file map

| File | Covers |
| --- | --- |
| `tests/integration/test-logging.mjs` | Gateway request logging (GW-08/GW-10): live Groq success, invalid JSON/body, missing usage, provider errors, network failure, tags, privacy, missing DB, insert failure; priced/unpriced cost paths. |
| `tests/integration/test-routing.mjs` | GW-05 provider-prefixed model routing, `model_not_found` (400), `model_lookup_unavailable` (503) and routed request logging, using the local stub provider and read-only DEV queries. |
| `tests/unit/test-db-resilience.mjs` | Pure unit tests (no database) for `describeDbError` (timeout, network, auth, query/constraint, unknown, secret redaction) and `withDbRetry` (one retry for transient errors, give up after two attempts, no retry for non-transient errors). |
| `tests/unit/test-cost.mjs` | Pure unit tests for GW-09 cost calculation: 6-decimal storage, half-up rounding, display rounding to 4 decimals, rate validation, fallbacks. |
| `tests/integration/test-logs.mjs` | `/logs` page shell, table, pagination, invalid page and database-failure states (DB-02). |
| `tests/integration/test-log-filters.mjs` | `/logs` filter URL rules and filter behaviour (DB-03): model/status/search/date filters, IST boundaries, pagination preservation. |
| `tests/helpers/test-logs-helpers.mjs` | Shared server lifecycle, HTTP fetch, read-only DEV database and assertion helpers. Import from it; never duplicate its code. |
| `tests/integration/test-models.mjs` | GW-09 model pricing unique constraint (and backing index) verification against DEV using read-only catalog queries; requires `DATABASE_URL` via `npm run test:models`. |
| `tests/integration/test-errors.mjs` | Branded 404 and error-boundary experience (existing headless-Chrome/CDP harness; predates the Playwright requirement). |
| `e2e/smoke.spec.ts` | Playwright smoke journeys: home page and primary navigation, `/logs` filter apply/clear, intentional 404 verified by HTTP status, Cost column format. |

## npm scripts

`npm run test:logging`, `npm run test:routing`, `npm run test:db-resilience`, `npm run test:cost`, `npm run test:logs` (runs `tests/integration/test-logs.mjs` then `tests/integration/test-log-filters.mjs` sequentially), `npm run test:log-filters` (filter file only), `npm run test:models`, `npm run test:errors`, `npm run test:e2e`, `npm run test:e2e:headed`, `npm run test:e2e:ui`, `npm run test:e2e:report`.

## Playwright rules

- Config: `playwright.config.ts` runs two Chromium projects — `desktop-chromium` (1440×1000) and `mobile-chromium` (Pixel 5 profile) — with one worker and no retries, a list report plus an HTML report in `playwright-report/`, and starts its own `next dev` server on `127.0.0.1:3100` via `webServer`.
- Single-dev-server rule: Next.js allows only one `next dev` server per project directory, and a different port does not bypass that restriction. Never start two `next dev` instances in parallel. Do not run Playwright while another `next dev` server is running in this repository; `playwright.config.ts` refuses to start in that case. Run the Next.js test files sequentially (`--test-concurrency=1`).
- Shared fixture: fails a test on browser console errors, uncaught page errors, genuine failed network requests and unexpected HTTP 4xx/5xx responses. Normal navigation aborts and browser-shutdown aborts are ignored. A test that expects a 4xx/5xx response (for example the branded 404) must allow it explicitly with `monitor.allowHttp(...)` and verify the response status.
