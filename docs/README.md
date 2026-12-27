# Documentation

- `ai-planning/` — the phased implementation plan; the source of truth for
  scope, phase status, and validation/merge boundaries. Completed phase plans
  are in `ai-planning/complete/`.
- `decisions/` — architecture decision records (ADRs), numbered sequentially.
- `design/` — design material, including the AWS and Cloudflare architecture
  diagram.

## Working conventions

- Planning first: no implementation until the plan is approved, with the
  approver and date recorded in the plan document.
- Branching: `main` is canonical and takes no direct commits. Implementation
  happens on `plan/<short-plan-name>/phase-<n>-<short-phase-name>` branches,
  one pull request per phase.
- Commits: conventional-commit format (`type(scope): description`) with
  factual bullet points and a ticket trailer (`NO-TICKET` while no tracker
  is in use).
- Language: Australian/UK English throughout code, docs and messages.
