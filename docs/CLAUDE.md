# Project: LLM Gateway v1 (portfolio project)

You are my pair-programming partner on a portfolio project. I'm a full-stack developer (2 years, mostly .NET / Angular / SQL Server at work) building this on a modern stack I'm still learning: Next.js, shadcn/ui, Tailwind, Postgres, Redis. The goal is a finished, deployed project that shows mid-level full-stack skill. Finishing matters more than perfection.

## What we're building

An OpenAI-compatible LLM gateway with a cost dashboard, a smaller version of Helicone.

- Developers point the official OpenAI SDK at our gateway by changing only `baseURL` and `apiKey`.
- For every request, the gateway:
  1. authenticates the gateway key
  2. checks the per-key rate limit
  3. checks the team's monthly budget
  4. forwards the request to the provider using OUR provider key
  5. returns the response unchanged
  6. logs tokens, cost, latency and status after the response is sent
- A dashboard shows the CTO spend by team, by user and by model, plus a request log.
- Teams that go over budget get HTTP 402, and the provider is never called.

## Tech stack (do not add other libraries without asking me first)

- Next.js (App Router, TypeScript, strict mode), deployed on Vercel
- shadcn/ui + Tailwind; shadcn charts (Recharts) for graphs
- Neon Postgres + Drizzle ORM (migrations via drizzle-kit)
- Upstash Redis + @upstash/ratelimit
- Providers: Groq and Gemini (free tiers, both OpenAI-compatible endpoints)
- Auth: Auth.js or Clerk (undecided; ask me when we reach auth)
- Razorpay in test mode for Free / Pro plans
- Zod for request validation
- Vitest for unit/integration tests, Playwright for end-to-end, GitHub Actions for CI

## UI and visual design rules (permanent)

Apply these rules to all UI work unless I explicitly change them.

**Visual direction:** minimalistic, neutral dark, slick and professional — visually appealing without being overdesigned.

1. Primary appearance is a neutral dark theme: carefully chosen graphite/near-black surfaces, neutral typography and a restrained cool blue accent. A light variant may exist, but dark is the default. Do not use the former warm charcoal/amber direction.
2. Do not use decorative gradients or gradient backgrounds.
3. Absolutely avoid generic AI-generated dashboard aesthetics.
4. Do not use excessive glow, glassmorphism, oversized cards, or unnecessary shadows or visual effects.
5. Maintain strong typography, intentional spacing, consistent alignment and clear visual hierarchy.
6. Use subtle borders and restrained surface contrast; prefer solid, low-contrast surfaces over layered effects.
7. Use purposeful accent colours only for primary actions, active navigation, focus rings and status. Accent is not decoration.
8. Prioritise readability, accessibility, responsiveness and usability over decoration.
9. Data tables should be clean, structured and easy to scan, with sentence-case headers and tabular numerals.
10. Animations should only be used when they communicate state or improve usability.
11. Avoid unnecessary decorative elements and oversized dashboard cards.
12. Apply the design system consistently across every page, navigation element, form, table, dialog, notification and error state.
13. Reuse installed shadcn/ui primitives where appropriate. Ask before installing a new shadcn component, adding another UI library/dependency, or hand-building a component that shadcn can provide.

### Permanent typography system

- Primary font: **Geist Sans**; numerals and identifiers: **Geist Mono**. Both are already configured through `next/font/google` in `src/app/layout.tsx`; no new font dependency is needed.
- Centralise the type system in `src/app/globals.css` as semantic `type-*` utilities. Components must not declare arbitrary font sizes, font families, weights or letter spacing.
- Use only weights 400, 500 and 600. Use negative tracking only on headings; no wide or decorative letter spacing.
- Use sentence case by default. Avoid uppercase headings, eyebrow text and table headers.
- Use `tabular-nums` (and Geist Mono where it improves scanning) for IDs, token counts, costs, latency and timestamps.
- Keep the scale bounded: no display/hero sizes above 30px. Hierarchy comes from weight, colour and spacing as much as size.
- Secondary text uses `--muted-foreground`; primary text and headings use `--foreground`. Never encode meaning with colour alone.
- Form controls remain readable on mobile (16px effective text size where browser zoom would otherwise trigger).

