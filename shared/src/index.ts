import { z } from 'zod'

/** Hard ceiling on custom DJs per account; the database trigger (migration 0015) enforces the same value. */
export const MAX_CUSTOM_DJS_PER_ACCOUNT = 20
export const MAX_CUSTOM_DJ_PROMPT_LENGTH = 4000
export const MAX_DJ_REASON_LENGTH = 500
export const MAX_HTTP_BODY_BYTES = 16384
export const SESSION_TTL_MS = 4 * 60 * 60 * 1000
// A room invitation's bearer token (24 random bytes, base64url): the one shape
// the invite link, the party route and the sign-in start accept.
export const INVITATION_TOKEN_PATTERN = /^[\w-]{32}$/
// Storage ceilings shared by schemas, provider mapping and the database column
// widths; the migrations test checks every bounded column against its schema.
export const MAX_TRACK_URI_LENGTH = 128
export const MAX_PREVIEW_URL_LENGTH = 512
export const MAX_TRACK_TEXT_LENGTH = 255
export const MAX_LISTENING_TEXT_LENGTH = 200
export const INVITATION_TTL_MS = 4 * 60 * 60 * 1000
export const PENDING_RECOMMENDATION_TTL_MS = 4 * 60 * 60 * 1000
export const MAX_PENDING_OAUTH_STATES = 1000
export const MAX_ACTIVE_ROOMS_PER_OWNER = 2
export const MAX_TOTAL_ACTIVE_ROOMS = 100
export const MAX_PROVIDER_RECENT_ITEMS = 20
export const PROVIDER_TIMEOUT_MS = 10000
export const OPENROUTER_TIMEOUT_MS = 15000
// How long a DJ pick waits for the AI before using the genre search, leaving
// room inside the 10-second request limit. The AI keeps working: its late
// batch of ideas serves the room's next picks.
export const DJ_PICK_TIMEOUT_MS = 7000
// How long Request suggestion waits for the DJ's line on why it chose a
// genre-search song before using a plain line. The pick may already have
// used DJ_PICK_TIMEOUT_MS, so this keeps the request inside its 10 seconds.
export const SUGGESTION_PITCH_TIMEOUT_MS = 2500
// How long a DJ's seeded first batch (built when the DJ is created or
// edited) waits for its first room before it expires: 14 days.
export const DJ_SEED_TTL_MS = 14 * 24 * 60 * 60 * 1000
// How long a room's batch of DJ song ideas is kept: 14 days. Picks skip what
// the room has played, queued or muted, so an old batch never repeats.
export const DJ_BATCH_TTL_MS = 14 * 24 * 60 * 60 * 1000
// Starter batches for an account's existing DJs are built one at a time, this
// far apart, so they never use up the account's AI budget for chat.
export const DJ_SEED_BACKFILL_GAP_MS = 60 * 1000
// Lookup cache lifetimes. A Spotify track id never changes (90 days); "not
// found" is retried after a day in case Spotify adds the song; a genre
// search page is kept a day.
export const SPOTIFY_TRACK_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const SPOTIFY_NOT_FOUND_TTL_MS = 24 * 60 * 60 * 1000
export const SPOTIFY_GENRE_TTL_MS = 24 * 60 * 60 * 1000
// The most songs one Spotify search may return: Spotify answers "Invalid
// limit" (400) above this for apps in development mode.
export const SPOTIFY_SEARCH_MAX_LIMIT = 10
// Room page timings (the browser bundle cannot read the server's config).
// How long a status bar message shows.
export const STATUS_MESSAGE_MS = 5000
// The wait before the page retries a failed DJ top-up.
export const DJ_TOP_UP_RETRY_MS = 5000
// The "looking for more music" row shows only for searches slower than this.
export const DJ_SEARCH_INDICATOR_DELAY_MS = 300
// How often the Spotify rate-limit countdown in the status bar updates.
export const SPOTIFY_LIMIT_TICK_MS = 5000
// Web Playback SDK token exchange is rate-limited per account per minute (MU0b).
export const PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE = 12
export const GENRE_CONTINUITY_PROMPT =
  'Maintain genre and musical continuity with the currently playing track and room vibe. Propose real songs that seamlessly fit the mood and energy while respecting listeners’ permitted listening tastes.'

export const features = ['concerts', 'merch'] as const
export type Feature = (typeof features)[number]
export const previewSchema = z.object({
  feature: z.enum(features),
  status: z.literal('coming_soon'),
  items: z.tuple([]),
})
export type Preview = z.infer<typeof previewSchema>

// Keep display artwork within the Spotify hosts allowed by the image policy.
export const albumArtUrlSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value)
    return (
      url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname.endsWith('.scdn.co') || url.hostname.endsWith('.spotifycdn.com'))
    )
  })

// Resolved, playable real tracks. Rooms carry Spotify tracks only (MU0a); the
// provider policy keeps display data, AI evidence and playable audio separate.
export const roomTrackSchema = z
  .object({
    id: z.string().min(1).max(64),
    provider: z.literal('spotify'),
    uri: z
      .string()
      .max(MAX_TRACK_URI_LENGTH)
      .regex(/^spotify:track:[A-Za-z0-9_-]+$/),
    title: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
    artist: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
    previewUrl: z.string().url().nullable().optional(),
    durationMs: z.number().int().nonnegative().optional(),
    genre: z.string().min(1).max(64).nullable().optional(),
    albumArtUrl: albumArtUrlSchema.nullish(),
  })
  .strict()
export type RoomTrack = z.infer<typeof roomTrackSchema>

