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
- Providers: Groq and Gemini (free tiers, both OpenAI-compatible endpoints)
- Auth: Auth.js or Clerk (undecided; ask me when we reach auth)
- Razorpay in test mode for Free / Pro plans
- Zod for request validation
- Automated tests use the Node.js built-in `node:test` runner (no Vitest/Jest); Playwright for end-to-end; GitHub Actions is planned for CI but not set up and needs explicit approval.

## Environment variables (names and purposes only)

| Variable | Purpose | Secret |
| --- | --- | --- |
| `GROQ_API_KEY` | Server-side Groq API key used to forward chat completions. | Yes |
| `DATABASE_URL` | PostgreSQL (Neon) connection string for runtime logging, `/logs`, the connectivity check and Drizzle Kit commands. | Yes |
| `USD_TO_INR` | Positive finite USD-to-INR rate used at log time to compute `cost_inr`; missing/invalid stores `0`. | No (value not committed) |
| `GROQ_CHAT_COMPLETIONS_URL` | Optional test-only override of the upstream chat-completions URL. | No |
| `GATEWAY_API_KEY` | Client-side key passed to the OpenAI SDK by `test.mjs`; not validated by the gateway yet. | No (local placeholder) |

## Key decisions

- **Gateway:** App Router Route Handler + native `fetch`; passthrough via `arrayBuffer()` + `new Response()` keeps status/content-type; local failures use OpenAI errors.
- **Logging:** `after()` runs post-response (users never wait); best-effort (lazy DB, skip without `DATABASE_URL`, never fails request); metadata only (no content/headers/keys/IPs), `org_id`/`team_id`/`key_id` NULL until auth.
- **Database:** Neon HTTP Drizzle driver; `openai` devDependency for `test.mjs` only; `.env.example` placeholders only.
- **Models:** BIGINT identity PK, `provider`/`model_name`, `numeric(12,6)` prices, `bigint` audit user IDs (FK to `users.id` deferred); unique `(provider, model_name)` `NULLS NOT DISTINCT` is approved data-correctness exception.
- **Cost:** exact BigInt math, half-up (6 stored, 4 displayed); `cost_inr` stored at log time, never recalculated; missing/invalid `USD_TO_INR` stores `0`.
- **GW-05 routing:** split at first `/` only; exact `models` match; configured providers only; fail closed with 400 `model_not_found` / 503 `model_lookup_unavailable`, provider never called.
- **DB resilience:** one retry after ~500 ms (timeout/network only) for model lookup/listing, `/logs` and log insert; `describeDbError` logs category/code only.
- **Tests:** `node:test` instead of Vitest/Jest; shared helpers in `test-logs-helpers.mjs`.
- **`/logs`:** server-rendered Suspense, 50-row offset pages (51-row probe), IST, shadcn table; pure URL filter module, distinct DB filter options, invalid filters ignored (reversed dates empty), filters kept when paging; 100-char escaped `ILIKE` search over `model`, `user_tag`, `feature_tag` only.
- **UI:** dark-only neutral theme; handcrafted brand mark/favicon/nav; Next 16 `retry`; self-contained `global-error.tsx`; digest-only errors.
- **Playwright:** two Chromium projects, own `next dev` on 3100 with guard; fixture fails on console/page errors, failed requests, unexpected 4xx/5xx.
- **Git:** `dev` is the integration branch; promotions use merge commits, never squash.

## File map (actual `src/` tree)