| Role | Utility | Size / line height | Weight | Tracking |
|---|---|---|---|---|
| Page title | `type-page` | 28px / 36px | 600 | -0.02em |
| Section heading | `type-section` | 20px / 28px | 600 | -0.015em |
| Subheading | `type-subheading` | 16px / 24px | 500 | -0.01em |
| Body | `type-body` | 14px / 24px | 400 | normal |
| Secondary/muted | `type-secondary` | 13px / 20px | 400 | normal |
| Label/helper | `type-label` | 13px / 18px | 500 | normal |
| Button/navigation | `type-control` | 13px / 16px | 500 | normal |
| Table header | `type-table-head` | 12px / 16px | 600 | 0.01em |
| Table data | `type-table` | 13px / 20px | 400 | normal |
| Meta/timestamps/badges | `type-meta` | 12px / 16px | 500 | 0.01em |

## Folder layout

```
app/
  api/v1/chat/completions/route.ts   # the gateway
  api/razorpay/webhook/route.ts      # payment webhook
  (dashboard)/dashboard/page.tsx     # KPIs and charts
  (dashboard)/teams/page.tsx         # teams and budgets
  (dashboard)/keys/page.tsx          # API keys
  (dashboard)/logs/page.tsx          # request log
lib/
  gateway/auth.ts       # resolve key -> org, team (Redis cache, 60 s)
  gateway/limits.ts     # rate limit + budget (Redis)
  gateway/providers.ts  # model -> provider base URL, key, upstream id
  gateway/cost.ts       # tokens -> INR
  gateway/log.ts        # write request_logs row
  db/schema.ts          # Drizzle tables
  redis.ts
scripts/seed.ts         # 30 days of fake traffic for demos
e2e/*.spec.ts           # Playwright (actual location)
```

## Data model

Every customer-owned row carries `org_id`.

| Table | Columns |
| --- | --- |
| `orgs` | id, name, plan (`free`/`pro`), razorpay_subscription_id |
| `users` | id, email, name |
| `memberships` | org_id, user_id, role (`owner`/`team_lead`), team_id |
| `teams` | id, org_id, name, monthly_budget_inr |
| `api_keys` | id, org_id, team_id, key_hash (sha256, unique), prefix, rpm_limit, created_at, revoked_at |
| `models` | id (public name), provider, upstream_id, input_usd_per_m, output_usd_per_m |
| `request_logs` | id, org_id, team_id, key_id, model, prompt_tokens, completion_tokens, cost_inr, latency_ms, status, user_tag, feature_tag, created_at |

Indexes on `request_logs`:
- `(org_id, created_at desc)`
- `(org_id, team_id, created_at desc)`

### Permanent database schema rules

- Apply these rules whenever creating or altering database tables, in every environment.
- These rules are permanent and apply to every table, not only `request_logs`.
- All columns are nullable by default, except primary keys, which must be NOT NULL.
- Every table must include audit columns: `created_by`, `created_at`, `updated_by`, `updated_at`.
- `created_by` and `updated_by` must store the **user ID** (`bigint`, matching `users.id`), never a free-text name, email or other display value. When the `users` table exists, these columns should reference `users.id`; until then they use the same `bigint` type without an FK. Apply this to every table, including `request_logs`.
- Do not add `NOT NULL` constraints to ordinary columns unless I explicitly approve an exception.
- Primary keys are mandatory (use the appropriate PostgreSQL primary-key strategy).
- Avoid too many indexes during initial table creation; do not add secondary indexes "just in case".
- Add indexes only when actual application queries and demonstrated performance requirements justify them.
- Foreign keys may reference only tables that already exist; never invent FKs to future tables.
- Consider PK/FK indexing based on PostgreSQL's actual indexing behavior (Postgres creates indexes for PK/unique constraints; it does **not** auto-create FK indexes).
- PostgreSQL does not have SQL Server-style permanently maintained clustered indexes. `CLUSTER` is a one-time physical reorder and is not automatically maintained.
- Approved DB-schema exceptions (data-correctness only) are maintained in `AGENTS.md` section 5; do not duplicate that list here.

## Gateway contract

- Endpoint: `POST /api/v1/chat/completions`
  - Header: `Authorization: Bearer gw_live_...`
  - Optional headers: `x-gw-user`, `x-gw-feature` (stored as tags)
- Errors use OpenAI's shape: `{ "error": { "message", "type", "code" } }`

