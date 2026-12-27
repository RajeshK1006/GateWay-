# Week 2 — Who is calling

> **Requirement IDs:** AU-01 (sign up / login, first login creates org) · TM-01 (teams + budgets) · KY-01 (keys: show once, list prefix only, revoke) · GW-02 (gateway key auth) · SD-01 (seed script)
> **Branch flow:** every slice = one `feature/<name>` branch from `dev` → one PR into `dev`. At the end of the week: promote `dev → main → qa → uat → prod`, then deploy.
> **Status:** S6a merged into `dev` via PR #12 (`d1cc17d`); S6b merged via PR #13 (`10f689b`); S6c/S7 merged via PR #14 (`2909eac`); S8 merged via PR #16 (`711b01c`); S9 merged via PR #17 (`b7f9290`); S10 merged via PR #18 (`f79c232`); LF line endings merged via PR #19 (`fcf778e`); SD-01 merged via PR #20 (`b92a4e9`); production prerender fix merged via PR #21 (`0c0aca9`); dev-only demo deployment done at https://tollgate-chi-ecru.vercel.app (2026-12-27). **Week 2 complete apart from the code promotions** `dev → main → qa → uat → prod`. Update this file's checklist as slices merge.

---

## 1. Goal

At the end of Week 1 the gateway works, but it has no idea **who** is calling: anyone who can reach it can use our Groq key, and `/logs` shows every row to everyone.

By the end of Week 2:

1. A person can **sign up**, and their first visit creates their own **org**, with them as **owner**.
2. The owner can create **teams** with a **monthly budget** in INR.
3. The owner can generate **API keys** for a team. A key is shown **once** and stored only as a hash.
4. The gateway **rejects** requests that don't carry a valid, unrevoked key (`401 invalid_api_key`), and never calls the provider for them.
5. Every log row carries **org, team and key**, and `/logs` shows **only the signed-in user's org**.
6. A **seed script** fills DEV with 30 days of realistic fake traffic for demos.
7. The app is **deployed** to Vercel with a separate PROD database. Deploying is safe only after points 1–5.

### Starting point (Week 1, done)

| Area | State |
|---|---|
| Gateway `POST /api/v1/chat/completions` | Forwards to Groq, OpenAI error shape, logs every request via `after()` |
| GW-05 model routing | `<provider>/<model_name>` looked up in `models`, `400 model_not_found` otherwise |
| GW-09 cost | `cost_inr` stored at 6 decimals, `/logs` shows 4 |
| Cold-start resilience | One retry on transient Neon errors, safe error reasons in logs |
| `/logs` | Paginated, filtered, **not authenticated, not org-scoped** |
| Deploy | Not done; intentionally after Week 2 |

---

## 2. Key decisions (confirmed 2026-12-22)

| Decision | Choice | Why |
|---|---|---|
| Auth provider | **Clerk development instance** (confirmed) | Allowed in `docs/architecture.md`; hosted sign-in UI; least auth code to get wrong. Auth.js is in security-patch-only maintenance and its v5 is still beta. |
| Where orgs/roles live | **Our own Neon tables** (`orgs`, `memberships`), not Clerk Organizations | One source of truth, no vendor lock-in for business data, and we build the authorization logic ourselves. |
| When our user/org rows are created | **On first visit** ("just-in-time"), not by Clerk webhook | Works on localhost without a public URL; fewer moving parts. A webhook can be added later. |
| Who uses Clerk | **Only people using the dashboard** | Programs calling the gateway use `gw_live_...` API keys. The gateway never calls Clerk. |
| ID types | `users.id` = **bigint identity**; `orgs.id`, `teams.id`, `api_keys.id` = **uuid** | Audit columns (`created_by`/`updated_by`) are bigint user IDs; `request_logs` already stores `org_id`, `team_id`, `key_id` as uuid. |
| Key format | `gw_live_` + random secret (32 random bytes, base64url) | Recognisable prefix; enough randomness that guessing is impossible. |
| Key storage | **sha256 hash** + short display **prefix** (e.g. `gw_live_ab12`) | A database leak doesn't leak usable keys. The full key exists only in the creation response. |
| Key lookup cache | **None this week**: database lookup with the existing retry helper | The Redis 60-second cache arrives in Week 3 with Upstash. |
| Roles this week | Everyone is **owner** of their own org | `team_lead` enforcement (RB-01) is Week 3, S15. The `role` column exists from S6c. |
| Audit-column FKs | Add `created_by`/`updated_by` → `users.id` on **all** tables, including existing `models` and `request_logs` (S6b, migration `0004_audit_user_fks`) | Confirmed 2026-12-22; keeps the permanent schema rule consistent across old and new tables via forward migrations. |
| Unique-constraint exceptions | `users.clerk_user_id`, `memberships(org_id, user_id)`, `api_keys.key_hash` (confirm `api_keys.key_hash` again in S8) | Confirmed 2026-12-22 as data-correctness exceptions; recorded in `docs/database.md`. |
| New dependencies | `@clerk/nextjs`, `@clerk/testing` (installed in S6a); `zod` approved for the slice that first uses it | Confirmed 2026-12-22; Zod is not installed in S6a. |
| S6 split | S6a Clerk wiring only; S6b `users` + audit FKs; S6c orgs + memberships + provisioning | Keeps each slice small, reviewable and independently verifiable. |

