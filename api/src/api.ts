import type { Knex } from 'knex'
import { createEvidence } from './mi/evidence.ts'
import { createLogger, type Logger } from './logging/index.ts'
import {
  InMemoryMuteEventRepository,
  type MuteEventRepository,
} from './repositories/mute-event-repository.ts'
import { InMemoryLikeRepository, type LikeRepository } from './repositories/like-repository.ts'
import {
  InMemoryDjEventRepository,
  type DjEventRepository,
} from './repositories/dj-event-repository.ts'
import { MemoryLookupCache, type LookupCache } from './cache/lookup-cache.ts'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  MAX_DJ_REASON_LENGTH,
  MAX_CUSTOM_DJ_PROMPT_LENGTH,
  MAX_PLAYBACK_EVENTS_PER_PAGE,
  changeSchemaWithRevision,
  connectionStatusSchema,
  createDjInputSchema,
  features,
  insightRequestSchema,
  listenbrainzConsentSchema,
  listeningResponseSchema,
  moveRequestSchema,
  musicalDnaSchema,
  partySchema,
  playFailureResponseSchema,
  exposureIdSchema,
  listenerActionSchema,
  playbackEventInputSchema,
  playbackEventSchema,
  playlistDeleteResponseSchema,
  playlistSyncResponseSchema,
  playlistsResponseSchema,
  previewSchema,
  presetDjs,
  searchGenreFor,
  recommendationSchema,
  removeRequestSchema,
  prepareSongsSchema,
  roomSchema,
  roomTrackSchema,
  rotationInputSchema,
  updateCurrentSchema,
  updateDjInputSchema,
  djTrackEventSchema,
  muteArtistInputSchema,
  muteTrackInputSchema,
  resolveTrackInputSchema,
  playSpotifyInputSchema,
  playerTokenResponseSchema,
  type Evidence,
  type MusicalDna,
  type PlaybackActorClass,
  telemetryOrigins,
  MAX_TELEMETRY_VALUE_LENGTH,
  type PlaybackFailureReason,
  type PlayFailureResponse,
  type Recommendation,
  type RoomTrack,
  ROTATION_WINDOW,
  MAX_MUTE_EVENTS_PER_PAGE,
  muteEventSchema,
  likeEventSchema,
  likeTrackInputSchema,
  MAX_LIKE_EVENTS_PER_PAGE,
  INVITATION_TOKEN_PATTERN,
} from '@encore/contracts'
import { config } from './config/index.ts'
import { suggestionPitchTemplate } from './dj/conversational.ts'
import { type Blocklist, artistKey, loadBlocklist } from './dj/blocklist.ts'
import {
  InMemoryMutedArtistRepository,
  type MutedArtistRepository,
} from './repositories/muted-artist-repository.ts'
import { entitlementsFor } from './entitlements.ts'
import { type OpenRouterConfig } from './dj/openrouter.ts'
import { computeMusicalDna } from './insights/dna.ts'
import { createMetaBrainz, type MetaBrainzOptions } from './musicbrainz.ts'
import {
  isPlayableRoomTrack,
  listenbrainzRecent,
  providerPolicy,
  resolveSpotifyTrack,
  searchRotation,
  SpotifySearchError,
  SpotifyInsufficientScopeError,
  spotifyPlaylists,
  spotifyRecent,
} from './providers/index.ts'
import { SpotifyRateLimitError, spotifyFetch, spotifyRetryAfterMs } from './providers/rate-limit.ts'
import {
  type ListeningItemRepository,
  InMemoryListeningItemRepository,
} from './repositories/listening-item-repository.ts'
import {
  type TrackPlayRepository,
  InMemoryTrackPlayRepository,
} from './repositories/track-play-repository.ts'
import {
  type RoomRepository,
  type RoomRecord,
  hashRoomKey,
  InMemoryRoomRepository,
} from './repositories/room-repository.ts'
import { createGuestApi } from './guest.ts'
import { roomAccessId } from './repositories/invitation-repository.ts'
import { type QueueRepository, InMemoryQueueRepository } from './repositories/queue-repository.ts'
import {
  type RoomTrackRepository,
  type RoomTrackRecord,
  toRoomTrack,
  InMemoryRoomTrackRepository,
} from './repositories/room-track-repository.ts'
import {
  type DjRepository,
  InMemoryDjRepository,
  ensureInitialCustomDj,
  INITIAL_CUSTOM_DJ,
} from './repositories/dj-repository.ts'
import {
  type ProfileRepository,
  InMemoryProfileRepository,
} from './repositories/profile-repository.ts'
import {
  type LikedSongRepository,
  type DjTrackEventRepository,
  type MutedTrackRepository,
  InMemoryLikedSongRepository,
  InMemoryDjTrackEventRepository,
  InMemoryMutedTrackRepository,
} from './repositories/library-telemetry-repository.ts'
import {
  type PlaybackEventRepository,
  type NewPlaybackEvent,
  InMemoryPlaybackEventRepository,
} from './repositories/playback-event-repository.ts'
import {
  type PlaylistRepository,
  InMemoryPlaylistRepository,
} from './repositories/playlist-repository.ts'
import {
  type ChatMessageRepository,
  InMemoryChatMessageRepository,
} from './repositories/chat-message-repository.ts'
import {
  type ListeningEventRepository,
  InMemoryListeningEventRepository,
} from './repositories/listening-event-repository.ts'
import type { Auth } from './auth.ts'
import type { SongPackager } from './dj/song-packages.ts'
import type { CoverScout } from './dj/covers.ts'
import { djVersion, type DjPicker } from './dj/picks.ts'
import { isTrustedOrigin } from './auth.ts'
import {
  createSuggestions,
  type Suggestion,
  type SuggestionEvent,
  type SuggestionState,
} from './suggestions.ts'

export { ensureInitialCustomDj, INITIAL_CUSTOM_DJ }

type ListeningConnection = { username: string; shareForAi: boolean }
// Process-local and limited to one admission, even if the room lasts for years.
// Per-account minute bucket for the player-token exchange (MU0b); buckets from
// elapsed minutes are pruned on use (#162).
export type PlayerTokenBucket = { minute: number; count: number }
// #147: temporary, server-issued attribution for current-track transitions,
// held per room by suggestions.ts.
export type PendingRecommendation = SuggestionState
export type ApiOptions = {
  // Injected only by synthetic fixtures. The deployed server supplies no MI store.
  syntheticEvidence?: Knex
  clock?: () => number
  fetcher?: typeof fetch
  openRouter?: OpenRouterConfig
  metaBrainz?: MetaBrainzOptions
  listeningItemRepo?: ListeningItemRepository
  trackPlayRepo?: TrackPlayRepository
  roomRepo?: RoomRepository
  queueRepo?: QueueRepository
  resolveGuestTrack?: (title: string, artist: string) => Promise<RoomTrack | null>
  roomTrackRepo?: RoomTrackRepository
  djRepo?: DjRepository
  profileRepo?: ProfileRepository
  likedSongRepo?: LikedSongRepository
  djTrackEventRepo?: DjTrackEventRepository
  mutedTrackRepo?: MutedTrackRepository
  mutedArtistRepo?: MutedArtistRepository
  // Every mute and unmute, kept forever.
  muteEventRepo?: MuteEventRepository
  // Each account's liked songs and every like and unlike, kept forever.
  likeRepo?: LikeRepository
  // Remembers Spotify lookups (Redis in Docker; in memory otherwise).
  lookupCache?: LookupCache
  playbackEventRepo?: PlaybackEventRepository
  djEventRepo?: DjEventRepository
  playlistRepo?: PlaylistRepository
  chatMessageRepo?: ChatMessageRepository
  listeningEventRepo?: ListeningEventRepository
  // Process-local stores are injectable so their sweep behaviour is testable
  // (#159, #162); production callers use the defaults.
  playerTokenBuckets?: Map<string, PlayerTokenBucket>
  pendingRecommendations?: Map<string, PendingRecommendation>
  // Prepares upcoming songs with the DJ's announcements and voice clips.
  packager?: SongPackager
  // Looks for covers the artists the DJ queues have recorded.
  covers?: CoverScout
  // The AI DJ's picks for the queue (genre search is the fallback).
  picker?: DjPicker
  // The DJ's line on why a genre-search suggestion suits the room.
  pitch?: SuggestionPitch
  // Where the API's own warnings go (defaults to the JSON log on stdout).
  logger?: Logger
}

// A sentence or two, in the DJ's voice, on why `track` suits the room. Given
// only the DJ and the song: no chat, listening taste or room history.
export type SuggestionPitch = (input: {
  roomId: string
  roomOwnerId: string
  dj: string
  track: RoomTrack
}) => Promise<string>

// A slow AI pick gives way to the fallback in time (null after
// dj.pickTimeoutMs). The AI keeps building the room's batch for its next
// picks, but the timed-out request is aborted so it takes no song from it.
type ProactiveResult = {
  // The DJ's search genre, or null when its style matches none.
  genre: string | null
  pick: { track: RoomTrack; reason?: string; source: 'model' | 'fallback' } | null
}

// A pick on the host's mute list counts as no pick.
async function withinPickTime<T extends { track: { id: string; artist: string } }>(
  start: (signal: AbortSignal) => Promise<T | null>,
  blocklist: Blocklist,
  log: Logger,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutMs = config().dj.pickTimeoutMs
  const giveUp = new AbortController()
  const pick = start(giveUp.signal)
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      log.warn('dj_model_pick_timed_out', { timeout_ms: timeoutMs })
      giveUp.abort()
      resolve(null)
    }, timeoutMs)
  })
  try {
    const chosen = await Promise.race([
      pick.catch((err: unknown) => {
        log.warn('dj_model_pick_failed', { error: (err as Error)?.message ?? String(err) })
        return null
      }),
      deadline,
    ])
    return chosen && !blocklist.blocks(chosen.track) ? chosen : null
  } finally {
    clearTimeout(timer)
  }
}
const token = () => randomBytes(24).toString('base64url')
const error = (status: number, message: string) => Response.json({ error: message }, { status })
const missing = () => error(404, 'Room or resource unavailable')
function queueError(err: unknown) {
  const status = (err as { statusCode?: number })?.statusCode
  if (status === 403) return error(403, 'You can only withdraw your own requests.')
  if (status === 409) return error(409, 'Queue revision conflict')
  throw err
}
const matchesSecret = (provided: string | null | undefined, expected: string) =>
  !!provided &&
  provided.length === expected.length &&
  timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
const isJson = (request: Request) =>
  request.headers.get('content-type')?.split(';')[0].trim() === 'application/json'
const readJson = (request: Request) => request.json().catch(() => null)

