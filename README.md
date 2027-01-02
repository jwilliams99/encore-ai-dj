# Encore

Encore is a social music app built around an AI DJ. A host plays music in the browser and invites friends to request songs. Each DJ has its own genre and persona, and everything the DJ suggests on its own stays within that genre.

The independent static marketing site lives in [`site/`](site/README.md). Run `npm run build:site` to generate `site/dist` for Cloudflare Pages; the Encore application and its Docker deployment remain separate.

This is the **MySubscriptions take-home project**. Phase 1 foundation work is implemented locally in this checkout: Spotify registration, the sample party flow, display-only Spotify recent plays, MetaBrainz OAuth → ListenBrainz listens (for Musical DNA), server-side OpenRouter DJ picks limited to the DJ's genre with a Spotify genre-search fallback, Concerts/Merch stubs, and a Docker Compose environment with PostgreSQL. It is not deployed, not pushed and not yet verified with a live account-to-model run in this checkout.

## First experience

1. Sign in with Spotify. Encore opens your most recent listening room or creates an empty one. The player, DJ chat and queue are available before you choose a song.
2. Press **Play** with nothing on deck and the DJ chooses the first song in its style, then keeps at least five songs queued whenever the host has the room open (playing, paused or stopped), retrying a failed pick after 5 seconds. Ask the DJ for songs in chat, or queue them from **My music**; **Coming up** shows the queue, which the host can reorder or trim. On a phone, the room chat and **Coming up** are tabs under a compact player, and the now-playing card takes its colour from the album art. If no song is selected, the player shows the first queued song: **Play** starts it, **Next** selects it without starting audio. Queueing a song, opening the room or reloading it never starts playback.
   While music plays, the DJ keeps five songs queued (`dj.queueDepth`, from 1 to 20). People's requests always go ahead of the DJ's picks, and when a song ends the next one starts automatically. While the DJ searches for its next pick, the host sees a row at the end of Coming up saying how many more songs it is looking for, with animated bars and dots; it goes as soon as the song arrives or the search comes back empty. When Spotify rate-limits the app (429), Encore pauses all background Spotify calls for as long as Spotify asks (30 seconds if it doesn't say), and the status bar counts down to the end ("Spotify is rate limited until 27-Dec-2026 07:39: 12h 15m until the rate limit ends.", updated every 5 seconds) until it passes. To keep well inside Spotify's limits, Encore caches its Spotify lookups in Redis: a song found by title and artist is remembered for 7 days, a "not found" for 1 day, and a page of 20 genre-search songs for 6 hours (`cache.*`). Failed requests and rate limits are never cached. The DJ's genre top-ups pick from the cached page of 20, skipping songs the room has played, queued or muted, and fetch the next page only when one is used up. Without Redis (`REDIS_URL` unset, or Redis down), Encore uses a small in-memory cache or none. The host can mute a song or its artist from the mute buttons on each song in Coming up. **Mute** on the now-playing card (beside Next) mutes the song playing and moves on to the next song. The DJ never picks anything on that list, though people can still request it. The list is private to the host, kept in the database, and managed on My music. Every mute and unmute is also recorded (`GET /api/library/mute-events`, clearable with `DELETE`), private to the account.
   The chip under the now-playing label shows the room's DJ and its genre (its style, never its prompt). For the host it is a menu of their custom DJs and the built-in DJs, each with its genre; choosing one switches the room DJ. Guests see the same DJ and genre but cannot change it.
   DJ chat messages are laid out as paragraphs and lists. A song in a DJ list (written as "Song" – Artist) gets a **+** button for anyone in the room: the song is confirmed on Spotify, then added to the end of Coming up (the host's as a DJ pick, a guest's as their request). Albums, people and bands get no button.
   The AI DJ chooses its picks from the DJ's **Style** (the room's music classification) and persona alone: no chat history, listening taste or room history. A separate check rejects off-style picks, every pick must exist on Spotify by that artist, and songs already played, queued or muted are skipped. One AI request fills several queue slots. If the AI is unavailable, the DJ falls back to a Spotify search for the most specific genre in its style ("Pop punk" searches pop punk, not pop). **Ask DJ for next** uses the same picks.
   Every so often (at most every ten minutes, `dj.commentaryIntervalMs`) the DJ comments in chat on the song that's starting and teases the next one. With **DJ voice** on, the host hears it spoken over the song's intro, with the music lowered while the DJ talks. The voice plays 20% louder than the clip itself, boosted in the browser; if the browser won't start its audio engine, it plays at the clip's own level. The comment and its voice clip are prepared about a minute before the song starts, so playback never waits; if the clip isn't ready in time, the comment still appears in chat without the voice.
   When the DJ queues a song, it quietly looks for covers that artist has recorded, steered by the DJ's own style, and keeps only those it can find on Spotify. Now and then a comment carries one as a **DJ Cover Pick** card in chat (never spoken), showing the original artist when Spotify has it; the host can queue it with one tap. Each custom DJ sets how often on **My DJs** (Off, or at most every 15, 30 or 60 minutes); built-in DJs use `dj.coverIntervalMinutes` (default 30). The same cover is never suggested twice in a room. Covers are stored in the database and shared by every room, so an artist is asked about once every 30 days (`dj.coverRecheckMs`), not once per room or restart, and a room's shown covers survive restarts.
