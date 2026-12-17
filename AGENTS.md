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

These project-specific instructions apply outside the Next.js-generated sections above. Do not duplicate the complete architecture, BRD/PRD, or migration command manual inside this file. This file tells OpenCode which documents to read and which rules to obey.

### 1. Documentation
- Read `docs/CLAUDE.md` before implementation.
- Refer to the BRD/PRD PDF for product requirements.
- BRD/PRD is the product requirements authority.
- `CLAUDE.md` contains technical decisions and working conventions.
- Resolve conflicts by asking me.
- `PROJECT_CONTEXT.md` is the authoritative project handover document. Read it before starting work and update it after every completed implementation task, recording verified changes, tests, limitations and the next recommended task. Preserve chronological history and never invent project state.

### 2. Architecture
- Follow the approved technology stack in `CLAUDE.md`.
- Do not introduce dependencies or change architecture without approval.
- Follow the existing folder structure and naming conventions.
- Read the installed Next.js documentation before writing Next.js code.

### 3. Development workflow
- Work on one small, verifiable task at a time.
- Explain the implementation plan and affected files before coding.
- Explain unfamiliar concepts in simple language.
- Follow the permanent testing and verification rules in section 11.
- Run appropriate checks and report actual results.
- Provide verification instructions and a suggested commit message.
- Stop and wait for my approval before starting another task.

### 4. Database migration governance
- Follow the migration workflow documented in `Migration.txt` once created.
- Every schema change must have a separate, timestamped, named migration.
- Generate migrations separately from applying them.
- Never silently overwrite existing migrations.
- Preserve migration history.
- Never delete an already-applied migration to simulate rollback.
- Keep DEV, QA, UAT and PROD database configurations separate.
- Never apply migrations to shared or production environments without explicit approval.
- Use reviewed, version-controlled migration scripts for deployment.

### 5. Database schema rules (permanent)
- Apply these rules whenever creating or altering database tables, in every environment.
- These rules are permanent and apply to every table, not only `request_logs`.
- All columns must be nullable by default, except primary keys, which must be NOT NULL.
- Every table must contain these four audit columns: `created_by`, `created_at`, `updated_by`, `updated_at`.
- `created_by` and `updated_by` must store the **user ID** (`bigint`, matching `users.id`), never a free-text name, email or other display value. When the `users` table exists, these columns should reference `users.id`; until then they use the same `bigint` type without an FK. Apply this to every table, including `request_logs`.
- Do not introduce `NOT NULL` constraints on ordinary columns unless I explicitly approve an exception.
- Primary keys are mandatory. Use the appropriate PostgreSQL primary-key strategy.
- Avoid creating too many indexes during initial table creation.
- Do not create secondary indexes automatically just because a column exists or might be queried someday.
- Add indexes only when actual application queries and demonstrated performance requirements justify them.
- Foreign keys should only reference tables that exist. Do not invent relationships to future tables.
- Consider primary-key and foreign-key indexing appropriately, accounting for PostgreSQL's actual indexing behavior.
- Do not assume PostgreSQL has SQL Server-style permanently maintained clustered indexes. PostgreSQL `CLUSTER` is a one-time physical reorder operation (and not automatically maintained on inserts/updates); treat index choices based on real query patterns.
- Approved exception (data correctness, not performance): `models(provider, model_name)` has a unique constraint (enforced by a unique index) to prevent duplicate pricing rows for the same provider/model pair. This is an explicit exception to the "no secondary indexes just in case" rule and must not be used as precedent for other columns.

### 6. Security
- Never commit secrets or expose credentials.
- Never log API keys or passwords.
- Follow the project's API key hashing and authentication requirements.
- Validate incoming data.
- Enforce organization-level data access.
- Verify payment webhook signatures.
- Never perform destructive operations without explicit approval.

### 7. Git and GitHub workflow (permanent)

These rules are permanent and apply to every Git and GitHub operation.

- The canonical GitHub repository is `https://github.com/RajeshK1006/GateWay-`.
- The repository's Git username and email are already configured locally. Do not change them.
- Never request, print, expose or store Git passwords, personal access tokens, OAuth tokens or any other credentials.
- Never assume credentials are available. When an operation is explicitly authorized, verify that operation's authentication and stop if credentials are unavailable.
- Preserve all existing local commits and history.

#### 7.1 Initial repository publication

The intended initial publication sequence is:

1. Preserve all existing local project commits and history.
2. Publish the existing project history to the remote `master` branch.
3. Establish the `dev`, `main`, `uat`, `qa` and `prod` branches.
4. Verify the branches and commit history after publication.

- This sequence is the intended workflow, not authorization to execute it now.
- Do not initialize another repository, overwrite existing history, force-push or discard local commits.
- Before the actual publication, inspect the existing local branch, commit history, remote configuration and GitHub repository state, and report any conflicts before proceeding.
- Do not begin publication until I explicitly approve that operation.