// MU0b (issue #120): upstream Spotify playback failures are discriminated instead of
// being conflated into a single 403 "Premium required". Each class keeps an honest
// status code and a bounded message.
const playFailureMessage: Record<PlaybackFailureReason, string> = {
  no_active_device: 'No active Spotify playback device found',
  rate_limited: 'Spotify is rate-limiting playback; retry shortly',
  insufficient_scope: 'Spotify permissions are missing playback scopes',
  premium_required: 'Spotify playback requires Premium',
  upstream_error: 'Spotify playback failed upstream',
}
const playFailureStatus: Record<PlaybackFailureReason, number> = {
  no_active_device: 404,
  rate_limited: 429,
  insufficient_scope: 403,
  premium_required: 403,
  upstream_error: 502,
}
const playFailure = (reason: PlaybackFailureReason): PlayFailureResponse =>
  playFailureResponseSchema.parse({
    played: false,
    reason,
    error: playFailureMessage[reason],
  })
// Spotify signals insufficient scope with a 403 whose body mentions scopes; every
// other 403 keeps the Premium semantics. The body is read defensively.
async function classifyPlayFailure(res: Response): Promise<PlaybackFailureReason> {
  if (res.status === 404) return 'no_active_device'
  if (res.status === 429) return 'rate_limited'
  if (res.status === 403) {
    const body = await res.text().catch(() => '')
    return /scope/i.test(body) ? 'insufficient_scope' : 'premium_required'
  }
  return 'upstream_error'
}

