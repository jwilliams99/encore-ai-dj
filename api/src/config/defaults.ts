import {
  DEFAULT_COVER_INTERVAL_MINUTES,
  CHAT_MESSAGE_RETENTION_MS,
  CHAT_RATE_LIMIT_PER_MINUTE,
  DEFAULT_DJ_COMMENTARY_INTERVAL_MS,
  DEFAULT_DJ_QUEUE_DEPTH,
  DJ_INFERENCE_RATE_LIMIT_PER_ROOM_PER_MINUTE,
  DJ_INFERENCE_RATE_LIMIT_PER_USER_PER_MINUTE,
  INVITATION_TTL_MS,
  MAX_ACTIVE_ROOMS_PER_OWNER,
  MAX_CHAT_MESSAGES_PER_ROOM,
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  MAX_PENDING_OAUTH_STATES,
  MAX_TOTAL_ACTIVE_ROOMS,
  OPENROUTER_TIMEOUT_MS,
  DJ_PICK_TIMEOUT_MS,
  SUGGESTION_PITCH_TIMEOUT_MS,
  DJ_SEED_TTL_MS,
  DJ_BATCH_TTL_MS,
  DJ_SEED_BACKFILL_GAP_MS,
  SPOTIFY_TRACK_TTL_MS,
  SPOTIFY_NOT_FOUND_TTL_MS,
  SPOTIFY_GENRE_TTL_MS,
  SPOTIFY_SEARCH_MAX_LIMIT,
  PENDING_RECOMMENDATION_TTL_MS,
  PLAYBACK_EVENT_RETENTION_MS,
  PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE,
  PLAYLIST_RETENTION_MS,
  PRESENCE_SETTLE_GRACE_MS,
  PROVIDER_TIMEOUT_MS,
  SESSION_TTL_MS,
} from '@encore/contracts'
import type { EncoreConfig } from './schema.ts'

// Built-in values: the app runs with no config file and no optional
// environment variables. Limits come from the shared constants so that
// `shared` stays the single source of default values.
export const DEFAULT_TIER = 'free'

export function defaultConfig(): EncoreConfig {
  return {
    server: {
      env: 'development',
      host: '127.0.0.1',
      port: 3000,
      logFormat: 'json',
      logLevel: 'debug',
    },
    database: {
      url: '',
      host: '127.0.0.1',
      port: 5433,
      user: 'encore',
      password: '',
      name: 'encore',
    },
    secrets: {
      tokenKey: '',
      openRouterApiKey: '',
      spotifyClientId: '',
      spotifyClientSecret: '',
      metabrainzClientId: '',
      metabrainzClientSecret: '',
    },
    auth: { sessionTtlMs: SESSION_TTL_MS, maxPendingOauthStates: MAX_PENDING_OAUTH_STATES },
    rooms: {
      invitationTtlMs: INVITATION_TTL_MS,
      maxTotalActive: MAX_TOTAL_ACTIVE_ROOMS,
      pendingRecommendationTtlMs: PENDING_RECOMMENDATION_TTL_MS,
    },
    chat: {
      presenceGraceMs: PRESENCE_SETTLE_GRACE_MS,
      retentionMs: CHAT_MESSAGE_RETENTION_MS,
      maxMessagesPerRoom: MAX_CHAT_MESSAGES_PER_ROOM,
    },
    dj: {
      model: '',
      operatorPrompt: '',
      openRouterTimeoutMs: OPENROUTER_TIMEOUT_MS,
      pickTimeoutMs: DJ_PICK_TIMEOUT_MS,
      pitchTimeoutMs: SUGGESTION_PITCH_TIMEOUT_MS,
      seedTtlMs: DJ_SEED_TTL_MS,
      batchTtlMs: DJ_BATCH_TTL_MS,
      seedBackfillGapMs: DJ_SEED_BACKFILL_GAP_MS,
      playlistEvidenceEnabled: false,
      queueDepth: DEFAULT_DJ_QUEUE_DEPTH,
      commentaryIntervalMs: DEFAULT_DJ_COMMENTARY_INTERVAL_MS,
      coverIntervalMinutes: DEFAULT_COVER_INTERVAL_MINUTES,
      coverRecheckMs: 30 * 24 * 60 * 60 * 1000,
      coverDiscoveryGapMs: 60 * 1000,
      coverMaxIdeasPerArtist: 5,
      coverMaxArtistsPerRoom: 50,
    },
    voice: {
      enabled: true,
      model: 'elevenlabs/eleven-v3',
      // ElevenLabs library voice chosen by the owner (26 December 2026).
      voice: 'dSX8MUEljgxrFygPwhF5',
      speed: 1,
      instructions: '',
      cueTags: true,
      pronunciations: {},
      timeoutMs: 30000,
      ratePerMinute: 6,
      djs: {},
    },
    providers: {
      timeoutMs: PROVIDER_TIMEOUT_MS,
      spotifyApiBase: 'https://api.spotify.com',
      spotifyAccountsBase: 'https://accounts.spotify.com',
      listenBrainzApiBase: 'https://api.listenbrainz.org',
      genrePageSize: SPOTIFY_SEARCH_MAX_LIMIT,
      // Versions of a named song seen in one search, for chooseVersion.
      trackSearchLimit: SPOTIFY_SEARCH_MAX_LIMIT,
      spotifyDefaultRetryAfterMs: 30_000,
    },
    cache: {
      redisUrl: '',
      // A Spotify track ID never changes; "not found" is retried sooner.
      trackTtlMs: SPOTIFY_TRACK_TTL_MS,
      notFoundTtlMs: SPOTIFY_NOT_FOUND_TTL_MS,
      genreTtlMs: SPOTIFY_GENRE_TTL_MS,
      // The in-memory cache (no Redis) keeps at most this many lookups.
      memoryMaxEntries: 5000,
      redisConnectTimeoutMs: 2000,
      // Reconnect attempts back off by a step each time, to at most the max.
      redisReconnectStepMs: 500,
      redisReconnectMaxMs: 5000,
    },
    spotify: { redirectUri: '' },
    metabrainz: { redirectUri: 'http://127.0.0.1:3000/api/auth/musicbrainz/callback' },
    retention: {
      playlistMs: PLAYLIST_RETENTION_MS,
      playbackEventMs: PLAYBACK_EVENT_RETENTION_MS,
    },
    defaultTier: DEFAULT_TIER,
    tiers: {
      [DEFAULT_TIER]: {
        maxActiveRooms: MAX_ACTIVE_ROOMS_PER_OWNER,
        maxCustomDjs: MAX_CUSTOM_DJS_PER_ACCOUNT,
        chatRatePerMinute: CHAT_RATE_LIMIT_PER_MINUTE,
        djInferencePerUserPerMinute: DJ_INFERENCE_RATE_LIMIT_PER_USER_PER_MINUTE,
        djInferencePerRoomPerMinute: DJ_INFERENCE_RATE_LIMIT_PER_ROOM_PER_MINUTE,
        playerTokenRatePerMinute: PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE,
        features: { playlistEvidence: true },
      },
    },
  }
}