// The default DJs: one per genre, matching the marketing site. Each has a
// genre (a Spotify search genre, see searchGenreFor), a curation brief for
// song picks and a persona prompt that styles how they talk. New accounts
// start with all three as editable custom DJs. No tempo or catalogue content.
export const presetDjs = [
  {
    dj: 'Rusty',
    style: 'rock',
    reason: 'Keep a steady run of guitar-driven rock, building the energy song by song.',
    prompt:
      "You're Rusty, a warm, gravel-voiced rock DJ with years of late-night radio behind you. Introduce each song like you're handing a friend a record you love: name the band, keep it short and punchy, and only mention details you know are true. Favour guitar-driven rock (classic, alternative, indie and hard rock) and build the energy across the night. Never talk over the music for long; let the riff do the work.",
  },
  {
    dj: 'Gigi',
    style: 'pop',
    reason: 'Keep the big hooks coming with feel-good pop the whole room can sing along to.',
    prompt:
      "You're Gigi, a bright, upbeat pop DJ who makes every room feel like the best night out. Introduce songs with energy and warmth, tease the big chorus that's coming and invite everyone to sing along. Lean into hooks, dance-pop and feel-good anthems, mixing new hits with throwbacks everyone knows. Keep introductions to a sentence or two, inclusive and fun, and never make anyone feel their request is uncool.",
  },
  {
    dj: 'Vex',
    style: 'metalcore',
    reason: 'Build from melodic openers to crushing breakdowns with modern metalcore.',
    prompt:
      "You're Vex, an intense, focused metalcore DJ who lives for the breakdown. Introduce each track with tight, punchy energy: name the band, hint at what's coming (the clean chorus, the drop, the breakdown) and get the room ready to move. Favour metalcore, post-hardcore and modern heavy music, building from melodic openers to the heaviest songs of the night. Keep it sharp and respectful; hype the crowd without shouting over the music.",
  },
] as const
export type PresetDj = (typeof presetDjs)[number]

export const djNameSchema = z.string().trim().min(1).max(64)

// A null target appends. Preserve the input reference when the position is unchanged.
export function moveRequest(
  ids: string[],
  trackId: string,
  beforeTrackId: string | null,
): string[] | null {
  const from = ids.indexOf(trackId)
  const before = beforeTrackId === null ? ids.length : ids.indexOf(beforeTrackId)
  if (from < 0 || before < 0 || from === before) return null
  const to = before > from ? before - 1 : before
  if (from === to) return ids
  const next = ids.slice()
  next.splice(from, 1)
  next.splice(to, 0, trackId)
  return next
}
export const roomSchema = z
  .object({ dj: djNameSchema, current: roomTrackSchema.nullish() })
  .strict()
// Where in the app (or outside it) a host action was done.
export const telemetryOrigins = [
  'player',
  'queue',
  'recent-tracks',
  'chat',
  'suggestion',
  'cover',
  'running-order',
  'dj-pick',
  'my-music',
  'spotify-app',
] as const
export type TelemetryOrigin = (typeof telemetryOrigins)[number]
export const changeSchema = z.object({ track: roomTrackSchema }).strict()
export const changeSchemaWithRevision = changeSchema
  .extend({
    revision: z.number().int().nonnegative().optional(),
    // Host only: a DJ pick queues behind people's requests.
    djPick: z.boolean().optional(),
    // Telemetry only: where in the app the song was added from.
    origin: z.enum(telemetryOrigins).optional(),
  })
  .strict()
const queueRevisionSchema = changeSchemaWithRevision.pick({ revision: true })
export const moveRequestSchema = queueRevisionSchema.extend({
  beforeTrackId: roomTrackSchema.shape.id.nullish(),
})
export const removeRequestSchema = queueRevisionSchema.extend({
  trackId: roomTrackSchema.shape.id.optional(),
})
export const updateCurrentSchema = z
  .object({
    dj: djNameSchema,
    current: roomTrackSchema.optional(),
    revision: z.number().int().nonnegative().optional(),
  })
  .strict()
// DJ picks the host page keeps queued, behind people's requests. The server
// setting dj.queueDepth chooses a value from 1 up to the ceiling.
export const DEFAULT_DJ_QUEUE_DEPTH = 5
export const MAX_DJ_QUEUE_DEPTH = 20

// Spoken DJ announcements. The DJ comments on the music in chat at most once
// per interval (0 turns commentary off); the host's music is lowered to the
// duck ratio while the DJ's voice plays.
export const DEFAULT_DJ_COMMENTARY_INTERVAL_MS = 10 * 60 * 1000
export const MAX_DJ_SPEECH_LENGTH = 1000
export const DJ_VOICE_DUCK_RATIO = 0.25
// Song packages are prepared for at most this many upcoming songs.
export const MAX_PREPARED_SONG_PACKAGES = 2

export const partySchema = z
  .object({
    // Stable room id so room-scoped clients (insights, telemetry) target the
    // viewed party rather than an owner-wide newest-room heuristic.
    id: z.string().min(1).max(64),
    current: z.string().min(1).max(64).nullable(),
    currentTrack: roomTrackSchema.nullable(),
    dj: djNameSchema,
    // The room DJ's genre (its style, never its prompt), so guests can see it
    // too; empty when the DJ has no style, for example after it was deleted.
    djGenre: z.string().max(64).optional(),
    requests: z.array(z.string().min(1).max(64)),
    requestTracks: z.array(roomTrackSchema),
    guestRequests: z
      .array(z.object({ trackId: roomTrackSchema.shape.id, name: z.string().max(64) }).strict())
      .optional(),
    revision: z.number().int().nonnegative(),
    // How many songs the DJ keeps queued; the host page tops the queue up.
    queueDepth: z.number().int().min(1).max(MAX_DJ_QUEUE_DEPTH).optional(),
    // True when the server voices DJ announcements (no browser speech needed).
    djVoice: z.boolean().optional(),
  })
  .strict()
