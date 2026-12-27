# LLM Gateway v1 — Product Requirements Document (PRD)

**Source document:** LLM Gateway v1 — BRD & PRD  
**Source date:** Oct 27, 2026 · DD  
**Source pages represented:** 5–20 of the 20-page PDF  
**Related document:** `brd.md`

---

## 1. Product context and scope

v1 is an OpenAI-compatible LLM gateway that tells a CTO which team and which person spends what on AI, and stops a team before it blows its budget.

The product is a "counter" between a company's apps and AI providers. Developers change two lines (`baseURL` and `apiKey`). The gateway checks the key and the team's budget, forwards the request using the company's provider key, and logs tokens, cost and latency. A dashboard turns those logs into spend by team, user and model.

The v1 scope is one OpenAI-format endpoint, free providers, one org per signup, and a read-only dashboard.

### In scope

- `POST /api/v1/chat/completions`, non-streaming and streaming
- Groq and Gemini free tiers (both OpenAI-compatible)
- Sign up / log in, one organisation per account, teams, roles (`owner`, `team_lead`)
- Per-team gateway API keys: create, list, revoke; full key shown once and stored hashed
- Monthly budget per team in ₹, enforced before provider call
- Per-key rate limit (requests per minute)
- Request logging: tokens, cost, latency, status, user and feature tags
- Dashboard: KPIs, spend over time, spend by team, top users, cost by model, request log table
- Razorpay test mode: Free and Pro plans
- Demo seed script simulating a month of traffic
- Playwright end-to-end tests in GitHub Actions

### Out of scope

- Anthropic-format `/v1/messages` endpoint for Claude Code
- Bring-your-own provider key
- Response caching, retries and fallback models
- Email or Slack budget alerts
- Multiple orgs per user, SSO, audit export

### Assumptions

- Cost is calculated from our own price table, not provider invoices; it is an estimate.
- Free provider tiers have rate limits; the demo works within them.
- Currency is ₹ (INR) throughout; prices per million tokens are stored in USD and converted at a fixed rate set in config.

## 2. Functional requirements

Each requirement has an ID so commits, tests and PRs can reference it (example: `test: GW-04 budget block`).

| ID | Requirement | Acceptance criteria |
|---|---|---|
| GW-01 | Accept OpenAI-format chat requests | OpenAI SDK with `baseURL` set to the gateway returns a normal completion |
| GW-02 | Authenticate gateway key | Missing or unknown key → 401; revoked key → 401; valid key resolves org, team, key |
| GW-03 | Rate limit per key | More than the key's RPM in 60 s → 429 with `retry-after` header |
| GW-04 | Enforce team monthly budget | Team at or over budget → 402; provider is not called |
| GW-05 | Route by model | `model` looked up in `models` table; unknown model → 400 listing valid models |
| GW-06 | Forward with provider key | Provider key read from env; never returned or logged |
| GW-07 | Support streaming | `stream: true` returns SSE chunks as they arrive; usage captured from the final chunk |
| GW-08 | Log every request | One `request_logs` row per request, including failures, written after the response is sent |
| GW-09 | Calculate cost | Cost = input tokens × input price + output tokens × output price, stored in ₹ |
| GW-10 | Tag requests | Optional headers `x-gw-user` and `x-gw-feature` stored on the log row |
| AU-01 | Sign up and log in | Email or Google login; first login creates an org with the user as `owner` |
| TM-01 | Manage teams | Owner creates, renames, deletes teams and sets each team's monthly budget |
| KY-01 | Manage API keys | Create shows the full key once; list shows prefix only; revoke takes effect within 60 s |
| RB-01 | Role access | `team_lead` sees only their team's data and keys; `owner` sees everything |
| DB-01 | Dashboard | KPIs, spend over time, by team, top users, by model, filterable by date range and team |
| DB-02 | Request log | Paginated, newest first, filter by team, model, status |
| PY-01 | Plans and payment | Free: 1 team, 10,000 requests/month. Pro: unlimited teams. Upgrade via Razorpay test mode; webhook activates Pro |
| SD-01 | Demo data | `npm run seed` creates a demo org, 5 teams, 20 users and 30 days of requests |

