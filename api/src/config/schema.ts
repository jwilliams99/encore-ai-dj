import { LOG_LEVELS } from '../logging/types.ts'
import { z } from 'zod'
import {
  SPOTIFY_SEARCH_MAX_LIMIT,
  coverIntervalMinutesSchema,
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  MAX_DJ_QUEUE_DEPTH,
  MAX_DJ_SPEECH_LENGTH,
  MAX_OPERATOR_PROMPT_LENGTH,
} from '@encore/contracts'

// The validated shape of every server setting. Keys are strict: a typo in the
// YAML file or an unknown section fails validation instead of being ignored.

// Development-only fallback for token encryption; rejected in production.
export const DEV_FALLBACK_SECRET = 'encore-dev-token-encryption-secret-32b'

// Sections that may only come from the environment, never the YAML file.
export const ENV_ONLY_SECTIONS = ['secrets', 'database'] as const

const positiveInt = z.number().int().positive()
const nonNegativeInt = z.number().int().nonnegative()
const httpUrl = z.url({ protocol: /^https?$/ })
// Blank strings are normalised away by the loader, so an unset value is ''.
const optionalSecret = z.string()

// One DJ's voice: provider model and voice (identity and accent), speed and
// delivery instructions (personality, cadence, emotional range), whether
// bracketed cues such as [laughs] or [pause] are performed, and spoken
// respellings for names the voice gets wrong.
export const voiceProfileSchema = z
  .object({
    model: z.string().min(1).max(128),
    voice: z.string().min(1).max(128),
    speed: z.number().min(0.25).max(4),
    instructions: z.string().max(MAX_DJ_SPEECH_LENGTH),
    cueTags: z.boolean(),
    pronunciations: z.record(z.string().min(1).max(100), z.string().min(1).max(100)),
  })
  .strict()
export type VoiceProfile = z.infer<typeof voiceProfileSchema>

export const tierSchema = z
  .object({
    maxActiveRooms: positiveInt,
    // Allowance per account; the database trigger enforces the ceiling.
    maxCustomDjs: positiveInt.max(MAX_CUSTOM_DJS_PER_ACCOUNT, {
      message: `must not exceed the database ceiling of ${MAX_CUSTOM_DJS_PER_ACCOUNT}`,
    }),
    chatRatePerMinute: positiveInt,
    djInferencePerUserPerMinute: positiveInt,
    djInferencePerRoomPerMinute: positiveInt,
    playerTokenRatePerMinute: positiveInt,
    features: z.object({ playlistEvidence: z.boolean() }).strict(),
  })
  .strict()

