import { createLogger } from './logging/index.ts'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import type { Server } from 'node:http'
import type { Knex } from 'knex'
import { createApi } from './api.ts'
import { config, ConfigError, configSources } from './config/index.ts'
import { entitlementsFor } from './entitlements.ts'
import { createAuth } from './auth.ts'
import { createPartyChat, type PartyChat } from './chat.ts'
import { getDb, closeDb } from './db/connection.ts'
import { createEncoreServer } from './http.ts'
import { KnexAccountRepository } from './repositories/account-repository.ts'
import { KnexSessionRepository } from './repositories/session-repository.ts'
import { KnexListeningItemRepository } from './repositories/listening-item-repository.ts'
import { KnexTrackPlayRepository } from './repositories/track-play-repository.ts'
import { KnexRoomRepository } from './repositories/room-repository.ts'
import { KnexQueueRepository } from './repositories/queue-repository.ts'
import { KnexRoomTrackRepository, tracksForDj } from './repositories/room-track-repository.ts'
import { KnexDjRepository, ensureInitialCustomDj } from './repositories/dj-repository.ts'
import { KnexProfileRepository } from './repositories/profile-repository.ts'
import {
  KnexLikedSongRepository,
  KnexDjTrackEventRepository,
  KnexMutedTrackRepository,
} from './repositories/library-telemetry-repository.ts'
import { KnexPlaybackEventRepository } from './repositories/playback-event-repository.ts'
import { KnexPlaylistRepository } from './repositories/playlist-repository.ts'
import { KnexChatMessageRepository } from './repositories/chat-message-repository.ts'
import { KnexListeningEventRepository } from './repositories/listening-event-repository.ts'
import {
  GUEST_WINDOW_MS,
  type DjChatMessage,
  type Evidence,
  type RoomTrack,
} from '@encore/contracts'
import { commentaryTemplate, createConversationalDjEngine } from './dj/conversational.ts'
import { createSongPackager } from './dj/song-packages.ts'
import { coverCardHook, createCoverScout } from './dj/covers.ts'
import { filterActionCard, loadBlocklist } from './dj/blocklist.ts'
import { KnexMutedArtistRepository } from './repositories/muted-artist-repository.ts'
import { createDjPicker, djVersion } from './dj/picks.ts'
import { chatText, spokenText, voiceFor } from './dj/voice-profile.ts'
import { synthesizeSpeech } from './voice/speech.ts'
import { extractPlaylistPreferenceSignals } from './dj/playlist-evidence.ts'
import { KnexCoverRepository } from './repositories/cover-repository.ts'
import { KnexMuteEventRepository } from './repositories/mute-event-repository.ts'
import { KnexDjEventRepository } from './repositories/dj-event-repository.ts'
import { KnexSignInEventRepository } from './repositories/sign-in-event-repository.ts'
import { KnexLikeRepository } from './repositories/like-repository.ts'
import { resolveDjPersona } from './dj/persona.ts'
import { createLookupCache } from './cache/lookup-cache.ts'
import { resolveSpotifyTrack } from './providers/index.ts'

export type ServerOptions = {
  db?: Knex
  port?: number
  host?: string
  onClose?: () => Promise<void>
}

export type RunningServer = Server & {
  stop: () => Promise<void>
  // MU1: the party chat hub. MU2 wires the conversational DJ engine onto its
  // pipeline entry point and answers through sendDjMessage.
  chat: PartyChat
}

