import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAuth } from './auth.ts'
import { createApi } from './api.ts'
import { json } from './test-utils.ts'
import { InMemoryRoomRepository } from './repositories/room-repository.ts'
import { InMemoryRoomTrackRepository } from './repositories/room-track-repository.ts'
import { playlistsResponseSchema, roomTrackSchema } from '@encore/contracts'

const base = 'https://app.test'

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

const unexpected: Handler = async (url) => {
  throw new Error('unexpected api fetch ' + url)
}

function setup(
  options: {
    openRouter?: { apiKey: string; model: string; timeoutMs?: number }
    handler?: Handler
  } = {},
) {
  let now = 0
  let handler = options.handler ?? unexpected
  const authFetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === 'https://accounts.spotify.com/api/token') {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'authorization_code') {
        const code = body.get('code') ?? ''
        return json({ access_token: `at-${code}`, refresh_token: `rt-${code}`, expires_in: 3600 })
      }
      return json({ error: 'refresh failed' }, 400)
    }
    if (url === 'https://api.spotify.com/v1/me') {
      const token = (new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer /, '')
      const code = token.replace(/^at-/, '')
      return json({ id: `sp-${code}`, display_name: `User ${code.toUpperCase()}` })
    }
    throw new Error('unexpected auth fetch ' + url)
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'cid',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher: authFetcher,
    clock: () => now,
  })
  const apiFetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === 'https://metabrainz.org/oauth2/token') {
      const body = new URLSearchParams(String(init?.body))
      if (
        body.get('grant_type') !== 'authorization_code' ||
        body.get('client_id') !== 'mb-id' ||
        body.get('client_secret') !== 'mb-secret' ||
        !body.get('code_verifier')
      )
        return json({ error: 'invalid client' }, 400)
      return json({ access_token: 'mb-at', token_type: 'Bearer', expires_in: 3600 })
    }
    if (url === 'https://metabrainz.org/oauth2/userinfo') {
      if (new Headers(init?.headers).get('authorization') !== 'Bearer mb-at')
        return json({ error: 'unauthorised' }, 401)
      return json({ sub: 'listener' })
    }
    return handler(url, init)
  }) as typeof fetch
  const roomRepo = new InMemoryRoomRepository()
  const roomTrackRepo = new InMemoryRoomTrackRepository()
  const api = createApi(auth, {
    clock: () => now,
    fetcher: apiFetcher,
    roomRepo,
    roomTrackRepo,
    openRouter: options.openRouter,
    metaBrainz: {
      clientId: 'mb-id',
      clientSecret: 'mb-secret',
      redirectUri: base + '/api/auth/musicbrainz/callback',
    },
  })
  return {
    api,
    auth,
    roomRepo,
    roomTrackRepo,
    advance(ms: number) {
      now += ms
    },
    setHandler(next: Handler) {
      handler = next
    },
  }
}

type Stack = ReturnType<typeof setup>

const readCookie = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(name + '='))
    ?.split(';')[0]

async function signIn(stack: Stack, code: string) {
  const start = await stack.api(new Request(base + '/api/auth/spotify/start'))
  assert.equal(start.status, 302)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!
  const stateCookie = readCookie(start, 'encore_oauth_state')!
  assert.ok(stateCookie)
  const callback = await stack.api(
    new Request(
      `${base}/api/auth/spotify/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`,
      { headers: { cookie: stateCookie } },
    ),
  )
  assert.equal(callback.status, 302)
  const sessionCookie = readCookie(callback, 'encore_session')!
  assert.ok(sessionCookie)
  const info = await (
    await stack.api(new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }))
  ).json()
  assert.equal(info.authenticated, true)
  return { sessionCookie, account: info.user as { id: string; name: string } }
}

type RequestOptions = {
  method?: string
  cookie?: string
  token?: string
  hostKey?: string
  body?: unknown
}