## 3. Technical architecture

One Next.js app on Vercel does everything: the gateway is an API route, the dashboard is pages plus server actions, and payments arrive through a webhook route.

### Architecture diagram (source page 7)

The source diagram is titled **"One Next.js app holds the gateway, the dashboard and the webhook"**.

- **Inputs on the left:** a Developer app (OpenAI SDK with a new `baseURL`) connects to the Gateway route; a Browser (CTO and team leads log in here) connects to the Dashboard.
- **Inside the Next.js app on Vercel:**
  - Gateway route — `/api/v1/chat/completions`; check, forward, log.
  - Dashboard — shadcn + Tailwind pages; server actions for CRUD.
  - Payment webhook — `/api/razorpay/webhook`; verifies, then sets plan.
- **External services on the right:**
  - Groq / Gemini — free LLM providers.
  - Upstash Redis — rate limits and budgets.
  - Neon Postgres — orgs, keys and logs.
  - Razorpay — test-mode payments; webhook calls the app.
- The gateway is the only part that talks to the LLM providers and Redis. The dashboard only reads Postgres. Razorpay calls the app, never the other way round, except for checkout.

### Technology choices

| Tool | Job in this project | Why it is here |
|---|---|---|
| Next.js (App Router, TypeScript) | Gateway route, dashboard, server actions | One codebase for API and UI |
| shadcn/ui + Tailwind | Dashboard UI, tables, forms | Modern product look, fast to build |
| Recharts (via shadcn charts) | Spend charts | Fits shadcn styling |
| Neon Postgres + Drizzle ORM | All durable data | Real SQL, migrations, typed queries |
| Upstash Redis | Rate limits, budget counters, key cache | Serverless-friendly, works on Vercel |
| Groq / Gemini | Upstream LLM providers | Free tiers, OpenAI-compatible |
| Auth.js or Clerk | Login | Open question (section 12) |
| Razorpay (test mode) | Pro plan checkout + webhook | Indian payments, real webhook flow |
| Zod | Request validation | Clear 400 errors |
| Vitest + Playwright | Unit and end-to-end tests | Quality signal |
| GitHub Actions | CI on every push | Runs the tests automatically |

### Folder layout

```text
app/
  api/v1/chat/completions/route.ts         # the gateway (counter)
  api/razorpay/webhook/route.ts            # payment webhook
  (dashboard)/dashboard/page.tsx           # KPIs and charts
  (dashboard)/teams/page.tsx               # teams and budgets
  (dashboard)/keys/page.tsx                # API keys
  (dashboard)/logs/page.tsx                # request log
lib/
  gateway/auth.ts                          # resolve key -> org, team
  gateway/limits.ts                        # Redis rate limit + budget
  gateway/providers.ts                     # model -> provider URL + key
  gateway/cost.ts                          # tokens -> rupees
  db/schema.ts                             # Drizzle tables
scripts/seed.ts                            # fake month of traffic
tests/e2e/*.spec.ts                        # Playwright
```

## 4. Data model

Seven tables. Every row that belongs to a customer carries `org_id`, so one query filter keeps each company's data separate.

| Table | Holds | Key columns |
|---|---|---|
| `orgs` | One company | `id`, `name`, `plan` (`free` / `pro`), `razorpay_subscription_id` |
| `users` | People who log in | `id`, `email`, `name` |
| `memberships` | Who belongs to which org, with what role | `org_id`, `user_id`, `role`, `team_id` (for team leads) |
| `teams` | Groups inside an org | `id`, `org_id`, `name`, `monthly_budget_inr` |
| `api_keys` | Gateway keys | `id`, `org_id`, `team_id`, `key_hash`, `prefix`, `rpm_limit`, `revoked_at` |
| `models` | Price list and routing | `id` (public name), `provider`, `upstream_id`, `input_usd_per_m`, `output_usd_per_m` |
| `request_logs` | One row per request | `org_id`, `team_id`, `key_id`, `model`, tokens in/out, `cost_inr`, `latency_ms`, `status`, `user_tag`, `feature_tag`, `created_at` |