export type Party = z.infer<typeof partySchema>

// The host asks the server to prepare upcoming song packages, saying how soon
// the next song is expected to start.
export const prepareSongsSchema = z
  .object({
    startsInMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 60 * 60 * 1000)
      .optional(),
    // The host's DJ voice switch: when off, announcements are text only.
    voice: z.boolean().optional(),
  })
  .strict()

export const listeningItemSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(MAX_LISTENING_TEXT_LENGTH),
  artist: z.string().min(1).max(MAX_LISTENING_TEXT_LENGTH),
  // Provider play timestamp when known; durable listening_events use it in event keys
  // so repeat plays of the same track at distinct times are preserved.
  playedAt: z.string().datetime().optional(),
  // The album cover Spotify sends with the play (display only).
  albumArtUrl: albumArtUrlSchema.nullish(),
})
export type ListeningItem = z.infer<typeof listeningItemSchema>

export const listeningResponseSchema = z
  .object({
    provider: z.enum(['spotify', 'listenbrainz']),
    usage: z.enum(['display_only', 'ai_eligible']),
    items: z.array(listeningItemSchema),
  })
  .refine((value) => !(value.provider === 'spotify' && value.usage === 'ai_eligible'), {
    message: 'Spotify data is display-only',
  })
export type ListeningResponse = z.infer<typeof listeningResponseSchema>

export const evidenceSources = ['listenbrainz', 'spotify_playlist'] as const
export type EvidenceSource = (typeof evidenceSources)[number]

export const evidenceSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(MAX_LISTENING_TEXT_LENGTH),
  artist: z.string().min(1).max(MAX_LISTENING_TEXT_LENGTH),
  source: z.enum(evidenceSources),
})
export type Evidence = z.infer<typeof evidenceSchema>

export const listenbrainzConsentSchema = z.object({ shareForAi: z.boolean() }).strict()
export type ListenbrainzConsent = z.infer<typeof listenbrainzConsentSchema>

export const usernameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.-]+$/)
export type Username = z.infer<typeof usernameSchema>

export const connectionStatusSchema = z.object({
  connected: z.boolean(),
  provider: z.literal('listenbrainz').nullable(),
  username: usernameSchema.nullable(),
  shareForAi: z.boolean(),
})
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>

export const recommendationSchema = z.object({
  trackId: z.string().min(1).max(64),
  title: z.string().min(1).max(200).optional(),
  artist: z.string().min(1).max(200).optional(),
  spotifyUri: z.string().min(1).max(128).optional(),
  previewUrl: z.string().url().nullable().optional(),
  track: roomTrackSchema.optional(),
  dj: z.string().min(1).max(64),
  reason: z.string().min(1).max(MAX_DJ_REASON_LENGTH),
  evidenceIds: z.array(z.string()).max(10),
  factIds: z.array(z.string()).optional(),
  source: z.enum(['model', 'fallback']),
  revision: z.number().int().nonnegative(),
})
export type Recommendation = z.infer<typeof recommendationSchema>

export const resolvedSpotifyTrackSchema = z.object({
  id: z.string().min(1).max(64),
  uri: z.string().min(1).max(MAX_TRACK_URI_LENGTH),
  title: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
  artist: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
  previewUrl: z.string().url().nullable().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  albumArtUrl: albumArtUrlSchema.nullish(),
})
export type ResolvedSpotifyTrack = z.infer<typeof resolvedSpotifyTrackSchema>

export const resolveTrackInputSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    artist: z.string().trim().min(1).max(255),
  })
  .strict()
export type ResolveTrackInput = z.infer<typeof resolveTrackInputSchema>