---

## 3. Architecture after Week 2

```mermaid
flowchart LR
    subgraph People["People (dashboard)"]
        B[Browser]
    end
    subgraph Programs["Programs (API)"]
        SDK[OpenAI SDK<br/>apiKey = gw_live_...]
    end

    B -->|sign up / sign in| CL[Clerk<br/>hosted auth]
    CL -->|session cookie| B

    subgraph App["Next.js app"]
        PX[proxy.ts<br/>protects dashboard pages]
        PG["/logs · /teams · /keys<br/>(server-side, org-scoped)"]
        GW["/api/v1/chat/completions<br/>(public route, key-checked)"]
    end

    B --> PX --> PG
    SDK --> GW

    PG -->|queries filtered by org_id| DB[(Neon Postgres)]
    GW -->|1. hash key → api_keys<br/>2. models lookup| DB
    GW -->|3. forward| GQ[Groq]
    GW -.->|after(): request_logs row<br/>with org/team/key| DB
```

**Important:** the gateway route **must stay outside Clerk's protection.** If Clerk's proxy guarded `/api/v1/*`, SDK calls would be redirected to a sign-in page. The gateway does its own key check instead.

---

## 4. Data model additions

All tables follow the permanent schema rules: primary key NOT NULL; every other column nullable; audit columns `created_by`, `created_at`, `updated_by`, `updated_at` (`created_by`/`updated_by` are bigint user IDs); foreign keys only to tables that already exist; no "just in case" indexes.

```mermaid
erDiagram
    users ||--o{ memberships : "has"
    orgs ||--o{ memberships : "has"
    orgs ||--o{ teams : "owns"
    teams ||--o{ memberships : "team_lead of (Week 3)"
    orgs ||--o{ api_keys : "owns"
    teams ||--o{ api_keys : "owns"
    api_keys ||--o{ request_logs : "used by"
    teams ||--o{ request_logs : "billed to"
    orgs ||--o{ request_logs : "belongs to"

    users {
        bigint id PK
        text clerk_user_id "unique"
        text email
        text name
    }
    orgs {
        uuid id PK
        text name
        text plan "free | pro"
    }
    memberships {
        bigint id PK
        uuid org_id FK
        bigint user_id FK
        text role "owner | team_lead"
        uuid team_id FK "added in S7"
    }
    teams {
        uuid id PK
        uuid org_id FK
        text name
        numeric monthly_budget_inr
    }
    api_keys {
        uuid id PK
        uuid org_id FK
        uuid team_id FK
        text key_hash "sha256, unique"
        text prefix
        int rpm_limit
        timestamptz revoked_at
    }
    request_logs {
        bigint id PK
        uuid org_id "already exists"
        uuid team_id "already exists"
        uuid key_id "already exists"
    }
```

Audit columns are left out of the diagram for readability; every table has them.

### Migrations (one per slice, DEV only, each needs approval before applying)