### Schema starting point (Postgres)

```sql
create table teams (
   id uuid primary key default gen_random_uuid(),
   org_id uuid not null references orgs(id),
   name text not null,
   monthly_budget_inr numeric(12,2) not null default 1000
);

create table api_keys (
   id uuid primary key default gen_random_uuid(),
   org_id uuid not null references orgs(id),
   team_id uuid not null references teams(id),
   key_hash text not null unique,      -- sha256 of the full key
   prefix text not null,               -- e.g. 'gw_live_8f3k' shown in the UI
   rpm_limit int not null default 60,
   created_at timestamptz not null default now(),
   revoked_at timestamptz
);

create table models (
  id text primary key,                -- what customers send, e.g. 'llama-3.1-8b'
  provider text not null,             -- 'groq' | 'gemini'
  upstream_id text not null,          -- the provider's own model name
  input_usd_per_m numeric(10,4) not null,
  output_usd_per_m numeric(10,4) not null
);

create table request_logs (
  id bigserial primary key,
  org_id uuid not null,
  team_id uuid not null,
  key_id uuid not null,
  model text not null,
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  cost_inr numeric(12,6) not null default 0,
  latency_ms int not null,
  status int not null,
  user_tag text,
  feature_tag text,
  created_at timestamptz not null default now()
);

-- the dashboard always filters by org and time
create index on request_logs (org_id, created_at desc);
create index on request_logs (org_id, team_id, created_at desc);
```

**Why hash keys:** if the database leaks, attackers get hashes, not working keys. The full key is shown to the user once at creation and never stored.

## 5. Gateway request flow and code

Every request passes three cheap checks (key, rate limit, budget) before the one expensive step, the provider call. Logging happens after the reply, so the user never waits for the database.

### Gateway request-flow diagram (source page 11)

The source diagram is titled **"Three checks run before any provider call; a failed check costs nothing"**. It shows:

1. Request arrives with key.
2. Decision: **Key valid?** No → `401 invalid_api_key`; yes → continue.
3. Decision: **Under rate limit?** No → `429 rate_limited`; yes → continue.
4. Decision: **Under budget?** No → `402 budget_exceeded`; yes → continue.
5. Forward to provider.
6. Return the response.
7. Log row and add cost to Redis after the reply is sent.

Rejected requests are logged too (status 401, 429 or 402, zero tokens), so the dashboard can show blocked traffic.

### How a developer uses it

Unchanged OpenAI code; two lines differ:

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'https://your-gateway.vercel.app/api/v1',
  apiKey: process.env.GATEWAY_KEY,           // gw_live_...
  defaultHeaders: { 'x-gw-user': 'priya@acme.com', 'x-gw-feature': 'support-bot' },
});

const res = await client.chat.completions.create({
  model: 'llama-3.1-8b',
  messages: [{ role: 'user', content: 'Write a tagline for our shoes' }],
});
```

### Gateway route `app/api/v1/chat/completions/route.ts` (non-streaming)

```ts
import { after } from 'next/server';
import { resolveKey } from '@/lib/gateway/auth';
import { checkRateLimit, checkBudget, addSpend } from '@/lib/gateway/limits';
import { getModel } from '@/lib/gateway/providers';
import { costInr } from '@/lib/gateway/cost';
import { logRequest } from '@/lib/gateway/log';

const fail = (status: number, code: string, message: string) =>
  Response.json({ error: { message, type: 'gateway_error', code } }, { status });