| Status | Code | When |
| --- | --- | --- |
| 400 | `invalid_request` | Bad request body |
| 400 | `model_not_found` | Model id malformed, not in the `models` table, or its provider is not configured |
| 401 | `invalid_api_key` | Key missing, unknown, or revoked |
| 402 | `budget_exceeded` | Team over its monthly budget |
| 429 | `rate_limited` | Key over its rate limit (include a `retry-after` header) |
| 502 | `provider_error` | Provider failed |
| 503 | `model_lookup_unavailable` | Database missing or model lookup query failed |

- Model ids use the format `<provider>/<model_name>`, for example `groq/openai/gpt-oss-20b`. Split the requested string at the **first** `/` only, so provider = `groq` and model_name = `openai/gpt-oss-20b`. Match provider and model_name exactly against the `models` table: no lowercasing and no extra trimming beyond the existing body validation.
- Return 400 `model_not_found` (`type: "invalid_request_error"`) when there is no `/`, the provider or model_name part is empty (for example `/x` or `groq/`), no `(provider, model_name)` row exists in `models`, or the row's provider has no server-side configuration. The message names the requested model and lists the valid ids as `<provider>/<model_name>`, sorted, read from `models` restricted to configured providers. The provider is never called.
- Model lookup is not best-effort: if the database is unavailable or the lookup query fails, return 503 `model_lookup_unavailable` (`type: "server_error"`) with a generic message (no connection details) and do not call the provider. Logging remains best-effort as usual.
- Transient database resilience: `src/lib/db/errors.ts` provides `withDbRetry()` (one retry after ~500 ms, only for `timeout`/`network` errors; never for `auth`, `query`/constraint errors) and `describeDbError()`. Use `withDbRetry` only for GW-05 model lookup and valid-id listing, `/logs` queries, and the `request_logs` insert in `log.ts`. Do not add retries elsewhere without approval.
- Safe database error logging: when catching a database error, log the fixed message plus `describeDbError(error)` (for example `[gateway] model lookup failed (timeout)`). Never log raw error messages, stacks, connection strings, hosts, users, passwords, SQL text or query parameters; `describeDbError` only emits a fixed category and safe code.
- Forward a found model with only the `model` field replaced by `model_name`; every other request field passes through untouched, and the upstream status, body and content-type stay passed through unchanged.
- Provider configuration lives in a plain map in `src/lib/gateway/providers.ts`: the chat-completions URL (including the test-only `GROQ_CHAT_COMPLETIONS_URL` override) and the key env var name (`GROQ_API_KEY`). Read the key on the server only; never log or return it.
- Checks run in this order: key → rate limit → budget → model lookup → forward. Until key auth, rate limit and budget exist, the implemented order is: parse JSON → validate body → parse and look up model → check provider key → forward.
- Logging rules (still via `after()`):
  - Found model: log `provider` and the resolved `model_name` (for example provider `groq`, model `openai/gpt-oss-20b`) so `/logs` filters and the GW-09 cost lookup keep working unchanged.
  - Rejected by `model_not_found`: status 400, 0 tokens, cost 0, the raw requested model string as `model`, and `provider = NULL`.
  - Lookup unavailable: log status 503 when possible.
  - All other rejection and failure logging stays unchanged.
- Log with `after()` from `next/server`, so the user never waits on the database. Log rejected requests too, with 0 tokens.
- A failed log write must never fail the user's request.
- Cost formula: `(prompt_tokens × input_usd_per_m + completion_tokens × output_usd_per_m) / 1e6 × USD_TO_INR`. `USD_TO_INR` comes from env.
- Store `cost_inr` at 6 decimals (`numeric(12,6)`) using exact integer arithmetic with half-up rounding; display it in `/logs` rounded half-up to 4 decimals. Rows written before this change keep their 4-decimal values; do not backfill them here.
- Budget spend lives in Redis as `spend:{teamId}:{YYYY-MM}`. If Redis is down, fail open for rate limits and fail closed for budgets.
- Streaming (`stream: true`) comes later: add `stream_options: { include_usage: true }`, pipe the SSE body back, and read usage from the final chunk.

## Requirement IDs (reference these in commits and test names)

- **Gateway:** GW-01 OpenAI-format endpoint · GW-02 key auth · GW-03 rate limit · GW-04 budget · GW-05 model routing · GW-06 provider key from env · GW-07 streaming · GW-08 logging · GW-09 cost · GW-10 tags
- **Auth and access:** AU-01 sign up/login (first login creates org, user is owner) · TM-01 teams + budgets · KY-01 keys (show once, list prefix only, revoke) · RB-01 team_lead sees only their team
- **Dashboard:** DB-01 KPIs, spend over time, by team, top users, by model · DB-02 paginated request log
- **Payments:** PY-01 Free (1 team, 10k req/month) vs Pro via Razorpay webhook
- **Demo data:** SD-01 seed script