#### 7.2 Task branch workflow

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

Never start a new task branch from an outdated local `dev` or from another task branch.

Promotion path: `dev` → `main` → `qa` → `uat` → `prod`, one step at a time, each step as a pull request that I merge in the GitHub UI.

Merge methods:

- `feature`/`fix`/`chore` → `dev` pull requests may be squash-merged.
- Every promotion pull request (`dev` → `main`, `main` → `qa`, `qa` → `uat`, `uat` → `prod`) must use "Create a merge commit", never squash.
- Squashing a promotion creates divergent histories, so later promotions cannot fast-forward or merge cleanly.

#### 7.3 Pull request rules

- Every task should have its own pull request targeting `dev`.
- Pull request descriptions must summarize the feature, the implementation, the testing performed and any relevant limitations.
- Do not combine unrelated features into one pull request.
- Do not merge without the required review and approval policy.
- Do not bypass branch protection or required checks.
- GitHub generally does not allow the PR author's own review to count as an approval. Do not claim that self-approval is possible without verifying the repository's actual settings.
- Where the same account is used for both PR creation and repository administration, distinguish between:
  - formal approval by a separate authorized reviewer; and
  - the PR author merging through the GitHub UI where repository settings permit it.

#### 7.4 Branch responsibilities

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

#### 7.5 Approval and safety policy

- Never commit, push, create a remote, create or delete branches, or open, approve or merge pull requests without my explicit approval for the relevant operation.
- Permission to implement a feature is not permission to push it.
- Permission to create documentation is not permission to execute Git operations.
- Before any push, show the branch, remote, commits and files that will be pushed.
- Before any pull request, show the source branch, target branch and change summary.
- Stop and wait for my approval whenever an operation requires it.
- Inspect staged files before committing and ensure environment files and secrets are excluded.
- Do not commit or push documentation changes without my explicit approval.

### 8. Scope
- Do not implement features beyond the current task.
- Do not make unrelated changes.
- Keep solutions simple and avoid premature abstractions.

### 9. UI and visual design (permanent)
- Apply these rules to all future UI work unless I explicitly change them.
- **Visual direction:** minimalistic, neutral dark, slick and professional — visually appealing without being overdesigned.
- Primary appearance: a neutral dark theme built on carefully chosen graphite/near-black surfaces, neutral typography and a restrained cool blue accent. A light variant may exist, but dark is the default. Do not use the former warm charcoal/amber direction.
- Maintain strong typography, spacing, alignment and visual hierarchy.
- Use subtle borders and restrained surface contrast; prefer solid, low-contrast surfaces over layered effects.
- Use purposeful accent colours only for primary actions, active navigation, focus rings and status. Accent is not decoration.
- Absolutely avoid generic AI-generated dashboard aesthetics.
- Do not use decorative gradients or gradient backgrounds.
- Do not use excessive glow, glassmorphism, oversized cards, or unnecessary shadows or visual effects.
- Do not use unnecessary animations or decorative visual elements. Animation is allowed only when it communicates state or improves usability.
- Prioritise accessibility, readability, responsiveness and usability over decoration.
- Data tables must be clean, structured and easy to scan: sentence-case headers, clear alignment and tabular numerals.
- Avoid unnecessary decorative elements and oversized dashboard cards.
- Apply the design system consistently across every page, navigation element, form, table, dialog, notification and error state.
- Reuse installed shadcn/ui primitives where appropriate. Ask before installing a new shadcn component, adding another UI library or dependency, or hand-building a component that shadcn can provide.

#### 9.1 Permanent typography system
- Primary font: **Geist Sans**; numerals and identifiers: **Geist Mono**. Both are already configured through `next/font/google` in `src/app/layout.tsx`. Do not add another font family without approval.
- Centralise the type system in `src/app/globals.css` as reusable semantic `type-*` utilities. Do not scatter arbitrary font sizes, font families, weights or letter spacing through components.
- Use only weights 400, 500 and 600. Use negative tracking only on headings; no wide or decorative letter spacing.
- Use sentence case by default. Avoid uppercase headings, eyebrow labels and table headers.
- Use `tabular-nums` (and Geist Mono where it improves scanning) for IDs, token counts, costs, latency and timestamps.
- Keep the scale bounded: no display/hero sizes above 30px. Hierarchy comes from weight, colour and spacing as much as size.
- Use muted foreground for secondary text and foreground for primary text; never rely on colour alone.
- Form controls use readable text sizes (16px on small screens where browser zoom would otherwise trigger).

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

