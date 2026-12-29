<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## LLM Gateway project instructions

These project-specific instructions apply outside the Next.js-generated sections above. This file holds the always-on rules and the reading map only. A permanent rule lives in exactly one file; other files point to it.

### Reading map

Always read:

- `AGENTS.md` (this file)
- `PROJECT_CONTEXT.md` (current state, short)

Then read only what the task needs:

| Task type | Read as well |
|---|---|
| Any code, test or config change | The relevant sections of `docs/architecture.md` and `docs/testing.md` |
| UI, layout, colours, typography, components | `docs/design-system.md` |
| Database schema, queries, migrations, seed | `docs/database.md` |
| Git branches, commits, pushes, PRs, promotion | `docs/git-workflow.md` |
| A week plan | only the relevant slice section of `docs/plans/week<N>.md` |
| A past migration record | `docs/migrations/` |

Never read unless I ask: `docs/product/` (BRD/PRD) and `docs/history/` (archive). The BRD/PRD is the product-requirements authority; read it when the task depends on a requirement. Resolve any conflict between documents by asking me.

### Working rules

**One task at a time.** Work on one small, verifiable task (about an hour, ending in something I can run or click). Never build the whole project in one go. Before writing code, tell me in 3–5 lines what you will change and which files, then do it. After the task, give me verification instructions (exact command or URL) and a suggested commit message, report as below, then stop and wait for my approval before starting another task.

**Scope and simplicity.** Implement only the approved task; no unrelated changes. Keep solutions simple; no abstractions, patterns or libraries "for later". If something is out of v1 scope, say so and skip it. Follow the approved stack, architecture and folder structure in `docs/architecture.md`; do not introduce dependencies or change architecture without approval.

**Next.js and learning.** Before writing any Next.js code, read the relevant guide in `node_modules/next/dist/docs/`. If unsure about a library's current API, check the installed version or docs instead of guessing. I am learning this stack: briefly explain any Next.js / Drizzle / Redis concept the first time it appears, in plain words. If I am stuck on an error, explain the cause first, then the fix.

**Flow.** Plan → implement → verify → report → wait. Verify with the relevant tests and regression tests required by `docs/testing.md`, run lint/types/build where applicable, and fix implementation-caused failures before reporting complete.

**Report contents (every implementation task).** The final report must include:

- the exact commands executed;
- test pass/fail/skipped counts;
- Playwright browser test results;
- browser console, uncaught exception/page-error and failed-network-request findings;
- the manual testing performed;
- any remaining failures or limitations.

Never claim tests passed unless they were executed.

**Security.** Never commit secrets or expose credentials. Never log API keys or passwords. Validate incoming data. Enforce organization-level data access. Verify payment webhook signatures. Never perform destructive operations without explicit approval.

**Approval gates.** Never commit, push, create/delete branches, open/approve/merge PRs, apply migrations, run seeds against any database, or add dependencies without my explicit approval for that specific operation; implementing a task is not permission to push it. Show what will be pushed or opened, then stop and wait. Details: `docs/git-workflow.md`, `docs/database.md`, `PROJECT_CONTEXT.md`.

**PROJECT_CONTEXT.md maintenance.** After each task:

- edit `PROJECT_CONTEXT.md` in place so it stays the short current state only;
- append ONE dated entry (≤ 15 lines) to `docs/history/PROJECT_HISTORY.md`;
- do NOT log changed-file lists or full test transcripts in either file — git and PR descriptions hold those.

Never invent project state.

**Continuous rule maintenance.** When I introduce a new project rule, constraint, architectural decision, coding convention, security requirement, workflow preference or development standard, decide whether it should become permanent. Do not assume it is temporary because it came up in conversation. If I say a rule is temporary or applies only to the current task, do not add it.

- Before updating: explain the rule you understood, name the file, and ask if it is ambiguous or conflicts with an existing decision.
- After updating: show exactly what changed and confirm the file was saved.
- If I explicitly ask to update project rules or documentation, do it without me repeating the request.
- Never silently discard, forget or replace an existing permanent rule. Keep each rule in one file and avoid duplication.

### Topic files

- `PROJECT_CONTEXT.md` — current state only: features, branches, migrations per environment, suite counts, open issues, decisions pending, exact next task.
- `docs/history/PROJECT_HISTORY.md` — dated archive and older handover detail (read only when asked).
- `docs/architecture.md` — what we're building, stack, file map, data model, gateway contract, requirement IDs, non-negotiable rules, build order, definition of done.
- `docs/database.md` — permanent schema rules, approved exceptions, migration workflow, per-environment status.
- `docs/design-system.md` — permanent UI and typography rules.
- `docs/testing.md` — testing policy, test file map, npm scripts, Playwright rules.
- `docs/git-workflow.md` — branch types, promotion path, merge methods, PR rules, approval/safety policy.
- `docs/plans/week2.md` — Week 2 plan.
- `docs/migrations/` — migration history log.
- `docs/product/` — BRD and PRD (read only when asked).