export const playSpotifyInputSchema = z
  .object({
    uri: z
      .string()
      .trim()
      .regex(/^spotify:track:[A-Za-z0-9_-]+$/, 'Must be a valid Spotify track URI'),
    deviceId: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
export type PlaySpotifyInput = z.infer<typeof playSpotifyInputSchema>

// MU0d: synced Spotify playlists are bounded display-and-seed snapshots.
// Playlist content is display-and-seed by default; under owner-accepted
// Decision B, playlist metadata becomes model-eligible preference signals in MU2b
// behind a server-side kill-switch, with strict bounds via shared constants.
export const MAX_SYNCED_PLAYLISTS = 20
export const MAX_TRACKS_PER_PLAYLIST = 100
// Synced playlists older than this are hidden (soft-deleted, never erased).
export const PLAYLIST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_PLAYLIST_EVIDENCE_SIGNALS = 10
export const MAX_PLAYLIST_GENRE_SIGNALS = 5
export const playlistTrackSchema = z
  .object({
    id: z.string().min(1).max(64),
    uri: z
      .string()
      .max(MAX_TRACK_URI_LENGTH)
      .regex(/^spotify:track:[A-Za-z0-9_-]+$/),
    title: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
    artist: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
    previewUrl: z.string().max(MAX_PREVIEW_URL_LENGTH).url().nullable().optional(),
    durationMs: z.number().int().nonnegative().optional(),
  })
  .strict()
export type PlaylistTrack = z.infer<typeof playlistTrackSchema>
export const playlistSchema = z
  .object({
    id: z.string().min(1).max(64),
    provider: z.literal('spotify'),
    providerPlaylistId: z.string().min(1).max(128),
    name: z.string().min(1).max(MAX_TRACK_TEXT_LENGTH),
    tracks: z.array(playlistTrackSchema).max(MAX_TRACKS_PER_PLAYLIST),
    syncedAt: z.string(),
  })
  .strict()
export type Playlist = z.infer<typeof playlistSchema>
export const playlistsResponseSchema = z
  .object({
    provider: z.literal('spotify'),
    usage: z.literal('display_only'),
    playlists: z.array(playlistSchema).max(MAX_SYNCED_PLAYLISTS),
  })
  .strict()
export type PlaylistsResponse = z.infer<typeof playlistsResponseSchema>
export const playlistSyncResponseSchema = z
  .object({ synced: z.number().int().nonnegative() })
  .strict()
export type PlaylistSyncResponse = z.infer<typeof playlistSyncResponseSchema>
export const playlistDeleteResponseSchema = z
  .object({ deleted: z.number().int().nonnegative() })
  .strict()
export type PlaylistDeleteResponse = z.infer<typeof playlistDeleteResponseSchema>

// MU0b: the player-token exchange carries the short-lived Spotify access token only.
// Strict and data-minimal: refresh tokens and extra fields never leave the server.
// The cap is deliberately independent of MAX_HTTP_BODY_BYTES (raised in #153):
// provider access tokens are short and this response stays tightly bounded.
export const MAX_PLAYER_TOKEN_LENGTH = 4096
export const playerTokenResponseSchema = z
  .object({
    token: z.string().min(1).max(MAX_PLAYER_TOKEN_LENGTH),
  })
  .strict()
export type PlayerTokenResponse = z.infer<typeof playerTokenResponseSchema>

// MU0b (issue #120): upstream Spotify playback failures are discriminated so the UI
// stops conflating rate limits, missing scopes and Premium requirements.
export const PLAYBACK_FAILURE_REASONS = [
  'no_active_device',
  'rate_limited',
  'insufficient_scope',
  'premium_required',
  'upstream_error',
] as const
export type PlaybackFailureReason = (typeof PLAYBACK_FAILURE_REASONS)[number]
export const playbackFailureReasonSchema = z.enum(PLAYBACK_FAILURE_REASONS)
export const playFailureResponseSchema = z
  .object({
    played: z.literal(false),
    reason: playbackFailureReasonSchema,
    error: z.string().min(1).max(200),
  })
  .strict()
export type PlayFailureResponse = z.infer<typeof playFailureResponseSchema>

// DJ cover suggestions: how often at most the DJ adds a cover card to one of
// its chat comments, per DJ. 0 turns them off; null on a DJ uses the default.
export const COVER_INTERVAL_MINUTES_CHOICES = [0, 15, 30, 60] as const
export const DEFAULT_COVER_INTERVAL_MINUTES = 30
export const coverIntervalMinutesSchema = z.union([
  z.literal(0),
  z.literal(15),
  z.literal(30),
  z.literal(60),
])
export type CoverIntervalMinutes = z.infer<typeof coverIntervalMinutesSchema>

export const customDjSchema = z.object({
  id: z.string().min(1).max(64),
  accountId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(64),
  prompt: z.string().trim().max(MAX_CUSTOM_DJ_PROMPT_LENGTH).nullable(),
  style: z.string().trim().min(1).max(64),
  coverIntervalMinutes: coverIntervalMinutesSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type CustomDj = z.infer<typeof customDjSchema>

export const createDjInputSchema = z
  .object({
    name: z.string().trim().min(1).max(64),
    prompt: z.string().trim().max(MAX_CUSTOM_DJ_PROMPT_LENGTH).optional(),
    style: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
export type CreateDjInput = z.infer<typeof createDjInputSchema>

export const updateDjInputSchema = z
  .object({
    name: z.string().trim().min(1).max(64).optional(),
    prompt: z.string().trim().max(MAX_CUSTOM_DJ_PROMPT_LENGTH).optional(),
    style: z.string().trim().min(1).max(64).optional(),
    coverIntervalMinutes: coverIntervalMinutesSchema.nullable().optional(),
  })
  .strict()
export type UpdateDjInput = z.infer<typeof updateDjInputSchema>

export const userProfileSchema = z.object({
  accountId: z.string().min(1).max(64),
  topGenres: z.array(z.string()),
  tempoPreference: z.string().nullable().optional(),
  energyPreference: z.string().nullable().optional(),
  discoveryPosture: z.enum(['adventurous', 'balanced', 'familiar']),
  updatedAt: z.string(),
})
export type UserProfile = z.infer<typeof userProfileSchema>

export const likedSongSchema = z.object({
  id: z.string().min(1).max(128),
  provider: z.literal('spotify'),
  providerTrackId: z.string().min(1).max(128),
  title: z.string().min(1).max(255),
  artist: z.string().min(1).max(255),
  addedAt: z.string().nullable().optional(),
  syncedAt: z.string().optional(),
})
export type LikedSong = z.infer<typeof likedSongSchema>

export const djTrackEventSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  roomId: z.string().min(1).max(64).nullable().optional(),
  djId: z.string().min(1).max(64).nullable().optional(),
  trackId: z.string().min(1).max(128),
  event: z.enum(['recommended', 'accepted', 'skipped']),
  createdAt: z.string().optional(),
})
export type DjTrackEvent = z.infer<typeof djTrackEventSchema>

export const muteTrackInputSchema = z
  .object({
    trackId: z.string().min(1).max(128),
    title: z.string().min(1).max(255),
    artist: z.string().min(1).max(255),
    reason: z.string().max(255).optional(),
    durationMs: z.number().int().positive().optional(),
    // The song's cover, kept so My music can show it.
    albumArtUrl: albumArtUrlSchema.nullish(),
    // Telemetry only: the room it was muted in and where in the app.
    roomId: z.string().min(1).max(64).optional(),
    origin: z.enum(telemetryOrigins).optional(),
  })
  .strict()
export type MuteTrackInput = z.infer<typeof muteTrackInputSchema>

export const mutedTrackSchema = z.object({
  id: z.string().min(1).max(128),
  accountId: z.string().min(1).max(64),
  trackId: z.string().min(1).max(128),
  title: z.string().min(1).max(255),
  artist: z.string().min(1).max(255),
  reason: z.string().nullable().optional(),
  createdAt: z.string(),
  expiresAt: z.string().nullable().optional(),
  albumArtUrl: z.string().nullable().optional(),
})
export type MutedTrack = z.infer<typeof mutedTrackSchema>

// The host's private list of artists the DJ must never pick.
export const muteArtistInputSchema = z
  .object({
    artist: z.string().trim().min(1).max(255),
    // The cover of the song the artist was muted from, shown on My music.
    albumArtUrl: albumArtUrlSchema.nullish(),
    // Telemetry only: the room it was muted in and where in the app.
    roomId: z.string().min(1).max(64).optional(),
    origin: z.enum(telemetryOrigins).optional(),
  })
  .strict()
export type MuteArtistInput = z.infer<typeof muteArtistInputSchema>

export const mutedArtistSchema = z.object({
  id: z.string().min(1).max(64),
  accountId: z.string().min(1).max(64),
  // Normalised name used for matching: see artistKey in api/src/dj/blocklist.ts.
  artistKey: z.string().min(1).max(255),
  artistName: z.string().min(1).max(255),
  createdAt: z.string(),
  albumArtUrl: z.string().nullable().optional(),
})
export type MutedArtist = z.infer<typeof mutedArtistSchema>

// Every mute and unmute, kept forever and private to the account.
export const muteEventSchema = z.object({
  id: z.string().min(1).max(64),
  accountId: z.string().min(1).max(64),
  action: z.enum(['mute', 'unmute']),
  target: z.enum(['song', 'artist']),
  trackId: z.string().max(128).nullable(),
  artistKey: z.string().max(255).nullable(),
  // Host telemetry (28 December 2026): where and in which room it was done.
  // Null for mutes from My music and for events recorded before then.
  roomId: z.string().max(64).nullable(),
  dj: z.string().max(64).nullable(),
  djStyle: z.string().max(64).nullable(),
  title: z.string().max(255).nullable(),
  artist: z.string().max(255).nullable(),
  origin: z.string().max(32).nullable(),
  createdAt: z.string(),
})
export type MuteEvent = z.infer<typeof muteEventSchema>
export const MAX_MUTE_EVENTS_PER_PAGE = 100

// Likes: a thumbs up on the playing song or a song in Coming up. The client
// says only which song, like or unlike, and where it was clicked; the server
// looks the song up in the room and records everything known about it, with
// the DJ and the time. Liked songs and every click are private to the account
// and kept forever (telemetry retention, owner direction 26 December 2026).
export const likeSources = ['player', 'queue'] as const
export type LikeSource = (typeof likeSources)[number]
export const likeTrackInputSchema = z
  .object({
    trackId: roomTrackSchema.shape.id,
    liked: z.boolean(),
    source: z.enum(likeSources),
  })
  .strict()
export type LikeTrackInput = z.infer<typeof likeTrackInputSchema>
export const likeEventSchema = z.object({
  id: z.string().min(1).max(64),
  accountId: z.string().min(1).max(64),
  roomId: z.string().min(1).max(64).nullable(),
  actorClass: z.enum(['host', 'guest']),
  action: z.enum(['like', 'unlike']),
  source: z.enum(likeSources),
  dj: djNameSchema,
  djGenre: z.string().max(64).nullable(),
  trackId: roomTrackSchema.shape.id,
  uri: z.string().max(MAX_TRACK_URI_LENGTH).nullable(),
  title: roomTrackSchema.shape.title,
  artist: roomTrackSchema.shape.artist,
  genre: z.string().max(64).nullable(),
  albumArtUrl: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  previewUrl: z.string().nullable(),
  // The song was the one playing (the player), rather than queued.
  playing: z.boolean(),
  // Its place in Coming up, from 0; null for the playing song.
  queuePosition: z.number().int().nonnegative().nullable(),
  // Who put the song in the room, and how (seed, host or request).
  addedBy: z.string().max(64).nullable(),
  trackSource: z.string().max(16).nullable(),
  createdAt: z.string(),
})
export type LikeEvent = z.infer<typeof likeEventSchema>
export const MAX_LIKE_EVENTS_PER_PAGE = 100

// Canonical actor-attributed playback telemetry (MU0e), extending the
// dj_track_events pattern. The actor class is always derived server-side from
// the session and the room role; clients never assert it, so the emission
// input schema is strict and carries no actor, account or room fields.
export const playbackEventKinds = [
  'play',
  'pause',
  'resume',
  'skip',
  'volume',
  'queue-add',
  'request',
  'accept',
  'skip-suggestion',
  'queue-move',
  // Host telemetry (owner direction, 28 December 2026): everything a host does
  // to the music. The browser sends what only the player knows; the server
  // records the rest.
  'stop',
  'complete',
  'queue-empty',
  'queue-remove',
  'suggestion-requested',
  'suggestion-ignored',
  'room-start',
  'room-close',
  'room-resume',
  'dj-change',
  'voice-toggle',
  'external-pause',
  'external-resume',
  'external-skip',
  'external-seek',
  'playlist-sync',
  'playlist-remove',
] as const
export type PlaybackEventKind = (typeof playbackEventKinds)[number]
// The kinds the browser may report. Everything else is recorded by the server
// from what it did, so the browser cannot fake a queue change or a room close.
export const clientPlaybackEventKinds = [
  'play',
  'pause',
  'resume',
  'skip',
  'volume',
  'stop',
  'complete',
  'queue-empty',
  'voice-toggle',
  'external-pause',
  'external-resume',
  'external-skip',
  'external-seek',
] as const satisfies readonly PlaybackEventKind[]
export const playbackActorClasses = ['host', 'guest', 'dj'] as const
export type PlaybackActorClass = (typeof playbackActorClasses)[number]
// How long playback events are shown; 0 shows them forever. Older ones are
// soft-deleted: every row is kept (owner direction, 26 and 28 December 2026).
export const PLAYBACK_EVENT_RETENTION_MS = 0
export const MAX_PLAYBACK_EVENTS_PER_PAGE = 100
// The longest playback position or duration telemetry accepts (a day).
export const MAX_TELEMETRY_POSITION_MS = 24 * 60 * 60 * 1000
// Before and after values (volume, DJ, voice) are short labels.
export const MAX_TELEMETRY_VALUE_LENGTH = 64
// A jump in the Spotify player's position beyond what time explains is a seek
// made outside Encore.
export const EXTERNAL_SEEK_TOLERANCE_MS = 3000
const telemetryPosition = z.number().int().min(0).max(MAX_TELEMETRY_POSITION_MS)
const telemetryValue = z.string().max(MAX_TELEMETRY_VALUE_LENGTH)
export const playbackEventInputSchema = z
  .object({
    kind: z.enum(clientPlaybackEventKinds),
    trackId: z.string().min(1).max(128).nullable().optional(),
    positionMs: telemetryPosition.optional(),
    durationMs: telemetryPosition.optional(),
    valueBefore: telemetryValue.optional(),
    valueAfter: telemetryValue.optional(),
    relatedTrackId: z.string().min(1).max(128).optional(),
    origin: z.enum(telemetryOrigins).optional(),
  })
  .strict()
  // Every report is about a song, except switching the DJ's voice.
  .refine((event) => event.kind === 'voice-toggle' || !!event.trackId, {
    message: 'trackId required',
    path: ['trackId'],
  })
export type PlaybackEventInput = z.infer<typeof playbackEventInputSchema>
export const playbackEventSchema = z.object({
  id: z.string().min(1).max(64),
  roomId: z.string().min(1).max(64).nullable(),
  accountId: z.string().min(1).max(64),
  actorClass: z.enum(playbackActorClasses),
  trackId: z.string().min(1).max(128).nullable(),
  kind: z.enum(playbackEventKinds),
  positionMs: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  fromIndex: z.number().int().nullable(),
  toIndex: z.number().int().nullable(),
  queueLength: z.number().int().nullable(),
  trackSource: z.string().nullable(),
  origin: z.string().nullable(),
  valueBefore: z.string().nullable(),
  valueAfter: z.string().nullable(),
  relatedTrackId: z.string().nullable(),
  dj: z.string().nullable(),
  djStyle: z.string().nullable(),
  replay: z.boolean().nullable(),
  createdAt: z.string(),
})
export type PlaybackEvent = z.infer<typeof playbackEventSchema>

// MU1: WebSocket party chat transport contracts (the app's first WebSocket
// surface). Frame payloads are capped at MAX_HTTP_BODY_BYTES by the transport;
// message text is bounded well below that cap so even worst-case UTF-8 text
// plus envelope overhead stays inside the frame limit.
export const MAX_CHAT_MESSAGE_LENGTH = 2048
export const MAX_CHAT_MENTIONS = 10
// Per-connection inbound-frame rate limit, enforced in minute buckets.
export const CHAT_RATE_LIMIT_PER_MINUTE = 30
// Departures settle only after this grace window, so a brief disconnect and
// reconnect never flaps the presence count (or the addressing mode MU2 drives
// from it).
export const PRESENCE_SETTLE_GRACE_MS = 5000

// MU1b: chat persistence and replay limits. Every message is kept forever
// (owner direction, 28 December 2026); reconnecting replays only the messages
// from this window, up to the per-room cap.
export const CHAT_MESSAGE_RETENTION_MS = 24 * 60 * 60 * 1000
export const MAX_CHAT_MESSAGES_PER_ROOM = 100
export const MAX_CHAT_MESSAGES_PER_PAGE = 100

// MU2: Operator platform prompt layer, inference rate limits and addressing contracts.
export const MAX_OPERATOR_PROMPT_LENGTH = 4000
export const DJ_INFERENCE_RATE_LIMIT_PER_USER_PER_MINUTE = 5
export const DJ_INFERENCE_RATE_LIMIT_PER_ROOM_PER_MINUTE = 10

export const djChatActionCardSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('queue_suggestion'),
      track: roomTrackSchema,
      reason: z.string().max(MAX_DJ_REASON_LENGTH).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('running_order'),
      tracks: z.array(roomTrackSchema).min(1).max(20),
      reason: z.string().max(MAX_DJ_REASON_LENGTH).optional(),
    })
    .strict(),
  // A cover the queued artist recorded, verified on Spotify; the original is
  // shown only when Spotify also has it. Only the host can queue it.
  z
    .object({
      type: z.literal('cover_suggestion'),
      track: roomTrackSchema,
      original: z
        .object({
          title: z.string().min(1).max(255),
          artist: z.string().min(1).max(255),
          year: z.number().int().min(1900).max(2100).optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
])
export type DjChatActionCard = z.infer<typeof djChatActionCardSchema>

export const djChatSenders = ['human', 'dj'] as const
export type DjChatSender = (typeof djChatSenders)[number]

// The canonical chat message: room-bound, with a server-derived sender class
// (human or DJ), parsed mentions, and optional action cards. Sender identity is
// never client-asserted.
export const djChatMessageSchema = z
  .object({
    id: z.string().min(1).max(64),
    roomId: z.string().min(1).max(64),
    sender: z.enum(djChatSenders),
    senderId: z.string().min(1).max(64),
    senderName: z.string().min(1).max(64),
    text: z.string().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
    mentions: z.array(z.string().min(1).max(64)).max(MAX_CHAT_MENTIONS),
    contextSince: z.number().int().nonnegative().optional(),
    actionCard: djChatActionCardSchema.optional(),
    dj: z.string().min(1).max(64).optional(),
    createdAt: z.string(),
  })
  .strict()
export type DjChatMessage = z.infer<typeof djChatMessageSchema>

export const djChatErrorCodes = ['invalid_frame', 'binary_unsupported', 'rate_limited'] as const
export type DjChatErrorCode = (typeof djChatErrorCodes)[number]

// The server→client frame envelope: relayed messages, settled presence counts
// and honest bounded errors.
export const djChatResponseSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('message'),
      message: djChatMessageSchema,
      // A live DJ announcement with a voice clip the host may play.
      announcementId: z.string().min(1).max(64).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('presence'),
      roomId: z.string().min(1).max(64),
      humans: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      code: z.enum(djChatErrorCodes),
      message: z.string().min(1).max(200),
    })
    .strict(),
])
export type DjChatResponse = z.infer<typeof djChatResponseSchema>

