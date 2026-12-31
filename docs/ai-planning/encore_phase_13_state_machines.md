Created: 2026-12-28 Australia/Sydney\
Completed: Not completed\
Approved by: Jason Williams\
Approved date: 2026-12-30 Australia/Sydney\
Mirrors: None

# Encore phase 13 · Make the app's state machines explicit

## Outcome

Every state machine in Encore that is currently implicit gets one explicit home. Its state lives in one value, each event is named, and every allowed move between states sits in a single function with a test for each transition. The machines come from the inventory taken on `main` at `3411483` (28 December 2026).

Today these machines live in clusters of booleans, refs, maps, timers and nullable fields, and each caller decides the next state for itself. That is where recent regressions came from: issue #329 (a waiting suggestion that survived a DJ switch), issue #321 (the DJ seed edit race) and the "failed Next must not record a skip" guard. Remediation should make impossible states unrepresentable, and make the next change to each flow land in one place.

## Owner decisions

- 2026-12-28 (in chat): plan the remediation of every implicit state machine found, in priority order.
- 2026-12-30 (in chat): plan approved; start MU1. The MU3 behaviour change (the invitation held on the server during sign-in) is decided when MU3 starts, not now.
- 2026-12-30 (in chat): the owner merged PR #370 (MU1); MU2 starts next, in the execution order below.
- 2026-12-31 (in chat): remove the dead browser-speech announcement code in its own PR, outside the merge units: the banner MU1 found unreachable, its state and styles, `ui/app/announcements.ts` and its tests, the six `cancelAnnouncement` calls and the e2e speech mock. No behaviour change.
- 2026-12-30 (in chat): MU3 includes the behaviour change: the invitation is held with the pending OAuth state on the server during Spotify sign-in and re-validated at the callback. MU3 starts after PR #375 merges.
- 2026-12-30 (in chat): Jason Williams authorised the fixes for the blockers on PR #375. He accepted the wording difference on #370 only and left its listening check open. He allowed an exception for unavailable remote checks on #375 only, owned by Jason Williams until 6 January 2027, with local results documented. No failed check or merge is approved by these decisions.

- 2026-12-31 (in chat): Jason Williams authorised the #383 remediation, accepted the original test-order deviation (item 6), allowed the time-limited exception for unavailable remote checks and approved enforcing the existing session token tag length. See the dated amendments below. Merge approval remains separate.
- 2026-12-31 14:35 Australia/Sydney (in chat): Jason Williams directed that MU3 be marked complete after the merge of #383 and approved MU4 (song-end detection) for implementation.

## Phase status

🟡 In Progress

## Principles (apply to every merge unit)

- **One module per machine.** A discriminated-union `State`, a union of named `Event`s, and a pure `transition(state, event)` that returns the next state. Side effects (network calls, audio, timers, telemetry) stay in the caller, which reacts to the new state.
- **Invalid moves are explicit.** `transition` returns `{ state, rejected?: { reason: 'invalid' | 'stale'; event } }` (global rule `IMPLICIT_STATE_MACHINES.md`). An event that does not apply leaves the state unchanged with `reason: 'invalid'`; a result from a superseded request or generation is `reason: 'stale'`. The caller logs rejections at trace level; the pure function never logs, and never applies an event in part. In a React reducer, the last rejection is kept in state.
- **Behaviour-preserving by default.** Each unit first adds characterisation tests that pin down today's behaviour and pass against the old code. It then adds the transition-table tests, red-first, because the module does not exist yet. Only then is the code moved over. Any behaviour change, including bug fixes found on the way, is named in the PR body and recorded below as a deviation.
- **Exhaustive tests.** Each module's test file walks the full table: every state against every event, with the expected next state or "no change".
- **No new storage.** State that is in memory today stays in memory. Moving any of it to PostgreSQL or Redis is out of scope.
- **Telemetry unchanged.** Every event recorded today is still recorded, with the same fields.
- **Constants** follow AGENTS.md: shared limits and timings live in `shared/src/index.ts`.

## Out of scope

- Persisting in-memory server state (pending suggestions, presence, pick batches) across restarts.
- New features. The mobile guest flow and joining without Spotify are tracked separately. MU3 only makes the existing admission flow explicit and keeps it alive when Spotify returns the guest in a new tab of the same browser.
- Changing which machines exist. Merging overlapping machines is in scope only where a unit says so (MU1 and MU4).

## Pre-implementation gates

### Prior-art and reuse check

Checked against `main` at `e6a42b7` on 30 December 2026:

- **No state-machine pattern exists yet.** No module in `ui/app`, `api/src` or `shared/src` has a `transition` function or a `useReducer`. MU1 introduces the pattern; later units copy its shape (a `State` union, an `Event` union, `transition(state, event)` returning `{ state, rejected? }`, and a table test). This is the global rule's required shape, so it isn't a new local invention.
- **Reused, not replaced:**
  - `ui/app/transport.ts`: `togglePauseResume`, `applyTransportVolume`, `emitPlaybackEvent` and `createDebouncedEmitter` stay as the side-effect helpers that MU1's caller runs.
  - `ui/app/external.ts`: `externalControl` keeps its snapshot comparison; MU1 only changes where the expected command comes from.
  - `ui/app/completion.ts` and `continuity.ts` (MU4), `api/src/dj/picks.ts` (MU5), `api/src/dj/song-packages.ts` (MU6), `api/src/chat.ts` (MU7), `api/src/auth.ts` (MU3, MU8) and the repositories (MU9): each machine moves into a module beside the code it serves, and the existing tests are kept as characterisation tests.
  - Shared limits and timings stay in `shared/src/index.ts`; no unit inlines a new one.