| Migration | Slice | Contents |
|---|---|---|
| `0003_users` | S6b | `users` table; **unique `clerk_user_id`** |
| `0004_audit_user_fks` | S6b | Adds `created_by`/`updated_by` → `users.id` FKs on **all** tables, including existing `models` and `request_logs` |
| `0005_orgs_memberships` | S6c | `orgs`, `memberships` (FK → `orgs`, `users`); **unique `(org_id, user_id)`** |
| `0006_teams` | S7 | `teams` (FK → `orgs`); adds the `memberships.team_id` FK now that `teams` exists |
| `0007_api_keys` | S8 | `api_keys` (FK → `orgs`, `teams`); **unique `key_hash`** |

S6a (Clerk wiring) adds **no** tables or migrations. `orgs.razorpay_subscription_id` is **not** added now; it arrives with payments in Week 4.

### Approved exceptions (recorded 2026-12-22 in `docs/database.md`)

Each unique constraint below is a **data-correctness** exception, like the existing `models(provider, model_name)` one, and is recorded in `docs/database.md`:

- `users.clerk_user_id`: stops two `users` rows (and two orgs) being created when two tabs load at once on first visit.
- `memberships(org_id, user_id)`: one membership per person per org.
- `api_keys.key_hash`: the gateway looks keys up by hash, so the result must be exactly one row. Confirmed again 2026-12-25 before generating the S8 migration.

### Audit-column FKs (decided 2026-12-22)

The audit-column rule says `created_by`/`updated_by` must reference `users.id` once `users` exists. Decision: add those foreign keys to **all** tables, including existing `models` and `request_logs`, in S6b via new forward migration `0004_audit_user_fks` (only new tables was rejected).

---

## 5. Flows

### 5.1 Sign-up and first visit (S6a + S6b + S6c)

```mermaid
sequenceDiagram
    actor U as User
    participant C as Clerk
    participant A as Next.js app (server)
    participant D as Neon

    U->>A: GET /sign-up
    A-->>U: Clerk sign-up form
    U->>C: email/password or Google
    C->>C: create user in Clerk's database
    C-->>U: session cookie + redirect to /logs
    U->>A: GET /logs (with cookie)
    A->>C: who is this? (server-side)
    C-->>A: clerk user id "user_2abc…"
    A->>D: users where clerk_user_id = "user_2abc…"
    D-->>A: none (first visit)
    A->>D: ONE transaction: insert users + orgs + memberships(role = owner)
    D-->>A: user 1, org "Rajesh's org", owner
    A->>D: request_logs where org_id = that org
    A-->>U: /logs page (empty for a new org)
```

**Every later visit:** cookie → `proxy.ts` (not signed in → `/sign-in`) → Clerk user id → our `users` row → membership → `org_id` → every query filtered by that `org_id` on the server.

**Two tabs at once on the first visit:** both try to create the user; the unique `clerk_user_id` makes the second insert fail; the code then reads the row the first one created. The result is one user and one org.

### 5.2 Create a team (S7)

```mermaid
flowchart LR
    F["/teams form<br/>name + monthly budget (INR)"] --> SA[Server action]
    SA --> V{Valid?<br/>name present,<br/>budget ≥ 0}
    V -- no --> E[Show field error]
    V -- yes --> O[org_id from SESSION<br/>never from the form]
    O --> I[(insert teams row)]
    I --> L[Team list refreshes]
```

### 5.3 Generate and revoke a key (S8)

```mermaid
sequenceDiagram
    actor U as Owner
    participant A as Next.js app (server)
    participant D as Neon

    U->>A: Generate key for team "Platform"
    A->>A: secret = gw_live_ + 32 random bytes (base64url)
    A->>A: hash = sha256(secret), prefix = first 12 chars
    A->>D: insert api_keys(org_id from session, team_id, key_hash, prefix)
    A-->>U: show full key ONCE + "copy it now, you won't see it again"
    Note over A,D: the full key is never stored or logged
    U->>A: later: /keys list
    A-->>U: prefix, team, created, revoked? (never the full key)
    U->>A: Revoke
    A->>D: set revoked_at = now() (org-scoped)
```

### 5.4 Gateway request with a key (S9 + S10)

