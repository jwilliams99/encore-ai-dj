import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './browser.mjs'
import { createAuth } from '../../api/src/auth.ts'
import { createApi } from '../../api/src/api.ts'
import { createEncoreServer } from '../../api/src/http.ts'
import { createPartyChat } from '../../api/src/chat.ts'
import { createConversationalDjEngine } from '../../api/src/dj/conversational.ts'
import { createSongPackager } from '../../api/src/dj/song-packages.ts'
import { coverCardHook, createCoverScout } from '../../api/src/dj/covers.ts'
import { chatText } from '../../api/src/dj/voice-profile.ts'
import { setConfigForTesting } from '../../api/src/config/index.ts'
import { InMemoryRoomRepository } from '../../api/src/repositories/room-repository.ts'
import { InMemoryQueueRepository } from '../../api/src/repositories/queue-repository.ts'
import {
  InMemoryRoomTrackRepository,
  tracksForDj,
} from '../../api/src/repositories/room-track-repository.ts'
import { InMemoryDjRepository } from '../../api/src/repositories/dj-repository.ts'
import { InMemoryChatMessageRepository } from '../../api/src/repositories/chat-message-repository.ts'
import { presetDjs } from '../../shared/src/index.ts'

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const authFetcher = async (input, init) => {
  const url = String(input)
  if (url === 'https://accounts.spotify.com/api/token') {
    const body = new URLSearchParams(String(init?.body))
    if (body.get('grant_type') === 'authorization_code') {
      const code = body.get('code') ?? ''
      return json({ access_token: `at-${code}`, refresh_token: `rt-${code}`, expires_in: 3600 })
    }
    return json({ error: 'unexpected refresh' }, 400)
  }
  if (url === 'https://api.spotify.com/v1/me') {
    const token = (new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer at-/, '')
    const names = { host: 'Host Account', guest: 'Guest Account' }
    return json({ id: `sp-${token}`, display_name: names[token] ?? `User ${token}` })
  }
  throw new Error('unexpected auth fetch ' + url)
}

async function expectCover(page, url) {
  await page.waitForFunction(
    (src) => {
      const cover = document.querySelector('.hero img.album-art')
      return cover?.src === src && cover.naturalWidth > 0
    },
    url,
    { timeout: 5000 },
  )
}

let modelBody = ''
let rotationAvailable = false
// A pool of distinct DJ picks, so the host can keep several songs queued.
let rotationPool = false
// Request suggestion searches the room DJ's genre; these record what it asked.
let suggestionSearch = false
const genreSearches = []
let lastPlayUrl = ''
let playRequests = 0
const redCover = 'https://i.scdn.co/image/red'
const nightCover = 'https://i.scdn.co/image/night'
const apiFetcher = async (input, init) => {
  const url = String(input)
  if (url.startsWith('https://api.spotify.com/v1/me/player/recently-played')) {
    return json({
      items: [
        {
          played_at: '2026-03-15T12:00:00.000Z',
          track: {
            id: 'sp-1',
            name: 'Spotify Song',
            artists: [{ name: 'Spotify Artist' }],
            album: { images: [{ url: 'https://i.scdn.co/image/recent-sp-1' }] },
          },
        },
      ],
    })
  }
  // MU0d: playlist browse data for the host journey (display-and-seed only).
  if (url.startsWith('https://api.spotify.com/v1/me/playlists')) {
    return json({ items: [{ id: 'pl-host-road', name: 'Host Road Trip' }] })
  }
  if (url.includes('/v1/playlists/pl-host-road/tracks')) {
    return json({
      items: [
        {
          track: {
            id: 'sp-road-1',
            uri: 'spotify:track:sp-road-1',
            name: 'Open Highway',
            artists: [{ name: 'The Cartographers' }],
            preview_url: null,
            duration_ms: 205000,
          },
        },
      ],
    })
  }
  if (url.startsWith('https://api.listenbrainz.org/')) {
    return json({
      payload: {
        listens: [
          {
            listened_at: 1710504000,
            track_metadata: { track_name: 'Red Lights', artist_name: 'The Afterhours' },
          },
          // Second Afterhours listen unlocks the repeated_artist Musical DNA pattern.
          {
            listened_at: 1710504060,
            track_metadata: { track_name: 'Two Past Midnight', artist_name: 'The Afterhours' },
          },
          {
            listened_at: 1710504120,
            track_metadata: { track_name: 'Low Orbit', artist_name: 'Astral Club' },
          },
        ],
      },
    })
  }
  if (url === 'https://metabrainz.org/oauth2/token') {
    const body = new URLSearchParams(String(init?.body))
    if (
      body.get('client_id') !== 'mb-client' ||
      body.get('client_secret') !== 'mb-secret' ||
      body.get('code') !== 'mb-code' ||
      !body.get('code_verifier') ||
      body.get('grant_type') !== 'authorization_code'
    )
      return json({ error: 'invalid token request' }, 400)
    return json({ access_token: 'mb-at', token_type: 'Bearer', expires_in: 3600 })
  }
  if (url === 'https://metabrainz.org/oauth2/userinfo') {
    if (new Headers(init?.headers).get('authorization') !== 'Bearer mb-at')
      return json({ error: 'unauthorised' }, 401)
    return json({ sub: 'listener' })
  }
  if (url.startsWith('https://api.spotify.com/v1/search')) {
    const q = new URL(url).searchParams.get('q') ?? ''
    if (q.startsWith('genre:')) genreSearches.push(q)
    if (q.startsWith('genre:') && suggestionSearch) {
      return json({
        tracks: {
          items: [
            {
              id: 'sp-night-1',
              uri: 'spotify:track:sp-night-1',
              name: 'Two Past Midnight',
              artists: [{ name: 'The Afterhours' }],
              album: { images: [{ url: nightCover }] },
              preview_url: 'https://p.scdn.co/mp3-preview/night',
              duration_ms: 228000,
            },
          ],
        },
      })
    }
    if (q.startsWith('genre:') && rotationPool) {
      const offset = Number(new URL(url).searchParams.get('offset') ?? 0)
      return json({
        tracks: {
          items: [0, 1, 2, 3, 4].map((i) => ({
            id: `pool-${offset + i}`,
            uri: `spotify:track:pool-${offset + i}`,
            name: `DJ Pick ${offset + i}`,
            artists: [{ name: 'Band' }],
            duration_ms: 180000,
          })),
        },
      })
    }
    if (q.startsWith('genre:'))
      return json({
        tracks: {
          items: rotationAvailable
            ? [
                {
                  id: 'continuity',
                  uri: 'spotify:track:continuity',
                  name: 'Continuity',
                  artists: [{ name: 'Band' }],
                  duration_ms: 180000,
                },
              ]
            : [],
        },
      })
    // Real short Napalm Death songs used to exercise auto-advance end to end.
    if (q.includes('You Suffer Pt. 2')) {
      return json({
        tracks: {
          items: [
            {
              id: '1TrG6RABvqwSCtBOltsQ7p',
              uri: 'spotify:track:1TrG6RABvqwSCtBOltsQ7p',
              name: 'You Suffer Pt. 2',
              artists: [{ name: 'Napalm Death' }],
              duration_ms: 14200,
            },
          ],
        },
      })
    }
    if (q.includes('You Suffer')) {
      return json({
        tracks: {
          items: [
            {
              id: '5oD2Z1OOx1Tmcu2mc9sLY2',
              uri: 'spotify:track:5oD2Z1OOx1Tmcu2mc9sLY2',
              name: 'You Suffer',
              artists: [{ name: 'Napalm Death' }],
              duration_ms: 4933,
            },
          ],
        },
      })
    }
    if (q.includes('Red Lights')) {
      return json({
        tracks: {
          items: [
            {
              id: 'sp-red-1',
              uri: 'spotify:track:sp-red-1',
              name: 'Red Lights',
              artists: [{ name: 'The Afterhours' }],
              album: { images: [{ url: redCover }] },
              preview_url: 'https://p.scdn.co/mp3-preview/red',
              duration_ms: 210000,
            },
          ],
        },
      })
    }
    if (q.includes('Two Past Midnight')) {
      return json({
        tracks: {
          items: [
            {
              id: 'sp-night-1',
              uri: 'spotify:track:sp-night-1',
              name: 'Two Past Midnight',
              artists: [{ name: 'The Afterhours' }],
              album: { images: [{ url: nightCover }] },
              preview_url: 'https://p.scdn.co/mp3-preview/night',
              duration_ms: 228000,
            },
          ],
        },
      })
    }
    if (q.includes('Hold Fast')) {
      return json({
        tracks: {
          items: [
            {
              id: 'sp-hold-1',
              uri: 'spotify:track:sp-hold-1',
              name: 'Hold Fast',
              artists: [{ name: 'Harbour Lights' }],
              preview_url: null,
              duration_ms: 199000,
            },
          ],
        },
      })
    }
    if (q.includes('Open Highway')) {
      return json({
        tracks: {
          items: [
            {
              id: 'sp-road-1',
              uri: 'spotify:track:sp-road-1',
              name: 'Open Highway',
              artists: [{ name: 'The Cartographers' }],
              preview_url: null,
              duration_ms: 205000,
            },
          ],
        },
      })
    }
    return json({
      tracks: {
        items: [
          {
            id: 'sp-sun-1',
            uri: 'spotify:track:sp-sun-1',
            name: 'Sun Room',
            artists: [{ name: 'Mira Lane' }],
            preview_url: 'https://p.scdn.co/mp3-preview/sun',
            duration_ms: 180000,
          },
        ],
      },
    })
  }
  if (url.includes('/api.spotify.com/v1/me/player/play')) {
    lastPlayUrl = url
    playRequests++
    const authHeader = new Headers(init?.headers).get('authorization') ?? ''
    if (authHeader === 'Bearer at-scoped') {
      // Pre-scope-expansion session: upstream refuses with insufficient scope (issue #120).
      return json({ error: { message: 'Insufficient client scope' } }, 403)
    }
    return json({ status: 'ok' })
  }
  if (url === 'https://openrouter.ai/api/v1/chat/completions') {
    modelBody = String(init?.body)
    try {
      const parsedBody = JSON.parse(modelBody)
      const userContent = parsedBody.messages?.find((m) => m.role === 'user')?.content ?? ''
      const systemContent = parsedBody.messages?.find((m) => m.role === 'system')?.content ?? ''
      if (userContent.includes('list some songs')) {
        return json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply:
                    'Three for the road:\n- "Hold Fast" – Harbour Lights\n- *Night Atlas* (the album)\n- Harbour Lights live',
                }),
              },
            },
          ],
        })
      }
      if (
        systemContent.includes('Encore Platform Governance') ||
        userContent.includes('userMessage')
      ) {
        await new Promise((resolve) => setTimeout(resolve, 200))
        return json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: 'Smooth sounds coming right up! Check out this track.',
                  adaptation: {
                    type: 'queue_suggestion',
                    title: 'Sun Room',
                    artist: 'Mira Lane',
                    reason: 'Matches the afternoon groove',
                  },
                }),
              },
            },
          ],
        })
      }
    } catch {}
    return json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: 'Two Past Midnight',
              artist: 'The Afterhours',
              evidenceIds: ['lb-1'],
              reason: 'Shares artist credit "The Afterhours" with recent listen "Red Lights".',
            }),
          },
        },
      ],
    })
  }
  throw new Error('unexpected api fetch ' + url)
}