export const configSchema = z
  .object({
    server: z
      .object({
        env: z.string().min(1),
        host: z.string().min(1),
        port: z.number().int().min(0).max(65535),
        logFormat: z.enum(['json', 'pretty']),
        // The least severe log level written; trace adds the DJ picker's detail.
        logLevel: z.enum(LOG_LEVELS),
      })
      .strict(),
    database: z
      .object({
        url: z.string(),
        host: z.string().min(1),
        port: z.number().int().min(1).max(65535),
        user: z.string().min(1),
        password: z.string(),
        name: z.string().min(1),
      })
      .strict(),
    secrets: z
      .object({
        tokenKey: optionalSecret,
        openRouterApiKey: optionalSecret,
        spotifyClientId: optionalSecret,
        spotifyClientSecret: optionalSecret,
        metabrainzClientId: optionalSecret,
        metabrainzClientSecret: optionalSecret,
      })
      .strict(),
    auth: z
      .object({
        sessionTtlMs: positiveInt,
        maxPendingOauthStates: positiveInt,
      })
      .strict(),
    rooms: z
      .object({
        invitationTtlMs: positiveInt,
        maxTotalActive: positiveInt,
        pendingRecommendationTtlMs: positiveInt,
      })
      .strict(),
    chat: z
      .object({
        presenceGraceMs: nonNegativeInt,
        retentionMs: positiveInt,
        maxMessagesPerRoom: positiveInt,
      })
      .strict(),
    dj: z
      .object({
        model: z.string(),
        operatorPrompt: z.string().max(MAX_OPERATOR_PROMPT_LENGTH),
        openRouterTimeoutMs: positiveInt,
        // How long a DJ pick waits for the AI before the genre-search fallback.
        pickTimeoutMs: positiveInt,
        // How long a suggestion waits for the DJ's line on why, before a plain line.
        pitchTimeoutMs: positiveInt,
        seedTtlMs: positiveInt,
        batchTtlMs: positiveInt,
        seedBackfillGapMs: nonNegativeInt,
        // Global kill-switch; a tier must also enable the feature.
        playlistEvidenceEnabled: z.boolean(),
        // Songs the DJ keeps queued behind people's requests.
        queueDepth: positiveInt.max(MAX_DJ_QUEUE_DEPTH),
        // At most one spoken chat comment per interval; 0 turns it off.
        commentaryIntervalMs: nonNegativeInt,
        // Default cover suggestion interval for DJs without their own setting.
        coverIntervalMinutes: coverIntervalMinutesSchema,
        // Cover discovery: an artist's covers are asked about again only after
        // coverRecheckMs; AI calls per room are at least coverDiscoveryGapMs apart.
        coverRecheckMs: positiveInt,
        coverDiscoveryGapMs: nonNegativeInt,
        coverMaxIdeasPerArtist: positiveInt,
        coverMaxArtistsPerRoom: positiveInt,
      })
      .strict(),
    // The DJ's spoken voice, through OpenRouter text-to-speech. `djs` gives
    // individual DJs (by name) their own settings over these defaults.
    voice: voiceProfileSchema
      .extend({
        enabled: z.boolean(),
        timeoutMs: positiveInt,
        // Clips rendered per room per minute, bounding provider spend.
        ratePerMinute: positiveInt,
        djs: z.record(z.string().min(1).max(64), voiceProfileSchema.partial()),
      })
      .strict(),
    providers: z
      .object({
        timeoutMs: positiveInt,
        spotifyApiBase: httpUrl,
        spotifyAccountsBase: httpUrl,
        listenBrainzApiBase: httpUrl,
        // Songs fetched per Spotify genre search; Spotify refuses more than this.
        genrePageSize: positiveInt.max(SPOTIFY_SEARCH_MAX_LIMIT),
        trackSearchLimit: positiveInt.max(SPOTIFY_SEARCH_MAX_LIMIT),
        // The pause after a Spotify 429 that gives no Retry-After.
        spotifyDefaultRetryAfterMs: positiveInt,
      })
      .strict(),
    // Spotify lookup cache: Redis when redisUrl is set, otherwise in memory.
    cache: z
      .object({
        redisUrl: z.string(),
        trackTtlMs: positiveInt,
        notFoundTtlMs: positiveInt,
        genreTtlMs: positiveInt,
        memoryMaxEntries: positiveInt,
        redisConnectTimeoutMs: positiveInt,
        redisReconnectStepMs: positiveInt,
        redisReconnectMaxMs: positiveInt,
      })
      .strict(),
    spotify: z.object({ redirectUri: z.string() }).strict(),
    metabrainz: z.object({ redirectUri: z.string() }).strict(),
    retention: z
      .object({
        playlistMs: positiveInt,
        // 0 keeps playback events forever.
        playbackEventMs: nonNegativeInt,
      })
      .strict(),
    defaultTier: z.string().min(1),
    tiers: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), tierSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.tiers[value.defaultTier]) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultTier'],
        message: 'must name a tier defined under tiers',
      })
    }
    for (const [name, tier] of Object.entries(value.tiers)) {
      if (tier.maxActiveRooms > value.rooms.maxTotalActive) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', name, 'maxActiveRooms'],
          message: 'must not exceed rooms.maxTotalActive',
        })
      }
    }
    if (value.server.env === 'production') {
      if (!value.secrets.tokenKey) {
        ctx.addIssue({
          code: 'custom',
          path: ['secrets', 'tokenKey'],
          message: 'ENCORE_TOKEN_KEY is required in production',
        })
      } else if (value.secrets.tokenKey === DEV_FALLBACK_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['secrets', 'tokenKey'],
          message: 'ENCORE_TOKEN_KEY cannot use the placeholder dev secret in production',
        })
      }
    }
  })

export type EncoreConfig = z.infer<typeof configSchema>
export type Tier = z.infer<typeof tierSchema>