export async function POST(req: Request) {
  const start = Date.now();

  // 1. Who is calling?
  const rawKey = req.headers.get('authorization')?.replace('Bearer ', '') ?? '';
  const ctx = await resolveKey(rawKey); // { orgId, teamId, keyId, rpm, budgetInr } | null
  if (!ctx) return fail(401, 'invalid_api_key', 'Invalid or revoked API key');

  // 2. Too fast? 3. Out of money?
  if (!(await checkRateLimit(ctx.keyId, ctx.rpm)))
    return fail(429, 'rate_limited', 'Too many requests, slow down');
  if (!(await checkBudget(ctx.teamId, ctx.budgetInr)))
    return fail(402, 'budget_exceeded', 'Team monthly budget is used up');

  // 4. Which kitchen?
  const body = await req.json();
  const model = await getModel(body.model); // { baseUrl, providerKey, upstreamId, prices }
  if (!model) return fail(400, 'model_not_found', `Unknown model: ${body.model}`);

  // 5. Forward with OUR provider key
  const upstream = await fetch(`${model.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.providerKey}` },
    body: JSON.stringify({ ...body, model: model.upstreamId }),
  });
  const data = await upstream.json();

  // 6. After replying: write the notebook, update the sticky note
  after(async () => {
    const cost = costInr(model, data.usage);
    await logRequest({
      ...ctx, model: body.model, usage: data.usage, cost,
      latencyMs: Date.now() - start, status: upstream.status,
      userTag: req.headers.get('x-gw-user'), featureTag: req.headers.get('x-gw-feature'),
    });
    await addSpend(ctx.teamId, cost);
  });

  return Response.json(data, { status: upstream.status });
}
```

### Key lookup `lib/gateway/auth.ts`

```ts
import { createHash } from 'crypto';
import { redis } from '@/lib/redis';
import { db } from '@/lib/db';

export const hashKey = (k: string) =>
  createHash('sha256').update(k).digest('hex');

export async function resolveKey(rawKey: string) {
  if (!rawKey.startsWith('gw_')) return null;
  const hash = hashKey(rawKey);

  const cached = await redis.get(`key:${hash}`);
  if (cached) return cached;                       // fast path

  const row = await db.query.apiKeys.findFirst({    // slow path, then cache 60 s
    where: (k, { eq, and, isNull }) => and(eq(k.keyHash, hash), isNull(k.revokedAt)),
    with: { team: true },
  });
  if (!row) return null;

  const ctx = { orgId: row.orgId, teamId: row.teamId, keyId: row.id,
                rpm: row.rpmLimit, budgetInr: Number(row.team.monthlyBudgetInr) };
  await redis.set(`key:${hash}`, ctx, { ex: 60 }); // why revoke takes up to 60 s
  return ctx;
}
```

### Rate limit and budget `lib/gateway/limits.ts`

```ts
import { Ratelimit } from '@upstash/ratelimit';
import { redis } from '@/lib/redis';

const month = () => new Date().toISOString().slice(0, 7);          // '2026-10'

export async function checkRateLimit(keyId: string, rpm: number) {
  const limiter = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(rpm, '1 m') });
  const { success } = await limiter.limit(keyId);
  return success;
}

export async function checkBudget(teamId: string, budgetInr: number) {
  const spent = Number((await redis.get(`spend:${teamId}:${month()}`)) ?? 0);
  return spent < budgetInr;
}

export async function addSpend(teamId: string, costInr: number) {
  await redis.incrbyfloat(`spend:${teamId}:${month()}`, costInr);
}
```

### Cost `lib/gateway/cost.ts`

```ts
const USD_TO_INR = Number(process.env.USD_TO_INR ?? 84);          // fixed rate, see open questions