// The invite link, as shown in the status bar after "Invite friends".
async function inviteFromStatus(page) {
  const bar = page.locator('.message')
  await bar.getByText(/^(Invite link copied|Copy this invite link): https?:\/\//).waitFor()
  return (await bar.innerText()).match(/https?:\/\/\S+/)[0]
}

// The room DJ shown in the host's DJ chip.
async function roomDjIs(page, name) {
  await page.waitForFunction(
    (expected) => document.querySelector('.dj-chip select')?.value === expected,
    name,
  )
}

const roomRepo = new InMemoryRoomRepository()
const invitationRepo = roomRepo.invitations
// Phase 13 MU3: one scenario makes the next invitation lookup fail, as a
// database outage would while the sign-in callback admits a guest.
let failNextInvitationLookup = false
const findValidInvitation = invitationRepo.findValidInvitation.bind(invitationRepo)
invitationRepo.findValidInvitation = async (...args) => {
  if (failNextInvitationLookup) {
    failNextInvitationLookup = false
    throw new Error('e2e: invitation store unavailable')
  }
  return findValidInvitation(...args)
}
const queueRepo = new InMemoryQueueRepository(roomRepo)
const roomTrackRepo = new InMemoryRoomTrackRepository()
const djRepo = new InMemoryDjRepository()
const chatMessageRepo = new InMemoryChatMessageRepository(roomRepo, invitationRepo)

let apiHandler = async () => new Response('not ready', { status: 503 })
let partyChat = null
const server = createEncoreServer((request) => apiHandler(request), {
  root: fileURLToPath(new URL('../../ui/out', import.meta.url)),
  onUpgrade: (req, socket, head) => partyChat?.handleUpgrade(req, socket, head),
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = `http://127.0.0.1:${port}`
// Spotify's sign-in page lives on another origin, and so does this mock: the
// content security policy treats a redirect there differently from one that
// stays on this site (phase 13 MU3). It reads the scenario's e2e-code cookie
// (cookies ignore the port) and returns to the callback, like Spotify.
const spotifyAccounts = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const redirectUri = url.searchParams.get('redirect_uri')
  const state = url.searchParams.get('state')
  if (url.pathname !== '/authorize' || !redirectUri || !state) {
    res.writeHead(400).end('invalid mock authorize')
    return
  }
  const mode = /(?:^|; )e2e-code=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'host'
  const target = new URL(redirectUri)
  target.searchParams.set('state', state)
  if (mode === 'deny') target.searchParams.set('error', 'access_denied')
  else target.searchParams.set('code', mode)
  res.writeHead(302, { location: target.toString() }).end()
})
await new Promise((resolve) => spotifyAccounts.listen(0, '127.0.0.1', resolve))
const accountsBase = `http://127.0.0.1:${spotifyAccounts.address().port}`
const auth = createAuth({
  clientId: 'test-client',
  redirectUri: base + '/api/auth/spotify/callback',
  authorizeUrl: accountsBase + '/authorize',
  fetcher: authFetcher,
})
// Timed DJ commentary is off until the scenario that exercises it.
// The mock Spotify answers the same search differently from step to step,
// which the lookup cache would rightly hide: expire entries at once here
// (caching itself is covered by the API tests).
const noCache = { trackTtlMs: 1, notFoundTtlMs: 1, genreTtlMs: 1 }
setConfigForTesting({ dj: { commentaryIntervalMs: 0 }, cache: noCache })
// A short silent WAV stands in for the DJ's rendered voice clip.
function voiceClipWav(ms = 400, rate = 8000) {
  const samples = Math.round((rate * ms) / 1000)
  const wav = Buffer.alloc(44 + samples)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples, 40)
  wav.fill(128, 44)
  return new Uint8Array(wav)
}
const renderedVoices = []
// DJ cover suggestions: the DJ's picks are by "Band", who (in this test) has
// recorded one cover. Discovery is held until the scenario that shows it.
let releaseCovers
const coversReleased = new Promise((resolve) => (releaseCovers = resolve))
const coverScout = createCoverScout({
  gapMs: 0,
  ideas: async ({ artist }) => {
    if (artist !== 'Band') return []
    await coversReleased
    return [{ title: 'Cover Song', originalArtist: 'Original Band', year: 1999 }]
  },
  find: async (title, artist) => ({
    id: `cover-${artist.replace(/\W/g, '').toLowerCase()}`,
    provider: 'spotify',
    uri: `spotify:track:cover-${artist.replace(/\W/g, '').toLowerCase()}`,
    title,
    artist,
    previewUrl: null,
    durationMs: 150000,
  }),
})
const packager = createSongPackager({
  writeComment: async ({ track }) => `[laughs] Here comes ${track.title} by ${track.artist}!`,
  render: async (text) => {
    renderedVoices.push(text)
    return { bytes: voiceClipWav(), contentType: 'audio/wav' }
  },
  announce: async ({ roomId, dj, announcementId, text, audio, actionCard }) => {
    await partyChat?.sendDjMessage(roomId, {
      dj,
      text: chatText(text),
      ...(audio ? { announcementId } : {}),
      ...(actionCard ? { actionCard } : {}),
    })
  },
  coverCard: (input) => coverCardHook({ scout: coverScout, roomRepo, queueRepo, djRepo })(input),
})
const encoreApi = createApi(auth, {
  resolveGuestTrack: (title, artist) => resolveTrackForDj(title, artist),
  fetcher: apiFetcher,
  packager,
  covers: coverScout,
  // The DJ's line on why a genre-search suggestion suits the room.
  pitch: async ({ track }) => `${track.artist} bring the late-night energy this room needs.`,
  openRouter: { apiKey: 'test-key', model: 'test/model' },
  metaBrainz: {
    clientId: 'mb-client',
    clientSecret: 'mb-secret',
    redirectUri: base + '/api/auth/musicbrainz/callback',
    authorizeUrl: base + '/api/auth/mock/meta-authorize',
  },
  roomRepo,
  queueRepo,
  roomTrackRepo,
  djRepo,
  chatMessageRepo,
})

const resolveTrackForDj = async (title, artist) => {
  const q = encodeURIComponent(`${title} ${artist}`)
  const res = await apiFetcher(`https://api.spotify.com/v1/search?q=${q}&type=track&limit=1`)
  const data = await res.json()
  const item = data.tracks?.items?.[0]
  if (!item) return null
  return {
    id: item.id,
    provider: 'spotify',
    uri: item.uri,
    title: item.name,
    artist: item.artists[0]?.name ?? artist,
    previewUrl: item.preview_url ?? null,
    durationMs: item.duration_ms,
  }
}

const conversationalDj = createConversationalDjEngine({
  openRouter: { apiKey: 'test-key', model: 'test/model' },
  fetcher: apiFetcher,
  resolveTrack: resolveTrackForDj,
})

const djPipeline = {
  async onHumanMessage(message, contextSince) {
    try {
      const room = await roomRepo.findById(message.roomId)
      if (!room || message.dj !== room.dj) return
      let djPrompt = null
      let djStyle = presetDjs.find((p) => p.dj === room.dj)?.style ?? ''
      try {
        const djs = await djRepo.listByAccount(room.ownerId)
        const custom = djs.find((d) => d.name === room.dj || d.id === room.dj)
        if (custom?.prompt) djPrompt = custom.prompt
        if (custom?.style) djStyle = custom.style
      } catch {}
      const requests = await queueRepo.getRequests(room.id, room.dj)
      const candidates = tracksForDj(
        await roomTrackRepo.findByRoom(room.id),
        requests,
        room.currentTrack,
      )
      const currentRecord = candidates.find((r) => r.id === room.currentTrack)
      const chatHistory = await chatMessageRepo.findByRoom(room.id, {
        guestSince: contextSince,
        limit: 10,
        dj: room.dj,
        window: 'oldest',
      })
      const humansPresent = partyChat ? partyChat.humansPresent(room.id) : 1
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
      })
      if (reply && partyChat) {
        await partyChat.sendDjMessage(room.id, {
          dj: room.dj,
          text: reply.text,
          contextSince: contextSince ?? 0,
          actionCard: reply.actionCard,
        })
      }
    } catch (err) {
      console.error('E2E DJ pipeline error:', err)
    }
  },
}

partyChat = createPartyChat({
  auth,
  roomRepo,
  chatMessageRepo,
  djPipeline,
})
apiHandler = async (request) => {
  const url = new URL(request.url)
  if (url.pathname === '/api/auth/mock/meta-authorize') {
    const redirectUri = url.searchParams.get('redirect_uri')
    const state = url.searchParams.get('state')
    if (url.searchParams.get('client_id') !== 'mb-client' || !redirectUri || !state)
      return new Response('invalid mock authorize', { status: 400 })
    const target = new URL(redirectUri)
    target.searchParams.set('state', state)
    target.searchParams.set('code', 'mb-code')
    return new Response(null, { status: 302, headers: { location: target.toString() } })
  }
  const response = await encoreApi(request)
  return response
}

// Mocked Web Playback SDK (MU0b): the browser journeys never load the real CDN script.
// The mock records the session-bound token it receives and its disconnect lifecycle.
function installMockSpotifySdk() {
  window.__encorePlayerToken = undefined
  window.__encoreDisconnected = false
  window.__encorePlayer = undefined
  // MU0c: transport manipulations must reach the SDK device.
  window.__encorePlayerCalls = { pause: 0, resume: 0, volumes: [] }
  class MockSpotifyPlayer {
    constructor(options) {
      this.options = options
      this.listeners = {}
      window.__encorePlayer = this
    }
    addListener(event, callback) {
      ;(this.listeners[event] ??= []).push(callback)
      return true
    }
    emit(event, data) {
      for (const callback of this.listeners[event] ?? []) callback(data)
    }
    getCurrentState() {
      this.polls = (this.polls ?? 0) + 1
      return Promise.resolve(this.live?.() ?? this.state ?? null)
    }
    // Plays a single track in real time, as the real SDK does after a play
    // command: position advances with the clock, and at the end Spotify pauses
    // at zero on the same track. Only the start and end emit events.
    playLive(uri, duration) {
      const started = performance.now()
      const track_window = { current_track: { uri }, previous_tracks: [] }
      let ended = false
      this.live = () => {
        const elapsed = Math.round(performance.now() - started)
        if (elapsed < duration) return { paused: false, position: elapsed, duration, track_window }
        if (!ended) {
          ended = true
          // Announce the end once, like player_state_changed does.
          queueMicrotask(() => this.emit('player_state_changed', this.live()))
        }
        return { paused: true, position: 0, duration, track_window }
      }
      clearTimeout(this.endTimer)
      this.endTimer = setTimeout(() => this.live?.(), duration)
      this.emit('player_state_changed', this.live())
    }
    // Real Spotify can be this sparse: a "playing" event at the start, no
    // usable poll readings, then one "paused at zero" event at the end. The
    // strict completion() detector cannot confirm that; PR #280's rule can.
    playSparse(uri, duration) {
      const track_window = { current_track: { uri }, previous_tracks: [] }
      // Polls report nothing (null), never a stale earlier song.
      this.live = () => null
      this.state = null
      clearTimeout(this.endTimer)
      this.emit('player_state_changed', { paused: false, position: 0, duration, track_window })
      this.endTimer = setTimeout(
        () =>
          this.emit('player_state_changed', { paused: true, position: 0, duration, track_window }),
        duration,
      )
    }
    connect() {
      this.options.getOAuthToken((token) => {
        window.__encorePlayerToken = token
      })
      setTimeout(() => this.emit('ready', { device_id: 'e2e-device' }), 0)
      return Promise.resolve(true)
    }
    disconnect() {
      window.__encoreDisconnected = true
      this.emit('disconnected')
    }
    pause() {
      window.__encorePlayerCalls.pause += 1
      return Promise.resolve()
    }
    resume() {
      window.__encorePlayerCalls.resume += 1
      return Promise.resolve()
    }
    setVolume(volume) {
      window.__encorePlayerCalls.volumes.push(volume)
      return Promise.resolve()
    }
  }
  window.Spotify = { Player: MockSpotifyPlayer }
}

const browser = await launchBrowser()
console.log('Browser:', browser.browserType().name(), browser.version())

async function mockSpotify(context, code, outcome = 'approve') {
  await context.route('https://i.scdn.co/image/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>',
    }),
  )
  await context.addCookies([
    { name: 'e2e-code', value: outcome === 'deny' ? 'deny' : code, url: base },
  ])
}

// Phase 13 MU3: the callback address Spotify would send a page back to. The
// page's real navigation to Spotify's origin is intercepted (proving the
// browser allowed it) and the return is kept for another tab to load.
// Fails with a clear message, rather than hanging, if sign-in never gets there.
const SPOTIFY_RETURN_TIMEOUT_MS = 10000
async function callbackFrom(page, timeout = SPOTIFY_RETURN_TIMEOUT_MS) {
  const authorise = accountsBase + '/authorize**'
  const callback = Promise.withResolvers()
  const intercept = async (route) => {
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout })
      callback.resolve(response.headers().location)
    } catch (error) {
      callback.reject(error)
    } finally {
      await route.abort().catch(() => {})
    }
  }
  let timer
  try {
    await page.route(authorise, intercept)
    timer = setTimeout(
      () => callback.reject(new Error('sign-in never reached the Spotify mock')),
      timeout,
    )
    return await callback.promise
  } finally {
    clearTimeout(timer)
    await page.unroute(authorise, intercept).catch(() => {})
  }
}

// #389: no provider navigation must leave no interceptor behind.
async function checkCallbackTimeout() {
  const routes = new Set()
  const page = {
    route: async (pattern) => routes.add(pattern),
    unroute: async (pattern) => routes.delete(pattern),
  }
  await assert.rejects(callbackFrom(page, 1), /never reached the Spotify mock/)
  assert.equal(routes.size, 0, 'timeout removes the provider route')
}

async function checkProviderHandover(invite) {
  const context = await browser.newContext()
  try {
    await mockSpotify(context, 'handover-guest')
    const tab = await context.newPage()
    let starts = 0
    tab.on('request', (request) => {
      if (request.url().endsWith('/api/auth/spotify/start')) starts++
    })
    const provider = Promise.withResolvers()
    await tab.route(accountsBase + '/authorize**', async (route) => {
      await provider.promise
      await route.fulfill({ contentType: 'text/html', body: '<p>Spotify sign-in</p>' })
    })
    await tab.goto(invite)
    const button = tab.getByRole('button', { name: /Continue with Spotify/ })
    const box = await button.boundingBox()
    const click = () => tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const navigating = tab.waitForRequest(accountsBase + '/authorize**', {
      timeout: SPOTIFY_RETURN_TIMEOUT_MS,
    })
    await click()
    await navigating
    await click()
    await tab.waitForTimeout(300)
    assert.equal(starts, 1, 'a click during provider navigation cannot replace the state cookie')
    provider.resolve()
    await tab.getByText('Spotify sign-in', { exact: true }).waitFor()
    await tab.goBack()
    await button.waitFor()
    assert.equal(await button.isEnabled(), true, 'an abandoned start can be retried on return')
  } finally {
    await context.close()
  }
}