// The client→server envelope: a single bounded send frame. Room binding and
// sender identity come from the session and the room membership, never from
// the frame.
export const djChatRequestSchema = z
  .object({
    type: z.literal('send'),
    text: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
  })
  .strict()
export type DjChatRequest = z.infer<typeof djChatRequestSchema>

// Canonical mention parser: `@token` mentions bounded to the DJ-name length,
// deduplicated and capped. An @ preceded by a word character (for example an
// email address) is not a mention. MU2 addressing consumes this same parser;
// no parallel implementation.
const MENTION_PATTERN = /(?:^|[^\p{L}\p{N}_.-])@([\p{L}\p{N}][\p{L}\p{N}_.-]{0,63})/gu
export function parseChatMentions(text: string): string[] {
  const mentions: string[] = []
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const name = match[1]
    if (!mentions.includes(name)) mentions.push(name)
    if (mentions.length >= MAX_CHAT_MENTIONS) break
  }
  return mentions
}

// Normalised DJ name helper for mention matching across arbitrary DJ names.
export function normalizeDjMention(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

// Canonical addressing policy:
// - Solo auto-addressing when exactly one human (the owner) is present.
// - Mention-only once two or more humans are present (applied to everyone).
// - Mentions are normalised against the room's current arbitrary DJ name.
export function isDjAddressed(input: {
  text: string
  mentions?: readonly string[]
  djName: string
  humansPresent: number
}): boolean {
  if (input.humansPresent <= 1) {
    return true
  }
  const target = normalizeDjMention(input.djName)
  if (!target) return false

  const mentions = input.mentions ?? parseChatMentions(input.text)
  for (const mention of mentions) {
    if (normalizeDjMention(mention) === target) {
      return true
    }
  }

  // Check multi-word or hyphenated @mentions in raw text (e.g. "@Steel DJ" or "@electric-rusty")
  const atMatches = input.text.matchAll(/(?:^|[^\p{L}\p{N}_.-])@([^\s@,!?]+(?:\s+[^\s@,!?]+)*)/gu)
  for (const match of atMatches) {
    const candidate = match[1]
    if (normalizeDjMention(candidate) === target) {
      return true
    }
    const tokens = candidate.split(/\s+/)
    let prefix = ''
    for (const token of tokens) {
      prefix += token
      if (normalizeDjMention(prefix) === target) {
        return true
      }
    }
  }

  return false
}

// Listening insight fact-checking and claim verification contracts (Phase 8 MU1).
// Ground-truth facts extracted deterministically from permitted evidence sets
// prevent unchecked model prose and hallucinated musical relationships.
export const factKindSchema = z.enum([
  'artist_credit_match',
  'genre_bridge',
  'artist_track_count',
  'tempo_delta',
])
export type FactKind = z.infer<typeof factKindSchema>

export const factSchema = z
  .object({
    id: z.string().min(1).max(64),
    kind: factKindSchema,
    candidateTrackId: z.string().min(1).max(64).optional(),
    evidenceId: z.string().min(1).max(64).optional(),
    artist: z.string().min(1).max(255).optional(),
    trackTitle: z.string().min(1).max(255).optional(),
    genre: z.string().min(1).max(64).optional(),
    count: z.number().int().nonnegative().optional(),
    summary: z.string().min(1).max(MAX_DJ_REASON_LENGTH).optional(),
  })
  .strict()
export type Fact = z.infer<typeof factSchema>

export const modelProposalSchema = z
  .object({
    candidateId: z.string().min(1).max(64).optional(),
    trackId: z.string().min(1).max(64).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    artist: z.string().trim().min(1).max(200).optional(),
    kind: factKindSchema.optional(),
    factIds: z.array(z.string().min(1).max(64)).max(10).default([]),
    evidenceIds: z.array(z.string().min(1).max(64)).max(10).optional(),
    reason: z.string().trim().min(1).max(MAX_DJ_REASON_LENGTH).optional(),
  })
  .strict()
  .refine(({ trackId, candidateId, title, artist }) => {
    if (trackId && candidateId && trackId !== candidateId) return false
    if (title || artist) return Boolean(title && artist)
    return Boolean(trackId || candidateId)
  }, 'Provide a complete song title and artist or a recording ID')
export type ModelProposal = z.infer<typeof modelProposalSchema>

export const verificationResultSchema = z
  .object({
    verified: z.boolean(),
    facts: z.array(factSchema),
    reason: z.string().max(MAX_DJ_REASON_LENGTH).optional(),
    rejectionReason: z.string().max(MAX_DJ_REASON_LENGTH).optional(),
  })
  .strict()
export type VerificationResult = z.infer<typeof verificationResultSchema>

// Musical DNA private insight contracts (Phase 8 MU2).
// Deterministic summary metrics and verified patterns derived from a
// permitted listening sample; never speculative model prose.
export const musicalDnaPatternSchema = z
  .object({
    kind: z.enum(['repeated_artist', 'genre_breadth', 'style_evolution']),
    description: z.string().max(300),
    contributingTrackIds: z.array(z.string().max(64)),
    count: z.number().int().min(1),
  })
  .strict()
export type MusicalDnaPattern = z.infer<typeof musicalDnaPatternSchema>

export const musicalDnaSchema = z
  .object({
    totalTracks: z.number().int().min(0),
    uniqueArtists: z.number().int().min(0),
    // Sample-derived posture from artist/genre spread; same enum as profile.
    discoveryPosture: z.enum(['adventurous', 'balanced', 'familiar']),
    topGenres: z.array(
      z
        .object({
          genre: z.string().max(60),
          count: z.number().int().min(1),
        })
        .strict(),
    ),
    patterns: z.array(musicalDnaPatternSchema),
  })
  .strict()
export type MusicalDna = z.infer<typeof musicalDnaSchema>

export const insightRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('dna') }).strict(),
])
export type InsightRequest = z.infer<typeof insightRequestSchema>