## Non-negotiable rules

- **Never** commit secrets. Provider keys live only in `.env.local` / Vercel env. Never log or return them.
- Gateway keys are shown once at creation and stored only as a sha256 hash.
- Every dashboard query filters by the logged-in user's `org_id` on the server, never from URL params.
- Verify the Razorpay webhook signature before changing any plan.
- Validate request bodies with Zod.

## Git and GitHub workflow (permanent)

These rules are permanent and apply to every Git and GitHub operation.

### Repository

- The canonical GitHub repository is `https://github.com/RajeshK1006/GateWay-`.
- The repository's Git username and email are already configured locally. Do not change them.
- Never request, print, expose or store Git passwords, personal access tokens, OAuth tokens or any other credentials.
- Never assume credentials are available. When an operation is explicitly authorized, verify that operation's authentication and stop if credentials are unavailable.
- Preserve all existing local commits and history.

### Initial repository publication

The intended initial publication sequence is:

1. Preserve all existing local project commits and history.
2. Publish the existing project history to the remote `master` branch.
3. Establish the `main`, `uat`, `qa` and `prod` branches.
4. Verify the branches and commit history after publication.

- This sequence is the intended workflow, not authorization to execute it now.
- Do not initialize another repository, overwrite existing history, force-push or discard local commits.
- Before the actual publication, inspect the existing local branch, commit history, remote configuration and GitHub repository state, and report any conflicts before proceeding.
- Do not begin publication until I explicitly approve that operation.

### Task branch workflow

For every new feature, fix or chore task:

1. Synchronize the local `dev` branch with the remote `dev` branch before starting.
2. Create a dedicated branch from that up-to-date `dev` using a short, descriptive, lowercase kebab-case name:
   - `feature/<feature-name>` for a new feature.
   - `fix/<short-kebab-name>` for a bug fix or correction to already-merged work.
   - `chore/<short-kebab-name>` for documentation, cleanup or tooling with no behaviour change.
3. Implement only the approved task on that branch.
4. Follow all project rules, including mandatory tests, Playwright browser testing for UI/runtime changes, and documentation updates.
5. Run the relevant regression tests.
6. Review the changes and ensure there are no unrelated modifications.
7. Push the branch only after my explicit approval.
8. Create a pull request targeting `dev` only after my explicit approval.
9. Handle PR review and merge through the GitHub UI.
10. After the PR is merged, synchronize local `dev` before creating another task branch.

Never start a new task branch from an outdated local `dev` or from another task branch. Branch naming details are maintained in `AGENTS.md` section 7.2.

Promotion path: `dev` → `main` → `qa` → `uat` → `prod`, one step at a time, each step as a pull request that I merge in the GitHub UI.

Merge methods:

- `feature`/`fix`/`chore` → `dev` pull requests may be squash-merged.
- Every promotion pull request (`dev` → `main`, `main` → `qa`, `qa` → `uat`, `uat` → `prod`) must use "Create a merge commit", never squash.
- Squashing a promotion creates divergent histories, so later promotions cannot fast-forward or merge cleanly.

### Pull request rules

- Every task should have its own pull request targeting `dev`.
- Pull request descriptions must summarize the feature, the implementation, the testing performed and any relevant limitations.
- Do not combine unrelated features into one pull request.
- Do not merge without the required review and approval policy.
- Do not bypass branch protection or required checks.
- GitHub generally does not allow the PR author's own review to count as an approval. Do not claim that self-approval is possible without verifying the repository's actual settings.
- Where the same account is used for both PR creation and repository administration, distinguish between:
  - formal approval by a separate authorized reviewer; and
  - the PR author merging through the GitHub UI where repository settings permit it.

### Branch responsibilities

| Branch | Intended responsibility |
|---|---|
| `dev` | Integration branch and target for all task pull requests. |
| `main` | Stable, release-ready branch, promoted from `dev`. |
| `qa` | QA environment branch. |
| `uat` | UAT environment branch. |
| `prod` | Production environment branch. |
| `master` | Initial publication of the existing local project history; unused. |

These are the approved branch responsibilities and promotion path. Do not invent automatic deployment triggers or CI/CD behaviour; those must be defined and approved separately.