function makeRequest(path: string, options: RequestOptions = {}) {
  const headers: Record<string, string> = {}
  if (options.cookie) headers.cookie = options.cookie
  if (options.token) headers.authorization = 'Bearer ' + options.token
  if (options.hostKey) headers['x-host-key'] = options.hostKey
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const body = options.body === undefined ? undefined : JSON.stringify(options.body)
  return new Request(base + path, { method: options.method ?? 'GET', headers, body })
}

// Resolved real-track fixtures (MU0a contract shape).
const realTrack = (overrides: Record<string, unknown> = {}) => ({
  id: 'sp-red-1',
  provider: 'spotify',
  uri: 'spotify:track:spred1',
  title: 'Red Lights',
  artist: 'The Afterhours',
  previewUrl: null,
  durationMs: 210000,
  genre: 'indie dance',
  ...overrides,
})

const sunTrack = (overrides: Record<string, unknown> = {}) =>
  realTrack({
    id: 'sp-sun-1',
    uri: 'spotify:track:spsun1',
    title: 'Sun Room',
    artist: 'Mira Lane',
    genre: 'disco',
    ...overrides,
  })

// Two playlists with display-and-seed track snapshots.
const playlistHandler: Handler = async (url) => {
  if (url.startsWith('https://api.spotify.com/v1/me/playlists')) {
    return json({
      items: [
        { id: 'pl-night', name: 'Late Night Drive' },
        { id: 'pl-morning', name: 'Morning Commute' },
      ],
    })
  }
  if (url.includes('/v1/playlists/pl-night/tracks')) {
    return json({
      items: [
        {
          track: {
            id: 'sp-low-1',
            uri: 'spotify:track:sp-low-1',
            name: 'Low Orbit',
            artists: [{ name: 'Astral Club' }],
            preview_url: 'https://p.scdn.co/mp3-preview/low',
            duration_ms: 190000,
          },
        },
      ],
    })
  }
  if (url.includes('/v1/playlists/pl-morning/tracks')) {
    return json({
      items: [
        {
          track: {
            id: 'sp-mira-1',
            uri: 'spotify:track:sp-mira-1',
            name: 'Sun Room',
            artists: [{ name: 'Mira Lane' }],
            preview_url: null,
            duration_ms: 180000,
          },
        },
      ],
    })
  }
  throw new Error('unexpected api fetch ' + url)
}

const syncPlaylists = (stack: Stack, cookie: string) =>
  stack.api(
    makeRequest('/api/library/spotify/playlists/sync', { method: 'POST', cookie, body: {} }),
  )

const browsePlaylists = (stack: Stack, cookie: string) =>
  stack.api(makeRequest('/api/library/playlists', { cookie }))

