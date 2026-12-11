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
- Write relevant tests.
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

### 5. Security
- Never commit secrets or expose credentials.
- Never log API keys or passwords.
- Follow the project's API key hashing and authentication requirements.
- Validate incoming data.
- Enforce organization-level data access.
- Verify payment webhook signatures.
- Never perform destructive operations without explicit approval.

### 6. Git
- Do not commit or push without approval.
- Inspect staged files before committing.
- Ensure environment files and secrets are excluded.

### 7. Scope
- Do not implement features beyond the current task.
- Do not make unrelated changes.
- Keep solutions simple and avoid premature abstractions.

### 8. Continuous instruction and rule maintenance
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