async function checkFailedReturn(invite, sameTab) {
  const context = await browser.newContext()
  try {
    await mockSpotify(context, sameTab ? 'same-tab-retry' : 'other-tab-retry')
    const first = await context.newPage()
    await first.goto(invite)
    const target = sameTab ? first : await context.newPage()
    if (!sameTab) {
      const other = await roomRepo.create({
        ownerId: 'another-host',
        dj: 'Rusty',
        currentTrack: null,
        hostKey: 'host',
        guestKey: 'guest',
      })
      const token = 'b'.repeat(32)
      await invitationRepo.createInvitation(other.id, token, Date.now() + 60000)
      await target.goto(base + '/#invite=' + token)
      await target.getByRole('button', { name: /Continue with Spotify/ }).waitFor()
    }
    const opens = []
    target.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/party') opens.push(request.method())
    })
    const callback = sameTab ? null : callbackFrom(first)
    failNextInvitationLookup = true
    await first.getByRole('button', { name: /Continue with Spotify/ }).click()
    if (callback) await target.goto(await callback)
    if (sameTab) {
      await target.locator('.hero h1').getByText('Two Past Midnight').waitFor({ timeout: 5000 })
    } else {
      await target.getByRole('button', { name: /Account menu for/ }).waitFor()
      await target.getByText(/Could not open the invited room/).waitFor({ timeout: 5000 })
      assert.deepEqual(opens, [], 'a failed callback must not join another tab’s invitation')
    }
    assert.equal(new URL(target.url()).hash, '')
  } finally {
    await context.close()
  }
}

// A valid silent WAV so the guest preview tier really plays in the browser
// (CSP media-src now allow-lists https://p.scdn.co — issue #163).
function silentWav() {
  const sampleRate = 8000
  // Match a 30-second preview so natural completion follows the control checks.
  const data = Buffer.alloc(sampleRate * 2 * 30)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

// React-controlled range inputs are driven through the native value setter so
// onChange fires deterministically in both Chromium and Firefox.
async function setSliderVolume(page, percent) {
  await page.getByLabel('Player volume').evaluate((element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(element, String(value))
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, percent)
}

// Account-scoped telemetry read-back; actor classes are server-derived.
// The add-a-song form is gone, so the journey queues songs through the API,
// the way the DJ, chat cards and the Music tab do. Without a room id the API
// uses the host's latest room.
async function queueSong(page, roomId, title, artist) {
  return page.evaluate(
    async ({ id, title, artist }) => {
      const json = { 'content-type': 'application/json' }
      const resolved = await fetch('/api/spotify/resolve', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ title, artist }),
      }).then((response) => response.json())
      const room = await fetch(
        id ? `/api/party?room=${encodeURIComponent(id)}` : '/api/party',
      ).then((response) => response.json())
      const response = await fetch(`/api/party/requests?room=${encodeURIComponent(room.id)}`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          track: { ...resolved.track, provider: 'spotify' },
          revision: room.revision,
        }),
      })
      if (!response.ok) throw new Error(`Could not queue ${title}: ${response.status}`)
      return response.json()
    },
    { id: roomId ?? null, title, artist },
  )
}

async function readPlaybackEvents(page) {
  const data = await page.evaluate(async () => {
    const response = await fetch('/api/playback/events')
    return response.json()
  })
  return data.events ?? []
}

// Issue #173 failure injection: reject exactly one authoritative room
// transition (party/current) with a server error so the track change is never
// accepted; every later request passes through to the real API. The flag is
// disarmed synchronously so concurrent requests can never double-inject.
async function failNextPartyCurrentOnce(page) {
  let armed = true
  await page.route('**/api/party/current*', (route) => {
    if (armed) {
      armed = false
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'injected transition failure' }),
      })
    }
    return route.continue()
  })
}

// Host-class skip telemetry count for one track; actor classes are
// server-derived, so the UI never influences what is counted here.
function countHostSkips(events, trackId) {
  return events.filter(
    (event) => event.kind === 'skip' && event.actorClass === 'host' && event.trackId === trackId,
  ).length
}

