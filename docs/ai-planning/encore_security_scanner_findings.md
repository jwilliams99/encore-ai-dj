Created: 2026-12-31 16:21 Australia/Sydney\
Completed: Not completed\
Approved by: Jason Williams\
Approved date: 2026-12-31 16:27 Australia/Sydney\
Mirrors: None

# Security checks for local brand scripts and synthetic examples

## Pre-implementation gates

### Prior art and reuse check

Checked `main` at `ba46401`. The brand generator reads the outline masters and parses generated fragments. The verifier reads SVG and Android XML and already uses Pillow. Both are local Python tools. No safe XML helper or Python dependency manifest exists in the inspected tree. Use [defusedxml](https://pypi.org/project/defusedxml/) with document type declarations forbidden. Keep the renderer and artwork unchanged. Run the tests against temporary copies of the brand directory.

The logger masks credentials by key and token shape. The conversational DJ filters distinctive prompt markers. Room tests compare the stored key against the original and its hash. Preserve these assertions with synthetic values generated during tests. Refer to the variable by name in the site instructions. The existing Gitleaks and Semgrep scans provide the failing checks for static examples. Cross-surface checks covered shared contracts, API, UI, site, scripts and CI. No worker or runtime dependency is required.

The approved extension reuses the local scanner script, npm scripts, Git hooks and Node guards in `tools/guards/`. The old `scan:secrets` catches errors and succeeds. Neither the local hooks nor the shared check command enforce Python checks. Share one local check command across commits and pushes. Use an isolated Python environment for the three brand scripts. Check the scanner exit codes in a disposable Git index without any live inputs.

The repository has an npm workspace lockfile and two pinned requirements files under `brand/`. It has no version update configuration. Reuse the Node guard pattern and YAML reader from `tools/guards/compose.test.mjs` to check the public Dependabot configuration for both ecosystems.

### Threat model

Treat local XML inputs as untrusted at the parser boundary. Reject document type declarations and entity processing before writing derived files. Verify both scripts with harmless declarations in temporary fixtures, plus normal assets. This does not make arbitrary SVG safe to render. Keep the existing trust boundary for reviewed master paths and native renderers. Never print scanner matches or store credentials in source. Do not change runtime authentication, grants, application data, cloud resources, CI settings, detection rules or Git history. Report full-history and current-file results separately under [#291](https://github.com/jwilliams99/encore-ai-dj/issues/291).

The local checks follow the secrets and dependency controls in `SECURITY_BY_DEFAULT.md`. Run `scripts/test-tracked-secrets.sh` from a checkout with `origin/main` fetched. It scans the full Git index and changed files offline in temporary read-only Docker mounts. The separate history check still applies. The logger generates database URLs with random passwords on a reserved domain and checks the exact redacted output. No test contacts that domain.

The quality tools read the working tree. A local correction could hide a broken staged version. Before invoking those tools, the commit hook must reject a difference between tracked files and the Git index or a failure to compare them. It must leave the index, local edits and untracked files alone.

The hooks execute project code and pinned development tools in a trusted checkout. Keep scanner containers offline with read-only copies of tracked files. Never send candidate credentials for verification. Fail on a missing scanner, a non-zero scanner exit, a missing comparison base or a broken Python check. The checks require local Docker and Python tooling. Install only the declared tool versions in an isolated environment. Keep remote CI disabled.

Dependabot will propose dependency updates against the default branch. Treat version changes as untrusted until reviewed. Keep automatic merging off and require the same verification as other changes. Wait seven days before routine version proposals to reduce exposure to newly published packages. Check audits daily and raise urgent fixes manually while automated security fixes are disabled. Apply critical fixes within 72 hours and high fixes within seven days. This adds no secrets or repository permissions and makes no changes to GitHub security or CI settings.

### Baseline at ba46401

- Semgrep 1.159.0 ran 612 rules on 482 files. Four errors cover the logger fixture and the three local XML reads. Eight warnings, one informational result and one lexical diagnostic are separate.
- Gitleaks 8.30.1 reported eight current matches and eleven in the 533-commit history. The historical locations match the redacted register. No live credential was established. Replacing present examples leaves the historical results in place.
- The existing asset verifier passed in an isolated environment. The package audit reported no published vulnerabilities for defusedxml 0.7.1 and one [moderate ImageMath advisory](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9) for Pillow 13.0.0. The verifier uses Pillow for image dimensions, formats and icon sizes and does not invoke ImageMath.

### Historical scan decision

Jason Williams approved this decision on 31 December 2026 at 16:27 Australia/Sydney. He owns it through 7 January 2027 (Australia/Sydney) for S1 and F1.1 only. It covers the eleven historical matches below. Current files and new commits must be clean. Keep full scans enabled and compare the commit, path, line and rule for each result. A different location, evidence of actual credential exposure or expiry blocks publication. This decision changes no scanner configuration and covers no other failed or unavailable check.

| Commit         | File                                        | Line          | Rule            | Reason                 |
| -------------- | ------------------------------------------- | ------------- | --------------- | ---------------------- |
| `8f34ced10870` | `site/README.md`                            | 37            | generic-api-key | Documentation example  |
| `92fc463b23db` | `site/README.md`                            | 37            | generic-api-key | Documentation example  |
| `f9fea93ef5ec` | `site/README.md`                            | 36            | generic-api-key | Documentation example  |
| `ce386827dd5a` | `api/src/logging/logger.test.ts`            | 89            | generic-api-key | Redaction fixture      |
| `ce386827dd5a` | `api/src/logging/logger.test.ts`            | 130           | jwt             | Redaction fixture      |
| `2efbb3ca989a` | `api/src/dj/dj.test.ts`                     | 669           | generic-api-key | Prompt disclosure test |
| `9cd96ad75a2a` | `api/src/repositories/repositories.test.ts` | 430, 432      | generic-api-key | Room test keys         |
| `4e95819e71c4` | `api/src/repositories/repositories.test.ts` | 414, 415, 424 | generic-api-key | Room test keys         |

The [redacted triage](https://github.com/jwilliams99/encore-ai-dj/issues/291#issuecomment-8242303566) found synthetic fixtures and an example with no usable value. There is no identified live credential to rotate. Keep the issue open for historical verification.

## Phase 1 — S1 · Source findings

Status: 🟡 In Progress

- Step: S1 — `plan/security/phase-1-S1-scanner-findings`\
  Status: ⏳ In Progress\
  Implementation action: Harden the brand XML and SVG readers, replace credential-shaped examples and restore the missing README separator inherited from #392. Enforce secret scanning and the brand quality and regression checks in the local hooks and shared command. Configure Dependabot version updates for the npm workspace and brand Python tools. Keep the scope separate from MI.\
  Verification action: Demonstrate failing script tests and baseline scans, then run the brand checks, logger, DJ and room tests, both secret scanners, Semgrep, dependency audits and `npm run check` with isolated PostgreSQL. Verify no generated asset or production code changed. Prove failure propagation, staged input isolation and a successful local hook. Run Black, isort, Ruff and mypy against the brand scripts. Test the manifest locations and daily schedule. Verify live update activity separately after merge.\
  Evidence: [PR #395](https://github.com/jwilliams99/encore-ai-dj/pull/395) is open for review. Initial verification covers `cd18abe`. The approved extension addresses the local checks from the [first review](https://github.com/jwilliams99/encore-ai-dj/pull/395#pullrequestreview-6570863948). The changed head needs fresh review. Remote CI remains disabled. The [PR #395 exception](../../README.md#temporary-exception-for-pr-395) applies only to unavailable remote checks through 7 January 2027 Australia/Sydney.

**Merge boundary** — One security PR. Publication requires passing checks or an explicitly documented decision for the exact inherited results. Review and owner approval remain separate. No deployment.

### Local verification on 31 December 2026

- `0cf0c7b` reproduced the three unsafe XML reads. At `2555e63` both test methods and the asset verifier passed. The generator ran only on a temporary copy with a harmless declaration. No artwork changed and the native rendering tools were not exercised.
- `cf17519` reproduced eight Gitleaks matches in the index. `ca5018a` cleared them. The offline TruffleHog scan then identified four database examples in the logging test, identical to the base scan of that file. `cbe2736` reproduced the four matches. `cd18abe` cleared them. All 71 focused tests passed.
- At `cd18abe`, `npm run check` passed 785 tests with zero skipped, 0.97% duplicated lines and both builds using isolated PostgreSQL. No browser behaviour changed.
- Gitleaks found zero in the index and branch commits. The full scan returned 11 matches, identical by commit, file, line and rule to the register. TruffleHog found none in changed files with verification off. No scanner rules changed.
- Semgrep reported zero errors, eight inherited warnings and one inherited informational finding. A scanner pattern lexical diagnostic persisted. npm audit reported two moderate advisories. The pinned Python audit confirmed the Pillow advisory above and no defusedxml advisory.

### Local enforcement

At `d7f7f92` the two new guards failed. A simulated scanner exit of 42 returned success from npm and the pre-commit hook was missing. Both guards passed after wiring the hook and shared command. They exercise both scanners with an isolated index, a file containing a space, an unstaged edit and an untracked local settings file. The brand checks passed Black, isort, Ruff, mypy, the XML tests and the original verifier. The pinned development dependency audit reported only the existing Pillow advisory. At `23efb5d` both full runs stopped with 786 of 787 tests passing. The existing gate test looked only for a direct lint command. The updated test requires the shared local command first, verifies both lint and secret scanning inside it and still requires duplication scanning in the full command. The final push check and review status belong on the PR.

### Review remediation on 2 January 2027

The [review of `4d57099`](https://github.com/jwilliams99/encore-ai-dj/pull/395#issuecomment-8247236141) identified a missing README separator after the merge of `main`. At that head `npm run format:check` failed on the root README. Preserve both plans and separate their headings. Restore the generator options and key handling notes for [#400](https://github.com/jwilliams99/encore-ai-dj/issues/400) without a credential example. Document the existing pre-commit hook and remove the unused stand-alone scanner stub. Check the generator in dry-run mode only. Record the exact new head, local checks, scans and fresh independent review on the PR.

### Second review on 2 January 2027

The [review of `68e5a6a`](https://github.com/jwilliams99/encore-ai-dj/pull/395#issuecomment-8295803257) confirmed the original findings were resolved. The new Dependabot guard failed at `68160db` on a missing file. It passed at `cced04d` for the root npm workspace and brand Python requirements. Semgrep then flagged two missing cooldowns at `11a58f7`. The guard at `4004e81` failed on the missing setting. Require an explicit seven-day cooldown for both ecosystems and rerun the scans. Live version checks depend on the configuration reaching the default branch.

The real hook accepted an incorrectly staged README at `a47ec7f` when the working copy alone had the missing separator. Test the hook in a disposable repository with the actual formatter, verify rejection preserves both versions and verify success after staging the correction. The guard affects commits with unstaged tracked changes. It never stages, resets or stashes files.

### Third review on 2 January 2027

The [review of `356dea4`](https://github.com/jwilliams99/encore-ai-dj/pull/395#issuecomment-8296237629) identified missing tests for comparison errors and untracked file preservation. The original mismatch test did not cover these requirements. In a retrospective run against the hook at `a47ec7f`, the new test showed that a failed Git comparison did not stop the commit. At `db7e1ea` the hook already stopped the commit but reported an ordinary difference and lost the Git error status. Report the comparison failure separately and return the original status. Check that the index, working copy and untracked file survive both rejection paths.

## Deviations

- Date: 2026-12-31 16:53 Australia/Sydney
- Recorded by: Codex S1 implementer
- Deviation: Extend S1 on [PR #395](https://github.com/jwilliams99/encore-ai-dj/pull/395) to include the shared local command, pre-commit hook, pinned Python development tools and brand quality fixes.
- Reason: [The supplementary checks](https://github.com/jwilliams99/encore-ai-dj/pull/395#issuecomment-8245744988) found inherited and new Python failures. The local command could return success after a scanner failure.
- Impact: Local setup, scripts and tests in this repository only. No workflow, remote settings, runtime, artwork, release or historical exception changes.
- Remedy: Add red-first regression tests and enforce the local checks. Maintain the separate remote blocker.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2026-12-31 16:53 Australia/Sydney

- Date: 2027-01-02 12:12 Australia/Sydney
- Recorded by: Codex S1 implementer
- Deviation: Apply a dated exception only to unavailable remote checks for [PR #395](https://github.com/jwilliams99/encore-ai-dj/pull/395). Jason Williams owns it through 7 January 2027 (Australia/Sydney).
- Reason: The owner directed that CI remain disabled. Remote verification is unavailable.
- Impact: S1 only. The historical match decision is separate. No local failures, new findings, other PRs, workflow changes, merge or deployment are covered.
- Remedy: Run and record the full local suite and security checks on the exact head. Keep independent review and subsequent owner merge approval mandatory. If the exception expires before merge, the outstanding remote checks block again.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2027-01-02 12:12 Australia/Sydney

- Date: 2027-01-02 12:28 Australia/Sydney
- Recorded by: Codex S1 implementer
- Deviation: Add a tested Dependabot configuration to S1 for the root npm workspace and Python dependencies in `brand/`.
- Reason: The project has no automated version update configuration for the new Python dependency surface or the existing npm workspace.
- Impact: GitHub can open version update PRs after the configuration reaches the default branch. No CI, GitHub settings, automatic merge or deployment changes.
- Remedy: Check both ecosystems every day. Apply critical fixes within 72 hours and high fixes within seven days. Use the normal review and merge process.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2027-01-02 12:28 Australia/Sydney