3. Use **Invite friends** to share the room. Guests sign in to chat with everyone and the DJ. They can play available previews on their own devices; only the host can reorder the queue or change the room track.
4. In **My music**, inspect display-only Spotify recent plays or connect MetaBrainz and opt in to sharing ListenBrainz listens for your Musical DNA. In the room, the host can press **Request suggestion**: like the DJ's automatic queue top-up, it picks only by the current DJ's genre. The AI picker gets the genre and the DJ's persona and nothing else: no chat history, listening data or room history. If that fails, the server searches Spotify in the DJ's genre. The server works out the genre from the room's DJ and never trusts the browser's. If nothing fitting is found, the DJ says so rather than suggesting something outside its genre. Spotify · Recent tracks and Muted use the same list as Coming up: covers, five rows visible (scroll for more) and icon buttons. A recent track has one button that adds it to the queue, or removes it once queued; a muted song or artist has one Unmute button. Covers come with Spotify's recent plays (no extra lookup) and are kept with each mute (migration 0020 backfills earlier mutes from the room's songs).

### Telemetry and data retention

User-generated data, telemetry and chat logs are kept forever for later analysis (owner direction, 26 and 28 December 2026). Their deletes are soft: the row is marked (`deleted_at`, or `closed_at` for a room) and the app stops showing it, but nothing is erased. Sessions are the exception: they are credentials (encrypted Spotify tokens), so signing out or expiry removes them, and each successful sign-in is kept as telemetry in `sign_in_events` (migration 0025: the account, provider and time, with no key or token). A guard test fails on any other hard delete. Soft deletes cover:

- Playback events, likes and unlikes, mute and unmute events, play history (`track_plays`, `listening_events`) and stored recent plays.
- What people delete themselves: playback history (`DELETE /api/playback/events`), like history (`DELETE /api/library/like-events`), mute history (`DELETE /api/library/mute-events`), listening history, their own chat messages, synced playlists, unmuted songs and artists, unliked songs and deleted custom DJs. Liking, muting or syncing the same thing again brings its row back. A deleted DJ's name can be used again.
- Chat: every message is kept. Reconnecting replays only a recent window (`chat.retentionMs`, 24 hours by default), and older messages are left out of the replay, not removed.
- Closing a room (**End party**) archives it with everything linked to it: songs, chat, covers, invitations and playback events. Each song that leaves the queue (played, removed, or cleared when the room closes) is copied to `queue_item_history` with the reason.
- Retention settings only hide rows: `retention.playbackEventMs` (0, the default, never hides playback events) and `retention.playlistMs` (synced playlists older than 30 days).

Host telemetry records how hosts handle music, to build each room's musical fingerprint later. Migration 0024 adds it. Every playback event carries the room's DJ and style, the song's source (DJ pick, host, guest request or opening seed) and, where it applies:

- where in the song it happened, and the song's length (pause, resume, stop, skip, complete);
- queue positions (add, move, remove), the queue length and whether the song was played before in the room;
- the value before and after (volume, DJ voice, DJ switch);
- the song that replaced a skipped one;
- where in the app the action came from (player, queue, recent tracks, chat, suggestion, DJ pick, my music).

