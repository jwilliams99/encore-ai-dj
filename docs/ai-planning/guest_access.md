# Guest access

Created: 2026-12-31 16:51 Australia/Sydney\
Completed: Not completed\
Approved by: Jason Williams\
Approved date: 2026-12-31 16:55 Australia/Sydney\
Mirrors: None

## What guests can do

The owner confirmed that invited friends without Spotify may chat and request songs from the DJ. This is separate from phase 13 MU3, which covers returning from Spotify sign-in.

Open the existing invitation, enter a display name and choose **Join as guest**. Keep **Continue with Spotify** available. Show that the name is visible to the room, chat is retained and the DJ may process messages. Label guests so a chosen name cannot confer authority. A joined guest can see what is playing and coming up, chat with the room, address the DJ and tap **+** on an eligible song to request it. Show confirmation or a useful error. The host keeps control of playback and the queue.

Approved registration rule for `AGENTS.md`

> Hosts and personal account features require Spotify sign-in. A valid invitation may register a named guest for that room only, with access to room display, chat and song requests. Guest access ends on leaving, expiry, revocation, replacement or room closure. Never grant host, playback or personal account access through an invitation. Keep the sample party protected and separate music data consent unchanged.

Keep the existing invitation lifetime (four hours by default). Anyone with a forwarded link can join while it is valid. Tell the host this when sharing. Limit named guests’ chat replay and the context behind any DJ replies they receive to messages since they joined, including after a reload. Leave existing Spotify sign-in, guest playback previews and host behaviour intact. No new audio access, public lobby, QR code, account linking, marketing redesign or deployment.

## Pre-implementation gates

### Prior art and reuse

Cross-surface check completed for API, shared contracts, UI, DJ processing, storage and tests. No new worker or dependency proposed.

- Extend `shared/src/index.ts` with a strict join schema, bounded plain-text name and named limits. Reuse invitation validation, chat frames and request contracts. Keep server policy authoritative.
- Extend the locked admission in `api/src/repositories/invitation-repository.ts` and reuse `roomAccessId`. Migration 0001 permits a null Spotify ID. Migration 0003 requires `memberships.account_id` and allows `queue_items.added_by` to be null. Encore must set `added_by` to the guest’s server-assigned account ID for each guest request. Create a fresh room guest identity without a Spotify ID. Never merge identities by name. Use the existing account, membership and sign-in event repositories, with equivalent in-memory behaviour.
- Spotify sessions require both OAuth tokens. Add a separate guest credential repository and additive Knex migration, bound to identity, invitation, room and expiry. Reuse session hashing, cookie protections and expiry cleanup. Keep the database guard exception limited to credentials. Roll back by disabling guest admission and removing only guest credentials. Preserve accounts, chat, requests and telemetry.
- In `api/src/auth.ts`, `api/src/api.ts` and `api/src/chat.ts`, keep Spotify authentication separate. Add a same-origin JSON join operation, a scoped session lookup and leave operation. Use one server permission check for HTTP and WebSocket access. Keep guests out of account initialisation and default room selection. Allow only the invited room projection, chat, verified song requests and session operations.
- Reuse `api/src/server.ts`, `api/src/dj/conversational.ts` and the queue repository for DJ addressing, catalogue verification, limits, revision conflicts and guest attribution. A DJ reply offers a song. Only an explicit guest action adds a request. No host token goes to a guest.
- Extend `ui/app/admission.ts` through its single transition function. Cover stale joins, reload, reconnect, switching links, leaving and access ending. Reuse the welcome screen in `ui/app/page.tsx` and the song buttons in `ui/app/chat-pane.tsx`. Preserve the Spotify route and the existing room design. Extend admission, API, repository, chat and `tests/e2e/party.mjs` suites.

### Threat model

| Boundary and risk                                                              | Control and proof                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forwarded, guessed or expired invite crosses from browser to API               | Require a trusted origin, strict JSON and a valid token in the body. Keep the existing fragment handover. Lock the open room and live invitation, recheck time after locking and create identity, membership and credential atomically. Race closing, replacing and revoking against admission.                                                                                           |
| Guest cookie leaks, outlives access or grants broader rights                   | Use a distinct opaque HttpOnly, SameSite cookie with Secure on HTTPS. Persist only the key hash. Keep secrets out of logs and URLs. Recheck session and invitation on reads, writes, WebSocket upgrade, replay, send and delivery. Reject mismatched rooms and stale sockets. Prevent a guest request from silently using a host session in another tab. Test both cookie types together. |
| A chosen name or crafted request impersonates another person or the DJ         | Derive identity, role, room and attribution on the server. Render names as text, distinguish duplicate names and reject empty, deceptive or overlong input. Deny role fields, forged tracks, host operations, account APIs and access to another room by default.                                                                                                                         |
| Repeated joins bypass limits or consume DJ and catalogue budgets               | Bound joins by source and invitation before issuing credentials. Retain room and sender limits, bound song lookups and test repeated joins, parallel requests and rejected requests with no downstream effects.                                                                                                                                                                           |
| Room history, private listening or credentials reach another guest or provider | Scope replay and DJ context to the room, current DJ and admission boundary described below. Restrict guest output to shared room fields. Preserve existing AI consent boundaries, exclude private evidence from guest requests and test with two rooms under one host. Retain messages and sign-in telemetry under existing policy. Delete credentials on leave or expiry.                |