export async function startServer(options: ServerOptions = {}): Promise<RunningServer> {
  // Load and validate configuration before touching the database or network.
  const settings = config()
  const sources = configSources()
  console.log(
    `Encore: configuration from ${sources.file ?? 'built-in defaults'}` +
      (sources.env.length ? `; environment overrides: ${sources.env.join(', ')}` : ''),
  )
  const db = options.db ?? getDb()
  const [batchNo, log] = await db.migrate.latest()
  if (log.length > 0) {
    console.log(`Encore: applied ${log.length} migration(s) (batch ${batchNo}): ${log.join(', ')}`)
  }

  const accountRepo = new KnexAccountRepository(db)
  const sessionRepo = new KnexSessionRepository(db)
  const listeningItemRepo = new KnexListeningItemRepository(db)
  const trackPlayRepo = new KnexTrackPlayRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const queueRepo = new KnexQueueRepository(db)
  const roomTrackRepo = new KnexRoomTrackRepository(db)
  const djRepo = new KnexDjRepository(db)
  const profileRepo = new KnexProfileRepository(db, trackPlayRepo)
  const likedSongRepo = new KnexLikedSongRepository(db)
  const djTrackEventRepo = new KnexDjTrackEventRepository(db)
  const mutedTrackRepo = new KnexMutedTrackRepository(db)
  // One Spotify lookup cache for the whole server (Redis when REDIS_URL is set).
  const lookupCache = createLookupCache()
  const mutedArtistRepo = new KnexMutedArtistRepository(db)
  // The room owner's mute list: songs and artists the DJ must never pick.
  const blocklistFor = (ownerId: string) =>
    loadBlocklist({ mutedTrackRepo, mutedArtistRepo }, ownerId)
  const playbackEventRepo = new KnexPlaybackEventRepository(db)
  const playlistRepo = new KnexPlaylistRepository(db)
  const chatMessageRepo = new KnexChatMessageRepository(db)
  const listeningEventRepo = new KnexListeningEventRepository(db)

  const openRouter = { apiKey: settings.secrets.openRouterApiKey, model: settings.dj.model }
  const authLog = createLogger({
    service: 'encore-api',
    env: settings.server.env,
    component: 'auth',
    format: settings.server.logFormat,
    level: settings.server.logLevel,
  })
  const auth = createAuth({
    clientId: settings.secrets.spotifyClientId,
    redirectUri: settings.spotify.redirectUri,
    accountRepo,
    sessionRepo,
    signInEventRepo: new KnexSignInEventRepository(db),
    onTelemetryFailure: (error) => authLog.warn('telemetry_failed', { kind: 'sign-in', error }),
    onAccountReady: async (account) => {
      const created = await ensureInitialCustomDj(
        djRepo,
        account.id,
        (await entitlementsFor(account.id)).maxCustomDjs,
      )
      // A new account's first DJ (its first room's host) gets its songs ready.
      if (created[0]) void djPicker.seed({ ownerId: account.id, dj: created[0] })
    },
  })
  // The AI DJ chooses the music: batches in the room's style and the DJ's
  // persona, confirmed on Spotify and fit-checked before they are queued.
  // Trace-level detail for the AI DJ (written only when LOG_LEVEL=trace).
  const djLog = createLogger({
    service: 'encore-api',
    env: settings.server.env,
    component: 'dj',
    format: settings.server.logFormat,
    level: settings.server.logLevel,
  })
  const { spotifyClientId: clientId, spotifyClientSecret: clientSecret } = settings.secrets
  const missing = []
  if (!clientId) missing.push('SPOTIFY_CLIENT_ID')
  if (!clientSecret) missing.push('SPOTIFY_CLIENT_SECRET')
  if (missing.length) djLog.warn('spotify_catalogue_unavailable', { missing })

  const djPicker = createDjPicker({
    // A proactive pick knows only the DJ's genre and persona.
    // A seed (no room yet) is the account's: it counts against the owner's
    // budget, under its own seed key for the per-room limit.
    ideas: async ({ roomId, ownerId, dj }) => {
      const owner = ownerId ?? (roomId ? (await roomRepo.findById(roomId))?.ownerId : undefined)
      if (!owner) return null
      const persona = await djPersona(owner, dj)
      return conversationalDj.pickIdeas({
        roomId: roomId ?? `seed:${owner}`,
        roomOwnerId: owner,
        djName: dj,
        ...persona,
      })
    },
    fits: async ({ roomId, ownerId, dj, ideas }) => {
      const owner = ownerId ?? (roomId ? (await roomRepo.findById(roomId))?.ownerId : undefined)
      if (!owner) return null
      return conversationalDj.pickFits({ ...(await djPersona(owner, dj)), ideas })
    },
    find: (title, artist) => resolveTrack(title, artist),
    // The DJ's style and prompt as the AI sees them: an edit retires its batches.
    version: async ({ roomId, ownerId, dj }) => {
      const owner = ownerId ?? (roomId ? (await roomRepo.findById(roomId))?.ownerId : undefined)
      if (!owner) return ''
      const { djStyle, djPrompt } = await djPersona(owner, dj)
      return djVersion(djStyle ?? undefined, djPrompt ?? undefined)
    },
    // Batches outlive a restart, so a deploy doesn't send rooms back to the AI.
    cache: lookupCache,
    logger: djLog,
  })
  // Cover suggestions: when the DJ queues a song, ask which covers its artist
  // recorded, in the DJ's style, and keep those Spotify confirms. They ride
  // on later DJ comments as chat cards, at most once per the DJ's interval.
  const coverScout = createCoverScout({
    ideas: async ({ roomId, dj, artist }) => {
      const room = await roomRepo.findById(roomId)
      if (!room) return []
      const persona = await djPersona(room.ownerId, dj)
      return conversationalDj.coverIdeas({
        roomId,
        roomOwnerId: room.ownerId,
        djName: dj,
        ...persona,
        artist,
      })
    },
    find: (title, artist) => resolveTrack(title, artist),
    store: new KnexCoverRepository(db),
  })
  // Song packages: upcoming songs prepared with the DJ's comment and voice so
  // the host never waits on generation. The comment comes from the DJ engine
  // (template fallback), the voice from OpenRouter text-to-speech, and the
  // announcement is posted to chat when the song starts.
  const packager = createSongPackager({
    writeComment: async ({ roomId, dj, track, next }) => {
      const room = await roomRepo.findById(roomId)
      if (!room) return commentaryTemplate(track, next)
      const persona = await djPersona(room.ownerId, dj)
      return conversationalDj.commentary({
        roomId,
        roomOwnerId: room.ownerId,
        djName: dj,
        ...persona,
        track,
        next,
        cueTags: voiceFor(dj).cueTags,
      })
    },
    render: async (text, dj) => {
      const profile = voiceFor(dj)
      const result = await synthesizeSpeech(
        {
          model: profile.model,
          voice: profile.voice,
          input: spokenText(text, profile),
          instructions: profile.instructions || undefined,
          speed: profile.speed === 1 ? undefined : profile.speed,
          format: 'mp3',
        },
        { apiKey: settings.secrets.openRouterApiKey, timeoutMs: settings.voice.timeoutMs },
      )
      return { bytes: result.audio, contentType: result.contentType }
    },
    announce: async ({ roomId, dj, announcementId, text, audio, actionCard }) => {
      await chatRef?.sendDjMessage(roomId, {
        dj,
        text: chatText(text),
        ...(audio ? { announcementId } : {}),
        ...(actionCard ? { actionCard } : {}),
      })
    },
    coverCard: coverCardHook({ scout: coverScout, roomRepo, queueRepo, djRepo, blocklistFor }),
  })
  const api = createApi(auth, {
    resolveGuestTrack: (title, artist) => resolveTrack(title, artist),
    packager,
    covers: coverScout,
    picker: djPicker,
    // Why a genre-search suggestion suits the room, in the DJ's voice.
    pitch: async ({ roomId, roomOwnerId, dj, track }) =>
      conversationalDj.suggestionPitch({
        roomId,
        roomOwnerId,
        djName: dj,
        ...(await djPersona(roomOwnerId, dj)),
        track,
      }),
    listeningItemRepo,
    trackPlayRepo,
    roomRepo,
    queueRepo,
    roomTrackRepo,
    djRepo,
    profileRepo,
    likedSongRepo,
    djTrackEventRepo,
    mutedTrackRepo,
    mutedArtistRepo,
    lookupCache,
    muteEventRepo: new KnexMuteEventRepository(db),
    djEventRepo: new KnexDjEventRepository(db),
    likeRepo: new KnexLikeRepository(db),
    playbackEventRepo,
    playlistRepo,
    chatMessageRepo,
    listeningEventRepo,
    openRouter,
    metaBrainz: {
      clientId: settings.secrets.metabrainzClientId,
      clientSecret: settings.secrets.metabrainzClientSecret,
      redirectUri: settings.metabrainz.redirectUri,
    },
  })
  // MU1: the WebSocket party chat transport shares this HTTP server through
  // the upgrade hook; MU1b wires chat message persistence underneath it;
  // MU2 wires the conversational DJ engine onto its pipeline entry point.
  let serverTokenCache: { token: string; expiresAt: number } | null = null
  const getServerSpotifyToken = async (): Promise<string | null> => {
    if (missing.length) return null
    const now = Date.now()
    if (serverTokenCache && serverTokenCache.expiresAt > now + 60000) {
      return serverTokenCache.token
    }
    try {
      const response = await fetch(`${settings.providers.spotifyAccountsBase}/api/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
        signal: AbortSignal.timeout(settings.providers.timeoutMs),
      })
      if (!response.ok) return null
      const data = (await response.json()) as { access_token?: string; expires_in?: number }
      if (!data.access_token) return null
      serverTokenCache = {
        token: data.access_token,
        expiresAt: now + (data.expires_in ?? 3600) * 1000,
      }
      return data.access_token
    } catch {
      return null
    }
  }

  const resolveTrack = async (title: string, artist: string): Promise<RoomTrack | null> => {
    try {
      const token = await getServerSpotifyToken()
      if (!token) return null
      const resolved = await resolveSpotifyTrack(token, title, artist, fetch, {
        cache: lookupCache,
        logger: djLog,
      })
      if (!resolved) return null
      return {
        id: resolved.id,
        provider: 'spotify',
        uri: resolved.uri,
        title: resolved.title,
        artist: resolved.artist,
        previewUrl: resolved.previewUrl,
        durationMs: resolved.durationMs,
        albumArtUrl: resolved.albumArtUrl,
      }
    } catch {
      return null
    }
  }

  const conversationalDj = createConversationalDjEngine({
    openRouter,
    resolveTrack,
    logger: djLog,
  })

  let chatRef: PartyChat | null = null
  // The DJ's authored style and persona prompt: a custom DJ's own, otherwise
  // the default DJ's.
  const djPersona = async (ownerId: string, dj: string) => {
    try {
      return resolveDjPersona(await djRepo.listByAccount(ownerId), dj)
    } catch {
      // Isolate custom DJ lookup
      return resolveDjPersona([], dj)
    }
  }
  const djPipeline = {
    async onHumanMessage(message: DjChatMessage, contextSince?: number) {
      try {
        const room = await roomRepo.findById(message.roomId)
        if (!room || message.dj !== room.dj) return
        const { djPrompt, djStyle } = await djPersona(room.ownerId, room.dj)
        const requests = await queueRepo.getRequests(room.id, room.dj)
        const blocklist = await blocklistFor(room.ownerId)
        const candidates = tracksForDj(
          await roomTrackRepo.findByRoom(room.id),
          requests,
          room.currentTrack,
        ).filter((track) => track.id === room.currentTrack || !blocklist.blocks(track))
        const currentRecord = candidates.find((r) => r.id === room.currentTrack)
        const chatHistory = await chatMessageRepo.findByRoom(room.id, {
          guestSince: contextSince,
          dj: room.dj,
          sinceMs: Date.now() - settings.chat.retentionMs,
          // Keep the existing inference window separate from room replay until #265.
          window: 'oldest',
          limit: 10,
        })
        const humansPresent = chatRef ? chatRef.humansPresent(room.id) : 1
        let playlistEvidence: Evidence[] | undefined
        const ownerAccess = await entitlementsFor(room.ownerId)
        if (contextSince === undefined && playlistRepo && ownerAccess.features.playlistEvidence) {
          try {
            const playlists = await playlistRepo.findByAccount(room.ownerId)
            const signals = extractPlaylistPreferenceSignals(playlists)
            playlistEvidence = signals.evidence
          } catch {
            // Isolate playlist evidence extraction
          }
        }
        const reply = await conversationalDj.handleMessage({
          contextSince,
          message,
          djName: room.dj,
          djStyle,
          djPrompt,
          humansPresent,
          candidates,
          requests,
          currentTrack: currentRecord ?? null,
          chatHistory,
          playlistEvidence,
          roomOwnerId: room.ownerId,
        })
        if (reply && chatRef) {
          const delivered = await chatRef.sendDjMessage(room.id, {
            dj: room.dj,
            text: reply.text,
            contextSince: contextSince ?? 0,
            // The DJ never offers a song on the host's mute list.
            actionCard: filterActionCard(reply.actionCard, blocklist),
          })
          if (!delivered) {
            console.warn('Encore: DJ reply rejected or room closed')
          }
        }
      } catch (err) {
        console.error('Encore: conversational DJ pipeline error:', err)
      }
    },
  }

  const partyChat = createPartyChat({
    auth,
    roomRepo,
    chatMessageRepo,
    djPipeline,
  })
  chatRef = partyChat
  const server = createEncoreServer(api, { onUpgrade: partyChat.handleUpgrade }) as RunningServer
  server.chat = partyChat
  const port = options.port ?? settings.server.port
  const host = options.host ?? settings.server.host

  const sweep = setInterval(() => {
    void roomRepo.guests
      .sweep(Date.now())
      .catch(() => console.warn('Guest credential cleanup failed'))
  }, GUEST_WINDOW_MS)
  sweep.unref()
  server.once('close', () => clearInterval(sweep))
  let stopping = false
  server.stop = async () => {
    if (stopping) return
    stopping = true
    // Close chat connections first so the HTTP server close can complete.
    await partyChat.close()
    await new Promise<void>((resolveClose) => {
      if (server.listening) {
        server.close(() => resolveClose())
      } else {
        resolveClose()
      }
    })
    await lookupCache.close()
    if (options.onClose) {
      await options.onClose()
    } else {
      await closeDb()
    }
  }

  const shutdown = async (signal: string) => {
    console.log(`Encore: received ${signal}, closing server gracefully...`)
    try {
      await server.stop()
    } catch (err) {
      console.error(`Encore: error during ${signal} graceful shutdown:`, err)
      process.exitCode = 1
    }
  }

  const sigtermHandler = () => void shutdown('SIGTERM')
  const sigintHandler = () => void shutdown('SIGINT')

  process.once('SIGTERM', sigtermHandler)
  process.once('SIGINT', sigintHandler)

  server.once('close', () => {
    process.removeListener('SIGTERM', sigtermHandler)
    process.removeListener('SIGINT', sigintHandler)
  })

  await new Promise<void>((resolveListener, rejectListener) => {
    server.once('error', rejectListener)
    server.listen(port, host, () => {
      server.removeListener('error', rejectListener)
      const address = server.address()
      if (address && typeof address === 'object') {
        console.log('Encore listening at http://' + address.address + ':' + address.port)
      }
      resolveListener()
    })
  })

  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    // A configuration mistake needs its message, not a stack trace.
    console.error('Encore: failed to start server:', err instanceof ConfigError ? err.message : err)
    process.exit(1)
  })
}