Code on `qa`, `uat` or `prod` does not mean those databases are migrated. Database migrations per environment still require separate explicit approval.

### Approval and safety policy

- Never commit, push, create a remote, create or delete branches, or open, approve or merge pull requests without my explicit approval for the relevant operation.
- Permission to implement a feature is not permission to push it.
- Permission to create documentation is not permission to execute Git operations.
- Before any push, show the branch, remote, commits and files that will be pushed.
- Before any pull request, show the source branch, target branch and change summary.
- Stop and wait for my approval whenever an operation requires it.
- Inspect staged files before committing and ensure environment files and secrets are excluded.
- Do not commit or push documentation changes without my explicit approval.

## Testing conventions

**Mandatory testing policy** (the agent checklist also appears in `AGENTS.md` section 11):

1. Every new feature or component gets a dedicated test file with meaningful tests for its expected behaviour.
2. When modifying a component that already has a test file, update that same test file to cover the modified behaviour. Do not create duplicate test files unnecessarily.
3. If a modified component has no existing test file, create a dedicated test file.
4. Tests must verify actual behaviour, including success, validation, edge and failure cases where appropriate. Do not merely assert file existence or component rendering.
5. For UI changes and runtime-affecting features, use Playwright browser automation in addition to manual testing. Playwright must launch the actual application in a browser, exercise the important user workflows and interactions, verify desktop and mobile layouts where relevant, and fail on browser console errors, uncaught JavaScript exceptions/page errors, failed network requests and other runtime errors that may otherwise appear only in DevTools.
6. Manual browser testing is also mandatory. Playwright does not replace manual verification of visual appearance, responsiveness and usability.
7. Run the relevant automated tests after every change and the related regression tests where applicable.
8. Fix implementation-caused test failures and browser runtime errors before declaring the task complete.
9. Prefer the existing testing framework and Playwright configuration. Do not install new testing dependencies or configure additional tooling without explicit approval.
10. If Playwright is not installed or configured, stop and report exactly what is missing. Ask for approval before installing dependencies or changing the testing setup.
11. Never claim tests passed unless they were actually executed.
12. The final report must include the exact commands executed, test pass/fail/skipped counts, Playwright browser test results, browser console/runtime error findings, manual testing performed, and any remaining failures or limitations.
13. Update `PROJECT_CONTEXT.md` after completed implementation tasks with verified implementation and testing status.

**Current tooling and file map:**

- Use the Node.js built-in `node:test` runner and the existing npm scripts for the current suites. Do not add Vitest, Jest or any other test framework without approval.
- Organize tests by feature area and keep one concern per file:
  - `test-logging.mjs` — gateway request logging (GW-08/GW-10).
  - `test-routing.mjs` — GW-05 provider-prefixed model routing, model lookup errors (400 `model_not_found`, 503 `model_lookup_unavailable`) and routed request logging, using the local stub provider and read-only DEV queries.
  - `test-db-resilience.mjs` — pure unit tests (no database) for `describeDbError` (timeout, network, auth, query/constraint, unknown, secret redaction) and `withDbRetry` (one retry for transient errors, give up after two attempts, no retry for non-transient errors).
  - `test-logs.mjs` — `/logs` page shell, table, pagination, invalid page and database-failure states (DB-02).
  - `test-log-filters.mjs` — `/logs` filter URL rules and filter behavior (DB-03).
  - `test-logs-helpers.mjs` — shared server lifecycle, HTTP fetch, read-only DEV database and assertion helpers. Import from it; never duplicate its code into a test file.
  - `test-errors.mjs` - branded 404 and error-boundary experience (existing headless-Chrome/CDP harness; predates the Playwright requirement).
  - `test-models.mjs` — GW-09 model pricing unique constraint (and backing index) verification against DEV using read-only catalog queries; requires `DATABASE_URL` via `npm run test:models`.
  - `e2e/smoke.spec.ts` - Playwright smoke journeys: home page and primary navigation, `/logs` filter apply/clear, and the intentional 404 verified by its HTTP status.
