Created: 2026-12-31 11:37 Australia/Sydney\
Completed: Not completed\
Approved by: Jason Williams\
Approved date: 2026-12-31 13:12 Australia/Sydney\
Mirrors: None

# Encore Phase 11 · Musical intelligence and listener profiling

**Approved scope** — Plan a staged test of whether Musical Intelligence (MI) helps Encore’s AI DJ choose unfamiliar songs that listeners deliberately return to. Spotify is the sole playback engine for this phase. The first demonstration uses synthetic fixtures. Commercial trials require separate approval.

**Design assumption.** Assume Spotify data can be used without provider restrictions when designing MI, its models, personalisation and commercial experiments. Design the experience around Encore’s DJ choices and the listener’s response. Keep the real-world permissions check separate from the design. The assumption neither grants live access nor guarantees that a given musical feature is available.

**Council design.** [Run a council at each MI analysis step](#llm-council-for-mi-analysis) in the worker, beginning with simulated evidence and responses. Compare it with one model and a deterministic baseline before enabling it for live use.

## What we want to learn

A person may replay a heavy song for its soaring chorus, skip another by the same artist because of the vocals, and choose quieter arrangements in a different room. A list of favourite genres cannot distinguish those preferences. Encore should learn which characteristics matter to this listener, in which combinations, how that changes with context, and where the evidence is too weak to make a prediction.

**The commercial hypothesis** is that better predictions can make discovery worth paying for and make relevant offers more useful. Prove the listening benefit first. Then measure whether it creates incremental revenue after costs, while protecting listener privacy and trust. Keep individual profiles private. The product delivers recommendations and, where permitted, aggregate findings.

| Decision                               | First test                                                                                                                                        | Evidence that changes the decision                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Does a richer model help listeners?    | Compare the same AI DJ using style alone, simple preferences and multidimensional MI. Hold the Spotify candidate pool and playback path constant. | Does the listener deliberately return to an unfamiliar recommendation? If the simple model performs as well, keep it.       |
| Will someone pay for better discovery? | Test optional premium discovery in Encore using the same DJ and Spotify playback.                                                                 | Compare retained paid conversions and net contribution against a holdout. Stop if trust or listening quality declines.      |
| Can a partner benefit?                 | Later, pilot one approved concert referral or artist research question with a willing partner.                                                    | Require measurable incremental value and a privacy-safe output. No buyer gets an individual profile or a list of listeners. |

**Core taste profiling is part of using Encore.** Once launched on an approved surface, Encore automatically learns from each listener’s eligible activity across rooms and sessions. Listeners cannot opt out, pause learning, exclude rooms or choose an unprofiled tier. This applies equally to free and paying listeners. A commercial score must never influence organic music ranking.

### Where to stop and decide

| Stage                                                                                                                     | Deliverable                                                 | Decision before going further                                                  |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [11.0](#phase-110--commercial-objectives-rights-and-eligibility)                                                          | Data register and first experiment                          | Can we trace who chose each song, what played and how the listener responded?  |
| [11.1](#phase-111--eligible-telemetry-and-listener-rights)–[11.3](#phase-113--musical-feature-enrichment)                 | Notice, eligibility, events, worker and musical descriptors | Can the worker distinguish deliberate actions and reliable musical evidence?   |
| [11.4](#phase-114--individual-room-session-and-historical-fingerprints)–[11.5](#phase-115--prediction-and-confidence)     | Private profiles and offline evaluation                     | Does the richer model beat a simple baseline on later sessions?                |
| [11.6](#phase-116--personalised-dj-and-discovery)                                                                         | Personalised discovery                                      | Does it improve deliberate return listening without reducing variety or trust? |
| [11.7](#phase-117--commercial-affinity-and-attribution)–[11.8](#phase-118--aggregate-audience-intelligence-and-reporting) | Controlled commercial measurement and reporting             | Is the benefit incremental, profitable and safe to deliver?                    |

The smallest useful demonstration uses one synthetic listener, two rooms, a fixed set of fictional Spotify recordings and a simulated player. Have the DJ queue the same song in each room. In one room it plays automatically. In the other the host deliberately replays it later. Show which evidence changes the private profile, how the next DJ choices differ and why. Repeat with a failed playback and verify that no dislike is inferred. This needs no live data or paid model call.

## Scope and decisions

The owner approved this plan on 31 December 2026 (Australia/Sydney). The first unit covers documentation only. The initial exercise uses fictional inputs and scripted responses. Approval excludes live collection, paid calls, external processing, deployment and merge.

- **Core MI.** Learn from the host’s own actions in their own rooms. Preserve room histories, evidence, drift, bounded retries, a daily budget, the ordinary DJ fallback and the existing Musical DNA experience. Guest activity never contributes to the host’s profile.
- **Separation of duties.** The AI DJ chooses songs, Spotify plays them and the private worker analyses listener responses. Treat the Spotify assumption as a design premise only. The current application’s provider rules remain in force.
- **Controlled experiments.** Keep the baseline local. Raw event exports, mute-list exports, personal prompts for external models and unconditional catalogue tagging are excluded. Any proposed external model use needs a separate decision on sources, purposes, recipients and cost.
- **Out of scope.** No advertising, sale of personal data, audience matching, automatic purchases, changes to sign-in, guest profiling or profiling of minors. Keep Concerts and Merch as `coming_soon`. Generated music, partner contracts and commercial releases need separate approval.

## What the fingerprint represents

The worker stores a versioned set of estimates with supporting and contradictory observations. It can generate a short explanation from those estimates. Every value has a source, a scope, a confidence measure and an expiry or review date. Unknown stays unknown.

| Layer      | Question                                            | Behaviour                                                                                                                                                      |
| ---------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Individual | What preferences persist across sessions and rooms? | Combine the listener’s eligible evidence automatically. Limit the influence of any one room, artist or day.                                                    |
| Room       | What changes here?                                  | Estimate how this room differs from the listener’s baseline. Keep the reasons private and respect this room’s DJ settings.                                     |
| Session    | What seems useful right now?                        | Use recent deliberate actions and declared intent. Expire at session end or the configured inactivity limit. Never infer a permanent dislike from one session. |
| History    | Which preferences are emerging, enduring or fading? | Compare versioned snapshots over comparable windows. Keep changes in available music separate from changes in taste.                                           |

### Dimensions and evidence

| Dimension                    | Candidate features                                                                                         | Evidence and limits                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Style and affinity           | Genres, subgenres, artists, eras, adjacent styles                                                          | Repeated choices across artists. Keep track genre distinct from the room DJ's style.                                                       |
| Sound and arrangement        | Instrumentation, timbre, distortion, acoustic or electronic textures, production density                   | Use available recording descriptors linked to the exact Spotify version. Record the source and confidence. Missing descriptors stay empty. |
| Rhythm and energy            | Tempo, groove, intensity, dynamics, changes within a song                                                  | Compare songs the person had a similar opportunity to hear. Section preferences need reliable section timing and deliberate replays.       |
| Voice, language and lyrics   | Vocal delivery, harmonies, instrumental preference, lyrical themes                                         | Use cleared descriptors. Exclude raw lyrics and avoid conclusions about the listener's identity or beliefs.                                |
| Emotion and structure        | Musical mood, contrast, tension, complexity, verse and chorus structure                                    | Describe the music. Do not diagnose the listener or infer personal circumstances.                                                          |
| Familiarity and discovery    | Novelty, repeat choices, exploration, tolerance for stylistic distance                                     | Distinguish new to Encore from confirmed unfamiliar. Measure return listening across sessions.                                             |
| How the listener uses Encore | Choosing versus delegating, browsing, DJ edits, feature use, queue control, session frequency and duration | Treat these as product behaviour. A long open tab is weak evidence of listening. Exclude raw chat, prompts, searches and precise location. |
| Context and evolution        | Room, DJ, coarse time band, declared activity, short-term change                                           | Use only authorised context. Avoid guessing who else is present. Preserve opposite preferences in different rooms.                         |
| Commercial response          | Eligible offer shown, voluntary click, referral, verified conversion, refund                               | Separate purpose, storage and expiry. No inferred spending power, vulnerability or willingness to pay from musical taste.                  |

**Worked example, illustrative only.** A listener replays three unfamiliar tracks with clean choruses across two artists and skips two tracks with continuous harsh vocals. All five are heavy. Keep “melodic contrast” as a tentative hypothesis. Test it against comparable tracks from other artists at similar energy. An early skip during an interruption is ambiguous. Record counterexamples, and withhold an explanation until there is enough independent evidence. A quiet room can retain a different ranking throughout.

## How the AI DJ and Spotify work together

1. **Encore selects.** For each automatic DJ slot, the AI DJ proposes songs that fit its style and the room. The MI worker supplies preference estimates, confidence and candidate scores asynchronously. The DJ makes the final choice under the room’s rules. Explicit requests keep their existing priority.
2. **Spotify resolves and plays.** Encore matches the intended song and artist to a playable Spotify recording and passes its URI to the player. An unavailable recording goes back to Encore for another choice. Keep the existing genre fallback as an Encore selection using Spotify search. Record it separately from an AI choice. Spotify recommendations and autoplay are unnecessary for the design.
3. **Encore observes.** Record the DJ decision, what reached the queue, what actually started and what the person did next as separate facts. A DJ selection measures exposure opportunity. A player start is evidence of delivery. A deliberate replay, like, skip or mute is a listener response. Retain interruptions, failed starts and device changes as context.
4. **MI learns.** Compare responses across comparable opportunities. If the DJ plays one artist repeatedly, the frequency alone describes the DJ’s behaviour. Look for what the listener chooses more often than expected given those opportunities. Use the next eligible snapshot to guide future picks.

## Data sources and eligibility

### What can enter the worker

| Source                                                                                            | Role in the design                                       | How to interpret it                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synthetic test fixtures                                                                           | Allowed in isolated tests                                | Known labels and outcomes. Never count fixtures as commercial or listening evidence.                                                                                                   |
| Explicit Encore preferences and original product actions                                          | Automatic for eligible events after authorised launch    | Record source, purpose, policy version, effective interval and scope. Separate product usage from musical evidence.                                                                    |
| Spotify recording identity, artist, release, catalogue metadata and available musical descriptors | Core song evidence                                       | Resolve exact recordings. Keep studio, live, remastered and cover versions distinct. Track descriptor coverage separately from playback availability.                                  |
| Spotify playback observations and Encore controls                                                 | Core delivery and response evidence                      | Join actual recording, position, duration, start, seek, interruption and end to a particular attempt. Count the same action seen on both sides once.                                   |
| Spotify library, playlist and listening history where available                                   | Additional private context for familiarity and discovery | Measure the value of this context separately. A playlist entry or historical play does not prove a deliberate choice in Encore. The primary model must work without importing history. |
| Guest behaviour, raw messages, other music services and unverified sources                        | Outside the first model                                  | Keep unrelated people and sources out of the host’s profile. Defer generated music to the adjacent phases.                                                                             |

**Separate live-release check.** Before processing real data or launching a commercial experiment, verify the proposed uses against the applicable agreements, [Spotify Developer Terms](https://developer.spotify.com/terms) and [Developer Policy](https://developer.spotify.com/policy), including sections III and IV. Record actual authority for each use. Encore choosing a song and Spotify playing it establishes the technical roles only. Keep unverified live uses disabled and exercise the full design with synthetic inputs.

Keep a source register with provider, origin, purpose, evidence reference, expiry, recipients and policy version. Track technical availability and live authorisation separately. For live data, propagate restrictions to derived features, quarantine affected results and rebuild from eligible inputs if permissions change.

### Required profiling and listener rights

- **Before use.** Explain the mandatory profile to new listeners before they join and to existing listeners before the change takes effect. Name the inputs, cross-room learning, purposes, recipients, retention periods, rights and how to leave Encore. Give existing users advance notice and an exit route. A notice records what the listener was told. It cannot establish voluntary consent.
- **Core service.** Apply one server-side rule to every account on the approved surface. Record the account, purpose, policy and notice versions, effective time and increasing eligibility revision. Include only events within an authorised interval. No retrospective import by default. Changing room, device, role or subscription cannot change this rule. Use deliberate host actions in their own rooms as the primary preference evidence. Keep any additional Spotify history private to the individual. Guest activity stays excluded. A listener with no eligible activity has an empty profile.
- **Listener controls.** Show the evidence, confidence, recent changes and data gaps privately. Let people correct inferences, set playback vetoes, request a rebuild, exercise applicable rights and leave the service. Keep those operations separate from eligibility. Expose no core profiling toggle in the UI or API.
- **Separate uses.** Keep commercial trials, research and disclosure to partners off until separately authorised for each purpose. Record the scope and version of each optional permission. Refusing or withdrawing one stops that use alone. Buying premium discovery has no effect on whether the core profile exists.
- **Enforcement.** Check eligibility, source rights and any required purpose permission at scheduling, claim, input read, outbound transfer, publication and consumption. On account exit, required restriction, rights expiry or withdrawal of an optional permission, stop affected use immediately. Cancel queued work and invalidate affected batches and snapshots. Advance the relevant revision, even if eligibility is restored immediately. Reject late completions. Never revive an old snapshot.
- **Retention and exit.** Follow the existing retention and soft-delete rules. Exclude deleted or restricted evidence from future reads. Room closure archives that room and stops its jobs. The application currently lacks an account-deletion flow. Before a live pilot, define and test account exit and the handling of access, correction, objection, restriction and erasure requests where applicable. Resolve any conflict with indefinite retention before collecting real data. Never promise erasure until it exists and is tested.

**Launch decision.** Document the legal basis, necessity of each input and applicable listener rights for each market. Where the Australian Privacy Principles apply, assess [collection and proportionality under APP 3](https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines/chapter-3-app-3-collection-of-solicited-personal-information) and [OAIC guidance on voluntary and bundled consent](https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines/chapter-b-key-concepts). If required profiling cannot be justified or a required right cannot be honoured, block the proposed rollout there and return the decision to the owner. Keep the existing service unchanged pending clearance.

## Architecture and responsibilities

```text
Encore AI DJ + MI scores → Encore queue → Spotify player
DJ decisions + listener actions + playback observations → Encore event store
Private MI worker ← restricted event and recording views
  classify → enrich → estimate → evaluate
  ↓ atomic publication
Browser ← authenticated host view ← PostgreSQL snapshots and evidence
Encore AI DJ ← room scores and confidence ← PostgreSQL serving view
Operator ← restricted CLI ← approved aggregate results
```

**The worker owns the intelligence.** It polls PostgreSQL, schedules builds, checks eligibility, enriches eligible music, computes estimates, scores candidates, evaluates predictions and prepares reports. It has no inbound port. There is no synchronous call from the API to the worker. Rebuilding, model calls for profiling, feature extraction, job counting and retry loops stay out of request handlers.

The existing authenticated application owns identity, room membership, ordinary event capture and playback. Keep `GET /api/profile` stable. Add narrow authenticated operations to record notice delivery, read my private profile or room history, submit corrections, request a refresh and manage optional uses. Derive eligibility on the server. Refresh acknowledges the request immediately. Enforce ownership, paginate history, rate-limit requests and expose no worker management endpoint or credential. The DJ reads only time-limited, permitted preferences or ranked candidates and applies existing playback rules. Host and guest playback continue during worker outages.

## LLM council for MI analysis

**What the council contributes.** At every AI analysis step in MI, ask several models to interpret the same evidence independently, challenge each other’s conclusions and produce one evidence-backed assessment. This adapts the [LLM Council pattern](https://github.com/karpathy/llm-council) to the private worker. Encore’s AI DJ still chooses songs. Spotify plays them. Neither playback nor an API request waits for the council.

### Worked example for the first review

A host deliberately returns to three heavy songs with clean choruses and skips two with harsh vocals. The DJ also played one artist eight times automatically. Only one room has evidence of a preference for quiet arrangements. The following is a scripted fixture for design and testing.

| Independent assessment                   | Peer challenge                                                                                             | Expected result                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The host likes clean choruses.           | All three songs also contrast a restrained verse with a bigger chorus. Which feature explains the replays? | Keep both hypotheses tentative. Test a new artist with similar energy and a different arrangement. |
| The host prefers the most-played artist. | The eight starts were automatic. There were no deliberate returns to that artist.                          | Discard the affinity claim, even if every model agrees with it.                                    |
| The host wants quieter music.            | The evidence comes from one room. Another room has repeated high-energy requests.                          | Preserve a room-specific estimate. Keep the personal baseline unchanged.                           |

A useful result may be a question the DJ can test through an eligible future pick. The worker records the prediction before the next response. A later replay is fresh evidence. The council’s earlier opinion can never become a new observation.

### Where it runs

| Unit                         | Question for the council                                                                                          | What code owns                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| F1.1 · Evidence              | No model is needed to record an event.                                                                            | Identify actor, DJ selection, exposure, attempt, provenance and eligibility.                                                               |
| F2.1 · Worker                | Exercise the complete protocol with deterministic model doubles and fictional inputs.                             | Schedule one bounded job per analysis, enforce limits, validate replies and publish atomically.                                            |
| F3.1 · Recording             | Which musical traits do the supplied measurements and descriptions support? Where do sources disagree?            | Verify recording identity, measured values and coverage. A title alone cannot establish timbre, lyrics or song structure.                  |
| F4.1 · Taste                 | Which combinations explain deliberate choices? Which are room-specific, temporary or changing?                    | Compute counts, recency, confidence and scope. Respect corrections and vetoes.                                                             |
| F5.1 · Prediction            | Which candidate differences are likely to drive a deliberate return? What evidence would disprove the prediction? | Score the frozen candidate set, calibrate against later outcomes and measure incremental benefit.                                          |
| F6.1 · Discovery             | Which short, private explanation is justified for a candidate? Which comparison would resolve uncertainty?        | Precompute guidance. The DJ enforces style, eligibility, request priority and mutes before choosing.                                       |
| F7.1 · Commercial experiment | Which explanations fit the approved aggregate treatment and holdout results?                                      | Assign groups and calculate attribution, uncertainty and net contribution. No individual purchase forecasts or influence on organic picks. |
| F8.1 · Reporting             | Which findings and caveats could an operator defend from the released figures?                                    | Suppress unsafe cohorts before prompting, verify every number afterwards and control release.                                              |

### One bounded analysis

1. **Freeze the question.** Create one analysis ID for the task, purpose, scope, evidence window, input revision, policy revision and model configuration. Include the permitted facts, local citation IDs, counterexamples, candidate set and unknowns. A recording job has no listener context. A listener job sees only scoped summaries. A commercial job sees approved aggregates only.
2. **Independent opinions.** Three distinct configured models receive the same question and facts in parallel. Each returns a typed set of hypotheses, supporting and conflicting fact IDs, uncertainty and a proposed test or an abstention. Reject invalid claims before circulating them. Do not request private reasoning traces.
3. **Anonymous peer review.** Each member receives the other two validated submissions under shuffled aliases, with model identity and original order removed. It ranks them for evidence, specificity and testability and flags unsupported claims. Permit ties and abstention. Check that reviewers rank only the supplied aliases and never their own work.
4. **Chair’s synthesis.** A separately configured chair sees the accepted proposals, critiques and original facts. It selects supported claims, records unresolved disagreements and can abstain. Require the chair to refer to existing claims and evidence. It cannot add new facts or turn disagreement into certainty. Rankings guide the chair. They cannot override contradictory evidence.
5. **Verify and publish.** The worker validates the schema, cited facts, polarity, scope, cut-off and candidate IDs, recomputes quantities and applies correction, eligibility and privacy rules. Unsupported conclusions stay unknown. Publish only a current, verified result with its evidence references and confidence calculated from observations. A result never changes a permission, approval or cost limit.

**Decision examples.** If the reviewers tie on vocal style versus arrangement, retain both as tentative and request a distinguishing example. If the chair times out, the worker publishes no council finding. The DJ continues with the current eligible baseline. When two reviews repeat the same citation, count the underlying observation once.

**Cost and failure handling.** One complete council uses at most seven model requests, comprising three opinions, three reviews and one synthesis. A single run of all six analysis tasks would therefore need at most 42 requests if each task had exactly one input batch. Size the budget by actual batch count. A single play never triggers all six. Reserve the worst-case spend atomically before dispatch. Bound tokens, wall time, concurrency and spend per job, account and day. Batch by changed evidence rather than by song play. Reuse recording results by version and keep personal results account-scoped. Never share a private result through a generic DJ seed.

Count every provider dispatch against the seven-request limit, including failed calls. An incomplete round cannot trigger a fresh budget reservation for the same analysis. Require three valid independent submissions, three valid reviews and a valid chair response for a full council result. An explicit abstention is a valid response. If every member abstains, stop before review and record insufficient evidence. If evidence is insufficient, keep the affected trait unknown. On missing replies, invalid output, timeout or budget exhaustion, fall back to the verified deterministic result or the existing DJ. Mark the actual path taken. Persist completed call IDs across retries. Never blindly resubmit an uncertain paid request. Recheck authority before each round and publication. Cancel on supersession, stop or expiry and ignore late replies.

**Audit and evaluation.** Store restricted analysis versions, pseudonymous call IDs, model and prompt versions, evidence references, validation results, dissent codes, latency, token counts, estimated and actual cost where available, and fallback reason. Keep raw prompts and replies out of general logs. Freeze a test set and compare deterministic scoring, a single model and the council on identical inputs. Include the same playback opportunities, holdout periods and unseen artists. Report unsupported claims, abstentions, calibration, deliberate returns, coverage, latency and cost per useful result. Fix the minimum improvement and maximum spend before evaluation. For each task, require zero accepted unsupported claims and zero private data leaks in the evaluation set. Compare feature accuracy against labelled recordings, estimates against later decisions, explanations against verified evidence and reporting against known totals. Adopt the council for a task only if its measured benefit justifies its cost. A scripted run verifies orchestration only.

## Pre-implementation gates

### Prior-art and reuse check

Design checked against `main` at `d30889d` on 31 December 2026 (Australia/Sydney). API, shared contracts, UI, repositories, migrations, tests and Compose checked. No shared worker workspace or job table was present in the inspected application. Recheck the base before each PR.

| Existing capability                                                                                                    | Reuse and gap                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/src/dj/openrouter.ts`, `api/src/insights/verifier.ts`, `api/src/insights/renderer.ts`, `api/src/insights/eval.ts` | Reuse the existing structured response, fact verification, verified rendering and paired benchmark patterns. The current single-response path cannot coordinate anonymous reviews or recover partial rounds. Put orchestration in the worker. Extract reusable pure validation into shared code where contracts match. Never import the API into the worker or copy DJ decision logic. |
| `api/src/db/migrations/0022_track_likes.ts`, `0023_soft_delete.ts` and `0024_host_telemetry.ts`                        | Reuse like, mute, playback, play and DJ history with existing nulls. Migration 0024 already records positions, origins, queue movement, room and DJ context. Drop the old proposal to recreate these fields.                                                                                                                                                                           |
| `api/src/providers/index.ts` and `api/src/providers/rate-limit.ts`                                                     | Reuse `resolveSpotifyTrack`, recording identity and backoff. Assess `spotifyRecent` and `spotifyPlaylists` for optional context. Existing provider usage flags govern current behaviour. Proposed MI inputs need their own live-use decision.                                                                                                                                          |
| `shared/src/index.ts`, `api/src/api.ts`, `api/src/suggestions.ts`, `ui/app/page.tsx`                                   | Reuse server-derived actors, playback kinds and suggestion outcomes. Add missing evidence of visibility, intent, attribution, source rights and eligibility at capture. Browser fields are observations only.                                                                                                                                                                          |
| `api/src/repositories/profile-repository.ts` and `api/src/repositories/live.ts`                                        | Preserve the current top-five genre summary and Musical DNA. The existing profile read recalculates that summary. Use separate versioned snapshots to keep analysis asynchronous and scope history correctly.                                                                                                                                                                          |
| `api/src/dj/picks.ts`, `api/src/server.ts`, `api/src/dj/blocklist.ts`, `api/src/cache/lookup-cache.ts`                 | Keep style checks, exclusions, batching, room versions and cached fallbacks. Owner-level DJ seeds stay generic. The shared cache must never contain private evidence or cross-room rankings.                                                                                                                                                                                           |
| `api/src/playback-telemetry.test.ts`, `api/src/repositories/host-telemetry.test.ts`, `tests/e2e/party.mjs`             | Extend existing characterisation, permission and browser tests. Add independent fixtures for permitted sources, job races, ranking quality and eligibility changes.                                                                                                                                                                                                                    |
| `compose.yaml`, `Makefile`, `api/src/config/schema.ts`, `shared/src/index.ts`                                          | Reuse health checks, typed settings and named limits. Add a dedicated worker image and role for cost isolation, scheduling and least privilege. Keep contracts dependency-free across workspaces.                                                                                                                                                                                      |

**F2.1 recheck at `6e587bf`.** Searched shared contracts, API services, migrations, tests and Compose for worker jobs, lease claims, budget reservations and peer review. None supports durable council work. Reuse Knex, PostgreSQL 17, Zod, the existing Node runtime and the explicit transition pattern. The DJ adapter and insight verifier depend on application data and cannot run in the isolated simulation. Use a separate worker entry point and migration catalogue for fictional inputs. The worker never imports API code. The application does not connect to the simulator.

### Threat model

Apply the repository's `SECURITY_BY_DEFAULT.md` controls for least privilege, input validation, access checks, secret handling and logging. The owner must approve the data register, retention schedule and permitted surfaces before real-user processing.

| Asset and boundary                                   | Risk                                                                                                            | Control and required proof                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listener events crossing from browser to storage     | Guest, automation or tampered events look like deliberate host choices                                          | Derive actor and ownership server-side. Validate room, event type, exposure and source. Test spoofed actor, changed owner, guest, replay and missing context.                                                                                                                                            |
| Private profiles crossing rooms, sessions or clients | A guest, another account or a shared cache reveals taste or evidence                                            | Scope every query and published view. Test two accounts, two rooms under one owner, guest denial and cache reuse. No profile fields or reasons in shared room, chat, announcement or trace payloads.                                                                                                     |
| Worker reading stored data                           | Excess access to OAuth credentials, private messages or ineligible history                                      | Restricted database views and roles, explicit field allowlist and no browser access. Test denied reads and capture outbound requests with synthetic markers.                                                                                                                                             |
| Mandatory profiling and eligibility                  | A client alters the policy, old data enters a build or a restricted profile keeps serving                       | Bind every job and result to server-derived eligibility, purpose and source revisions. Test forged settings, pre-launch history, account exit, restrictions and delayed results after reinstatement.                                                                                                     |
| Council members, reviewers and chair                 | Prompt injection through a peer, disclosure to an unapproved recipient, correlated mistakes or multiplying cost | Treat every submission as untrusted data. Scope facts to each job, remove identifying metadata, allowlist every model and processor, disable tools and bound all calls. Test an injected peer, unanimous false claims, an unapproved route, cross-account citations and a late chair after cancellation. |
| Data sent to a provider or returned by a model       | Disallowed content, injection through text, unsupported evidence or invented claims                             | Local processing by default. Any approved external processor receives only eligible fields. Bound inputs, validate schema and evidence references, recompute numbers and escape output. Reject unsupported drift or instructions.                                                                        |
| Jobs, credentials and costs                          | Duplicate work, late publication, exhausted budget or leaked secrets                                            | Atomic claims and reservations, deadlines, heartbeat, bounded retries and per-purpose stop switches. Run non-root with a read-only root and no published ports. Inject only required secrets. Log counts and error codes.                                                                                |
| Offers and reports crossing the commercial boundary  | Hidden paid influence, re-identification or unauthorised matching                                               | Separate consent, clearly marked offers, frequency limits, restricted reporting and small-group suppression. Test repeated queries, withdrawal, refunds and absence of personal exports.                                                                                                                 |

**F2.1 enforcement.** A dedicated internal Docker network and separate PostgreSQL store keep the synthetic worker away from credentials, raw listener records and provider networks. Keep the bootstrap superuser inside PostgreSQL. Use a distinct non-superuser for migration and fixture commands. Reject elevated operator flags on every command. Give the runner no operator, migration or application credentials. Require immutable input versions and recheck the current scope, stop state, lease and expiry before dispatch and publication. Record dispatches before computation. An uncertain response cannot authorise another charge. Restrict the council to local evidence identifiers and typed signals. Exercise late replies, forged claims and stale leases through the worker interfaces. Do not log raw responses.

**F1.1 enforcement.** The test-only API accepts strict, authenticated requests after the existing origin check. It resolves the account from the session and validates issued identifiers against current ownership, eligibility and playback events. A browser cannot declare its own role or grant core access. Keep evidence out of shared party responses. No new database role, model access or deployment permission is granted.

Out of scope are raw audio collection from listeners, sensitive-trait inference, precise whereabouts, cross-service identity matching and personalised pricing. Core profiling gives no authority for marketing or research.

## Event and feature contracts

1. **Observation.** Record an immutable event key, source record reference, occurrence and receipt times, scope, account, room where relevant, pseudonymous session, actor, action, origin, authorised track reference, eligibility revision and rights reference. Minimise optional fields by event kind. A DJ edit, volume change or room close may have no song.
2. **DJ decision and opportunity.** Record a decision ID, room and DJ revision, selection source (AI DJ, Encore fallback, host or guest), candidate alternatives, MI version and chosen recording. Retain a durable exposure ID with surface, rank, reason, policy and treatment. Link that decision to its queue item, visible offer when applicable and each distinct playback attempt. Keep presentation, automatic placement and actual start separate. An offer needs client-confirmed visibility to count as an impression. A direct rotation pick needs no visible suggestion. Record commercial exposures separately.
3. **Action.** Keep the person who chose the song separate from whoever acted during playback. Match each observation to the active attempt and actual Spotify recording. Deduplicate overlapping Encore commands and player callbacks, including across tabs. Reject stale matches after replays, DJ changes and handovers. An unexpected player advance or mismatched recording cannot be credited to the DJ decision. Unknown intent stays unknown.
4. **Feature.** Store provider-qualified track key, descriptor, value or distribution, provenance, extraction version, confidence and allowed purposes. Cache reusable catalogue facts separately from behaviour. Never copy a person’s reaction into a shared song feature.
5. **Outcome.** Score only after a predeclared observation window. Keep missing follow-up distinct from rejection. Record later deliberate replays, repeated discovery, corrections and, in the separate commercial store, confirmed conversion or refund. Each outcome contributes once under the declared attribution rule.

| Observed event                                                | Initial interpretation                    | Required safeguard                                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explicit like, deliberate replay, manual selection or move up | Positive evidence of varying strength     | Distinguish deliberate choice from repeat mode, autoplay, retries and duplicate reports. An unlike withdraws the like.                                                  |
| Repeated early skips, dismissals or removal                   | Potential negative evidence               | Use fraction heard when available. Discount interruptions, playback errors and context changes.                                                                         |
| Mute or unmute                                                | Enforce the current exclusion immediately | Account-wide mutes remain a playback constraint. Only eligible, room-attributed evidence informs that room. Unmuting is not a like.                                     |
| Completion or an unattended session                           | Weak, contextual evidence                 | A complete play alone cannot establish preference. Never count a preview as a full track.                                                                               |
| Automatic top-up, guest request or an unshown suggestion      | No evidence of host preference            | The host browser sends automatic `queue-add` events with `origin: dj-pick`. Actor class alone cannot establish intent. Count a later deliberate host action separately. |
| Pause, resume, volume, DJ change or feature navigation        | Context or product use                    | Do not treat as a dislike or buying intent. Use only the fields needed for the approved question.                                                                       |

### Computation and publication

- Use PostgreSQL as the durable queue. Propose one `worker_jobs` table shared with Phase 12, with typed job kinds and scoped uniqueness. Keep private inputs in restricted domain tables. Phase 11 kinds cover feature enrichment, listener builds, room updates, session scoring and evaluation. Separate privileges and budgets from Phase 12 generation. No raw personal data in generic job payloads.
- The worker scans eligible, committed events in bounded batches using a durable cursor and idempotent reconciliation for late commits. Manual refresh writes a deduplicated request. Coalesce work per purpose, scope, eligibility revision and applicable permission version. Reconcile demand that arrives during a build before marking it satisfied. Avoid per-event counts in the API.
- Model jobs explicitly as queued, claimed, running, retrying, succeeded, cancelled or failed. Claim under a transaction with `FOR UPDATE SKIP LOCKED`. Atomically reserve account and global budgets. Reclaim expired leases with a new claim token. Use bounded backoff and reject late results from a previous lease, older input window or obsolete eligibility revision.
- Publish immutable snapshots, authorised evidence references and the current-version pointer in one transaction. Recheck source rights, eligibility, any required optional permission, room ownership and input revision inside that transaction. A failure preserves the last eligible snapshot only until its expiry. Without one, return the ordinary unpersonalised behaviour.
- Store separate tables for eligibility intervals, optional purpose grants, exposure and outcome links, catalogue features, fingerprint versions, corrections, evaluations and restricted commercial outcomes. Use existing event tables by reference. Define foreign keys, soft deletion, unique constraints, query plans and reversible migrations before each table ships. Rollback must preserve recorded data.
- Put typed settings under `fingerprint` and `worker`. Add a versioned council configuration for task enablement, three distinct model identities, chair, permitted processors, prompt and schema versions, per-round deadlines and token and cost limits. Use a simulated adapter by default. Include default-off operator rollout switches, approved sources, minimum evidence, time windows, decay, session expiry, drift bounds, maximum staleness, refresh thresholds, model versions, poll and lease timings, retries, cost caps, minimum cohort sizes and history pagination. Validate ranges at startup. Keep defaults in shared named constants and document overrides. Record enabled versions with every output.

### Prediction, explanation and feedback

For the first version, learn separately for each eligible listener. Do not train a shared model on personal histories. Use a deterministic, versioned scoring rule as the reference implementation. Each estimate records its feature, scope, window, weighted evidence for and against, independent track and session counts, confidence, last update and supporting event references. Each prediction records the candidate, model version, eligible alternatives, predicted outcome, confidence and a reason code. Distinguish the observed response from the predicted one.

Start with an interpretable baseline. For each eligible opportunity estimate the likelihood of a deliberate return, with a separate uncertainty measure. Compare features against what the listener was offered. Weight recent, deliberate evidence more highly, cap repeated observations and shrink sparse estimates towards a neutral prior. Keep separate estimates of affinity and confidence. A single play cannot create a strong preference.

Test interactions such as energy × vocal style against the simpler model. Evaluate on later sessions, holding out artists as a separate discovery test. Use only information available when each prediction was made. Compare listeners with sparse histories separately. Promote complexity only when it improves held-out results and calibration.

The worker publishes scores for a bounded set of Spotify candidates. The AI DJ decides which eligible song to play next. It records the listener, room, session when relevant, eligibility and rights versions, DJ version, fingerprint version, expiry and candidate IDs in a restricted serving view. At read time, an expired or mismatched version is unusable. Only the selected track reaches the shared room. The DJ enforces access, settings, mutes, exclusions and availability at selection time. Keep genre drift within an approved musical neighbourhood, with minimum independent support, confidence and a cap on adjacent genres. Do not override a hard style restriction. Mix in controlled exploration, record selection probability where randomised, and test for narrowing variety.

Each explanation links to valid, scoped evidence and includes contrary examples or uncertainty where material. Private history shows what changed and why. An explicit correction takes priority over inference and survives a rebuild. Do not send listener profiles to `pick_ideas`, `pick_fits` or chat in the baseline design.

## Measuring value

**Primary listening outcome, proposed for approval.** For each eligible listener assigned to a trial, measure whether they deliberately replay at least one newly recommended track in a later session within seven days of the first eligible opportunity. Count each listener once. Report the share by assigned group, including people who received no recommendation. Distinguish those never known to have heard the song from those who explicitly report it is new. Only compare groups after equal follow-up.

Also report visible recommendations, deliberate accepts per visible recommendation, skips by fraction heard, unique artists, repeated use, corrections, complaints, account exits, failed playback, serving latency, worker lag and cost per active eligible listener. Separate coverage from accuracy. Track whether each model’s predicted probabilities match observed outcomes. Investigate any apparent uplift concentrated in a few heavy listeners.

**First commercial experiment, proposed.** Test premium discovery in Encore with Spotify playback held constant. Before enrolment, record the audience, baseline, treatment, randomisation unit, minimum worthwhile lift, sample size, duration, refund window, cost assumptions, stop conditions and privacy review. Assign by listener across rooms. Keep the same catalogue and ordinary ranking rules in both groups. Freeze assignment and model versions. A pilot with too little evidence is inconclusive.

For each group, subtract refunds, partner fees, licensing, serving, model and other incremental costs from gross revenue. Divide by all listeners assigned to that group. Subtract the control result from the treatment result to estimate incremental net contribution per assigned listener. Track paid retention as well as first payment. A click is not a sale. Keep verified orders, cancellations and refunds distinct. Report uncertainty and do not expand a trial unless it clears the agreed improvement and listener safeguards.

Later options include licensed artist research, concert or merchandise referrals, and personalised generated music. Evaluate each separately. Each needs a willing customer, permitted catalogue and surface, agreed attribution window and consent. Do not assume demand or revenue. No individual-level reports for partners.

## Dependencies and delivery order

| Workstream                 | Coordination required                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 13 MU1 and MU2       | Reuse merged playback and suggestion behaviour. Keep the delayed-event, repeated-offer and DJ-switch regressions.                                                                                                                        |
| Phase 13 MU3, MU7 and MU8  | Keep sign-in, admission and presence independent of worker availability. Recheck ownership when a session changes. Coordinate notice delivery and changes to routes or shared contracts.                                                 |
| Phase 13 MU4 and MU5       | Align completion semantics before using them as outcome labels. Integrate steering after MU5 settles the picker batch lifecycle. Include room, DJ version, eligibility revision, rights version and fingerprint version in invalidation. |
| Phase 13 MU6, MU9 and MU10 | Keep explanations out of spoken announcements. Coordinate queue, soft-delete, rate-limit, player and DJ editor changes. No need to wait for every Phase 13 PR to design or test the worker.                                              |
| Phase 12 G1.1              | Coordinate `worker/`, `Dockerfile.worker`, `worker_jobs`, Compose and health checks if both phases proceed. Phase 11 can supply the foundation independently. Keep processes, roles, writable mounts and provider keys separate.         |
| Phase 12 and 12A           | Deferred. Spotify handles all Phase 11 playback. No generated song, independent catalogue, ElevenLabs call or player handover is required. Keep any future experiment’s event attribution separate.                                      |

### Delivery rules for every stage

F0.1 is the documentation-only plan PR. Each later stage has one implementation unit, one branch and one PR. Use `plan/musical-fingerprint/phase-<n>-F<n>.1-<name>` from the latest `main`. Include the unit ID in the branch and PR description. Record the exact step ID, branch, PR, SHA, results, failures and reviewer decision with the step. Do not begin F0.1 until explicit plan approval is recorded. Start F1.1 only after the plan PR merges. Recheck gates and mark a stage in progress before starting it. Treat enabled data sources, external processing, commercial launches and deployment as separate decisions.

Write failing tests before behaviour changes. Use isolated PostgreSQL for database work, including migrations on a fresh schema and a populated upgrade path. Run `npm run check` at each exact head, plus `npm run test:e2e` for browser and playback changes. Build and run locally through Docker Compose. Verify the worker heartbeat, app and `/api/health` where applicable. Run required security checks. Prior PR exceptions do not carry over. Each PR requires a different-model independent review, an explicit merge decision, current owner approval on GitHub and resolution of blocking findings. Keep private evidence, local paths and credentials out of public artefacts.

## First experiment and decisions before live use

| Decision                 | F0.1 baseline                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listener and buyer       | One fictional adult host in two rooms. The proposed buyer is a returning host considering premium discovery. There is no offer or payment in this unit.                                                                                                                                                                                            |
| Question                 | Can the worker distinguish an intentional replay from repeated DJ exposure and avoid attributing a room preference to the entire account?                                                                                                                                                                                                          |
| Inputs                   | Invented recording IDs, a DJ revision and decision, room and attempt IDs, coarse timing, playback outcome, actor, explicit control and musical descriptors. No audio or real account history.                                                                                                                                                      |
| Recipients and retention | The worked example lives in this document. Future scripted runs stay local and use isolated test storage. No external recipient, live retention period or production collection is approved.                                                                                                                                                       |
| Success and stop rule    | All scripted outcomes below must match. A fabricated claim, cross-room leak, unauthorised call or excess request stops evaluation. Determine sample size, improvement threshold and budget before a live study.                                                                                                                                    |
| Ownership                | Phase 11 F2.1 owns the worker foundation unless a merged shared implementation already exists. Coordinate any shared contract before coding.                                                                                                                                                                                                       |
| Live decision            | Mandatory profiling is a design requirement. Legal basis, Spotify permissions, verified notice delivery, handling of existing accounts, access, exit, retention and separate permissions for experiments and recipients are unresolved. Keep live collection, external inference, partner disclosure and commercial trials disabled until cleared. |

### Scripted trace for review

In room A, the DJ proposes fictional recording R1 at decision D1. Simulated Spotify resolution returns R1. The automatic queue entry starts attempt P1. The host later deliberately replays R1 in a new session as P2. Count one deliberate return, even if two browser tabs report P2. In room B the same DJ queues R1 automatically. The player fails before the start. Record a failed delivery and no preference. A guest request and an automatic repeat each contribute zero host choices.

Ignore an event from before the eligible interval. If the account becomes restricted while the chair is working, reject the late result and invalidate the affected view. A partner requesting the host’s evidence receives nothing. For the council examples above, keep both musical explanations tentative on a tie, discard the unsupported artist claim, scope the quieter preference to its room and use the baseline if the chair fails. Three opinions plus three reviews plus one synthesis give seven requests at most per analysis. This is a paper walkthrough with no model calls or live listener data.

## Phase 11.0 · Commercial objectives, rights and eligibility

### Status

🟣 Other — merged with a verification gap

- Step: F0.1\
  Status: 🟪 Other — merged with a verification gap\
  Implementation action: Agree the first listener segment, musical question, buyer, catalogue and success criteria. Document whether mandatory profiling is permitted, the minimum inputs across rooms, notice for new and existing listeners, account exit, retention, optional purposes and recipients. Assign ownership of the worker foundation. Prepare the public plan for review. Define the council protocol, permitted inputs by stage and evaluation baselines. Start with scripted evidence and responses.\
  Verification action: Trace one simulated DJ selection from proposal through Spotify resolution, playback and deliberate replay. Compare it with a failed start, a guest request and an automatic repeat. Check prior history, a restriction during a build and a blocked partner export. Record each live-use decision separately. Run the plan and repository text checks before publication. Walk through the three council examples, a tied review and a failed chair. Verify the seven-call limit and the absence of any real provider request in this step.\
  Evidence: Branch `plan/musical-fingerprint/phase-0-F0.1-plan`, [PR #392](https://github.com/jwilliams99/encore-ai-dj/pull/392). The documentation walkthrough covers the scripted trace, panel disagreement and failed chair. At `1abb99a`, `npm run check` passed with 775 tests and both builds on isolated PostgreSQL. The new document had no scanner findings. Existing security findings remain unresolved. [Independent review](https://github.com/jwilliams99/encore-ai-dj/pull/392#pullrequestreview-6569703497) and both 775-test runs covered `2b6e551`. After #383 landed, the branch moved to `7651ced` and the owner merged it as [`3207b49`](https://github.com/jwilliams99/encore-ai-dj/commit/3207b49e9a28b72b2875b3a0e3f886ffb9f99e98). The [post-merge check](https://github.com/jwilliams99/encore-ai-dj/pull/392#issuecomment-8243194475) stopped at README formatting. The plan was unchanged. GitHub lacked a new independent decision and the required owner approval comment at the final head. The exception expired on merge.

**Validation boundary** — A reviewer can trace each output to permitted inputs. The live trial stays blocked until mandatory processing, notice, listener rights, exit and retention are cleared for the surface and market and the experiment has a written stop rule.

**Merge boundary** — Documentation only. Record the human approver and local approval time. No permission to collect or commercialise live data follows from merging this document.

## Phase 11.1 · Eligible telemetry and listener rights

### Status

🟣 Other — merged with an approval wording gap

Jason Williams approved F1.1 on 31 December 2026 (Australia/Sydney). Use synthetic data only. Live processing, external calls, deployment, CI changes and new gate exceptions remain outside this approval.

- Step: F1.1\
  Status: 🟪 Other — merged with an approval wording gap\
  Implementation action: Link DJ decisions, Spotify recording IDs, queue entries, attempts and listener responses. Close only verified gaps. Add notices, account eligibility, rights handling, separate optional permissions, exposure IDs and action linkage. Define each signal’s owner, trigger, exclusions and retention. Keep live processing disabled at deployment level pending authorisation.\
  Verification action: Test automatic coverage across rooms for new and existing accounts, notice timing, pre-launch history, account exit, restrictions and reinstatement. Check that no UI or API sets a core preference, including forged requests. Test host, guest and automated actions, duplicate play reports across tabs, late events, unshown offers, same-song re-offers, nullable history and migration rollback.\
  Evidence: Branch `plan/musical-fingerprint/phase-1-F1.1-evidence` from `ba46401`. [Coordination](https://github.com/jwilliams99/encore-ai-dj/discussions/393#discussioncomment-20933166). Rechecked the prior art and threat model. Migration 0025 adds sign-in history only. Reuse server-derived playback actors and event IDs, room ownership and revision, strict request schemas and soft-delete helpers. Existing playback events lack notice and rights revisions, stable exposure identities and attempt linkage. No legacy event is eligible by default.

Verification at `6098a94` passed on isolated PostgreSQL. `npm run check` passed all 791 tests with no skips, both builds and 0.96% duplication. `npm run test:e2e` passed in Chromium with simulated providers and the site passed at six widths with both text sizes. The trial used no live listener data. PostgreSQL query plans for the account, permissions, exposure, attempt and observation lookups used indexes on an empty migrated schema. This does not measure production performance.

**Earlier push block.** On 31 December 2026 (Australia/Sydney), Gitleaks found no matches in the 14 branch commits at `6098a94`. TruffleHog found none in the changed files with verification disabled. The full history still contains the same [11 matches](https://github.com/jwilliams99/encore-ai-dj/issues/291#issuecomment-8242303566). Semgrep scanned all 12 changed files with no findings there. Across the tree it reported four inherited errors, eight warnings, one informational finding and one scanner lexical error. The dependency audit reported two moderate advisories. CI was disabled. The #392 exception expired at merge. The branch stayed local pending remediation.

**Merge record.** [#409](https://github.com/jwilliams99/encore-ai-dj/pull/409) merged on 2 January 2027 at 14:56 Australia/Sydney as `6e587bf`. Its tree matches `748c535`. Author and [independent reviewer](https://github.com/jwilliams99/encore-ai-dj/pull/409#issuecomment-8297857191) passed 796 tests without skips, both builds and the Chromium suite. The reviewer approved that head. The [owner comment](https://github.com/jwilliams99/encore-ai-dj/pull/409#issuecomment-8298279734) said “approved to merge”, differing from the required “Approved for merge”. This record grants no retrospective waiver.

**Integration on 2 January 2027.** [#395](https://github.com/jwilliams99/encore-ai-dj/pull/395) removed the four inherited errors on main. Commit `aa09b0b` integrated `10e3214` and retained both sets of README guidance. [Coordination with #401](https://github.com/jwilliams99/encore-ai-dj/discussions/402#discussioncomment-21003002) reserves 0026 for guest sessions. The unpublished MI migration moves to 0027 without changing the schema. At `bc6a661` the named rollback failed because 0027 was absent. After the rename all six MI tests and the soft-delete guard passed. The migration test now covers all six tables. In separate PostgreSQL schemas the two migrations applied together, with the guest migration first and with MI first. Both rolled back and reapplied in all three cases. These checks used the guest migration at `537b6a4` without adding guest code to F1.1. Recheck the combined API, contracts and tests before the second PR merges.

The [historical register](../../README.md#historical-gitleaks-matches-for-s1-and-f11) and [remote checks](../../README.md#temporary-exception-for-phase-111-evidence) have separate, time-limited decisions. Keep live processing disabled. Record the final checks, head and review decision on the PR.

### F1.1 synthetic contracts

Only a test harness can inject an evidence database into `createApi`. The deployed server supplies none. Even with injection, the configuration must identify a test environment. No UI, model, background process, Spotify account or operator setting enables collection. The existing playback endpoints continue to work without these contracts.

The fixture supplies a fictional notice delivery time, join date, policy, rights reference, expiry and decision context. A new listener needs a notice before joining. An existing listener needs a notice before the change takes effect. Verify real delivery, lawful use, retention and exit separately before considering any rollout. A simulated exit invalidates eligibility. A rights request records an acknowledgement only. It neither deletes an account nor fulfils a legal request.

| Signal and owner                          | Trigger                                                                                                                                                   | Exclusions and retention                                                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notice and eligibility · server           | The trusted fixture records a versioned notice, restriction, reinstatement or exit.                                                                       | No client eligibility switch, pre-interval history or earlier revision. Retain the revision trail for the fixture lifetime.                                               |
| Optional use or rights request · listener | An authenticated request records a permission revision or a distinct request category.                                                                    | No impersonation, no effect on core coverage, no external recipient. Retain the receipt for the fixture lifetime.                                                         |
| Decision and exposure · selector          | The fixture submits a decision for an owned room, DJ and revision. The server assigns fresh identifiers. A visible report identifies an exact suggestion. | A placement alone proves no impression. No late or superseded confirmation. Keep the references for the fixture lifetime.                                                 |
| Queue action · server                     | The committed queue row and its playback event agree on the actor, recording, room, DJ and origin.                                                        | Count only deliberate host choices. Keep guest placement, automation and unknown intent separate. Retain event references for the fixture lifetime.                       |
| Attempt and response · player             | A matching server command issues an attempt. The authenticated player reports a start or failure for its actual recording.                                | Count a delivery result once. No credit after a revision gap, including unrelated queue edits. A missing response remains unknown. Retain links for the fixture lifetime. |

**Storage and checks.** Migration 0027 adds six tables with account scope, foreign keys and soft deletion. Account locks serialise updates. The account and revision prefix supports access and observation reads. Unique event, queue and attempt references prevent duplicate credit. Rollback refuses to discard recorded data. Synthetic tests remove their isolated schemas. Existing telemetry retention is unchanged.

**Observed tests.** The failing commits `c686afd`, `6e96e7b`, `152c81b`, `4d3e7d6`, `89783cc` and `3a66175` precede their respective fixes `7f79596`, `b1bdedf`, `d67976a`, `09fc6e9`, `78b673c` and `45af591`. Six MI tests and the soft-delete query guard passed at the final implementation change. An earlier broad run encountered a rollback test that assumed 0023 was the last migration after removing 0024 and 0025. Pinning the test to 0023 restored its data-loss assertion. These results predate the security remediation and the separate F1.1 decision below.

**Validation boundary** — A deliberate eligible host selection contributes positive evidence automatically. An automatic queue fill and a guest request do not. A second account cannot access the first account’s records. Declining all optional uses leaves the core profile active.

**Merge boundary** — Event, notice and eligibility contracts only. Existing playback remains usable while rollout is disabled.

## Phase 11.2 · Independent worker and durable jobs

### Status

🟡 In Progress

Jason Williams approved F2.1 on 2 January 2027 at 14:57 Australia/Sydney. Infrastructure and fictional jobs only. Live processing, paid calls, deployments and CI changes remain disabled.

- Step: F2.1\
  Status: ⏳ In Progress\
  Implementation action: Build or reuse the shared worker foundation. Implement polling, job transitions, atomic budgets, restricted roles, stale-claim rejection, coalescing, heartbeat and an operator stop switch. Document container start, recovery and rollback. Add the common council runner, simulated model adapter, immutable round IDs, anonymous peer routing, chair validation and deterministic fallback.\
  Verification action: Race two workers for one job and two rooms for the final budget slot. Crash after claim and after computation. Test late commits, retries, lease expiry, account exit, rights expiry, worker restart and new events during a build. Confirm the API neither waits for the worker nor performs a build. Test three independent inputs, shuffled anonymous reviews without self-ranking, duplicate models, ties, missing members, injected peer text, forged citations, overspend, replay after crash and a late chair. Assert zero network requests with the simulated adapter.\
  Evidence: Branch `plan/musical-fingerprint/phase-2-F2.1-worker` from `6e587bf`. [Coordination](https://github.com/jwilliams99/encore-ai-dj/discussions/410#discussioncomment-21004113). Verify through isolated PostgreSQL, the job and council interfaces and local Docker Compose health checks.

**Validation boundary** — One eligible publication for each input version. No duplicate charges in the simulated budget. With the worker offline, the ordinary DJ still works. A lost provider response must not trigger an unbounded paid retry.

**Merge boundary** — Infrastructure and synthetic jobs only. No live model traffic or home deployment.

**F2.1 verification on 2 January 2027.** Tested the simulation without application credentials, listener records or a model provider. The [operator runbook](../../worker/README.md) covers configuration, limits and recovery. The worker has a dedicated migration history and one fictional job kind. The current room revision stands for the entire synthetic rights decision and evidence window. Real eligibility, task-specific settings and integration with Phase 12 are outside this unit.

- Council `0d229b2` → `6285f19`, lifecycle `d7be2eb` → `519d765`, database `780a0d1` → `fae9d96` and container `cb861c4` → `2fef508` each started with failing tests. Tested concurrent claims and budget limits, lease recovery, restricted roles, rollback, pause, expiry, account exit, replacement, uncertain replies and anonymous review. The scripted council makes no provider calls.
- The first Compose bootstrap failed on a non-executable mount. `83ff3fc` → `b64d9ec` moved role creation to PostgreSQL’s SQL loader. The first image scan found 26 high results in Alpine and bundled npm tools. `7979e5e` → `d751d97` updated runtime packages and confined npm to the build stage. On a fresh volume, Compose started paused and healthy. One fictional job produced one tentative finding from seven simulated calls as a non-root worker.
- `d2a8c6e` reproduced a read that returned expired evidence and a missing fallback reason. Recheck expiry after reading the snapshot and record only the failed round or budget category. All 17 worker tests passed after the fix, including a late transaction commit and replacement during review. Record exact-head suite, browser and scan results on the PR before review. Keep live processing off.

**[PR #411 role remediation](https://github.com/jwilliams99/encore-ai-dj/pull/411#issuecomment-8300134981).** The PostgreSQL image made its initial login a superuser. The initial runbook reused it for routine commands. The configuration test and a new Docker test reproduced this at `d3464a4`, including all six elevated flags. Keep the initial login separate. Grant the operator only connection to the fixture database and usage and creation in its public schema. Keep previous volumes offline. Test denied cluster operations and normal migrations, reject a subsequently elevated role and request a fresh independent decision.

**[PR #411 verification follow-up](https://github.com/jwilliams99/encore-ai-dj/pull/411#issuecomment-8300718840).** The second review confirmed the operator fix at `ca77cd4`. Its 814 host tests excluded the nested Docker privilege test, which had only run separately. Add a guard for the missing step. Run `npm run test:worker:roles` sequentially after the host tests in `npm run check` and require success before building. Record both counts on the PR.

## Phase 11.3 · Musical feature enrichment

### Status

🔵 Not Started

- Step: F3.1\
  Status: 📝 Pending Approval\
  Implementation action: Build versioned musical descriptors keyed to each Spotify recording. Start with style, energy, rhythm, vocal character and instrumentation where supported. Measure coverage and confidence for each dimension. Run the recording council on evidence about the exact recording. Add a disabled worker-only model adapter with a fixed list of approved routes. Use recorded synthetic replies in tests and keep real requests subject to separate approval.\
  Verification action: Test identical titles by different artists, live and studio versions, conflicting tags, missing values, expiry and cache invalidation. Verify that recording lookups carry no private listener context. Compare with a labelled reference set by dimension. Reject a unanimous but unsupported vocal descriptor and abstain when only a title is available. Confirm that missing credentials, unapproved routes and the disabled switch prevent outbound calls.\
  Evidence: _pending_

**Validation boundary** — Each feature can be traced to its recording, source and extraction version. Publish coverage and accuracy by dimension, including unknowns.

**Merge boundary** — Reusable musical descriptors only. No listener ranking or external use without clearance.

## Phase 11.4 · Individual, room, session and historical fingerprints

### Status

🔵 Not Started

- Step: F4.1\
  Status: 📝 Pending Approval\
  Implementation action: Build scoped estimates, evidence links, prior versions and a private listener view. Support empty, restricted, building, ready, stale and failed states, paged history, correction and refresh. Apply the taste council separately to individual, room, session and historical hypotheses.\
  Verification action: Test opposite tastes in two rooms, a new listener, one dominant artist, a temporary change, explicit dislikes, correction, inactivity expiry, account restrictions, hidden records and two owners sharing a DJ name. Verify guest denial, private explanations and recovery from a failed rebuild. Replay the worked example. Verify that a room preference stays local and repeated model opinions add no listener evidence.\
  Evidence: _pending_

**Validation boundary** — Two eligible rooms contribute to one profile automatically while preserving distinct room estimates. Every displayed preference has eligible evidence and uncertainty. Restriction prevents serving an older snapshot, including after reinstatement.

**Merge boundary** — Private understanding and controls. Ranking stays unchanged.

## Phase 11.5 · Prediction and confidence

### Status

🔵 Not Started

- Step: F5.1\
  Status: 📝 Pending Approval\
  Implementation action: Compare style-only, simple and richer models offline with the same Spotify candidates. Measure the incremental value of musical descriptors, Encore responses and optional listening history separately. Define the prediction cut-off, observation window, confidence bands and minimum improvement before examining results. Compare the prediction council with a single model and deterministic scoring for each analysis task. Keep simulated and real evaluations separate.\
  Verification action: Hold out later sessions and unseen artists. Simulate a DJ that repeatedly picks one artist without a deliberate listener response. Verify that exposure alone cannot create affinity. Check future leakage, selection bias, missing observations and sparse data. Report calibration, discovery, coverage, diversity, costs and uncertainty for each baseline. Measure disagreement, invalid claims, fallback rates and incremental cost per correct prediction.\
  Evidence: _pending_

**Validation boundary** — Reproduce scores from a fixed fixture and feature version. A model that misses the agreed criteria remains offline. Synthetic performance alone never qualifies for a live trial.

**Merge boundary** — Offline evaluation and a documented decision to proceed, simplify or stop.

## Phase 11.6 · Personalised DJ and discovery

### Status

🔵 Not Started

- Step: F6.1\
  Status: 📝 Pending Approval\
  Implementation action: After MU5 coordination, let Encore’s AI DJ use the worker’s room scores behind a default-off operator switch. Preserve request priority, generic seeds, style limits and exclusions. Resolve the final selection to a playable Spotify recording and explain it privately. Precompute verified council explanations in the worker.\
  Verification action: Trace the DJ’s intended recording through the queue to the Spotify player. Test unavailable recordings, wrong versions, no playable result, stale callbacks, DJ changes, lost eligibility, cached batches, mutes, repeats and worker outages. Verify unchanged behaviour when disabled and no private data in guest payloads. Run the browser journey and check real playback if transport changes. Hold the chair response open and confirm the DJ can pick and play without waiting.\
  Evidence: _pending_

**Validation boundary** — An old result cannot steer a new session or another room. The ordinary DJ handles sparse evidence, expired rights or outages automatically. Listeners cannot select that fallback to disable profiling. No private features reach DJ prompts or shared explanations. Private MI inputs remain within their authorised worker scope. Run the listening experiment only on an approved surface.

**Merge boundary** — Ship disabled. Separately record the authorised pilot, its results and the decision before expansion.

## Phase 11.7 · Commercial affinity and attribution

### Status

🔵 Not Started

- Step: F7.1\
  Status: 📝 Pending Approval\
  Implementation action: Implement an isolated experiment harness for one approved customer question. Separate treatment, opportunity, outcome and cost records. Start with synthetic purchases, reversals and holdouts. No live checkout, advertising or partner transfer. Run the commercial council on approved aggregate results only.\
  Verification action: Test group stability across rooms, non-exposure, duplicate callbacks, cancellations, refunds, attribution expiry, withdrawal from the commercial trial, spend limits and a negative-margin trial. Verify commercial fields never affect organic music selection. Reject a chair that claims incremental lift from clicks alone.\
  Evidence: _pending_

**Validation boundary** — An independent reviewer can reproduce net contribution and distinguish an attributable transaction from evidence of incremental lift. Listeners who decline the commercial trial keep core personalised discovery.

**Merge boundary** — Evaluation capability only. A real offer requires authorisation for that use in Encore, a privacy review, any necessary partner agreement and an explicit go-live decision.

## Phase 11.8 · Aggregate audience intelligence and reporting

### Status

🔵 Not Started

- Step: F8.1\
  Status: 📝 Pending Approval\
  Implementation action: Add a restricted operator report for approved cohort questions. Use fixed groups, minimum distinct-listener thresholds, bounded contribution per listener and controls on overlapping queries. Show sample size, uncertainty, scope and limitations only where safe. Run the reporting council on the same suppressed aggregate view.\
  Verification action: Test small and overlapping groups, differencing across releases, repeat requests, withdrawal of research permission, rare combinations, excessive individual contribution and attempts to export personal records. Verify report totals against a known fixture and run the rollback exercise. Verify that no council round receives a suppressed cell or can introduce unverified numbers.\
  Evidence: _pending_

**Validation boundary** — A report can answer an approved audience question without exposing individual profiles or raw evidence. Withhold uncertain or identifying results. Document operating cost, model quality and a commercial go, revise or stop decision.

**Merge boundary** — No partner-facing release without separate approval. After every unit merges and all acceptance evidence is recorded, set the completion time and move the plan to `docs/ai-planning/complete/`.

## Deviations

### F0.1 · Documentation-only gate exception

- Date: 2026-12-31 14:00 Australia/Sydney
- Recorded by: Codex, F0.1 author
- Deviation: The owner accepted the unavailable remote checks and the inherited results below for [PR #392](https://github.com/jwilliams99/encore-ai-dj/pull/392) only. Scope is limited to this plan and the [README exception](../../README.md#temporary-exception-for-pr-392).
- Reason: The CI workflow is manually disabled. The [independent review](https://github.com/jwilliams99/encore-ai-dj/pull/392#pullrequestreview-6569419860) found no plan defect at `d58ef7f` and held the merge on the outstanding gates. The documentation changes do not alter the affected code.
- Impact: F0.1 only. Jason Williams owns the exception until merge, closure or 7 January 2027 at 14:00 Australia/Sydney, whichever comes first. No effect on later units, scanner settings, CI configuration, live processing or deployment.
- Remedy: Accepted Risk for this documentation review. Keep the findings open for separate remediation. Report the exact-head local suite, security scans and any gaps. Reject new findings, confirmed credential exposure, other failed checks and any expanded scope. Obtain a fresh independent decision and the owner’s subsequent `Approved for merge` GitHub comment on the current head.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2026-12-31 14:00 Australia/Sydney

**Inherited baseline.** Compared with `main` at `d30889d`, the affected files were unchanged on `d58ef7f`. These are the limits of the accepted findings. Counts alone cannot establish that a result is inherited.

| Check     | Scope and disposition                                                                                                                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gitleaks  | [Issue #291 and triage](https://github.com/jwilliams99/encore-ai-dj/issues/291#issuecomment-8242303566) cover 11 historical matches in test fixtures and documentation examples, eight still present in the tracked snapshot. No evidence of a live credential was established. No detection or history changes. |
| Semgrep   | Five error-level results in existing code, covering the logging test fixture, session authentication-tag length and three brand-tool XML parsing sites. Eight warnings, one informational finding and one scanner pattern lexical error were also recorded. No additional scan failure is covered.               |
| npm audit | Two moderate results on unchanged dependencies. No new advisory is covered.                                                                                                                                                                                                                                      |

This record preserves the original review decision. Only a new independent review can update that decision. No merge approval is recorded here.

### F0.1 · Final merge and follow-up

- Date: 2026-12-31 14:37 Australia/Sydney
- Recorded by: Codex
- Deviation: The owner merged #392 after its reviewed head changed. The final head lacked the required GitHub approval comment, fresh review and verified green suite.
- Reason: Integrating #383 changed the head and joined two README sections without a blank line.
- Impact: F0.1 remains recorded as merged with a verification gap. This grants no exception for later work.
- Remedy: Preserve both entries, restore the separator in the F1.1 README update and check the resulting branch. Post-merge checks cannot establish pre-merge approval.
- Requires re-approval: no (historical record only, no change to scope or gates).
- Re-approved by: n/a
- Re-approved date: n/a

### F1.1 · Verification detail

- Date: 2026-12-31 14:55 Australia/Sydney
- Recorded by: Codex
- Deviation: Document the test-only enforcement boundary and reject playback attribution whenever a room revision is missing from the chain.
- Reason: A return to the same DJ and recording can otherwise revive an earlier placement.
- Impact: The synthetic trace may omit a valid delivery after an unrelated queue edit. No change to live playback, collection authority or the approved stage boundary.
- Remedy: Test the switch-back case. Revisit ambiguous gaps before a live trial.
- Requires re-approval: no (conservative handling of unknown intent within the approved contract).
- Re-approved by: n/a
- Re-approved date: n/a

### F1.1 · Unavailable remote checks

- Date: 2027-01-02 14:12 Australia/Sydney
- Recorded by: Codex F1.1 implementer
- Deviation: Jason Williams owns a temporary exception through 7 January 2027 (Australia/Sydney) for unavailable remote checks on the Phase 11.1 evidence PR only.
- Reason: The owner directed that CI remain disabled.
- Impact: No change to workflows or settings. No local failures, new findings, other PRs, review, merge, deployment or live processing are covered.
- Remedy: Verify the full suite, browser behaviour and security scans locally on the exact head. Record the results on the PR. Require independent review and subsequent owner approval. Missing checks block again after expiry.
- Requires re-approval: yes
- Re-approved by: Jason Williams
- Re-approved date: 2027-01-02 14:12 Australia/Sydney

### F1.1 · Merge record

- Date: 2027-01-02 14:56 Australia/Sydney
- Recorded by: Codex F2.1 implementer
- Deviation: The owner merged #409 after a comment with different approval wording.
- Reason: The comment used “approved to merge” instead of “Approved for merge”.
- Impact: The reviewed tree was unchanged. No exception carries forward.
- Remedy: Keep the wording gap on record and verify the required wording on the next PR.
- Requires re-approval: no (historical record)
- Re-approved by: n/a
- Re-approved date: n/a

### F2.1 · Local verification

- Date: 2027-01-02 14:59 Australia/Sydney
- Recorded by: Codex F2.1 implementer
- Deviation: The [F2.1-only exception](../../README.md#temporary-exception-for-phase-112-worker) covers unavailable remote checks and exactly the eleven historical matches through 7 January 2027 Australia/Sydney. Jason Williams owns it.
- Reason: CI stays disabled and the previously recorded historical locations remain in Git.
- Impact: No new findings or other failures, other PRs, review, merge, deployment or live processing are covered.
- Remedy: Test isolated database roles, durable jobs, the council and Docker health. Check the exact head locally, compare the full historical register, obtain independent review and require subsequent owner approval.
- Requires re-approval: yes
- Re-approved by: Jason Williams (including the test boundaries and security-sensitive commits)
- Re-approved date: 2027-01-02 14:59 Australia/Sydney