- **MU3 remediation:** extend the existing admission transition and synchronous dispatch in `ui/app/use-machine.ts`. Reuse the pending OAuth record, the API clock and the repository transaction. The existing fixed failure marker alone cannot identify a matching sign-in. Use a separate random UUID for correlation only.
- **New abstractions:** one module per machine, as listed in each unit. Each replaces scattered flags, so the net number of places that decide a stage goes down.
- **Cross-surface equivalents checked:** yes. MU9 unifies the UI's `spotifyLimitUntil` with `api/src/providers/rate-limit.ts` in `shared`; the other machines live on one side only.

### Threat model

- **MU1, MU2, MU4, MU5, MU6, MU7, MU10: n/a.** These move in-memory state into explicit modules without changing what is stored, sent or authorised. Checked: no change to authentication, authorisation, user data, external surfaces, secrets, infrastructure or dependencies. Telemetry fields are unchanged (Principles).
- **MU3 and MU8 touch sign-in:**
  - **Assets:** the OAuth `state` value, session cookies, encrypted Spotify tokens, and invitation tokens.
  - **Trust boundary:** the Spotify OAuth round trip (browser → Spotify → `/api/auth/spotify/callback`).
  - **New surface (MU3):** an invitation token held with the pending OAuth state on the server, in memory, for the state's existing 10-minute lifetime. The page sends it in the JSON body of a same-origin background request to the sign-in start, which answers with the Spotify address for the page to navigate to; a malformed invitation is held only as the fact that it was invalid (amended 31 December 2026; see Deviations).
  - **Mitigations:** the invitation is re-validated at the callback (revoked, expired or replaced invitations are refused exactly as today); the OAuth state stays single-use with its current lifetime and cap, and its cookie binding to the browser that started sign-in is unchanged; the post-based start accepts only trusted origins and answers with `Cache-Control: no-store`; the content security policy (including `form-action 'self'`) is unchanged; a guest's membership is recorded only while the room is open and the invitation is still valid, in one step that checks the clock after locking the open room and the unrevoked invitation; the invitation token is never written to cookies, URLs or logs; the callback redirect carries only the room id, which grants nothing on its own (room access still needs membership), or a fixed `invalid` or `failed` marker. On failure the fragment carries a random attempt ID from the sign-in start, independent of the invitation and OAuth state. It grants no access. Only a matching pending attempt can retry its own invitation. An unrelated failure cannot displace an admitted room. The page requests that room by ID and the API checks the current session and live membership. Without an admitted room or a matching attempt, the guest must reopen the link. The page prevents repeat starts through provider navigation. Session and token storage (hashed keys, AES-256-GCM) is unchanged and its tests still pass.
  - **Session tokens (MU3 amendment):** reuse the existing token repository and Node.js AES-256-GCM implementation. Require the full 16-byte authentication tag on decryption. Malformed encrypted records must fail closed without logging credentials.
  - **Out of scope:** joining without Spotify, changing cookie attributes or changing the encryption algorithm, keys or storage format.
- **MU9:** reads stored stages through single functions without changing the schema or what is stored; data is still kept forever with soft deletes.

## Deviations