async function connectListenBrainz(stack: Stack, cookie: string) {
  const start = await stack.api(makeRequest('/api/auth/musicbrainz/start?share=1', { cookie }))
  assert.equal(start.status, 302)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!
  const stateCookie = readCookie(start, 'encore_mb_state')!
  const callback = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${encodeURIComponent(state)}&code=good`, {
      cookie: cookie + '; ' + stateCookie,
    }),
  )
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/?view=listening&listenbrainz=connected')
}

test('playlist sync persists provider snapshots and browse returns display-only data', async () => {
  const stack = setup({ handler: playlistHandler })
  const owner = await signIn(stack, 'playlist-user')

  const sync = await syncPlaylists(stack, owner.sessionCookie)
  assert.equal(sync.status, 200)
  assert.deepEqual(await sync.json(), { synced: 2 })

  const browse = await browsePlaylists(stack, owner.sessionCookie)
  assert.equal(browse.status, 200)
  const data = playlistsResponseSchema.parse(await browse.json())
  assert.equal(data.provider, 'spotify')
  assert.equal(data.usage, 'display_only')
  assert.deepEqual(
    data.playlists.map((playlist) => playlist.name),
    ['Late Night Drive', 'Morning Commute'],
  )
  // Data minimisation: persistence metadata (account, position, provider IDs)
  // never leaks through the strict browse contract.
  const track = data.playlists[0].tracks[0]
  assert.deepEqual(Object.keys(track).sort(), [
    'artist',
    'durationMs',
    'id',
    'previewUrl',
    'title',
    'uri',
  ])
  assert.deepEqual(track, {
    id: 'sp-low-1',
    uri: 'spotify:track:sp-low-1',
    title: 'Low Orbit',
    artist: 'Astral Club',
    previewUrl: 'https://p.scdn.co/mp3-preview/low',
    durationMs: 190000,
  })

  // Re-sync replaces the account snapshot wholesale; stale playlists are gone.
  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.spotify.com/v1/me/playlists'))
      return json({ items: [{ id: 'pl-night', name: 'Renamed Drive' }] })
    if (url.includes('/v1/playlists/pl-night/tracks')) return json({ items: [] })
    throw new Error('unexpected api fetch ' + url)
  })
  const resync = await syncPlaylists(stack, owner.sessionCookie)
  assert.deepEqual(await resync.json(), { synced: 1 })
  const refreshed = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, owner.sessionCookie)).json(),
  )
  assert.equal(refreshed.playlists.length, 1)
  assert.equal(refreshed.playlists[0].name, 'Renamed Drive')
  assert.deepEqual(refreshed.playlists[0].tracks, [])
})

test('playlist endpoints require an authenticated session', async () => {
  const stack = setup({ handler: playlistHandler })

  // Negative authorisation: signed-out callers are rejected on every surface.
  const browse = await browsePlaylists(stack, '')
  assert.equal(browse.status, 401)
  const sync = await stack.api(
    makeRequest('/api/library/spotify/playlists/sync', { method: 'POST', body: {} }),
  )
  assert.equal(sync.status, 401)
  const deleteAll = await stack.api(makeRequest('/api/library/playlists', { method: 'DELETE' }))
  assert.equal(deleteAll.status, 401)
  const deleteOne = await stack.api(
    makeRequest('/api/library/playlists/pl-night', { method: 'DELETE' }),
  )
  assert.equal(deleteOne.status, 401)
})

test('playlist reads and deletes are account-scoped (scope-leak)', async () => {
  const stack = setup({ handler: playlistHandler })
  const owner = await signIn(stack, 'playlist-owner')
  const stranger = await signIn(stack, 'playlist-stranger')

  assert.equal((await syncPlaylists(stack, owner.sessionCookie)).status, 200)

  // Another account never reads the owner's synced playlists.
  const strangerBrowse = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, stranger.sessionCookie)).json(),
  )
  assert.deepEqual(strangerBrowse.playlists, [])

  // Another account never deletes the owner's playlists, singly or wholesale.
  const strangerDeleteOne = await stack.api(
    makeRequest('/api/library/playlists/pl-night', {
      method: 'DELETE',
      cookie: stranger.sessionCookie,
    }),
  )
  assert.equal(strangerDeleteOne.status, 404)
  const strangerDeleteAll = await stack.api(
    makeRequest('/api/library/playlists', { method: 'DELETE', cookie: stranger.sessionCookie }),
  )
  assert.deepEqual(await strangerDeleteAll.json(), { deleted: 0 })

  // The owner's own deletion controls work and only touch their data.
  const deleteOne = await stack.api(
    makeRequest('/api/library/playlists/pl-night', {
      method: 'DELETE',
      cookie: owner.sessionCookie,
    }),
  )
  assert.deepEqual(await deleteOne.json(), { deleted: true })
  const afterOne = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, owner.sessionCookie)).json(),
  )
  assert.deepEqual(
    afterOne.playlists.map((playlist) => playlist.name),
    ['Morning Commute'],
  )
  const deleteAll = await stack.api(
    makeRequest('/api/library/playlists', { method: 'DELETE', cookie: owner.sessionCookie }),
  )
  assert.deepEqual(await deleteAll.json(), { deleted: 1 })
  const afterAll = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, owner.sessionCookie)).json(),
  )
  assert.deepEqual(afterAll.playlists, [])
})

test('playlist sync maps insufficient scope to a re-consent 403 and upstream failures to 502', async () => {
  // MU0b re-consent integration: sessions created before the playlist scope
  // expansion get an honest 403 that the UI turns into a re-consent prompt.
  const scoped = setup({
    handler: async () => json({ error: { message: 'Insufficient client scope' } }, 403),
  })
  const owner = await signIn(scoped, 'scoped-user')
  const scopedSync = await syncPlaylists(scoped, owner.sessionCookie)
  assert.equal(scopedSync.status, 403)
  assert.match((await scopedSync.json()).error, /playlist/i)

  const failing = setup({ handler: async () => json({ error: 'provider' }, 500) })
  const failingOwner = await signIn(failing, 'failing-user')
  const failedSync = await syncPlaylists(failing, failingOwner.sessionCookie)
  assert.equal(failedSync.status, 502)
  assert.match((await failedSync.json()).error, /playlists/i)
})

test('playlist tracks seed rooms and queues through the real-track contract with attribution', async () => {
  const stack = setup({ handler: playlistHandler })
  const owner = await signIn(stack, 'seed-user')
  assert.equal((await syncPlaylists(stack, owner.sessionCookie)).status, 200)
  const data = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, owner.sessionCookie)).json(),
  )

  // Seeding maps a browsed playlist track into the MU0a room-track contract.
  const opener = data.playlists[0].tracks[0]
  const seededOpener = {
    id: opener.id,
    provider: 'spotify' as const,
    uri: opener.uri,
    title: opener.title,
    artist: opener.artist,
    previewUrl: opener.previewUrl ?? null,
    ...(opener.durationMs === undefined ? {} : { durationMs: opener.durationMs }),
  }
  assert.equal(roomTrackSchema.safeParse(seededOpener).success, true)

  const created = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: owner.sessionCookie,
      body: { dj: 'Rusty', current: seededOpener },
    }),
  )
  assert.equal(created.status, 201)
  const keys = (await created.json()) as { guest: string; host: string }

  const state = await stack.api(makeRequest('/api/party', { cookie: owner.sessionCookie }))
  assert.equal(state.status, 200)
  const party = await state.json()
  assert.equal(party.currentTrack.title, 'Low Orbit')
  assert.equal(party.currentTrack.artist, 'Astral Club')
  assert.equal(party.currentTrack.uri, 'spotify:track:sp-low-1')

  // Queue seeding flows through the same contract for a second playlist track.
  const queuedTrack = data.playlists[1].tracks[0]
  const seededQueue = {
    id: queuedTrack.id,
    provider: 'spotify' as const,
    uri: queuedTrack.uri,
    title: queuedTrack.title,
    artist: queuedTrack.artist,
    previewUrl: queuedTrack.previewUrl ?? null,
    ...(queuedTrack.durationMs === undefined ? {} : { durationMs: queuedTrack.durationMs }),
  }
  const queued = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: owner.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
      body: { track: seededQueue },
    }),
  )
  assert.equal(queued.status, 200)
  const queuedState = await queued.json()
  assert.deepEqual(queuedState.requests, ['sp-mira-1'])
  assert.equal(queuedState.requestTracks[0].title, 'Sun Room')

  // Attribution: the seeded opener is recorded as 'seed', the queued playlist
  // track as 'request' — the room-track sources stay honest.
  const rooms = await stack.roomRepo.findActiveByOwner(owner.account.id)
  assert.equal(rooms.length, 1)
  const records = await stack.roomTrackRepo.findByRoom(rooms[0].id)
  const seedRecord = records.find((record) => record.id === 'sp-low-1')
  const requestRecord = records.find((record) => record.id === 'sp-mira-1')
  assert.equal(seedRecord?.source, 'seed')
  assert.equal(requestRecord?.source, 'request')
})

test('playlist content never reaches the model in MU0d', async () => {
  let modelRequest: { url: string; init?: RequestInit } | undefined
  const outbound: string[] = []
  const stack = setup({
    openRouter: { apiKey: 'test-key', model: 'test/model' },
    handler: async (url, init) => {
      if (url.startsWith('https://api.spotify.com/v1/me/playlists')) {
        return json({ items: [{ id: 'pl-marker', name: 'ZebraQuokka Nights' }] })
      }
      if (url.includes('/v1/playlists/pl-marker/tracks')) {
        return json({
          items: [
            {
              track: {
                id: 'sp-mark-1',
                uri: 'spotify:track:sp-mark-1',
                name: 'Platinum Platypus',
                artists: [{ name: 'Quokka Sound' }],
                preview_url: null,
                duration_ms: 170000,
              },
            },
            {
              track: {
                id: 'sp-mark-2',
                uri: 'spotify:track:sp-mark-2',
                name: 'Velvet Wombat',
                artists: [{ name: 'Emu Circuit' }],
                preview_url: null,
                duration_ms: 175000,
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
                listened_at: 1710500400,
                track_metadata: { track_name: 'Sun Room', artist_name: 'Mira Lane' },
              },
              {
                listened_at: 1710500400,
                track_metadata: { track_name: 'Low Orbit', artist_name: 'Astral Club' },
              },
            ],
          },
        })
      }
      if (url.startsWith('https://api.spotify.com/v1/search')) {
        outbound.push(url)
        return json({
          tracks: {
            items: [
              {
                id: 'gen-1',
                uri: 'spotify:track:gen-1',
                name: 'Genre Song',
                artists: [{ name: 'Band' }],
                duration_ms: 200000,
              },
            ],
          },
        })
      }
      if (url === 'https://openrouter.ai/api/v1/chat/completions') {
        modelRequest = { url, init }
        return json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  trackId: 'sp-sun-1',
                  evidenceIds: ['lb-1'],
                  reason: 'Shares an artist with your recent listen.',
                }),
              },
            },
          ],
        })
      }
      throw new Error('unexpected api fetch ' + url)
    },
  })
  const owner = await signIn(stack, 'marker-owner')

  // Sync playlists carrying unique markers, then run a model recommendation
  // over a normally seeded room: no marker may appear in the model payload.
  assert.equal((await syncPlaylists(stack, owner.sessionCookie)).status, 200)
  const marked = playlistsResponseSchema.parse(
    await (await browsePlaylists(stack, owner.sessionCookie)).json(),
  )
  assert.equal(marked.playlists[0].name, 'ZebraQuokka Nights')
  assert.equal(marked.playlists[0].tracks[0].title, 'Platinum Platypus')

  const created = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: owner.sessionCookie,
      body: { dj: 'Rusty', current: realTrack() },
    }),
  )
  const keys = (await created.json()) as { guest: string; host: string }
  await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: owner.sessionCookie,
      token: keys.guest,
      body: { track: sunTrack() },
    }),
  )
  await connectListenBrainz(stack, owner.sessionCookie)

  const response = await stack.api(
    makeRequest('/api/party/recommendation', {
      method: 'POST',
      cookie: owner.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
      body: {},
    }),
  )
  assert.equal(response.status, 200)
  const recommendation = await response.json()
  assert.equal(recommendation.track.id, 'gen-1')
  // Request suggestion knows only the DJ's genre: nothing reaches the model,
  // and the genre search carries no listening or playlist data either.
  assert.equal(modelRequest, undefined, 'a suggestion never sends listening data to the model')
  assert.equal(outbound.length, 1)

  // Forbidden-surface markers: playlist names and track metadata are display-
  // and-seed only in MU0d; ingestion is MU2b scope behind the kill-switch.
  const body = decodeURIComponent(outbound.join(' '))
  assert.equal(body.includes('ZebraQuokka'), false, 'playlist names must never reach the model')
  assert.equal(
    body.includes('Platinum Platypus'),
    false,
    'playlist track metadata must never reach the model',
  )
  assert.equal(body.includes('Velvet Wombat'), false)
  assert.equal(body.includes('Quokka Sound'), false)
  assert.equal(body.includes('Emu Circuit'), false)
})
