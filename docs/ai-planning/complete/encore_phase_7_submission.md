# 🎵 Encore phase 7 take-home rubric completion and final submission plan

Created: 2026-12-18 16:10 Australia/Sydney
Completed: Not completed
Approved by: Pending — explicit human approval required
Approved date: Pending
Mirrors: None

This document breaks Phase 7 of [`encore.md`](encore.md) into bounded merge units,
acceptance criteria and required validation. It is **preparation only** and does not
authorise implementation. Where this document and the parent plan differ, the parent plan
is authoritative until the deviation process reconciles them.

## 🔵 Phase status

🔵 Not Started

Phase 7 follows the merged completion of Phase 6 ([`encore_phase_6_aws_terraform.md`](encore_phase_6_aws_terraform.md)).
It is prepared here for review and explicit human approval; no Phase 7 implementation may begin until this plan
is approved with its pre-implementation gates confirmed.

## 🎯 Outcome

Complete, flawless fulfillment of every explicit requirement in the take-home assignment brief:

- **Monotonic Latency Measurement**: Accurate, reproducible benchmarking of the slowest API call (OpenRouter
  conversational LLM roundtrip), with p50, p95, and max response times measured via `performance.now()` and documented in `README.md`.
- **1/5/20-Day Enhancement Roadmap**: Explicit section in `README.md` detailing concrete engineering plans for 1, 5,
  and 20 additional development days (drawing from the private handoff roadmap).
- **High-Level Architecture & AI Brief**: Architecture diagram and comprehensive briefing on AI prompt engineering,
  guardrails, evidence citation, and deterministic fallback mechanics.
- **Demo Assets & Submission Readiness**: Verified screenshots, demo video link, and clean public repository packaging.

## 📦 Scope and non-goals

**In scope (Phase 7):**

- Latency instrumentation in `api/src/` with `Server-Timing` response headers.
- Benchmark script `scripts/measure-latency.mjs` executing representative batches and calculating percentiles.
- Complete documentation updates across `README.md`.
- Verification of public repository access, reviewer instructions, and demo assets.
- Interview playbook document (`docs/interview/encore-interview-playbook.md`) consolidating the agentic development
  process, architecture, design-decision defences, trade-offs and the AWS solution for interview presentation;
  owner-directed and authored ahead of Phase 7 approval as documentation-only preparation (no product code).

**Out of scope:**

- Additional feature development beyond brief requirements.

## 📜 Preserved contracts and invariants

- Factual claims in `README.md` must be grounded in direct measurement output.
- Australian/UK English maintained throughout.
- Zero secrets or internal machine paths committed.

## 🧩 Merge units

Execution order: **MU1 → MU2 → MU3**.

### 📝 ⏱️ MU1 · Monotonic latency instrumentation & benchmarking

- **Status:** 📝 Pending Approval
- **Scope:** Add monotonic clock timers around OpenRouter LLM roundtrips; implement `scripts/measure-latency.mjs`;
  run sample batches to record p50, p95, and maximum observed latencies in milliseconds.
- **Acceptance criteria:** Benchmark script executes cleanly and outputs reproducible latency percentiles.
- **Required validation:** Script execution and output verification.

### 📝 📖 MU2 · README rubric completion (Roadmap, architecture, timing)

- **Status:** 📝 Pending Approval
- **Scope:** Update `README.md` to include:
  1. Measured slowest API call and exact measurement methodology.
  2. Dedicated `## Future Enhancements (1 / 5 / 20 Days)` section.
  3. ASCII architecture diagram illustrating ECS Fargate, PostgreSQL, and provider boundaries.
  4. Brief on AI implementation and guardrails.
  5. Evaluator Demo Mode instructions.
- **Acceptance criteria:** `README.md` checks every box of the take-home assignment brief.
- **Required validation:** `npm run format:check`.

### 📝 🎬 MU3 · Demo assets & final submission verification

- **Status:** 📝 Pending Approval
- **Scope:** Add demo walkthrough screenshots or link; run full clean check (`npm run check` and `npm run test:e2e`);
  record completion in master plan.
- **Acceptance criteria:** All tests green, build clean, zero audit vulnerabilities, repository submission-ready.
- **Required validation:** `npm run check`, `npm run test:e2e`.

## 📊 Verification matrix

| Evidence required                                 | Merge unit | Current state       |
| ------------------------------------------------- | ---------- | ------------------- |
| Measured slowest API response with data in README | MU1, MU2   | 📝 Pending Approval |
| 1/5/20-day roadmap in README                      | MU2        | 📝 Pending Approval |
| Architecture diagram in README                    | MU2        | 📝 Pending Approval |
| Demo assets and clean verification suite          | MU3        | 📝 Pending Approval |

## ⚠️ Risks and unresolved decisions

- None.

## 📝 Deviations

### Interview playbook document produced before Phase 7 approval

- Date: 2026-12-19 Australia/Sydney
- Recorded by: Oz agent (Warp)
- Deviation: `docs/interview/encore-interview-playbook.md` was authored and linked to this phase before Phase 7
  approval, as a documentation-only deliverable. No product code, latency instrumentation or README rubric work
  (MU1–MU3) has begun.
- Reason: Jason Williams directed the interview playbook document in conversation on 19 December 2026 and tied it
  to Phase 7.
- Impact: `docs/interview/` tree and the `docs/README.md` index only; MU1–MU3 scope and statuses are unchanged.
- Requires approval: yes
- Approved by: Pending
- Approved date: Pending