try {
  const invalidContext = await browser.newContext()
  await mockSpotify(invalidContext, 'invalid-invite')
  const invalidPage = await invalidContext.newPage()
  const unexpectedOpens = []
  invalidPage.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/party' && !request.headers().authorization)
      unexpectedOpens.push(request.method())
  })
  await invalidPage.goto(`${base}/#invite=malformed`)
  await invalidPage.getByRole('button', { name: /Continue with Spotify/ }).click()
  await invalidPage.getByRole('button', { name: 'Account menu for User invalid-invite' }).waitFor()
  await invalidPage
    .getByText('This invitation is invalid or has expired.')
    .waitFor({ timeout: 5000 })
  assert.deepEqual(unexpectedOpens, [], 'a malformed invite must not select an owned room')
  assert.equal(await invalidPage.locator('.chat-pane').count(), 0)
  await invalidContext.close()

  // Phase 13 MU3: the same malformed invite, with Spotify returning the guest in
  // a new tab: still the invalid-invitation message, never an owned room.
  const malformedContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(malformedContext, 'malformed-tab')
  const malformedTab = await malformedContext.newPage()
  const malformedReturn = callbackFrom(malformedTab)
  await malformedTab.goto(`${base}/#invite=malformed`)
  await malformedTab.getByRole('button', { name: /Continue with Spotify/ }).click()
  const malformedCallback = await malformedReturn
  await malformedTab.close()
  const malformedSecond = await malformedContext.newPage()
  const ownedOpens = []
  malformedSecond.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/party' && request.method() === 'PUT')
      ownedOpens.push(request.url())
  })
  await malformedSecond.goto(malformedCallback)
  await malformedSecond
    .getByText('This invitation is invalid or has expired.')
    .waitFor({ timeout: 5000 })
  assert.deepEqual(ownedOpens, [], 'a malformed invite never opens an owned room in a new tab')
  // #386: a room id typed into the address is checked like any other: not a
  // member, so the message, and still no owned room.
  await malformedSecond.goto(`${base}/?joined=unknown-room`)
  await malformedSecond
    .getByText('This invitation is invalid or has expired.')
    .waitFor({ timeout: 5000 })
  assert.deepEqual(ownedOpens, [], 'an unknown room id never opens an owned room')
  await malformedContext.close()

  const hostContext = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await mockSpotify(hostContext, 'host')
  await hostContext.addInitScript(installMockSpotifySdk)
  const hostPage = await hostContext.newPage()
  await hostPage.goto(base + '/')
  await hostPage.evaluate(() => {
    sessionStorage.setItem(
      'encore-room-keys',
      JSON.stringify({ guest: 'g'.repeat(32), host: 'h'.repeat(32) }),
    )
  })
  await hostPage.route(
    '**/api/party',
    (route) => route.fulfill({ status: 503, json: { error: 'Room unavailable' } }),
    { times: 1 },
  )
  await hostPage.getByRole('link', { name: /Continue with Spotify/ }).click()
  await hostPage.getByRole('button', { name: 'Listening room', exact: true }).waitFor()
  await hostPage.getByRole('button', { name: 'Account menu for Host Account' }).waitFor()
  await hostPage.getByText('Could not open the listening room.').waitFor({ timeout: 5000 })
  assert.equal(await hostPage.locator('.chat-pane').count(), 0)
  const opened = hostPage.waitForResponse(
    (res) => res.url() === `${base}/api/party` && res.request().method() === 'PUT',
  )
  await hostPage.getByRole('button', { name: 'Retry' }).click()
  const response = await opened
  assert.equal(response.status(), 200)
  assert.equal(response.request().postData(), null)
  assert.equal(response.request().headers().authorization, undefined)
  assert.equal(response.request().headers()['x-host-key'], undefined)
  const initialRoom = await response.json()
  assert.equal(initialRoom.currentTrack, null)
  assert.ok(initialRoom.id)
  await hostPage.getByRole('heading', { name: 'Coming up' }).waitFor()
  await hostPage.getByLabel('Chat message').waitFor()
  // The add-a-song form is gone; with nothing on deck, Play asks the DJ.
  assert.equal(await hostPage.getByLabel('Song title', { exact: true }).count(), 0)
  assert.equal(await hostPage.getByRole('button', { name: 'Add to queue' }).count(), 0)
  const hostPlay = hostPage.getByRole('button', { name: '▶ Play' })
  await hostPage.getByText('Press Play and your DJ will choose the first song.').waitFor()
  assert.ok(await hostPlay.isEnabled())
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'No song yet')
  assert.equal(await hostPage.evaluate(() => sessionStorage.getItem('encore-room-keys')), null)
  assert.equal(lastPlayUrl, '', 'opening an idle room never starts playback')
  assert.deepEqual(await readPlaybackEvents(hostPage), [])
  // First-time accounts are hosted by their seeded custom DJ; the room has no DJ pane.
  await roomDjIs(hostPage, 'Rusty')
  assert.equal(await hostPage.locator('section.dj').count(), 0, 'no DJ pane in the room')
  await hostPage.getByLabel('Chat message').fill('Before the opener')
  await hostPage.getByRole('button', { name: 'Send', exact: true }).click()
  await hostPage.locator('.chat-message-human').getByText('Before the opener').waitFor()
  // The DJ's song sits inside its chat message; its + queues it.
  await hostPage
    .locator('.chat-message-dj')
    .getByRole('button', { name: 'Add Sun Room to the queue' })
    .first()
    .click()
  await hostPage.locator('.queue .track').getByText('Sun Room').waitFor()
  assert.deepEqual(
    { title: await hostPage.locator('.hero h1').innerText(), playable: await hostPlay.isEnabled() },
    { title: 'Sun Room', playable: true },
    'the idle host player must recognise the first queued song',
  )
  assert.equal(playRequests, 0)
  const reopened = hostPage.waitForResponse(
    (res) => res.request().method() === 'PUT' && res.url() === `${base}/api/party`,
  )
  await hostPage.reload()
  const recovered = await (await reopened).json()
  assert.equal(recovered.id, initialRoom.id)
  assert.equal(recovered.currentTrack, null)
  await hostPage.locator('.queue .track').getByText('Sun Room').waitFor()
  assert.equal(await hostPage.locator('.hero h2').innerText(), 'Mira Lane')
  assert.ok(await hostPlay.isEnabled())
  assert.equal(playRequests, 0, 'reloading a queued room must not start playback')
  await hostPage.locator('.chat-message-human').getByText('Before the opener').waitFor()

  // A stale removal must not be retried against another revision or DJ.
  const removalUrl = `${base}/api/party/requests/sp-sun-1?room=${recovered.id}`
  await hostPage.route(
    removalUrl,
    (route) => route.fulfill({ status: 409, json: { error: 'Queue revision conflict' } }),
    { times: 1 },
  )
  const removal = hostPage.waitForRequest(removalUrl)
  await hostPage.locator('.queue').getByRole('button', { name: 'Remove' }).click()
  assert.deepEqual((await removal).postDataJSON(), { revision: recovered.revision })
  await hostPage.getByText('Queue revision conflict').waitFor()
  await hostPage.locator('.queue .track').getByText('Sun Room').waitFor()

  await hostPage.locator('nav').getByRole('button', { name: 'My music', exact: true }).click()
  await hostPage.getByText('Spotify Song').waitFor()
  await hostPage.getByText('Recent tracks').waitFor()
  // My music lists use the Coming up template: covers, five rows, icon buttons.
  const recentPane = hostPage.locator('.recent-pane')
  assert.equal(
    await recentPane
      .locator('.track', { hasText: 'Spotify Song' })
      .locator('img.track-art')
      .getAttribute('src'),
    'https://i.scdn.co/image/recent-sp-1',
    'the cover Spotify sends with the play is shown',
  )
  for (const pane of ['.recent-pane', '.muted-card'])
    assert.equal(
      await hostPage.locator(`${pane} .track-panel-rows`).evaluate((el) => el.clientHeight),
      5 * 62,
      `${pane} shows exactly five rows`,
    )
  // One button per recent song: add it to the queue, then it becomes remove.
  await hostPage.route(
    `${base}/api/spotify/resolve`,
    (route) =>
      route.fulfill({
        json: {
          track: {
            id: 'sp-1',
            uri: 'spotify:track:sp-1',
            title: 'Spotify Song',
            artist: 'Spotify Artist',
            previewUrl: null,
            durationMs: 200000,
            albumArtUrl: 'https://i.scdn.co/image/recent-sp-1',
          },
        },
      }),
    { times: 1 },
  )
  await recentPane.getByRole('button', { name: 'Add Spotify Song to the queue' }).click()
  const removeRecent = recentPane.getByRole('button', {
    name: 'Remove Spotify Song from the queue',
  })
  await removeRecent.waitFor()
  assert.equal(
    await removeRecent.evaluate((el) => getComputedStyle(el, '::after').content),
    '"Remove from queue"',
  )
  await removeRecent.click()
  await recentPane.getByRole('button', { name: 'Add Spotify Song to the queue' }).waitFor()
  await hostPage.getByLabel(/Share my recent listens/).check()
  await hostPage.getByRole('link', { name: 'Connect with MetaBrainz' }).click()
  await hostPage.getByText('ListenBrainz connected with AI sharing on.').waitFor()
  await hostPage.getByText('Connected as').getByText('listener').waitFor()
  await hostPage.locator('.listen-list').getByText('Red Lights').waitFor()
  await hostPage.getByRole('button', { name: 'Disable AI sharing' }).click()
  await hostPage.getByText('ListenBrainz connected in display-only mode.').waitFor()
  await hostPage.getByText('AI sharing off').waitFor()
  await hostPage.getByRole('button', { name: 'Enable AI sharing' }).click()
  await hostPage.getByText('ListenBrainz connected with AI sharing on.').waitFor()
  // Phase 8 MU2: Musical DNA card renders once sharing is permitted.
  await hostPage.getByRole('heading', { name: 'Musical DNA' }).waitFor()
  await hostPage.getByText(/Discovery posture:/).waitFor()
  await hostPage.getByText(/Artist "The Afterhours" appears across/).waitFor()
  await hostPage.getByRole('button', { name: 'Why?' }).first().click()
  await hostPage
    .locator('.dna-contributing-tracks')
    .getByText(/Red Lights/)
    .waitFor()

  await hostPage.locator('nav').getByRole('button', { name: 'Concerts', exact: true }).click()
  await hostPage.getByRole('heading', { name: 'Concerts' }).waitFor()
  await hostPage.getByText('Coming soon').waitFor()
  await hostPage.locator('nav').getByRole('button', { name: 'Merch', exact: true }).click()
  await hostPage.getByRole('heading', { name: 'Merch' }).waitFor()
  await hostPage.getByText('Coming soon').waitFor()

  await hostPage.locator('nav').getByRole('button', { name: 'My DJs', exact: true }).click()
  await hostPage.getByRole('heading', { name: 'My DJs' }).waitFor()
  await hostPage.getByRole('heading', { name: 'Taste fingerprint' }).waitFor()
  await hostPage.getByRole('heading', { name: 'Custom DJs' }).waitFor()
  // First-time login seeds the default DJs, Rusty, Gigi and Vex, as
  // editable custom DJs (3 / 20 slots), each with its genre.
  await hostPage.getByText(/3 \/ 20 DJ slots used/).waitFor()
  const djCard = (name) =>
    hostPage
      .locator('.dj-item')
      .filter({ has: hostPage.getByRole('heading', { name, exact: true }) })
  for (const [name, genre] of [
    ['Rusty', 'rock'],
    ['Gigi', 'pop'],
    ['Vex', 'metalcore'],
  ]) {
    await djCard(name).getByText(genre, { exact: true }).waitFor()
  }

  await djCard('Rusty').getByRole('button', { name: 'Rename / Edit' }).click()
  await hostPage.getByLabel('Edit DJ Name').fill('Steel DJ')
  await hostPage
    .getByLabel('Edit DJ Prompt')
    .fill('Announce each song with aggressive metal facts.')
  await hostPage.getByRole('button', { name: 'Save' }).click()
  await hostPage.getByText('Updated DJ Steel DJ.').waitFor()
  await hostPage.getByRole('heading', { name: 'Steel DJ' }).waitFor()
  // Each custom DJ has its own cover suggestion interval (30 minutes by default).
  const coverSetting = hostPage.getByLabel('Cover suggestions for Steel DJ')
  assert.equal(await coverSetting.inputValue(), '30')
  await coverSetting.selectOption('15')
  await hostPage.getByText('Steel DJ suggests a cover at most every 15 minutes.').waitFor()
  await coverSetting.selectOption('0')
  await hostPage.getByText('Steel DJ won’t suggest covers.').waitFor()
  assert.equal(await coverSetting.inputValue(), '0')
  await hostPage.getByText(/3 \/ 20 DJ slots used/).waitFor()

  await djCard('Steel DJ').getByRole('button', { name: 'Host room' }).click()
  await hostPage.getByText('Room DJ set to Steel DJ.').waitFor()
  await roomDjIs(hostPage, 'Steel DJ')
  // The chip shows each DJ's genre, never its prompt, and switches the room DJ.
  const djMenu = hostPage.getByLabel('Room DJ')
  // Custom DJs first; the default Rusty is back as a preset once renamed.
  assert.deepEqual(await djMenu.locator('option').allInnerTexts(), [
    'Steel DJ · rock',
    'Gigi · pop',
    'Vex · metalcore',
    'Rusty · rock',
  ])
  await djMenu.selectOption('Gigi')
  await hostPage.getByText('Room DJ set to Gigi.').waitFor()
  await roomDjIs(hostPage, 'Gigi')
  await djMenu.selectOption('Steel DJ')
  await hostPage.getByText('Room DJ set to Steel DJ.').waitFor()
  await roomDjIs(hostPage, 'Steel DJ')
  assert.equal(await hostPage.getByRole('button', { name: 'Gigi', exact: true }).count(), 0)
  assert.equal(await hostPage.getByRole('button', { name: 'Vex', exact: true }).count(), 0)

  // MU0c: the room stays hosted by the custom DJ (issue #139); the deletion
  // coverage moves later in the journey, after the guest context has asserted
  // Steel DJ hosting.
  await hostPage.locator('nav').getByRole('button', { name: 'Listening room', exact: true }).click()

  assert.equal(await hostPage.locator('.queue .track').count(), 0)
  assert.equal(await hostPage.getByText('Before the opener').count(), 0)
  assert.ok(await hostPlay.isEnabled(), 'the previous DJ’s queue is no longer on deck')
  // With nothing on deck, Play has the DJ choose the opener, even after a
  // failed attempt. Here the DJ picks Red Lights.
  await hostPage.route(
    '**/api/party/rotation*',
    (route) => route.fulfill({ status: 502, json: { error: 'Spotify access unavailable' } }),
    { times: 1 },
  )
  await hostPlay.click()
  await hostPage.getByText('Your DJ could not start the party. Please try again.').waitFor()
  assert.equal(playRequests, 0, 'a failed DJ opener must not start audio')
  const redLights = await (
    await hostPage.request.post(base + '/api/spotify/resolve', {
      data: { title: 'Red Lights', artist: 'The Afterhours' },
    })
  ).json()
  const openerPick = hostPage.waitForRequest('**/api/party/rotation*')
  await hostPage.route(
    '**/api/party/rotation*',
    (route) => route.fulfill({ json: { track: { ...redLights.track, provider: 'spotify' } } }),
    { times: 1 },
  )
  await hostPlay.click()
  assert.deepEqual(Object.keys((await openerPick).postDataJSON()).sort(), ['genre', 'offset'])
  await hostPage.locator('.hero h1').getByText('Red Lights').waitFor()
  await hostPage.getByRole('button', { name: '■ Stop' }).waitFor()
  assert.equal(playRequests, 1, 'the DJ opener starts playing straight away')
  await hostPage.getByRole('button', { name: '■ Stop' }).click()
  await hostPage.getByRole('button', { name: '▶ Play' }).waitFor()
  await expectCover(hostPage, redCover)
  assert.equal(await hostPage.locator('.invite').count(), 0)
  const resume = hostPage.waitForResponse(
    (res) => res.request().method() === 'PUT' && res.url() === `${base}/api/party`,
  )
  await hostPage.goto(base + '/')
  assert.equal((await (await resume).json()).id, initialRoom.id)
  await expectCover(hostPage, redCover)
  assert.equal(playRequests, 1, 'recovering the room with its opener does not start audio')
  await roomDjIs(hostPage, 'Steel DJ')

  // Request suggestion picks only in the room DJ's genre (Steel DJ: rock): no chat history, listening evidence or room history.
  modelBody = ''
  genreSearches.length = 0
  suggestionSearch = true
  await hostPage.getByRole('button', { name: 'Request suggestion' }).click()
  // The suggestion arrives as a DJ message in the chat stream, like a DJ song
  // list: the DJ's line on why, then the song with its + button.
  const suggestion = hostPage.locator('.chat-pane-messages [data-testid="dj-suggestion"]')
  await suggestion.getByText('"Two Past Midnight" – The Afterhours').waitFor()
  suggestionSearch = false
  assert.deepEqual(genreSearches, ['genre:"rock"'], "the search uses the DJ's genre")
  await suggestion
    .getByText('The Afterhours bring the late-night energy this room needs.')
    .waitFor()
  assert.equal(await suggestion.locator('.chat-sender-name').innerText(), 'Steel DJ')
  assert.ok(await suggestion.locator('time.chat-time').innerText(), 'the suggestion has a time')
  assert.equal(
    await suggestion.getByText('Based on your shared listening').count(),
    0,
    'a suggestion never draws on listening evidence',
  )
  for (const listening of ['Red Lights', 'Spotify Song', 'Two Past Midnight'])
    assert.equal(
      modelBody.includes(listening),
      false,
      `listening data (${listening}) must not be sent to the model`,
    )
  // The + adds the DJ's pick to the end of Coming up and never interrupts
  // the current song; it then shows a tick.
  await suggestion.getByRole('button', { name: 'Add Two Past Midnight to the queue' }).click()
  await hostPage.getByText('Steel DJ added Two Past Midnight to Coming up.').waitFor()
  await suggestion.getByRole('button', { name: 'Added Two Past Midnight' }).waitFor()
  await hostPage.locator('.queue .track').last().getByText('Two Past Midnight').waitFor()
  await expectCover(hostPage, redCover)
  assert.equal(playRequests, 1, 'queuing a suggestion must not start or change playback')
  await hostPage.waitForTimeout(1000) // let a wrongly fired skip POST land
  assert.equal(
    countHostSkips(await readPlaybackEvents(hostPage), 'sp-red-1'),
    0,
    'queuing a suggestion must not skip the current song',
  )

  // Play now starts the song even when nothing is playing (after a reload).
  assert.ok(
    await hostPage.getByRole('button', { name: '▶ Play' }).isVisible(),
    'nothing is playing before Play now',
  )
  await hostPage
    .locator('.queue .track', { hasText: 'Two Past Midnight' })
    .getByRole('button', { name: 'Play now' })
    .click()
  await hostPage.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  await hostPage.getByRole('button', { name: '■ Stop' }).waitFor({ timeout: 10000 })
  assert.equal(
    await hostPage.getByText('Playing via Spotify Web Playback').count(),
    0,
    'full Spotify playback shows no status line',
  )
  await expectCover(hostPage, nightCover)
  // MU0b: playback targets the in-browser SDK device, fed by the session-bound token endpoint.
  assert.ok(
    lastPlayUrl.includes('device_id=e2e-device'),
    'host playback must target the in-browser SDK device, got: ' + lastPlayUrl,
  )
  assert.equal(
    await hostPage.evaluate(() => window.__encorePlayerToken),
    'at-host',
    'the SDK must receive the session-bound player token from the API',
  )

  // Review HIGH 2 (PR #172): playing a queued song moves the room off the
  // current track, so it must emit a host-class 'skip' for the departed
  // track. The telemetry POST is fire-and-forget, so poll briefly for it.
  let queueEvents = await readPlaybackEvents(hostPage)
  const departedSkipRecorded = () =>
    queueEvents.some(
      (event) =>
        event.kind === 'skip' && event.actorClass === 'host' && event.trackId === 'sp-red-1',
    )
  for (let attempt = 0; attempt < 10 && !departedSkipRecorded(); attempt += 1) {
    await hostPage.waitForTimeout(200)
    queueEvents = await readPlaybackEvents(hostPage)
  }
  assert.ok(
    departedSkipRecorded(),
    'playing a queued song must emit a host-class skip for the departed track, got: ' +
      JSON.stringify(
        queueEvents.map((event) => `${event.actorClass}:${event.kind}:${event.trackId}`),
      ),
  )

  await hostPage.getByRole('button', { name: 'DJ voice: On' }).click()
  await hostPage.getByRole('button', { name: 'DJ voice: Off' }).waitFor()
  await hostPage.getByRole('button', { name: 'DJ voice: Off' }).click()
  await hostPage.getByRole('button', { name: 'DJ voice: On' }).waitFor()

  // MU0c: host transport controls drive the connected SDK device and emit
  // actor-attributed telemetry through the room events endpoint.
  await hostPage.getByRole('button', { name: 'Ⅱ Pause' }).click()
  await hostPage.getByRole('button', { name: '▶ Resume' }).waitFor()
  await hostPage.getByRole('button', { name: '▶ Resume' }).click()
  await hostPage.getByRole('button', { name: 'Ⅱ Pause' }).waitFor()
  await setSliderVolume(hostPage, 40)
  await hostPage.waitForTimeout(700) // let the debounced volume telemetry fire
  const hostCalls = await hostPage.evaluate(() => window.__encorePlayerCalls)
  assert.ok(hostCalls.pause >= 1, 'pausing must reach the SDK device')
  assert.ok(hostCalls.resume >= 1, 'resuming must reach the SDK device')
  assert.ok(
    hostCalls.volumes.includes(0.4),
    'the volume slider must scale to a player fraction, got: ' + JSON.stringify(hostCalls.volumes),
  )

  // Honest playback tiers replace the removed synth loop
  await hostPage.getByRole('button', { name: '■ Stop' }).click()
  await hostPage.getByRole('button', { name: '▶ Play' }).waitFor()
  await hostPage.getByRole('button', { name: '▶ Play' }).click()
  await hostPage.getByRole('button', { name: '■ Stop' }).waitFor()
  assert.equal(await hostPage.locator('.playback-status').count(), 0)

  // The connection finder was retired: cover suggestions come from the DJ in chat.
  assert.equal(await hostPage.getByRole('button', { name: 'Find another connection' }).count(), 0)

  await hostPage.getByRole('button', { name: /Copy invite|Invite friends/ }).click()
  // The invite link shows in the one status bar; no second bar appears.
  const inviteValue = await inviteFromStatus(hostPage)
  assert.equal(await hostPage.locator('.invite').count(), 0, 'no separate invite bar')
  assert.equal(await hostPage.locator('[role="status"].message').count(), 1)
  const invite = new URL(inviteValue).hash.replace(/^#invite=/, '')
  assert.match(invite, /^[\w-]{32}$/)

  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(guestContext, 'guest')
  // MU0c / issue #163: guests play verified Audio Preview Clips. The route
  // serves a real silent WAV so the media element actually starts in-browser.
  await guestContext.route('https://p.scdn.co/**', (route) =>
    route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() }),
  )
  const guestPage = await guestContext.newPage()
  const guestOpens = []
  guestPage.on('request', (req) => {
    if (req.method() === 'PUT' || req.url().endsWith('/api/spotify/player-token'))
      guestOpens.push(req.method())
  })
  await guestPage.goto(`${base}/#invite=${invite}`)
  // Phase 13 MU3: with an invite, sign-in posts it rather than following a link.
  await guestPage.getByRole('button', { name: /Continue with Spotify/ }).click()
  await guestPage
    .getByRole('button', { name: 'Account menu for Guest Account' })
    .waitFor({ state: 'attached' })
  await guestPage.getByRole('tab', { name: /^Coming up/ }).click() // phone layout: the queue is a tab
  await guestPage.getByRole('heading', { name: 'Coming up' }).waitFor()
  assert.equal(await guestPage.getByLabel('Request title').count(), 0, 'no request form')
  assert.equal(await guestPage.evaluate(() => sessionStorage.getItem('encore-invite')), null)
  assert.equal(
    JSON.parse(await guestPage.evaluate(() => sessionStorage.getItem('encore-admission'))).phase,
    'admitted',
  )
  await guestPage.reload()
  await guestPage.getByRole('tab', { name: /^Coming up/ }).click() // phone layout: the queue is a tab
  await guestPage.getByRole('heading', { name: 'Coming up' }).waitFor()
  await expectCover(guestPage, nightCover)
  assert.deepEqual(guestOpens, [], 'an admitted guest must never open an owner room or SDK')
  // Issue #139: the guest sees the room hosted by the custom DJ.
  // Guests see the DJ and its genre on the chip, but cannot switch DJ.
  await guestPage.locator('.dj-chip').getByText('Steel DJ · rock').waitFor()
  assert.equal(await guestPage.getByLabel('Room DJ').count(), 0)
  await guestPage.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  assert.equal(await guestPage.getByRole('button', { name: 'Request suggestion' }).count(), 0)

  // Phase 13 MU3: Spotify returns a guest in a new tab of the same browser.
  // The new tab has no tab storage; the server's held invite admits them.
  const tabContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(tabContext, 'new-tab-guest')
  const firstTab = await tabContext.newPage()
  // Sign-in navigates to Spotify's origin: keep the callback address it would
  // return to, for the second tab, instead of following it here.
  const callbackUrl = callbackFrom(firstTab)
  await firstTab.goto(`${base}/#invite=${invite}`)
  await firstTab.getByRole('button', { name: /Continue with Spotify/ }).click()
  const returnTo = await callbackUrl
  await firstTab.close()
  const secondTab = await tabContext.newPage()
  await secondTab.goto(returnTo)
  await secondTab.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  assert.equal(new URL(secondTab.url()).search, '', 'the room id is cleared from the address')
  assert.equal(await secondTab.getByRole('button', { name: 'Next ↠' }).count(), 0, 'a guest')
  const savedPhase = async (page) =>
    JSON.parse(await page.evaluate(() => sessionStorage.getItem('encore-admission'))).phase
  assert.equal(await savedPhase(secondTab), 'admitted')
  // The session ends but the membership doesn't: signing in again is an
  // ordinary sign-in that keeps the room, checked again when it opens.
  await tabContext.clearCookies({ name: 'encore_session' })
  const signInAgain = secondTab.getByRole('link', { name: /Continue with Spotify/ })
  await signInAgain.waitFor({ timeout: 8000 })
  assert.equal(await savedPhase(secondTab), 'admitted', 'the room is kept while signed out')
  await signInAgain.click()
  await secondTab.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  assert.equal(await savedPhase(secondTab), 'admitted')
  // #394: a failure from another attempt cannot evict an admitted tab.
  // The current session still has to pass the normal room access check.
  const staleReturn = base + '/?invite=failed#attempt=another-attempt'
  await secondTab.goto(staleReturn)
  await secondTab.getByRole('button', { name: /Account menu for/ }).waitFor()
  assert.equal(await savedPhase(secondTab), 'admitted', 'a stale failure keeps the room')
  await secondTab.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  assert.equal(secondTab.url(), base + '/')
  await secondTab.route('**/api/party?room=*', (route) => route.fulfill({ status: 404 }))
  await secondTab.goto(staleReturn)
  await secondTab.getByText('This invitation is invalid or has expired.').waitFor()
  assert.equal(await savedPhase(secondTab), 'invalid', 'a refused room still ends admission')
  await tabContext.close()

  // Phase 13 MU3: the server can't finish admitting the held invite (here, the
  // invitation lookup fails once). A new tab is told so, and never opens the
  // account's own room in place of the invited one.
  const failedContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(failedContext, 'failed-admission-guest')
  const failedTab = await failedContext.newPage()
  const failedReturn = callbackFrom(failedTab)
  await failedTab.goto(`${base}/#invite=${invite}`)
  await failedTab.getByRole('button', { name: /Continue with Spotify/ }).click()
  const failedCallback = await failedReturn
  await failedTab.close()
  const failedSecond = await failedContext.newPage()
  const failedOpens = []
  failedSecond.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/party' && request.method() === 'PUT')
      failedOpens.push(request.url())
  })
  failNextInvitationLookup = true
  await failedSecond.goto(failedCallback)
  await failedSecond
    .getByText('Could not open the invited room. Open your invite link again to try again.')
    .waitFor({ timeout: 5000 })
  assert.equal(await savedPhase(failedSecond), 'unavailable')
  assert.deepEqual(failedOpens, [], 'a failed admission never opens an owned room')
  await failedSecond.goto(inviteValue)
  await failedSecond.locator('.hero h1').getByText('Two Past Midnight').waitFor({ timeout: 5000 })
  assert.equal(new URL(failedSecond.url()).hash, '', 'the reopened link is cleared')
  await failedContext.close()

  await checkFailedReturn(inviteValue, false)
  await checkFailedReturn(inviteValue, true)
  await checkProviderHandover(inviteValue)
  await checkCallbackTimeout()

  // Phase 13 MU3: one sign-in start at a time. A second click while the first
  // is waiting does nothing; the first then fails and the guest tries again.
  const retryContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(retryContext, 'retry-guest')
  const retryTab = await retryContext.newPage()
  let starts = 0
  let failFirstStart = () => {}
  const firstStartHeld = new Promise((resolve) => (failFirstStart = resolve))
  await retryTab.route('**/api/auth/spotify/start', async (route) => {
    starts += 1
    if (starts > 1) return route.fallback()
    await firstStartHeld
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  })
  await retryTab.goto(`${base}/#invite=${invite}`)
  const retrySignIn = retryTab.getByRole('button', { name: /Continue with Spotify/ })
  await retrySignIn.click()
  await retrySignIn.dispatchEvent('click')
  await retryTab.waitForTimeout(300)
  assert.equal(starts, 1, 'a second click while a start is waiting sends nothing')
  failFirstStart()
  await retryTab.getByText('Could not start Spotify sign-in. Please try again.').waitFor()
  assert.equal(await savedPhase(retryTab), 'invited', 'the failed start keeps the invite')
  const retryReturn = callbackFrom(retryTab)
  await retrySignIn.click()
  assert.ok(await retryReturn, 'the retry reaches Spotify')
  assert.equal(starts, 2)
  await retryContext.close()

  // #386: an invited guest who declines at Spotify comes back invited, with
  // the sign-in button to try again.
  const declinedContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(declinedContext, 'denied-guest', 'deny')
  const declinedTab = await declinedContext.newPage()
  await declinedTab.goto(`${base}/#invite=${invite}`)
  await declinedTab.getByRole('button', { name: /Continue with Spotify/ }).click()
  await declinedTab.waitForURL(/[?&]auth=/)
  await declinedTab.getByRole('button', { name: /Continue with Spotify/ }).waitFor()
  assert.equal(await savedPhase(declinedTab), 'invited')
  await declinedContext.close()
  assert.equal(await guestPage.getByRole('button', { name: 'Next ↠' }).count(), 0)
  assert.equal(
    await guestPage.getByRole('button', { name: /Copy invite|Invite friends/ }).count(),
    0,
  )

  // MU0c: guests control their own preview playback with honest tier labels;
  // the room queue stays host-authoritative.
  await guestPage.getByRole('button', { name: '▶ Play' }).click()
  await guestPage.getByText('Playing Spotify Audio Preview Clip (30s fallback)').waitFor()
  await guestPage.getByRole('button', { name: 'Ⅱ Pause' }).click()
  await guestPage.getByRole('button', { name: '▶ Resume' }).waitFor()
  await guestPage.getByRole('button', { name: '▶ Resume' }).click()
  await guestPage.getByRole('button', { name: 'Ⅱ Pause' }).waitFor()
  await setSliderVolume(guestPage, 55)
  await guestPage.waitForTimeout(700) // let the debounced volume telemetry fire
  await guestPage.getByRole('button', { name: 'Skip' }).click()
  await guestPage
    .getByText('Skipped on your device. Only the host can change the room track.')
    .waitFor()
  await guestPage.getByRole('button', { name: '▶ Play' }).waitFor()
  // A guest can still queue a song through the API (real-track contract).
  await queueSong(guestPage, initialRoom.id, 'Red Lights', 'The Afterhours')
  await guestPage.getByText('Requested').waitFor()
  await hostPage.locator('.queue').getByText('Red Lights').waitFor()

  // A provider redirect must preserve the guest room without replaying the invitation.
  await guestPage.locator('nav').getByRole('button', { name: 'My music', exact: true }).click()
  await guestPage.getByLabel(/Share my recent listens/).check()
  await guestPage.getByRole('link', { name: 'Connect with MetaBrainz' }).click()
  await guestPage.getByText('ListenBrainz connected with AI sharing on.').waitFor()
  await guestPage.getByRole('button', { name: 'Listening room', exact: true }).click()
  await guestPage.getByRole('tab', { name: /^Coming up/ }).click() // phone layout: the queue is a tab
  await guestPage.getByRole('heading', { name: 'Coming up' }).waitFor()
  await guestPage.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  await hostPage.locator('nav').getByRole('button', { name: 'Listening room', exact: true }).click()
  await hostPage.locator('.hero h1').getByText('Two Past Midnight').waitFor()
  // Room taste sharing and "Read the room" were retired.
  assert.equal(await guestPage.getByLabel('Share my taste with room DJ').count(), 0)
  assert.equal(await hostPage.getByRole('button', { name: 'Read the room' }).count(), 0)
  // The host plays the guest's request by clicking its album cover in the queue.
  await hostPage.locator('.queue .track', { hasText: 'Red Lights' }).locator('.track-art').click()
  await hostPage.locator('.hero h1').getByText('Red Lights').waitFor()
  await hostPage.getByRole('button', { name: '■ Stop' }).waitFor()

  // Guest queues Open Highway into the room through the real-track contract.
  await queueSong(guestPage, initialRoom.id, 'Open Highway', 'The Cartographers')
  await hostPage.locator('.queue').getByText('Open Highway').waitFor()

  // Host advances from the requested Red Lights onto the playlist seed —
  // with a one-shot party/current failure injected first (issue #173, change()
  // path). Red Lights may already have a historical host skip from the earlier
  // DJ Queue transition, so compare against a baseline taken just before Next.
  const redSkipsBeforeNext = countHostSkips(await readPlaybackEvents(hostPage), 'sp-red-1')
  const playsBeforeNext = playRequests
  await failNextPartyCurrentOnce(hostPage)
  await hostPage.getByRole('button', { name: 'Next ↠' }).click()
  await hostPage.getByText('Could not update this party.').waitFor()
  await hostPage.waitForTimeout(1000) // let a wrongly fired skip POST land
  const eventsAfterFailedNext = await readPlaybackEvents(hostPage)
  assert.equal(playRequests, playsBeforeNext, 'a rejected Next must not play the requested track')
  await expectCover(hostPage, redCover)
  assert.equal(
    countHostSkips(eventsAfterFailedNext, 'sp-red-1'),
    redSkipsBeforeNext,
    'a failed Next transition must not record a host skip for the track it did not depart, got: ' +
      JSON.stringify(
        eventsAfterFailedNext.map((event) => `${event.actorClass}:${event.kind}:${event.trackId}`),
      ),
  )
  await hostPage.getByRole('button', { name: 'Next ↠' }).click()
  await hostPage.locator('.hero h1').getByText('Open Highway').waitFor()
  assert.equal(
    await hostPage.locator('.hero img.album-art').count(),
    0,
    'do not reuse the prior cover',
  )
  let eventsAfterNext = await readPlaybackEvents(hostPage)
  for (
    let attempt = 0;
    attempt < 10 && countHostSkips(eventsAfterNext, 'sp-red-1') < redSkipsBeforeNext + 1;
    attempt += 1
  ) {
    await hostPage.waitForTimeout(200)
    eventsAfterNext = await readPlaybackEvents(hostPage)
  }
  assert.equal(
    countHostSkips(eventsAfterNext, 'sp-red-1'),
    redSkipsBeforeNext + 1,
    'a successful Next transition must record exactly one additional host skip for the departed track, got: ' +
      JSON.stringify(
        eventsAfterNext.map((event) => `${event.actorClass}:${event.kind}:${event.trackId}`),
      ),
  )

  // MU0e: manipulations are recorded against the acting account with
  // server-derived actor classes; the UI never asserts its own actor class.
  const guestEvents = await readPlaybackEvents(guestPage)
  for (const kind of ['play', 'pause', 'resume', 'volume', 'skip', 'request']) {
    assert.ok(
      guestEvents.some((event) => event.kind === kind && event.actorClass === 'guest'),
      `guest telemetry must include a guest-class ${kind} event, got: ` +
        JSON.stringify(guestEvents.map((event) => `${event.actorClass}:${event.kind}`)),
    )
  }
  const hostEvents = await readPlaybackEvents(hostPage)
  for (const kind of ['play', 'pause', 'resume', 'volume', 'skip', 'accept']) {
    assert.ok(
      hostEvents.some((event) => event.kind === kind && event.actorClass === 'host'),
      `host telemetry must include a host-class ${kind} event, got: ` +
        JSON.stringify(hostEvents.map((event) => `${event.actorClass}:${event.kind}`)),
    )
  }
  // Host telemetry: each control carries its context, and the server adds
  // the room's DJ and style.
  const hostEvent = (kind, match = () => true) =>
    hostEvents.find((event) => event.kind === kind && event.actorClass === 'host' && match(event))
  const describe = (event) => JSON.stringify(event)
  const pause = hostEvent('pause')
  assert.ok(
    pause && Number.isInteger(pause.positionMs) && pause.origin === 'player' && pause.dj,
    'a host pause records where in the song it happened, got: ' + describe(pause),
  )
  const volume = hostEvent('volume')
  assert.ok(
    volume && volume.valueBefore !== null && volume.valueAfter !== null,
    'a host volume change records the level before and after, got: ' + describe(volume),
  )
  const voice = hostEvents.filter((event) => event.kind === 'voice-toggle')
  assert.deepEqual(
    voice.map((event) => [event.valueBefore, event.valueAfter]),
    [
      ['off', 'on'],
      ['on', 'off'],
    ],
    'switching the DJ voice off and on is recorded (newest first)',
  )
  const nextSkip = hostEvent(
    'skip',
    (event) => event.trackId === 'sp-red-1' && event.relatedTrackId,
  )
  assert.ok(
    nextSkip && nextSkip.origin === 'player' && nextSkip.dj,
    'Next records the song that replaced the skipped one, got: ' + describe(nextSkip),
  )

  // MU4: Interactive room chat pane UI
  // 1. Host and guest both see the live chat pane beside the player
  await hostPage.locator('.chat-pane').waitFor()
  await guestPage.getByRole('tab', { name: 'Room chat' }).click() // phone layout: chat is a tab
  await guestPage.locator('.chat-pane').waitFor()

  // 2. Host sends a greeting
  await hostPage.getByLabel('Chat message').fill('Hello room!')
  await hostPage.getByRole('button', { name: 'Send' }).click()
  await hostPage.locator('.chat-message-human').getByText('Hello room!').waitFor()
  await guestPage.locator('.chat-message-human').getByText('Hello room!').waitFor()
  await guestPage.locator('.chat-message-header').getByText('Host Account').waitFor()

  // 3. Guest uses the @Steel DJ mention affordance to address the DJ
  await guestPage.getByRole('button', { name: 'Mention @Steel DJ' }).click()
  assert.equal(await guestPage.getByLabel('Chat message').inputValue(), '@Steel DJ ')
  await guestPage.getByLabel('Chat message').fill('@Steel DJ play something smooth')
  await guestPage.getByRole('button', { name: 'Send' }).click()

  // 4. Typing indicator appears while DJ is responding
  await guestPage.getByText('Steel DJ is typing…').waitFor()

  // 5. DJ replies with action card
  await guestPage
    .locator('.chat-message-dj')
    .getByText('Smooth sounds coming right up! Check out this track.')
    .waitFor()
  await guestPage
    .locator('.chat-message-dj', { hasText: 'Smooth sounds coming right up!' })
    .locator('.dj-badge')
    .getByText('DJ')
    .waitFor()
  await hostPage
    .locator('.chat-message-dj')
    .getByText('Smooth sounds coming right up! Check out this track.')
    .waitFor()

  // 6. Suggestions live only inside the DJ's chat message: a song the reply
  // only attached still shows there as a + line, and no separate card is
  // ever drawn below it, for the host or a guest.
  await guestPage
    .locator('.chat-message-dj', { hasText: 'Smooth sounds coming right up!' })
    .last()
    .getByText('"Sun Room" – Mira Lane')
    .waitFor()
  assert.equal(await hostPage.locator('.chat-action-card').count(), 0)
  assert.equal(await guestPage.locator('.chat-action-card').count(), 0)
  assert.equal(await hostPage.getByRole('button', { name: 'Queue suggestion' }).count(), 0)
  // The suggested song is a + line in the message; the host queues it there.
  await hostPage
    .locator('.chat-message-dj', { hasText: 'Smooth sounds coming right up!' })
    .last()
    .getByRole('button', { name: 'Add Sun Room to the queue' })
    .click()
  await hostPage.locator('.queue').getByText('Sun Room').waitFor()

  // 6b. Songs in a DJ list get a + that anyone can use; albums and other
  // items do not. The guest's click adds the song as their request.
  await guestPage.getByLabel('Chat message').fill('@Steel DJ list some songs')
  await guestPage.getByRole('button', { name: 'Send' }).click()
  const djList = guestPage.locator('.chat-message-dj .dj-text ul').last()
  await djList.getByText('"Hold Fast" – Harbour Lights').waitFor()
  assert.equal(await djList.getByRole('button').count(), 1, 'only the song gets a + button')
  // The + is the song's bullet, at the start of its line.
  assert.equal(
    await djList
      .locator('li', { hasText: 'Hold Fast' })
      .evaluate((li) => li.firstElementChild?.getAttribute('aria-label')),
    'Add Hold Fast to the queue',
  )
  await hostPage
    .locator('.dj-text')
    .getByRole('button', { name: 'Add Hold Fast to the queue' })
    .waitFor()
  await djList.getByRole('button', { name: 'Add Hold Fast to the queue' }).click()
  await djList.getByRole('button', { name: 'Added Hold Fast' }).waitFor()
  await guestPage
    .locator('.message')
    .getByText('Added "Hold Fast" by Harbour Lights to Coming up.')
    .waitFor()
  await hostPage.locator('.queue').getByText('Hold Fast').waitFor()
  // (A guest's request goes ahead of DJ picks; the host removes it so the
  // rest of the journey keeps its running order.)
  const holdFast = hostPage.locator('.queue .track', { hasText: 'Hold Fast' })
  await holdFast.getByRole('button', { name: 'Remove' }).click()
  await holdFast.waitFor({ state: 'detached' })

  // 7. Socket-drop recovery: guest socket drops, reconnects, history is replayed and deduplicated
  await guestPage.evaluate(() => {
    window.__encoreChatClose?.()
  })
  // After socket drop, guest reconnects and history survives without duplicates
  await guestPage
    .locator('.chat-message-dj')
    .getByText('Smooth sounds coming right up! Check out this track.')
    .waitFor()
  const humanMsgCount = await guestPage
    .locator('.chat-message-human')
    .getByText('Hello room!')
    .count()
  assert.equal(humanMsgCount, 1, 'replayed history must be deduplicated by id')

  // Guest can send another message after recovery
  await guestPage.getByLabel('Chat message').fill('Reconnected and ready!')
  await guestPage.getByRole('button', { name: 'Send' }).click()
  await hostPage.locator('.chat-message-human').getByText('Reconnected and ready!').waitFor()

  // While the DJ searches for a song to top up the queue, the host sees a
  // "looking for more music" row at the end of Coming up; it goes once the
  // search is answered. Guests never see it.
  let releaseSearch
  const searchHeld = new Promise((resolve) => (releaseSearch = resolve))
  const rotationUrl = /\/api\/party\/rotation(\?|$)/
  await hostPage.route(rotationUrl, async (route) => {
    await searchHeld
    await route.continue()
  })
  const searchingRow = hostPage.locator('.queue .track.dj-searching')
  await searchingRow.waitFor({ timeout: 8000 })
  // It says how many more songs fill the queue (five by default).
  const queuedSongs = await hostPage.locator('.queue .track:not(.dj-searching)').count()
  const wanted = 5 - queuedSongs
  await searchingRow
    .getByText(`Steel DJ is looking for ${wanted} more ${wanted === 1 ? 'song' : 'songs'}`)
    .waitFor()
  assert.equal(
    await hostPage.locator('.queue .track').last().getAttribute('class'),
    'track dj-searching',
    'the searching row is the last row in the queue',
  )
  await searchingRow.getByText('rock', { exact: true }).waitFor()
  assert.equal(await searchingRow.getByRole('button').count(), 0, 'the row has no song controls')
  assert.equal(await guestPage.locator('.dj-searching').count(), 0, 'guests never see it')
  await hostPage.unroute(rotationUrl)
  releaseSearch()
  await searchingRow.waitFor({ state: 'detached', timeout: 5000 })

  // When Spotify rate-limits the app, the status bar counts down to the end
  // (updated every 5 seconds) until it passes, then clears.
  await hostPage.route(
    rotationUrl,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Spotify is busy.', retryAfterMs: 9000 }),
      }),
    { times: 1 },
  )
  const countdown = hostPage
    .locator('.message')
    .getByText(
      /^Spotify is rate limited until \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}: \d+s until the rate limit ends\.$/,
    )
  await countdown.waitFor({ timeout: 10000 })
  const first = await countdown.innerText()
  await hostPage.waitForFunction(
    (text) => document.querySelector('.message')?.textContent !== text,
    first,
    { timeout: 7000 },
  )
  await countdown.waitFor({ state: 'detached', timeout: 12000 })

  // A queued listener request takes precedence. After natural completion the
  // next DJ pick should already be queued while the new song is still playing.
  rotationAvailable = true
  const playsBeforeFinish = playRequests
  await hostPage.evaluate(async () => {
    const player = window.__encorePlayer
    const state = {
      duration: 205000,
      track_window: { current_track: { uri: 'spotify:track:sp-road-1' } },
    }
    // A seek back to zero mid-song is not the end. (A pause at zero within a
    // second of the predicted end is: PR #280's rule, which real Spotify needs.)
    player.emit('player_state_changed', { ...state, paused: false, position: 150000 })
    player.emit('player_state_changed', { ...state, paused: true, position: 0 })
    const start = performance.now()
    for (const position of [202500, 203300, 204100, 204900]) {
      await new Promise((resolve) =>
        setTimeout(resolve, start + position - 202500 - performance.now()),
      )
      player.state = { ...state, paused: false, position }
      player.emit('player_state_changed', player.state)
      // The SDK briefly reports null while the device is unavailable. Those
      // updates are not evidence and must not discard the progress so far.
      player.emit('player_state_changed', null)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'Open Highway')
  assert.equal(playRequests, playsBeforeFinish, 'a mid-song reset must not advance playback')
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.state = { ...player.state, paused: true, position: 0 }
    player.emit('player_state_changed', player.state)
  })
  await hostPage.locator('.hero h1').getByText('Sun Room').waitFor({ timeout: 5000 })
  await hostPage.locator('.queue .track').getByText('Continuity').waitFor({ timeout: 5000 })
  // Spotify can still report the old paused track after the next play request.
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.polls = 0
    player.emit('player_state_changed', player.state)
  })
  await hostPage.waitForFunction(() => window.__encorePlayer.polls >= 2, null, { timeout: 5000 })
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'Sun Room', 'ignore late SDK resets')
  await guestPage.locator('.hero h1').getByText('Sun Room').waitFor()
  assert.equal(
    playRequests,
    playsBeforeFinish + 1,
    'advance exactly once after the confirmed finish',
  )
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.state = {
      duration: 180000,
      position: 100,
      paused: false,
      track_window: { current_track: { uri: 'spotify:track:continuity' } },
    }
    player.emit('player_state_changed', player.state)
  })
  await hostPage.locator('.hero h1').getByText('Continuity').waitFor({ timeout: 5000 })
  assert.equal(
    playRequests,
    playsBeforeFinish + 1,
    'never restart a queued song Spotify already started',
  )
  await queueSong(hostPage, initialRoom.id, 'Red Lights', 'The Afterhours')
  await hostPage.locator('.queue .track').getByText('Red Lights').waitFor()
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.state = {
      duration: 210000,
      position: 100,
      paused: false,
      track_window: { current_track: { uri: 'spotify:track:sp-red-1' } },
    }
    player.emit('player_state_changed', player.state)
  })
  await hostPage.locator('.hero h1').getByText('Red Lights').waitFor({ timeout: 5000 })
  await expectCover(hostPage, redCover)
  assert.equal(playRequests, playsBeforeFinish + 1, 'the handover stays armed for the next track')
  // Mute on the now-playing card mutes the song playing and moves on to the
  // next song in Coming up.
  await queueSong(hostPage, initialRoom.id, 'Open Highway', 'The Cartographers')
  await hostPage.locator('.queue .track').first().getByText('Open Highway').waitFor()
  const muteButton = hostPage
    .locator('.hero .controls')
    .getByRole('button', { name: 'Mute', exact: true })
  assert.equal(await muteButton.getAttribute('class'), 'next', 'Mute is styled like Next')
  assert.equal(
    await guestPage
      .locator('.hero .controls')
      .getByRole('button', { name: 'Mute', exact: true })
      .count(),
    0,
  )
  await muteButton.click()
  await hostPage
    .locator('.message')
    .getByText("Muted Red Lights. The DJ won't pick it again.")
    .waitFor()
  await hostPage.locator('.hero h1').getByText('Open Highway').waitFor({ timeout: 5000 })
  const mutedNow = await hostPage.evaluate(() =>
    fetch('/api/library/muted').then((response) => response.json()),
  )
  assert.ok(
    mutedNow.muted.some((song) => song.trackId === 'sp-red-1'),
    'Red Lights is on the mute list',
  )
  // Unmute it again so the rest of the journey is unaffected.
  await hostPage.evaluate(() => fetch('/api/library/muted/sp-red-1', { method: 'DELETE' }))
  const namedContext = await browser.newContext({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'reduce',
  })
  const named = await namedContext.newPage()
  const oauth = []
  named.on('request', (r) => {
    if (r.url().includes('/auth/spotify') || r.url().includes('/spotify/player-token'))
      oauth.push(r.url())
  })
  await named.goto(inviteValue)
  const field = named.getByLabel('Display name')
  await field.waitFor({ timeout: 5000 })
  await field.fill('Host')
  await field.press('Enter')
  await named.getByText(/Use a name/).waitFor({ timeout: 3000 })
  assert.equal(await field.evaluate((input) => document.activeElement === input), true)
  assert.equal(await field.evaluate((input) => getComputedStyle(input).outlineStyle), 'solid')
  await field.fill('Alex')
  await field.press('Enter')
  await named.getByRole('button', { name: 'Leave party' }).waitFor()
  await named.getByLabel('Chat message').fill('G1 hello')
  await named.getByRole('button', { name: 'Send' }).click()
  await hostPage.getByText('G1 hello', { exact: true }).waitFor()
  await named.reload()
  await named.getByText('G1 hello', { exact: true }).waitFor()
  await hostPage.getByLabel('Chat message').fill('Welcome Alex')
  await hostPage.getByRole('button', { name: 'Send', exact: true }).click()
  await named.getByText('Welcome Alex', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await named.locator('.controls, .account-actions, .room-tabs').count(), 0)
  assert.equal(await named.getByRole('button', { name: 'Invite friends' }).count(), 0)
  assert.equal(await named.getByText('Hello room!', { exact: true }).count(), 0)
  await named.getByRole('button', { name: /Mention @/ }).click()
  await named.getByLabel('Chat message').pressSequentially('play You Suffer Pt. 2 by Napalm Death')
  await named.getByRole('button', { name: 'Send' }).click()
  const offer = named.getByRole('button', { name: 'Add You Suffer Pt. 2 to the queue' })
  await offer.waitFor({ timeout: 5000 })
  await named.reload()
  await offer.click({ timeout: 5000 })
  await named.getByText(/Added .* to Coming up/).waitFor()
  const requested = hostPage.locator('.queue .track').filter({ hasText: /You Suffer Pt\. 2/ })
  await requested.waitFor({ timeout: 6000 })
  assert.equal(await requested.count(), 1)
  assert.match(await requested.innerText(), /Alex · Guest/)
  for (const width of [320, 1280]) {
    await named.setViewportSize({ width, height: 800 })
    assert.ok(await named.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const another = await namedContext.newPage()
  await another.routeWebSocket('**/chat?*', (ws) =>
    ws.onMessage(() =>
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'rate_limited',
          message: 'Too many chat frames; slow down',
        }),
      ),
    ),
  )
  await another.goto(inviteValue)
  await another.getByLabel('Display name').fill('Alex')
  await another.getByRole('button', { name: 'Join as guest' }).click()
  await another.getByLabel('Chat message').waitFor()
  assert.equal(await another.getByText('Welcome Alex', { exact: true }).count(), 0)
  const draft = another.getByLabel('Chat message')
  await draft.fill('Please keep this draft')
  await another.getByRole('button', { name: 'Send' }).click()
  await another.getByText(/wait a minute/i).waitFor({ timeout: 3000 })
  assert.equal(await draft.inputValue(), 'Please keep this draft')
  await draft.fill('')
  await another.getByRole('button', { name: 'Leave party' }).click()
  await another.getByRole('link', { name: 'Continue with Spotify' }).waitFor()
  assert.equal(await another.locator('.chat-pane').count(), 0)
  await another.close()
  await named.reload()
  await named.getByText('Welcome Alex', { exact: true }).waitFor({ timeout: 5000 })
  assert.deepEqual(oauth, [])
  const revoked = await hostPage.evaluate(async (id) => {
    const response = await fetch(`/api/party/invitations?room=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    return response.status
  }, initialRoom.id)
  assert.equal(revoked, 200)
  await named.getByText('This invitation is invalid or has expired.').waitFor({ timeout: 6500 })
  assert.equal(await named.locator('.chat-pane').count(), 0)
  await namedContext.close()
  await guestPage.getByText('This invitation is invalid or has expired.').waitFor({ timeout: 6000 })
  assert.equal(await guestPage.locator('.chat-pane').count(), 0)
  assert.equal(
    JSON.parse(await guestPage.evaluate(() => sessionStorage.getItem('encore-admission'))).phase,
    'invalid',
    'losing access is saved, so a reload shows the message too',
  )
  assert.deepEqual(guestOpens, [], 'revocation must not switch the guest to an owned room')

  // Without an opener, Play follows the queue but only the host can start it.
  // The DJ now tops up any open room, so the mock DJ has nothing to offer here:
  // these steps check the host's own queue.
  rotationAvailable = false
  // Custom DJ deletion coverage, now with a live room hosted by Steel DJ.
  // (It comes after the top-up steps: a deleted DJ has no genre to pick in.)
  await hostPage.locator('nav').getByRole('button', { name: 'My DJs', exact: true }).click()
  await djCard('Steel DJ').getByRole('button', { name: 'Delete' }).click()
  await hostPage.getByText('DJ deleted.').waitFor()
  await hostPage.getByText(/2 \/ 20 DJ slots used/).waitFor()
  await hostPage.locator('nav').getByRole('button', { name: 'Listening room', exact: true }).click()
  // Open Highway plays since Mute skipped Red Lights.
  await hostPage.locator('.hero h1').getByText('Open Highway').waitFor()

  await hostPage.getByRole('button', { name: 'End party' }).click()
  const freshOpened = hostPage.waitForResponse(
    (res) => res.request().method() === 'PUT' && res.url() === `${base}/api/party`,
  )
  await hostPage.getByRole('button', { name: 'Open my room' }).click()
  const freshRoom = await (await freshOpened).json()
  const playsBeforeQueue = playRequests
  const queued = hostPage.locator('.queue .track')
  await queueSong(hostPage, freshRoom.id, 'Two Past Midnight', 'The Afterhours')
  await expectCover(hostPage, nightCover)
  await queued.getByRole('button', { name: 'Remove' }).click()
  await queued.waitFor({ state: 'detached' })
  assert.ok(await hostPlay.isEnabled(), 'an empty room lets the DJ choose the opener')
  assert.equal(await hostPage.locator('.hero img.album-art').count(), 0)

  for (const [title, artist] of [
    ['Sun Room', 'Mira Lane'],
    ['Red Lights', 'The Afterhours'],
  ]) {
    await queueSong(hostPage, freshRoom.id, title, artist)
    await queued.getByText(title).waitFor()
  }
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'Sun Room')
  const move = hostPage.waitForResponse('**/api/party/requests/sp-red-1/move*')
  await queued.last().dragTo(queued.first())
  const reordered = await (await move).json()
  assert.equal(reordered.currentTrack, null)
  await hostPage.getByText('Moved Red Lights.').waitFor()
  // Messages appear in the status bar for at most five seconds, and the bar
  // keeps its height when empty, so nothing on the page moves.
  const statusBar = hostPage.locator('.message')
  const barHeight = (await statusBar.boundingBox()).height
  await hostPage.waitForFunction(
    () => document.querySelector('.message')?.textContent === '',
    null,
    { timeout: 6500 },
  )
  assert.equal((await statusBar.boundingBox()).height, barHeight)

  // Queue mute buttons: a tooltip on hover; muting adds to the host's private
  // list (shown on My music) and never removes a person's own request.
  const sunRow = queued.filter({ hasText: 'Sun Room' })
  const muteArtistButton = sunRow.getByRole('button', { name: 'Mute Mira Lane' })
  await muteArtistButton.hover()
  await hostPage.waitForFunction(() => {
    const button = document.querySelector('.queue .icon-btn:hover')
    return button && getComputedStyle(button, '::after').opacity === '1'
  })
  assert.equal(
    await muteArtistButton.evaluate((el) => getComputedStyle(el, '::after').content),
    '"Mute artist"',
  )
  await muteArtistButton.click()
  await hostPage.getByText("Muted Mira Lane. The DJ won't pick their songs again.").waitFor()
  assert.equal(await sunRow.count(), 1, "the host's own request stays queued")
  await hostPage.locator('nav').getByRole('button', { name: 'My music' }).click()
  const mutedCard = hostPage.locator('.muted-card')
  await mutedCard.getByText('Mira Lane').waitFor()
  const unmuteMira = mutedCard.getByRole('button', { name: 'Unmute Mira Lane' })
  assert.equal(
    await unmuteMira.evaluate((el) => getComputedStyle(el, '::after').content),
    '"Unmute"',
  )
  assert.equal(await mutedCard.locator('.track').count(), 1, 'one row per muted artist or song')
  await unmuteMira.click()
  await hostPage.getByText('Unmuted Mira Lane.').waitFor()
  await mutedCard.getByText(/^Nothing muted\./).waitFor()
  await hostPage.locator('nav').getByRole('button', { name: 'Listening room', exact: true }).click()
  await queued.filter({ hasText: 'Sun Room' }).waitFor()

  // Like: a thumbs up between Remove and Play now in Coming up, and beside Mute
  // on the player. An outline until liked, then filled; every click is
  // recorded with the song, the DJ and the time.
  const likeSun = sunRow.getByRole('button', { name: 'Like Sun Room' })
  assert.deepEqual(
    (
      await sunRow
        .locator('.track-actions .icon-btn')
        .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')))
    ).slice(-3),
    ['Remove', 'Like Sun Room', 'Play now'],
  )
  const thumbFill = (button) => button.locator('svg').evaluate((el) => getComputedStyle(el).fill)
  assert.equal(await likeSun.getAttribute('aria-pressed'), 'false')
  assert.equal(await thumbFill(likeSun), 'none', 'an outline before it is liked')
  await likeSun.click()
  await hostPage.waitForFunction(
    () =>
      document
        .querySelector('.queue [aria-label="Like Sun Room"]')
        ?.getAttribute('aria-pressed') === 'true',
  )
  assert.notEqual(await thumbFill(likeSun), 'none', 'filled once liked')
  const likeEvents = () =>
    hostPage.evaluate(() => fetch('/api/library/like-events').then((response) => response.json()))
  const [queueLike] = (await likeEvents()).events
  assert.deepEqual(
    [queueLike.action, queueLike.source, queueLike.trackId, queueLike.title, queueLike.artist],
    ['like', 'queue', 'sp-sun-1', 'Sun Room', 'Mira Lane'],
  )
  assert.ok(queueLike.dj && queueLike.createdAt, 'the DJ and the time are recorded')
  // On the player, the thumb comes straight after Mute and shows the same like.
  const controls = await hostPage
    .locator('.hero .controls > *')
    .evaluateAll((items) =>
      items.map((el) => el.getAttribute('aria-label') ?? el.textContent.trim()),
    )
  const muteAt = controls.indexOf('Mute')
  assert.match(controls[muteAt + 1], /^Like /, 'the thumbs up sits beside Mute')
  const playerLike = hostPage.locator('.hero .controls .icon-btn.like')
  const playerTitle = await hostPage.locator('.hero h1').innerText()
  if (playerTitle === 'Sun Room') {
    assert.equal(await playerLike.getAttribute('aria-pressed'), 'true')
  }
  await playerLike.click()
  await hostPage.waitForFunction(async () => {
    const { events } = await fetch('/api/library/like-events').then((r) => r.json())
    return events[0]?.source === 'player'
  })
  const [playerEvent] = (await likeEvents()).events
  assert.equal(playerEvent.title, playerTitle)
  // Clear the like history again; nothing later depends on it.
  await hostPage.evaluate(() => fetch('/api/library/like-events', { method: 'DELETE' }))
  await expectCover(hostPage, redCover)
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'Red Lights')
  assert.equal(
    await hostPage.locator('.hero .spotify-resolved-badge a').getAttribute('href'),
    'https://open.spotify.com/track/sp-red-1',
  )
  await hostPage.getByRole('button', { name: /Invite friends/ }).click()
  const waitingGuest = await guestContext.newPage()
  await waitingGuest.goto(await inviteFromStatus(hostPage))
  await waitingGuest.getByRole('tab', { name: /^Coming up/ }).click() // phone layout
  await waitingGuest.locator('.queue .track').getByText('Red Lights').waitFor()
  assert.ok(await waitingGuest.getByRole('button', { name: '▶ Play' }).isDisabled())
  await waitingGuest.close()

  const selectionUrl = `${base}/api/party/current?room=${reordered.id}`
  const eventsBeforePlay = await readPlaybackEvents(hostPage)
  await hostPage.route(
    selectionUrl,
    (route) => route.fulfill({ status: 409, json: { error: 'Queue revision conflict' } }),
    { times: 1 },
  )
  await hostPlay.click()
  await hostPage.getByText('Could not update this party.').waitFor()
  assert.equal(playRequests, playsBeforeQueue, 'a rejected selection must not start audio')
  assert.deepEqual(await readPlaybackEvents(hostPage), eventsBeforePlay)
  assert.equal(await queued.count(), 2)

  const selected = hostPage.waitForResponse(selectionUrl)
  const started = hostPage.waitForRequest(`${base}/api/spotify/play`)
  await hostPlay.click()
  const selection = await selected
  assert.equal(selection.request().postDataJSON().revision, reordered.revision)
  const playingRoom = await selection.json()
  assert.equal(playingRoom.current, 'sp-red-1')
  assert.deepEqual(playingRoom.requests, ['sp-sun-1'])
  assert.equal((await started).postDataJSON().uri, 'spotify:track:sp-red-1')
  await hostPage.getByRole('button', { name: 'Ⅱ Pause' }).waitFor()
  assert.equal(playRequests, playsBeforeQueue + 1)
  assert.equal(await hostPage.locator('.hero h1').innerText(), 'Red Lights')
  assert.deepEqual(
    (await readPlaybackEvents(hostPage))
      .filter((event) => event.roomId === reordered.id && ['play', 'skip'].includes(event.kind))
      .map((event) => [event.kind, event.trackId]),
    [['play', 'sp-red-1']],
  )

  // When a song ends, Spotify usually autoplays an unrelated track. The room
  // must still advance to its next request instead of leaving autoplay running.
  const playsBeforeAutoplay = playRequests
  const advanced = hostPage.waitForRequest(`${base}/api/spotify/play`)
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.state = {
      duration: 200000,
      position: 1500,
      paused: false,
      track_window: {
        current_track: { uri: 'spotify:track:spotify-autoplay' },
        previous_tracks: [{ uri: 'spotify:track:sp-red-1' }],
      },
    }
    player.emit('player_state_changed', player.state)
  })
  assert.equal((await advanced).postDataJSON().uri, 'spotify:track:sp-sun-1')
  await hostPage.locator('.hero h1').getByText('Sun Room').waitFor({ timeout: 5000 })
  assert.equal(playRequests, playsBeforeAutoplay + 1, 'advance once past Spotify autoplay')

  // Auto-advance through real short songs played in real time: Napalm Death's
  // "You Suffer" (4.9 s) then "You Suffer Pt. 2" (14.2 s). No hand-placed
  // events: the mock SDK's position advances with the clock, Spotify pauses at
  // zero at the end, and the page's own polling must detect each finish.
  const youSuffer = 'spotify:track:5oD2Z1OOx1Tmcu2mc9sLY2'
  const youSufferPt2 = 'spotify:track:1TrG6RABvqwSCtBOltsQ7p'
  rotationAvailable = false
  const upNext = hostPage.locator('.queue .track')
  // Let any in-flight DJ pick land, then empty the queue.
  await hostPage.waitForTimeout(500)
  while ((await upNext.count()) > 0) {
    const before = await upNext.count()
    await upNext.first().getByRole('button', { name: 'Remove' }).click()
    await hostPage.waitForFunction(
      (count) => document.querySelectorAll('.queue .track').length < count,
      before,
    )
  }
  for (const [index, title] of ['You Suffer', 'You Suffer Pt. 2'].entries()) {
    await queueSong(hostPage, freshRoom.id, title, 'Napalm Death')
    await hostPage.waitForFunction(
      (count) => document.querySelectorAll('.queue .track').length === count,
      index + 1,
    )
  }
  assert.match(await upNext.nth(0).innerText(), /You Suffer\s*Napalm Death/)
  assert.match(await upNext.nth(1).innerText(), /You Suffer Pt\. 2/)
  const playsBeforeShortSongs = playRequests
  rotationPool = true
  // The DJ's next comment is due: it is prepared while "You Suffer" plays.
  setConfigForTesting({ dj: { commentaryIntervalMs: 1 }, cache: noCache })
  const clipRequest = hostPage.waitForRequest(
    (request) => /\/api\/party\/dj\/announcements\/[\w-]+\/audio/.test(request.url()),
    { timeout: 20000 },
  )
  const guestClipRequests = []
  guestPage.on('request', (request) => {
    if (request.url().includes('/api/party/dj/announcements/'))
      guestClipRequests.push(request.url())
  })
  const volumesBeforeVoice = await hostPage.evaluate(
    () => window.__encorePlayerCalls.volumes.length,
  )
  const playOf = (uri, timeout) =>
    hostPage.waitForRequest(
      (request) =>
        request.url() === `${base}/api/spotify/play` && request.postDataJSON()?.uri === uri,
      { timeout },
    )
  // Sun Room ends into autoplay; the room moves on to "You Suffer".
  const firstShort = playOf(youSuffer, 5000)
  await hostPage.evaluate(() => {
    const player = window.__encorePlayer
    player.live = undefined
    player.state = {
      duration: 200000,
      position: 1200,
      paused: false,
      track_window: {
        current_track: { uri: 'spotify:track:spotify-autoplay-2' },
        previous_tracks: [{ uri: 'spotify:track:sp-sun-1' }],
      },
    }
    player.emit('player_state_changed', player.state)
  })
  await firstShort
  await hostPage.locator('.hero h1').getByText('You Suffer', { exact: true }).waitFor()
  // "You Suffer" plays to its natural end with only real-Spotify-sparse
  // evidence (start and end events); the room must start Pt. 2 itself.
  const secondShort = playOf(youSufferPt2, 15000)
  await hostPage.evaluate((uri) => window.__encorePlayer.playSparse(uri, 4933), youSuffer)
  await secondShort
  await hostPage.locator('.hero h1').getByText('You Suffer Pt. 2').waitFor()

  // Pt. 2's package was ready when it started: the DJ's comment appears in
  // chat (cues removed) and only the host plays the voice clip,
  // with the music lowered while the DJ talks and restored afterwards.
  const comment = 'Here comes You Suffer Pt. 2 by Napalm Death!'
  const djSaid = (page) =>
    page.waitForFunction(
      (text) =>
        [...document.querySelectorAll('.chat-message-dj .chat-text')].some(
          (line) => line.textContent === text,
        ),
      comment,
      { timeout: 10000 },
    )
  // (The guest's invitation was revoked earlier, so only the host's chat is live here.)
  await djSaid(hostPage)
  await clipRequest
  assert.ok(
    renderedVoices.includes('[laughs] Here comes You Suffer Pt. 2 by Napalm Death!'),
    'the voice gets the cues the chat text omits',
  )
  await hostPage.waitForFunction(
    (from) => {
      const volumes = window.__encorePlayerCalls.volumes.slice(from)
      return volumes.length >= 2 && volumes.at(-1) > volumes.at(-2)
    },
    volumesBeforeVoice,
    { timeout: 10000 },
  )
  const voiceVolumes = await hostPage.evaluate(
    (from) => window.__encorePlayerCalls.volumes.slice(from),
    volumesBeforeVoice,
  )
  assert.ok(
    voiceVolumes.at(-2) <= voiceVolumes.at(-1) * 0.25 + 0.01,
    'music lowered to a quarter while the DJ talks, then restored: ' + JSON.stringify(voiceVolumes),
  )
  assert.deepEqual(guestClipRequests, [], 'guests never fetch the DJ voice')

  // While songs play, the DJ keeps queueDepth songs queued (default 5),
  // adding one pick at a time behind the host's requests and never repeating
  // a queued song.
  const queueLength = () => upNext.count()
  await hostPage.waitForFunction(
    () => document.querySelectorAll('.queue .track').length === 5,
    null,
    {
      timeout: 10000,
    },
  )
  await hostPage.waitForTimeout(1000)
  assert.equal(await queueLength(), 5, 'the DJ stops at the queue depth')
  const picks = await upNext.allInnerTexts()
  assert.equal(new Set(picks).size, 5, 'five different DJ picks')
  assert.ok(picks.every((text) => /DJ Pick/.test(text)))
  // The DJ queued songs by "Band": discovery finds the cover Band recorded.
  releaseCovers()
  // A listener's request goes ahead of every DJ pick.
  const requestStatus = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/party/requests?room=${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        track: {
          id: 'sp-red-1',
          uri: 'spotify:track:sp-red-1',
          provider: 'spotify',
          title: 'Red Lights',
          artist: 'The Afterhours',
          previewUrl: null,
          durationMs: 210000,
        },
      }),
    })
    return response.status
  }, reordered.id)
  assert.equal(requestStatus, 200, 'the guest request is accepted')
  await hostPage.waitForFunction(() => document.querySelectorAll('.queue .track').length === 6)
  assert.match(await upNext.nth(0).innerText(), /Red Lights/)
  assert.match(await upNext.nth(1).innerText(), /DJ Pick/)
  rotationPool = false

  // Pt. 2 ends and the listener's request plays next, ahead of the DJ picks.
  const redNext = playOf('spotify:track:sp-red-1', 25000)
  await hostPage.evaluate((uri) => window.__encorePlayer.playLive(uri, 14200), youSufferPt2)
  await redNext
  await hostPage.locator('.hero h1').getByText('Red Lights').waitFor()
  assert.equal(playRequests, playsBeforeShortSongs + 3, 'each song started exactly once')

  // Red Lights' comment carries the DJ's cover pick inside the message (not
  // voiced); no card is drawn under it.
  const redLightsComment = hostPage.locator('.chat-message-dj', {
    hasText: 'Here comes Red Lights by The Afterhours!',
  })
  await redLightsComment.first().waitFor({ timeout: 10000 })
  assert.equal(await redLightsComment.locator('.chat-action-card').count(), 0)
  assert.equal(await hostPage.getByText('DJ Cover Pick').count(), 0)
  // The DJ's cover pick is a + line inside the comment; the host queues it.
  const coverLine = redLightsComment.locator('li', { hasText: 'Cover Song' }).last()
  await coverLine.getByText('(a Original Band cover, 1999)').waitFor({ timeout: 10000 })
  await coverLine.getByRole('button', { name: 'Add Cover Song to the queue' }).click()
  await coverLine.getByRole('button', { name: 'Added Cover Song' }).waitFor()
  await hostPage.locator('.queue .track').getByText('Cover Song').first().waitFor()
  assert.ok(
    !renderedVoices.some((text) => text.includes('Cover Song')),
    'the cover is never voiced',
  )
  setConfigForTesting({ dj: { commentaryIntervalMs: 0 }, cache: noCache })

  // MU0b: a pre-scope-expansion session gets honest labelling and a re-consent prompt,
  // and room exit disposes the SDK device cleanly.
  const scopedContext = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await mockSpotify(scopedContext, 'scoped')
  await scopedContext.addInitScript(installMockSpotifySdk)
  await scopedContext.route('https://p.scdn.co/**', (route) => route.abort())
  const scopedPage = await scopedContext.newPage()
  await scopedPage.goto(base + '/')
  await scopedPage.getByRole('link', { name: /Continue with Spotify/ }).click()
  await scopedPage.getByRole('button', { name: 'Account menu for User scoped' }).waitFor()
  await scopedPage.getByRole('heading', { name: 'Coming up' }).waitFor()
  await queueSong(scopedPage, null, 'Red Lights', 'The Afterhours')
  await scopedPage.locator('.queue .track').getByText('Red Lights').waitFor()
  await expectCover(scopedPage, redCover)
  const playsBeforeSelection = playRequests
  await scopedPage.getByRole('button', { name: 'Next ↠' }).click()
  await scopedPage.locator('.queue .track').waitFor({ state: 'detached' })
  await scopedPage.locator('.hero h1').getByText('Red Lights').waitFor()
  assert.equal(playRequests, playsBeforeSelection, 'Next alone still selects without playing')
  await expectCover(scopedPage, redCover)
  await scopedPage.reload()
  await expectCover(scopedPage, redCover)
  await scopedPage.waitForFunction(() => window.__encorePlayerToken === 'at-scoped')
  await scopedPage.getByRole('button', { name: '▶ Play' }).click()
  // MU0c / issue #163: with preview media blocked, the UI degrades honestly
  // instead of reporting unverified playback; the re-consent offer survives.
  await scopedPage.getByText('Audio preview could not load; playback unavailable').waitFor()
  await scopedPage.getByRole('link', { name: /Update Spotify permissions/ }).waitFor()
  await scopedPage.getByRole('button', { name: 'End party' }).click()
  await scopedPage.getByText('Party closed. The link has expired.').waitFor()
  assert.equal(await scopedPage.locator('.chat-pane').count(), 0)
  assert.equal(
    await scopedPage.evaluate(() => window.__encoreDisconnected),
    true,
    'room exit must disconnect the SDK device',
  )
  await scopedPage.getByRole('button', { name: 'Open my room' }).click()
  await scopedPage.getByLabel('Chat message').waitFor()
  assert.equal(await scopedPage.locator('.hero img.album-art').count(), 0)

  // MU0b: sign-out disposes the host SDK device cleanly.
  await hostPage.getByRole('button', { name: /^Account menu for / }).click()
  await hostPage.getByRole('button', { name: 'Sign out' }).click()
  await hostPage.getByText('Signed out of Encore.').waitFor()
  assert.equal(
    await hostPage.evaluate(() => window.__encoreDisconnected),
    true,
    'sign-out must disconnect the SDK device',
  )

  const deniedContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await mockSpotify(deniedContext, 'denied', 'deny')
  const deniedPage = await deniedContext.newPage()
  await deniedPage.goto(base + '/')
  await deniedPage.getByRole('link', { name: /Continue with Spotify/ }).click()
  await deniedPage.getByText('Spotify sign-in was cancelled.').waitFor()
  const restoredLogin = deniedPage.getByRole('link', { name: /Continue with Spotify/ })
  await restoredLogin.waitFor()
  assert.equal(await restoredLogin.count(), 1)

  // Without an invitation the welcome screen offers only Spotify sign-in.
  assert.equal(
    await deniedPage.getByRole('button', { name: /demo/i }).count(),
    0,
    'the sign-in page offers no demo mode',
  )

  console.log(
    'Browser checks passed: host/guest flow with real-track room entry, listening consent, model recommendation, announcements, profile & custom DJs, SDK device playback wiring, host and guest transport controls with actor-attributed telemetry, verified guest preview clips, honest preview degradation, insufficient-scope re-consent prompt, lifecycle cleanup, denied sign-in, no demo sign-in, DJ cover suggestions, interactive room chat pane with mentions, typing indicator, action cards and socket-drop recovery',
  )
  await Promise.all([
    hostContext.close(),
    guestContext.close(),
    deniedContext.close(),
    scopedContext.close(),
  ])
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(() => resolve()))
  await new Promise((resolve) => spotifyAccounts.close(() => resolve()))
}