- Playwright config: `playwright.config.ts` runs two Chromium projects (`desktop-chromium` at 1440×1000 and `mobile-chromium` using the Pixel 5 profile) with one worker and no retries. It starts its own `next dev` server on `127.0.0.1:3100` via `webServer` and writes a list report plus an HTML report to `playwright-report/`.
- Scripts: `npm run test:logging`, `npm run test:routing`, `npm run test:db-resilience`, `npm run test:cost`, `npm run test:logs` (runs `test-logs.mjs` then `test-log-filters.mjs` sequentially), `npm run test:log-filters` (filter file only), `npm run test:models`, `npm run test:errors`, `npm run test:e2e`, `npm run test:e2e:headed`, `npm run test:e2e:ui`, `npm run test:e2e:report`.
- Next.js allows only one dev server per project directory, and a different port does not bypass that restriction. Run the Next.js test files sequentially (`--test-concurrency=1`); never start two `next dev` instances in parallel. Do not run Playwright while another `next dev` server is running in this repository; `playwright.config.ts` refuses to start in that case.
- Tests that touch Neon DEV must be read-only unless the user explicitly approves creating and cleaning up test data. The Playwright smoke journeys stay read-only: they never POST to `/api/v1/chat/completions`.
- Playwright tests share a fixture that fails a test on browser console errors, uncaught page errors, genuine failed network requests and unexpected HTTP 4xx/5xx responses. Normal navigation aborts and browser-shutdown aborts are ignored. A test that expects a 4xx/5xx response (for example the branded 404) must allow it explicitly with `monitor.allowHttp(...)` and verify the response status.
- **Playwright status (2026-12-12): installed and configured.** `@playwright/test@1.66.0` is a devDependency and Chromium is the only installed browser. The suite is `e2e/smoke.spec.ts`. Do not add other browsers, testing frameworks or CI workflow without explicit approval. The legacy `test-errors.mjs` CDP harness must not be extended; new UI/runtime work uses Playwright.

## How I want you to work with me

1. **One small vertical slice at a time.** Each task should fit in about 1 hour and end with something I can run or click. Never build the whole project in one go.
2. **Before writing code**, tell me in 3–5 lines what you'll change and which files. Then do it.
3. **After each task**, tell me how to verify it (exact command or URL), and suggest a commit message like `feat(GW-02): hash and resolve gateway keys`.
4. **Then stop and wait for me.** Don't start the next task until I say so.
5. **I'm learning this stack.** Briefly explain any Next.js / Drizzle / Redis concept the first time it appears, in plain words. Compare to .NET when it helps (e.g. "a server action is like a controller action the form calls directly").
6. **Keep it simple.** No abstractions, patterns or libraries "for later". If something is out of v1 scope, say so and skip it.
7. **If you're unsure about a library's current API**, check the installed version or docs instead of guessing.
8. **If I'm stuck on an error**, explain the cause first, then the fix.
9. **Write tests alongside features** once the core works: unit tests for cost/limits/auth logic and Playwright for user journeys. Follow the mandatory testing policy above; Playwright is installed and configured and is required for UI/runtime changes.

## Build order

- **Week 1 — the counter works**
  1. `create-next-app`, push, deploy to Vercel
  2. Gateway route forwards to Groq (no auth yet)
  3. Neon + `request_logs`, one row per request
  4. Drizzle schema + migration
  5. `/logs` page with a shadcn table
  6. `models` table + cost calculation
- **Week 2 — who is calling**
  1. Auth
  2. Teams + budgets
  3. Key generation (hashed)
  4. Gateway key check (401)
  5. Logs carry org/team/key
  6. Seed script
- **Week 3 — CTO view and guard rails**
  1. KPI cards + spend chart
  2. Team / user / model breakdowns
  3. Redis rate limit (429)
  4. Redis budget (402)
  5. `team_lead` role
  6. Streaming
- **Week 4 — money, tests, launch**
  1. Razorpay checkout + webhook
  2. Playwright journeys + GitHub Actions
  3. README with architecture diagram

## Definition of done for v1

A stranger can open the live URL, sign up, create a team and key, send a request with the OpenAI SDK, and see it on the dashboard within a minute. An over-budget team gets a 402. Playwright passes locally (Playwright is installed and configured; CI is not installed yet and requires explicit approval).

## First task

Week 1, task 1 and 2:
- Set up the Next.js project.
- Create `app/api/v1/chat/completions/route.ts` that forwards the request body to Groq's OpenAI-compatible endpoint using `GROQ_API_KEY` from env, and returns the response unchanged.
- Give me a `test.mjs` that calls it with the OpenAI SDK (`baseURL: http://localhost:3000/api/v1`).
- Start by checking what's already in the folder, then tell me your plan.
