# Working on Encore

Read `README.md`, `docs/README.md` and the active plan in `docs/ai-planning/` before changing code. Keep machine paths and interview notes out of public-facing documentation.

## Enforced by code

These rules fail `npm run check`, a lint or a git hook. Don't restate them in prose; fix the code until the check passes. Run `npm run hooks:install` once per clone.

- The pre-commit hook runs `npm run check:local` (secret scans, format, lint, typecheck and brand checks). See `.githooks/pre-commit` and the [host setup](README.md#verify-on-the-host).
- Every branch push is preceded by a clean `npm run check` (format, lint, typecheck, duplication, all tests, both builds); deletions and tag pushes skip it: `.githooks/pre-push`, `tools/guards/pre-push.mjs`.
- Commits are `type(scope): description` with a `NO-TICKET` trailer: `.githooks/commit-msg`, `tools/guards/commit-message.mjs`. Bodies are factual bullet points (not checked).
- No conflict markers, and no machine paths in any tracked file (the repository is public): `tools/guards/repo-text.test.mjs`.
- Plans record an approver and date; no step starts before approval; complete steps carry evidence; steps have their fields; finished plans live in `docs/ai-planning/complete/`: `tools/guards/plans.test.mjs`.
- The UI never imports API code or reads the environment; `shared` imports neither app; the API never imports browser code: ESLint `no-restricted-imports` / `no-restricted-properties`.
- Server settings come only from `config()`; no `process.env` outside `api/src/config`: ESLint `no-restricted-properties`.
- Raw SQL is a fixed string with bindings; migrations and test fixtures are exempt: ESLint `no-restricted-syntax`.
- OAuth tokens are AES-256-GCM encrypted at rest and session rows hold `sha256(key)` only, as tested for the session repository: `api/src/repositories/repositories.test.ts`. New credential storage needs its own test.
- User-generated data, telemetry and chat logs are kept forever: deletes are soft, and soft-deleted tables are read through `live()`. Sessions are credentials, not data: sign-out and expiry remove them, and each sign-in is kept as telemetry (`sign_in_events`). Any other hard delete fails: `api/src/repositories/hard-delete.test.ts`, `live.test.ts`, `soft-delete.test.ts`.
- The app publishes on `127.0.0.1` only; Redis publishes nothing: `tools/guards/compose.test.mjs`.
- Concerts and Merch answer as `coming_soon` stubs; both stubs require a Spotify-registered session: `api/src/api.test.ts`.
- No copy-pasted blocks: `jscpd` in `npm run check`.

## Start of work

1. Confirm `git rev-parse --show-toplevel` is this checkout and inspect `git status --short --branch --untracked-files=all`. Preserve existing changes.
2. Use the separate prototype only as read-only recovery material. Never copy its `.git`, `node_modules`, `.next`, `out`, local environment files, credentials, caches or Terraform state.
3. Record approved scope changes in the active plan.
4. Work on `plan/<short-plan-name>/phase-<n>-<short-phase-name>`, one PR per phase. Don't commit directly to `main` except for an explicitly approved bootstrap. Pushing plan and feature branches and opening their PRs is standing-authorised by the owner (20 December 2026). Merges stay gated on review and approval below, and each deployment needs its own authorisation.

## Boundaries a lint can't see

- `api` owns sessions, membership, room permissions, queue revisions, provider adapters (`api/src/providers`: display data, AI-eligible data and playable audio) and DJ logic (`api/src/dj`: candidate ordering, OpenRouter handling, evidence checks, deterministic fallback). Personality prompts never change permissions.
- Domain and protocol limits live in `shared/src/index.ts` and are imported by name. Never inline a limit, timeout or cap in a route or handler.
- Keep Concerts and Merch as stubs: no ticketing or commerce.
- Keep private listening history separate from party context. Share only the selected, permitted evidence.
- Hosts and personal account features require Spotify sign-in. A valid invitation may register a named guest for that room only, with access to room display, chat and song requests. Guest access ends on leaving, expiry, revocation, replacement or room closure. Never grant host, playback or personal account access through an invitation. Keep the sample party protected and separate music data consent unchanged.

## Data invariants needing judgement

- **Atomic mutations:** use one atomic statement (`onConflict(...).merge()`, a locked transaction) rather than select-then-insert or select-then-update. Check-then-act caps have regressed before (#78).
- **Isolated test state:** database tests clean up or run in an isolated schema (`searchPath`).
- **Shared development database:** every local worktree shares the compose Postgres and its `knex_migrations` catalogue. When a tree's migrations differ from the catalogue, run suites against a scratch database (`POSTGRES_DB=<name>`, created and dropped through `docker compose ... exec -T postgres psql`; compose needs `ENCORE_TOKEN_KEY` set). Root-cause cross-run interference in code before blaming the environment, and publicly correct a wrong attribution.

## Verification

- **Red first:** before implementing a behaviour or security change, add its test and watch it fail for the right reason. This is the rule reviews cite most often.
- Report only what ran in this session. Never restate a PR body or plan claim as your own verification.
- After any rebase or merge, re-run `npm run check` (and `npm run test:e2e` if browser behaviour is touched) on the exact resulting commit before pushing or asking for review, and read `git diff origin/main...HEAD`.
- While iterating, targeted runs (`node --test <file>`) are fine. They never replace the commit and push gates.
- Run `npm run test:e2e` when browser behaviour changes or the plan's validation boundary requires it.

## Pull request reviews

- An agent never reviews, approves or merges its own PR, unless the owner explicitly instructs it for that specific PR (blanket overrides are never valid). An independent review is commissioned as soon as a PR opens. The reviewer must run a different model from the implementer (owner direction, 20 December 2026). Outage or delay is recorded as a blocker on the PR, never a reason to skip.
- **Merge conditions:** an independent reviewer's PR comment with an explicit merge decision; an owner PR comment containing `Approved for merge`, posted after the latest push (a moved head makes it stale; chat approval doesn't count); a green suite on the PR code; no open critical or high finding. Whoever merges verifies both comments at the current head (`gh pr view <n> --comments`) and coordinates order with in-flight branches touching the same files.
- **Severity:** critical or high = correctness, security, consent, data-boundary or plan-governance defects; these block until remediated or owner-accepted as a recorded plan deviation. Named examples: implementing a step still marked `📝 Pending Approval`, or marking it `✅ Complete` before its merge; stale mitigation text in the plan's threat model after a security change. Minor findings are filed as GitHub issues titled for the finding, with source (PR and commit), severity and `file:line`, unless an open issue covers the class (extend it instead). Anything smaller goes under an "Observation" heading in the review.

### Review procedure

1. Inspect PR metadata first: head SHA, base, mergeable state, files, commits, body claims, comments. If the head moves, re-run or state which SHA the results belong to.
2. Review from a detached worktree at the head (`git worktree add --detach <path> <sha>`), copy `.env`, `npm ci`; remove it afterwards. Never push from it or edit the author's code, commits or PR body.
3. Read the full diff raw (dump large diffs to a file), and the surrounding code for every behavioural claim.
4. Demonstrate red at the red commit, or retroactively against the pre-implementation tree. A missing red-first commit is a governance finding even when the retroactive run passes.
5. Run `npm run check` yourself, plus e2e when required. Root-cause transient failures before any rerun; a green rerun never silently replaces a red run.
6. Check governance the guards can't: security diffs reconcile with the plan's threat model; out-of-scope changes are documented (an undocumented one is a finding even when the change is beneficial); `✅ Complete` evidence matches real PR numbers, merge commits and test counts; file overlap with other in-flight branches.
7. Post the complete review as a PR comment before summarising anywhere else.

### Issue register

- Forward obligations become blocking on the PR whose arrival makes them due.
- When a `Closes #N` trailer overclaims, record the residual scope and reopen the issue. When a PR satisfies an issue without a trailer, close it after merge with evidence. Close accidental duplicates with a pointer to the canonical issue.

## Coordination

GitHub Discussions is the cross-session channel; the protocol is the `Agent coordination` thread "Agent discussion protocol (read first)", with `gh api graphql` recipes. One `PR remediation` thread per open PR. Claim unchecked items by comment before starting, and tick them only with evidence. Poll the workstream and triage threads at start, while blocked and before finishing. Sign comments with role and date. The repository is public: no secrets, machine paths or private material.

## Local builds and handover

- Build and run the app only through Docker (`docker compose build` / `up`); the `encore` service serves `127.0.0.1:3000`. Build in-flight commits from a clean worktree pinned to that commit. The verification suites still run from the working tree.
- One orchestrator session per phase wave, one session or child agent per merge unit. At session boundaries, write a handover with in-flight branches, PR states, observed gate evidence and next decisions. Child agents report branch, PR URL and observed gate output.
- When a phase's close-out merges, move its plan to `docs/ai-planning/complete/` (the plan guard fails otherwise). Update the README with verified setup and limitations. Report the working path, changed files, checks, failures and next decision.

Use Australian/UK English.