### 10. Continuous instruction and rule maintenance
1. Whenever I introduce a new project rule, constraint, architectural decision, coding convention, security requirement, workflow preference, or development standard during a conversation, determine whether it should become a permanent project instruction.
2. Do not assume that a new rule is temporary just because I introduced it in a normal conversation rather than in a documentation file.
3. When a new permanent rule is introduced:
   - Identify the appropriate documentation file.
   - Update `AGENTS.md` for general instructions that OpenCode must always follow.
   - Update `docs/CLAUDE.md` for architecture, technical decisions and development conventions.
   - Update `Migration.txt` for database migration procedures.
   - Update other relevant documentation when appropriate.
   - Avoid unnecessary duplication.
4. Before updating documentation:
   - Explain what rule you understood.
   - Identify which file should be updated.
   - Ask for clarification if the rule is ambiguous or conflicts with an existing decision.
5. After updating:
   - Show me exactly what was added or changed.
   - Confirm the file was saved.
   - Keep the updated instructions applicable to future OpenCode sessions.
6. Never silently discard, forget, or replace an existing permanent rule.
7. If I explicitly say a rule is temporary or only applies to the current task, do not add it to permanent documentation.
8. If I explicitly ask you to update project rules or documentation, perform the update without requiring me to repeat the request.
9. Do not commit or push documentation changes without my approval.

This policy must itself be treated as a permanent project instruction.

### 11. Testing and verification (permanent)

These rules apply to every future change unless I explicitly change them. They cover both automated and manual verification. Do not skip them because a change looks small.

#### 11.1 Test files and coverage

- Every new feature or component must get a dedicated test file with meaningful tests for its expected behaviour.
- When modifying a component that already has a test file, update that same test file to cover the modified behaviour. Do not create a duplicate test file unnecessarily.
- When modifying a component that has no test file, create a dedicated test file.
- Tests must verify actual behaviour, including success, validation, edge and failure cases where appropriate. Do not merely assert file existence or component rendering.
- Organize automated tests by feature area with one concern per file, and reuse the shared helpers documented in the Testing conventions section of `docs/CLAUDE.md`. Do not duplicate test infrastructure.

#### 11.2 Browser and runtime verification

- For UI changes and any change that can affect runtime behaviour, use Playwright browser automation in addition to manual testing.
- Playwright must launch the actual application in a browser and exercise the important user workflows and interactions.
- Verify desktop and mobile layouts where relevant.
- Treat browser console errors, uncaught JavaScript exceptions/page errors and failed network requests as test failures.
- Detect runtime errors that would otherwise be visible only in browser DevTools.
- Manual browser testing is also mandatory. Playwright does not replace manual verification of visual appearance, responsiveness and usability.

#### 11.3 Execution and completion

- Run the relevant automated tests after every change and the related regression tests where applicable.
- Fix implementation-caused test failures and browser runtime errors before declaring the task complete.
- Prefer the existing testing framework and Playwright configuration. Do not install new testing dependencies or configure additional tooling without my explicit approval.
- If Playwright is not installed or configured, stop and report exactly what is missing. Ask for approval before installing dependencies or changing the testing setup.
- Never claim tests passed unless they were actually executed.

#### 11.4 Reporting and handover

- The final report for every implementation task must include:
  - the exact commands executed;
  - test pass/fail/skipped counts;
  - Playwright browser test results;
  - browser console, uncaught exception/page-error and failed-network-request findings;
  - the manual testing performed;
  - any remaining failures or limitations.
- Update `PROJECT_CONTEXT.md` after each completed implementation task with the verified implementation and testing status.

#### 11.5 Current repository testing setup

- Existing automated suites use the Node.js built-in `node:test` runner and the npm scripts listed in the Testing conventions section of `docs/CLAUDE.md`.
- Next.js allows only one `next dev` server per project directory. Run the Next.js test files sequentially (`--test-concurrency=1`) and never start two `next dev` servers in parallel.
- Tests that touch shared or DEV databases must be read-only unless I explicitly approve creating and cleaning up test data.
- Playwright is **installed and configured** as of 2026-12-12: `@playwright/test@1.66.0` is a devDependency, Chromium is the only installed browser, and the suite lives in `e2e/` with `playwright.config.ts`.
- Playwright starts its own `next dev` server on port `3100` through its `webServer` option. It must not be started while another `next dev` server runs in this repository: the config refuses to start in that case, because a different port does not bypass Next.js's single-dev-server-per-project restriction.
- Two Chromium projects run the same tests: `desktop-chromium` (1440×1000) and `mobile-chromium` (Pixel 5). Runs use one worker and no retries.
- The shared test fixture fails a test on browser console errors, uncaught page errors, genuine failed network requests and unexpected HTTP 4xx/5xx responses. Normal navigation aborts and browser-shutdown aborts are ignored; expected responses (for example the intentional 404) must be allowed explicitly in the test.
- Playwright scripts: `npm run test:e2e`, `npm run test:e2e:headed`, `npm run test:e2e:ui`, `npm run test:e2e:report`.
- The existing `test-errors.mjs` headless-Chrome/CDP harness predates this policy and must not be extended. New UI/runtime work must use Playwright.