| File | Purpose |
| --- | --- |
| `src/app/api/v1/chat/completions/route.ts` | Gateway `POST` handler: JSON parse, body validation, `<provider>/<model_name>` routing via `models`, provider-key check, forward, upstream passthrough, one `after()` log per request. |
| `src/app/layout.tsx` | Root layout: metadata template, dark viewport/theme colour, Geist Sans/Mono fonts, skip link, `SiteHeader`. |
| `src/app/globals.css` | Tailwind 4 theme tokens: neutral dark palette, semantic status colours, centralized `type-*` typography utilities. |
| `src/app/page.tsx` | Minimal branded landing page. |
| `src/app/icon.svg` | Handcrafted SVG favicon (replaces `favicon.ico`). |
| `src/app/error.tsx` | Route-level client error boundary (`retry` prop, generic copy, digest only). |
| `src/app/global-error.tsx` | Root-level client error boundary: self-contained document, fonts, brand header, digest only. |
| `src/app/not-found.tsx` | Branded 404 page (`noindex`, home and `/logs` actions). |
| `src/app/logs/page.tsx` | `/logs` static shell, metadata and `<Suspense>` wrapper around `LogsContent`. |
| `src/app/logs/logs-content.tsx` | Awaits `searchParams`, validates filters, queries DB, renders filter bar, active-filter summary, table, empty/error/pagination states. |
| `src/app/logs/logs-filters.tsx` | Client filter bar: search, model/status selects, IST date inputs, Apply/Clear, pending state. |
| `src/app/logs/request-logs-table.tsx` | Presentational shadcn table: IST timestamps, status badges, aligned numeric/tabular cells, INR Cost column. |
| `src/components/brand-mark.tsx` | Handcrafted inline SVG brand mark. |
| `src/components/site-header.tsx` | Sticky header: brand link and primary navigation. |
| `src/components/nav-links.tsx` | Client navigation with `usePathname` + `aria-current`. |
| `src/components/ui/badge.tsx` | shadcn Badge primitive (`type-meta` base). |
| `src/components/ui/button.tsx` | shadcn Button primitive (`type-control` base). |
| `src/components/ui/input.tsx` | shadcn Input primitive (filter bar). |
| `src/components/ui/label.tsx` | shadcn Label primitive (filter bar). |
| `src/components/ui/select.tsx` | shadcn Select primitive (filter bar). |
| `src/components/ui/skeleton.tsx` | shadcn Skeleton primitive. |
| `src/components/ui/table.tsx` | shadcn Table primitive (`type-table` bases, container props). |
| `src/lib/utils.ts` | Re-exports the shadcn `cn` helper. |
| `src/lib/db/index.ts` | Lazy Drizzle + `@neondatabase/serverless` HTTP client from `DATABASE_URL`. |
| `src/lib/db/schema.ts` | Drizzle tables and indexes: `models`, `request_logs`. |
| `src/lib/db/errors.ts` | `describeDbError()` (fixed categories + safe code) and `withDbRetry()` (one retry on timeout/network only). |
| `src/lib/db/models.ts` | `findModel`, `listModelIds` (GW-05 routing) and `getModelPricing` (GW-09). |
| `src/lib/db/request-logs.ts` | Paginated filtered `/logs` read query, page validation, distinct filter options. |
| `src/lib/gateway/providers.ts` | Plain provider map: chat-completions URL (+ test override env var) and key env var name. |
| `src/lib/gateway/cost.ts` | Exact BigInt INR cost calculation (6-decimal storage), `parseUsdToInr`, display rounding to 4 decimals. |
| `src/lib/gateway/log.ts` | Metadata-only `request_logs` writer used inside `after()`; never throws. |
| `src/lib/logs/filters.ts` | Pure URL filter validation, IST date bounds, safe filter-preserving href builder. |
| `e2e/smoke.spec.ts` | Playwright smoke journeys: home/navigation, `/logs` filter apply/clear, intentional 404. |
| `scripts/verify-db.mjs` | DEV connectivity check (`SELECT 1`), safe output. |
| `scripts/seed-models.mjs` | Repeatable seed for the two approved Groq model prices. |

Folder layout is `src/app` and `src/lib` (not `app/` and `lib/`), with the `@/*` path alias mapped to `./src/*`.

## Data model

Every customer-owned row carries `org_id`.

Implemented tables (see `src/lib/db/schema.ts`):

| Table | Columns |
| --- | --- |
| `models` | id (BIGINT identity PK), provider, model_name, input_usd_per_m (`numeric(12,6)`), output_usd_per_m (`numeric(12,6)`), created_by, created_at, updated_by, updated_at. Unique `NULLS NOT DISTINCT` constraint on `(provider, model_name)` (approved exception). |
| `request_logs` | id (BIGINT identity PK), org_id, team_id, key_id (UUID, NULL until auth), model, provider, prompt_tokens, completion_tokens, cost_inr (`numeric(12,6)`), latency_ms, status, user_tag, feature_tag, created_by, created_at, updated_by, updated_at. Indexes: `(org_id, created_at desc)` and `(org_id, team_id, created_at desc)`. |

Planned tables (from the PRD; not created yet):

| Table | Columns |
| --- | --- |
| `orgs` | id, name, plan (`free`/`pro`), razorpay_subscription_id |
| `users` | id, email, name |
| `memberships` | org_id, user_id, role (`owner`/`team_lead`), team_id |
| `teams` | id, org_id, name, monthly_budget_inr |
| `api_keys` | id, org_id, team_id, key_hash (sha256, unique), prefix, rpm_limit, created_at, revoked_at |

Schema rules and migration workflow: `docs/database.md`.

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

## Build order

- **Week 1 — the counter works**
  1. `create-next-app`, push, deploy to Vercel
  2. Gateway route forwards to Groq (no auth yet)
  3. Neon + `request_logs`, one row per request
  4. Drizzle schema + migration
  5. `/logs` page with a shadcn table
  6. `models` table + cost calculation
- **Week 2 — who is calling** (detailed plan: `docs/plans/week2.md`)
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
