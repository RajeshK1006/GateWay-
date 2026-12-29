# Architecture

Product requirements live in `docs/product/brd.md` and `docs/product/prd.md` (authority for *what* to build). This file records the approved technical design; current state lives in `PROJECT_CONTEXT.md`.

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

Installed state is recorded in `PROJECT_CONTEXT.md`; this list is the approved stack.

- Next.js (App Router, TypeScript, strict mode), deployed on Vercel
- shadcn/ui + Tailwind; shadcn charts (Recharts) for graphs
- Neon Postgres + Drizzle ORM (migrations via drizzle-kit)
- Upstash Redis + @upstash/ratelimit
- Providers: Groq and Gemini (free tiers) and OpenAI (paid; current key has no credits), all OpenAI-compatible chat-completions endpoints
- Auth: Clerk (development instance; dashboard only — see "Auth (Clerk)" below)
- Razorpay in test mode for Free / Pro plans
- Zod for validation (approved; installed 2026-12-23 in S7 for team input)
- Automated tests use the Node.js built-in `node:test` runner (no Vitest/Jest); Playwright for end-to-end; GitHub Actions is planned for CI but not set up and needs explicit approval.

## Providers (GW-05)

| Provider | Model id prefix | Chat-completions endpoint | Server key env | Notes |
| --- | --- | --- | --- | --- |
| Groq | `groq/` | `https://api.groq.com/openai/v1/chat/completions` | `GROQ_API_KEY` | Free tier; test-only URL override `GROQ_CHAT_COMPLETIONS_URL`. 3 seeded models (prices refreshed 2026-12-28). |
| Gemini | `gemini/` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `GEMINI_API_KEY` | Free tier; test-only URL override `GEMINI_CHAT_COMPLETIONS_URL`. 6 seeded models. **Data note:** Gemini free tier: Google may use prompts to improve its products; don't send private data. |
| OpenAI | `openai/` | `https://api.openai.com/v1/chat/completions` | `OPENAI_API_KEY` | Paid account required; the current DEV key has no credits, so no OpenAI models are seeded yet. Test-only URL override `OPENAI_CHAT_COMPLETIONS_URL`. |