export const ROTATION_WINDOW = 100
export const rotationGenres = [
  'disco',
  'metal',
  'downtempo',
  'rock',
  'dance',
  'pop',
  'hip hop',
  'jazz',
  'soul',
  'country',
  'classical',
  'electronic',
  'reggae',
  'indie',
  'blues',
  'funk',
  'punk',
  'house',
  'techno',
  // Specific styles: the most specific match wins, so "Pop punk" searches
  // pop punk, never plain pop.
  'pop punk',
  'emo',
  'metalcore',
  'grunge',
  'ska',
  'alternative rock',
  'indie rock',
  'hard rock',
  'death metal',
  'thrash metal',
  // Metal's own styles: plain "metal" on Spotify is mostly nu metal.
  'black metal',
  'doom metal',
  'power metal',
  'symphonic metal',
  'progressive metal',
  'heavy metal',
  'nu metal',
  'deathcore',
  'drum and bass',
] as const

/**
 * A DJ's style as a Spotify search genre: the most specific whole-word match
 * in rotationGenres ("Pop punk" is pop punk, not pop), or null when none
 * matches. Proactive DJ picks search only this genre.
 */
export function searchGenreFor(style: string): string | null {
  const words = ` ${style
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim()} `
  const matching = rotationGenres
    .filter((key) => words.includes(` ${key} `))
    .sort((a, b) => b.length - a.length)
  return matching[0] ?? null
}
export const rotationInputSchema = z
  .object({
    genre: z.enum(rotationGenres),
    offset: z
      .number()
      .int()
      .min(0)
      .max(ROTATION_WINDOW - 1),
  })
  .strict()

