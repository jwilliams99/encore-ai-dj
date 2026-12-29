Created: 2026-12-30 09:40 Australia/Sydney
Completed: Not completed
Approved by: Jason Williams
Approved date: 2026-12-30 09:44 Australia/Sydney
Mirrors: None

# Review remediation

Deliver the three review items in order, one phase, branch and PR per item. Each branch uses the prefix `plan/review/` and the suffix below. Refresh each unused branch from main before starting. Require red-first tests for changed behaviour, npm run check, independent review and owner merge approval for each PR. Run npm run test:e2e for browser changes and R10. No live deployment or infrastructure mutation.

## Pre-implementation gates

### Prior art and reuse check

Cross-surface check — yes, covering API, UI, shared contracts, tests, Compose and the browser harness. No separate worker changes.

- R12 uses ENV_ALIASES in api/src/config/load.ts, the optional secret schema, server-side lookup in api/src/server.ts and existing logging and configuration tests. Remove the obsolete prerequisite in AGENTS.md and stale setup link in README.md, retaining privacy guidance.
- R10 uses the latest ordering in api/src/repositories/chat-message-repository.ts, existing DJ eligibility checks and shared limits. Keep memory, PostgreSQL and tests/e2e/party.mjs aligned.
- R9 compares api/src/dj/openrouter.ts with the five calls in api/src/dj/conversational.ts. Reuse askJson transport behaviour and preserve each caller’s validation, fallback, budget and prompt.

### Threat model

Protect operator credentials, private room history, and provider requests at the environment and model boundaries. Follow SECURITY_BY_DEFAULT.md for validation, least privilege, redaction and scope tests. Use blank example secrets, diagnostics containing names only, room and DJ filters, and mocked providers. Keep credentials server-side. No new public endpoints, permissions, schema changes, user data retention changes or live cloud calls.

## Phase 1 — R12 Spotify configuration

Status: 🟡 In Progress

- Step: R12 — phase-1-r12-spotify-config
  Status: 🔎 Under Review
  Implementation action: Reconcile the environment example, setup instructions and AGENTS.md. Explain PKCE and catalogue credentials separately. Report unavailable server lookups without changing sign-in.
  Verification action: Compare documented aliases with the loader. Test absent and configured credentials, diagnostic privacy and unchanged sign-in. Run repository guards.
  Evidence: 4618455 failed both new checks as expected. After the fix, all 48 configuration, startup and authentication tests passed against disposable PostgreSQL. At e05cc99, npm run check passed with 714 tests, none skipped, and both builds. [PR #368](https://github.com/jwilliams99/encore-ai-dj/pull/368) awaits review.

## Phase 2 — R10 Chat history

Status: 🔵 Not Started

- Step: R10 — phase-2-r10-chat-history
  Status: 📝 Pending Approval
  Implementation action: Select the latest five eligible prior messages in chronological order and exclude the current turn.
  Verification action: Exercise 100 mixed messages, expiry, deletion, room and DJ isolation and parity across both repositories and the browser harness.
  Evidence: _pending_

## Phase 3 — R9 OpenRouter

Status: 🔵 Not Started

- Step: R9 — phase-3-r9-openrouter
  Status: 📝 Pending Approval
  Implementation action: Consolidate chat completion requests into one transport, preserving caller-specific contracts.
  Verification action: Test every consumer with success, malformed replies, timeouts, throttling and upstream errors. Verify safe tracing and unchanged fallback behaviour.
  Evidence: _pending_

## Deviations

- Date: 2026-12-30 09:44 Australia/Sydney
- Recorded by: Codex
- Deviation: The five empty local branches were created at e6a42b7 before recording the gates.
- Reason: Branches were reserved together for the five review items.
- Impact: Branch preparation only. Implementation follows plan approval.
- Remedy: Accepted Risk. Refresh each unused branch before its phase.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2026-12-30 09:44 Australia/Sydney

- Date: 2026-12-30 09:45 Australia/Sydney
- Recorded by: Codex
- Deviation: Limit delivery to R12, R10 and R9.
- Reason: The owner removed infrastructure work from this pass.
- Impact: Removed the two unused local branches at their unchanged base. No changes to the first three units.
- Remedy: Verified. No deployment or infrastructure changes.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2026-12-30 09:45 Australia/Sydney