Encore also records when a room starts, resumes or closes, when a suggestion is requested or ignored, and when the queue runs out, and each playlist sync or removal. Pausing, resuming, seeking or skipping in the Spotify app, or with media keys, is recorded as an outside control. Mute events note the room, DJ, style and song. Played songs note the room and DJ. Creating, editing or deleting a custom DJ is kept in `dj_events`, with the fields that changed. The browser reports only what the player knows. The server works out the rest and refuses server-only event kinds from the browser.

Expired and signed-out sign-in sessions are still removed, since they are credentials rather than data. Encore has no account deletion yet. Migration 0023 adds the soft-delete columns. Rolling it back is refused while any soft-deleted data exists, so nothing is lost by accident.

### Returning to a room

Rooms have no four-hour time limit. Signing out does not close your room. Sign in again with the same account to recover the current song, available Spotify artwork and queue. Switching DJs changes the queue and conversation without replacing the current song. If no artwork is available, the player shows a placeholder.

Guest access ends four hours after the invitation is issued, or sooner if the host revokes or replaces it. Sign-in sessions expire separately. Reconnecting restores up to the latest 100 messages from the past 24 hours for the selected DJ. **End party** closes the room, its queues and chat for everyone; the data is archived, not erased (see [Telemetry and data retention](#telemetry-and-data-retention)). **Open my room** starts a new room; it does not reopen a closed one.

A sample/fallback result is clearly labelled separately from a connected model result. Concerts and Merch remain visible `coming_soon` screens and API responses.

## Data, model and playback boundaries

- **Spotify** provides Encore registration, display-only recent plays, display-only liked songs, and playlist browsing/room seeding. Under owner-accepted Decision B, synced Spotify playlist metadata can be converted into bounded preference signals (genre affinities, artist signals) supplied as model-eligible evidence behind a server-side kill-switch (`ENCORE_PLAYLIST_EVIDENCE_ENABLED`) with aggregate-only audit logging. All other Spotify surfaces (recently-played history, liked songs, and search metadata) remain strictly display-only and never enter model input.
- **MetaBrainz OAuth** verifies the listener's MusicBrainz identity, mapped to ListenBrainz recent listens, which are published under CC0 and used as DJ evidence only when the listener enables sharing.
- **OpenRouter** is called server-side, and API keys stay server-side. For the DJ's own picks (the queue top-up and Request suggestion), the model gets only the DJ's genre and persona; every idea is confirmed on Spotify and fit-checked against the genre. Chat replies get the room's chat and, behind the playlist kill-switch, bounded playlist signals. Their fallback pick comes only from the current DJ's own queue.
- **Audio** plays resolved real Spotify tracks via the Web Playback SDK for Premium allowlisted listeners, with Audio Preview Clips and honest labelled states for other tiers. Commercial recording rights and playback policies remain strictly enforced.

## Architecture

```
ui/      Next.js static export (React views, Spotify player, invite/guest flow,
         listening consent UI, recommendation display)
api/     Node HTTP service: Spotify auth, MetaBrainz OAuth, party rooms, provider policy,
         OpenRouter DJ pipeline, deterministic fallback
shared/  Zod schemas and types consumed by both UI and API
infra/   Phase 6 infrastructure notes; local Docker/Postgres is the Phase 1 run path
tests/   Browser checks (separate browser contexts with mocked external providers)
```

Key modules: `api/src/auth.ts` (Spotify PKCE sessions), `api/src/musicbrainz.ts` (MetaBrainz OAuth client),
`api/src/providers/index.ts` (display/AI/playable policy and recent-data adapters),
`api/src/dj/index.ts` (presets and fair rotation), `api/src/dj/openrouter.ts` (model request/validation/fallback),
`api/src/api.ts` (authoritative API and room state), `api/src/http.ts` (static/API HTTP adapter).

## Local setup

Requirements: Node ≥ 24.12, npm ≥ 10, Docker with Compose.

Copy `.env.example` to `.env` and set local values. Never commit `.env`.

### Local settings and optional integrations

- `HOST`, `PORT` (defaults `127.0.0.1`, `3000`).
- `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` (generate locally; Compose runs PostgreSQL on `127.0.0.1:5433` with the `postgres-data` volume).
- `ENCORE_TOKEN_KEY` (secret key for AES-256-GCM token encryption at rest; required by Compose and by production).
- `SPOTIFY_CLIENT_ID`, `SPOTIFY_REDIRECT_URI` (default `http://127.0.0.1:3000/api/auth/spotify/callback`).
- `METABRAINZ_CLIENT_ID`, `METABRAINZ_CLIENT_SECRET`, `METABRAINZ_REDIRECT_URI` (default `http://127.0.0.1:3000/api/auth/musicbrainz/callback`; it must match the redirect URI registered with the MetaBrainz application).
- `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`.
- `SPOTIFY_CLIENT_SECRET` is optional for Spotify sign-in (PKCE). Set it on the server alongside `SPOTIFY_CLIENT_ID` so the DJ can confirm song requests in chat, AI picks and covers against the Spotify catalogue. If either credential is missing, the server logs `spotify_catalogue_unavailable` at startup with the missing variable names and skips these lookups. Sign-in still requires the client ID and registered redirect URI. Never send the secret to the browser.

### Run locally with Docker

```sh
docker compose up --build -d --wait
# open http://127.0.0.1:3000
docker compose down
```

### Temporary exception for PR #375

On 30 December 2026 Jason Williams authorised an exception for unavailable remote checks on [PR #375](https://github.com/jwilliams99/encore-ai-dj/pull/375) only. Jason Williams owns this exception until 6 January 2027. Record the local results against the exact PR commit in the PR description. Failed checks still apply. This exception leaves all other PRs and the repository settings unchanged.

### Expired exception for PR #392

This exception ended when [#392 merged](https://github.com/jwilliams99/encore-ai-dj/commit/3207b49e9a28b72b2875b3a0e3f886ffb9f99e98). Phase 11.1 uses synthetic fixtures only. Live Musical Intelligence processing remains disabled.

On 31 December 2026 Jason Williams approved a documentation-only exception for [PR #392](https://github.com/jwilliams99/encore-ai-dj/pull/392). Jason Williams owns the exception. It ends at merge, closure or 7 January 2027 at 14:00 Australia/Sydney, whichever comes first. It covers only the [Phase 11 plan](docs/ai-planning/encore_phase_11_musical_fingerprint.md#deviations) and this README entry.

The exception covers unavailable remote checks while CI remains disabled and the inherited findings recorded against `d30889d` in the plan. The [historical matches](https://github.com/jwilliams99/encore-ai-dj/issues/291#issuecomment-8242303566) and [static analysis findings](https://github.com/jwilliams99/encore-ai-dj/discussions/393#discussioncomment-20931915) remain open. No scanner rules or repository settings change.

Record the full local suite and scan results on the exact PR head. Any new finding, confirmed credential exposure, failed local check outside this exception or change beyond the two documents blocks the PR. Independent review and the owner’s subsequent GitHub merge approval are still required. The exception excludes implementation PRs and deployments.

### Temporary exception for PR #383

On 31 December 2026 Jason Williams authorised an exception for unavailable remote checks on [PR #383](https://github.com/jwilliams99/encore-ai-dj/pull/383) only. Jason Williams owns the exception until 6 January 2027. Record local security scans and both verification suites against the PR commit. Any failed check still blocks merge. The exception leaves repository settings and all other PRs unchanged.

### Historical Gitleaks matches for S1 and F1.1

Jason Williams owns a temporary exception through 7 January 2027 (Australia/Sydney) for the [eleven reviewed test and documentation matches](docs/ai-planning/encore_security_scanner_findings.md#historical-scan-decision) in Git history. It applies only to the S1 security branch and Phase 11.1. Keep full scans enabled and compare every historical result with the recorded location and rule. Current files and new commits must pass. Any other match, confirmed exposure or expiry blocks publication. CI remains disabled. This decision grants no other exception or merge approval.

### Temporary exception for PR #397

On 31 December 2026 Jason Williams approved an exception for [PR #397](https://github.com/jwilliams99/encore-ai-dj/pull/397), which documents [guest access](docs/ai-planning/guest_access.md). Jason Williams owns it until 7 January 2027 Australia/Sydney. It covers only disabled remote CI and the 11 existing [historical scan matches](https://github.com/jwilliams99/encore-ai-dj/issues/291). Record the local checks and scans on the exact head. Any failed local check outside this exception or new finding blocks merge. Independent review and the owner’s GitHub merge approval remain required. The exception excludes implementation and deployment.

### Temporary exception for PR #395

On 2 January 2027 Jason Williams authorised an exception for unavailable remote checks on [PR #395](https://github.com/jwilliams99/encore-ai-dj/pull/395) only. He owns it through 7 January 2027 (Australia/Sydney). CI stays disabled. Record local checks and security scans against the exact PR head. A failed local check or a new finding still blocks merge. The [historical Gitleaks decision](#historical-gitleaks-matches-for-s1-and-f11) remains separate. Independent review and subsequent owner approval on GitHub are still required. This exception grants no merge or deployment authority.

### Temporary exception for Phase 11.1 evidence

On 2 January 2027 Jason Williams authorised an exception for unavailable remote checks on the [F1.1 evidence](docs/ai-planning/encore_phase_11_musical_fingerprint.md#phase-111--eligible-telemetry-and-listener-rights) PR only, from `plan/musical-fingerprint/phase-1-F1.1-evidence`. He owns the exception through 7 January 2027 (Australia/Sydney). CI remains disabled. Record the local suite, browser checks and security scans against the exact PR head. Local failures and new findings still block. The [historical matches](#historical-gitleaks-matches-for-s1-and-f11) have a separate decision. Independent review and subsequent owner approval on GitHub remain mandatory. This grants no merge, deployment or live processing authority.

### Temporary exception for Phase 11.2 worker

On 2 January 2027 Jason Williams authorised and owns an exception through 7 January 2027 (Australia/Sydney) for the [F2.1 worker](docs/ai-planning/encore_phase_11_musical_fingerprint.md#phase-112--independent-worker-and-durable-jobs) PR only, from `plan/musical-fingerprint/phase-2-F2.1-worker`. It covers unavailable remote checks while CI remains disabled and exactly the [eleven registered historical matches](docs/ai-planning/encore_security_scanner_findings.md#historical-scan-decision). Compare commit, file, lines and rule. Keep all scans enabled and record the exact-head results. Local failures, new findings and confirmed exposure still block. Independent review and subsequent owner approval remain mandatory. No other PR, merge, deployment or live processing is authorised.

### Musical Intelligence fixtures

Phase 11.1 is a synthetic test harness. Migration `0027` creates six empty tables. The deployed server does not connect the API to the MI store. No listener data is collected for MI and no model calls are made by this harness. With a dedicated empty PostgreSQL test database configured, run `node --env-file=.env --test api/src/mi/*.test.ts`. The tests use fictional accounts and drop their own schemas. See the [fixture boundaries and known limitations](docs/ai-planning/encore_phase_11_musical_fingerprint.md#f11-synthetic-contracts).

### Run the Phase 11.2 worker simulation

The [worker runbook](worker/README.md) covers starting the separate Compose project, queuing a fictional analysis, checking its heartbeat, pausing, recovery and rollback. It starts paused. The service has no listening port, live source or model provider. The API stays independent. Use three distinct, disposable database credentials from the local secret file described in the runbook. The worker has its own migration history. The normal test suite uses temporary PostgreSQL roles and schemas, so use an isolated development cluster with permission to create both. The full check also requires Docker Compose for a separate [operator privilege test](worker/README.md). It runs sequentially after the host tests and removes its disposable project.

### Verify on the host

Use a disposable PostgreSQL database for tests. Install Docker, Git and `uv` and fetch `origin/main` before running the local checks. The first run downloads the pinned scanner images and builds an isolated Python 3.14 environment with the dependencies in `brand/requirements-dev.txt`.

```sh
npm ci
npm run hooks:install  # once per clone: pre-commit, commit-message and pre-push hooks
npm run check      # formatting, lint, typecheck, duplication scan, tests, production build
npm run test:e2e   # browser checks (requires a Playwright browser)
```

Before committing, run `git diff` to check for unstaged changes to tracked files. The pre-commit hook stops if any tracked file differs from its staged version, including a partially staged file. This prevents a local fix from hiding a failing version in the commit. The hook leaves both copies intact. Keep unrelated work separate, for example in another worktree.

The pre-commit hook and `npm run check` both run `npm run check:local`. It checks the Git index with Gitleaks, runs TruffleHog offline on indexed files changed since the common ancestor with `origin/main`, then checks formatting, lint, types and brand assets in the working tree. The secret checks exclude untracked files and unstaged edits. Keep running full-history checks separately. A missing scanner or failed check stops the command.

Run `npm run check:brand` for Black, isort, Ruff, mypy, the XML regression tests and the asset verifier. No native renderer is needed for verification. Before re-enabling CI, check that the runner provides `uv`, Python 3.14, Docker and the Git history needed for these checks.

`npm run check` also runs the repository guards in `tools/guards/`. They check plan governance in `docs/ai-planning/`, look for conflict markers and machine paths in tracked files, and confirm compose publishes only on loopback. ESLint enforces workspace boundaries and parameterised raw SQL. `AGENTS.md` lists each rule beside the check that enforces it.

The server applies Knex migrations at startup. Migration `0013` preserves existing rooms and requires guests to rejoin with a valid invitation. Migration `0014` allows the same song in different DJs’ queues. Before rolling back, resolve duplicate songs across DJs in each room and choose a track for every idle room. Rolling back `0013` removes saved artwork and restores timed room expiry.

### Dependency updates

Once [the Dependabot configuration](.github/dependabot.yml) reaches the default branch, it schedules daily version checks for the root npm workspace and the Python requirements in `brand/`. Verify the first runs in GitHub after merge. Routine version proposals wait seven days after a release. Review each change and run the normal checks before merging.

Apply critical security fixes within 72 hours and high-severity fixes within seven days. While automated security fixes are disabled, check dependency audits daily and open urgent fixes manually without waiting for a routine proposal. These schedules do not enable automatic merging or change security alert settings.

## Configuration

The server reads every setting through one validated, read-only interface (`config()` in `api/src/config/`). Values come from three layers, each overriding the one before:

1. Built-in defaults, taken from the shared constants. The app runs with no configuration file.
2. An optional YAML file: `config/encore.yaml`, or the path in `ENCORE_CONFIG`. Copy `config/encore.example.yaml`, which lists every setting with its default. The local file is gitignored because it may hold a private operator prompt. Compose mounts `./config` read-only into the container.
3. Environment variables. For YAML settings, use `ENCORE_` plus the key path in upper snake case. For example, `chat.presenceGraceMs` becomes `ENCORE_CHAT_PRESENCE_GRACE_MS`. For server, database and secret settings, use the variable names in `.env.example` directly.

Secrets and database settings come from the environment only; the server refuses to start if the file contains them. Unknown keys and invalid values also stop startup, with an error that names the setting and where it came from, but never its value. The startup log lists which file and variables applied. Changes take effect on restart.

Logs are JSON lines (`LOG_FORMAT=pretty` for readable ones). `LOG_LEVEL` sets the least severe level written: `trace`, `debug` (the default), `info`, `warn` or `error`. With `LOG_LEVEL=trace` the AI DJ logs every step:

- each AI call (`dj_ai_call`): what it was for, the model, how long it took and how it ended (`ok`, `http_error`, `over_budget` and so on);
- each batch of song ideas: built, empty, reused from the cache, not ready yet, or backing off;
- why an idea was passed over (already in the room, which costs no Spotify lookup; not on Spotify; muted; a different song);
- each Spotify song lookup: answered from the cache (`spotify_track_cached`), found with the version chosen (`spotify_track_resolved`), or not found (`spotify_track_not_found`);
- for every proactive pick and suggestion, where the song came from and how long each step took.

The AI DJ's song ideas come in batches, kept in the lookup cache (Redis in compose) per room and DJ for 14 days (`dj.batchTtlMs`), so restarts, return visits and DJ switches reuse them. Picks skip what the room has played, queued or muted, so an old batch never repeats a song; editing a DJ's style or prompt retires every batch built for it, so no room keeps picking in the old style. An idea the room already has is skipped by title and artist before it costs a Spotify lookup. Creating or editing a DJ builds that DJ's first batch straight away and keeps it for 14 days (`dj.seedTtlMs`), so a room starting with the DJ doesn't wait on the AI; an account's existing DJs get one too, one at a time (`dj.seedBackfillGapMs` apart) so they don't use up its AI budget for chat. A queue top-up never waits for a batch the AI is still building: the genre search fills the slot and the DJ's own picks take over once the batch is ready. A batch tops itself up in the background when two ideas are left.

Spotify answers are cached too: a found song for 90 days (`cache.trackTtlMs`; a track id never changes), "not found" for a day (`cache.notFoundTtlMs`, in case Spotify adds it) and a genre search page for a day (`cache.genreTtlMs`). A named-song search asks for up to 10 versions in one call (`providers.trackSearchLimit`).

`dj.queueDepth` (default 5, at most 20; `ENCORE_DJ_QUEUE_DEPTH`) sets how many songs the DJ keeps queued behind people's requests.

The DJ's voice uses OpenRouter text-to-speech with the existing `OPENROUTER_API_KEY`. The `voice` section sets the model (default `elevenlabs/eleven-v3`), the voice, speed, delivery instructions, whether bracketed cues such as `[laughs]` are performed, and pronunciation respellings; `voice.djs` gives individual DJs their own settings. The server only voices text it wrote itself and limits clips per room per minute. `npm run voice:audition` renders sample lines through several models and voices into the gitignored `voice-auditions` folder for comparison.

Per-account limits (active rooms, custom DJs, chat, DJ and player-token rates, and playlist evidence) are grouped into tiers. Every account currently uses `defaultTier` (`free`). A tier can tighten a limit but never exceed what the database enforces; for example, `maxCustomDjs` cannot exceed 20. Schema-bound limits such as message, prompt and title lengths, and playlist sizes, are deliberately not configurable: raising one needs a migration, and a test checks every bounded column against its validation limit.

## Local deployment

Per project invariants in `AGENTS.md`, building and running the Encore application locally for deployment purposes must proceed exclusively through Docker Compose. Bare-metal host execution (`npm run build` + `npm start`) is strictly prohibited for deployment to ensure containerised reproducibility and prevent uncommitted artefacts or environment drift from leaking into runs. Host-level Node/npm commands are reserved for quality gates and developer verification (`npm run check` and `npm run test:e2e`).

### Architecture and Services

- **`postgres`**: Runs PostgreSQL 17 Alpine on host port `127.0.0.1:5433` (mapped to internal `5432`) with durable storage mounted on the `postgres-data` volume.
- **`redis`**: Redis 7 Alpine as the lookup cache for Spotify results and the AI DJ's song batches, reachable only by `encore` (no host port). Nothing is saved to disk; it is capped at 64 MB and evicts the least recently used entries.
- **`encore`**: Multi-stage production container running Node 24 Alpine, serving the combined Next.js static export and authoritative Node HTTP API on `127.0.0.1:3000`.

### Quickstart (Makefile)

A colourised `Makefile` is provided in the repository root for streamlined stack management:

```sh
# 1. Automatically provision .env with cryptographically secure secrets if missing
make env

# 2. Build images and deploy the full stack in detached mode
make up

# 3. View container health and status
make ps
make status

# 4. Stream application logs
make logs api

# 5. Run Knex database migrations (if not already applied)
make db-migrate

# 6. Stop the stack
make down
```

### Manual Docker Compose Commands

You can also operate Docker Compose directly via the CLI:

```sh
# 1. Build the production application container
docker compose build

# 2. Start PostgreSQL and Encore in detached mode with healthchecks
docker compose up -d

# 3. Verify healthcheck status (both containers must report 'healthy')
docker compose ps
curl -f http://127.0.0.1:3000/api/health

# 4. Stream logs
docker compose logs -f encore

# 5. Run database migrations
npm run migrate:latest

# 6. Stop containers
docker compose down

# 7. Full reset (teardown including database volumes)
docker compose down -v
```

### In-Flight Deployment Discipline

When deploying an unmerged phase branch or in-flight commit, always verify that your working tree is clean (`git status --short`) so uncommitted local edits or test scratch files are never baked into the production image.

### Home Docker host deployment

`make deploy home` sends the clean, committed `HEAD` to a home Docker host over SSH, builds it with Docker Compose on that host, waits for the services (`encore`, `postgres` and the `redis` lookup cache) to become healthy, checks that Redis answers, and checks `/api/health`. It does not copy local `.env` files or other uncommitted files. The host keeps the existing `encore` Compose project and PostgreSQL volume across releases.

Configure an SSH alias named `encore-home` in your local `~/.ssh/config`, or set `HOME_DEPLOY_SSH` to another configured alias or `user@host`. The remote SSH user needs Git, Docker Compose and curl, and must be able to run Docker through interactive `sudo`. Verify the server's SSH host key before deployment.

The remote user must provision these files under `~/encore-deploy` before the first deployment:

- `.env`: runtime settings and secrets, readable only by that user, including `COMPOSE_PROJECT_NAME=encore`.
- `compose.yaml`: the Compose override for the `cloudflared` sidecar and its tunnel token file.
- `tunnel-token`: the remotely managed Cloudflare Tunnel token, readable only by that user.

Keep those files outside the repository and back them up securely, especially the database password and `ENCORE_TOKEN_KEY`. The command uses release checkouts under `~/encore-releases/<commit>`; a failed or incomplete release is not selected as a build source. From the development checkout:

```sh
git status --short  # must be empty
make deploy home
```

The command prompts for remote `sudo` when starting the stack. To use a different SSH alias for one deployment, run `make HOME_DEPLOY_SSH=my-host deploy home`.

## Verification recorded on 18 December 2026 (historical foundation)

- `npm ci` completed with `zod` pinned to 4.6.7; `npm audit` reports no vulnerabilities.
- `npm run check` passed: Prettier format check, TypeScript typecheck, 44 Node tests (including centralised username validation, session sweeping, UI helper and synth player unit tests) and Next.js production build.
- `npm run test:e2e` passed: mocked Spotify/MetaBrainz/OpenRouter browser checks for host/guest flow, listening consent toggle, grounded recommendation display, invite and guest request, Concerts/Merch stubs and cancelled sign-in.
- Git history records red-first `[tdd-red]` → green commit pairs for contracts/providers, DJ/OpenRouter, auth, HTTP adapter, API and UI; the initial uncommitted implementation-first work was reworked before committing and the browser/UI tests were added with the UI green cycle.
- Docker: `docker compose build` succeeded, `docker compose up -d --wait` left both `encore` and `postgres` healthy, `/api/health` returned 200, unauthenticated app routes returned 401, and Postgres data persisted across a container restart. Environment variables for Spotify, MetaBrainz and OpenRouter were present in the container.

## Current verification (19 December 2026)

- `npm run check`: Prettier clean, TypeScript clean, 95 Node unit and integration tests passing (covering auth/sessions, PostgreSQL migrations and repositories, room and queue persistence, contracts, HTTP server adapter, DJ reasoning bounds, and providers), and Next.js production build clean.
- `npm run test:e2e`: Multi-context browser journey passing cleanly (host/guest flow, listening consent, model recommendation, denied sign-in, evaluator demo mode).
- GitHub Actions CI workflow running format, typecheck, tests, production build and Playwright e2e on Ubuntu 24.04 with PostgreSQL container service.

## Limitations and known gaps

- Accounts, sessions, rooms, invitations, and queue state are persistently stored in PostgreSQL via Knex repositories with SHA-256 session key hashing and AES-256-GCM token at-rest encryption, surviving server restarts. Custom DJ profiles and conversational chat with persisted history are implemented (Phases 4–5).
- Live Spotify sign-in has been verified in the browser. The end-to-end connected run (MetaBrainz OAuth consent → ListenBrainz listens → Musical DNA in the browser) is not yet verified; browser and API tests otherwise use mocks. Spotify app access limits and a real permitted ListenBrainz account must be confirmed for reviewer access.
- User-created DJ personality prompts and speech are Phase 3 work; Phase 1 uses three deterministic presets.
- Playback uses in-browser Web Playback SDK streaming for allowlisted Spotify Premium accounts, with preview clips and honest labelled degradation for non-Premium tiers. Live WebSocket party chat with conversational AI DJ curation and persisted message history is fully integrated (Phases 1–5). Remote synchronised multi-room playback, commercial audio downloads, and mobile background playback are not implemented.
- No AWS infrastructure, Terraform, CI/CD workflows or public deployment exist yet (Phase 6). No live API timing has been measured.
- Concerts and Merch are `coming_soon` stubs only.
- `docs/ai-planning/complete/encore_phase_1_foundation.md` records pending rule decisions (CI gate wiring and merge-unit branch/PR granularity) and the outstanding real connected model evidence.

## Delivery evidence still required

The submission needs a public repository, a hosted link if feasible, a verified connected-data AI insight, a screenshot or short demo, measured slowest API response and a 1/5/20-day roadmap. No live timing or connected-account result has been verified in this checkout.
