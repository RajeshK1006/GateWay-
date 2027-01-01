# Week 3 — The CTO view and the guard rails

> **Requirement IDs:** DB-01 (dashboard: KPIs, spend over time, spend by team, top users, cost by model) · GW-03 (per-key rate limit, 429) · GW-04 (team monthly budget, 402) · RB-01 (team_lead sees only their team) · GW-07 (streaming, weekend)
> **Branch flow:** every slice = one `feature/<name>` branch from `dev` → one PR into `dev` (squash). At the end of the week: promote `dev → main → qa → uat → prod` with merge commits. Only `dev` is deployed (https://tollgate-chi-ecru.vercel.app).
> **Status:** S11 merged into `dev` (PR #30); S12 merged into `dev` (PR #31, `07e426e`); S13 merged into `dev` (PR #32, `e8e4d23`); S14 implemented on `feature/gw-04-budget-guard` (PR pending into `dev`); S15 next. Update this file's checklist as slices merge.

---

## 1. Goal

At the end of Week 2 the gateway knows **who** is calling and every log row is attributed to an org, team and key. But a CTO still can't answer "where is the money going?" at a glance, and nothing stops a runaway script or an over-budget team.

By the end of Week 3:

1. A signed-in user opens **/dashboard** and immediately sees month-to-date spend, request volume, error rate and budget usage, plus a **spend-over-time** chart.
2. The dashboard breaks spend down **by team (against budget)**, **by user tag** and **by model**, for a chosen date range.
3. Each API key is **rate limited** to its `rpm_limit` (default 60/min). Excess requests get **429** and never reach the provider.
4. Each team has a **monthly budget guard**. Once the team's month-to-date spend reaches its budget, requests get **402** and never reach the provider.
5. A **team_lead** sees only their own team's dashboard, logs and keys. Owners still see everything.
6. Weekend: the gateway supports **streaming** responses (`stream: true`) with correct token and cost logging.

### Starting point (Week 2, done)

| Area | State |
|---|---|
| Auth | Clerk (dev instance), protected dashboard routes, users/orgs/owner memberships, one owned org per user |
| Teams / keys | Teams with `monthly_budget_inr numeric(12,2)`; hashed `gw_live_` keys with `rpm_limit` (default 60, **not enforced yet**) |
| Gateway | Key check (401) → body → model lookup (GW-05) → forward; ownership on every log row |
| /logs | Org-scoped, Team column, filters, pagination |
| Demo data | Four DEV demo orgs (2026-12-29 seed, verified 2026-12-30): Acme 12,174 rows / MTD ₹7,840.88 (Platform 111.27%, Search 87.03%, Support Bot 55.82%, Data Science 39.74%), Nimbus 6,131 / ₹8,338.84 (Clinical Notes 110.24%), Kirana 8,060 / ₹3,657.98 (Catalog 110.54%), Orbit 5,025 / ₹9,300.63 (Risk 109.62%) |
| Deploy | `dev` → Vercel (sin1) with the DEV Neon database; Clerk sign-ups **Restricted** |

---

## 2. Key decisions (proposed; confirm in §12)

| Decision | Proposal | Why |
|---|---|---|
| Dashboard location | New protected **`/dashboard`**; the nav's "Overview" becomes "Dashboard" for signed-in users; `/` stays the public landing page | Keeps the marketing page public and the CTO view behind sign-in |
| Charts | **Recharts** via the shadcn/ui **chart** component | Already in the planned stack; themed by the design system's CSS variables; no custom chart code |
| Aggregation | **Live SQL aggregates** on `request_logs` (org-scoped, IST day buckets), no rollup tables | 12.5k rows is tiny; the existing `(org_id, created_at)` index covers it. Rollups would be premature |
| Time zone | All buckets and "this month" use **IST (Asia/Kolkata)** calendar days/months | Matches `/logs`, the seed calibration and the INR budgets |
| Redis | **Upstash Redis** (serverless, REST) + **`@upstash/ratelimit`** | Works from Vercel functions without connection pools; the standard pairing for per-key limits |
| Rate limit algorithm | **Sliding window**, `rpm_limit` requests per 60 s, **per key** | Smooth limits without the burst problem of fixed windows |
| Budget counter | Redis counter per team per IST month, in **integer micro-INR** (`cost_inr × 1,000,000`), incremented **after** each response, with a **600 s (10 min) TTL** rebuilt from Postgres on miss | Exact integer math (no float drift); one cheap Redis read per request; the TTL rebuild self-corrects rebuild races/drift |
| Budget source of truth | **Postgres** (`SUM(cost_inr)`); Redis is a cache rebuilt from Postgres when the key is missing | Redis can be flushed or lose data; the logs are the real ledger |
| Budget semantics | **Soft limit**: the request that crosses the budget is allowed (its cost is only known after the response); every later request in that month gets 402 | Precise pre-charging is impossible without knowing the response size; documented as a known overshoot of at most one request per concurrent caller |
| Redis unavailable | **Fail open for rate limit only**; **budgets fall back to the Postgres SUM** (decision A) and log a safe reason once per breaker-open period; a Postgres failure returns 503 `budget_check_unavailable` | Rate limiting is a guard rail that must not take the gateway down; budgets are a billing control and stay enforced from the ledger even when Redis is down |
| Key lookup cache | Cache the key lookup result in Redis for **60 s**, and **delete the cache entry on revoke** | Removes one Postgres query per request; revoke takes effect immediately |
| team_lead model | `memberships.role = 'team_lead'` with `team_id` set; a user's **existing membership wins** over creating a personal org | A team_lead belongs to someone else's org and must not get a personal org on first visit |
| team_lead onboarding | **Seed only in v1** (a demo team_lead user for Acme); no invite UI | Invites are out of v1 scope; the seed gives a real account to demo RB-01 |
| Streaming usage | Request usage in the final stream chunk (provider's documented option); log after the stream ends | Tokens/cost are only known at the end of a stream |

---

## 3. Architecture after Week 3

```mermaid
flowchart LR
    subgraph People["People (dashboard)"]
        B[Browser]
    end
    subgraph Programs["Programs (API)"]
        SDK[OpenAI SDK<br/>apiKey = gw_live_...]
    end

    B -->|sign in| CL[Clerk]

    subgraph App["Next.js app on Vercel (sin1)"]
        PG["/dashboard · /logs · /teams · /keys<br/>org- and role-scoped"]
        GW["/api/v1/chat/completions"]
    end

    B --> PG
    SDK --> GW

    PG -->|aggregates, filtered by org (+ team for team_lead)| DB[(Neon Postgres)]
    GW -->|1. key lookup (cached 60s)| RD[(Upstash Redis)]
    GW -->|key cache miss| DB
    GW -->|2. rate limit · 3. budget check| RD
    GW -->|4. model lookup| DB
    GW -->|5. forward| GQ[Groq]
    GW -.->|after(): log row + budget counter += cost| DB
    GW -.-> RD
```

---

## 4. Data model

**No new tables are planned.** Everything Week 3 needs already exists:

| Need | Existing column |
|---|---|
| Rate limit per key | `api_keys.rpm_limit` (default 60) |
| Team budget | `teams.monthly_budget_inr` |
| Spend | `request_logs.cost_inr`, `team_id`, `org_id`, `created_at` |
| Roles | `memberships.role` (`owner` / `team_lead`), `memberships.team_id` |
| Charts by user / model | `request_logs.user_tag`, `model`, `provider` |

If a dashboard query proves slow on real data, the fix is an index **with approval**, never in advance. The existing `request_logs (org_id, created_at desc)` and `(team_id, created_at desc)` indexes should cover the planned queries.

### Redis keys (all prefixed, all with TTLs)

| Key | Holds | TTL |
|---|---|---|
| `gw:key:<sha256>` | `{ keyId, orgId, teamId, revoked, rpmLimit }` | 60 s (deleted on revoke) |
| `gw:rl:<keyId>` | sliding-window state (managed by `@upstash/ratelimit`) | managed by the library |
| `gw:team:<teamId>` | `{ budgetInr: string \| null }` | 60 s (a future budget editor must delete it) |
| `gw:budget:<teamId>:<YYYY-MM IST>` | month-to-date spend in micro-INR (integer) | 600 s (10 min; rebuilt from Postgres) |

Redis never stores a full API key, a prompt or a response.

---

## 5. Flows

### 5.1 Gateway check order after S13 + S14

```mermaid
sequenceDiagram
    participant S as OpenAI SDK
    participant G as Gateway route
    participant R as Upstash Redis
    participant D as Neon
    participant P as Groq

    S->>G: POST /api/v1/chat/completions (Bearer gw_live_...)
    G->>G: format check (no I/O)
    alt missing / malformed
        G-->>S: 401 invalid_api_key
    else well-formed
        G->>R: GET gw:key:<hash>
        alt cache miss
            G->>D: api_keys by hash (retry once)
            G->>R: SET gw:key:<hash> (60s)
        end
        alt unknown / revoked
            G-->>S: 401 invalid_api_key
        else valid key
            G->>R: rate limit (rpm_limit per 60s)
            alt over limit
                G-->>S: 429 rate_limit_exceeded (+ Retry-After)
            else within limit
                G->>R: GET gw:team:<team> (60s; miss -> Postgres)
                G->>R: GET gw:budget:<team>:<month>
                alt counter missing or Redis unavailable
                    G->>D: SUM(cost_inr) this IST month for org+team
                    G->>R: SET counter NX EX 600 (if Redis up)
                end
                alt spend ≥ budget
                    G-->>S: 402 budget_exceeded
                else under budget
                    G->>G: parse + validate body
                    G->>D: model lookup (GW-05)
                    G->>P: forward
                    P-->>G: response
                    G-->>S: response unchanged
                end
            end
        end
    end
    G-)D: after(): request_logs row (with ownership)
    G-)R: after(): Lua INCRBY budget counter by logged cost (micro-INR), only if counter exists
```

Every rejection (401, 429, 402, 503 `budget_check_unavailable`) **never calls the provider** and is **logged** with whatever ownership is known. Budgets use decision A: when Redis is down the spend SUM is read directly from Postgres; when Postgres also fails the request gets 503 `budget_check_unavailable`. The budget is a soft limit (the crossing request is allowed).

### 5.2 Budget counter lifecycle (S14)

```mermaid
flowchart TD
    A[Request with valid key] --> B{Counter key exists?<br/>gw:budget:team:month}
    B -- no --> C[SUM cost_inr from Postgres<br/>for org+team, IST month]
    C --> D[SET counter NX EX 600]
    B -- yes --> E[Read counter]
    D --> E
    E --> F{spend ≥ monthly_budget_inr?}
    F -- yes --> G[402 budget_exceeded<br/>provider not called]
    F -- no --> H[Forward request]
    H --> I[after: log row then Lua INCRBY counter by exact cost<br/>only if counter exists]
    J[Future budget editor changes budget<br/>and deletes gw:team cache] --> K[Next request compares against new budget<br/>counter unchanged]
    L[New IST month] --> M[New key name → starts from SUM = 0]
    N[Redis unavailable/breaker/timeout] --> O[Read spend from Postgres SUM<br/>log once per open period; 402 still enforced]
```

### 5.3 Who sees what (S15)

```mermaid
flowchart TD
    R[Signed-in request to /dashboard, /logs or /keys] --> M[getCurrentMembership]
    M --> Q{role}
    Q -- owner --> O[Filter: org_id = session org<br/>all teams]
    Q -- team_lead --> T[Filter: org_id = session org<br/>AND team_id = membership.team_id]
    O --> V[Render]
    T --> V
    T --> X[/teams: read-only, own team only<br/>no create, no budget edits]
```

Both filters are applied **on the server, in the query**. Hiding a button is never the protection.

### 5.4 Membership resolution change (S15)

```mermaid
flowchart LR
    U[getCurrentUser] --> E{Has any membership?}
    E -- yes --> USE[Use it<br/>v1: one membership per user]
    E -- no --> OWN[Create personal org + owner membership<br/>(existing S6c behaviour)]
```

---

## 6. Slices

### S11 — Dashboard: KPI cards + spend over time · `feature/db-01-dashboard-kpis` — implemented 2026-12-29

- **Delivers:** protected `/dashboard` (proxy + server auth check, `connection()` + Suspense like the other pages); nav "Dashboard"; a date-range control (7 / 30 / 90 days, default 30, URL param).
- **KPI cards** (for the selected range unless noted): **spend (INR)**, **requests**, **avg cost per request**, **error rate** (non-2xx share), **month-to-date budget used** (org total vs sum of team budgets, IST month).
- **Spend-over-time chart:** daily INR spend (IST days), area or bar chart; days with no traffic show 0, not gaps.
- **Rules:** org-scoped aggregates in a new `src/lib/db/dashboard.ts`; exact money math (numeric/strings, never JS floats for totals); `en-IN` INR formatting; empty state for orgs with no traffic; design-system colours via chart CSS variables.
- **Needs approval:** installing **Recharts** (+ the shadcn `chart` component).
- **Done when:** the demo account sees ~₹2,034 month-to-date and a 30-day chart with weekday peaks; a new org sees the empty state; totals match a direct SQL check.

### S12 — Dashboard: spend by team, top users, cost by model · `feature/db-01-dashboard-breakdowns` — implemented 2026-12-30

- **Delivers:** on `/dashboard`:
  - **Spend by team vs budget:** horizontal CSS bars with the budget marked; % used; over-budget teams highlighted with a Badge and overflow text (measured demo: Acme Platform 111.27%, Nimbus Clinical Notes 110.24%, Kirana Catalog 110.54%, Orbit Risk 109.62%; each org has one over-budget team in the current seed).
  - **Top users:** table of the top 10 `user_tag`s by spend (requests, spend, share %).
  - **Cost by model:** spend and requests per `provider/model` (NULL-model rows excluded).
- **Rules:** same date range and org scoping as S11 for top users and cost by model; budget bars always use the **IST calendar month** (budgets are monthly), labelled clearly. `"No team"` appears only for untagged-team spend; NULL/blank user tags merge into `(untagged)`; empty sections have short empty states.
- **Done when:** demo numbers match SQL checks; teams sorted by spend; over-budget team visually distinct; works on mobile (stacked layout). Verified 2026-12-30: 4 demo owners desktop + Pixel 5 matched SQL, 0 overflow, over-budget badges on all four orgs; `test:dashboard` 13/13, `test:dashboard-range` 8/8, E2E 24/24.

### S13 — Rate limiting (GW-03) + key cache · `feature/gw-03-rate-limit` — implemented 2026-12-31

- **Delivers:** Upstash Redis client (`src/lib/redis.ts`) with lazy config (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`; unset → features off), `gw:` prefix (`GATEWAY_REDIS_PREFIX` test-only override), 500 ms timeout, 30 s circuit breaker and fixed safe failure categories; per-key 60 s sliding-window limit using `api_keys.rpm_limit` (default 60); **429** in OpenAI's error shape with `type: "requests"`, `code: "rate_limit_exceeded"`, `Retry-After` (whole seconds ≥1), `x-ratelimit-limit-requests` and `x-ratelimit-remaining-requests`; key lookup cache `gw:key:<sha256>` (60 s, value only `{ keyId, orgId, teamId, rpmLimit, revoked }`) with best-effort deletion on revoke.
- **Rules:** check order key auth → rate limit → (budget, S14) → body → model → forward; 429s logged via `after()` with ownership, cost 0 and null model/provider; provider never called on 429; Redis failures/timeouts fail open with a safe `[gateway] rate limit unavailable (…)` log once per open period and no per-request timeout while the breaker is open; revoke updates Postgres first then deletes the cache entry (one retry; revoke still succeeds; a failed delete leaves at most the remaining 60 s TTL, and while Redis is down the gateway reads Postgres); tests use a dedicated key prefix per run and clean up.
- **Needs approval:** `@upstash/redis` + `@upstash/ratelimit`; an Upstash database (free tier); env vars `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (local + Vercel; set in Vercel before demoing live rate limits).
- **Done when:** a key with `rpm_limit = 3` gets its 4th request in a minute rejected with 429 and the provider stub isn't called; revoking a key takes effect on the very next request despite the cache; with Redis unreachable, requests still work and a safe log line appears. **Verified 2026-12-31:** `test:rate-limit` 13/13, `test:rate-limit-integration` 6/6 (real DEV Upstash + stub provider, 429 headers/log, independent limits, 60 s cache/no secrets, unknown not cached, revoke 401 + new key works, fail-open/breaker/single safe log, env-unset), manual rpm_limit 3 key gave 200/200/200/429 with Retry-After 24 then 401 after revoke. No schema change.

### S14 — Budget guard (GW-04) · `feature/gw-04-budget-guard` — implemented 2027-01-01

- **Delivers:** budget check after the rate limit and before the body: compare the team's IST month-to-date spend (Redis micro-INR counter, rebuilt from Postgres on miss) with `teams.monthly_budget_inr`; **402** `{ error: { message: "Monthly budget exceeded for this team.", type: "insufficient_quota", code: "budget_exceeded" } }` when spend ≥ budget; **503** `budget_check_unavailable` when Postgres fails; `after()` increments the counter by the exact logged cost in micro-INR. Budget reads use a 60 s `gw:team:<teamId>` cache (`{ budgetInr }`); the spend counter `gw:budget:<teamId>:<YYYY-MM IST>` has a 600 s TTL and is written with `SET NX EX 600` on rebuild; the increment is an atomic Lua `EXISTS` + `INCRBY` only when the counter exists.
- **Rules:** IST month boundaries; exact integer arithmetic (`toMicroInr` BigInt); teams with no budget (NULL) and teamless keys are not blocked; soft-limit overshoot documented; 402/503 logged via `after()` with ownership, cost 0 and null model/provider; Redis unavailable/breaker/timeout falls back to the direct Postgres SUM (decision A: budgets stay enforced) with one safe `[gateway] budget counter unavailable (<category>)` log per breaker-open period; increment failures swallowed with the same safe log; Postgres failure logs only a safe `describeDbError` category. No schema change, no new indexes/dependencies.
- **Done when:** a test team with a ₹1 budget is blocked once its spend reaches ₹1; raising the budget unblocks the next request; a new key created for the demo's Platform team (already over budget) gets 402 on the live URL (the seed's own keys can't be used because their full values were discarded); counters match Postgres sums. **Verified 2027-01-01:** `test:budget` 6/6, `test:budget-integration` 10/10 (real DEV Upstash + DEV database + stub provider: ₹0.01 soft limit 200 then 402 exact body/no provider/owned cost-0 log, cache shape/TTLs, budget raise + cache delete, NULL budget/teamless, exact SUM×1e6 counter, IST month boundary, missing-counter rebuild 402, cross-org/team isolation, hanging Redis fallback 402 + one safe log, bad-DB 503 paths); all 28 Node suites 292 pass / 0 fail / 0 skipped, lint/`tsc --noEmit`/build passed, Playwright 24/24 clean. Manual local 2027-01-01: temporary Acme Corp (demo) Platform key via app key creation + `scripts/try-gateway.mjs` returned 200 (no error type/code) and logged cost ₹0.003139 because January IST MTD is ₹0.00 (the 2026-12-29 seed rows are December, no longer the current month); key revoked and temp rows/Redis keys cleaned, no key printed. No schema change.

### S15 — team_lead visibility (RB-01) · `feature/rb-01-team-lead`

- **Delivers:** membership resolution change (§5.4); role-aware scoping in `/dashboard`, `/logs` (and its filter options), `/keys` (team_lead: list/create/revoke only for their team) and `/teams` (team_lead: read-only, own team); seed extension: a demo team_lead user (e.g. `lead+clerk_test@example.com`, created by you in Clerk) as `team_lead` of Acme's **Search** team.
- **Rules:** scoping in queries, server-side; owners unchanged; a team_lead can never see another team's rows, keys or spend (including via URL params or filter options); `normalizeRole()` everywhere.
- **Done when:** signing in as the demo team_lead shows only Search's data across all pages; the owner still sees all four teams; isolation tests pass.

### Weekend — Streaming (GW-07) · `feature/gw-07-streaming`

- **Delivers:** `stream: true` passes the provider's SSE stream through unchanged; usage (tokens) captured from the final chunk; log row + budget counter updated after the stream ends; rate limit and budget checked before streaming starts.
- **Rules:** never buffer the whole stream; client disconnect mid-stream still logs what's known; non-stream behaviour unchanged.
- **Done when:** the OpenAI SDK with `stream: true` prints tokens progressively through the gateway; the log row has correct tokens and cost.

### End of week — Open sign-ups? + promote

- **Promote** `dev → main → qa → uat → prod` (merge commits; code only, no deployments).
- **Clerk sign-ups:** rate limits and budgets protect **per key and per team**, but a stranger can still create their own org, a team with a large budget and many keys. Keep sign-ups **Restricted** until Week 4 plan limits (PY-01: Free plan = 1 team), **or** add an org-level daily cap first. Decide in §12.

---

## 7. Gateway error contract after Week 3

| Status | Code | When | Provider called? |
|---|---|---|---|
| 401 | `invalid_api_key` | Key missing, malformed, unknown or revoked | No |
| 503 | `key_lookup_unavailable` | Key lookup failed (Postgres) after one retry | No |
| 429 | `rate_limit_exceeded` | Key over its `rpm_limit` in the last 60 s (`Retry-After` header) | No |
| 402 | `budget_exceeded` | Team's IST month-to-date spend ≥ its monthly budget (soft limit; type `insufficient_quota`) | No |
| 400 | `invalid_request` | Bad JSON / body | No |
| 400 | `model_not_found` | Unknown model / provider not configured | No |
| 503 | `budget_check_unavailable` | Postgres failed while reading the team budget or month-to-date spend (type `server_error`) | No |
| 503 | `model_lookup_unavailable` | Model lookup failed after one retry | No |
| 502 / upstream | `provider_error` / passthrough | Provider failed or returned an error | Yes |

All errors use OpenAI's shape `{ "error": { "message", "type", "code" } }`. Rate-limit Redis outages fail open (no error); budget Redis outages fall back to Postgres and still enforce 402, while a Postgres failure returns 503 `budget_check_unavailable`.

---

## 8. Security and correctness checklist

- [ ] Every dashboard query filters by `org_id` from the session; team_lead queries also filter by `team_id` from the membership — never from URL params.
- [ ] Filter options and chart series never reveal another team's or org's models, users or spend.
- [ ] Money totals use exact numeric math (SQL `numeric` or integer micro-INR), never JS float sums.
- [ ] Redis stores no full keys, prompts or responses; all Redis keys have TTLs.
- [ ] Revoking a key deletes its cache entry; revoked keys are rejected on the next request.
- [ ] 429 and 402 never call the provider and are logged with ownership.
- [ ] Redis failures fail open for rate limits and fall back to Postgres for budgets, with a safe log line (no connection strings or tokens); Postgres budget failures return 503 safely.
- [ ] Upstash credentials exist only in `.env.local` and Vercel env vars.

---

## 9. Testing plan

| Slice | Automated (`node:test`) | Playwright (desktop + mobile) |
|---|---|---|
| S11 | aggregate functions vs direct SQL on fixture rows (spend, requests, avg, error rate, daily series with zero days, IST boundaries); org isolation | /dashboard renders KPIs + chart for a seeded org; empty state; range switch |
| S12 | team-vs-budget %, top users, cost by model vs SQL; IST month for budgets; isolation | breakdowns render; over-budget team highlighted; mobile layout |
| S13 | 429 after `rpm_limit` (low limit test key), `Retry-After` present, stub not called; revoke invalidates cache; Redis down → fail open + safe log; 429 logged with ownership | — |
| S14 | 402 at/over budget, stub not called; NULL budget never blocks; counter rebuilt from Postgres on miss; INCRBY after response; budget raise unblocks; IST month rollover; Redis down → Postgres fallback still 402, Postgres down → 503 `budget_check_unavailable` | — (S14 has no UI change; `/teams` % consistency is covered by S12 dashboard tests) |
| S15 | membership resolution (existing membership wins); team_lead scoping on every query and filter option; owner unchanged | team_lead sees only their team on /dashboard, /logs, /keys; /teams read-only |
| GW-07 | SSE passthrough via stub; usage captured; log + counter after stream; disconnect mid-stream logs safely | — |

All existing suites stay green; counts reported against baselines every slice.

---

## 10. Out of scope for Week 3

- Razorpay plans and plan limits (PY-01): Week 4
- Invite flow, org switcher, multi-org membership UI: not in v1
- Alerts / emails when a team nears its budget: later
- Rollup tables or materialized views for dashboard queries: only if measured slowness
- Per-org rate limits: only if chosen in §12 instead of keeping sign-ups restricted
- Gemini provider: separate optional task (adds a second model family to "cost by model")

---

## 11. Week 3 definition of done

- [x] S11: `/dashboard` with KPI cards and a 30-day spend chart, org-scoped
- [x] S12: spend by team vs budget, top users, cost by model
- [x] S13: per-key rate limit → 429; key cache with instant revoke; fail open on Redis outage
- [x] S14: team monthly budget → 402; Redis counter rebuilt from Postgres; Redis outage falls back to Postgres (decision A), Postgres failure → 503
- [ ] S15: team_lead sees only their team everywhere; owner unchanged; demo team_lead account
- [ ] Weekend: streaming responses with correct usage logging
- [ ] Live demo updated on `dev` (Upstash env vars in Vercel); promoted `dev → main → qa → uat → prod`

## 12. Decisions to confirm before starting

1. **Charts:** Recharts via the shadcn `chart` component (new dependency).
2. **Redis:** Upstash Redis + `@upstash/ratelimit` (new dependencies, new free-tier account, two env vars locally and on Vercel).
3. **Redis outage behaviour:** confirmed 2026-12-31 — rate limit fails open; budget falls back to Postgres and stays enforced (decision A), with 503 if Postgres also fails.
4. **Budget semantics:** confirmed — soft limit: the request that crosses the budget is allowed; counter TTL 600 s rebuilt from Postgres (replacing the ~40-day proposal).
5. **Dashboard location:** `/dashboard`, with "Overview" renamed to "Dashboard" for signed-in users.
6. **team_lead onboarding:** seed-only demo team_lead in v1 (you create `lead+clerk_test@example.com` in Clerk).
7. **Clerk sign-ups after Week 3:** stay Restricted until Week 4 plan limits (proposed), or add an org-level daily cap.

---

## 13. Week 4 backlog

- Admin dashboard banner when Redis/rate limiting is degraded (breaker open or Redis env unset), so operators can see when rate limits are failing open.