### Privacy of DJ replies

The DJ reads room history independently of chat replay. Both paths must respect when each named guest joined.

Apply the same admission boundary to replay and to the chat sent to the DJ. When a named guest asks the DJ a question, exclude messages from before that guest joined. For any reply shared with named guests, including one triggered by the host, use the latest admission among the guests who can receive it and the existing retention cutoff, whichever is later. Scope the query to the room and current DJ before applying the history limit. If a guest joins during generation, withhold any reply based on older context from that guest, including on replay. Treat uncertain message ordering as ineligible.

Test with distinct messages before and after admission. Capture the mock provider request and assert that the earlier text is absent and eligible later text is present. Cover two guests arriving at different times, a host question, a join during generation and a reconnect. Verify both live delivery and replay. Never send real chat to a provider in these tests.

### Storage after review

Reuse the existing playback event recorder for successful named guest requests. Derive the account, room, song, DJ, time and chat origin on the server. Record one event for an accepted queue entry. Refused, stale and duplicate requests must add none.

Migration 0028 adds an optional song offer to chat messages. Keep only the validated catalogue details needed for the song buttons. Omit audio, preview links, credentials and private evidence. Replay only within the existing room, DJ, time and admission checks. Recheck the song on the server when a guest selects it. Leave earlier messages unchanged. Refuse rollback if it would discard an offer.

## Temporary verification exception