- Model names in `models.model_name` are the bare upstream ids (for example `openai/gpt-oss-20b` for Groq, `gemini-3.1-flash-lite` for Gemini — the `models/` prefix from Gemini's model list is not stored). Gateway ids are `<provider>/<model_name>`, for example `gemini/gemini-3.1-flash-lite` or `groq/openai/gpt-oss-20b`.
- A provider is configured only when it has an entry in `src/lib/gateway/providers.ts` **and** its API key env var is non-empty; an unset key makes the provider behave as not configured (models excluded from valid-id lists and 400 `model_not_found`).
- List prices are recorded in `models` even when a provider is on a free tier: `request_logs.cost_inr` uses those list prices so costs stay meaningful if a free tier changes or ends. Prices are checked against the official provider pages on the date recorded in `docs/database.md`; historical `request_logs` rows keep their stored `cost_inr` when a model's price changes.

## Environment variables (names and purposes only)

| Variable | Purpose | Secret |
| --- | --- | --- |
| `GROQ_API_KEY` | Server-side Groq API key used to forward chat completions. | Yes |
| `GEMINI_API_KEY` | Server-side Google Gemini API key used to forward chat completions. | Yes |
| `OPENAI_API_KEY` | Server-side OpenAI API key used to forward chat completions (current DEV key has no credits). | Yes |
| `DATABASE_URL` | PostgreSQL (Neon) connection string for runtime logging, `/logs`, the connectivity check and Drizzle Kit commands. | Yes |
| `USD_TO_INR` | Positive finite USD-to-INR rate used at log time to compute `cost_inr`; missing/invalid stores `0`. | No (value not committed) |
| `GROQ_CHAT_COMPLETIONS_URL` | Optional test-only override of the Groq upstream chat-completions URL. | No |
| `GEMINI_CHAT_COMPLETIONS_URL` | Optional test-only override of the Gemini upstream chat-completions URL. | No |
| `OPENAI_CHAT_COMPLETIONS_URL` | Optional test-only override of the OpenAI upstream chat-completions URL. | No |
| `GATEWAY_MODEL` | Optional model id for `scripts/try-gateway.mjs` (default `groq/openai/gpt-oss-20b`). | No |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk development-instance publishable key used by `<ClerkProvider>` and the Clerk browser bundle. | No (publishable) |
| `CLERK_SECRET_KEY` | Clerk development-instance secret key used by `clerkMiddleware`, server `auth()` and the Backend API test session helper. | Yes |
| `E2E_CLERK_USER_USERNAME` | Test-only identifier (email/username) of the dedicated Clerk E2E user; used by the Node `/logs` auth helper and Playwright global setup. | No (test-only) |
| `E2E_CLERK_USER_PASSWORD` | Test-only password for the Clerk E2E user; used by Playwright global setup. | Yes (test-only) |
| `GATEWAY_BASE_URL` | Optional base URL for `scripts/try-gateway.mjs` (default `http://localhost:3000`; `/api/v1` is appended). | No |
| `GATEWAY_API_KEY` | Client-side gateway key passed to the OpenAI SDK by `scripts/try-gateway.mjs`; required (the script exits with instructions if missing) and validated by the gateway (GW-02). | No (local placeholder) |
| `SEED_DEMO_EMAILS` | Comma-separated four owner emails in org order (`Acme Corp (demo)`, `Nimbus Health (demo)`, `Kirana Retail (demo)`, `Orbit Fintech (demo)`) used by `scripts/seed-demo.mjs` to resolve the existing Clerk users that own the demo orgs. Missing or not exactly four valid emails aborts. Tests use `--clerk-user-ids` instead. | No (demo identifiers) |
| `SEED_DEMO_EMAIL` | Fallback email for the Acme demo org owner only, used when the first `SEED_DEMO_EMAILS` entry is blank. | No (demo identifier) |

## Key decisions

- **Gateway:** App Router Route Handler + native `fetch`; passthrough via `arrayBuffer()` + `new Response()` keeps status/content-type; local failures use OpenAI errors.
- **Logging (S10, GW-08):** `after()` runs post-response (users never wait); best-effort (lazy DB, skip without `DATABASE_URL`, never fails request); metadata only (no content/headers/keys/IPs); `org_id`/`team_id`/`key_id` come from the matched API key (valid or revoked) for every later log, so a revoked key's 401 is attributed to its org/team/key while unknown/malformed/missing keys and lookup failures stay empty; legacy rows with `org_id NULL` are hidden from org-scoped `/logs`.
- **Database:** Neon HTTP Drizzle driver; `openai` devDependency for `scripts/try-gateway.mjs` only; `.env.example` placeholders only.
- **Auth (decided 2026-12-22):** Clerk development instance for dashboard sign-in/sign-up; orgs, memberships and roles live in our own Neon tables (`orgs`, `memberships`), not Clerk Organizations. Our user/org rows are created just-in-time on first visit; no Clerk webhooks. `users.id` is bigint identity, `orgs.id`/`teams.id`/`api_keys.id` are uuid. Clerk is used only by people using the dashboard: `/api/v1/*` stays public to Clerk and the gateway never calls Clerk.
- **Auth wiring (S6a):** Next.js 16 `src/proxy.ts` uses `clerkMiddleware`; the protected/public list lives once in `src/lib/auth/routes.ts` (protected `/logs`, `/teams`, `/keys`; public `/`, `/sign-in`, `/sign-up`, `/api/v1/*`). `/logs` re-checks server auth in server code. `/sign-in` and `/sign-up` use Clerk components styled with the neutral dark/Geist appearance tokens. S6a is wiring only: no DB tables or user/org provisioning.
- **First-visit user row (S6b, updated S6c):** `getCurrentUser()` is wrapped in React `cache()` (called only inside Suspense/dynamic server code with `cacheComponents`) and uses Clerk server `auth()`. `getOrCreateUser(clerkUserId, loadProfile)` selects by `clerk_user_id` first and calls `loadProfile` (Clerk `currentUser()`) **only when the row is missing**, inserting with `ON CONFLICT (clerk_user_id) DO NOTHING RETURNING` and re-selecting if another request won the race; all queries use `withDbRetry`. Email and name are insert-only (not synced on later visits) and `created_by`/`updated_by` stay NULL for self-created rows.
- **Org provisioning (S6c):** one owned org per user in v1. `getCurrentMembership()` (React `cache()`, built on `getCurrentUser()`) calls `getOrCreateOwnedOrg()`; it selects the user's owner membership first and, if missing, inserts the org (`name`, `plan = 'free'`, audit user ids) and owner membership in **one atomic SQL statement** (data-modifying CTE). A failed membership insert rolls back the org too, so no org is ever left without a membership; on unique violation (`23505`) it re-selects the winner's membership. The create is not blindly retried; reads use `withDbRetry`. Org name: `<first name>'s org`, else `<email local part>'s org`, else `My org`. The Neon HTTP driver has no interactive transactions (`db.transaction` throws; its `batch` delegates to the driver's transaction), so provisioning uses the single statement instead.
- **Membership roles:** `src/lib/auth/roles.ts` holds `ROLES = { OWNER: "owner", TEAM_LEAD: "team_lead" }`, `normalizeRole()` and `requireValidRole()`. Every role written to `memberships` is normalized and rejected unless exactly `owner`/`team_lead`; reads compare `normalizeRole(row.role)` against the `ROLES` constants. The partial unique index matches `role = 'owner'` exactly, so the database must only hold those two strings.
- **Teams (S7):** `src/lib/teams/validation.ts` parses the create-team form with Zod: trimmed `name` 1–60 characters and `monthlyBudgetInr` ₹1–₹1,00,00,000 with at most 2 decimals, validated in BigInt paise and returned as a canonical decimal string (for example `"5000.00"`) so the `numeric(12,2)` column stores it exactly. `src/lib/db/teams.ts` owns the data layer: `listTeams(orgId)` is newest-first and always filtered by the supplied org id using `withDbRetry`; `createTeam(orgId, userId, input)` rejects duplicate names case-insensitively after trimming within the same org (`lower(trim(name))`, not a DB constraint), sets `created_by`/`updated_by` to `userId`, and never retries the insert. `createTeamAction` derives `org_id`/`user_id` only from `getCurrentMembership()` (ignoring any form ids), redirects signed-out callers to `/sign-in`, allows only `ROLES.OWNER`, returns field errors via `useActionState`, and calls `revalidatePath("/teams")` after a successful insert (Next.js 16 re-renders the current route in the action response). `/teams` re-checks auth in server code like `/logs`, shows a safe error state with `describeDbError`, and renders a shadcn table with INR formatting (`Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" })`) and IST dates. No edit/delete, plan limits or spend/budget enforcement in S7.
- **API keys (S8, KY-01):** `api_keys` (`0007_api_keys`) stores only the sha256 hex hash, a 12-character display prefix, optional name, team/org, `rpm_limit` (written as `60` now; enforcement is Week 3) and `revoked_at`. `src/lib/keys/generate.ts` uses only `node:crypto`: key format `gw_live_` + `randomBytes(32).toString("base64url")` (43-char body); hash is sha256 hex; prefix is the first 12 characters. The full key exists only in the create-action response and the client's show-once panel; it is never stored, logged, listed or returned again, and the panel reminds “Copy this key now. You won't be able to see it again.” until Done clears it (form remount). `src/lib/db/api-keys.ts` owns the data layer: `listApiKeys(orgId)` is newest-first, org-filtered and never selects `key_hash`; `createApiKey(orgId, userId, input)` verifies the team belongs to the org (`TeamNotFoundError`), stores hash/prefix/`rpm_limit = 60`/audit ids, and retries once on a hash unique violation; `revokeApiKey(orgId, userId, keyId)` updates only the org's active key (`revoked_at` + audit ids), is a repeat no-op, and returns not found for unknown/other-org keys (`ApiKeyNotFoundError`). Never deletes key rows. Server actions take org/user only from `getCurrentMembership()`, are owner-only, ignore form org ids and return generic safe errors. `/keys` re-checks auth in server code, lists only the session org's keys, shows an empty-teams state linking to `/teams`, and uses a two-step revoke control. Gateway key checking is added in S9 (GW-02, below).
- **Gateway key auth (S9, GW-02; updated S10):** the route checks the key **first**, before reading the JSON body or looking up a model. `src/lib/keys/parse.ts` `extractApiKey(request)` reads `Authorization`, accepts a case-insensitive `Bearer` scheme followed by exactly one space, and requires the key to match the exact generated format (`API_KEY_PREFIX` + 43 base64url characters, with the regex built from `generate.ts` constants). Missing or malformed keys return `401 invalid_api_key` immediately without touching the database. Well-formed keys are sha256-hashed and looked up by `findApiKeyByHash(hash)` in `src/lib/db/api-keys.ts`, which selects only `id`, `org_id`, `team_id`, `revoked_at` where `key_hash = hash` using `withDbRetry` (never selects or returns `key_hash` or secrets) and returns `{ keyId, orgId, teamId, revoked } | null`; unknown or missing keys return `null`, while a revoked key is returned with `revoked: true` and still rejected with `401 invalid_api_key`. Every 401 uses the exact OpenAI shape and message `Invalid API key provided.` (`type: "invalid_request_error"`, `code: "invalid_api_key"`) so callers cannot distinguish revoked from unknown keys, and the key is never echoed or logged. A lookup failure after retry (including missing `DATABASE_URL`) returns `503 key_lookup_unavailable` with a generic message and logs a safe `[gateway] key lookup failed (...)` line via `describeDbError`. The provider is never called on any rejection. Every 401/503 is logged through the existing `after()` path as status 401/503, 0 tokens, cost 0, `model`/`provider` NULL (request body not read); ownership follows the rules below. Valid keys continue through the unchanged JSON/body/model/provider flow. `scripts/try-gateway.mjs` requires `GATEWAY_API_KEY` and exits clearly if unset; the `local-test-key` fallback is removed. It targets `GATEWAY_BASE_URL` (default `http://localhost:3000`) + `/api/v1` and prints only the target host before the request.
- **Log ownership and `/logs` scoping (S10, GW-08 / DB-02):** after `findApiKeyByHash()` matches a key (valid or revoked), the route keeps its `{ orgId, teamId, keyId }` and passes it to every later `scheduleLog` call (success, 400 invalid body, 400 `model_not_found`, 503 model lookup, 500, provider errors); unknown/malformed/missing keys and key-lookup 503s log empty ownership. HTTP responses and the identical 401 body/message for revoked vs unknown keys are unchanged. `src/lib/gateway/log.ts` accepts optional ownership ids and inserts them without ever throwing or logging keys. `src/lib/db/request-logs.ts` requires a non-optional `orgId` on `getRequestLogsPage(orgId, query)` and `getRequestLogsFilterOptions(orgId)` and ANDs `org_id = orgId` into the count, page and distinct model/status queries; page rows `LEFT JOIN teams` on `request_logs.team_id` for the Team column name (`—` when missing). `/logs` `page.tsx` passes `membership.orgId` from the server session into the server-only `LogsContent`; `org_id` always comes from the session, never `searchParams`; `LogsContent` stays a server component. No migration or backfill: old Week 1 rows with `org_id NULL` remain in the database but never appear on `/logs` or in its filter options.
- **Audit-column FKs (decided 2026-12-22, applied in DEV):** `created_by`/`updated_by` → `users.id` FKs exist on **all** tables (`users` self-reference, `models`, `request_logs`, `orgs`, `memberships`, `teams`, `api_keys`) with `ON DELETE SET NULL` and `ON UPDATE NO ACTION`, added by forward migrations `0004_audit_user_fks`, `0005_orgs_memberships`, `0006_teams` and `0007_api_keys`. No indexes were added on the FK columns: PostgreSQL does not auto-index them, so deleting a user scans `request_logs`; accepted for now, revisit with real data.
- **Approved unique exceptions (decided 2026-12-22; partial index 2026-12-23):** `users.clerk_user_id`, `memberships(org_id, user_id)`, partial unique index `memberships_one_owned_org_per_user` on `memberships(user_id) WHERE role = 'owner'` (prevents concurrent first visits creating two owned orgs for one user), and `api_keys.key_hash` (confirmed again 2026-12-25 and applied in `0007_api_keys`), joining existing `models(provider, model_name)`. All are data-correctness constraints, not performance indexes.
- **New dependencies (approved 2026-12-22):** `@clerk/nextjs` (dependency, installed in S6a), `@clerk/testing` (devDependency, installed in S6a), `zod` (installed 2026-12-23 in S7; `4.6.7`).
- **Models:** BIGINT identity PK, `provider`/`model_name`, `numeric(12,6)` prices, `bigint` audit user IDs (FK to `users.id` to be added in S6b via `0004_audit_user_fks`); unique `(provider, model_name)` `NULLS NOT DISTINCT` is approved data-correctness exception.
- **Demo seed (SD-01, four-org update 2026-12-29):** `scripts/seed-demo.mjs` (CLI) and `scripts/lib/seed-demo-generator.mjs` (pure deterministic per-org generator) create/clean four clearly marked DEMO orgs in DEV: `Acme Corp (demo)` (Platform, Search, Support Bot, Data Science; mixed Groq chat + Gemini Flash RAG/search, ~12.5k rows), `Nimbus Health (demo)` (Clinical Notes, Patient Chat, Research; Gemini-heavy long-context Flash/Flash-Lite/3.6 Flash, ~6k rows), `Kirana Retail (demo)` (Catalog, Customer Support, Marketing; high volume on cheapest models `gpt-oss-20b`/`gemini-3.1-flash-lite`/`gemini-3.5-flash-lite`, ~8k rows) and `Orbit Fintech (demo)` (Risk, Compliance, Engineering, Support; premium `gemini-4-hydrogen`/`gemini-helium` for risk/compliance, `qwen/qwen3.8-27b` for engineering, cheaper support, ~5k rows). `SEED_DEMO_EMAILS` must contain exactly four comma-separated emails in org order (`SEED_DEMO_EMAIL` remains an Acme fallback; test override `--clerk-user-ids`); each is resolved through the Clerk Backend API, and the script aborts if any owner already owns an org whose name is not that row's exact demo name; non-demo orgs are never touched. Every org uses >=5 models across both locally configured providers (Groq + Gemini; OpenAI ignored); the union covers all 9 `models` catalogue rows; `model` stores the bare name and `provider` is stored separately; Gemini completion tokens include thinking tokens. Deterministic ~30 days ending now with weekday/weekend, IST business-hour peaks, mild growth, 2-3 `seed:<feature>` features per team and 8-15 `user_tag` emails on the org's own domain. One active `seed: <team>` key per team plus one revoked `seed: Old CI key` per org on that org's configured team (~10 days old); keys are created via `createApiKey` and stored hash + prefix only (full keys are never printed/stored); all org 401 rows belong to the revoked key and are dated strictly after its `revoked_at`, and active keys have no 401 rows. ~95% status 200; non-200 rows (400/401/502/503) have 0 tokens and cost 0; `cost_inr` uses the existing `calculateCostInr` with `USD_TO_INR` (abort if missing/invalid). Budgets are calibrated per team from IST month-to-date spend: one team ~110% (over), one ~85%, the rest 30-60%, rounded to the nearest ₹50 when target <₹5,000 (else ₹500), minimum ₹100. Default is a read-only dry run with per-org + grand-total report and 3 sample rows per org; writes and `--clean` require `--yes-dev`; production (`NODE_ENV=production`) is refused; `--clean` deletes all four demo orgs' seeded data in FK order (`request_logs` `feature_tag LIKE 'seed:%'`, `api_keys`, `memberships`, `teams`, `orgs`) and keeps users; re-running the write path replaces prior demo data. DEV write 2026-12-29: 31,390 rows across the four orgs (12,174 / 6,131 / 8,060 / 5,025), 9/9 models; cleanup requires separate approval.
- **Cost:** exact BigInt math, half-up (6 stored, 4 displayed); `cost_inr` stored at log time, never recalculated; missing/invalid `USD_TO_INR` stores `0`.
- **GW-05 routing:** split at first `/` only; exact `models` match; configured providers only (server map entry plus non-empty key env; unset key behaves as not configured and no longer returns 500 `missing_api_key`); fail closed with 400 `model_not_found` / 503 `model_lookup_unavailable`, provider never called.
- **Provider usage normalisation (GW-05 extension, 2026-12-28):** one helper `src/lib/gateway/usage.ts` (`normalizeUsage`, `extractTokenUsage`) runs before `logRequest` writes `request_logs` and before `cost_inr` is calculated. Gemini completion tokens are `max(completion_tokens, total_tokens - prompt_tokens)` because Gemini's OpenAI-compatible endpoint hides thinking tokens from `completion_tokens` (observed `{prompt 11, completion 1, total 62}` → 11/51) and bills them as output; Groq and OpenAI use `completion_tokens` as-is because their reasoning tokens are already included. Timing fields are ignored.
- **Model prices (2026-12-28):** DEV `models` has 3 Groq rows (refreshed `openai/gpt-oss-20b`/`120b` + new `qwen/qwen3.8-27b`), 6 Gemini rows, and 0 OpenAI rows; existing `request_logs` keep their stored `cost_inr` and are never recomputed. Source URLs, counts and the known `gemini-3.6-flash` 2027-01-01 price change live in `docs/database.md`.
- **DB resilience:** one retry after ~500 ms (timeout/network only) for gateway key lookup, model lookup/listing, `/logs` and log insert; `describeDbError` logs category/code only.
- **Production prerender safety (2026-12-27):** protected dashboard pages (`/logs`, `/teams`, `/keys`) call `await connection()` at the top of their Suspense-wrapped dynamic component before Clerk session reads or database queries, so Cache Components never runs request-time work during static-shell prerendering (where a hanging Neon `fetch` rejects with Next.js's `HANGING_PROMISE_REJECTION` and was caught/logged as a false `timeout`). Every page/content catch block around request-time data calls `unstable_rethrow(error)` before logging a safe `describeDbError` line or returning the generic error state, so Next.js redirect/prerender signals are never swallowed. `tests/integration/test-production-pages.mjs` (`npm run test:prod-pages`) guards production `next build` + `next start` behavior with healthy and bad `DATABASE_URL`.
- **Tests:** `node:test` instead of Vitest/Jest; shared helpers in `test-logs-helpers.mjs`.
- **`/logs`:** server-rendered Suspense, 50-row offset pages (51-row probe), IST, shadcn table; org-scoped by the session's `org_id` for the page, count and filter options; Team column via `LEFT JOIN teams` (`—` when missing), readable on desktop with mobile horizontal table scroll; pure URL filter module, distinct DB filter options, invalid filters ignored (reversed dates empty), filters kept when paging; 100-char escaped `ILIKE` search over `model`, `user_tag`, `feature_tag` only; empty state says `No requests yet.` with a `/keys` action.
- **UI:** dark-only neutral theme; handcrafted brand mark/favicon/nav; Next 16 `retry`; self-contained `global-error.tsx`; digest-only errors.
- **Playwright:** two Chromium projects, own `next dev` on `localhost:3100` with guard; global setup signs the dedicated E2E Clerk user in once through `@clerk/testing` and stores the browser state for all existing journeys; signed-out auth tests use an empty state; fixture fails on console/page errors, failed requests, unexpected 4xx/5xx.
- **Deployment (dev-only demo):** live demo URL https://tollgate-chi-ecru.vercel.app (Vercel project `tollgate`). Vercel deploys ONLY the `dev` branch: Production Branch = `dev`; the Ignored Build Step skips every other branch. It uses the DEV Neon database, shared with local tests — safe because data is org-scoped and test data cleans itself up; never point tests at the demo account. Function region `sin1` matches Neon `ap-southeast-1`. Clerk development instance on the `*.vercel.app` URL ("Development mode" badge expected); Clerk sign-ups are Restricted until the Week 3 rate limits (S13) and budget counter (S14) exist. `main`/`qa`/`uat`/`prod` keep receiving code promotions (merge commits) but have no deployments. Required Vercel env vars (names only): `DATABASE_URL`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `USD_TO_INR`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`; the `E2E_*`, `GATEWAY_API_KEY`, `SEED_DEMO_EMAIL` and `SEED_DEMO_EMAILS` vars are local-only.
- **Try-gateway script:** `scripts/try-gateway.mjs` reads the base URL from `GATEWAY_BASE_URL` (default `http://localhost:3000`), appends `/api/v1`, accepts `GATEWAY_MODEL` (default `groq/openai/gpt-oss-20b`), still requires `GATEWAY_API_KEY`, and prints only the target host before the request (never the key).
- **Git:** `dev` is the integration branch; promotions use merge commits, never squash.

## File map (actual `src/` tree)

| File | Purpose |
| --- | --- |
| `src/app/api/v1/chat/completions/route.ts` | Gateway `POST` handler: API key extraction/validation and hash lookup (GW-02), JSON parse, body validation, `<provider>/<model_name>` routing via `models`, provider-key check, forward, upstream passthrough, one `after()` log per request. |
| `src/app/layout.tsx` | Root layout: metadata template, dark viewport/theme colour, Geist Sans/Mono fonts, skip link, `ClerkProvider` (appearance + auth URLs), `SiteHeader`. |
| `src/app/globals.css` | Tailwind 4 theme tokens: neutral dark palette, semantic status colours, centralized `type-*` typography utilities; explicit cascade layer order so Clerk can sit in `@layer clerk`. |
| `src/app/page.tsx` | Minimal branded landing page. |
| `src/app/sign-in/[...sign-in]/page.tsx` | Clerk `<SignIn>` page (`/sign-in`, metadata, Suspense fallback, redirects to `/logs`). |
| `src/app/sign-up/[...sign-up]/page.tsx` | Clerk `<SignUp>` page (`/sign-up`, metadata, Suspense fallback, redirects to `/logs`). |
| `src/proxy.ts` | Next.js 16 proxy (`clerkMiddleware`): protects configured dashboard routes, leaves public routes and `/api/v1/*` untouched. |
| `src/lib/auth/routes.ts` | Single source of truth for protected and public route rules and auth paths. |
| `src/lib/auth/current-user.ts` | `getCurrentUser()` (React `cache()`): Clerk server `auth()`, selects our `users` row; calls Clerk `currentUser()` only through the lazy profile loader when the row is missing. |
| `src/lib/auth/current-membership.ts` | `getCurrentMembership()` (React `cache()`): built on `getCurrentUser()`, provisions/returns `{ userId, orgId, role }` via `getOrCreateOwnedOrg()`; for Suspense/dynamic server code. |
| `src/lib/auth/roles.ts` | Shared `ROLES` constants (`owner`, `team_lead`), `normalizeRole()` and `requireValidRole()` (write validation). |
| `src/lib/auth/clerk-appearance.ts` | Clerk appearance mapped to neutral dark tokens, restrained blue accent and Geist fonts (no gradients/animations). |
| `src/app/icon.svg` | Handcrafted SVG favicon (replaces `favicon.ico`). |
| `src/app/error.tsx` | Route-level client error boundary (`retry` prop, generic copy, digest only). |
| `src/app/global-error.tsx` | Root-level client error boundary: self-contained document, fonts, brand header, digest only. |
| `src/app/not-found.tsx` | Branded 404 page (`noindex`, home and `/logs` actions). |
| `src/app/logs/page.tsx` | `/logs` shell, metadata and `<Suspense>` wrapper; `AuthenticatedLogsContent` awaits `connection()` for request-time rendering, calls `getCurrentMembership()` (first-visit user/org provisioning), redirects signed-out visitors to `/sign-in`, shows the generic error state on provisioning failure (after `unstable_rethrow`) and passes the session `membership.orgId` into server-only `LogsContent` (never from `searchParams`). |
| `src/app/logs/logs-content.tsx` | Server component: receives required `orgId` from the session, awaits `searchParams`, validates filters, calls org-scoped filter-option/page queries, rethrows Next.js framework signals via `unstable_rethrow`, renders filter bar, active-filter summary, table, empty/error/pagination states; empty state is `No requests yet.` with a `/keys` action. |
| `src/app/logs/logs-filters.tsx` | Client filter bar: search, model/status selects, IST date inputs, Apply/Clear, pending state. |
| `src/app/logs/request-logs-table.tsx` | Presentational shadcn table: IST timestamps, Team name (`—` when missing), status badges, aligned numeric/tabular cells, INR Cost column; readable desktop layout with mobile horizontal scroll. |
| `src/app/teams/page.tsx` | `/teams` shell, metadata and `<Suspense>` wrapper; `AuthenticatedTeamsContent` awaits `connection()`, calls `getCurrentMembership()`, redirects signed-out visitors to `/sign-in`, loads the session org's teams, and shows a safe error state on failure (after `unstable_rethrow`). |
| `src/app/teams/teams-content.tsx` | Presentational `/teams` content: header/description, create form (owners only) and teams table (Name, Monthly budget in INR, IST Created) with empty/error states. |
| `src/app/teams/create-team-form.tsx` | Client create-team form (`useActionState`): name + monthly budget inputs, field-level errors under each field, pending state on the Create team button. |
| `src/app/teams/actions.ts` | `createTeamAction` server action: session membership/owner check, Zod parse, `createTeam`, duplicate-name field error, `revalidatePath("/teams")`, safe `describeDbError` logging. |
| `src/app/teams/action-state.ts` | Shared `CreateTeamActionState` type and idle initial state for `useActionState`. |
| `src/app/keys/page.tsx` | `/keys` shell, metadata and `<Suspense>` wrapper; `AuthenticatedKeysContent` awaits `connection()`, calls `getCurrentMembership()`, redirects signed-out visitors to `/sign-in`, loads the session org's keys and teams and shows a safe error state on failure (after `unstable_rethrow`). |
| `src/app/keys/keys-content.tsx` | Presentational `/keys` content: header/description, create form (owners only), post-create show-once panel, keys table (Name, Team, Prefix, RPM limit, Created, Status, action) with empty/error states. |
| `src/app/keys/create-key-form.tsx` | Client create-key form (`useActionState`): team select + optional name, field-level errors, and a post-create panel showing the full key once with the warning “Copy this key now. You won't be able to see it again.”, Copy + Done; remounts after Done so the key is not retained. |
| `src/app/keys/revoke-key-control.tsx` | Client two-step revoke control (`Revoke` → `Confirm revoke` / `Cancel`) with pending state. |
| `src/app/keys/actions.ts` | `createApiKeyAction` / `revokeApiKeyAction` server actions: session membership/owner check, org-scoped data-layer calls, safe form errors, `revalidatePath("/keys")`, safe `describeDbError` logging; never logs keys. |
| `src/app/keys/action-state.ts` | Shared `CreateApiKeyActionState` type and idle initial state for `useActionState`. |
| `src/components/brand-mark.tsx` | Handcrafted inline SVG brand mark. |
| `src/components/site-header.tsx` | Sticky header: brand link; signed-in `NavLinks` + Clerk `UserButton`, signed-out `Sign in` link. |
| `src/components/nav-links.tsx` | Client navigation (`Request logs`, `Teams`, `API keys`) with `usePathname`, `aria-current` and `whitespace-nowrap` labels. |
| `src/components/ui/badge.tsx` | shadcn Badge primitive (`type-meta` base). |
| `src/components/ui/button.tsx` | shadcn Button primitive (`type-control` base). |
| `src/components/ui/input.tsx` | shadcn Input primitive (filter bar). |
| `src/components/ui/label.tsx` | shadcn Label primitive (filter bar). |
| `src/components/ui/select.tsx` | shadcn Select primitive (filter bar). |
| `src/components/ui/skeleton.tsx` | shadcn Skeleton primitive. |
| `src/components/ui/table.tsx` | shadcn Table primitive (`type-table` bases, container props). |
| `src/lib/utils.ts` | Re-exports the shadcn `cn` helper. |
| `src/lib/db/index.ts` | Lazy Drizzle + `@neondatabase/serverless` HTTP client from `DATABASE_URL`. |
| `src/lib/db/schema.ts` | Drizzle tables and constraints: `users`, `models`, `request_logs`, `orgs`, `memberships` (with `team_id`), `teams`, `api_keys`. |
| `src/lib/db/errors.ts` | `describeDbError()` (fixed categories + safe code) and `withDbRetry()` (one retry on timeout/network only). |
| `src/lib/db/models.ts` | `findModel`, `listModelIds` (GW-05 routing) and `getModelPricing` (GW-09). |
| `src/lib/db/users.ts` | `getOrCreateUser(clerkUserId, loadProfile)`: find-or-insert a user by Clerk user id, profile loader called only when missing, race-safe via the unique constraint and `ON CONFLICT DO NOTHING`, with `withDbRetry`. |
| `src/lib/db/orgs.ts` | `getOrCreateOwnedOrg(user)`: select the user's owner membership or create org + owner membership in one atomic CTE statement (`plan = 'free'`, audit user ids), re-select on unique violation; no interactive transaction. |
| `src/lib/db/teams.ts` | `listTeams(orgId)` (newest first, org-scoped, `withDbRetry`), `createTeam(orgId, userId, input)` (duplicate-name check in org, audit ids, exact decimal budget string, no insert retry) and `DuplicateTeamNameError`. |
| `src/lib/teams/validation.ts` | Zod schemas and `parseCreateTeamInput()`: trimmed team name 1–60 chars, monthly INR budget ₹1–₹1,00,00,000 with max 2 decimals, canonical two-decimal string output, field-level error messages. |
| `src/lib/keys/generate.ts` | Gateway key generation with `node:crypto`: `gw_live_` + 32 random bytes base64url (`gw_live_[A-Za-z0-9_-]{43}`), sha256 hex hash, 12-character prefix (`API_KEY_PREFIX_LENGTH`), `API_KEY_BODY_LENGTH = 43`, `API_KEY_RPM_LIMIT = 60`. |
| `src/lib/keys/parse.ts` | `extractApiKey(request)`: parses `Authorization: Bearer <key>` (scheme case-insensitive, exactly one space) and validates the exact generated key format built from `generate.ts` constants; returns `null` otherwise. |
| `src/lib/keys/validation.ts` | Zod create-key input parsing (optional trimmed `name` max 60, `teamId` uuid) and `isValidApiKeyId` uuid check. |
| `src/lib/db/api-keys.ts` | `findApiKeyByHash(hash)` (selects `id`/`org_id`/`team_id`/`revoked_at` only with `withDbRetry`; returns `{ keyId, orgId, teamId, revoked } \| null`; unknown/missing → `null`; never selects `key_hash`), `listApiKeys(orgId)` (newest first, org-scoped, never selects `key_hash`, `withDbRetry`), `createApiKey(orgId, userId, input)` (team-in-org check, hash + prefix + `rpm_limit = 60` + audit ids, one retry on unique-violation hash clash), `revokeApiKey(orgId, userId, keyId)` (updates only the org's active key, sets `revoked_at`/audit ids, repeat is a no-op), `TeamNotFoundError`/`ApiKeyNotFoundError`. |
| `src/lib/db/request-logs.ts` | Org-scoped paginated filtered `/logs` read query (`getRequestLogsPage(orgId, query)` with team `LEFT JOIN` and `org_id` filter on count/page), page validation, distinct filter options (`getRequestLogsFilterOptions(orgId)` org-scoped). |
| `src/lib/gateway/providers.ts` | Plain provider map for `groq`, `gemini` and `openai`: chat-completions URL (+ test override env var) and key env var name; `isConfiguredProvider` requires a non-empty key env. |
| `src/lib/gateway/usage.ts` | Single provider usage-normalisation helper: Gemini completion = `max(completion_tokens, total_tokens - prompt_tokens)`; Groq/OpenAI use `completion_tokens` as-is; `extractTokenUsage` parses response JSON safely. |
| `src/lib/gateway/cost.ts` | Exact BigInt INR cost calculation (6-decimal storage), `parseUsdToInr`, display rounding to 4 decimals. |
| `src/lib/gateway/log.ts` | Metadata-only `request_logs` writer used inside `after()`; accepts optional `orgId`/`teamId`/`keyId` and inserts ownership; never throws, never logs keys. |
| `src/lib/logs/filters.ts` | Pure URL filter validation, IST date bounds, safe filter-preserving href builder. |
| `e2e/global-setup.ts` | Loads `.env.local` (when present, preserving shell env), validates Clerk/E2E env, runs `@clerk/testing` setup, signs the E2E user in once and writes `test-results/.auth/clerk-user.json`; seeds `test_s10_e2e_smoke` `request_logs` rows into the E2E user's org and returns teardown cleanup for them. |
| `e2e/auth-state.ts` | Shared path constant for the stored signed-in browser state. |
| `e2e/smoke.spec.ts` | Playwright smoke journeys (run signed in via stored state): home/navigation, `/logs` filter apply/clear, intentional 404, 8 column headers including Team, header-based Cost column format. |
| `e2e/auth.spec.ts` | Playwright auth journeys: signed-out `/logs` redirect, signed-out `/sign-in` render, signed-in header with `Request logs` + user menu; desktop and mobile. |
| `e2e/runtime-monitor.ts` | Shared Playwright monitor for console errors, page errors, failed requests and unexpected 4xx/5xx, plus `expectNoPageOverflow()`; imported by `auth.spec.ts`, `teams.spec.ts` and `keys.spec.ts`. |
| `e2e/teams.spec.ts` | Playwright `/teams` journeys (desktop and mobile): nav link opens `/teams`, create a team with an INR budget and see it listed; invalid input shows field-level errors. Created teams are cleaned up. |
| `e2e/keys.spec.ts` | Playwright `/keys` journeys (desktop and mobile): nav link opens `/keys`, create a team, create a key (shown once, clipboard copy, Done removes key from page), reload shows prefix/Active, two-step revoke, reload shows Revoked, no overflow. Created teams/keys are cleaned up; never prints full keys. |
| `tests/integration/test-providers.mjs` | GW-05 multi-provider routing with local Groq/Gemini/OpenAI stub servers: each configured provider reaches its own stub with bare `model_name` and response passthrough; unset-key providers return 400 `model_not_found` and are absent from valid ids; usage normalisation (Gemini hidden thinking tokens, Groq reasoning tokens), seeded/fixture costs and key ownership; creates/cleans one `test_gw05_openai_` fixture model and `gw-test-providers-` log rows. |
| `tests/integration/test-auth.mjs` | AU-01 route rules (pure) and signed-out `/logs`, public pages and public gateway POST against the real Next.js app + Clerk proxy; gateway POST sends the shared gateway test key. |
| `tests/integration/test-users.mjs` | AU-01 S6b: users catalog (columns, unique constraint, six audit FKs, migration rows), first-visit/repeat-visit user row, concurrent race, DB-function conflict path, lazy profile loader not called for existing rows, and provisioning failure state. |
| `tests/integration/test-orgs.mjs` | AU-01 S6c: orgs/memberships catalog (columns, seven orgs/memberships FKs including `memberships.team_id` → `teams.id`, unique `(org_id, user_id)`, partial unique owner index, migration rows), existing-user provisioning, five-way race with no orphan org, repeat visit, second user, duplicate owner-membership violation, and bad-DATABASE_URL failure. |
| `tests/integration/test-teams.mjs` | TM-01 S7: `teams` schema/catalog and migration verification, `listTeams` org scoping and ordering, `createTeam` fields/audit ids/exact budget/trimmed duplicate rejection, cross-org duplicate allowed, and validation/data-layer edge cases (creates and cleans up `test_s7_`/`E2E Team ` data in DEV). |
| `tests/unit/test-team-validation.mjs` | Pure unit tests for `parseCreateTeamInput()`: trimmed name bounds, INR budget bounds (`5000`, `5000.50`, 1, 1,00,00,000, 2 decimals), rejections (empty, zero, negative, non-numeric, >2 decimals, over max, over name length) and field-level messages. |
| `tests/unit/test-api-key-generate.mjs` | Pure unit tests for key generation/validation: `gw_live_` format, 43-char base64url body, sha256 hash, 12-char prefix, uniqueness, optional name/trim/max length and uuid `teamId`, and key-id validation. |
| `tests/integration/test-api-keys.mjs` | KY-01 S8: `api_keys` catalog/migration/hash verification, `createApiKey` stores only hash + prefix + `rpm_limit = 60` + audit ids and never the full key, team-in-other-org rejection, hash clash retry, `listApiKeys` org scoping/newest first/no `key_hash`, `revokeApiKey` sets `revoked_at`/repeat no-op/other org not found, signed-in `/keys` page + empty-teams state + no full key in HTML, signed-out redirect, action owner-only + session-org rules, and bad-DATABASE_URL safe error state; creates and cleans up only `test_s8_`/`E2E Key ` data in DEV. |
| `tests/helpers/gateway-test-key.mjs` | Shared gateway auth fixture: creates one `test_s9_` user/org/team/API key per test run via the data-layer functions, exports `authHeaders()` (key held only in memory), `getGatewayTestContext()` and `getGatewayTestOwnership()` (exact org/team/key ids), revokes and deletes rows in FK order on cleanup, fails clearly if the DB is unreachable and never skips. |
| `tests/helpers/request-log-fixtures.mjs` | Shared S10 `request_logs` fixture helper: seeds `test_s10_<runId>_<label>` metadata rows for a given org/team/key (varied models/statuses/dates/tags), inserts unowned (`org_id NULL`) legacy rows, finds the E2E owner's user/org membership, and deletes fixtures by `test_s10_` prefix in cleanup. |
| `tests/integration/test-log-ownership.mjs` | S10 GW-08/DB-02: valid-key success and 400s carry exact key ownership; revoked-key 401 carries ownership and matches unknown-key 401 body; unknown key logs empty ownership; bad-DATABASE_URL key lookup 503 writes no row; two test orgs prove `getRequestLogsPage`/`getRequestLogsFilterOptions` isolation; signed-in `/logs` shows own-org rows and Team names, hides another org's marker and unowned rows; creates/cleans only `test_s10_` fixtures and isolated test org/team/key/user data. |
| `tests/integration/test-key-auth.mjs` | GW-02: key auth against a stub provider and DEV database: missing/wrong scheme/malformed/unknown/revoked keys → exact 401 without provider calls (malformed keys proven not to query DB with a bad `DATABASE_URL`), lowercase `bearer` and valid key passthrough, key check before body/model errors, bad `DATABASE_URL` → 503 `key_lookup_unavailable` with safe log line, missing-key 401 log row with 0 tokens and explicit empty ownership, and captured logs/responses never contain key material. |
| `tests/unit/test-roles.mjs` | Pure membership role rules: `normalizeRole()` normalization and `requireValidRole()` accepting only `owner`/`team_lead`. |
| `tests/helpers/clerk-test-session.mjs` | One shared backend-API Clerk session per Node test run, cached Bearer token with expiry refresh, test user id/email lookup, revoke cleanup; fails clearly on missing env/unreachable Clerk. |
| `scripts/verify-db.mjs` | DEV connectivity check (`SELECT 1`), safe output. |
| `scripts/seed-models.mjs` | Repeatable find-or-insert/update seed for the approved model prices (9 rows: 3 Groq, 6 Gemini, 0 OpenAI; updates prices for existing `(provider, model_name)` rows). |
| `scripts/seed-demo.mjs` | SD-01 DEV demo seed CLI for four demo orgs (`Acme`, `Nimbus Health`, `Kirana Retail`, `Orbit Fintech`): validates `SEED_DEMO_EMAILS` (exactly four emails in org order; `SEED_DEMO_EMAIL` Acme fallback), resolves the four Clerk users (test override `--clerk-user-ids`), aborts on conflicting owned orgs; read-only dry run by default, `--yes-dev` writes, `--clean` removes all four demo orgs' seeded data in FK order; refuses production and missing/invalid `USD_TO_INR`; prints only DB host/database, per-org + grand summaries and sample rows (dry run); never prints full keys. |
| `scripts/lib/seed-demo-generator.mjs` | Pure deterministic multi-org SD-01 generator: `DEMO_ORGS` profiles, ~30 days of `request_logs` per org (volume/weekday-weekend/IST peaks/mild growth, token ranges, 2-3 `seed:<feature>` features/team, 8-15 domain user tags, Gemini thinking tokens included in completion, >=5 models and both providers per org, all 9 catalogue models overall, ~95% 200s + error mix, cost via `calculateCostInr`, per-team MTD budgets with ₹50/<₹5,000 and ₹500/≥₹5,000 rounding, per-org revoked-key 401 attribution dated after `revoked_at`; bare model name + separate provider); mock ids for dry run. |
| `tests/unit/test-seed-generator.mjs` | SD-01 pure multi-org generator tests (17): four org profiles/teams/features/user tags, per-org determinism, target volumes, >=5 models + both providers per org and all 9 models across orgs, realistic profile weighting (Acme mixed, Nimbus Gemini-heavy, Kirana cheapest, Orbit premium), provider/model separation and Gemini thinking tokens, ownership/tag ranges/zero-token non-200s, per-org revoked-key 401 attribution strictly after `revoked_at` (including `--days 2`), weekday/weekend + IST business hours, ~95% status mix, cost function reuse, per-org MTD budget calibration/rounding/ratio bands, and rejection of missing models/`USD_TO_INR`/team mappings/revoked key/zero days. |
| `tests/integration/test-seed-demo.mjs` | SD-01 four-org CLI integration tests against DEV (7): dry-run safety and per-org + grand summaries, `--clean`/production/`--yes-dev` guards and `SEED_DEMO_EMAILS` validation (plus `SEED_DEMO_EMAIL` Acme fallback), four orgs with 3-4 teams/budgets/active + revoked keys/~3 days of rows/ownership/provider-model separation/401-after-revocation/all 9 models union, no full key stored/printed, idempotent re-run, abort on any owner's non-demo conflict without touching it, exact `--clean` removing all four demo orgs' seeded data and leaving non-demo orgs untouched; uses `test_sd01_`-prefixed test users/orgs cleaned in FK order. |
| `tests/integration/test-production-pages.mjs` | Production `next build` + `next start` regression (2): healthy DB renders signed-in `/logs`, `/teams`, `/keys` with streamed dynamic content and no false `failed to load`/`failed to provision` log lines; bad `DATABASE_URL` shows the generic error states with `Try again`, logs safe provision reason categories only and leaks no credentials. |

Folder layout is `src/app` and `src/lib` (not `app/` and `lib/`), with the `@/*` path alias mapped to `./src/*`.

## Data model

Every customer-owned row carries `org_id`.

Implemented tables (see `src/lib/db/schema.ts`):

| Table | Columns |
| --- | --- |
| `users` | id (BIGINT identity PK, NOT NULL), clerk_user_id (unique exception), email, name, created_by, created_at, updated_by, updated_at. Audit FKs `created_by`/`updated_by` → `users.id` (self-reference). |
| `models` | id (BIGINT identity PK), provider, model_name, input_usd_per_m (`numeric(12,6)`), output_usd_per_m (`numeric(12,6)`), created_by, created_at, updated_by, updated_at. Unique `NULLS NOT DISTINCT` constraint on `(provider, model_name)` (approved exception). Audit FKs `created_by`/`updated_by` → `users.id`. |
| `request_logs` | id (BIGINT identity PK), org_id, team_id, key_id (UUID; set from the matched key for valid/revoked keys, NULL for unknown/malformed/missing keys, lookup failures and legacy Week 1 rows, which stay hidden from `/logs`), model, provider, prompt_tokens, completion_tokens, cost_inr (`numeric(12,6)`), latency_ms, status, user_tag, feature_tag, created_by, created_at, updated_by, updated_at. Indexes: `(org_id, created_at desc)` and `(org_id, team_id, created_at desc)`. Audit FKs `created_by`/`updated_by` → `users.id`. |
| `orgs` | id (UUID PK default `gen_random_uuid()`, NOT NULL), name, plan (app writes `free`), created_by, created_at, updated_by, updated_at. Audit FKs `created_by`/`updated_by` → `users.id` (`SET NULL`). |
| `memberships` | id (BIGINT identity PK, NOT NULL), org_id (FK → `orgs.id`, `NO ACTION`), user_id (FK → `users.id`, `NO ACTION`), role (`owner`/`team_lead`, normalized on write), team_id (FK → `teams.id`, `NO ACTION`; NULL until team memberships), created_by, created_at, updated_by, updated_at. Unique `(org_id, user_id)` and partial unique index `(user_id) WHERE role = 'owner'` (both approved exceptions). Audit FKs `created_by`/`updated_by` → `users.id` (`SET NULL`). |
| `teams` | id (UUID PK default `gen_random_uuid()`, NOT NULL), org_id (FK → `orgs.id`, `NO ACTION`), name, monthly_budget_inr (`numeric(12,2)`), created_by, created_at, updated_by, updated_at. Audit FKs `created_by`/`updated_by` → `users.id` (`SET NULL`). Only the primary-key index; duplicate names are rejected in app code, not by a DB constraint. |
| `api_keys` | id (UUID PK default `gen_random_uuid()`, NOT NULL), org_id (FK → `orgs.id`, `NO ACTION`), team_id (FK → `teams.id`, `NO ACTION`), name, key_hash (sha256 hex, unique `api_keys_key_hash_unique` approved exception), prefix (first 12 chars), rpm_limit (app writes `60`), revoked_at, created_by, created_at, updated_by, updated_at. Audit FKs `created_by`/`updated_by` → `users.id` (`SET NULL`). Only primary-key and unique-constraint indexes. |

Migrations `0003_users`, `0004_audit_user_fks` (S6b), `0005_orgs_memberships` (S6c), `0006_teams` (S7) and `0007_api_keys` (S8) are applied in DEV only. S9 gateway key auth adds no migration. Schema rules and migration workflow: `docs/database.md`.

## Auth (Clerk) — AU-01

- **Boundary:** Clerk protects dashboard pages only. `src/lib/auth/routes.ts` is the one list: protected `/logs`, `/teams`, `/keys` (future pages); public `/`, `/sign-in`, `/sign-up`, all `/api/v1/*`. `src/proxy.ts` runs `clerkMiddleware` and calls `auth.protect()` for protected paths unless they are public.
- **Signed-out flow:** a request to `/logs` or `/teams` is redirected by the proxy to `/sign-in?redirect_url=<app>/<path>`. `/logs` and `/teams` also call server `auth()` inside their Suspense-wrapped dynamic content (through `getCurrentMembership()`) and redirect to `/sign-in` if somehow reached signed out, so they never render data on proxy trust alone.
- **Sign-in / sign-up flow:** `/sign-in` and `/sign-up` render Clerk's components with `routing="path"`; successful auth redirects to `/logs`. Signing out returns to `/`. The header shows `Request logs` + the Clerk user menu when signed in, and a `Sign in` link when signed out.
- **Gateway:** `POST /api/v1/chat/completions` is public to Clerk and never imports or calls Clerk. Programs authenticate with `gw_live_...` gateway keys (GW-02, implemented in S9); the gateway does its own key check.
- **Scope of S6a/S6b/S6c/S7/S8/S9:** S6a added auth wiring, pages, header, route protection, `/logs` auth gate, tests and docs. S6b added the `users` table, audit FKs and first-visit user provisioning. S6c adds `orgs` + `memberships` (`0005_orgs_memberships`), role normalization (`src/lib/auth/roles.ts`), atomic org/owner provisioning and `getCurrentMembership()`; `/logs` provisions membership and shows the generic error state on failure. S7 adds `teams` + `memberships.team_id` (`0006_teams`), Zod team validation, the `/teams` create/list page and the `Teams` nav link; creation is owner-only and scoped to the session org. S8 adds `api_keys` (`0007_api_keys`), key generation/hash/validation libs, the `/keys` page with show-once create/copy + prefix listing + two-step revoke, and the `API keys` nav link; all key reads/writes are owner-only and scoped to the session org. S9 adds gateway key auth (GW-02): `Authorization: Bearer gw_live_...` format check, hash lookup, 401/503 handling and key-aware logging without schema changes. S10 adds log ownership (GW-08) and org-scopes `/logs` page, count and filter options to the session org (DB-02) with a Team column, still without schema changes; old unowned Week 1 rows are hidden, not backfilled.
- **Test authentication:** Node integration tests for `/logs` use one Clerk Backend API session per run and send short-lived session tokens as `Authorization: Bearer <token>` to the real proxy/server `auth()` (no browser, no bypass). Playwright signs in once in global setup through `@clerk/testing` and reuses the stored browser state; signed-out auth tests start with empty storage state. Missing env vars or unreachable Clerk fail the suites.

## Deployment

- **Live demo URL:** https://tollgate-chi-ecru.vercel.app (Vercel project `tollgate`).
- **Branch:** Vercel deploys ONLY the `dev` branch: Production Branch = `dev`; the Ignored Build Step skips every other branch. `main`/`qa`/`uat`/`prod` keep receiving code promotions (merge commits) but have no deployments.
- **Database:** uses the DEV Neon database, shared with local tests. Safe because data is org-scoped and test data cleans itself up. Never point tests at the demo account.
- **Region:** function region `sin1`, to match Neon `ap-southeast-1`.
- **Auth:** Clerk development instance on the `*.vercel.app` URL ("Development mode" badge expected). Clerk sign-ups are Restricted until the Week 3 rate limits (S13) and budget counter (S14) exist.
- **Required Vercel env vars (names only):** `DATABASE_URL`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `USD_TO_INR`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`. The `E2E_*`, `GATEWAY_API_KEY` and `SEED_DEMO_EMAIL` vars are local-only.

## Gateway contract

- Endpoint: `POST /api/v1/chat/completions`
  - Header: `Authorization: Bearer gw_live_...`
  - Optional headers: `x-gw-user`, `x-gw-feature` (stored as tags)
- Errors use OpenAI's shape: `{ "error": { "message", "type", "code" } }`

| Status | Code | When |
| --- | --- | --- |
| 400 | `invalid_request` | Bad request body |
| 400 | `model_not_found` | Model id malformed, not in the `models` table, or its provider is not configured (including an unset/blank provider API key) |
| 401 | `invalid_api_key` | Key missing, malformed, unknown, or revoked (same message for every case) |
| 402 | `budget_exceeded` | Team over its monthly budget |
| 429 | `rate_limited` | Key over its rate limit (include a `retry-after` header) |
| 502 | `provider_error` | Provider failed |
| 503 | `key_lookup_unavailable` | Database missing or key lookup query failed after retry |
| 503 | `model_lookup_unavailable` | Database missing or model lookup query failed |

- Key authentication (GW-02, S9; ownership S10): require `Authorization: Bearer gw_live_...`; the scheme is case-insensitive, exactly one space follows it, and the key must be `API_KEY_PREFIX` + 43 base64url characters (regex derived from `generate.ts` constants). Missing or malformed headers return 401 without querying the database. A well-formed key is sha256-hashed and matched by `findApiKeyByHash()` in `api_keys` via `withDbRetry`; `key_hash` is never selected or returned, and a revoked key is returned with `revoked: true` so it can be attributed in the log while still being rejected. Missing, malformed, unknown and revoked keys all return the same exact OpenAI shape: `{ "error": { "message": "Invalid API key provided.", "type": "invalid_request_error", "code": "invalid_api_key" } }`. Never echo or log the key or the Authorization header. The key check runs before the body is read, so invalid JSON or an unknown model without a valid key returns 401 without touching the body/model list. If the lookup fails after retry (including a missing `DATABASE_URL`), return 503 `key_lookup_unavailable` (`type: "server_error"`, generic message) and never call the provider.
- Model ids use the format `<provider>/<model_name>`, for example `groq/openai/gpt-oss-20b`. Split the requested string at the **first** `/` only, so provider = `groq` and model_name = `openai/gpt-oss-20b`. Match provider and model_name exactly against the `models` table: no lowercasing and no extra trimming beyond the existing body validation.
- Return 400 `model_not_found` (`type: "invalid_request_error"`) when there is no `/`, the provider or model_name part is empty (for example `/x` or `groq/`), no `(provider, model_name)` row exists in `models`, or the row's provider has no server-side configuration (provider map entry missing or its API key env var missing/blank). The message names the requested model and lists the valid ids as `<provider>/<model_name>`, sorted, read from `models` restricted to configured providers. The provider is never called.
- Model lookup is not best-effort: if the database is unavailable or the lookup query fails, return 503 `model_lookup_unavailable` (`type: "server_error"`) with a generic message (no connection details) and do not call the provider. Logging remains best-effort as usual.
- Transient database resilience: `src/lib/db/errors.ts` provides `withDbRetry()` (one retry after ~500 ms, only for `timeout`/`network` errors; never for `auth`, `query`/constraint errors) and `describeDbError()`. Use `withDbRetry` for GW-02 key lookup, GW-05 model lookup and valid-id listing, `/logs` queries, and the `request_logs` insert in `log.ts`. Do not add retries elsewhere without approval.
- Safe database error logging: when catching a database error, log the fixed message plus `describeDbError(error)` (for example `[gateway] key lookup failed (timeout)` or `[gateway] model lookup failed (timeout)`). Never log raw error messages, stacks, connection strings, hosts, users, passwords, SQL text or query parameters; `describeDbError` only emits a fixed category and safe code.
- Forward a found model with only the `model` field replaced by `model_name`; every other request field passes through untouched, and the upstream status, body and content-type stay passed through unchanged.
- Provider configuration lives in a plain map in `src/lib/gateway/providers.ts`: for `groq`, `gemini` and `openai`, the chat-completions URL (including test-only overrides `GROQ_CHAT_COMPLETIONS_URL`, `GEMINI_CHAT_COMPLETIONS_URL`, `OPENAI_CHAT_COMPLETIONS_URL`) and the key env var name (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`). A provider is configured only when its key env var is non-empty; read the key on the server only and never log or return it.
- Checks run in this order: key → rate limit → budget → model lookup → forward. With GW-02 and GW-05 implemented (rate limit and budget pending Week 3), the implemented order is: extract/validate API key → active key hash lookup → parse JSON → validate body → parse provider (must be configured with a non-empty key env) and look up model → forward.
- Logging rules (still via `after()`):
  - Every rejected request is logged with its status, 0 tokens, cost 0; key rejections have `model`/`provider` NULL (the body is not read). Never log the Authorization header or any key. Ownership rules:

    | Request key state | HTTP response | `request_logs` `org_id` / `team_id` / `key_id` |
    | --- | --- | --- |
    | Valid key (then success, 400 invalid body/`model_not_found`, 503 model lookup, 500 or provider error) | unchanged for the request | the key's exact `org_id` / `team_id` / `key_id` |
    | Revoked key | `401 invalid_api_key` with the same body/message as unknown | the revoked key's exact `org_id` / `team_id` / `key_id` |
    | Unknown, malformed or missing key | `401 invalid_api_key` | all NULL |
    | Key lookup failure (`DATABASE_URL` missing/bad) | `503 key_lookup_unavailable` | all NULL; when the database is unavailable no row can be written |

  - Found model: log `provider` and the resolved `model_name` (for example provider `groq`, model `openai/gpt-oss-20b`) so `/logs` filters and the GW-09 cost lookup keep working unchanged.
  - Rejected by `model_not_found`: status 400, 0 tokens, cost 0, the raw requested model string as `model`, and `provider = NULL`.
  - Lookup unavailable: log status 503 when possible (key lookup failure is logged with empty model/provider and empty ownership).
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

## Build order

- **Week 1 — the counter works**
  1. `create-next-app`, push, deploy to Vercel
  2. Gateway route forwards to Groq (no auth yet)
  3. Neon + `request_logs`, one row per request
  4. Drizzle schema + migration
  5. `/logs` page with a shadcn table
  6. `models` table + cost calculation
- **Week 2 — who is calling** (detailed plan: `docs/plans/week2.md`)
  1. Auth (S6a Clerk wiring, S6b users + audit FKs, S6c org/membership provisioning)
  2. Teams + budgets
  3. Key generation (hashed)
  4. Gateway key check (401)
  5. Logs carry org/team/key
  6. Seed script (SD-01 implemented in DEV: `scripts/seed-demo.mjs`, `npm run seed:demo` / `seed:demo:write` / `seed:demo:clean`)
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