```mermaid
sequenceDiagram
    participant S as OpenAI SDK
    participant G as Gateway route
    participant D as Neon
    participant P as Groq

    S->>G: POST /api/v1/chat/completions<br/>Authorization: Bearer gw_live_...
    G->>G: missing / not "Bearer gw_live_..."?
    alt missing or malformed
        G-->>S: 401 invalid_api_key
    else
        G->>D: api_keys where key_hash = sha256(key) (with retry)
        alt not found or revoked
            G-->>S: 401 invalid_api_key (provider never called)
        else DB unavailable after retry
            G-->>S: 503 key_lookup_unavailable (provider never called)
        else valid → org_id, team_id, key_id
            G->>G: parse + validate body
            G->>D: models lookup (GW-05)
            G->>P: forward with server-side Groq key
            P-->>G: response
            G-->>S: response unchanged
        end
    end
    G-)D: after(): request_logs row with org_id, team_id, key_id<br/>(rejected requests too: 0 tokens)
```

**Check order** (from the gateway contract): **key → rate limit (Week 3) → budget (Week 3) → model lookup → forward.** The key is checked **before** the body is read, so an unauthenticated caller learns nothing about the body rules or the model list.

**What gets logged for a 401:** every 401 records status 401, 0 tokens, cost 0 and `model`/`provider` NULL. With S10, a revoked key (which is known) is attributed to its org, team and key IDs while returning the same body/message as an unknown key; unknown/malformed/missing keys stay empty. The key itself is never logged.

### 5.5 Who sees what on `/logs` (S10)

```mermaid
flowchart TD
    R[Request to /logs] --> P{Signed in?}
    P -- no --> SI[Redirect to /sign-in]
    P -- yes --> M[Session → users → membership → org_id]
    M --> Q["request_logs WHERE org_id = :sessionOrg<br/>(+ the user's own filters)"]
    M --> FO["filter dropdown options<br/>ALSO WHERE org_id = :sessionOrg"]
    Q --> T[Table shows only this org's rows]
```

The `org_id` **always** comes from the session on the server, never from the URL or a form. Seed rows or other orgs' rows must never appear.

---

## 6. Slices

### S6a — Clerk auth wiring · `feature/au-01-clerk-auth`

