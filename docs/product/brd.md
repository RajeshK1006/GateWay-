# LLM Gateway v1 — Business Requirements Document (BRD)

**Source document:** LLM Gateway v1 — BRD & PRD  
**Source date:** Oct 27, 2026 · DD  
**Source pages represented:** 1–6 of the 20-page PDF

---

## 1. Problem and vision

v1 is an OpenAI-compatible LLM gateway that tells a CTO which team and which person spends what on AI, and stops a team before it blows its budget.

**The problem.** Companies hand AI API access to many teams. The provider bill arrives as one number. Nobody can answer three questions: which team spent the most, which person or feature drove it, and how to stop a team that is overspending before the bill arrives.

**The product.** A "counter" that sits between a company's apps and the AI providers. Developers change two lines (`baseURL` and `apiKey`) and every request flows through the gateway. The gateway checks the key, checks the team's budget, forwards the request using the company's provider key, and logs tokens, cost and latency. A dashboard turns those logs into spend by team, by user and by model.

**Reference product.** Helicone does this at scale. v1 is a focused, smaller version built to show mid-level full-stack skill: API design, multi-tenant data modelling, caching, payments, and end-to-end tests.

## 2. Goals and success metrics

v1 succeeds when a stranger can sign up, send a request through the gateway, and see it on the dashboard within one minute, on a live URL.

| Goal | Type | How we know it worked |
|---|---|---|
| Give a CTO spend visibility by team, user and model | Business | Dashboard shows all three breakdowns from real logged requests |
| Stop overspending before it happens | Business | A team over budget gets HTTP 402 and the provider is never called |
| Two-line adoption for developers | Business | The official OpenAI SDK works by changing only `baseURL` and `apiKey` |
| Charge customers for the product | Business | Razorpay test-mode upgrade from Free to Pro completes and unlocks Pro limits |
| Prove mid-level full-stack skill | Portfolio | Live demo URL, README with architecture diagram, 2-minute demo video |
| Prove quality habits | Portfolio | Playwright suite runs green in GitHub Actions on every push |
| Finish, not abandon | Personal | A deployed URL exists after session 1; v1 shipped within 4 weeks |

**Portfolio framing for interviews:** "I built a smaller Helicone: an OpenAI-compatible gateway with per-team cost attribution, Redis-backed budgets and rate limits, and a CTO dashboard."

## 3. Users and personas

Three people use v1: one sets it up and watches spend, one manages a team, one only writes code against it.

| Persona | Example | Uses | Wants | Role in app |
|---|---|---|---|---|
| Org admin (CTO / Head of Eng) | Arjun, CTO of Acme Corp | Dashboard (browser) | Total spend, top teams, projected month-end bill, set budgets, pay | `owner` |
| Team lead | Meena, Marketing lead | Dashboard (browser) | Her team's spend and top users, create keys for her developers | `team_lead` |
| Developer | Priya, Marketing developer | API key in her code | Paste a key, change `baseURL`, get answers; clear errors when blocked | No login needed; identified by API key |

**Two kinds of identity.** Login (email or Google) is for humans opening the dashboard. API keys are for code calling the gateway. A person logs in once; their code uses the key thousands of times.

## 4. Scope

v1 is one OpenAI-format endpoint, free providers, one org per signup, and a read-only dashboard. Everything else waits.

### In scope (v1)

- OpenAI-compatible endpoint `POST /api/v1/chat/completions`, non-streaming and streaming
- Providers: Groq and Gemini (free tiers, both OpenAI-compatible)
- Sign up / log in, one organisation per account, teams, roles (`owner`, `team_lead`)
- Gateway API keys per team: create, list, revoke (shown once, stored hashed)
- Monthly budget per team in ₹, enforced before the provider is called
- Per-key rate limit (requests per minute)
- Request logging: tokens, cost, latency, status, user and feature tags
- Dashboard: KPIs, spend over time, spend by team, top users, cost by model, request log table
- Razorpay test mode: Free and Pro plans
- Seed script that simulates a month of traffic for demos
- Playwright end-to-end tests in GitHub Actions

### Out of scope (later)

- Anthropic-format `/v1/messages` endpoint for Claude Code
- Bring-your-own provider key
- Response caching, retries and fallback models
- Email or Slack budget alerts
- Multiple orgs per user, SSO, audit export

### Assumptions

- Cost is calculated from our own price table, not from provider invoices, so it is an estimate.
- Free provider tiers have rate limits; the demo works within them.
- Currency is ₹ (INR) throughout; prices per million tokens are stored in USD and converted at a fixed rate set in config.

## 5. User flows

The admin does four setup steps once in the browser; after that, developers never touch the dashboard, and every request they send appears there.

### User-flow diagram (source page 4)

The source diagram is titled **"Admin sets up once; every developer request then shows on the dashboard"** and depicts this sequence:

1. **Sign up** — Org is created and you become owner.
2. **Create teams** — Set a monthly ₹ budget per team.
3. **Generate key** — Shown once, then stored as a hash.
4. **Share the key** — Admin gives it to team developers.
5. **Connect app** — Change `baseURL` and `apiKey`.
6. **Send requests** — Checked, forwarded and logged.
7. **Watch spend** — By team, user and model.
8. **Upgrade plan** — Razorpay test mode, Free to Pro.

The diagram visually distinguishes developer-code steps (blue) from admin/team-lead browser steps (neutral). Steps 1–4 happen once. Steps 5 and 6 repeat on every request. A team over its budget gets a 402 at step 6 and the provider is never called. A team lead sees step 7 only for their own team.

---

## Source-to-output coverage

This BRD carries the business context, goals, personas, identity model, scope, assumptions and user journey from source PDF pages 1–6. The technical requirements, architecture, data model, API details, security, testing and delivery plan are separated into `prd.md`.
