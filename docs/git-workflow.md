# Git and GitHub workflow (permanent)

These rules are permanent and apply to every Git and GitHub operation.

## Repository

- The canonical GitHub repository is `https://github.com/RajeshK1006/GateWay-`.
- The repository's Git username and email are already configured locally. Do not change them.
- Never request, print, expose or store Git passwords, personal access tokens, OAuth tokens or any other credentials.
- Never assume credentials are available. When an operation is explicitly authorized, verify that operation's authentication and stop if credentials are unavailable.
- Preserve all existing local commits and history.

## Initial repository publication

The intended initial publication sequence is:

1. Preserve all existing local project commits and history.
2. Publish the existing project history to the remote `master` branch.
3. Establish the `dev`, `main`, `uat`, `qa` and `prod` branches.
4. Verify the branches and commit history after publication.

- This sequence is the intended workflow, not authorization to execute it now.
- Do not initialize another repository, overwrite existing history, force-push or discard local commits.
- Before the actual publication, inspect the existing local branch, commit history, remote configuration and GitHub repository state, and report any conflicts before proceeding.
- Do not begin publication until I explicitly approve that operation.

## Task branch workflow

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

## Promotion path and merge methods

Promotion path: `dev` → `main` → `qa` → `uat` → `prod`, one step at a time, each step as a pull request that I merge in the GitHub UI.

- `feature`/`fix`/`chore` → `dev` pull requests may be squash-merged.
- Every promotion pull request (`dev` → `main`, `main` → `qa`, `qa` → `uat`, `uat` → `prod`) must use "Create a merge commit", never squash.
- Squashing a promotion creates divergent histories, so later promotions cannot fast-forward or merge cleanly.

## Branch responsibilities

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

## Pull request rules

- Every task should have its own pull request targeting `dev`.
- Pull request descriptions must summarize the feature, the implementation, the testing performed and any relevant limitations.
- Do not combine unrelated features into one pull request.
- Do not merge without the required review and approval policy.
- Do not bypass branch protection or required checks.
- Opening PRs: do not rely on `gh`. Get the GitHub credential from Windows Git Credential Manager (`git credential fill`, `protocol=https`, `host=github.com`), keep it in memory only, and call `POST https://api.github.com/repos/RajeshK1006/GateWay-/pulls` with the correct base branch. Never print, log, store or put the token in a URL; use a request header from an in-memory variable. If the credential isn't available, stop and tell me.
- Promotion PRs (`dev` → `main` → `qa` → `uat` → `prod`) always use "Create a merge commit", never squash.
- GitHub generally does not allow the PR author's own review to count as an approval. Do not claim that self-approval is possible without verifying the repository's actual settings.
- Where the same account is used for both PR creation and repository administration, distinguish between:
  - formal approval by a separate authorized reviewer; and
  - the PR author merging through the GitHub UI where repository settings permit it.

## Approval and safety policy

- Never commit, push, create a remote, create or delete branches, or open, approve or merge pull requests without my explicit approval for the relevant operation.
- Permission to implement a feature is not permission to push it.
- Permission to create documentation is not permission to execute Git operations.
- Before any push, show the branch, remote, commits and files that will be pushed.
- Before any pull request, show the source branch, target branch and change summary.
- Stop and wait for my approval whenever an operation requires it.
- Inspect staged files before committing and ensure environment files and secrets are excluded.
- Do not commit or push documentation changes without my explicit approval.