// Invitations are temporary guest capabilities, never part of a URL sent to the server.
export function createApi(auth: Auth, options: ApiOptions = {}) {
  const { clock = Date.now, fetcher = fetch } = options
  const log =
    options.logger ??
    createLogger({
      service: 'encore-api',
      env: config().server.env,
      component: 'api',
      format: config().server.logFormat,
      level: config().server.logLevel,
    })
  // Why a proactive DJ pick failed, alongside the request's 502 line.
  const logPickFailure = (route: string, err: unknown) => {
    const fields: Record<string, unknown> = { route, error: (err as Error)?.message ?? String(err) }
    if (err instanceof SpotifySearchError) {
      fields.reason = 'spotify_search_failed'
      fields.spotify_status = err.status
      if (err.detail) fields.spotify_message = err.detail
    } else if ((err as Error)?.message === 'Spotify access unavailable') {
      fields.reason = 'spotify_token_unavailable'
    } else fields.reason = 'unexpected'
    log.warn('dj_pick_failed', fields)
  }
  const listeningItemRepo = options.listeningItemRepo ?? new InMemoryListeningItemRepository()
  const trackPlayRepo = options.trackPlayRepo ?? new InMemoryTrackPlayRepository()
  const roomRepo = options.roomRepo ?? new InMemoryRoomRepository()
  const invitationRepo = roomRepo.invitations
  const queueRepo = options.queueRepo ?? new InMemoryQueueRepository(roomRepo)
  const roomTrackRepo = options.roomTrackRepo ?? new InMemoryRoomTrackRepository()
  const djRepo = options.djRepo ?? new InMemoryDjRepository()
  const profileRepo = options.profileRepo ?? new InMemoryProfileRepository(trackPlayRepo)
  const likedSongRepo = options.likedSongRepo ?? new InMemoryLikedSongRepository()
  const djTrackEventRepo = options.djTrackEventRepo ?? new InMemoryDjTrackEventRepository()
  const mutedTrackRepo = options.mutedTrackRepo ?? new InMemoryMutedTrackRepository()
  const mutedArtistRepo = options.mutedArtistRepo ?? new InMemoryMutedArtistRepository()
  const lookupCache = options.lookupCache ?? new MemoryLookupCache()
  const muteEventRepo = options.muteEventRepo ?? new InMemoryMuteEventRepository()
  const likeRepo = options.likeRepo ?? new InMemoryLikeRepository()
  // Playback events are pruned only when a retention period is configured (0 keeps them forever).
  const prunePlaybackEvents = async (now: number) => {
    const { playbackEventMs } = config().retention
    if (playbackEventMs > 0) await playbackEventRepo.deleteOlderThan(now - playbackEventMs)
  }
  // The host's mute list: songs and artists the DJ must never pick.
  const blocklistFor = (accountId: string, at: number) =>
    loadBlocklist({ mutedTrackRepo, mutedArtistRepo }, accountId, at)
  // The room DJ's style, worked out on the server (a custom DJ's own style,
  // otherwise the preset's): proactive picks never trust the browser's genre.
  // Spotify is rate-limiting the app: 503 with how long to wait, so the page
  // waits that long instead of retrying straight away.
  const spotifyBusy = (err: SpotifyRateLimitError) =>
    Response.json(
      { error: err.message, retryAfterMs: err.retryAfterMs },
      { status: 503, headers: { 'retry-after': String(Math.ceil(err.retryAfterMs / 1000)) } },
    )
  const djStyleFor = async (ownerId: string, dj: string): Promise<string> => {
    try {
      const custom = (await djRepo.listByAccount(ownerId)).find((d) => d.name === dj || d.id === dj)
      if (custom?.style) return custom.style
    } catch {
      // A failed custom DJ lookup falls back to the preset's style.
    }
    return presetDjs.find((preset) => preset.dj === dj)?.style ?? ''
  }
  // A proactive pick (the queue top-up and Request suggestion) knows only the
  // current DJ: the AI picker with the DJ's genre and persona, then a Spotify
  // search in the DJ's genre. No chat history, listening taste or room
  // history reaches the AI; the host's mute list and songs already played are
  // skipped (by title and artist before any Spotify lookup). It never waits
  // for a batch the AI is still building: the genre search fills in.
  const proactivePick = async (
    room: RoomRecord,
    req: Request,
    at: number,
  ): Promise<ProactiveResult> => {
    // While Spotify is rate-limiting the app, every pick would need Spotify,
    // so say so straight away rather than waiting on the AI first.
    const paused = spotifyRetryAfterMs()
    if (paused > 0) throw new SpotifyRateLimitError(paused)
    const blocklist = await blocklistFor(room.ownerId, at)
    const allowed = (track: { id: string; artist: string }) => !blocklist.blocks(track)
    const queued = await queueRepo.getRequests(room.id, room.dj)
    const genre = searchGenreFor(await djStyleFor(room.ownerId, room.dj))
    // Trace: where the pick came from and how long each step took.
    const traced = { room_id: room.id, dj: room.dj, genre }
    let modelMs: number | undefined
    const picker = options.picker
    if (picker) {
      const modelStarted = clock()
      const records = await roomTrackRepo.findByRoom(room.id)
      const excluded = new Set([
        ...records.map((record) => record.id),
        ...queued,
        ...(room.currentTrack ? [room.currentTrack] : []),
      ])
      const pick = await withinPickTime(
        (signal) =>
          picker.next({
            roomId: room.id,
            dj: room.dj,
            ownerId: room.ownerId,
            excluded,
            inRoom: records.map(({ title, artist }) => ({ title, artist })),
            allowed,
            signal,
            wait: false,
          }),
        blocklist,
        log,
      )
      modelMs = clock() - modelStarted
      if (pick) {
        const track = roomTrackSchema.parse(pick.track)
        log.trace('dj_proactive_pick', {
          ...traced,
          source: 'model',
          track_id: track.id,
          model_ms: modelMs,
        })
        return {
          genre,
          pick: { track, ...(pick.reason ? { reason: pick.reason } : {}), source: 'model' },
        }
      }
    }
    if (!genre) return { genre, pick: null }
    const token = await auth.accessToken(req)
    if (!token) throw new Error('Spotify access unavailable')
    // Pick the next song the room hasn't played, queued or muted from the
    // genre's cached pages of 20, fetching the next page only once a page is
    // used up. Pages are shared by every room in that genre.
    const played = (await roomTrackRepo.findByRoom(room.id)).map((record) => record.id)
    const excluded = new Set([
      ...played,
      ...queued,
      ...(room.currentTrack ? [room.currentTrack] : []),
    ])
    let result = null
    const genreStarted = clock()
    try {
      const { genrePageSize } = config().providers
      for (let page = 0; page < ROTATION_WINDOW && !result; page += genrePageSize) {
        result = await searchRotation(token, genre, page, excluded, fetcher, allowed, lookupCache)
      }
    } catch (err) {
      if (err instanceof SpotifyRateLimitError || err instanceof SpotifySearchError) throw err
      throw new Error('Genre search unavailable', { cause: err })
    }
    log.trace('dj_proactive_pick', {
      ...traced,
      source: result ? 'fallback' : 'none',
      ...(result ? { track_id: result.id } : {}),
      ...(modelMs === undefined ? {} : { model_ms: modelMs }),
      genre_ms: clock() - genreStarted,
    })
    return {
      genre,
      pick: result ? { track: roomTrackSchema.parse(result), source: 'fallback' } : null,
    }
  }
  // After a mute, the DJ's queued picks it covers leave the host's rooms.
  // People's requests stay: the mute list only stops the DJ.
  const removeMutedDjPicks = async (accountId: string, at: number) => {
    const blocklist = await blocklistFor(accountId, at)
    for (const owned of await roomRepo.findActiveByOwner(accountId)) {
      const picks = new Set(await queueRepo.getDjPicks(owned.id, owned.dj))
      if (!picks.size) continue
      for (const record of await roomTrackRepo.findByRoom(owned.id)) {
        if (picks.has(record.id) && blocklist.blocks(record))
          await queueRepo.removeTrack(owned.id, record.id, owned.dj).catch(() => undefined)
      }
    }
  }
  const playbackEventRepo = options.playbackEventRepo ?? new InMemoryPlaybackEventRepository()
  const djEventRepo = options.djEventRepo ?? new InMemoryDjEventRepository()
  // Host telemetry (owner direction, 28 December 2026). The room's DJ and
  // style come from the server, never the browser. A failed recording is
  // logged and never breaks the action it describes.
  const recordRoomEvent = async (
    room: RoomRecord,
    accountId: string,
    actorClass: PlaybackActorClass,
    event: Omit<NewPlaybackEvent, 'roomId' | 'accountId' | 'actorClass' | 'dj' | 'djStyle'>,
  ) => {
    try {
      return await playbackEventRepo.recordEvent({
        roomId: room.id,
        accountId,
        actorClass,
        dj: room.dj,
        djStyle: (await djStyleFor(room.ownerId, room.dj)) || null,
        ...event,
      })
    } catch (err) {
      log.warn('telemetry_failed', { kind: event.kind, error: (err as Error).message })
    }
  }
  // Context read only for telemetry: a failed read leaves it out, and never
  // fails what the person did.
  const telemetryRead = async <T>(fallback: T, read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (err) {
      log.warn('telemetry_failed', { error: (err as Error).message })
      return fallback
    }
  }
  const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
  // Where a song was in the queue before a change; unknown when the read failed.
  const positionIn = (queue: string[], trackId: string) =>
    queue.includes(trackId)
      ? { fromIndex: queue.indexOf(trackId), queueLength: queue.length }
      : { fromIndex: null, queueLength: null }
  const recordDjEvent = async (event: Parameters<DjEventRepository['record']>[0]) => {
    try {
      await djEventRepo.record(event)
    } catch (err) {
      log.warn('telemetry_failed', { kind: `dj-${event.action}`, error: (err as Error).message })
    }
  }
  // Account events outside a room (playlist syncs and removals in My music).
  const recordAccountEvent = async (
    accountId: string,
    event: Omit<NewPlaybackEvent, 'accountId' | 'actorClass' | 'trackId'>,
  ) => {
    try {
      await playbackEventRepo.recordEvent({
        roomId: null,
        accountId,
        actorClass: 'host',
        trackId: null,
        origin: 'my-music',
        ...event,
      })
    } catch (err) {
      log.warn('telemetry_failed', { kind: event.kind, error: (err as Error).message })
    }
  }
  // Where in the app an unmute was done, from its query string.
  const telemetryOriginParam = (url: URL) => {
    const origin = url.searchParams.get('origin')
    return (telemetryOrigins as readonly string[]).includes(origin ?? '') ? origin : null
  }
  // Where a song in the room came from (seed, host, request), for telemetry.
  const roomTrackSource = async (roomId: string, trackId: string | null | undefined) =>
    trackId
      ? ((await roomTrackRepo.findByRoom(roomId)).find((track) => track.id === trackId)?.source ??
        null)
      : null
  // A mute's room context: only for the room's own host, so nobody can tag a
  // room they do not own.
  const muteContext = async (accountId: string, roomId?: string | null) => {
    const room = roomId ? await roomRepo.findById(roomId) : null
    if (!room || room.ownerId !== accountId) return { roomId: null, dj: null, djStyle: null }
    return {
      roomId: room.id,
      dj: room.dj,
      djStyle: (await djStyleFor(room.ownerId, room.dj)) || null,
    }
  }
  // Carry the offer captured before the first queue read through every await.
  // Queue membership belongs to that offer alone, even for a repeated song.
  const settleSuggestion = async (
    room: RoomRecord,
    accountId: string,
    actorClass: PlaybackActorClass,
    now: number,
    pending: Suggestion | undefined,
    action:
      | { type: 'play'; trackId: string }
      | { type: 'replace'; request: symbol }
      | { type: 'switched' },
  ) => {
    const queued =
      !!pending &&
      (action.type !== 'play' || action.trackId !== pending.trackId) &&
      (await telemetryRead(false, async () =>
        (await queueRepo.getRequests(room.id, room.dj)).includes(pending.trackId),
      ))
    const result = dispatchSuggestion(room.id, { ...action, offerId: pending?.id, now, queued })
    if (result.outcome?.kind === 'ignored') {
      await recordRoomEvent(room, accountId, actorClass, {
        trackId: result.outcome.trackId,
        kind: 'suggestion-ignored',
        trackSource: 'dj',
        origin: 'suggestion',
      })
    }
    return result
  }
  const playlistRepo = options.playlistRepo ?? new InMemoryPlaylistRepository()
  const chatMessageRepo =
    options.chatMessageRepo ?? new InMemoryChatMessageRepository(roomRepo, invitationRepo)
  const listeningEventRepo = options.listeningEventRepo ?? new InMemoryListeningEventRepository()
  const listening = new Map<string, ListeningConnection>()
  // Accounts already considered for first-time custom DJ seeding. Prevents
  // re-seeding after the user intentionally deletes every custom DJ.
  const initialDjSeededAccounts = new Set<string>()
  const seedInitialDjIfNeeded = async (accountId: string) => {
    if (initialDjSeededAccounts.has(accountId)) return
    const created = await ensureInitialCustomDj(
      djRepo,
      accountId,
      (await entitlementsFor(accountId)).maxCustomDjs,
    )
    initialDjSeededAccounts.add(accountId)
    void backfillSeeds(accountId, created)
  }
  // Every DJ of the account gets a starter batch (seed skips DJs that have
  // one), the first straight away and the rest dj.seedBackfillGapMs apart, so
  // they never use up the account's AI budget for chat. Once per account
  // while the server runs.
  const backfillSeeds = async (accountId: string, created: string[]) => {
    const picker = options.picker
    if (!picker) return
    const names = created.length
      ? created
      : (await djRepo.listByAccount(accountId).catch(() => [])).map((dj) => dj.name)
    for (const [index, dj] of names.entries()) {
      if (index > 0) {
        const gapMs = config().dj.seedBackfillGapMs
        // unref: a pending gap never keeps the process alive.
        await new Promise((resolve) => setTimeout(resolve, gapMs).unref?.())
      }
      await picker.seed({ ownerId: accountId, dj }).catch(() => undefined)
    }
  }
  const playerTokenBuckets = options.playerTokenBuckets ?? new Map<string, PlayerTokenBucket>()
  const suggestions = createSuggestions(options.pendingRecommendations)
  // Rejected events change nothing; they are traced, never dropped silently.
  const dispatchSuggestion = (roomId: string, event: SuggestionEvent) => {
    const result = suggestions.dispatch(roomId, event)
    if (result.rejected) {
      log.trace('suggestion_rejected', {
        roomId,
        event: event.type,
        reason: result.rejected.reason,
      })
    }
    return result
  }
  const metaBrainz = createMetaBrainz({
    clientId: '',
    clientSecret: '',
    redirectUri: '',
    fetcher,
    clock,
    ...options.metaBrainz,
  })

  // MU5: durable UTC listening events from provider sync and in-app plays.
  // eventKey always includes playedAt so repeat plays of the same track at
  // distinct timestamps are never collapsed by onConflict ignore (#235).
  const recordListeningEventsFromItems = async (
    accountId: string,
    provider: string,
    items: ReadonlyArray<{
      id: string
      title: string
      artist: string
      playedAt?: string | Date | null
    }>,
  ) => {
    if (items.length === 0) return
    const events = items.map((item) => {
      const rawPlayedAt =
        item.playedAt instanceof Date
          ? item.playedAt
          : item.playedAt
            ? new Date(item.playedAt)
            : new Date(clock())
      const playedAt = Number.isNaN(rawPlayedAt.getTime()) ? new Date(clock()) : rawPlayedAt
      const trackId = item.id
      // ListenBrainz item ids are positional (lb-1, lb-2); reordered syncs must
      // not mint a new event_key for the same listen (#239).
      const stableTrackId =
        provider === 'listenbrainz'
          ? `${item.artist.trim().toLowerCase()}:${item.title.trim().toLowerCase()}`
          : item.id
      const rawKey = `${provider}:${stableTrackId}:${playedAt.toISOString()}`
      // Bound event_key length within varchar(128) using deterministic SHA-256 hash for long credits (#240).
      const eventKey =
        rawKey.length <= 128
          ? rawKey
          : `${provider}:${createHash('sha256').update(rawKey).digest('hex')}`
      return {
        accountId,
        provider,
        trackId,
        title: item.title,
        artist: item.artist,
        playedAt,
        eventKey,
      }
    })
    await listeningEventRepo.recordEvents(events)
  }

  const connectionStatus = (accountId: string) => {
    const connection = listening.get(accountId)
    return connectionStatusSchema.parse({
      connected: !!connection,
      provider: connection ? 'listenbrainz' : null,
      username: connection?.username ?? null,
      shareForAi: connection?.shareForAi ?? false,
    })
  }
  // Party responses carry resolved track metadata alongside the queue IDs.
  const partyState = async (currentRoom: RoomRecord) => {
    const requests = await queueRepo.getRequests(currentRoom.id, currentRoom.dj)
    const records = await roomTrackRepo.findByRoom(currentRoom.id)
    const byId = new Map(records.map((record) => [record.id, record]))
    const currentRecord = currentRoom.currentTrack ? byId.get(currentRoom.currentTrack) : null
    return partySchema.parse({
      id: currentRoom.id,
      current: currentRoom.currentTrack,
      currentTrack: currentRecord ? toRoomTrack(currentRecord) : null,
      dj: currentRoom.dj,
      djGenre: (await djStyleFor(currentRoom.ownerId, currentRoom.dj)).trim(),
      requests,
      requestTracks: requests
        .map((id) => byId.get(id))
        .filter((record): record is RoomTrackRecord => !!record)
        .map(toRoomTrack),
      revision: currentRoom.revision,
      queueDepth: config().dj.queueDepth,
      // The server voices announcements; the page then skips browser speech.
      djVoice: !!options.packager && config().voice.enabled && !!config().secrets.openRouterApiKey,
    })
  }
  // The one check behind joining with an invitation, from the party route and
  // from the Spotify sign-in callback (phase 13 MU3): a valid invitation's
  // room, recording a guest's membership when they join.
  const invitedRoom = async (
    capability: string,
    accountId: string,
    { join, roomId }: { join: boolean; roomId?: string },
  ): Promise<RoomRecord | null> => {
    if (!INVITATION_TOKEN_PATTERN.test(capability)) return null
    const invitation = await invitationRepo.findValidInvitation(capability, clock())
    if (!invitation || (roomId !== undefined && roomId !== invitation.roomId)) return null
    const room = await roomRepo.findById(invitation.roomId)
    if (join && room && room.ownerId !== accountId) {
      // Only while the invitation is still valid: a host may have revoked or
      // replaced it since the lookup above.
      const admitted = await invitationRepo.recordGuestMembership(
        room.id,
        accountId,
        invitation.id,
        clock,
      )
      if (!admitted) return null
    }
    return room
  }
  // The sign-in callback admits a guest with the invitation held during sign-in.
  const authHooks = {
    admit: async (accountId: string, invite: string) => {
      try {
        return (await invitedRoom(invite, accountId, { join: true }))?.id ?? null
      } catch (err) {
        log.warn('sign_in_admission_failed', { error: (err as Error).message })
        throw err
      }
    },
  }
  // Explicit selectors must agree. A malformed or expired invite is not a
  // request to switch to a different room owned by the signed-in account.
  const resolvePartyRoom = async (
    req: Request,
    accountId: string,
    roomId?: string,
    join = false,
  ): Promise<RoomRecord | null> => {
    const authorization = req.headers.get('authorization')
    if (authorization !== null) {
      const capability = authorization.match(/^Bearer (\S+)$/)?.[1]
      return capability ? invitedRoom(capability, accountId, { join, roomId }) : null
    }
    if (!roomId) return null
    const room = await roomRepo.findById(roomId)
    return room && (await roomAccessId(room, accountId, invitationRepo, clock())) ? room : null
  }
  // A genre-search pick has no reason of its own: the DJ says why it fits,
  // or a plain line when the AI is unavailable.
  const suggestionReason = async (room: RoomRecord, track: RoomTrack): Promise<string> => {
    const plain = suggestionPitchTemplate(track)
    if (!options.pitch) return plain
    // The pick may already have used most of the request's time: a slow
    // line gives way to the plain one rather than failing the request.
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutMs = config().dj.pitchTimeoutMs
    const started = clock()
    const traced = (outcome: string) =>
      log.trace('suggestion_pitch', {
        room_id: room.id,
        dj: room.dj,
        track_id: track.id,
        outcome,
        ms: clock() - started,
      })
    let timedOut = false
    const deadline = new Promise<string>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true
        log.warn('suggestion_pitch_timed_out', { timeout_ms: timeoutMs })
        resolve('')
      }, timeoutMs)
    })
    try {
      const line = (
        await Promise.race([
          options.pitch({ roomId: room.id, roomOwnerId: room.ownerId, dj: room.dj, track }),
          deadline,
        ])
      ).trim()
      traced(timedOut ? 'timeout' : line ? 'ai' : 'plain')
      return line || plain
    } catch (err) {
      traced('failed')
      log.warn('suggestion_pitch_failed', { error: (err as Error).message })
      return plain
    } finally {
      clearTimeout(timer)
    }
  }
  // Recommendation responses are recorded as pending acceptances for the room
  // before they are returned, so POST /api/party/current can attribute them.
  const staleRecommendation = () => error(409, 'This suggestion is no longer current.')
  const respondRecommendation = (
    roomId: string,
    recommendation: Recommendation,
    nowMs: number,
    request: symbol,
  ) => {
    const result = dispatchSuggestion(roomId, {
      request,
      type: 'offer',
      offeredAt: suggestions.stamp(),
      trackId: recommendation.track?.id ?? recommendation.trackId,
      expires: nowMs + config().rooms.pendingRecommendationTtlMs,
    })
    if (result.rejected) return staleRecommendation()
    // Voice the announcement while the host decides whether to queue it.
    const track = recommendation.track
    if (track && options.packager) {
      options.packager.prepareRecommendation({
        roomId,
        dj: recommendation.dj,
        track,
        text: `Here's ${track.title} by ${track.artist}. ${recommendation.reason}`,
      })
    }
    return Response.json(recommendationSchema.parse(recommendation))
  }

  // Use the queue snapshot from the accepted mutation, even if the host
  // advances playback before the event is written.
  const recordQueuedTrack = async (
    room: RoomRecord,
    accountId: string,
    actorClass: PlaybackActorClass,
    trackId: string,
    requests: string[],
    origin: NewPlaybackEvent['origin'],
    trackSource: string,
  ) =>
    recordRoomEvent(room, accountId, actorClass, {
      trackId,
      kind: actorClass === 'host' ? 'queue-add' : 'request',
      origin,
      trackSource,
      toIndex: requests.indexOf(trackId),
      queueLength: requests.length,
      replay: await telemetryRead(null, () => queueRepo.wasPlayed(room.id, trackId)),
    })
  const guestApi = createGuestApi({
    recordRequest: async (room, id, trackId, requests) => {
      await recordQueuedTrack(room, id, 'guest', trackId, requests, 'chat', 'request')
    },
    rooms: roomRepo,
    queue: queueRepo,
    tracks: roomTrackRepo,
    clock,
    partyState,
    resolve: options.resolveGuestTrack,
    error,
    queueError,
    isJson,
    readJson,
  })
  return async function api(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    if (path === '/api/health' && req.method === 'GET') return Response.json({ status: 'ok' })
    const isMutating =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE'
    if (isMutating && !isTrustedOrigin(req)) {
      return error(403, 'Untrusted request origin')
    }
    if (path.startsWith('/api/guest/')) return guestApi(req, url)
    // Before the first await, capture order only. The authorised room ID
    // may come from the owner's latest room instead of a URL parameter.
    const started = suggestions.stamp()
    const authResponse = await auth.handle(req, authHooks)
    if (authResponse) return authResponse
    const account = await auth.current(req)
    if (!account) return error(401, 'Sign in with Spotify to use Encore')
    const mi =
      options.syntheticEvidence && config().server.env === 'test'
        ? createEvidence(options.syntheticEvidence, clock)
        : null
    if (path === '/api/mi') {
      if (!mi) return missing()
      if (req.method === 'GET')
        return Response.json(await mi.view(account.id), {
          headers: { 'cache-control': 'no-store' },
        })
      if (req.method !== 'POST') return missing()
      const action = listenerActionSchema.safeParse(await readJson(req))
      if (!action.success) return error(400, 'Invalid listener action')
      const result =
        action.data.type === 'exit'
          ? await mi.change(account.id, { type: 'exit', at: clock() })
          : action.data.type === 'permission'
            ? await mi.permission(account.id, action.data.purpose, action.data.allowed)
            : action.data.type === 'right'
              ? await mi.requestRight(account.id, action.data.right)
              : await mi.report(account.id, action.data)
      return result ? Response.json({ ok: true }) : error(409, 'Listener action unavailable')
    }
    // First authenticated request for a new account seeds one editable custom DJ.
    await seedInitialDjIfNeeded(account.id)
    if (req.method === 'GET') {
      for (const feature of features) {
        if (path === '/api/' + feature)
          return Response.json(previewSchema.parse({ feature, status: 'coming_soon', items: [] }))
      }
    }
    if (path === '/api/auth/musicbrainz/start' && req.method === 'GET') {
      if (!metaBrainz.configured) return error(503, 'ListenBrainz sign-in is not configured')
      const share = url.searchParams.get('share')
      return metaBrainz.start(account.id, share === '1' || share === 'true')
    }
    if (path === '/api/auth/musicbrainz/callback' && req.method === 'GET') {
      const { outcome, cookies } = await metaBrainz.complete(req)
      if (outcome.ok) {
        if (outcome.accountId === account.id) {
          listening.set(account.id, {
            username: outcome.username,
            shareForAi: outcome.shareForAi,
          })
          return metaBrainz.redirect('/?view=listening&listenbrainz=connected', cookies)
        }
        return metaBrainz.redirect('/?view=listening&listenbrainz=invalid', cookies)
      }
      return metaBrainz.redirect('/?view=listening&listenbrainz=' + outcome.reason, cookies)
    }
    if (path.startsWith('/api/listening')) {
      if (path === '/api/listening/connection' && req.method === 'GET') {
        return Response.json(connectionStatus(account.id))
      }
      if (path === '/api/listening/listenbrainz' && req.method === 'POST') {
        if (!isJson(req)) return error(415, 'Send JSON')
        const parsed = listenbrainzConsentSchema.safeParse(await readJson(req))
        if (!parsed.success) return error(400, 'Invalid ListenBrainz consent')
        const connection = listening.get(account.id)
        if (!connection) return error(409, 'Connect ListenBrainz first')
        listening.set(account.id, { ...connection, shareForAi: parsed.data.shareForAi })
        return Response.json(connectionStatus(account.id))
      }
      if (path === '/api/listening/listenbrainz' && req.method === 'DELETE') {
        listening.delete(account.id)
        return Response.json(connectionStatus(account.id))
      }
      if (path === '/api/listening/genres' && req.method === 'GET') {
        const genres = await trackPlayRepo.getTopGenresByAccount(account.id)
        return Response.json({ genres })
      }
      if (path === '/api/listening/history' && req.method === 'GET') {
        const provider = url.searchParams.get('provider')
        if (provider !== 'spotify' && provider !== 'listenbrainz') {
          return error(400, 'Invalid provider')
        }
        const items = await listeningItemRepo.findByAccountAndProvider(account.id, provider)
        return Response.json({
          provider,
          items: items.map((c) => ({ id: c.itemKey, title: c.title, artist: c.artist })),
        })
      }
      if (path === '/api/listening/spotify/history' && req.method === 'DELETE') {
        const deleted = await listeningItemRepo.deleteByAccountAndProvider(account.id, 'spotify')
        // History deletion also purges durable listening_events for the account (#201).
        await listeningEventRepo.deleteByAccount(account.id)
        return Response.json({ deleted })
      }
      if (path === '/api/listening/listenbrainz/history' && req.method === 'DELETE') {
        const deleted = await listeningItemRepo.deleteByAccountAndProvider(
          account.id,
          'listenbrainz',
        )
        // History deletion also purges durable listening_events for the account (#201).
        await listeningEventRepo.deleteByAccount(account.id)
        return Response.json({ deleted })
      }
      if (path === '/api/listening/spotify' && req.method === 'GET') {
        const accessToken = await auth.accessToken(req)
        if (!accessToken) return error(502, 'Spotify listening data unavailable')
        try {
          const items = await spotifyRecent(accessToken, fetcher)
          try {
            await listeningItemRepo.upsertMany(account.id, 'spotify', items)
            await recordListeningEventsFromItems(account.id, 'spotify', items)
          } catch {
            // Isolate persistence failures from provider display
          }
          return Response.json(
            listeningResponseSchema.parse({
              provider: 'spotify',
              usage: providerPolicy.spotify.usage,
              items,
            }),
          )
        } catch {
          return error(502, 'Spotify listening data unavailable')
        }
      }
      if (path === '/api/listening/listenbrainz' && req.method === 'GET') {
        const connection = listening.get(account.id)
        if (!connection) return error(409, 'Connect ListenBrainz first')
        try {
          const items = await listenbrainzRecent(connection.username, fetcher)
          try {
            await listeningItemRepo.upsertMany(account.id, 'listenbrainz', items)
            await recordListeningEventsFromItems(account.id, 'listenbrainz', items)
          } catch {
            // Isolate persistence failures from provider display
          }
          return Response.json(
            listeningResponseSchema.parse({
              provider: 'listenbrainz',
              usage: connection.shareForAi ? providerPolicy.listenbrainz.usage : 'display_only',
              items,
            }),
          )
        } catch {
          return error(502, 'ListenBrainz listening data unavailable')
        }
      }
      return missing()
    }
    if (path === '/api/profile' && req.method === 'GET') {
      const profile = await profileRepo.synthesiseAndSave(account.id)
      return Response.json({ profile })
    }
    // Account-scoped playback telemetry: users read and delete only their own
    // events; retention pruning runs on both paths.
    if (path === '/api/playback/events' && req.method === 'GET') {
      await prunePlaybackEvents(clock())
      const requested = Number(url.searchParams.get('limit'))
      const limit =
        Number.isInteger(requested) && requested > 0
          ? Math.min(requested, MAX_PLAYBACK_EVENTS_PER_PAGE)
          : MAX_PLAYBACK_EVENTS_PER_PAGE
      const events = await playbackEventRepo.findByAccount(account.id, limit)
      return Response.json({ events: events.map((event) => playbackEventSchema.parse(event)) })
    }
    if (path === '/api/playback/events' && req.method === 'DELETE') {
      const deleted = await playbackEventRepo.deleteByAccount(account.id)
      return Response.json({ deleted })
    }
    const djMatch = path.match(/^\/api\/djs(?:\/([\w-]+))?$/)
    if (djMatch) {
      const id = djMatch[1]
      if (!id && req.method === 'GET') {
        await seedInitialDjIfNeeded(account.id)
        const djs = await djRepo.listByAccount(account.id)
        const { maxCustomDjs } = await entitlementsFor(account.id)
        return Response.json({ djs, total: djs.length, maxAllowed: maxCustomDjs })
      }
      if (!id && req.method === 'POST') {
        if (!isJson(req)) return error(415, 'Send JSON')
        const parsed = createDjInputSchema.safeParse(await readJson(req))
        if (!parsed.success) {
          const promptError = parsed.error.issues.find((i) => i.path.includes('prompt'))
          if (promptError)
            return error(400, `DJ prompt cannot exceed ${MAX_CUSTOM_DJ_PROMPT_LENGTH} characters`)
          return error(400, 'Invalid DJ details')
        }
        const { maxCustomDjs } = await entitlementsFor(account.id)
        try {
          const dj = await djRepo.create(account.id, parsed.data, { maxDjs: maxCustomDjs })
          await recordDjEvent({
            accountId: account.id,
            djId: dj.id,
            djName: dj.name,
            action: 'create',
            changed: [],
            styleBefore: null,
            styleAfter: dj.style,
            versionBefore: null,
            versionAfter: djVersion(dj.style, dj.prompt ?? undefined),
            coverIntervalBefore: null,
            coverIntervalAfter: dj.coverIntervalMinutes ?? null,
          })
          // Have the new DJ's first songs ready before any room asks.
          void options.picker?.seed({ ownerId: account.id, dj: dj.name })
          return Response.json(dj, { status: 201 })
        } catch (err: unknown) {
          if (
            (err as Error & { statusCode?: number }).statusCode === 409 ||
            (err as Error).message?.includes('already exists')
          ) {
            return error(409, 'A custom DJ with this name already exists')
          }
          if (
            (err as Error & { statusCode?: number }).statusCode === 400 ||
            (err as Error).message?.includes('custom DJs per account')
          ) {
            return error(400, `Maximum of ${maxCustomDjs} custom DJs per account reached`)
          }
          throw err
        }
      }
      if (id && req.method === 'PUT') {
        if (!isJson(req)) return error(415, 'Send JSON')
        const parsed = updateDjInputSchema.safeParse(await readJson(req))
        if (!parsed.success) {
          const promptError = parsed.error.issues.find((i) => i.path.includes('prompt'))
          if (promptError)
            return error(400, `DJ prompt cannot exceed ${MAX_CUSTOM_DJ_PROMPT_LENGTH} characters`)
          return error(400, 'Invalid DJ update')
        }
        try {
          const before = await djRepo.findById(id, account.id)
          const updated = await djRepo.update(id, account.id, parsed.data)
          if (!updated) return missing()
          if (before) {
            const fields = ['name', 'style', 'prompt', 'coverIntervalMinutes'] as const
            const changed = fields.filter(
              (field) => (before[field] ?? null) !== (updated[field] ?? null),
            )
            if (changed.length)
              await recordDjEvent({
                accountId: account.id,
                djId: updated.id,
                djName: updated.name,
                action: 'edit',
                changed: [...changed],
                styleBefore: before.style,
                styleAfter: updated.style,
                versionBefore: djVersion(before.style, before.prompt ?? undefined),
                versionAfter: djVersion(updated.style, updated.prompt ?? undefined),
                coverIntervalBefore: before.coverIntervalMinutes ?? null,
                coverIntervalAfter: updated.coverIntervalMinutes ?? null,
              })
          }
          // New style, prompt or name: its seeded songs no longer fit.
          const { name, style, prompt } = parsed.data
          if (name !== undefined || style !== undefined || prompt !== undefined) {
            const picker = options.picker
            if (picker)
              void picker
                .forget({ ownerId: account.id, dj: updated.name })
                .then(() => picker.seed({ ownerId: account.id, dj: updated.name }))
          }
          return Response.json(updated)
        } catch (err: unknown) {
          if (
            (err as Error & { statusCode?: number }).statusCode === 409 ||
            (err as Error).message?.includes('already exists')
          ) {
            return error(409, 'A custom DJ with this name already exists')
          }
          throw err
        }
      }
      if (id && req.method === 'DELETE') {
        const before = await djRepo.findById(id, account.id)
        const deleted = await djRepo.delete(id, account.id)
        if (!deleted) return missing()
        if (before)
          await recordDjEvent({
            accountId: account.id,
            djId: before.id,
            djName: before.name,
            action: 'delete',
            changed: [],
            styleBefore: before.style,
            styleAfter: null,
            versionBefore: djVersion(before.style, before.prompt ?? undefined),
            versionAfter: null,
            coverIntervalBefore: before.coverIntervalMinutes ?? null,
            coverIntervalAfter: null,
          })
        return Response.json({ deleted: true })
      }
    }
    if (path === '/api/spotify/resolve' && req.method === 'POST') {
      if (!isJson(req)) return error(415, 'Send JSON')
      const parsed = resolveTrackInputSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid track input')
      const accessToken = await auth.accessToken(req)
      if (!accessToken) return error(502, 'Spotify access unavailable')
      try {
        const track = await resolveSpotifyTrack(
          accessToken,
          parsed.data.title,
          parsed.data.artist,
          fetcher,
          { cache: lookupCache, logger: log },
        )
        return Response.json({ track })
      } catch (err) {
        if (err instanceof SpotifyRateLimitError) return spotifyBusy(err)
        throw err
      }
    }
    // MU0b: session-authenticated exchange that feeds the Web Playback SDK. The strict
    // shared contract keeps the response data-minimal: only the short-lived access token.
    if (path === '/api/spotify/player-token' && req.method === 'GET') {
      const minute = Math.floor(clock() / 60000)
      // #162: prune buckets from elapsed minutes on use, bounding the map to
      // accounts requesting within the current minute.
      for (const [accountId, entry] of playerTokenBuckets) {
        if (entry.minute !== minute) playerTokenBuckets.delete(accountId)
      }
      const bucket = playerTokenBuckets.get(account.id)
      const count = bucket?.minute === minute ? bucket.count + 1 : 1
      playerTokenBuckets.set(account.id, { minute, count })
      if (count > (await entitlementsFor(account.id)).playerTokenRatePerMinute) {
        return new Response(
          JSON.stringify({ error: 'Too many player token requests; retry shortly' }),
          {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': '60' },
          },
        )
      }
      const playerToken = await auth.accessToken(req)
      if (!playerToken) return error(502, 'Spotify playback token unavailable')
      return Response.json(playerTokenResponseSchema.parse({ token: playerToken }))
    }
    if (path === '/api/spotify/play' && req.method === 'POST') {
      if (!isJson(req)) return error(415, 'Send JSON')
      const parsed = playSpotifyInputSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Spotify URI required')
      const accessToken = await auth.accessToken(req)
      if (!accessToken) return error(502, 'Spotify access unavailable')
      try {
        const playUrl = parsed.data.deviceId
          ? `${config().providers.spotifyApiBase}/v1/me/player/play?device_id=${encodeURIComponent(parsed.data.deviceId)}`
          : `${config().providers.spotifyApiBase}/v1/me/player/play`
        const playRes = await fetcher(playUrl, {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ uris: [parsed.data.uri] }),
          signal: AbortSignal.timeout(config().providers.timeoutMs),
        })
        if (!playRes.ok) {
          const reason = await classifyPlayFailure(playRes)
          const headers: Record<string, string> = {}
          if (reason === 'rate_limited') {
            const retryAfter = playRes.headers.get('retry-after')
            if (retryAfter) headers['retry-after'] = retryAfter
          }
          return Response.json(playFailure(reason), { status: playFailureStatus[reason], headers })
        }
        return Response.json({ played: true })
      } catch {
        return Response.json(playFailure('upstream_error'), { status: 502 })
      }
    }
    if (path.startsWith('/api/library')) {
      const now = clock()
      if (path === '/api/library/spotify/sync' && req.method === 'POST') {
        const accessToken = await auth.accessToken(req)
        if (!accessToken) return error(502, 'Spotify access unavailable')
        try {
          const spotifyRes = await spotifyFetch(
            `${config().providers.spotifyApiBase}/v1/me/tracks?limit=50`,
            {
              headers: { authorization: `Bearer ${accessToken}` },
              signal: AbortSignal.timeout(config().providers.timeoutMs),
            },
            fetcher,
          )
          if (!spotifyRes.ok) return error(502, 'Failed to fetch Spotify liked songs')
          const data = (await spotifyRes.json()) as {
            items?: Array<{
              added_at?: string
              track?: { id?: string; name?: string; artists?: Array<{ name?: string }> }
            }>
          }
          const tracks = (data.items ?? [])
            .map((item) => ({
              providerTrackId: item.track?.id ?? '',
              title: item.track?.name ?? '',
              artist:
                item.track?.artists
                  ?.map((a) => a.name)
                  .filter(Boolean)
                  .join(', ') ?? 'Unknown Artist',
              addedAt: item.added_at ?? null,
            }))
            .filter((t) => !!t.providerTrackId && !!t.title)
          const synced = await likedSongRepo.upsertBatch(account.id, tracks)
          return Response.json({ synced })
        } catch (err) {
          if (err instanceof SpotifyRateLimitError) return spotifyBusy(err)
          return error(502, 'Failed to fetch Spotify liked songs')
        }
      }
      if (path === '/api/library/liked' && req.method === 'GET') {
        const songs = await likedSongRepo.findByAccount(account.id)
        return Response.json({ songs })
      }
      if (path === '/api/library/muted' && req.method === 'GET') {
        const muted = await mutedTrackRepo.findActiveMuted(account.id, now)
        return Response.json({ muted })
      }
      if (path === '/api/library/muted' && req.method === 'POST') {
        if (!isJson(req)) return error(415, 'Send JSON')
        const parsed = muteTrackInputSchema.safeParse(await readJson(req))
        if (!parsed.success) return error(400, 'Invalid mute input')
        const expiresAt = parsed.data.durationMs
          ? new Date(now + parsed.data.durationMs).toISOString()
          : null
        const muted = await mutedTrackRepo.muteTrack({
          accountId: account.id,
          trackId: parsed.data.trackId,
          title: parsed.data.title,
          artist: parsed.data.artist,
          reason: parsed.data.reason ?? null,
          expiresAt,
          albumArtUrl: parsed.data.albumArtUrl ?? null,
        })
        await muteEventRepo.record({
          accountId: account.id,
          action: 'mute',
          target: 'song',
          trackId: parsed.data.trackId,
          artistKey: null,
          ...(await muteContext(account.id, parsed.data.roomId)),
          title: parsed.data.title,
          artist: parsed.data.artist,
          origin: parsed.data.origin ?? null,
        })
        await removeMutedDjPicks(account.id, now)
        return Response.json(muted, { status: 201 })
      }
      // The account's own mute and unmute history, newest first.
      if (path === '/api/library/mute-events' && req.method === 'GET') {
        const requested = Number(url.searchParams.get('limit'))
        const limit =
          Number.isInteger(requested) && requested > 0
            ? Math.min(requested, MAX_MUTE_EVENTS_PER_PAGE)
            : MAX_MUTE_EVENTS_PER_PAGE
        const events = await muteEventRepo.findByAccount(account.id, limit)
        return Response.json({ events: events.map((event) => muteEventSchema.parse(event)) })
      }
      if (path === '/api/library/mute-events' && req.method === 'DELETE') {
        return Response.json({ deleted: await muteEventRepo.deleteByAccount(account.id) })
      }
      // The songs this account has liked, newest first: the filled thumbs.
      if (path === '/api/library/likes' && req.method === 'GET') {
        return Response.json({ trackIds: await likeRepo.likedTrackIds(account.id) })
      }
      // The account's own like and unlike history, newest first.
      if (path === '/api/library/like-events' && req.method === 'GET') {
        const requested = Number(url.searchParams.get('limit'))
        const limit =
          Number.isInteger(requested) && requested > 0
            ? Math.min(requested, MAX_LIKE_EVENTS_PER_PAGE)
            : MAX_LIKE_EVENTS_PER_PAGE
        const events = await likeRepo.findEvents(account.id, limit)
        return Response.json({ events: events.map((event) => likeEventSchema.parse(event)) })
      }
      if (path === '/api/library/like-events' && req.method === 'DELETE') {
        return Response.json({ deleted: await likeRepo.deleteEvents(account.id) })
      }
      if (path === '/api/library/muted-artists' && req.method === 'GET') {
        return Response.json({ artists: await mutedArtistRepo.findByAccount(account.id) })
      }
      if (path === '/api/library/muted-artists' && req.method === 'POST') {
        if (!isJson(req)) return error(415, 'Send JSON')
        const parsed = muteArtistInputSchema.safeParse(await readJson(req))
        if (!parsed.success || !artistKey(parsed.data.artist)) return error(400, 'Invalid artist')
        const muted = await mutedArtistRepo.muteArtist(
          account.id,
          parsed.data.artist,
          parsed.data.albumArtUrl ?? null,
        )
        await muteEventRepo.record({
          accountId: account.id,
          action: 'mute',
          target: 'artist',
          trackId: null,
          artistKey: muted.artistKey,
          ...(await muteContext(account.id, parsed.data.roomId)),
          artist: muted.artistName,
          origin: parsed.data.origin ?? null,
        })
        await removeMutedDjPicks(account.id, now)
        return Response.json(muted, { status: 201 })
      }
      if (path.startsWith('/api/library/muted-artists/') && req.method === 'DELETE') {
        const key = decodeURIComponent(path.slice('/api/library/muted-artists/'.length))
        if (!key) return error(400, 'Artist required')
        const artistName = (await mutedArtistRepo.findByAccount(account.id)).find(
          (artist) => artist.artistKey === key,
        )?.artistName
        const unmuted = await mutedArtistRepo.unmuteArtist(account.id, key)
        if (unmuted)
          await muteEventRepo.record({
            accountId: account.id,
            action: 'unmute',
            target: 'artist',
            trackId: null,
            artistKey: key,
            ...(await muteContext(account.id, url.searchParams.get('room'))),
            artist: artistName ?? null,
            origin: telemetryOriginParam(url),
          })
        return Response.json({ unmuted })
      }
      if (path.startsWith('/api/library/muted/') && req.method === 'DELETE') {
        const trackId = decodeURIComponent(path.slice('/api/library/muted/'.length))
        if (!trackId) return error(400, 'Track ID required')
        const song = (await mutedTrackRepo.findActiveMuted(account.id, now)).find(
          (muted) => muted.trackId === trackId,
        )
        const unmuted = await mutedTrackRepo.unmuteTrack(account.id, trackId)
        if (unmuted)
          await muteEventRepo.record({
            accountId: account.id,
            action: 'unmute',
            target: 'song',
            trackId,
            artistKey: null,
            ...(await muteContext(account.id, url.searchParams.get('room'))),
            title: song?.title ?? null,
            artist: song?.artist ?? null,
            origin: telemetryOriginParam(url),
          })
        return Response.json({ unmuted })
      }
      // MU0d: Spotify playlist sync, browse and deletion controls. Synced
      // playlists are display-and-seed snapshots; their content never reaches
      // the model in this merge unit (MU2b owns ingestion behind a kill-switch).
      if (path === '/api/library/spotify/playlists/sync' && req.method === 'POST') {
        const accessToken = await auth.accessToken(req)
        if (!accessToken) return error(502, 'Spotify access unavailable')
        try {
          const playlists = await spotifyPlaylists(accessToken, fetcher)
          const synced = await playlistRepo.replaceForAccount(account.id, playlists)
          await recordAccountEvent(account.id, {
            kind: 'playlist-sync',
            valueAfter: `${counted(synced, 'playlist')}, ${counted(
              playlists.reduce((songs, playlist) => songs + playlist.tracks.length, 0),
              'song',
            )}`,
          })
          return Response.json(playlistSyncResponseSchema.parse({ synced }))
        } catch (err) {
          // Sessions granted before the playlist-read-private expansion get an
          // honest 403 the UI turns into the MU0b re-consent prompt.
          if (err instanceof SpotifyInsufficientScopeError) {
            return error(403, 'Spotify permissions are missing playlist scopes')
          }
          return error(502, 'Failed to fetch Spotify playlists')
        }
      }
      if (path === '/api/library/playlists' && req.method === 'GET') {
        // Retention pruning runs on the read path, mirroring playback events.
        await playlistRepo.deleteOlderThan(now - config().retention.playlistMs)
        const records = await playlistRepo.findByAccount(account.id)
        return Response.json(
          playlistsResponseSchema.parse({
            provider: 'spotify',
            usage: providerPolicy.spotify.usage,
            playlists: records.map((playlist) => ({
              id: playlist.id,
              provider: playlist.provider,
              providerPlaylistId: playlist.providerPlaylistId,
              name: playlist.name,
              syncedAt: playlist.syncedAt,
              // Data minimisation: persistence metadata (account, position,
              // provider track IDs) never leaks through the strict contract.
              tracks: playlist.tracks.map((track) => ({
                id: track.providerTrackId,
                uri: track.uri,
                title: track.title,
                artist: track.artist,
                previewUrl: track.previewUrl,
                ...(track.durationMs === undefined ? {} : { durationMs: track.durationMs }),
              })),
            })),
          }),
        )
      }
      if (path === '/api/library/playlists' && req.method === 'DELETE') {
        const deleted = await playlistRepo.deleteByAccount(account.id)
        if (deleted)
          await recordAccountEvent(account.id, {
            kind: 'playlist-remove',
            valueBefore: 'all',
            valueAfter: counted(deleted, 'playlist'),
          })
        return Response.json(playlistDeleteResponseSchema.parse({ deleted }))
      }
      if (path.startsWith('/api/library/playlists/') && req.method === 'DELETE') {
        const providerPlaylistId = decodeURIComponent(path.slice('/api/library/playlists/'.length))
        if (!providerPlaylistId) return error(400, 'Playlist ID required')
        const deleted = await playlistRepo.deleteByProviderId(account.id, providerPlaylistId)
        if (!deleted) return missing()
        await recordAccountEvent(account.id, {
          kind: 'playlist-remove',
          valueBefore: providerPlaylistId.slice(0, MAX_TELEMETRY_VALUE_LENGTH),
          valueAfter: counted(1, 'playlist'),
        })
        return Response.json({ deleted: true })
      }
      return missing()
    }
    // Phase 8 insights: Musical DNA (MU2). Identity is session-derived.
    if (path === '/api/insights' && req.method === 'POST') {
      if (!isJson(req)) return error(415, 'Send JSON')
      const parsed = insightRequestSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid insight request')

      const origin = 'connected'

      const listeningConnection = listening.get(account.id)
      if (!listeningConnection || !listeningConnection.shareForAi) {
        return Response.json({
          status: 'consent_required',
          origin,
          method: 'none',
          dna: null,
        })
      }

      let evidence: Evidence[]
      let trackPlays: {
        trackId: string
        title: string
        artist: string
        genre?: string
      }[] = []

      try {
        evidence = (await listenbrainzRecent(listeningConnection.username, fetcher)).map(
          (item) => ({
            ...item,
            source: 'listenbrainz' as const,
          }),
        )
      } catch {
        return Response.json({
          status: 'unavailable',
          origin,
          method: 'none',
          dna: null,
        })
      }
      try {
        const plays = await trackPlayRepo.findByAccount(account.id, 50)
        // track_plays stores track id + genre only; contribute genre-bearing
        // rows without inventing artist credits (empty artist is ignored by
        // unique-artist and pattern extraction).
        trackPlays = plays.map((play) => ({
          trackId: play.trackId,
          title: play.trackId,
          artist: '',
          genre: play.genre,
        }))
      } catch {
        trackPlays = []
      }

      const dna: MusicalDna = musicalDnaSchema.parse(computeMusicalDna(evidence, trackPlays))
      return Response.json({
        status: 'ready',
        origin,
        method: 'rules',
        dna,
      })
    }
    if (!path.startsWith('/api/party')) return missing()
    if (req.method === 'POST' && !isJson(req)) return error(415, 'Send JSON')
    const now = clock()
    suggestions.prune(now, config().rooms.maxTotalActive)
    if (path === '/api/party' && (req.method === 'PUT' || req.method === 'POST')) {
      const reuseLatest = req.method === 'PUT'
      if (
        reuseLatest &&
        (req.body ||
          url.search ||
          req.headers.has('authorization') ||
          req.headers.has('x-host-key'))
      ) {
        return error(400, 'Open your room using your session only')
      }
      const parsed = roomSchema.safeParse(
        reuseLatest ? { dj: INITIAL_CUSTOM_DJ.name } : await readJson(req),
      )
      if (!parsed.success || (parsed.data.current && !isPlayableRoomTrack(parsed.data.current)))
        return error(400, 'Invalid room entry')

      try {
        const guest = token()
        const host = token()
        const resumed = reuseLatest
          ? (await roomRepo.findActiveByOwner(account.id)).at(-1)
          : undefined
        const created = await roomRepo.create(
          {
            ownerId: account.id,
            hostKey: host,
            guestKey: guest,
            dj: parsed.data.dj,
            currentTrack: parsed.data.current?.id ?? null,
          },
          {
            reuseLatest,
            onArchived: (id) => dispatchSuggestion(id, { type: 'close' }),
            maxPerOwner: (await entitlementsFor(account.id)).maxActiveRooms,
            maxTotal: config().rooms.maxTotalActive,
          },
        )
        // Have the DJ's song ideas ready before the first pick asks for them.
        options.picker?.warm({ roomId: created.id, dj: created.dj, ownerId: account.id })
        if (reuseLatest) {
          if (resumed?.id === created.id)
            await recordRoomEvent(created, account.id, 'host', {
              trackId: created.currentTrack,
              kind: 'room-resume',
            })
          return Response.json(await partyState(created))
        }
        if (parsed.data.current) {
          await roomTrackRepo.upsert(created.id, parsed.data.current, 'seed', account.id)
          await recordRoomEvent(created, account.id, 'host', {
            trackId: parsed.data.current.id,
            kind: 'room-start',
            trackSource: 'seed',
          })
        }
        await invitationRepo.createInvitation(
          created.id,
          guest,
          now + config().rooms.invitationTtlMs,
        )
        return Response.json({ guest, host }, { status: 201 })
      } catch (err: unknown) {
        if ((err as Error & { statusCode?: number }).statusCode === 429) {
          return error(429, 'Party limit reached')
        }
        throw err
      }
    }
    if (path === '/api/party/telemetry' && req.method === 'POST') {
      if (!isJson(req)) return error(415, 'Send JSON')
      const parsed = djTrackEventSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid telemetry event')
      const record = await djTrackEventRepo.recordEvent({
        roomId: parsed.data.roomId ?? null,
        accountId: account.id,
        djId: parsed.data.djId ?? null,
        trackId: parsed.data.trackId,
        event: parsed.data.event,
      })
      return Response.json(record, { status: 201 })
    }
    const exposureId = mi
      ? exposureIdSchema.safeParse(req.headers.get('x-encore-exposure')).data
      : undefined
    const roomId = url.searchParams.get('room')
    let room =
      req.headers.has('authorization') || roomId !== null
        ? await resolvePartyRoom(req, account.id, roomId ?? undefined, true)
        : (await roomRepo.findActiveByOwner(account.id)).at(-1)
    if (!room) return missing()
    const hostKeyHeader = req.headers.get('x-host-key')
    const isHost =
      account.id === room.ownerId &&
      (hostKeyHeader ? matchesSecret(hashRoomKey(hostKeyHeader), room.hostKey) : true)
    // Actor class is derived from the session and the room role, never from
    // client assertion (threat model 5).
    const actorClass: PlaybackActorClass = account.id === room.ownerId ? 'host' : 'guest'
    if (path === '/api/party/playback/events' && req.method === 'POST') {
      const parsed = playbackEventInputSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid playback event')
      await prunePlaybackEvents(now)
      // The browser reports what only the player knows (positions, volume,
      // controls used outside Encore); the server adds the DJ, style and source.
      const { trackId = null, ...reported } = parsed.data
      const record = await playbackEventRepo.recordEvent({
        roomId: room.id,
        accountId: account.id,
        actorClass,
        trackId,
        dj: room.dj,
        djStyle: (await djStyleFor(room.ownerId, room.dj)) || null,
        trackSource: await roomTrackSource(room.id, trackId),
        ...reported,
      })
      return Response.json(playbackEventSchema.parse(record), { status: 201 })
    }
    // A thumbs up (or its removal) on the playing song or a queued one. The
    // song, the DJ and their genre come from the room, never from the client.
    if (path === '/api/party/likes' && req.method === 'POST') {
      const parsed = likeTrackInputSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid like')
      const { trackId, liked, source } = parsed.data
      const party = await partyState(room)
      const playing = party.current === trackId
      const queuePosition = party.requests.indexOf(trackId)
      const track = (await roomTrackRepo.findByRoom(room.id)).find((r) => r.id === trackId)
      if (!track || (!playing && queuePosition < 0))
        return error(404, 'That song is not playing or queued here')
      const albumArtUrl = track.albumArtUrl ?? null
      await likeRepo.setLiked(
        account.id,
        { trackId, title: track.title, artist: track.artist, albumArtUrl },
        liked,
      )
      await likeRepo.recordEvent({
        accountId: account.id,
        roomId: room.id,
        actorClass,
        action: liked ? 'like' : 'unlike',
        source,
        dj: party.dj,
        djGenre: party.djGenre || null,
        trackId,
        uri: track.uri,
        title: track.title,
        artist: track.artist,
        genre: track.genre ?? null,
        albumArtUrl,
        durationMs: track.durationMs ?? null,
        previewUrl: track.previewUrl ?? null,
        playing,
        queuePosition: playing ? null : queuePosition,
        addedBy: track.addedBy,
        trackSource: track.source,
      })
      return Response.json({ trackId, liked }, { status: 201 })
    }
    if (path === '/api/party/invitations' && req.method === 'POST') {
      if (!isHost) return error(403, 'Host access required')
      await invitationRepo.revokeByRoom(room.id)
      const newInvite = token()
      const expiresAt = now + config().rooms.invitationTtlMs
      await invitationRepo.createInvitation(room.id, newInvite, expiresAt)
      await roomRepo.rotateGuestKey(room.id, newInvite)
      return Response.json({ token: newInvite, expiresAt }, { status: 201 })
    }
    if (path === '/api/party/invitations' && req.method === 'DELETE') {
      if (!isHost) return error(403, 'Host access required')
      await invitationRepo.revokeByRoom(room.id)
      await roomRepo.rotateGuestKey(room.id, token())
      return Response.json({ revoked: true })
    }
    if (path === '/api/party/members' && req.method === 'GET') {
      const members = await invitationRepo.findMembershipsByRoom(room.id, now)
      return Response.json({
        members: members.map((m) => ({
          accountId: m.accountId,
          role: m.role,
          joinedAt: m.joinedAt,
        })),
      })
    }
    if (path === '/api/party' && req.method === 'GET') {
      const party = await partyState(room)
      if (isHost && party.requests.length) {
        const labels = await queueRepo.guestRequests(room.id, room.dj)
        if (labels.length) party.guestRequests = labels
      }
      return Response.json(party)
    }
    if (path === '/api/party' && req.method === 'DELETE') {
      if (!isHost) return error(403, 'Host access required')
      await recordRoomEvent(room, account.id, actorClass, {
        trackId: room.currentTrack,
        kind: 'room-close',
      })
      // Closing archives the room: every delete here is a soft delete, so the
      // queue (moved to its history), songs, chat and telemetry are kept for
      // analysis while no one can see them any more.
      await queueRepo.clearByRoom(room.id)
      await roomTrackRepo.deleteByRoom(room.id)
      await chatMessageRepo.deleteByRoom(room.id)
      await roomRepo.delete(room.id)
      // Include any selection started while the room was still discoverable.
      dispatchSuggestion(room.id, { type: 'close' })
      return Response.json({ closed: true })
    }
    // Room-scoped chat message endpoints (MU1b): member-scoped reads within the
    // replay window and user-facing (soft) deletion of own messages. Messages
    // older than the window are kept forever; they are only left out of replay.
    if (
      (path === '/api/party/messages' || path === '/api/party/chat/messages') &&
      req.method === 'GET'
    ) {
      const requestedDj = url.searchParams.get('dj') || room.dj
      if (requestedDj !== room.dj) return missing()
      const messages = await chatMessageRepo.findForMember(room.id, account.id, {
        now,
        sinceMs: now - config().chat.retentionMs,
        limit: config().chat.maxMessagesPerRoom,
        dj: room.dj,
      })
      return Response.json({ messages })
    }
    const singleMsgMatch = path.match(/^\/api\/party\/(?:chat\/)?messages\/([\w-]+)$/)
    if (singleMsgMatch && req.method === 'DELETE') {
      const messageId = singleMsgMatch[1]
      try {
        const deleted = await chatMessageRepo.deleteMessage(messageId, account.id)
        if (!deleted) return missing()
        return Response.json({ deleted: true })
      } catch (err: unknown) {
        if ((err as Error & { statusCode?: number }).statusCode === 403) {
          return error(403, 'Cannot delete another user message')
        }
        throw err
      }
    }
    if (
      (path === '/api/party/messages' || path === '/api/party/chat/messages') &&
      req.method === 'DELETE'
    ) {
      const deleted = await chatMessageRepo.deleteByAccountInRoom(room.id, account.id)
      return Response.json({ deleted })
    }
    if (req.method === 'POST' && path === '/api/party/rotation') {
      if (!isHost) return error(403, 'Host access required')
      const input = rotationInputSchema.safeParse(await readJson(req))
      if (!input.success) return error(400, 'Invalid rotation')
      // The browser's genre is ignored: the server knows the room DJ's genre.
      let result: ProactiveResult
      try {
        result = await proactivePick(room, req, now)
      } catch (err) {
        if (err instanceof SpotifyRateLimitError) return spotifyBusy(err)
        logPickFailure(path, err)
        return error(502, (err as Error).message || 'Genre search unavailable')
      }
      const pick = result.pick
      // The DJ is queueing this song: quietly look for covers its artist recorded.
      if (pick)
        void options.covers?.discover({ roomId: room.id, dj: room.dj, artist: pick.track.artist })
      return Response.json({
        track: pick?.track ?? null,
        ...(pick?.reason ? { reason: pick.reason } : {}),
      })
    }
    if (req.method === 'POST' && path === '/api/party/current') {
      if (!isHost) return error(403, 'Host access required')
      const parsed = updateCurrentSchema.safeParse(await readJson(req))
      if (!parsed.success || (parsed.data.current && !isPlayableRoomTrack(parsed.data.current)))
        return error(400, 'Invalid track')
      if (parsed.data.revision !== undefined && parsed.data.revision !== room.revision) {
        return error(409, 'Queue revision conflict')
      }
      const { current, dj, revision } = parsed.data
      // The song this one replaces, for telemetry; none means the room starts.
      const previousTrack = room.currentTrack
      if (!current && dj === room.dj) return Response.json(await partyState(room))
      const pending = suggestions.waiting(room.id, now, started)
      const queuedRequests = current ? await queueRepo.getRequests(room.id, room.dj) : []
      const updated = await roomRepo.updateCurrentTrack(room.id, current?.id, dj, revision)
      if (!updated) {
        if (parsed.data.revision !== undefined) {
          return error(409, 'Queue revision conflict')
        }
        return missing()
      }
      if (dj !== room.dj) {
        const switched = dispatchSuggestion(room.id, { type: 'switchDj', now })
        if (switched.state.phase === 'switching') {
          await settleSuggestion(room, account.id, actorClass, now, switched.state, {
            type: 'switched',
          })
        }
        await recordRoomEvent(updated, account.id, actorClass, {
          trackId: null,
          kind: 'dj-change',
          valueBefore: room.dj,
          valueAfter: dj,
        })
        options.picker?.warm({ roomId: room.id, dj, ownerId: room.ownerId })
      }
      if (!current) return Response.json(await partyState(updated))
      // #147: an accepted DJ recommendation is attributed as 'recommendation';
      // the room-track entry source stays within its seed/host/request union.
      const acceptedRecommendation =
        dj === room.dj &&
        (
          await settleSuggestion(room, account.id, actorClass, now, pending, {
            type: 'play',
            trackId: current.id,
          })
        ).outcome?.kind === 'accepted'
      const source = acceptedRecommendation
        ? 'recommendation'
        : queuedRequests.includes(current.id)
          ? 'request'
          : 'host'
      await roomTrackRepo.upsert(
        room.id,
        current,
        source === 'recommendation' ? 'host' : source,
        account.id,
      )
      await queueRepo.popTrack(room.id, current.id, room.dj)
      room = updated
      await trackPlayRepo.recordPlay(account.id, current.id, source, current.genre ?? 'unknown', {
        roomId: room.id,
        dj: room.dj,
      })
      try {
        const playedAt = new Date(now)
        await listeningEventRepo.recordEvent({
          accountId: account.id,
          provider: 'encore',
          trackId: current.id,
          title: current.title,
          artist: current.artist,
          playedAt,
          eventKey: `encore:${current.id}:${playedAt.toISOString()}`,
        })
      } catch {
        // Isolate durable event persistence from party mutations
      }
      const command = await recordRoomEvent(room, account.id, actorClass, {
        trackId: current.id,
        kind: acceptedRecommendation ? 'accept' : 'play',
        trackSource: source,
        relatedTrackId: previousTrack && previousTrack !== current.id ? previousTrack : null,
      })
      if (!previousTrack)
        await recordRoomEvent(room, account.id, actorClass, {
          trackId: current.id,
          kind: 'room-start',
          trackSource: source,
        })
      // The song is starting: post its prepared announcement, if any.
      try {
        await options.packager?.take({ roomId: room.id, dj: room.dj, trackId: current.id })
      } catch (err) {
        console.error('Encore: DJ announcement failed:', err)
      }
      const response = Response.json(await partyState(room))
      if (mi && command && exposureId && current.uri === 'spotify:track:' + current.id) {
        const attempt = await telemetryRead(null, () =>
          mi.attempt(account.id, exposureId, command.id, updated.revision),
        )
        if (attempt) response.headers.set('x-encore-attempt', attempt)
      }
      return response
    }
    if (req.method === 'POST' && path === '/api/party/dj/prepare') {
      if (!isHost) return error(403, 'Host access required')
      const parsed = prepareSongsSchema.safeParse(req.body ? await readJson(req) : {})
      if (!parsed.success) return error(400, 'Invalid preparation')
      if (!options.packager) return Response.json({ packages: [] })
      const state = await partyState(room)
      const packages = options.packager.prepare({
        roomId: room.id,
        dj: room.dj,
        upNext: state.requestTracks,
        startsInMs: parsed.data.startsInMs,
        voice: parsed.data.voice,
      })
      return Response.json({ packages })
    }
    const announcementAudio = path.match(/^\/api\/party\/dj\/announcements\/([\w-]+)\/audio$/)
    if (announcementAudio && req.method === 'GET') {
      if (!isHost) return error(403, 'Host access required')
      const clip = options.packager?.audio(room.id, announcementAudio[1])
      if (!clip) return missing()
      return new Response(new Uint8Array(clip.bytes), {
        headers: { 'content-type': clip.contentType, 'cache-control': 'no-store' },
      })
    }
    if (req.method === 'POST' && path === '/api/party/requests') {
      const parsed = changeSchemaWithRevision.safeParse(await readJson(req))
      if (!parsed.success || !isPlayableRoomTrack(parsed.data.track))
        return error(400, 'Invalid track')
      if (parsed.data.revision !== undefined && parsed.data.revision !== room.revision) {
        return error(409, 'Queue revision conflict')
      }
      if (parsed.data.djPick && !isHost) return error(403, 'Host access required')
      // The DJ never queues a song on the host's mute list; people still can.
      if (parsed.data.djPick && (await blocklistFor(room.ownerId, now)).blocks(parsed.data.track))
        return error(422, "That song is on the host's mute list.")
      try {
        await roomTrackRepo.upsert(room.id, parsed.data.track, 'request', account.id)
        // A DJ pick is nobody's request (added_by null) and queues behind
        // people's requests; see QueueRepository.addTrack.
        const result = await queueRepo.addTrack(
          room.id,
          parsed.data.track.id,
          parsed.data.djPick ? undefined : account.id,
          parsed.data.revision,
          room.dj,
        )
        const added = parsed.data.track.id
        // Queueing the waiting suggestion takes it up (see suggestions.ts).
        const suggested = suggestions.waiting(room.id, now, started)?.trackId === added
        const placement = await recordQueuedTrack(
          room,
          account.id,
          actorClass,
          added,
          result.requests,
          parsed.data.origin ?? (suggested ? 'suggestion' : parsed.data.djPick ? 'dj-pick' : null),
          parsed.data.djPick ? 'dj' : isHost ? 'host' : 'request',
        )
        if (
          mi &&
          placement &&
          exposureId &&
          result.queued &&
          parsed.data.track.uri === 'spotify:track:' + added
        ) {
          const owner = room.ownerId
          await telemetryRead(false, () =>
            mi.placed(owner, exposureId, placement.id, result.revision),
          )
        }
        return Response.json(await partyState({ ...room, revision: result.revision }))
      } catch (err: unknown) {
        return queueError(err)
      }
    }
    const requestDeleteMatch = path.match(/^\/api\/party\/requests\/([\w-]+)$/)
    if ((requestDeleteMatch || path === '/api/party/requests') && req.method === 'DELETE') {
      const parsed = removeRequestSchema.safeParse(req.body ? await readJson(req) : {})
      if (!parsed.success) return error(400, 'Invalid queue removal')
      const trackId = requestDeleteMatch?.[1] ?? parsed.data.trackId
      if (!trackId || (parsed.data.trackId && trackId !== parsed.data.trackId)) {
        return error(400, 'Track ID required')
      }
      const queuedBefore = await telemetryRead<string[]>([], () =>
        queueRepo.getRequests(room.id, room.dj),
      )
      const djPicks = await telemetryRead<string[]>([], () =>
        queueRepo.getDjPicks(room.id, room.dj),
      )
      let result
      try {
        result = await queueRepo.removeTrack(room.id, trackId, room.dj, {
          addedBy: isHost ? undefined : account.id,
          revision: parsed.data.revision,
        })
      } catch (err) {
        return queueError(err)
      }
      if (result.removed) {
        await recordRoomEvent(room, account.id, actorClass, {
          trackId,
          kind: 'queue-remove',
          origin: 'queue',
          trackSource: djPicks.includes(trackId) ? 'dj' : 'request',
          ...positionIn(queuedBefore, trackId),
        })
      }
      return Response.json(await partyState({ ...room, revision: result.revision }))
    }
    const requestMoveMatch =
      req.method === 'POST' && path.match(/^\/api\/party\/requests\/([\w-]+)\/move$/)
    if (requestMoveMatch) {
      if (!isHost) return error(403, 'Host access required')
      const trackId = requestMoveMatch[1]
      const parsed = moveRequestSchema.safeParse(await readJson(req))
      if (!parsed.success) return error(400, 'Invalid queue move')
      const { beforeTrackId, revision } = parsed.data
      const queuedBefore = await telemetryRead<string[]>([], () =>
        queueRepo.getRequests(room.id, room.dj),
      )
      let result
      try {
        result = await queueRepo.moveTrack(
          room.id,
          trackId,
          beforeTrackId ?? null,
          revision,
          room.dj,
        )
      } catch (err) {
        return queueError(err)
      }
      if (result.moved) {
        await recordRoomEvent(room, account.id, actorClass, {
          trackId,
          kind: 'queue-move',
          origin: 'queue',
          fromIndex: positionIn(queuedBefore, trackId).fromIndex,
          toIndex: result.requests.indexOf(trackId),
          queueLength: result.requests.length,
        })
      }
      return Response.json(await partyState({ ...room, revision: result.revision }))
    }
    if (req.method === 'POST' && path === '/api/party/recommendation') {
      if (!isHost) return error(403, 'Host access required')
      // A proactive suggestion: only the current DJ's genre, like the queue
      // top-up. No chat history, listening taste or room history.
      const pending = suggestions.waiting(room.id, now)
      const request = Symbol()
      if (dispatchSuggestion(room.id, { type: 'request', request, started }).rejected)
        return staleRecommendation()
      let result: ProactiveResult
      try {
        result = await proactivePick(room, req, now)
      } catch (err) {
        if (dispatchSuggestion(room.id, { type: 'finish', request }).rejected)
          return staleRecommendation()
        if (err instanceof SpotifyRateLimitError) return spotifyBusy(err)
        logPickFailure(path, err)
        return error(502, 'The DJ could not reach Spotify. Try again shortly.')
      }
      const pick = result.pick
      await settleSuggestion(room, account.id, actorClass, now, pending, {
        type: 'replace',
        request,
      })
      await recordRoomEvent(room, account.id, actorClass, {
        trackId: pick?.track.id ?? null,
        kind: 'suggestion-requested',
        origin: 'suggestion',
        trackSource: pick ? 'dj' : null,
      })
      const checked = dispatchSuggestion(room.id, { type: pick ? 'picked' : 'finish', request })
      if (checked.rejected) return staleRecommendation()
      if (!pick) {
        // Nothing fitting: the DJ says so rather than reaching outside its genre.
        return Response.json({
          dj: room.dj,
          reason: `I couldn't find a ${result.genre ?? 'fitting'} song I haven't played yet.`,
          evidenceIds: [],
          source: 'fallback',
          revision: room.revision,
        })
      }
      const { track } = pick
      const reason = pick.reason || (await suggestionReason(room, track))
      return respondRecommendation(
        room.id,
        {
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          spotifyUri: track.uri,
          previewUrl: track.previewUrl ?? null,
          track,
          dj: room.dj,
          reason: reason.slice(0, MAX_DJ_REASON_LENGTH),
          evidenceIds: [],
          source: pick.source,
          revision: room.revision,
        },
        now,
        request,
      )
    }
    return missing()
  }
}