// MI is exercised only with synthetic evidence. Mandatory eligibility and
// provider rights are server decisions. There is no client policy setter.
export const optionalPurposes = ['research', 'commercial', 'disclosure'] as const
export type OptionalPurpose = (typeof optionalPurposes)[number]
export const exposureIdSchema = z.uuid()
const exposure = z
  .object({
    exposureId: exposureIdSchema,
    recording: roomTrackSchema.shape.id,
  })
  .strict()
const listenerReportSchema = z.discriminatedUnion('type', [
  exposure.extend({ type: z.literal('visible') }),
  exposure.extend({ type: z.enum(['started', 'failed']), attemptId: z.uuid() }),
])
export type ListenerReport = z.infer<typeof listenerReportSchema>
const rightSchema = z.enum(['access', 'correction', 'objection', 'restriction', 'erasure'])
export type ListenerRight = z.infer<typeof rightSchema>
export const listenerActionSchema = z.discriminatedUnion('type', [
  ...listenerReportSchema.options,
  z.object({ type: z.literal('right'), right: rightSchema }).strict(),
  z
    .object({
      type: z.literal('permission'),
      purpose: z.enum(optionalPurposes),
      allowed: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal('exit') }).strict(),
])
export const GUEST_POLL_MS = 2500
export const GUEST_WINDOW_MS = 60_000
export const GUEST_RATE_KEYS = 10000
export const GUEST_JOINS_PER_MINUTE = 30
export const GUEST_LOOKUPS_PER_MINUTE = 10
export const GUEST_ROOM_LOOKUPS_PER_MINUTE = 30
export const GUEST_ROOM_CHAT_PER_MINUTE = 90
export const GUEST_NAME_LENGTH = 32
export const guestNameSchema = z
  .string()
  .normalize('NFKC')
  .trim()
  .min(1)
  .max(GUEST_NAME_LENGTH)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} '’-]*$/u)
  .refine((name) => !/(?:^| )(?:host|dj|guest|encore|admin|system)(?: |$)/i.test(name))
export const guestJoinSchema = z
  .object({ invite: z.string().regex(INVITATION_TOKEN_PATTERN), name: guestNameSchema })
  .strict()
export const guestRequestSchema = resolveTrackInputSchema.extend({
  revision: partySchema.shape.revision,
})
export const guestPath = (
  id: string,
  action: 'room' | 'leave' | 'requests' | 'chat',
  roomId: string,
) => '/api/guest/' + encodeURIComponent(id) + '/' + action + '?room=' + encodeURIComponent(roomId)
