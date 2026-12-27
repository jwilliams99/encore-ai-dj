# Encore phase 10 · Home deployment command

Created: 2026-12-26 Australia/Sydney
Approved by: Jason Williams
Approved date: 2026-12-26 Australia/Sydney (owner request for `make deploy home`)

## Outcome

Run `make deploy home` from a development checkout to build and start a pinned Encore release on a Docker host reached over SSH.

## Scope

- Add a Make target and a small shell helper for the home deployment.
- Send the exact clean Git commit, create an isolated release checkout on the remote host, and run Docker Compose there.
- Use the existing remote runtime environment, tunnel token and Compose override without copying local credentials.
- Document the required local SSH alias, remote configuration and verification command.

## Boundaries and risks

- Never package uncommitted files, `.env*`, credentials, caches or Git metadata from the development checkout into the image context.
- Preserve the existing Compose project and PostgreSQL volume. Do not call `docker compose down -v` or regenerate production secrets.
- Require the remote configuration to name its Compose project so a changed release directory cannot create an empty replacement database.
- Let `sudo` prompt interactively on the remote host. The target must fail clearly when SSH, configuration, build or health checks fail.
- Deployment of a particular release still requires the operator's authorisation; creating this target does not itself run it.

## Phase 10 · Make target

- **Status:** 🟢 Complete
- **Acceptance criteria:** `make deploy home` transfers only the committed revision; deploys through remote Compose with the external runtime configuration; leaves existing data and secrets intact; and reports app health.
- **Required validation:** shell syntax, target dry run, clean and dirty checkout cases, remote command/argument checks, and `npm run check` before push.
- **Merge boundary:** one pull request with an independent review and owner approval at the current head.

## Evidence

- 2026-12-26: `bash -n` and ShellCheck passed for both deployment scripts.
- 2026-12-26: `make -n deploy home` selected the home helper; an invalid deployment target showed the usage error; the dirty-checkout guard rejected local edits before contacting SSH.
- 2026-12-26: `npm ci` and `npm run check` passed in the isolated worktree against the local PostgreSQL service; the suite reported 525 passing tests and a successful production build.
- Live deployment with the new target, independent PR review, and merge remain pending.