- Date: 2026-12-30 10:05 Australia/Sydney
  - Recorded by: implementer (Claude Opus)
  - Deviation: MU1 uses five phases (`idle | choosing | loading | playing | paused`), not the eight in P13.1. `stopped` and `finished` are folded into `idle`, because the UI treats all three the same (global rule: merge stages the UI treats identically). `announcing` is dropped: `isAnnouncing` has never been set true since `abed92d` (26 December 2026), so the stage can't be reached. The "Stop during announcing" verification case doesn't apply. `playbackGeneration` (`page.tsx:371`), which the plan didn't name, is folded in as the playback request counter.
  - Reason: an unreachable or indistinguishable stage would be an invented state, not a modelled one.
  - Impact: MU1 only. Acceptance criteria are unchanged.
  - Remedy: n/a
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a
- Date: 2026-12-30 12:10 Australia/Sydney
  - Recorded by: implementer (Claude Opus)
  - Deviation: two changes, both from the independent review of PR #370. (1) Bug fix, a behaviour change: a pause or resume result that arrives after Stop and a new start used to pause or resume the new song (issue #371; the old code did the same). The `toggled` event now carries the playback request and is rejected as stale. (2) P13.1's wording now matches what was built: no `useReducer` (the machine runs through `use-machine.ts`), both counters carried on the state, and "Stop while the DJ chooses" in place of "Stop during announcing" (issue #372).
  - Reason: the review found the race and the stale wording before MU2 copies the pattern.
  - Impact: MU1 only. Acceptance criteria are unchanged.
  - Remedy: Verified by the red test in the PR and the full gates.
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a
- Date: 2026-12-30 12:20 Australia/Sydney
  - Recorded by: implementer (Claude Opus)
  - Deviation: MU2 uses two phases (`none | offered`), not `none | offered | queued`. Whether the suggestion waits in Coming up stays a fact read from the room's queue, which is already stored in PostgreSQL, and is carried on the events that need it (`replace`, `play`, `switchDj`). There is no `queue` event: queueing the suggestion doesn't change its state, and the queue route only asks whether a song is the waiting suggestion. There is no `expire` event either: expiry is computed from the clock (global rule: time-based stages are never stored), so every event treats an expired suggestion as none, and the map is still pruned on each party request. A `close` event, which the plan didn't name, covers closing the room.
  - Reason: an in-memory `queued` flag would copy the queue and could drift from it: a queued suggestion removed from Coming up, removed by a mute, or already queued before it was suggested. Today's code reads the queue each time, so reading it keeps behaviour identical.
  - Impact: MU2 only. Acceptance criteria are unchanged.
  - Remedy: n/a
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a
- Date: 2026-12-30 14:20 Australia/Sydney
  - Recorded by: Codex
  - Deviation: correction to the preceding MU2 entry (#381). Its 12:20 timestamp is unreliable. The entry already appears in `7ad8a9c`, authored at 11:42:22 and committed at 11:49:14 on 30 December 2026 Australia/Sydney. The exact decision time is unknown.
  - Reason: Git establishes the order before characterisation and implementation.
  - Impact: MU2 audit record only.
  - Remedy: retain the original entry and use the commit order.
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a
- Date: 2026-12-30 14:20 Australia/Sydney
  - Recorded by: Codex
  - Deviation: correct attribution during overlapping requests (#378, #379). Identify each offer independently of its song and each request from before selection through the pitch. A switch withdraws the old offer while its queue check settles. Reject obsolete work without attributing a play, ignoring a later offer or preparing a stale announcement. Return a conflict for a superseded recommendation. Keep the expiry-aware implicit queue origin even when a late offer arrives after pruning (#376).
  - Reason: the reviews on #375 reproduced false acceptances, incorrect ignores and old offers surviving a switch or close. An expired suggestion must not supply a missing origin.
  - Impact: P13.2, in-memory state and overlapping responses only. Event fields, storage, access checks and trust boundaries stay the same. Reuse the existing transition, trace, clock, capacity and queue lookup. Test the real card fields, explicit origin precedence, expiry and controlled interleavings.
  - Remedy: red-first transition and API tests, full local checks, browser tests and independent re-review.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (blocker remediation in chat)
  - Re-approved date: 2026-12-30 Australia/Sydney (recorded at 14:20, exact approval time unavailable)
- Date: 2026-12-30 14:20 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Jason Williams accepted the wording of his earlier #370 comment for MU1 only (#380). He left the manual listen open. He also authorised the time-limited PR #375 exception in the README (#382).
  - Reason: the MU1 record overstated approval evidence and the remote workflow is disabled.
  - Impact: P13.1 historical wording and P13.2 unavailable remote checks only.
  - Remedy: keep the listening requirement open, report local checks separately and keep all failures visible.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (in chat)
  - Re-approved date: 2026-12-30 Australia/Sydney (recorded at 14:20, exact approval time unavailable)

- Date: 2026-12-30 14:46 Australia/Sydney
  - Recorded by: Codex
  - Deviation: extend the existing #378 and #379 corrections back to entry into the API. Protect plays and implicit queue origins from later offers. Reject superseded room lookups and failed selections with 409. Retire work when the owner’s room limit archives a room, using the IDs from the existing repository operation.
  - Reason: the [independent review of `9b41a45`](https://github.com/jwilliams99/encore-ai-dj/pull/375#issuecomment-8208994277) found earlier waits and a second closure path that the first fix missed.
  - Impact: P13.2 only. Both room repositories notify the API of committed quota closures. No change to persistent storage, permissions, quota rules or telemetry fields. Explicit queue origins retain priority.
  - Remedy: test held room reads, failed picks, queue writes and quota changes before implementation. Keep both issues open for independent verification after the next push.
  - Requires re-approval: no (within the owner’s existing remediation approval)
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 Australia/Sydney
  - Recorded by: implementer (Claude Opus)
  - Deviation: MU3 scope and wording. (1) The invitation survives a return from Spotify in a new tab of the same browser, not in a different browser. The callback only accepts the browser holding the OAuth state cookie, which is the login-CSRF protection, so a different browser fails sign-in today and still will; MU3 doesn't weaken it. (2) While a guest holds an invitation and is signed out, "Continue with Spotify" sends it to the server in a same-origin request body, so the token stays out of URLs and logs (superseded in detail by the remediation entry below). One e2e line changes from the sign-in link to that button. (3) The admission machine keeps its state in one sessionStorage key behind `ui/app/admission.ts`, replacing the two keys, and its async results carry the invitation they were for, so a result for an older invitation is rejected as stale. (4) One server function admits a guest with an invitation, used by both the party route and the callback.
  - Reason: found while checking the threat model against `api/src/auth.ts` before implementation; (3) applies the PR #375 lesson on async results.
  - Impact: MU3 only. The validation boundary now says "a new tab of the same browser".
  - Remedy: n/a
  - Requires re-approval: no (narrower than the owner's approved behaviour change)
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 Australia/Sydney
  - Recorded by: implementer (Claude Opus)
  - Deviation: remediation of the Codex review of PR #383. (1) The invited sign-in start is a background request answered with the Spotify address, replacing the form post, whose cross-origin redirect `form-action 'self'` blocked in Chromium; the content security policy is unchanged. (2) A malformed posted invitation is held as invalid, so a new tab shows the invalid-invitation message instead of opening the account's own room. (3) `recordGuestMembership` records a guest only while the invitation is valid, in one transaction locked against revocation, so a late sign-in with a replaced invitation can't undo a newer admission; the party route uses it too. (4) The page applies admission results only when the machine accepts them, records a guest's lost room, and allows signing in again from `signing-in`. (5) The e2e Spotify mock moves to a second origin for every sign-in. (6) The first new-tab e2e scenario was added with the implementation (`67cbdd4`) rather than in a red commit; this needs the owner's acceptance. Every remediation test was red first (`d18484b`). Second Codex re-review, also red first (`51b710e`): (7) an admitted guest whose session ended signs in by the ordinary link and keeps the room, rechecked on open, instead of posting an empty invite; (8) a failed server admission returns `/?invite=failed` and a new `unavailable` admission phase, so a new tab shows a message and never opens the account's own room, while a tab that kept the invite joins with it; (9) `recordGuestMembership` also locks the open room, so closing the room can't race an admission; (10) one sign-in start at a time, with retry after a failure; (11) the page records a guest's loss before clearing the room and ignores a rejected loss; (12) the e2e Spotify-return helper is bounded by a timeout.
  - Reason: independent review findings (Codex, Spec 1–2, Standards 1–2 and 4; Sonnet #384–#386).
  - Impact: MU3 only. No schema change; one repository method added; the start contract changes only for the new invite path.
  - Remedy: red-first regressions, full check and e2e, fresh independent re-review.
  - Requires re-approval: yes, for item (6) only
  - Re-approved by: pending
  - Re-approved date: pending
  - **Resolution of item (6):** the pending fields above describe the original review. Jason Williams accepted the deviation for PR #383 only on 31 December 2026 at 13:26 Australia/Sydney. See the 13:26 entry below.

- Date: 2026-12-31 13:25 Australia/Sydney
  - Recorded by: Codex
  - Deviation: correct guest admission after the [review of 80ad21b](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8241683583). A failed callback may retry only the invitation from that sign-in attempt. Keep sign-in busy until navigation ends. Recheck invitation expiry after both locks. Support reopening the invitation in the same tab (#390) and correct the clock and test cleanup (#391, #389).
  - Reason: a second tab could join the wrong party, a second click could replace the state cookie and a lock wait could outlast an invitation.
  - Impact: P13.3 only. Extend the invite start response and failed return with a random attempt identifier. Keep the existing session, invitation and access rules. No schema change or new credential.
  - Remedy: add failing regressions, run both suites and request independent review. The historical item (6) above remains a separate decision.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (request to fix the review findings in chat)
  - Re-approved date: 2026-12-31 13:25 Australia/Sydney (recorded time)

- Date: 2026-12-31 13:26 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Jason Williams accepted item (6) above for PR #383 only. The original new-tab browser test first appeared with its implementation in `67cbdd4`.
  - Reason: record the owner's decision without rewriting the test history.
  - Impact: P13.3 test order for that one scenario only. No exception for security checks or approval to merge.
  - Remedy: owner acceptance in chat. Keep new regression tests red first.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (in chat)
  - Re-approved date: 2026-12-31 13:26 Australia/Sydney

- Date: 2026-12-31 13:31 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Jason Williams authorised a temporary exception for unavailable remote checks on #383 only, owned by Jason Williams until 6 January 2027.
  - Reason: GitHub reports the CI workflow as manually disabled.
  - Impact: remote availability for P13.3 only. Any failed check still blocks merge. No workflow or repository setting changes.
  - Remedy: record the exception in the README, run local security scans and both suites, and publish the results against the reviewed commit.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (in chat)
  - Re-approved date: 2026-12-31 13:31 Australia/Sydney

- Date: 2026-12-31 13:38 Australia/Sydney
  - Recorded by: Codex
  - Deviation: include the existing session token authentication tag length in P13.3. Require the full 16 bytes already written by `encryptToken` when calling the Node.js decryption API.
  - Reason: the local Semgrep scan of #383 flagged the missing length in `api/src/repositories/session-repository.ts`, which was unchanged from `d30889d`.
  - Impact: #383 only. Keep the existing AES-256-GCM algorithm, key derivation, payload format, legacy plaintext handling, cookies and database schema.
  - Remedy: test a short tag on the project’s Node 24 runtime, require the full length and repeat the security and verification checks.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams (in chat)
  - Re-approved date: 2026-12-31 13:38 Australia/Sydney

- Date: 2026-12-31 14:03 Australia/Sydney
  - Recorded by: Codex
  - Deviation: clarify the browser test changes in `ac4ae45` following the [review of `a24cd70`](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242451616). In `bc4b519`, `checkProviderHandover` aborted the provider request and reloaded. In `ac4ae45` it fulfilled that request with a mock page and used Back. The matching-tab case in `checkFailedReturn` also began following the normal provider redirect.
  - Reason: reloading after an abort failed with `net::ERR_FAILED`. Navigating the same tab immediately after another abort raced Chromium’s error page.
  - Impact: P13.3 test setup and recovery path only. The original second click during navigation and the assertion that only one POST was sent stayed in place.
  - Remedy: exercise Back from a loaded page. Confirm successful retry remains available and the matching return still reaches the room.
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 14:03 Australia/Sydney
  - Recorded by: Codex
  - Deviation: reject a failed return as stale when the tab already has an admitted room ([#394](https://github.com/jwilliams99/encore-ai-dj/issues/394)).
  - Reason: a failure for another attempt could discard the current room ID. A tab with only an unrelated invitation must still avoid joining it.
  - Impact: P13.3 admission transition only. No change to permissions, storage format or callback contract. The API still checks live membership.
  - Remedy: test the transition table, reopening an admitted room after a stale failure and refusal when membership is no longer valid.
  - Requires re-approval: no (within the approved stale-result rule and #383 remediation)
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 14:37 Australia/Sydney
  - Recorded by: Codex
  - Deviation: the owner merged [#383](https://github.com/jwilliams99/encore-ai-dj/pull/383) without a recorded independent merge decision on the final head. The [owner’s comment](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242970342) said “approved to merge”. The required wording was “Approved for merge”.
  - Reason: the [last independent review](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242451616) covered `a24cd70`. The fix for #394 moved the head to `5f07420` and the [request for a fresh review](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242867325) had no decision before merge.
  - Impact: the completion record for MU3 reflects the merge and verification. The final review gap remains documented.
  - Remedy: retain the evidence below and verify both decisions on the final head before future merges.
  - Requires re-approval: no (the owner directed the status update only, with no change to merge requirements)
  - Re-approved by: n/a
  - Re-approved date: n/a

## Agent work queue

Execution order: **MU1 → MU2 → MU3 → MU4 → MU5 → MU6 → MU7 → MU8 → MU9 → MU10**. One branch and one PR per merge unit (`plan/state-machines/mu<n>-<short-name>`), each started from the merged predecessor. All units start at 📝 Pending Approval.

Priority follows risk: how many flags make up the machine, how scattered its transitions are, and whether it has already caused a bug.

### ✅ 🎛️ MU1 · Host playback and outside controls (inventory items 1 and 7)

### Status

✅ Complete: PR #370, merge commit `0c52214`; manual listen recorded in #380

### Implementation steps

- Step: P13.1
  Status: ✅ Complete
  Implementation action:
  - Create `ui/app/transport-state.ts` with `phase: 'idle' | 'choosing' | 'loading' | 'playing' | 'paused'` and the song it applies to (amended 30 December 2026; see Deviations).
  - Fold in `expectedPaused` (`ui/app/page.tsx:329`) as the transport's pending command, so an outside pause or resume is "a state change the transport did not ask for".
  - Replace `playing`, `paused`, `transportReady`, `openerBusy` and `isAnnouncing` (`page.tsx:187, 194, 273, 296, 297`) with one machine, run in the page by `ui/app/use-machine.ts`, and derive the button labels from `phase`.
  - Carry `queueGeneration` (`:303`) and `playbackGeneration` (`:371`) on the state as `generation` and `request`, so a stale start or pause result is rejected by `transition` rather than by checks at each call site.
  - `external.ts` reads the expected command from the state.
    Verification action:
  - Characterisation: the existing e2e transport assertions and `transport.test.ts` pass unchanged before and after.
  - Red-first `ui/app/transport-state.test.ts`: the full table, including a failed Next leaving `playing` (no skip), Stop while the DJ chooses, an outside pause while `playing`, a stale generation ignored, and a pause result from before a Stop rejected for the next song.
  - `npm run check` and `npm run test:e2e`.
    Evidence: PR #370, merged 30 December 2026 as `0c52214`. Red `1f21b26`: 13 of 15 failed on assertions; red `f5b968a` (the late pause result, issue #371): 1 of 16 failed on its assertion. At the PR head `bf52738`, `npm run check` gave 728 tests, 0 failures, and `npm run test:e2e` passed. At `0c52214` on `main`, `npm run check` gave 730 tests, 0 failures. The [independent re-review](https://github.com/jwilliams99/encore-ai-dj/pull/370#issuecomment-8203095544) was conditional on owner approval. The [owner’s comment](https://github.com/jwilliams99/encore-ai-dj/pull/370#issuecomment-8205032429) after `bf52738` said “approved to merge”. The owner accepted the wording difference on 30 December 2026 for #370 alone. The PR reported the manual Spotify listen in Chrome and Firefox outstanding. The manual listen was completed after merge, on 31 December 2026, from a build of `0c52214`: the owner confirmed play, pause, resume and outside controls in Chrome 159 and Firefox 162 ([#380](https://github.com/jwilliams99/encore-ai-dj/issues/380#issuecomment-8238998798)).

### Validation boundary

- Every combination that is impossible today but representable (paused without playing, announcing while stopped) is no longer representable.
- The transport telemetry (play, pause, resume, skip, stop, complete, queue-empty, outside controls) is identical, as the e2e telemetry assertions show.

### Merge boundary

- One PR: an independent review by a different model, and the owner's `Approved for merge` at the current head.

### ✅ 💡 MU2 · Waiting DJ suggestion (inventory item 2)

### Status

✅ Complete: PR #375, merge commit `d30889d`

### Implementation steps

- Step: P13.2
  Status: ✅ Complete
  Implementation action:
  - Create `api/src/suggestions.ts`, with per room `none | offered | switching` (amended 30 December 2026; see Deviations). Whether the suggestion is queued is read from the room's queue and carried on the events; expiry is computed from the clock.
  - Order requests before the first asynchronous operation and stamp offers at publication. Keep the latest authorised request or committed switch or closure per room, bounded by the active room limit. If history fills, reject lookups for unknown rooms that predate a discarded entry.
  - Track independent in-flight work from request to completion. Bind queue reads to the original offer, including repeat offers of the same song. Retire the old offer on a DJ switch before awaiting queue membership.
  - Events include `offer`, `play` (returns accepted, ignored or neither), `switchDj`, `replace` (a new suggestion is requested) and `close`.
  - Replace the `pendingRecommendations` map and its five call sites in `api/src/api.ts` (:585, :632, :790, :813, :817, :1696, and the queue-add check). The `suggestion-ignored` telemetry is emitted from the transition's result.
    Verification action:
  - Characterisation: the existing #147, #159 and #329 tests in `api.test.ts` and `playback-telemetry.test.ts` pass unchanged.
  - Red-first `api/src/suggestions.test.ts`: the full table, including queued-then-played under the same DJ (accepted), the reviewer's missing test from PR #328, and queued-then-switched (dropped, never ignored).
  - `npm run check`.
    Evidence: PR #375. Characterisation `9bb6cfa` passed on the old code. Red `8c9645c`: 7 of 7 failed on assertions. At `47678b4`, the original author reported 740 tests passing. The independent reviews repeated that count at `13a7731`. Remediation red `11cad31` had 15 assertion failures and five passing characterisations. The first fix in `cce580a` passed the targeted cases. Red `41687dd` then exposed a request starting during the final room write (200 instead of 409). Invalidating after that write passed the additional case at `9b41a45`. The follow-up tests at `13bdb74` exposed 13 route failures, three machine failures and a missing PostgreSQL quota notification. The fix passed 32 targeted API tests, 11 machine tests and the PostgreSQL quota and rollback test. A verifier on a different model reported 17 failures at `13bdb74` and 43 of 43 selected tests passing at the final head `26c647e`. The full independent re-review at `26c647e` was interrupted by a platform safety flag, so there was no explicit full-review merge decision at that head. The owner commented "approved to merge" and merged on 30 December 2026 as `d30889d`. At `d30889d` on `main`, `npm run check` gave 775 tests, 0 failures.

### Validation boundary

- No route touches the suggestion state except through `suggestions.ts`.
- Keep normal acceptance, ignore and request telemetry. Reject stale results and omit implicit origin at expiry as recorded in Deviations.

### Merge boundary

- One PR, reviewed and approved as above.

### ✅ 🎟️ MU3 · Guest admission across sign-in (inventory item 4)

### Status

✅ Complete — [PR #383](https://github.com/jwilliams99/encore-ai-dj/pull/383) merged on 31 December 2026 as [`6823c46`](https://github.com/jwilliams99/encore-ai-dj/commit/6823c46cae1285ee0998c23721c678632f5cf8c3).

### Implementation steps

- Step: P13.3
  Status: ✅ Complete
  Implementation action:
  - Create `ui/app/admission.ts` with `none | invited | signing-in | admitted | invalid | unavailable`. This replaces the two sessionStorage keys and the empty-string "invalid" convention (`page.tsx:397–460`).
  - **Behaviour change (approved 30 December 2026):** carry the invite through the Spotify round trip on the server, held with the OAuth `pending` state in `api/src/auth.ts`. The callback then returns the guest to the room even when Spotify sends them back in a new tab of the same browser, as it often does on phones (amended 31 December 2026; see Deviations).
    Verification action:
  - Characterisation: the existing invite and guest e2e journey passes unchanged.
  - Verify the existing session token format round-trips and decryption rejects a shortened authentication tag (31 December amendment).
  - Red-first `ui/app/admission.test.ts` (full table) and an auth test showing the invite survives a callback with empty browser storage.
  - `npm run check` and `npm run test:e2e`.
    Evidence: The [post-merge handover](https://github.com/jwilliams99/encore-ai-dj/discussions/387#discussioncomment-20933077) records passing runs on both the final head `5f07420` and merge `6823c46`. Both commits have the same file tree. On each, `npm run check` passed all 798 tests with none skipped and built both apps. `npm run test:e2e` passed in Chromium with mock providers, including the new-tab return and six site widths at 16 px and 32 px text. Live Spotify and physical phones were outside these runs.

    Earlier review: At `a24cd70`, [the implementer’s run](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242245915) and [the reviewer’s detached run](https://github.com/jwilliams99/encore-ai-dj/pull/383#issuecomment-8242451616) both passed `npm run check` with 798 tests, zero failures, zero skipped and both builds. Both passed `npm run test:e2e` including the browser journey and six site widths at 16 px and 32 px text. The implementer’s working tree reported 30 clones and the reviewer’s clean checkout reported 29. Both were below the duplication threshold. The implementer also ran Gitleaks, offline TruffleHog, Semgrep at error severity and the high-severity npm audit gate. All passed with two moderate dependency advisories. The browser used mock providers. No live Spotify or physical phone verification.

    Follow-up for #394: at red `ac20532`, the transition table received no stale rejection and Chromium recorded `unavailable` instead of `admitted`. At `5f07420`, both tests passed. Chromium reopened the room by ID and a subsequent 404 still ended admission.

    Earlier evidence: Red `ce8ace4`: admission table 5 of 6, sign-in 5 of 5 and API 2 of 2 failed on assertions or the missing post-based start; red `be0e59e` (admission failure; at that commit alone it fails earlier, on the missing post-based start) and `8c22b01` (lost room and older tabs; 6 of 7 fail at that commit alone because the stub is still in place, 2 of 7 against the working-tree module) failed before their fixes. The first independent reviews (#383): Sonnet ready to merge with minor #384–#386; Codex not ready, with blockers remediated below. Second round at `e50dfdf`: Sonnet ready to merge on the code (#384 and #385 closed); Codex not ready, with four further high findings. Re-review red `51b710e`: admission table and sign-in on the missing failure path, the closed-room race in the API (`?joined` and a new membership) and in PostgreSQL (`true`), and three e2e scenarios each observed red in isolation (re-sign-in got the invite button; no failed-admission message; two starts sent); the cancelled sign-in and typed unknown-room e2e checks passed on the unfixed code (coverage for #386). Remediation red `d18484b`: 5 sign-in and 2 API tests on the new start contract, the late sign-in race (404 once the contract passed), the missing locked repository write, the sign-in retry, and the e2e with Spotify on a second origin (the invited guest never signed in). At `67cbdd4`, `npm run check` gave 790 tests, 0 failures, and `npm run test:e2e` passed, including a new scenario returning the guest in a second tab. The review of `80ad21b` found three more admission defects. At remediation red `bc4b519`, the PostgreSQL callback reported a join and wrote a membership on expiry. The auth response lacked an attempt ID and five admission tests failed. In isolated Chromium cases against the pre-fix UI, an unrelated tab requested a room, two starts reached the API during navigation, reopening the link timed out and the provider route survived timeout. The matching attempt recovered. After correction, ten targeted API, authentication and repository cases and all ten admission machine cases passed. On Node 24.24.0 the isolated decryption tests at red `3669639` accepted a shortened tag. Requiring the full length on the existing writer and reader passed all three cases. The browser tests now use Back from a loaded mock provider and a normal redirect for a matching return. Aborting navigation before reloading or returning in that tab had raced the browser’s error page.

### Validation boundary

- A guest who signs in from an invite lands in that room, even when Spotify returns them in a new tab of the same browser without its tab storage.
- Invalid, expired and revoked invites still show the invalid-invitation message.

### Merge boundary

- One PR, reviewed and approved as above. It coordinates with the separate mobile guest work if that starts first.

### 🟪 ⏱️ MU4 · Song-end detection (inventory item 3)

### Status

🟪 Other — approved for implementation on 31 December 2026. Work has yet to start.

### Implementation steps

- Step: P13.4
  Status: 🟪 Other — approved, awaiting the first golden tests
  Implementation action:
  - Rewrite `completion()` in `ui/app/completion.ts:18–30` as explicit states: `watching | resetting | revised | done`. They replace the ten loose variables (`armed`, `done`, `pendingHistory`, `resetAt`, `samples`, `since`, `firstPosition`, `last`, `anchor`, `revised`).
  - Merge `trackCompletion`'s `expectedEnd` and `consumed` (`continuity.ts:51`) into the same machine, so one module decides when a song has ended.
    Verification action:
  - **First**, golden tests: record the Spotify player state sequences that `completion.test.ts` and `continuity.test.ts` exercise, and assert the same `ResetSignal` sequence and end decision before and after.
  - Red-first table tests for each state.
  - `npm run check` and `npm run test:e2e`.
    Evidence: _pending_

### Validation boundary

- Identical end decisions and signals on every recorded sequence.
- A single module decides when a song has ended.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 🎚️ MU5 · DJ pick batches and seeding (inventory item 5)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.5
  Status: 📝 Pending Approval
  Implementation action:
  - In `api/src/dj/picks.ts:95–121`, model each room's batch as `empty | building | ready | topping-up | exhausted`, together with the wanted DJ version. This replaces `batch`, `building`, `topUp`, `wanted`, `emptyAt` and `busy`.
  - Model seeding (`seeding` and `seedGenerations`, `:226–228`) per owner and DJ as `idle | seeding(generation)`, so an edit during a seed is a named `invalidate` event.
    Verification action:
  - Characterisation: the existing picker tests, including the #321 edit race, pass unchanged.
  - Red-first table tests.
  - `npm run check`.
    Evidence: _pending_

### Validation boundary

- No change to which songs are picked or how often Spotify is called.
- The cache keys and the 14-day cache are unchanged.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 🎙️ MU6 · DJ announcements (inventory item 6)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.6
  Status: 📝 Pending Approval
  Implementation action:
  - Give `AnnouncementStatus` (`api/src/dj/song-packages.ts:23`) a transition function: `writing → rendering → ready | text-only | failed`, plus `expired` for the `PACKAGE_TTL_MS` case.
  - Async renders carry the announcement's id, and a stale result is rejected by the transition. This replaces the `status === 'rendering'` re-checks (`:130–145`).
    Verification action:
  - Characterisation: the existing song-package tests pass.
  - Red-first table tests, including a render that finishes after expiry or replacement.
  - `npm run check`.
    Evidence: _pending_

### Validation boundary

- The same announcements are spoken, with the same voice rate limits.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 👥 MU7 · Chat presence (inventory item 8)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.7
  Status: 📝 Pending Approval
  Implementation action: in `api/src/chat.ts:89–93, 295`, model each person in a room as `absent | present(n connections) | departing(timer)`. This replaces the `connections` and `pendingDepartures` maps' implicit pairing. Broadcasts follow from the transitions.
  Verification action:
  - Characterisation: the existing presence and grace-window tests pass.
  - Red-first table tests: reconnect inside the grace window, a second tab, and a departure after the grace window.
  - `npm run check`.
    Evidence: _pending_

### Validation boundary

- Presence counts and broadcasts are unchanged, with no flap on reconnect.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 🔐 MU8 · Sign-in and session states (inventory item 9)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.8
  Status: 📝 Pending Approval
  Implementation action:
  - In `api/src/auth.ts:91–92`, name the OAuth attempt states (`issued | used | expired`), the token refresh states (`fresh | refreshing | failed`, with in-flight requests merged) and the session states (`active | expired | signed-out`).
  - Pure helpers replace the inline checks. This unit builds on MU3's invite-carrying pending state.
    Verification action:
  - Characterisation: the existing auth tests pass.
  - Red-first table tests, including a reused state, an expired state and concurrent refreshes.
  - `npm run check`.
    Evidence: _pending_

### Validation boundary

- No change to cookies, token storage or encryption.
- Every security check in AGENTS.md still holds.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 🗃️ MU9 · Stored lifecycles: invitations, rooms, queue items, soft deletes, rate limits (inventory items 10–14)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.9
  Status: 📝 Pending Approval
  Implementation action:
  - Write one documented lifecycle per stored record, each with a single function for its computed state:
    - invitation: `active | revoked | expired`, with replaced meaning revoke and issue;
    - room: `active-idle | active-playing | closed`, plus cap eviction and the revision lock;
    - queue item: `queued → played | removed | cleared`;
    - soft-deleted row: `live → deleted → revived`.
  - Repositories call these functions instead of repeating the conditions.
  - Unify the UI's `spotifyLimitUntil` (`page.tsx:219`) and the server back-off in `providers/rate-limit.ts` as one `ready | cooling-down(until)` contract in `shared`.
    Verification action:
  - Characterisation: the repository, soft-delete and queue-history tests pass.
  - Red-first lifecycle tests.
  - `npm run check`.
    Evidence: _pending_

### Validation boundary

- No schema change.
- Data is still kept forever, and every delete is still soft.

### Merge boundary

- One PR, reviewed and approved as above.

### 📝 🧹 MU10 · Low-risk local machines (inventory items 15–18)

### Status

📝 Pending Approval

### Implementation steps

- Step: P13.10
  Status: 📝 Pending Approval
  Implementation action:
  - Add transition functions to the machines that are already explicit types: the chat socket (`ui/app/chat.ts:10`), the playback mode (`spotify-player.ts:12`), `dnaStatus` (`page.tsx:264`) and `session` (`:184`).
  - Turn the DJ editor's `editingDjId`, `creatingDj` and `updatingDj` (`:285–289`) into one reducer.
  - Make the DJ voice's module-level `current` (`ui/app/dj-voice.ts:31`) an explicit `idle | starting | speaking` state. This picks up the boost edge cases in issue #340 and the missing tests in #339.
  - Leave the small timers (volume debounce, top-up retries, cover look-ups, chat rate buckets) as they are, with a comment naming their states.
    Verification action:
  - Red-first table tests for each new reducer.
  - `npm run check` and `npm run test:e2e`.
    Evidence: _pending_

### Validation boundary

- No visible change, apart from the #340 fixes named in the PR.

### Merge boundary

- One PR, reviewed and approved as above.

## 📊 Verification matrix

| Evidence required                                   | Merge unit | Current state       |
| --------------------------------------------------- | ---------- | ------------------- |
| Host transport in one machine, outside controls in  | MU1        | ✅ Complete         |
| Waiting suggestion behind one module                | MU2        | ✅ Complete         |
| Guest admission survives a new-tab return           | MU3        | ✅ Complete         |
| One song-end machine, identical on golden sequences | MU4        | 🟪 Approved         |
| Pick batches and seeding as named states            | MU5        | 📝 Pending Approval |
| Announcement transitions reject stale renders       | MU6        | 📝 Pending Approval |
| Presence as named states                            | MU7        | 📝 Pending Approval |
| Sign-in, refresh and session states named           | MU8        | 📝 Pending Approval |
| Stored lifecycles in single functions               | MU9        | 📝 Pending Approval |
| Low-risk machines tidied, #339 and #340 picked up   | MU10       | 📝 Pending Approval |

## Risks

- **MU1 and MU4 touch timing-sensitive playback code.** The golden and characterisation tests come first, and each unit runs the full e2e suite, plus a manual listen in Chrome and Firefox before merge.
- **MU3 changes behaviour** (the invite carried on the server). The owner approved this change on 30 December 2026. It overlaps with the mobile guest work.
- **Merge order:** MU1, MU3 and MU10 all touch `ui/app/page.tsx`. They merge in plan order, each rebased on the last.