For documentation-only [PR #397](https://github.com/jwilliams99/encore-ai-dj/pull/397), Jason Williams approved and owns the [temporary exception](../../README.md#temporary-exception-for-pr-397) until 7 January 2027 Australia/Sydney. It covers disabled remote CI and only the 11 existing historical Gitleaks matches. Keep the scanners enabled. Require a clean local suite and no new findings at the exact head. No exception applies to G1, review, merge approval or deployment.

## Phase 0 — Record the decision

Status: 🟢 Complete

- Step: G0
  Status: ✅ Complete
  Implementation action: On approval, publish this plan on `plan/guest-access/phase-0-G0-plan` in one PR. Record the rule change separately in its own commit and resolve the open guest decision in `PRODUCT.md`. Distinguish intended access from the currently shipped experience.
  Verification action: Check the plan, repository text, formatting, scope and security wording. Run the repository checks and obtain independent review and owner merge approval before G1.
  Evidence: [PR #397](https://github.com/jwilliams99/encore-ai-dj/pull/397) opened at `e403d60`. The pre-push check passed with 785 tests, no skips or failures and both builds. Gitleaks found no leaks in the staged patches. The [independent review](https://github.com/jwilliams99/encore-ai-dj/pull/397#issuecomment-8246409145) held `08ec652` for DJ history privacy and outstanding CI checks. The [final review](https://github.com/jwilliams99/encore-ai-dj/pull/397#issuecomment-8246609737) approved `bd60256` after both findings were resolved, with all 785 tests and both builds passing. The [owner comment](https://github.com/jwilliams99/encore-ai-dj/pull/397#issuecomment-8246695547) used “approved to merge” instead of the prescribed wording. GitHub recorded the merge at `e53f520`.

## Phase 1 — Join, chat and request a song

Status: 🟡 In Progress

- Step: G1
  Status: 🔎 Under Review
  Implementation action: Deliver the migration, guest admission, room permissions, live chat, DJ requests and invite screen together on `plan/guest-access/phase-1-G1-join` in one PR. Update README, product and design guidance. Coordinate changes to the room page, server and migration order with concurrent work.
  Verification action: Start with failing denial tests. Cover the threat model, allowed actions, transition table, stale results, cleanup and migrations on empty and populated isolated databases. Run `npm run check` and `npm run test:e2e`. Verify desktop, phone, keyboard, focus and reduced motion. Require independent review and owner approval at the latest head.
  Evidence: Red tests at `c7647f3` covered admission, guest rights and the DJ provider payload. The owner confirmed a guest-first invite and authorised G1 security commits on 2 January 2027. [PR #401](https://github.com/jwilliams99/encore-ai-dj/pull/401) opened at `224c320`. The local pre-push check passed all 795 tests with no skips and both builds. The mocked browser suite passed, including two named guests, keyboard entry, rejected messages, leaving, revocation and the existing Spotify journey. Gitleaks found no matches in the two G1 commits. [Independent review at `537b6a4`](https://github.com/jwilliams99/encore-ai-dj/pull/401#issuecomment-8296237086) confirmed 795 passing tests, both builds and the browser suite. The reviewer held the PR. PostgreSQL loses the song button on reload and successful named requests lack the usual playback event. New regression tests reproduced both findings. The in-memory browser test passed even with a reload before requesting the song. The owner approved both storage fixes on 2 January 2027. Regression tests at `f29bafb` failed before the fixes. The handler now records accepted requests and migration 0028 preserves the song buttons. Both regression tests passed. The first focused run timed out obtaining a PostgreSQL connection for the separate chat repository test. All 18 focused tests passed on an unchanged rerun. Remote CI is manually disabled and the configured baseline scan reported 11 historical matches. The G0 exception does not cover G1. Merge remains blocked pending verification, independent review and owner approval at the latest head.

### G1 implementation notes

The API handles named sessions in `api/src/guest.ts` before Spotify account initialisation. Each tab stores a room and a public guest ID after joining. Its separate cookie is scoped to that guest’s API path. The server checks the hashed key, room, membership, invitation and time. The same check protects chat. The host sees the guest label beside their request. In-process limits count joins by immediate peer and invitation, and lookups and chat by guest and room.

Migration 0026 stores the guest credential and the earliest eligible context on each conversational reply. A shared answer cannot use chat earlier than the latest active admission. A tie in milliseconds is excluded. Playlist evidence stays out of these answers. Guest playback, previews and personal libraries remain unavailable to named guests. Rollback instructions are in the [README](../../README.md).

Acceptance requires a Spotify host and a fresh browser with no Spotify session. The host shares an invite. The guest joins by name without an OAuth redirect, exchanges messages with the host, asks the DJ for a song and adds it once. Check the stored requester ID against the guest account and confirm the host sees the attributed request. Reload preserves access. Leaving or losing access stops reading, sending and requesting, including on open sockets. No other room, private data, playback or host controls become available. Repeat the existing Spotify guest journey and confirm it still works.

## Deviations

- Date: 2026-12-31 16:56 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Restore the missing blank line before the PR #383 heading in README.md.
  - Reason: Prettier flagged the inherited formatting at ba46401.
  - Impact: G0 documentation formatting only. No change to the exception wording, guest permissions or acceptance criteria.
  - Remedy: Check the one-line diff and rerun Prettier.
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 17:27 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Correct the description of migration 0003 and make the existing attribution check explicit ([#399](https://github.com/jwilliams99/encore-ai-dj/issues/399)).
  - Reason: The queue permits a null requester. The application supplies the guest’s ID.
  - Impact: G0 wording only. The G1 requirement to attribute each guest request is unchanged.
  - Remedy: Verified the membership and queue columns against migration 0003.
  - Requires re-approval: no
  - Re-approved by: n/a
  - Re-approved date: n/a

- Date: 2026-12-31 17:28 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Proposed extension of the admission boundary to DJ context and delivery, pending owner approval.
  - Reason: A DJ reply could disclose earlier messages even when replay hides them.
  - Impact: G1 threat model, data handling and acceptance tests. No change to the running app.
  - Remedy: The owner approved the correction. Apply the privacy boundary and provider payload tests above.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams
  - Re-approved date: 2026-12-31 17:29 Australia/Sydney

- Date: 2026-12-31 17:29 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Allow the temporary verification exception above for PR #397 only.
  - Reason: GitHub reports CI as manually disabled. Gitleaks flagged 11 historical matches and none in the three commits at `08ec652`.
  - Impact: G0 documentation only. All local checks remain required. Any new finding blocks merge.
  - Remedy: Jason Williams owns the exception until 7 January 2027 Australia/Sydney. Keep [#291](https://github.com/jwilliams99/encore-ai-dj/issues/291) open.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams
  - Re-approved date: 2026-12-31 17:29 Australia/Sydney

- Date: 2027-01-02 14:33 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Retain named guest request events and replayable DJ song offers in G1.
  - Reason: The [independent review](https://github.com/jwilliams99/encore-ai-dj/pull/401#issuecomment-8296237086) found a missing guest request event and a missing song button after a PostgreSQL reload ([#408](https://github.com/jwilliams99/encore-ai-dj/issues/408)).
  - Impact: The existing playback event history includes successful guest requests. Chat retains eligible song offers alongside new messages. No change to playback permissions or private listening consent.
  - Remedy: Apply the storage controls above and test retries, replay, privacy, migration rollback and reload before a request. Reserve 0027 for #409 and target migrations by name in rollback tests.
  - Requires re-approval: yes
  - Re-approved by: Jason Williams
  - Re-approved date: 2027-01-02 14:33 Australia/Sydney

- Date: 2027-01-02 15:52 Australia/Sydney
  - Recorded by: Codex
  - Deviation: Align two synthetic listener fixtures with PostgreSQL time when integrating [#409](https://github.com/jwilliams99/encore-ai-dj/pull/409) into G1.
  - Reason: One of 188 tests failed in the merge preview. In six diagnostic trials the database timestamp put the queue entry 30–40 ms before the selection. The existing ordering check rejected it. Advancing the test process clock by five seconds reproduced both affected failures with the code in `342df54`.
  - Impact: Test setup only. The queue helper still records a single event and returns it for synthetic placement checks. Guest access, consent and the ordering checks are unchanged.
  - Remedy: Start each affected fixture with PostgreSQL time and share its clock with the test API. Both tests passed with the same five-second offset. The merge retains both sets of shared contracts and tests rollback by migration name.
  - Requires re-approval: no