- **Delivers:** Clerk installed and configured; `/sign-in` and `/sign-up` pages; `proxy.ts` protecting dashboard pages (`/logs` now; `/teams`, `/keys` later) while `/`, the auth pages and **`/api/v1/*` stay public**; server-side `auth()` check in `/logs`; sign-in/out states in the header; Node auth tests and Playwright Clerk sign-in/storage state; docs. **No database tables or migrations** in this slice.
- **Env (names only):** `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `E2E_CLERK_USER_USERNAME`, `E2E_CLERK_USER_PASSWORD`, added as empty placeholders to `.env.example`.
- **Checked:** installed Clerk + Next.js 16 docs for the current proxy setup (`middleware.ts` was renamed to `proxy.ts` in Next.js 16); `cacheComponents` stays on, so `auth()` is used only in dynamic/Suspense-wrapped server code.
- **Done when:** signed out → `/logs` redirects to `/sign-in`; sign up/sign in lands on `/logs`; sign-in page renders cleanly; the gateway still works with no cookie.

### S6b — `users` table + audit FKs · `feature/au-01-users`

- **Status:** done on `feature/au-01-users` (PR into `dev` pending review); `0003_users` and `0004_audit_user_fks` applied in DEV only.
- **Delivers:** `users` table (`0003_users`, **unique `clerk_user_id`**); `0004_audit_user_fks` adding `created_by`/`updated_by` → `users.id` FKs to **all** tables including `models` and `request_logs`; a server `getCurrentUser()` helper creating the `users` row on first visit (race-safe via the unique constraint). No orgs yet.
- **Done when:** a signed-in Clerk user gets exactly one `users` row; concurrent first visits still create one row; audit FKs exist on every table.

### S6c — First visit creates an org · `feature/au-01-org-provisioning`

- **Status:** done on `feature/au-01-org-provisioning` (PR into `dev` pending review); `0005_orgs_memberships` applied in DEV only.
- **Delivers:** `orgs` + `memberships` tables (`0005_orgs_memberships`, **unique `(org_id, user_id)`**, approved partial unique owner index); shared role normalization/validation (`src/lib/auth/roles.ts`); first-visit atomic org + owner membership provisioning (single SQL CTE; `plan = 'free'`, audit user ids); a `getCurrentMembership()` helper returning `{ userId, orgId, role }` for server code; lazy Clerk `currentUser()` loading only when the `users` row is missing.
- **Done when:** a fresh sign-up has one org where they are owner; two simultaneous first loads still create one org; a second person gets a different org.

### S7 — Teams page · `feature/tm-01-teams`

- **Status:** done on `feature/tm-01-teams` (PR into `dev` pending review); `0006_teams` applied in DEV only. `zod` installed in this slice.
- **Delivers:** `teams` table (`0006_teams`, plus the `memberships.team_id` FK); `/teams` page: list teams with budgets, create a team (name + monthly budget INR); nav link.
- **Rules:** create/list scoped to the session's `org_id`; server-side validation with Zod (approved 2026-12-22; install it in this slice); restrained UI per `AGENTS.md` section 9.
- **Implemented:** owners create teams with trimmed name 1–60 chars and INR budget ₹1–₹1,00,00,000 (max 2 decimals, canonical decimal string stored in `numeric(12,2)`); duplicate names rejected case-insensitively within the org in the data layer (no DB unique constraint); non-owners get a clear "not allowed" error; `org_id`/`user_id` only from `getCurrentMembership()`; `/teams` re-checks auth and lists only the session org's teams, newest first. No edit/delete, plan limits or spend/budget enforcement in this slice.
- **Done when:** you create "Platform" with ₹5,000 and see it listed; another user cannot see or modify it; invalid input shows a clear error. (Verified in DEV with the E2E Clerk user's org; manual sign-in with the maintainer's own account not performed because no non-test Clerk credentials are available locally.)

### S8 — API keys · `feature/ky-01-api-keys`

- **Status:** done on `feature/ky-01-api-keys` (PR into `dev` pending review); `0007_api_keys` applied in DEV only; `api_keys_key_hash_unique` confirmed again 2026-12-25.
- **Delivers:** `api_keys` table (`0007_api_keys`, **unique `key_hash`** — confirmed again before generating); `/keys` page: generate a key for a team (shown once), list by prefix, revoke.
- **Rules:** store only sha256 hash + prefix; the full key never logged, never stored, never sent again; revoke = set `revoked_at` (no delete); all actions org-scoped; `rpm_limit` stored now and enforced in Week 3.
- **Implemented:** key format `gw_live_` + `randomBytes(32).toString("base64url")` (only `node:crypto`), sha256 hex hash stored, 12-char prefix listed; `rpm_limit = 60` stored; app-level origin/role checks are owner-only using session `org_id`/`user_id` (form org ids ignored); team must belong to the session org; post-create panel shows the key once with the copy-now warning, Copy + Done clears it; two-step revoke sets `revoked_at`, repeat is a no-op; other-org keys are not found; no key edit/delete; `/keys` re-checks auth in server code and shows an empty-teams state linking to `/teams`.
- **Done when:** the key appears exactly once; the database contains only the hash; the list shows prefixes; revoke works; another org can't see or revoke it. (Verified in DEV with node tests, Playwright desktop/mobile and manual browser checks; manual sign-in with the maintainer's own account not performed because no non-test Clerk credentials are available locally.)

### S9 — Gateway key check (GW-02) · `feature/gw-02-key-auth`

- **Status:** done on `feature/gw-02-key-auth`, merged into `dev` via PR #17 (`b7f9290`); no migration/schema change.
- **Delivers:** `Authorization: Bearer gw_live_...` required; hash → `api_keys` lookup (with the retry helper) → `org_id`, `team_id`, `key_id`; `401 invalid_api_key` for missing, malformed, unknown or revoked keys; `503 key_lookup_unavailable` if the database is unreachable after the retry; provider never called on any rejection.
- **Also:** `scripts/try-gateway.mjs` reads the key from env (`GATEWAY_API_KEY`, clear exit message when missing, no fallback); every gateway test suite now sends a valid test key from the shared `tests/helpers/gateway-test-key.mjs` (`test_s9_` data cleaned up in FK order).
- **Implemented:** key check runs before reading the body or model lookup; `src/lib/keys/parse.ts` validates case-insensitive `Bearer` + exactly one space and the exact generated format built from `generate.ts` constants; malformed keys return 401 without a DB query; `findActiveApiKeyByHash()` selects only non-secret ownership ids/revoked state with `withDbRetry`; all 401s share the exact OpenAI `invalid_api_key` shape/message and never echo the key; lookup failure → 503 `key_lookup_unavailable` with safe `[gateway] key lookup failed (...)` log; every 401/503 is logged via `after()` with status, 0 tokens, cost 0, null model/provider and empty org/team/key until S10; valid keys use the unchanged routing/forwarding flow. No key material in logs or response bodies.
- **Done when:** a real key → 200; no key / wrong key / revoked key → 401 with the OpenAI error shape; all suites green. (Verified in DEV with node suites, lint/types/build, Playwright and manual `try-gateway`/curl checks; key values never printed.)

### S10 — Logs carry org/team/key · `feature/gw-08-log-ownership`

- **Status:** done on `feature/gw-08-log-ownership` (PR into `dev` pending review); no migration/schema change. Next: SD-01 seed script, then promote/deploy.
- **Delivers:** the gateway passes `org_id`, `team_id`, `key_id` into the `request_logs` insert; `/logs` page **and its filter options** filtered by the session's `org_id`; a Team column showing team name or `—`.
- **Note:** no migration needed; the columns already exist. Old Week 1 rows have empty org/team/key and no longer appear on `/logs` or in filter options (hidden, not backfilled or deleted). That's expected and documented in `docs/architecture.md`.
- **Implemented:** `findApiKeyByHash()` returns valid or revoked ownership; every log after a key match carries exact ids (valid success/400s/503/500/provider errors and revoked-key 401s); unknown/malformed/missing keys and lookup failures have empty ownership; revoked vs unknown 401 bodies stay identical. `/logs` takes `orgId` only from `getCurrentMembership()`, requires it on `getRequestLogsPage`/`getRequestLogsFilterOptions`, ANDs `org_id` into page/count/distinct queries, `LEFT JOIN teams` for Team names, and shows the new empty-state copy. Shared `test_s10_` fixture helper seeds/cleans per-org rows for Node and Playwright; `test:log-ownership` (9) proves gateway ownership and two-org isolation.
- **Done when:** two users each see only their own requests; rejected requests with a known key are attributed to its org. (Verified in DEV with isolated orgs A/B, signed-in `/logs`, manual real-key request; deploy prereqs S9+S10 are met and deploy follows SD-01.)

### Weekend — Seed script (SD-01) · `feature/sd-01-seed`

- **Status:** done on `feature/sd-01-seed` (PR into `dev` pending review); DEV write executed 2026-12-26 after dry-run review and explicit approval; no migration/schema change. Next: promote and deploy (`chore/deploy-vercel`).
- **Delivers:** `scripts/seed-demo.mjs` (CLI) + pure `scripts/lib/seed-demo-generator.mjs`; npm scripts `seed:demo` (read-only dry run), `seed:demo:write` (`--yes-dev`), `seed:demo:clean` (`--clean --yes-dev`), `test:seed-generator`, `test:seed-demo`. Creates/cleans the clearly marked `Acme Corp (demo)` org, 4 teams, keys and ~30 days of realistic `request_logs` with realistic token counts and costs from `models` prices.
- **Implemented:** resolves the existing Clerk user from `SEED_DEMO_EMAIL` (test override `--clerk-user-id`), aborts if the user owns a non-demo org, creates/reuses the demo org (`plan 'free'`, owner membership via `ROLES`); 4 teams (`Platform`, `Search`, `Support Bot`, `Data Science`) with budgets calibrated to month-to-date IST spend, rounded to the nearest ₹50 (minimum ₹100): Platform ₹750, Search ₹650, Support Bot ₹600, Data Science ₹800; 4 active keys (`seed: <team>`) via `createApiKey()`/`generateApiKey()` (hash + prefix only; full key discarded, never printed/stored/returned) plus one revoked `seed: Old CI key` on Platform (`revoked_at` ~10 days before run) receiving all 401 rows strictly after revocation; deterministic ~30 days of traffic (~10k–14k rows; 12,562 in the DEV write) with weekday > weekend, IST business-hour peaks, mild growth, 12 features/4 teams (`feature_tag` `seed:<feature>`), 15 `@acme.example` user tags, ~30% `openai/gpt-oss-120b`, model/provider stored separately, ~95% status 200 with 400/401/502/503 errors at 0 tokens/cost 0, `cost_inr` via `calculateCostInr`/`USD_TO_INR`, 500-row chunk inserts, idempotent re-run removing prior demo data; `--clean` deletes only demo org data in FK order and keeps the user row.
- **Tuning (clear for review):** first pass at the initial token ranges (prompt ranges 6k–14k, 3k–9k, 2k–6k, 800–2.5k; completion ranges 3× lower) produced only INR 616.35 month-to-date at ~12.5k rows — below the INR 1,500–2,500 target. Token ranges were scaled to **3×** (RAG/search 18k–42k/900–3,600; code review 9k–27k/1,200–4,500; summaries/analytics 6k–18k/600–2,400; chat/support 2.4k–7.5k/450–1,800) with **model prices unchanged**; the approved DEV write produced INR 2,034.44 month-to-date (Platform ₹750, Search ₹650, Support Bot ₹600, Data Science ₹800 budgets).
- **Verified:** `test:seed-generator` 15/15, `test:seed-demo` 7/7, full sequential Node suites + `test:errors` green, `test:e2e` 18/18 with clean Playwright console/page/network monitor, `lint`, `tsc --noEmit`, `build` passed; manual demo-account browser checks showed `/logs` (month of traffic, team names, filters work), `/teams` (4 teams with budgets) and `/keys` (4 Active + 1 Revoked `seed:` keys, prefixes only, no full key); DEV read-only verification matched dry-run counts and 401 attribution.
- **Done when:** signing in as the demo org's owner shows a month of believable traffic on `/logs`. (Verified 2026-12-26 in DEV with the demo Clerk account; dry run and write reported only safe host/database and aggregate counts.)

### End of week — Promote and deploy · `chore/deploy-vercel`

- **Status:** Dev-only demo deployment done (2026-12-27): https://tollgate-chi-ecru.vercel.app (Vercel project `tollgate`, Production Branch = `dev`, Ignored Build Step skips every other branch). It uses the DEV Neon database shared with local tests (safe: org-scoped data, self-cleaning test data; never point tests at the demo account), function region `sin1` to match Neon `ap-southeast-1`, and the Clerk development instance on the `*.vercel.app` URL ("Development mode" badge expected) with Clerk sign-ups **Restricted** until the Week 3 rate limits (S13) and budget counter (S14) exist. `main`/`qa`/`uat`/`prod` have no deployments. Required Vercel env vars (names only): `DATABASE_URL`, `GROQ_API_KEY`, `USD_TO_INR`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`; `E2E_*`, `GATEWAY_API_KEY` and `SEED_DEMO_EMAIL` stay local-only. Full details: `docs/architecture.md` "Deployment".
- **Smoke test:** live checks against the URL passed (home 200, signed-out `/logs` redirect to `/sign-in`, `/sign-in` 200, gateway 401 responses with exact `invalid_api_key` shape, real-key `try-gateway.mjs` 200 with a Groq answer, newest DEV `request_logs` row carrying the key's org/team/key ids, `groq`, status 200 and non-zero `cost_inr`).
- **Remaining:** promote `dev → main → qa → uat → prod` (merge commits, one PR per step; these branches receive code only, no deployments). This supersedes the original plan's `prod` deployment/separate PROD database/Clerk decision for now: a production environment would still need its own database, migrations and Clerk decision with separate approval.

---

## 7. Gateway error contract after Week 2

| Status | Code | When | Provider called? |
|---|---|---|---|
| 401 | `invalid_api_key` | Key missing, malformed, unknown or revoked | No |
| 503 | `key_lookup_unavailable` | Key lookup failed after one retry | No |
| 400 | `invalid_request` | Bad JSON / body (checked **after** the key) | No |
| 400 | `model_not_found` | Model not in `models` / provider not configured | No |
| 503 | `model_lookup_unavailable` | Model lookup failed after one retry | No |
| 502 | `provider_error` | Provider failed | Yes |
| 402 / 429 | `budget_exceeded` / `rate_limited` | **Week 3** | No |

All errors use OpenAI's shape: `{ "error": { "message", "type", "code" } }`.

---

## 8. Security checklist (applies to every slice)

- [ ] `org_id` always comes from the **session** on the server, never from URL params, forms or request bodies.
- [ ] Full API keys are never stored, logged, returned twice, or put in test output.
- [ ] Clerk secret key and Groq key exist only in `.env.local` / Vercel env, never committed.
- [ ] Dashboard pages protected by `proxy.ts` **and** re-checked in server code (don't trust the proxy alone).
- [ ] The gateway route is public to Clerk but protected by the key check.
- [ ] Every create/update/revoke action checks that the row belongs to the session's org.
- [ ] Rejected requests never reach the provider.

---

## 9. Testing plan

| Slice | Automated (`node:test`) | Playwright (desktop + mobile) |
|---|---|---|
| S6a | route rules (protected vs public paths); signed-out `/logs` redirect; public pages 200; gateway POST not redirected; existing `/logs` tests use one shared backend Clerk session/token | signed-out `/logs` redirect to `/sign-in`; sign-in page renders without console errors; signed-in header states |
| S6b | user helper creates one row; unique-constraint race; audit FKs present on all tables | — |
| S6c | first-visit transaction creates user + org + owner once; concurrent first visits → one org | — |
| S7 | create/list scoped by org; validation errors; cross-org access denied | create a team, see it listed |
| S8 | hash + prefix generation; full key never persisted; revoke; cross-org denied | generate (shown once), list by prefix, revoke |
| S9 | 401 for missing/malformed/unknown/revoked keys; 503 on lookup failure; stub provider **not called** on rejection; valid key forwards | — (no UI) |
| S10 | log row carries org/team/key; `/logs` and filter options org-scoped; old unowned rows hidden | two users see different logs |
| Seed | row counts, date spread, clean-up removes only seeded rows | demo org dashboard renders |

**Resolved for S6a (2026-12-22):** Clerk's testing setup is approved and installed: `@clerk/testing` is a devDependency, Playwright signs in once in global setup with the dedicated E2E Clerk user (`E2E_CLERK_USER_USERNAME`, `E2E_CLERK_USER_PASSWORD`) and stores browser state for existing journeys; Node `/logs` tests use one backend-API session/token per run (no browser). See `docs/testing.md`.

---

## 10. Out of scope for Week 2

- `team_lead` restrictions (RB-01): Week 3, S15
- Redis: rate limits (429), budget counter (402), key-lookup cache: Week 3
- Dashboard KPIs and charts (DB-01): Week 3
- Inviting people into an existing org; custom roles; per-action permissions: not in v1
- Clerk webhooks; Clerk Organizations: not used
- Razorpay / plans (PY-01): Week 4
- Gemini provider: separate optional task whenever the key is ready
- Streaming (GW-07): Week 3 weekend

---

## 11. Week 2 definition of done

- [ ] S6a: sign-up / sign-in work; `/logs` requires login; gateway still public
- [x] S6b: one `users` row per Clerk user; audit-column FKs on all tables
- [x] S6c: first visit creates user + org + owner membership, exactly once
- [x] S7: teams with budgets, org-scoped
- [x] S8: keys generated (shown once), hashed, listed by prefix, revocable
- [x] S9: gateway returns 401 for bad keys; provider never called for them
- [x] S10: log rows carry org/team/key; `/logs` shows only your org
- [x] Seed: 30 days of demo traffic in DEV, removable (2026-12-26; `seed:demo:clean` available)
- [ ] Promoted `dev → main → qa → uat → prod` (Week 2 complete apart from these code promotions)
- [x] Deployed dev-only demo at https://tollgate-chi-ecru.vercel.app (2026-12-27; Vercel `tollgate`, Production Branch = `dev`, DEV Neon database, region `sin1`, Clerk development instance with sign-ups Restricted until Week 3; smoke-tested)

## 12. Decisions (confirmed 2026-12-22)

1. **Auth provider:** Clerk development instance (not Better Auth).
2. **Audit-column FKs:** add `created_by`/`updated_by` → `users.id` on **all** tables, including `models` and `request_logs`, in S6b via `0004_audit_user_fks` (§4).
3. **Unique-constraint exceptions:** approved — `users.clerk_user_id`, `memberships(org_id, user_id)`, `api_keys.key_hash` (confirm again in S8); recorded in `docs/database.md`.
4. **New dependencies:** approved — `@clerk/nextjs` and `@clerk/testing` (installed in S6a); Zod approved for the slice that first uses it (installed 2026-12-23 in S7).
5. **Slice split:** S6a Clerk wiring only; S6b `users` + audit FKs; S6c orgs + memberships + first-visit org provisioning; migrations renumbered `0003`–`0007` (§4, §6).