export function costInr(model: { inputUsdPerM: number; outputUsdPerM: number },
                        usage?: { prompt_tokens: number; completion_tokens: number }) {
  if (!usage) return 0;
  const usd = (usage.prompt_tokens * model.inputUsdPerM +
               usage.completion_tokens * model.outputUsdPerM) / 1_000_000;
  return usd * USD_TO_INR;
}
```

**Streaming (week 3).** When `stream: true`, add `stream_options: { include_usage: true }` before forwarding, pipe `upstream.body` back through a `TransformStream`, and read the final chunk's `usage` inside the stream to compute cost. Ship non-streaming first.

**Known v1 shortcut.** The budget check and the spend update are not atomic, so a burst of parallel requests can overshoot a budget slightly. Acceptable for v1; mention it in interviews as a known trade-off.

## 6. Dashboard, API contract and errors

The dashboard answers the CTO's three questions on one screen; the API looks exactly like OpenAI's so existing code works unchanged.

### Dashboard (`/dashboard`)

| Widget | Shows | Query source |
|---|---|---|
| KPI cards | Spend this month, requests, avg latency, projected month-end spend | `request_logs` sums for current month |
| Spend over time | Daily ₹ line, last 30 days | group by day |
| Spend by team | Bar per team with budget line | group by `team_id`, join `teams` |
| Top users | Top 10 `user_tag` by ₹ | group by `user_tag` |
| Cost by model | Bar per model | group by `model` |
| Request log | Table, 50 per page | newest first, filters |

Projected month-end spend = spend so far ÷ days elapsed × days in month.

### Gateway request

```http
POST /api/v1/chat/completions
Authorization: Bearer gw_live_8f3k...
Content-Type: application/json
x-gw-user: priya@acme.com        (optional)
x-gw-feature: support-bot        (optional)
```

```json
{
  "model": "llama-3.1-8b",
  "messages": [{ "role": "user", "content": "Hi" }],
  "stream": false
}
```

The response is the provider's response, passed through unchanged.

### Errors

OpenAI-style body: `{ "error": { "message", "type", "code" } }`

| Status | Code | When |
|---:|---|---|
| 400 | `invalid_request` | Body is not valid JSON or messages missing |
| 400 | `model_not_found` | model not in the models table |
| 401 | `invalid_api_key` | Key missing, unknown or revoked |
| 402 | `budget_exceeded` | Team spent its monthly budget |
| 429 | `rate_limited` | Key exceeded requests per minute |
| 502 | `provider_error` | Provider returned 5xx or timed out |

Dashboard internal APIs are Next.js server actions (create team, set budget, create key, revoke key), each checking the user's role before writing.

## 7. Non-functional requirements, security and testing

The gateway must add little delay, never leak a key, and never let one company see another's data.

### Non-functional requirements

| Area | Requirement |
|---|---|
| Latency | Gateway overhead under 50 ms at p95 when key and budget are cached in Redis |
| Availability | If Redis is down, fail open for rate limits but fail closed for budgets (log a warning) |
| Logging | A failed log write never fails the user's request |
| Tenancy | Every dashboard query filters by the logged-in user's `org_id` on the server, never from the URL |
| Secrets | Provider keys only in Vercel env vars; gateway keys stored as SHA-256 hashes |
| Payments | Razorpay webhook signature verified before any plan change |
| Input | Request body validated with Zod; max body size 1 MB |

### Testing plan

| Layer | Tool | What it proves |
|---|---|---|
| Unit | Vitest | Cost calculation, key hashing, budget math, projected spend |
| Integration | Vitest + test Postgres | Gateway route returns 401 / 402 / 429 correctly; log row written |
| End-to-end | Playwright | Real user journeys in a browser (below) |
| CI | GitHub Actions | Lint, type-check, unit, then Playwright on every push |

### Playwright journeys

1. Sign up → org created → land on empty dashboard with onboarding steps.
2. Create team with ₹100 budget → create key → key shown once → list shows prefix only.
3. Send a request with the key (from the test) → request appears in the log table.
4. Set budget below spend → next request returns 402.
5. Log in as `team_lead` → cannot see other teams' rows or keys.
6. Upgrade to Pro in Razorpay test mode → plan badge shows Pro.

### Sample Playwright test (journey 4)

```ts
test('team over budget is blocked', async ({ page, request }) => {
  const { key, teamId } = await seedTeamWithKey({ budgetInr: 0 });

  const res = await request.post('/api/v1/chat/completions', {
    headers: { Authorization: `Bearer ${key}` },
    data: { model: 'llama-3.1-8b', messages: [{ role: 'user', content: 'hi' }] },
  });

  expect(res.status()).toBe(402);
  expect((await res.json()).error.code).toBe('budget_exceeded');
});
```

## 8. Build plan, risks and open questions

Four weeks at about 1 hour on weekdays and 2 hours on weekends. Every session ends with something deployed and clickable. Tick tasks off here.

### Week 1: the counter works (GW-01, GW-06, GW-08)

- S1: `create-next-app`, push to GitHub, deploy to Vercel. Live URL exists.
- S2: Route `/api/v1/chat/completions` forwards to Groq; `test.mjs` gets an answer.
- S3: Neon Postgres + `request_logs` table; each request writes a row.
- S4: Add Drizzle ORM and move the table into a migration.
- S5: `/logs` page lists rows in a shadcn table.
- Weekend: models table + cost calculation (GW-09, GW-05).

### Week 2: who is calling (AU-01, TM-01, KY-01, GW-02)

- S6: Auth (Auth.js or Clerk); first login creates an org.
- S7: Teams page: create team with budget.
- S8: Generate and hash API keys; show once.
- S9: Gateway checks the key; 401 on bad key.
- S10: Log rows carry org, team and key.
- Weekend: seed script with 30 days of fake traffic (SD-01).

### Week 3: the CTO view and the guard rails (DB-01, GW-03, GW-04, RB-01)

- S11: KPI cards + spend over time chart.
- S12: Spend by team, top users, cost by model.
- S13: Upstash Redis: per-key rate limit (429).
- S14: Redis budget counter; 402 when over budget.
- S15: `team_lead` role sees only their team.
- Weekend: streaming support (GW-07).

### Week 4: money, tests, launch (PY-01, testing)

- S16: Razorpay test-mode checkout for Pro.
- S17: Webhook verifies signature and sets plan.
- S18: Playwright journeys 1 to 3.
- S19: Playwright journeys 4 to 6 + GitHub Actions.
- S20: README with architecture diagram.
- Weekend: 2-minute demo video; LinkedIn post.

### Risks

| Risk | Fallback |
|---|---|
| Motivation drops after day 3 | Deploy in S1; one-sentence scope per session; weekly LinkedIn build log |
| Free-tier limits on Groq or Gemini | Seed script fills the dashboard; keep live demo traffic small |
| Streaming is hard to get right | It is a weekend task in week 3; ship non-streaming first |
| Razorpay account setup takes time | Start the signup in week 1 so test mode is ready by week 4 |
| Vercel function time limits on long streams | Keep demo prompts short; note the limit in the README |

### Open questions

- Auth provider: Auth.js (more learning) or Clerk (faster)?
- Product name for the repo and demo?
- Fixed USD-to-INR rate for cost display: which value to use?

---

## Source-to-output coverage

This PRD carries the functional requirement IDs and acceptance criteria, technical architecture, technology choices, folder layout, data model and SQL starting schema, gateway flow and code samples, dashboard/API/error contract, non-functional requirements, security, testing plan, Playwright scenarios, four-week build plan, risks and open questions from source PDF pages 5–20.

The source PDF includes three process/architecture diagrams. Their labels and sequence are represented in text above:
- User setup and request flow (source page 4; also described in `brd.md`).
- One-app architecture (source page 7).
- Gateway preflight checks and request flow (source page 11).

**Extraction note:** Markdown cannot preserve the PDF's original page layout or vector artwork exactly. The diagram labels, relationships and flows have been transcribed into text descriptions; code blocks, tables and written requirements are retained in Markdown.
