import { createLogger, createMemorySink, type Logger } from './logging/index.ts'
import { resetSpotifyRateLimitForTesting } from './providers/rate-limit.ts'
import { test } from 'node:test'
import {
  InMemoryDjEventRepository,
  type DjEventRepository,
} from './repositories/dj-event-repository.ts'
import assert from 'node:assert/strict'
import {
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  SPOTIFY_SEARCH_MAX_LIMIT,
  presetDjs,
  type PlaybackEvent,
} from '@encore/contracts'
import { resetConfigForTesting, setConfigForTesting } from './config/index.ts'
import {
  createSongPackager,
  type AnnouncementDelivery,
  type SongPackager,
} from './dj/song-packages.ts'
import type { CoverScout } from './dj/covers.ts'
import type { DjPicker, PickRequest } from './dj/picks.ts'
import { createAuth } from './auth.ts'
import {
  createApi,
  type PlayerTokenBucket,
  type SuggestionPitch,
  type PendingRecommendation,
} from './api.ts'
import { createDb, createDbConfig, getDb, closeDb } from './db/connection.ts'
import { KnexAccountRepository, type AccountRepository } from './repositories/account-repository.ts'
import {
  KnexListeningEventRepository,
  InMemoryListeningEventRepository,
  type ListeningEventRepository,
} from './repositories/listening-event-repository.ts'
import { json } from './test-utils.ts'
import {
  InMemoryRoomRepository,
  KnexRoomRepository,
  type RoomRepository,
} from './repositories/room-repository.ts'
import { InMemoryQueueRepository } from './repositories/queue-repository.ts'

const base = 'https://app.test'

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

const unexpected: Handler = async (url) => {
  throw new Error('unexpected api fetch ' + url)
}

function setup(
  options: {
    openRouter?: { apiKey: string; model: string; timeoutMs?: number }
    handler?: Handler
    metaBrainz?: {
      clientId: string
      clientSecret: string
      redirectUri: string
      authorizeUrl?: string
      tokenUrl?: string
      userInfoUrl?: string
    }
    playerTokenBuckets?: Map<string, PlayerTokenBucket>
    listeningEventRepo?: ListeningEventRepository
    accountRepo?: AccountRepository
    packager?: SongPackager
    covers?: CoverScout
    picker?: DjPicker
    pitch?: SuggestionPitch
    logger?: Logger
    djEventRepo?: DjEventRepository
    roomRepo?: RoomRepository
    pendingRecommendations?: Map<string, PendingRecommendation>
    queueRepo?: InMemoryQueueRepository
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
    accountRepo: options.accountRepo,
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
      if (body.get('code') === 'fail') return json({ error: 'invalid code' }, 400)
      return json({ access_token: 'mb-at', token_type: 'Bearer', expires_in: 3600 })
    }
    if (url === 'https://metabrainz.org/oauth2/userinfo') {
      if (new Headers(init?.headers).get('authorization') !== 'Bearer mb-at')
        return json({ error: 'unauthorised' }, 401)
      return json({ sub: 'listener' })
    }
    return handler(url, init)
  }) as typeof fetch
  const listeningEventRepo = options.listeningEventRepo ?? new InMemoryListeningEventRepository()
  const api = createApi(auth, {
    clock: () => now,
    fetcher: apiFetcher,
    openRouter: options.openRouter,
    metaBrainz: options.metaBrainz ?? {
      clientId: 'mb-id',
      clientSecret: 'mb-secret',
      redirectUri: base + '/api/auth/musicbrainz/callback',
    },
    playerTokenBuckets: options.playerTokenBuckets,
    packager: options.packager,
    logger: options.logger,
    covers: options.covers,
    picker: options.picker,
    pitch: options.pitch,
    listeningEventRepo,
    djEventRepo: options.djEventRepo,
    roomRepo: options.roomRepo,
    queueRepo: options.queueRepo,
    pendingRecommendations: options.pendingRecommendations,
  })
  return {
    api,
    auth,
    listeningEventRepo,
    clock: () => now,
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
      {
        headers: { cookie: stateCookie },
      },
    ),
  )
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/')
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
  contentType?: string
}

function makeRequest(path: string, options: RequestOptions = {}) {
  const headers: Record<string, string> = {}
  if (options.cookie) headers.cookie = options.cookie
  if (options.token) headers.authorization = 'Bearer ' + options.token
  if (options.hostKey) headers['x-host-key'] = options.hostKey
  if (options.body !== undefined)
    headers['content-type'] = options.contentType ?? 'application/json'
  const body =
    options.body === undefined
      ? undefined
      : typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
  return new Request(base + path, { method: options.method ?? 'GET', headers, body })
}

// Resolved real-track fixtures: rooms carry playable Spotify tracks end to end (MU0a).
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

const nightTrack = (overrides: Record<string, unknown> = {}) =>
  realTrack({
    id: 'sp-night-1',
    uri: 'spotify:track:spnight1',
    title: 'Two Past Midnight',
    artist: 'Juniper Signal',
    genre: 'house',
    ...overrides,
  })

const metalTrack = (overrides: Record<string, unknown> = {}) =>
  realTrack({
    id: 'sp-metal-1',
    uri: 'spotify:track:spmetal1',
    title: 'Run to the Hills',
    artist: 'Iron Maiden',
    genre: 'heavy metal',
    ...overrides,
  })

test('origin validation enforces positive authorisation, rejects untrusted origins with 403, and allows same-origin / lenient requests', async () => {
  const stack = setup()
  const { sessionCookie } = await signIn(stack, 'origin-user')

  // Positive authorisation: matching Origin header is accepted (201)
  const allowed = await stack.api(
    new Request(base + '/api/party', {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        'content-type': 'application/json',
        origin: base,
      },
      body: JSON.stringify({ dj: 'Rusty', current: realTrack() }),
    }),
  )
  assert.equal(allowed.status, 201)

  // Negative authorisation: untrusted cross-origin Origin is rejected with 403
  const forbidden = await stack.api(
    new Request(base + '/api/party', {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        'content-type': 'application/json',
        origin: 'https://evil.attacker.com',
      },
      body: JSON.stringify({ dj: 'Rusty', current: realTrack() }),
    }),
  )
  assert.equal(forbidden.status, 403)
  assert.deepEqual(await forbidden.json(), { error: 'Untrusted request origin' })

  // Negative authorisation: untrusted cross-origin Referer is rejected with 403
  const badReferer = await stack.api(
    new Request(base + '/api/party', {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        'content-type': 'application/json',
        referer: 'https://evil.attacker.com/malicious-page',
      },
      body: JSON.stringify({ dj: 'Rusty', current: realTrack() }),
    }),
  )
  assert.equal(badReferer.status, 403)
  assert.deepEqual(await badReferer.json(), { error: 'Untrusted request origin' })

  // Untrusted Origin on logout is rejected with 403
  const badLogout = await stack.auth.handle(
    new Request(base + '/api/auth/logout', {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        origin: 'https://evil.attacker.com',
      },
    }),
  )
  assert.equal(badLogout?.status, 403)

  // Lenient / same-origin without browser Origin header succeeds
  const directCall = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: 'Rusty', current: realTrack() },
    }),
  )
  assert.equal(directCall.status, 201)
})

async function createRoom(
  stack: Stack,
  cookie: string,
  body: unknown = { dj: 'Rusty', current: realTrack() },
) {
  const response = await stack.api(makeRequest('/api/party', { method: 'POST', cookie, body }))
  assert.equal(response.status, 201)
  return (await response.json()) as { guest: string; host: string }
}

// Phase 13 MU3: a guest signs in from an invite and Spotify returns them in a
// new tab: the callback, not the page's tab storage, carries the invitation.
async function signInFromInvite(stack: Stack, code: string, invite: string) {
  const start = await stack.api(
    new Request(base + '/api/auth/spotify/start', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ invite }),
    }),
  )
  assert.equal(start.status, 200)
  const state = new URL((await start.json()).url).searchParams.get('state')!
  const callback = await stack.api(
    new Request(
      `${base}/api/auth/spotify/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`,
      { headers: { cookie: readCookie(start, 'encore_oauth_state')! } },
    ),
  )
  assert.equal(callback.status, 302)
  return {
    location: callback.headers.get('location'),
    cookie: readCookie(callback, 'encore_session')!,
  }
}

test('a guest signing in from an invite lands in the room without the page remembering it', async () => {
  const stack = setup()
  const host = await signIn(stack, 'tab-host')
  const { guest: invite } = await createRoom(stack, host.sessionCookie)
  const hostRoom = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie }))
  ).json()
  const { location, cookie } = await signInFromInvite(stack, 'tab-guest', invite)
  assert.equal(location, `/?joined=${hostRoom.id}`)
  // A fresh tab has only the session and the room id: membership opens it.
  const room = await stack.api(makeRequest(`/api/party?room=${hostRoom.id}`, { cookie }))
  assert.equal(room.status, 200)
  assert.equal((await room.json()).id, hostRoom.id)
})

test('an invite revoked while the guest is at Spotify is refused at the callback', async () => {
  const stack = setup()
  const host = await signIn(stack, 'revoke-host')
  const { guest: invite } = await createRoom(stack, host.sessionCookie)
  const hostRoom = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie }))
  ).json()
  const start = await stack.api(
    new Request(base + '/api/auth/spotify/start', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ invite }),
    }),
  )
  assert.equal(start.status, 200)
  const revoked = await stack.api(
    makeRequest('/api/party/invitations', { method: 'DELETE', cookie: host.sessionCookie }),
  )
  assert.equal(revoked.status, 200)
  const state = new URL((await start.json()).url).searchParams.get('state')!
  const callback = await stack.api(
    new Request(
      `${base}/api/auth/spotify/callback?state=${encodeURIComponent(state)}&code=revoke-guest`,
      { headers: { cookie: readCookie(start, 'encore_oauth_state')! } },
    ),
  )
  assert.equal(callback.headers.get('location'), '/?invite=invalid')
  const cookie = readCookie(callback, 'encore_session')!
  const room = await stack.api(makeRequest(`/api/party?room=${hostRoom.id}`, { cookie }))
  assert.notEqual(room.status, 200, 'no membership from a revoked invite')
})

// An older sign-in that checked its invitation before the host replaced it
// must not overwrite the membership the newer invitation recorded.
test('a late sign-in with a replaced invite cannot undo the newer admission', async () => {
  let hold: Promise<void> | null = null
  let paused: () => void = () => {}
  class HeldRoomRepository extends InMemoryRoomRepository {
    async findById(id: string) {
      const room = await super.findById(id)
      if (hold) {
        const waiting = hold
        hold = null
        paused()
        await waiting
      }
      return room
    }
  }
  const stack = setup({ roomRepo: new HeldRoomRepository() })
  const host = await signIn(stack, 'late-host')
  const { guest: first } = await createRoom(stack, host.sessionCookie)
  const hostRoom = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie }))
  ).json()
  // Sign-in A reaches the room lookup with the first invitation, then waits.
  let release: () => void = () => {}
  hold = new Promise<void>((resolve) => (release = resolve))
  const reachedLookup = new Promise<void>((resolve) => (paused = resolve))
  const late = signInFromInvite(stack, 'late-guest', first)
  await reachedLookup
  // The host replaces the invitation and the same guest joins with the new one.
  const replaced = await stack.api(
    makeRequest('/api/party/invitations', { method: 'POST', cookie: host.sessionCookie, body: {} }),
  )
  const { token: second } = await replaced.json()
  const fresh = await signInFromInvite(stack, 'late-guest', second)
  assert.equal(fresh.location, `/?joined=${hostRoom.id}`)
  release()
  await late
  const room = await stack.api(
    makeRequest(`/api/party?room=${hostRoom.id}`, { cookie: fresh.cookie }),
  )
  assert.equal(room.status, 200, 'the newer admission still lets the guest in')
})

test('a sign-in admitted after the host closed the room gets no membership', async () => {
  let hold: Promise<void> | null = null
  let paused: () => void = () => {}
  class HeldRoomRepository extends InMemoryRoomRepository {
    async findById(id: string) {
      const room = await super.findById(id)
      if (hold) {
        const waiting = hold
        hold = null
        paused()
        await waiting
      }
      return room
    }
  }
  const roomRepo = new HeldRoomRepository()
  const stack = setup({ roomRepo })
  const host = await signIn(stack, 'closing-host')
  const { guest: invite } = await createRoom(stack, host.sessionCookie)
  const hostRoom = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie }))
  ).json()
  const members = async () =>
    (await roomRepo.invitations.findMembershipsByRoom(hostRoom.id, stack.clock())).length
  const before = await members()
  let release: () => void = () => {}
  hold = new Promise<void>((resolve) => (release = resolve))
  const reachedLookup = new Promise<void>((resolve) => (paused = resolve))
  const late = signInFromInvite(stack, 'closing-guest', invite)
  await reachedLookup
  const closed = await stack.api(
    makeRequest('/api/party', { method: 'DELETE', cookie: host.sessionCookie }),
  )
  assert.equal(closed.status, 200)
  release()
  const { location } = await late
  assert.equal(location, '/?invite=invalid', 'the closed room refuses the late guest')
  assert.equal(await members(), before, 'no membership is recorded in a closed room')
})

test('expiry as the invitation lock is acquired refuses the callback without a membership write', async () => {
  const db = getDb()
  const schema = 'admission_' + Date.now()
  await db.schema.createSchema(schema)
  const isolated = createDb({ ...createDbConfig(), searchPath: [schema] })
  try {
    await isolated.migrate.latest()
    const roomRepo = new KnexRoomRepository(isolated)
    const stack = setup({ roomRepo, accountRepo: new KnexAccountRepository(isolated) })
    const { account } = await signIn(stack, 'expiry-host')
    const room = await roomRepo.create({
      ownerId: account.id,
      dj: 'Rusty',
      currentTrack: null,
      hostKey: 'host',
      guestKey: 'guest',
    })
    const token = 'e'.repeat(32)
    const expiry = 1000
    await roomRepo.invitations.createInvitation(room.id, token, expiry)
    // Advance virtual time as PostgreSQL returns the locked invitation. No
    // sleeps or wall-clock deadlines, even on a busy test runner.
    isolated.on('query-response', (_rows, { sql }) => {
      if (sql.includes('"invitations"') && sql.includes('for share')) stack.advance(expiry)
    })
    const { location } = await signInFromInvite(stack, 'expiry-guest', token)
    assert.equal(stack.clock(), expiry)
    const guests = await isolated('memberships').where({ room_id: room.id, role: 'guest' })
    assert.deepEqual(
      { location, writes: guests.length },
      { location: '/?invite=invalid', writes: 0 },
    )
  } finally {
    await isolated.destroy()
    await db.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema])
    await closeDb()
  }
})

async function beginListenBrainz(stack: Stack, cookie: string, shareForAi = true) {
  const response = await stack.api(
    makeRequest('/api/auth/musicbrainz/start?share=' + (shareForAi ? '1' : '0'), { cookie }),
  )
  assert.equal(response.status, 302)
  const location = new URL(response.headers.get('location')!)
  const state = location.searchParams.get('state')!
  const stateCookie = readCookie(response, 'encore_mb_state')!
  assert.ok(stateCookie)
  return { response, location, state, stateCookie }
}

async function completeListenBrainz(
  stack: Stack,
  cookie: string,
  options: { shareForAi?: boolean; code?: string } = {},
) {
  const began = await beginListenBrainz(stack, cookie, options.shareForAi ?? true)
  const callback = await stack.api(
    makeRequest(
      `/api/auth/musicbrainz/callback?state=${encodeURIComponent(began.state)}&code=${encodeURIComponent(options.code ?? 'good')}`,
      { cookie: cookie + '; ' + began.stateCookie },
    ),
  )
  return { began, callback }
}

async function connectListenBrainz(stack: Stack, cookie: string, shareForAi = true) {
  const { began, callback } = await completeListenBrainz(stack, cookie, { shareForAi })
  assert.equal(began.location.origin, 'https://metabrainz.org')
  assert.equal(began.location.pathname, '/oauth2/authorize')
  assert.equal(began.location.searchParams.get('client_id'), 'mb-id')
  assert.equal(began.location.searchParams.get('response_type'), 'code')
  assert.equal(began.location.searchParams.get('scope'), 'profile')
  assert.equal(began.location.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(
    began.location.searchParams.get('redirect_uri'),
    base + '/api/auth/musicbrainz/callback',
  )
  assert.match(began.location.searchParams.get('code_challenge') ?? '', /^[\w-]{43}$/)
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/?view=listening&listenbrainz=connected')
  assert.ok(callback.headers.getSetCookie().some((value) => value.startsWith('encore_mb_state=;')))
  return callback
}

test('listening history persists imported items and in-app play history with deletion controls', async () => {
  const stack = setup()
  const { sessionCookie, account: _account } = await signIn(stack, 'history-user')

  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.spotify.com/v1/me/player/recently-played')) {
      return json({
        items: [
          {
            played_at: '2026-03-15T10:00:00.000Z',
            track: { id: 'sp-hist-1', name: 'Saved Song 1', artists: [{ name: 'Saved Artist 1' }] },
          },
          {
            played_at: '2026-03-15T10:00:00.000Z',
            track: { id: 'sp-hist-2', name: 'Saved Song 2', artists: [{ name: 'Saved Artist 2' }] },
          },
        ],
      })
    }
    throw new Error('unexpected URL ' + url)
  })

  // GET spotify recent plays persists to repository
  const res = await stack.api(makeRequest('/api/listening/spotify', { cookie: sessionCookie }))
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.items.length, 2)

  // Persistent listening history can be retrieved
  const historyRes = await stack.api(
    makeRequest('/api/listening/history?provider=spotify', { cookie: sessionCookie }),
  )
  assert.equal(historyRes.status, 200)
  const historyData = await historyRes.json()
  assert.equal(historyData.items.length, 2)
  assert.equal(historyData.items[0].title, 'Saved Song 1')

  // Host starts a track, which records to track_plays
  const room = await createRoom(stack, sessionCookie, { dj: 'Rusty', current: realTrack() })
  const changeRes = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: sessionCookie,
      hostKey: room.host,
      token: room.guest,
      body: { dj: 'Rusty', current: nightTrack() },
    }),
  )
  assert.equal(changeRes.status, 200)

  // GET /api/listening/genres returns top genres
  const genreRes = await stack.api(makeRequest('/api/listening/genres', { cookie: sessionCookie }))
  assert.equal(genreRes.status, 200)
  const genreData = await genreRes.json()
  assert.ok(Array.isArray(genreData.genres))
  assert.ok(genreData.genres.length >= 1)
  assert.equal(genreData.genres[0].genre, 'house')

  // User deletion control clears imported spotify history
  const deleteHist = await stack.api(
    makeRequest('/api/listening/spotify/history', { method: 'DELETE', cookie: sessionCookie }),
  )
  assert.equal(deleteHist.status, 200)
})

test('history deletion purges durable listening_events for the account', async () => {
  const listeningEventRepo = new InMemoryListeningEventRepository()
  const stack = setup({ listeningEventRepo })
  const { sessionCookie, account } = await signIn(stack, 'events-purge')
  const other = await signIn(stack, 'events-other')

  await listeningEventRepo.recordEvent({
    accountId: account.id,
    provider: 'spotify',
    trackId: 'sp-hist-1',
    title: 'Saved Song 1',
    artist: 'Saved Artist 1',
    playedAt: new Date('2026-03-15T10:00:00.000Z'),
    eventKey: 'spotify:sp-hist-1:2026-03-15T10:00:00.000Z',
  })
  await listeningEventRepo.recordEvent({
    accountId: account.id,
    provider: 'listenbrainz',
    trackId: 'lb-1',
    title: 'Red Lights',
    artist: 'The Afterhours',
    playedAt: new Date('2026-03-15T11:00:00.000Z'),
    eventKey: 'lb:lb-1:2026-03-15T11:00:00.000Z',
  })
  await listeningEventRepo.recordEvent({
    accountId: other.account.id,
    provider: 'spotify',
    trackId: 'sp-other-1',
    title: 'Other Song',
    artist: 'Other Artist',
    playedAt: new Date('2026-03-15T12:00:00.000Z'),
    eventKey: 'spotify:sp-other-1:2026-03-15T12:00:00.000Z',
  })

  const deleteHist = await stack.api(
    makeRequest('/api/listening/spotify/history', { method: 'DELETE', cookie: sessionCookie }),
  )
  assert.equal(deleteHist.status, 200)

  assert.deepEqual(
    await listeningEventRepo.findEventsByWindow(
      account.id,
      'spotify',
      new Date('2026-03-15T00:00:00.000Z'),
      new Date('2026-03-17T00:00:00.000Z'),
    ),
    [],
  )
  assert.deepEqual(
    await listeningEventRepo.findEventsByWindow(
      account.id,
      'listenbrainz',
      new Date('2026-03-15T00:00:00.000Z'),
      new Date('2026-03-17T00:00:00.000Z'),
    ),
    [],
  )
  assert.equal(
    (
      await listeningEventRepo.findEventsByWindow(
        other.account.id,
        'spotify',
        new Date('2026-03-15T00:00:00.000Z'),
        new Date('2026-03-17T00:00:00.000Z'),
      )
    ).length,
    1,
  )
})

test('provider listening sync writes durable listening_events', async () => {
  const listeningEventRepo = new InMemoryListeningEventRepository()
  const stack = setup({ listeningEventRepo })
  const { sessionCookie, account } = await signIn(stack, 'events-sync')

  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.spotify.com/v1/me/player/recently-played')) {
      return json({
        items: [
          {
            played_at: '2026-03-15T10:00:00.000Z',
            track: {
              id: 'sp-evt-1',
              name: 'Event Song',
              artists: [{ name: 'Event Artist' }],
            },
          },
        ],
      })
    }
    if (url.startsWith('https://api.listenbrainz.org/1/user/')) {
      return json({
        payload: {
          listens: [
            {
              listened_at: 1710504000,
              track_metadata: {
                track_name: 'LB Event Song',
                artist_name: 'LB Event Artist',
              },
            },
          ],
        },
      })
    }
    throw new Error('unexpected URL ' + url)
  })

  const spotifyRes = await stack.api(
    makeRequest('/api/listening/spotify', { cookie: sessionCookie }),
  )
  assert.equal(spotifyRes.status, 200)
  const spotifyEvents = await listeningEventRepo.findEventsByWindow(
    account.id,
    'spotify',
    new Date(0),
    new Date('2099-01-01T00:00:00.000Z'),
  )
  assert.equal(spotifyEvents.length, 1)
  assert.equal(spotifyEvents[0].trackId, 'sp-evt-1')
  assert.equal(spotifyEvents[0].title, 'Event Song')
  assert.equal(spotifyEvents[0].eventKey, 'spotify:sp-evt-1:2026-03-15T10:00:00.000Z')
  assert.equal(spotifyEvents[0].playedAt, '2026-03-15T10:00:00.000Z')

  await connectListenBrainz(stack, sessionCookie)
  const lbRes = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(lbRes.status, 200)
  const lbEvents = await listeningEventRepo.findEventsByWindow(
    account.id,
    'listenbrainz',
    new Date(0),
    new Date('2099-01-01T00:00:00.000Z'),
  )
  assert.equal(lbEvents.length, 1)
  assert.equal(lbEvents[0].title, 'LB Event Song')
  assert.equal(lbEvents[0].provider, 'listenbrainz')
  assert.equal(
    lbEvents[0].eventKey,
    'listenbrainz:lb event artist:lb event song:2024-03-15T12:00:00.000Z',
  )
  assert.equal(lbEvents[0].playedAt, '2024-03-15T12:00:00.000Z')
})

test('ListenBrainz event keys stay stable across positional id reordering', async () => {
  const listeningEventRepo = new InMemoryListeningEventRepository()
  const stack = setup({ listeningEventRepo })
  const { sessionCookie, account } = await signIn(stack, 'events-lb-stable')

  // First sync: target listen alone so the provider assigns id lb-1.
  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.listenbrainz.org/1/user/')) {
      return json({
        payload: {
          listens: [
            {
              listened_at: 1710504000,
              track_metadata: {
                track_name: 'Stable Song',
                artist_name: 'Stable Artist',
              },
            },
          ],
        },
      })
    }
    throw new Error('unexpected URL ' + url)
  })

  await connectListenBrainz(stack, sessionCookie)
  const first = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(first.status, 200)
  assert.equal((await first.json()).items[0].id, 'lb-1')

  // Second sync: filler first so the same listen is assigned id lb-2.
  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.listenbrainz.org/1/user/')) {
      return json({
        payload: {
          listens: [
            {
              listened_at: 1710507600,
              track_metadata: {
                track_name: 'Filler Song',
                artist_name: 'Filler Artist',
              },
            },
            {
              listened_at: 1710504000,
              track_metadata: {
                track_name: 'Stable Song',
                artist_name: 'Stable Artist',
              },
            },
          ],
        },
      })
    }
    throw new Error('unexpected URL ' + url)
  })

  const second = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(second.status, 200)
  const secondItems = (await second.json()).items as Array<{ id: string; title: string }>
  assert.equal(secondItems.find((item) => item.title === 'Stable Song')?.id, 'lb-2')

  const lbEvents = await listeningEventRepo.findEventsByWindow(
    account.id,
    'listenbrainz',
    new Date(0),
    new Date('2099-01-01T00:00:00.000Z'),
  )
  const stableEvents = lbEvents.filter((event) => event.title === 'Stable Song')
  assert.equal(stableEvents.length, 1)
  assert.equal(
    stableEvents[0].eventKey,
    'listenbrainz:stable artist:stable song:2024-03-15T12:00:00.000Z',
  )
  assert.equal(lbEvents.length, 2)
})

test('syncing a ListenBrainz listen with long artist and title bounds event_key and persists to PostgreSQL', async () => {
  const db = getDb()
  const schemaName = 'api_lb_long_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })
  await testDb.migrate.latest()
  const accountRepo = new KnexAccountRepository(testDb)
  const listeningEventRepo = new KnexListeningEventRepository(testDb)

  try {
    const stack = setup({ accountRepo, listeningEventRepo })
    const { sessionCookie, account } = await signIn(stack, 'events-long-lb')
    await connectListenBrainz(stack, sessionCookie)

    const longArtist = 'A'.repeat(150)
    const longTitle = 'T'.repeat(150)

    stack.setHandler(async (url) => {
      if (url.startsWith('https://api.listenbrainz.org/1/user/')) {
        return json({
          payload: {
            listens: [
              {
                listened_at: 1710504000,
                track_metadata: {
                  track_name: longTitle,
                  artist_name: longArtist,
                },
              },
            ],
          },
        })
      }
      throw new Error('unexpected URL ' + url)
    })

    const response = await stack.api(
      makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
    )
    assert.equal(response.status, 200)

    const events = await listeningEventRepo.findEventsByWindow(
      account.id,
      'listenbrainz',
      new Date(0),
      new Date('2099-01-01T00:00:00.000Z'),
    )
    console.log('DEBUG EVENTS LENGTH:', events.length, 'EVENT KEY:', events[0]?.eventKey)
    assert.equal(events.length, 1)
    assert.ok(events[0].eventKey.length <= 128)
    assert.equal(events[0].eventKey.length, 77)
    assert.ok(events[0].eventKey.startsWith('listenbrainz:'))
    assert.equal(events[0].title, longTitle)
    assert.equal(events[0].artist, longArtist)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('repeat plays of the same track at distinct timestamps create distinct listening_events', async () => {
  const listeningEventRepo = new InMemoryListeningEventRepository()
  const stack = setup({ listeningEventRepo })
  const { sessionCookie, account } = await signIn(stack, 'events-repeat')

  stack.setHandler(async (url) => {
    if (url.startsWith('https://api.spotify.com/v1/me/player/recently-played')) {
      return json({
        items: [
          {
            played_at: '2026-03-15T12:00:00.000Z',
            track: {
              id: 'sp-repeat-1',
              name: 'Repeat Song',
              artists: [{ name: 'Repeat Artist' }],
            },
          },
          {
            played_at: '2026-03-15T10:00:00.000Z',
            track: {
              id: 'sp-repeat-1',
              name: 'Repeat Song',
              artists: [{ name: 'Repeat Artist' }],
            },
          },
        ],
      })
    }
    throw new Error('unexpected URL ' + url)
  })

  const spotifyRes = await stack.api(
    makeRequest('/api/listening/spotify', { cookie: sessionCookie }),
  )
  assert.equal(spotifyRes.status, 200)
  const spotifyEvents = await listeningEventRepo.findEventsByWindow(
    account.id,
    'spotify',
    new Date(0),
    new Date('2099-01-01T00:00:00.000Z'),
  )
  assert.equal(spotifyEvents.length, 2)
  assert.deepEqual(
    spotifyEvents.map((event) => event.eventKey),
    [
      'spotify:sp-repeat-1:2026-03-15T10:00:00.000Z',
      'spotify:sp-repeat-1:2026-03-15T12:00:00.000Z',
    ],
  )
})

test('party current track play writes durable listening_events', async () => {
  const listeningEventRepo = new InMemoryListeningEventRepository()
  const stack = setup({ listeningEventRepo })
  const { sessionCookie, account } = await signIn(stack, 'events-play')
  const room = await createRoom(stack, sessionCookie, { dj: 'Rusty', current: realTrack() })

  const changeRes = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: sessionCookie,
      hostKey: room.host,
      token: room.guest,
      body: { dj: 'Rusty', current: nightTrack() },
    }),
  )
  assert.equal(changeRes.status, 200)

  const events = await listeningEventRepo.findEventsByWindow(
    account.id,
    'encore',
    new Date(0),
    new Date('2099-01-01T00:00:00.000Z'),
  )
  assert.equal(events.length, 1)
  assert.equal(events[0].trackId, 'sp-night-1')
  assert.equal(events[0].title, 'Two Past Midnight')
  assert.equal(events[0].artist, 'Juniper Signal')
  assert.ok(events[0].eventKey.startsWith('encore:sp-night-1:'))
})

test('health is public and all app routes require a registered account', async () => {
  const stack = setup()
  const health = await stack.api(makeRequest('/api/health'))
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { status: 'ok' })
  const session = await stack.api(makeRequest('/api/auth/session'))
  assert.deepEqual(await session.json(), { authenticated: false, user: null })
  for (const [path, method] of [
    ['/api/programmes', 'GET'],
    ['/api/concerts', 'GET'],
    ['/api/merch', 'GET'],
    ['/api/listening/connection', 'GET'],
    ['/api/listening/spotify', 'GET'],
    ['/api/listening/listenbrainz', 'GET'],
    ['/api/auth/musicbrainz/start', 'GET'],
    ['/api/auth/musicbrainz/callback', 'GET'],
    ['/api/spotify/resolve', 'POST'],
    ['/api/spotify/play', 'POST'],
    ['/api/spotify/player-token', 'GET'],
    ['/api/party', 'POST'],
    ['/api/party', 'GET'],
  ] as const) {
    const response = await stack.api(
      makeRequest(path, {
        method,
        body: method === 'POST' ? { dj: 'Rusty', current: realTrack() } : undefined,
      }),
    )
    assert.equal(response.status, 401, `${method} ${path}`)
  }
})

test('stubs keep their contracts and the fictional programme feed is gone', async () => {
  const stack = setup()
  const { sessionCookie } = await signIn(stack, 'a')
  for (const feature of ['concerts', 'merch']) {
    const response = await stack.api(makeRequest('/api/' + feature, { cookie: sessionCookie }))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { feature, status: 'coming_soon', items: [] })
  }
  // MU0a removed the fictional catalogue: the authenticated programme feed no longer exists.
  const programmes = await stack.api(makeRequest('/api/programmes', { cookie: sessionCookie }))
  assert.equal(programmes.status, 404)
})

test('host and guest party flow tracks revisions and suppresses duplicates', async () => {
  const stack = setup()
  const owner = await signIn(stack, 'owner')
  const guest = await signIn(stack, 'guest')
  const keys = await createRoom(stack, owner.sessionCookie)
  assert.match(keys.guest, /^[\w-]{32}$/)
  assert.match(keys.host, /^[\w-]{32}$/)

  const read = await stack.api(
    makeRequest('/api/party', { cookie: guest.sessionCookie, token: keys.guest }),
  )
  assert.equal(read.status, 200)
  const readBody = await read.json()
  assert.equal(typeof readBody.id, 'string')
  assert.ok(readBody.id.length > 0)
  assert.deepEqual(
    { ...readBody, id: undefined },
    {
      id: undefined,
      current: 'sp-red-1',
      currentTrack: realTrack(),
      dj: 'Rusty',
      djGenre: 'rock',
      requests: [],
      requestTracks: [],
      revision: 1,
      queueDepth: 5,
      djVoice: false,
    },
  )

  const requested = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: keys.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal(requested.status, 200)
  const requestedBody = await requested.json()
  assert.deepEqual(requestedBody.requests, ['sp-sun-1'])
  assert.deepEqual(requestedBody.requestTracks, [sunTrack()])
  assert.equal(requestedBody.revision, 2)

  const duplicate = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: keys.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal((await duplicate.json()).revision, 2)

  const currentRequest = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: keys.guest,
      body: { track: realTrack() },
    }),
  )
  const currentRequestBody = await currentRequest.json()
  assert.equal(typeof currentRequestBody.id, 'string')
  assert.deepEqual(
    { ...currentRequestBody, id: undefined },
    {
      id: undefined,
      current: 'sp-red-1',
      currentTrack: realTrack(),
      dj: 'Rusty',
      djGenre: 'rock',
      requests: ['sp-sun-1'],
      requestTracks: [sunTrack()],
      revision: 2,
      queueDepth: 5,
      djVoice: false,
    },
  )

  const unknown = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: keys.guest,
      body: { track: 'nope' },
    }),
  )
  assert.equal(unknown.status, 400)

  const updated = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: owner.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
      body: { current: sunTrack(), dj: 'Gigi' },
    }),
  )
  assert.equal(updated.status, 200)
  const updatedBody = await updated.json()
  assert.equal(typeof updatedBody.id, 'string')
  assert.deepEqual(
    { ...updatedBody, id: undefined },
    {
      id: undefined,
      current: 'sp-sun-1',
      currentTrack: sunTrack(),
      dj: 'Gigi',
      djGenre: 'pop',
      requests: [],
      requestTracks: [],
      revision: 3,
      queueDepth: 5,
      djVoice: false,
    },
  )

  const closed = await stack.api(
    makeRequest('/api/party', {
      method: 'DELETE',
      cookie: owner.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
    }),
  )
  assert.equal(closed.status, 200)
  assert.deepEqual(await closed.json(), { closed: true })
  const afterClose = await stack.api(
    makeRequest('/api/party', { cookie: guest.sessionCookie, token: keys.guest }),
  )
  assert.equal(afterClose.status, 404)
})

test('party input validation rejects invalid bodies and content types', async () => {
  const stack = setup()
  const { sessionCookie } = await signIn(stack, 'a')
  const nonJson = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: '{',
      contentType: 'text/plain',
    }),
  )
  assert.equal(nonJson.status, 415)
  const invalid = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: 'Rusty', current: 'nope' },
    }),
  )
  assert.equal(invalid.status, 400)
  // Any DJ name is accepted now (#138); an empty name is not.
  const customDj = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: 'Steel DJ', current: realTrack() },
    }),
  )
  assert.equal(customDj.status, 201)
  const emptyDj = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: '', current: realTrack() },
    }),
  )
  assert.equal(emptyDj.status, 400)
  // Non-Spotify providers are rejected: rooms carry resolved playable tracks only.
  const foreignProvider = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: 'Rusty', current: sunTrack({ provider: 'deezer', uri: 'deezer:track:1' }) },
    }),
  )
  assert.equal(foreignProvider.status, 400)
  // Catalogue-shaped extras (bpm/style/colour) no longer parse.
  const catalogueShaped = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: { dj: 'Rusty', current: { ...realTrack(), bpm: 120 } },
    }),
  )
  assert.equal(catalogueShaped.status, 400)
  const malformed = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: sessionCookie,
      body: '{',
      contentType: 'application/json',
    }),
  )
  assert.equal(malformed.status, 400)
  const missingKeys = await stack.api(
    makeRequest('/api/party', { cookie: sessionCookie, token: 'x'.repeat(32) }),
  )
  assert.equal(missingKeys.status, 404)
})

test('two accounts are isolated for host actions, sessions and listening connections', async () => {
  const stack = setup()
  const owner = await signIn(stack, 'alice')
  const other = await signIn(stack, 'bob')
  assert.notEqual(owner.account.id, other.account.id)
  const keys = await createRoom(stack, owner.sessionCookie)

  const guestView = await stack.api(
    makeRequest('/api/party', { cookie: other.sessionCookie, token: keys.guest }),
  )
  assert.equal(guestView.status, 200)

  const forgedHost = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: other.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
      body: { current: sunTrack(), dj: 'Rusty' },
    }),
  )
  assert.equal(forgedHost.status, 403)
  const forgedClose = await stack.api(
    makeRequest('/api/party', {
      method: 'DELETE',
      cookie: other.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
    }),
  )
  assert.equal(forgedClose.status, 403)
  const forgedRecommendation = await stack.api(
    makeRequest('/api/party/recommendation', {
      method: 'POST',
      cookie: other.sessionCookie,
      token: keys.guest,
      hostKey: keys.host,
      body: {},
    }),
  )
  assert.equal(forgedRecommendation.status, 403)

  const wrongHostKey = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: owner.sessionCookie,
      token: keys.guest,
      hostKey: 'x'.repeat(32),
      body: { current: sunTrack(), dj: 'Rusty' },
    }),
  )
  assert.equal(wrongHostKey.status, 403)
  const noToken = await stack.api(makeRequest('/api/party', { cookie: other.sessionCookie }))
  assert.equal(noToken.status, 404)

  await connectListenBrainz(stack, owner.sessionCookie)
  const otherStatus = await stack.api(
    makeRequest('/api/listening/connection', { cookie: other.sessionCookie }),
  )
  assert.deepEqual(await otherStatus.json(), {
    connected: false,
    provider: null,
    username: null,
    shareForAi: false,
  })
  const otherDelete = await stack.api(
    makeRequest('/api/listening/listenbrainz', { method: 'DELETE', cookie: other.sessionCookie }),
  )
  assert.equal((await otherDelete.json()).connected, false)
  const ownerStatus = await stack.api(
    makeRequest('/api/listening/connection', { cookie: owner.sessionCookie }),
  )
  assert.deepEqual(await ownerStatus.json(), {
    connected: true,
    provider: 'listenbrainz',
    username: 'listener',
    shareForAi: true,
  })
  const otherRecent = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: other.sessionCookie }),
  )
  assert.equal(otherRecent.status, 409)
})

test('scope leak: room track metadata never crosses between rooms', async () => {
  const stack = setup()
  const hostA = await signIn(stack, 'tracks-a')
  const hostB = await signIn(stack, 'tracks-b')
  const roomA = await createRoom(stack, hostA.sessionCookie)
  const roomB = await createRoom(stack, hostB.sessionCookie, {
    dj: 'Gigi',
    current: sunTrack(),
  })

  // Host A queues a resolved track in room A only
  const requested = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: hostA.sessionCookie,
      token: roomA.guest,
      body: { track: metalTrack() },
    }),
  )
  assert.equal(requested.status, 200)

  const partyA = await (
    await stack.api(makeRequest('/api/party', { cookie: hostA.sessionCookie, token: roomA.guest }))
  ).json()
  assert.deepEqual(partyA.currentTrack, realTrack())
  assert.deepEqual(partyA.requestTracks, [metalTrack()])

  const partyB = await (
    await stack.api(makeRequest('/api/party', { cookie: hostB.sessionCookie, token: roomB.guest }))
  ).json()
  assert.deepEqual(partyB.currentTrack, sunTrack())
  assert.deepEqual(partyB.requests, [])
  assert.deepEqual(partyB.requestTracks, [])
})

test('PUT /api/party refuses unauthenticated, cross-origin and caller-selected rooms', async () => {
  const stack = setup()
  const path = '/api/party'
  const method = 'PUT'
  assert.equal((await stack.api(makeRequest(path, { method }))).status, 401)
  const { sessionCookie: cookie } = await signIn(stack, 'visitor')
  const other = await signIn(stack, 'other')
  const { guest } = await createRoom(stack, other.sessionCookie)
  const foreign = await (await stack.api(makeRequest(path, { cookie: other.sessionCookie }))).json()
  const untrusted = makeRequest(path, { method, cookie })
  untrusted.headers.set('origin', 'https://elsewhere.test')
  assert.equal((await stack.api(untrusted)).status, 403)
  for (const request of [
    makeRequest(path, { method, cookie, token: guest }),
    makeRequest(path, { method, cookie, hostKey: 'bogus' }),
    makeRequest(`${path}?room=${foreign.id}`, { method, cookie }),
    makeRequest(path, { method, cookie, body: { ownerId: other.account.id } }),
  ])
    assert.equal((await stack.api(request)).status, 400)
  assert.equal((await stack.api(makeRequest(path, { cookie }))).status, 404)
  assert.equal((await stack.api(makeRequest(`${path}?room=${foreign.id}`, { cookie }))).status, 404)
})

test('PUT /api/party opens one idle room, preserves the latest owned room and respects close', async () => {
  const stack = setup()
  const { sessionCookie: cookie, account } = await signIn(stack, 'listener')
  const open = async (session = cookie) => {
    const response = await stack.api(makeRequest('/api/party', { method: 'PUT', cookie: session }))
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal((await stack.api(makeRequest('/api/party', { cookie }))).status, 404)
  const [room, second, third] = await Promise.all([open(), open(), open()])
  assert.ok(room.id)
  assert.deepEqual(room, {
    id: room.id,
    dj: 'Rusty',
    djGenre: 'rock',
    current: null,
    currentTrack: null,
    revision: 1,
    requests: [],
    requestTracks: [],
    queueDepth: 5,
    djVoice: false,
  })
  assert.deepEqual(second, room)
  assert.deepEqual(third, room)
  const { members } = await (await stack.api(makeRequest('/api/party/members', { cookie }))).json()
  assert.equal(members.length, 1)
  assert.equal(members[0].accountId, account.id)
  assert.equal(members[0].role, 'host')
  const { sessionCookie: other } = await signIn(stack, 'other')
  assert.notEqual((await open(other)).id, room.id)
  const queued = await stack.api(
    makeRequest('/api/party/requests', {
      cookie,
      method: 'POST',
      body: { track: sunTrack() },
    }),
  )
  assert.equal(queued.status, 200)
  const before = await queued.json()
  assert.deepEqual(await open(), before)
  const { guest } = await createRoom(stack, cookie, { dj: 'Gigi', current: metalTrack() })
  const latest = await (await stack.api(makeRequest('/api/party', { cookie, token: guest }))).json()
  assert.deepEqual(await open(), latest)
  assert.equal(
    (await stack.api(makeRequest('/api/party', { cookie, method: 'DELETE' }))).status,
    200,
  )
  assert.deepEqual(await open(), before)
  assert.equal(
    (await stack.api(makeRequest('/api/party', { cookie, method: 'DELETE' }))).status,
    200,
  )
  assert.equal((await stack.api(makeRequest('/api/party', { cookie }))).status, 404)
  const fresh = await open()
  assert.notEqual(fresh.id, room.id)
  assert.deepEqual(fresh.requests, [])
})

test('only the host can switch DJ without playing or losing the first request', async () => {
  // Suggestions come from a search in the room DJ's genre.
  const stack = setup({
    handler: async () => json({ tracks: { items: [genreHit('sp-gen-1', 'Genre Song', 'Band')] } }),
  })
  const { sessionCookie: cookie } = await signIn(stack, 'idle-host')
  const guest = await signIn(stack, 'idle-guest')
  const room = await (await stack.api(makeRequest('/api/party', { method: 'PUT', cookie }))).json()
  const post = (path: string, body: unknown, options: RequestOptions = {}) =>
    stack.api(makeRequest('/api/party/' + path, { cookie, method: 'POST', body, ...options }))
  const { token } = await (await post('invitations', {})).json()
  const invite = { cookie: guest.sessionCookie, token }
  assert.equal((await post('current', { dj: 'Gigi' }, invite)).status, 403)
  assert.equal((await post('current', { dj: 'Rusty', current: sunTrack() }, invite)).status, 403)
  assert.equal((await post('current', { dj: 'Gigi', current: null })).status, 400)
  const queued = await post('requests', { track: sunTrack(), revision: 1 }, invite)
  assert.equal(queued.status, 200)
  assert.equal((await post('current', { dj: 'Gigi', revision: 1 })).status, 409)
  const change = async (dj: string, revision: number) => {
    const result = await post('current', { dj, revision })
    assert.equal(result.status, 200)
    return result.json()
  }
  assert.deepEqual(await change('Gigi', 2), {
    ...room,
    dj: 'Gigi',
    djGenre: 'pop',
    revision: 3,
  })
  assert.equal((await stack.api(makeRequest('/api/party/messages?dj=Rusty', invite))).status, 404)
  assert.deepEqual(await change('Rusty', 3), { ...(await queued.json()), revision: 4 })
  const events = async () =>
    (await (await stack.api(makeRequest('/api/playback/events', { cookie }))).json()).events
  // Switching DJs plays nothing, but each switch is host telemetry (newest first).
  assert.deepEqual(
    (await events()).map((event: { kind: string; valueAfter: string }) => [
      event.kind,
      event.valueAfter,
    ]),
    [
      ['dj-change', 'Rusty'],
      ['dj-change', 'Gigi'],
    ],
  )
  const suggestion = await (await post('recommendation', {})).json()
  assert.equal(suggestion.track.id, 'sp-gen-1')
  const first = await post('current', { dj: 'Rusty', current: suggestion.track, revision: 4 })
  assert.equal(first.status, 200)
  const playing = await first.json()
  assert.equal(playing.current, 'sp-gen-1')
  assert.deepEqual(playing.requests, ['sp-sun-1'], "the guest's request survives")
  assert.deepEqual(await change('Gigi', 5), {
    ...playing,
    dj: 'Gigi',
    djGenre: 'pop',
    revision: 6,
    requests: [],
    requestTracks: [],
  })
  assert.deepEqual(
    (await events()).map((event: { kind: string }) => event.kind),
    ['dj-change', 'room-start', 'accept', 'suggestion-requested', 'dj-change', 'dj-change'],
  )
  const recovered = await stack.api(makeRequest('/api/party', invite))
  assert.equal((await recovered.json()).id, room.id)
})

test('rooms outlive sessions and invitations without bypassing the hundred-room cap', async () => {
  const stack = setup()
  const first = await signIn(stack, 'a')
  const room = await createRoom(stack, first.sessionCookie)
  const guest = await signIn(stack, 'visitor')
  const queued = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: room.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal(queued.status, 200)
  const before = await queued.json()
  stack.advance(4 * 60 * 60 * 1000)
  assert.equal(
    (await stack.api(makeRequest('/api/party', { cookie: first.sessionCookie }))).status,
    401,
  )
  const { sessionCookie: cookie } = await signIn(stack, 'visitor')
  assert.equal(
    (await stack.api(makeRequest('/api/party', { cookie, token: room.guest }))).status,
    404,
  )
  assert.equal(
    (await stack.api(makeRequest(`/api/party?room=${before.id}`, { cookie }))).status,
    404,
  )
  stack.advance(365 * 24 * 60 * 60 * 1000)
  const renewed = await signIn(stack, 'a')
  const recovered = await stack.api(makeRequest('/api/party', { cookie: renewed.sessionCookie }))
  assert.equal(recovered.status, 200)
  assert.deepEqual(await recovered.json(), before)
  for (let index = 1; index < 100; index++) {
    const user = await signIn(stack, `user-${index}`)
    const response = await stack.api(
      makeRequest('/api/party', {
        method: 'POST',
        cookie: user.sessionCookie,
        body: { dj: 'Rusty', current: realTrack() },
      }),
    )
    assert.equal(response.status, 201)
  }
  const extraUser = await signIn(stack, 'extra-user')
  const overLimit = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: extraUser.sessionCookie,
      body: { dj: 'Rusty', current: realTrack() },
    }),
  )
  assert.equal(overLimit.status, 429)
  const open = (cookie: string) => stack.api(makeRequest('/api/party', { method: 'PUT', cookie }))
  assert.equal((await open(extraUser.sessionCookie)).status, 429)
  assert.deepEqual(await (await open(renewed.sessionCookie)).json(), before)
})

function listeningHandler(
  mode: 'ok' | 'empty' | 'fail' | 'spotify-ok' | 'spotify-empty' | 'spotify-fail',
): Handler {
  return async (url, init) => {
    if (url.startsWith('https://api.listenbrainz.org/')) {
      if (mode === 'fail') return json({ error: 'down' }, 500)
      if (mode === 'empty') return json({ payload: { listens: [] } })
      return json({
        payload: {
          listens: [
            {
              listened_at: 1710500400,
              track_metadata: { track_name: 'Red Lights', artist_name: 'The Afterhours' },
            },
            {
              listened_at: 1710500400,
              track_metadata: { track_name: 'Low Orbit', artist_name: 'Astral Club' },
            },
          ],
        },
      })
    }
    if (url.startsWith('https://api.spotify.com/')) {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer at-a')
      if (mode === 'spotify-empty') return json({ items: [] })
      if (mode === 'spotify-ok') {
        return json({
          items: [
            {
              played_at: '2026-03-15T10:00:00.000Z',
              track: {
                id: 'sp-track',
                name: 'Spotify Song',
                artists: [{ name: 'Spotify Artist' }],
              },
            },
          ],
        })
      }
      return json({ error: 'down' }, 500)
    }
    throw new Error('unexpected api fetch ' + url)
  }
}

test('MetaBrainz OAuth connection, consent states, recent listens and disconnect', async () => {
  const stack = setup({ handler: listeningHandler('ok') })
  const { sessionCookie } = await signIn(stack, 'a')
  const initial = await stack.api(
    makeRequest('/api/listening/connection', { cookie: sessionCookie }),
  )
  assert.equal((await initial.json()).connected, false)

  const nonJson = await stack.api(
    makeRequest('/api/listening/listenbrainz', {
      method: 'POST',
      cookie: sessionCookie,
      contentType: 'text/plain',
      body: 'x',
    }),
  )
  assert.equal(nonJson.status, 415)
  const noConnection = await stack.api(
    makeRequest('/api/listening/listenbrainz', {
      method: 'POST',
      cookie: sessionCookie,
      body: { shareForAi: false },
    }),
  )
  assert.equal(noConnection.status, 409)

  await connectListenBrainz(stack, sessionCookie, true)
  const connected = await stack.api(
    makeRequest('/api/listening/connection', { cookie: sessionCookie }),
  )
  assert.deepEqual(await connected.json(), {
    connected: true,
    provider: 'listenbrainz',
    username: 'listener',
    shareForAi: true,
  })
  const recent = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(recent.status, 200)
  assert.deepEqual(await recent.json(), {
    provider: 'listenbrainz',
    usage: 'ai_eligible',
    items: [
      {
        id: 'lb-1',
        title: 'Red Lights',
        artist: 'The Afterhours',
        playedAt: '2024-03-15T11:00:00.000Z',
      },
      {
        id: 'lb-2',
        title: 'Low Orbit',
        artist: 'Astral Club',
        playedAt: '2024-03-15T11:00:00.000Z',
      },
    ],
  })

  const invalidConsent = await stack.api(
    makeRequest('/api/listening/listenbrainz', {
      method: 'POST',
      cookie: sessionCookie,
      body: { shareForAi: 'yes' },
    }),
  )
  assert.equal(invalidConsent.status, 400)
  const updated = await stack.api(
    makeRequest('/api/listening/listenbrainz', {
      method: 'POST',
      cookie: sessionCookie,
      body: { shareForAi: false },
    }),
  )
  assert.deepEqual(await updated.json(), {
    connected: true,
    provider: 'listenbrainz',
    username: 'listener',
    shareForAi: false,
  })
  const displayOnly = await (
    await stack.api(makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }))
  ).json()
  assert.equal(displayOnly.usage, 'display_only')

  const disconnected = await stack.api(
    makeRequest('/api/listening/listenbrainz', { method: 'DELETE', cookie: sessionCookie }),
  )
  assert.equal((await disconnected.json()).connected, false)
  const missing = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(missing.status, 409)
})

test('per-owner room quota prevents single account from exhausting global room capacity', async () => {
  const stack = setup()
  const attacker = await signIn(stack, 'attacker')
  const legitimate = await signIn(stack, 'legitimate')

  // Attacker creates 10 rooms sequentially
  const attackerRooms: string[] = []
  for (let i = 0; i < 10; i++) {
    const res = await stack.api(
      makeRequest('/api/party', {
        method: 'POST',
        cookie: attacker.sessionCookie,
        body: { dj: 'Rusty', current: realTrack() },
      }),
    )
    assert.equal(res.status, 201)
    const data = (await res.json()) as { guest: string; host: string }
    attackerRooms.push(data.guest)
  }

  // Legitimate user can still create a room without hitting global limit
  const legitRes = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie: legitimate.sessionCookie,
      body: { dj: 'Rusty', current: realTrack() },
    }),
  )
  assert.equal(legitRes.status, 201)

  // Verify attacker's oldest rooms were evicted beyond quota (max 2 active rooms per owner)
  const oldestAttackerRoom = await stack.api(
    makeRequest('/api/party', {
      cookie: attacker.sessionCookie,
      token: attackerRooms[0],
    }),
  )
  assert.equal(
    oldestAttackerRoom.status,
    404,
    'Oldest attacker room should be evicted when quota exceeded',
  )

  // Most recent attacker room remains valid
  const newestAttackerRoom = await stack.api(
    makeRequest('/api/party', {
      cookie: attacker.sessionCookie,
      token: attackerRooms[attackerRooms.length - 1],
    }),
  )
  assert.equal(newestAttackerRoom.status, 200, 'Newest attacker room should remain active')
})

test('MetaBrainz OAuth rejects unconfigured, denied, invalid, expired, failed and cross-account callbacks', async () => {
  const unconfigured = setup({
    metaBrainz: { clientId: '', clientSecret: '', redirectUri: '' },
  })
  const first = await signIn(unconfigured, 'first')
  const unavailable = await unconfigured.api(
    makeRequest('/api/auth/musicbrainz/start', { cookie: first.sessionCookie }),
  )
  assert.equal(unavailable.status, 503)

  const stack = setup({ handler: listeningHandler('ok') })
  const owner = await signIn(stack, 'owner')
  const other = await signIn(stack, 'other')

  const deniedBegin = await beginListenBrainz(stack, owner.sessionCookie)
  const denied = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${deniedBegin.state}&error=access_denied`, {
      cookie: owner.sessionCookie + '; ' + deniedBegin.stateCookie,
    }),
  )
  assert.equal(denied.headers.get('location'), '/?view=listening&listenbrainz=denied')

  const invalidBegin = await beginListenBrainz(stack, owner.sessionCookie)
  const mismatched = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${invalidBegin.state}&code=good`, {
      cookie: owner.sessionCookie + '; encore_mb_state=wrong',
    }),
  )
  assert.equal(mismatched.headers.get('location'), '/?view=listening&listenbrainz=invalid')

  const expiredBegin = await beginListenBrainz(stack, owner.sessionCookie)
  stack.advance(600001)
  const expired = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${expiredBegin.state}&code=good`, {
      cookie: owner.sessionCookie + '; ' + expiredBegin.stateCookie,
    }),
  )
  assert.equal(expired.headers.get('location'), '/?view=listening&listenbrainz=invalid')

  const failedBegin = await beginListenBrainz(stack, owner.sessionCookie)
  const failed = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${failedBegin.state}&code=fail`, {
      cookie: owner.sessionCookie + '; ' + failedBegin.stateCookie,
    }),
  )
  assert.equal(failed.headers.get('location'), '/?view=listening&listenbrainz=failed')

  const crossBegin = await beginListenBrainz(stack, owner.sessionCookie)
  const cross = await stack.api(
    makeRequest(`/api/auth/musicbrainz/callback?state=${crossBegin.state}&code=good`, {
      cookie: other.sessionCookie + '; ' + crossBegin.stateCookie,
    }),
  )
  assert.equal(cross.headers.get('location'), '/?view=listening&listenbrainz=invalid')

  for (const account of [owner, other]) {
    const status = await (
      await stack.api(makeRequest('/api/listening/connection', { cookie: account.sessionCookie }))
    ).json()
    assert.equal(status.connected, false)
  }
})

test('MetaBrainz OAuth start does not lock out sign-in after 200 requests (no DoS cap)', async () => {
  const stack = setup()
  const { sessionCookie } = await signIn(stack, 'start-dos')
  for (let i = 0; i < 205; i++) {
    const response = await stack.api(
      makeRequest('/api/auth/musicbrainz/start', { cookie: sessionCookie }),
    )
    assert.equal(
      response.status,
      302,
      `MetaBrainz start request ${i + 1} should succeed and redirect without 429 DoS`,
    )
  }
})

test('provider failures and empty listening states return graceful responses', async () => {
  const stack = setup({ handler: listeningHandler('fail') })
  const { sessionCookie } = await signIn(stack, 'a')
  await connectListenBrainz(stack, sessionCookie, true)
  const failed = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(failed.status, 502)
  assert.deepEqual(await failed.json(), { error: 'ListenBrainz listening data unavailable' })
  const spotifyFailed = await stack.api(
    makeRequest('/api/listening/spotify', { cookie: sessionCookie }),
  )
  assert.equal(spotifyFailed.status, 502)
  assert.deepEqual(await spotifyFailed.json(), { error: 'Spotify listening data unavailable' })

  stack.setHandler(listeningHandler('empty'))
  const empty = await stack.api(
    makeRequest('/api/listening/listenbrainz', { cookie: sessionCookie }),
  )
  assert.equal(empty.status, 200)
  assert.deepEqual(await empty.json(), {
    provider: 'listenbrainz',
    usage: 'ai_eligible',
    items: [],
  })

  stack.setHandler(listeningHandler('spotify-empty'))
  const spotifyEmpty = await stack.api(
    makeRequest('/api/listening/spotify', { cookie: sessionCookie }),
  )
  assert.equal(spotifyEmpty.status, 200)
  assert.deepEqual(await spotifyEmpty.json(), {
    provider: 'spotify',
    usage: 'display_only',
    items: [],
  })
})

test('Spotify recent data is display-only and handles expiry and failure', async () => {
  const stack = setup({ handler: listeningHandler('spotify-ok') })
  const { sessionCookie } = await signIn(stack, 'a')
  const recent = await stack.api(makeRequest('/api/listening/spotify', { cookie: sessionCookie }))
  assert.equal(recent.status, 200)
  assert.deepEqual(await recent.json(), {
    provider: 'spotify',
    usage: 'display_only',
    items: [
      {
        id: 'sp-track',
        title: 'Spotify Song',
        artist: 'Spotify Artist',
        playedAt: '2026-03-15T10:00:00.000Z',
      },
    ],
  })

  stack.setHandler(listeningHandler('spotify-fail'))
  const failed = await stack.api(makeRequest('/api/listening/spotify', { cookie: sessionCookie }))
  assert.equal(failed.status, 502)

  stack.advance(3601 * 1000)
  const expired = await stack.api(makeRequest('/api/listening/spotify', { cookie: sessionCookie }))
  assert.equal(expired.status, 502)
  assert.deepEqual(await expired.json(), { error: 'Spotify listening data unavailable' })
})

test('queued artwork survives the first song, partial metadata and room recovery', async () => {
  const stack = setup()
  const { sessionCookie: cookie } = await signIn(stack, 'art-owner')
  const open = () => stack.api(makeRequest('/api/party', { method: 'PUT', cookie }))
  const room = await (await open()).json()
  const albumArtUrl = 'https://i.scdn.co/image/sun'
  const queued = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie,
      body: { track: sunTrack({ albumArtUrl }) },
    }),
  )
  assert.equal((await queued.json()).requestTracks[0].albumArtUrl, albumArtUrl)
  const current = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie,
      body: { dj: room.dj, current: sunTrack({ albumArtUrl: null }) },
    }),
  )
  assert.equal((await current.json()).currentTrack.albumArtUrl, albumArtUrl)
  const recovered = await (await open()).json()
  assert.equal(recovered.id, room.id)
  assert.equal(recovered.currentTrack.albumArtUrl, albumArtUrl)
})

test('POST /api/spotify/resolve resolves track and artist to Spotify metadata', async () => {
  const stack = setup({
    handler: async (url) => {
      if (url.startsWith('https://api.spotify.com/v1/search')) {
        return json({
          tracks: {
            items: [
              {
                id: 'sp-123',
                uri: 'spotify:track:sp-123',
                name: 'Solar Echoes',
                artists: [{ name: 'Nigel Stanford' }],
                preview_url: 'https://p.scdn.co/preview/solar',
                duration_ms: 300000,
              },
            ],
          },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })
  const user = await signIn(stack, 'resolve-user')
  const res = await stack.api(
    makeRequest('/api/spotify/resolve', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { title: 'Solar Echoes', artist: 'Nigel Stanford' },
    }),
  )
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.track.id, 'sp-123')
  assert.equal(body.track.uri, 'spotify:track:sp-123')
})

test("the + button adds a song Spotify has in several versions (blink-182's Dumpweed)", async () => {
  const version = (id: string, explicit: boolean, isrc: string, albumType: string) => ({
    id,
    uri: 'spotify:track:' + id,
    name: 'Dumpweed',
    artists: [{ name: 'blink-182' }],
    explicit,
    external_ids: { isrc },
    album: { album_type: albumType, images: [] },
    duration_ms: 143000,
  })
  const stack = setup({
    handler: async (url) => {
      if (url.startsWith('https://api.spotify.com/v1/search')) {
        return json({
          tracks: {
            items: [
              version('compilation', true, 'USMC19959117', 'compilation'),
              version('album-clean', false, 'USMC19959787', 'album'),
              version('album-explicit', true, 'USMC19959117', 'album'),
            ],
          },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })
  const user = await signIn(stack, 'versions-user')
  const res = await stack.api(
    makeRequest('/api/spotify/resolve', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { title: 'Dumpweed', artist: 'blink-182' },
    }),
  )
  assert.equal(res.status, 200)
  assert.equal((await res.json()).track?.id, 'album-explicit')
})

test('POST /api/spotify/play triggers playback for Premium users or returns 403 fallback for non-Premium', async () => {
  let playBody: unknown
  const stack = setup({
    handler: async (url, init) => {
      if (url.includes('/api.spotify.com/v1/me/player/play')) {
        playBody = JSON.parse(String(init?.body))
        return json({ status: 'ok' })
      }
      throw new Error('unexpected url: ' + url)
    },
  })
  const user = await signIn(stack, 'play-user')
  const res = await stack.api(
    makeRequest('/api/spotify/play', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { uri: 'spotify:track:sp-123', deviceId: 'dev-456' },
    }),
  )
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.played, true)
  assert.deepEqual(playBody, { uris: ['spotify:track:sp-123'] })

  const nonPremiumStack = setup({
    handler: async () => json({ error: 'Player command failed: Premium required' }, 403),
  })
  const nonPremiumUser = await signIn(nonPremiumStack, 'non-prem-user')
  const rejected = await nonPremiumStack.api(
    makeRequest('/api/spotify/play', {
      method: 'POST',
      cookie: nonPremiumUser.sessionCookie,
      body: { uri: 'spotify:track:sp-123' },
    }),
  )
  assert.equal(rejected.status, 403)
  const rejBody = await rejected.json()
  assert.equal(rejBody.played, false)
  assert.match(rejBody.error, /Premium/i)
})

// MU0b: GET /api/spotify/player-token is the session-authenticated exchange that feeds
// the Web Playback SDK; the UI never holds provider secrets. Red-first security tests:
// positive authorisation, negative authorisation and cross-account scope leak.
test('GET /api/spotify/player-token issues the session token to its own account (positive authorisation)', async () => {
  const stack = setup()
  const user = await signIn(stack, 'token-user')
  const res = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: user.sessionCookie }),
  )
  assert.equal(res.status, 200)
  // Data minimisation: the strict contract carries the short-lived access token only.
  assert.deepEqual(await res.json(), { token: 'at-token-user' })
})

test('GET /api/spotify/player-token rejects unauthenticated and forged sessions (negative authorisation)', async () => {
  const stack = setup()
  const anonymous = await stack.api(makeRequest('/api/spotify/player-token'))
  assert.equal(anonymous.status, 401)
  const forged = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: 'encore_session=forged-key' }),
  )
  assert.equal(forged.status, 401)
})

test('GET /api/spotify/player-token never leaks other accounts or refresh tokens (scope leak)', async () => {
  const stack = setup()
  const alice = await signIn(stack, 'leak-a')
  await signIn(stack, 'leak-b')
  const res = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: alice.sessionCookie }),
  )
  assert.equal(res.status, 200)
  const body = await res.text()
  assert.deepEqual(JSON.parse(body), { token: 'at-leak-a' })
  assert.equal(body.includes('at-leak-b'), false, "another account's token must never appear")
  assert.equal(body.includes('rt-leak-a'), false, 'refresh tokens must never leave the server')
  assert.equal(body.includes(alice.account.id), false, 'account identifiers are not token data')
})

test('GET /api/spotify/player-token rate-limits per account per minute', async () => {
  const { PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE } = await import('@encore/contracts')
  const stack = setup()
  const user = await signIn(stack, 'rate-user')
  for (let i = 0; i < PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE; i++) {
    const ok = await stack.api(
      makeRequest('/api/spotify/player-token', { cookie: user.sessionCookie }),
    )
    assert.equal(ok.status, 200, `request ${i + 1} within the limit must succeed`)
  }
  const limited = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: user.sessionCookie }),
  )
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '60')
  // The limit is per account: a different account is unaffected.
  const other = await signIn(stack, 'rate-other')
  const otherRes = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: other.sessionCookie }),
  )
  assert.equal(otherRes.status, 200)
  // The next minute bucket allows requests again.
  stack.advance(60000)
  const nextMinute = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: user.sessionCookie }),
  )
  assert.equal(nextMinute.status, 200)
})

// #162: the per-account rate-limit map must not retain buckets for elapsed
// minutes; otherwise every account that ever requested a token leaks an entry
// for the lifetime of the process.
test('GET /api/spotify/player-token prunes rate-limit buckets from elapsed minutes (#162)', async () => {
  const playerTokenBuckets = new Map<string, PlayerTokenBucket>()
  const stack = setup({ playerTokenBuckets })
  const first = await signIn(stack, 'bucket-first')
  const second = await signIn(stack, 'bucket-second')

  const firstRes = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: first.sessionCookie }),
  )
  assert.equal(firstRes.status, 200)
  assert.equal(playerTokenBuckets.size, 1, 'the requesting account holds a current-minute bucket')

  // A different account requests in the next minute: the elapsed-minute bucket
  // for the first account must be pruned rather than retained.
  stack.advance(60000)
  const secondRes = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: second.sessionCookie }),
  )
  assert.equal(secondRes.status, 200)
  assert.equal(
    playerTokenBuckets.has(first.account.id),
    false,
    'buckets from elapsed minutes are not retained',
  )
  assert.equal(playerTokenBuckets.size, 1, 'only the current-minute bucket remains')
})

test('GET /api/spotify/player-token fails honestly when no Spotify access token is available', async () => {
  const stack = setup()
  const user = await signIn(stack, 'expired-user')
  // Expire the provider token while the session stays alive; authFetcher rejects refreshes,
  // so no token can be issued and the endpoint must fail honestly rather than fabricate one.
  stack.advance(3600 * 1000 + 61000)
  const res = await stack.api(
    makeRequest('/api/spotify/player-token', { cookie: user.sessionCookie }),
  )
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { error: 'Spotify playback token unavailable' })
})

test('POST /api/spotify/play discriminates upstream failures into the shared reason contract (issue #120)', async () => {
  const scenarios: Array<{
    name: string
    upstream: () => Response
    status: number
    reason: string
  }> = [
    {
      name: 'no active device',
      upstream: () => json({ error: { reason: 'NO_ACTIVE_DEVICE' } }, 404),
      status: 404,
      reason: 'no_active_device',
    },
    {
      name: 'rate limited',
      upstream: () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } }),
      status: 429,
      reason: 'rate_limited',
    },
    {
      name: 'insufficient scope',
      upstream: () => json({ error: { message: 'Insufficient client scope' } }, 403),
      status: 403,
      reason: 'insufficient_scope',
    },
    {
      name: 'premium required',
      upstream: () => json({ error: { reason: 'PREMIUM_REQUIRED' } }, 403),
      status: 403,
      reason: 'premium_required',
    },
    {
      name: 'upstream 5xx',
      upstream: () => json({ error: 'boom' }, 500),
      status: 502,
      reason: 'upstream_error',
    },
  ]
  for (const scenario of scenarios) {
    const stack = setup({
      handler: async (url) => {
        if (url.includes('api.spotify.com/v1/me/player/play')) return scenario.upstream()
        throw new Error('unexpected url: ' + url)
      },
    })
    const user = await signIn(stack, 'fail-user')
    const res = await stack.api(
      makeRequest('/api/spotify/play', {
        method: 'POST',
        cookie: user.sessionCookie,
        body: { uri: 'spotify:track:sp-123' },
      }),
    )
    assert.equal(res.status, scenario.status, scenario.name)
    const body = await res.json()
    assert.equal(body.played, false, scenario.name)
    assert.equal(body.reason, scenario.reason, scenario.name)
    assert.ok(typeof body.error === 'string' && body.error.length > 0, scenario.name)
    if (scenario.reason === 'rate_limited') {
      assert.equal(res.headers.get('retry-after'), '30', 'upstream Retry-After is propagated')
    }
    if (scenario.reason === 'premium_required') {
      assert.match(body.error, /Premium/i, scenario.name)
    }
    if (scenario.reason === 'insufficient_scope') {
      assert.doesNotMatch(body.error, /Premium/i, 'scope failures are not Premium failures')
    }
  }
})

test('POST /api/spotify/play maps network failures to the upstream_error reason', async () => {
  const stack = setup({
    handler: async (url) => {
      if (url.includes('api.spotify.com/v1/me/player/play')) throw new Error('socket hang up')
      throw new Error('unexpected url: ' + url)
    },
  })
  const user = await signIn(stack, 'net-fail-user')
  const res = await stack.api(
    makeRequest('/api/spotify/play', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { uri: 'spotify:track:sp-123' },
    }),
  )
  assert.equal(res.status, 502)
  const body = await res.json()
  assert.equal(body.played, false)
  assert.equal(body.reason, 'upstream_error')
})

test('POST /api/spotify/play targets the SDK device when deviceId is provided', async () => {
  let playUrl = ''
  const stack = setup({
    handler: async (url) => {
      if (url.includes('api.spotify.com/v1/me/player/play')) {
        playUrl = url
        return json({ status: 'ok' })
      }
      throw new Error('unexpected url: ' + url)
    },
  })
  const user = await signIn(stack, 'device-user')
  const res = await stack.api(
    makeRequest('/api/spotify/play', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { uri: 'spotify:track:sp-123', deviceId: 'sdk-device-1' },
    }),
  )
  assert.equal(res.status, 200)
  assert.equal(new URL(playUrl).searchParams.get('device_id'), 'sdk-device-1')
})

test('active room persists across server restart and host authority is recovered on reload', async () => {
  const stack = setup()
  const host = await signIn(stack, 'persistent-host')
  const guest = await signIn(stack, 'invited-guest')

  // Create room
  const keys = await createRoom(stack, host.sessionCookie)
  assert.ok(keys.guest)
  assert.ok(keys.host)

  // Host reload: make GET /api/party using only session cookie (no Bearer capability)
  const hostReloadView = await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie }))
  assert.equal(hostReloadView.status, 200)
  const hostParty = await hostReloadView.json()
  assert.equal(hostParty.current, 'sp-red-1')
  assert.deepEqual(hostParty.currentTrack, realTrack())
  assert.equal(hostParty.dj, 'Rusty')

  // Host authority recovery: update current track using only session cookie without x-host-key
  const hostUpdate = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { current: sunTrack(), dj: 'Gigi' },
    }),
  )
  assert.equal(hostUpdate.status, 200)
  const updatedParty = await hostUpdate.json()
  assert.equal(updatedParty.current, 'sp-sun-1')
  assert.equal(updatedParty.dj, 'Gigi')

  // Guest reload without token cannot recover host room
  const guestNoToken = await stack.api(makeRequest('/api/party', { cookie: guest.sessionCookie }))
  assert.equal(guestNoToken.status, 404)

  // Guest with token cannot perform host actions without x-host-key
  const guestForbiddenUpdate = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: keys.guest,
      body: { current: nightTrack(), dj: 'Rusty' },
    }),
  )
  assert.equal(guestForbiddenUpdate.status, 403)
})

test('invitation lifecycle: issue, join records membership, expiry and revocation reject access', async () => {
  const stack = setup()
  const host = await signIn(stack, 'invite-host')
  const guest = await signIn(stack, 'invite-guest')

  // Host creates room
  const roomKeys = await createRoom(stack, host.sessionCookie)

  // Host issues a new invitation token
  const issueRes = await stack.api(
    makeRequest('/api/party/invitations', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: roomKeys.guest,
      body: {},
    }),
  )
  assert.equal(issueRes.status, 201)
  const inviteData = (await issueRes.json()) as { token: string; expiresAt: number }
  assert.ok(inviteData.token)

  // Guest accesses room using the new invitation token
  const guestAccess = await stack.api(
    makeRequest('/api/party', {
      cookie: guest.sessionCookie,
      token: inviteData.token,
    }),
  )
  assert.equal(guestAccess.status, 200)
  const { id } = await guestAccess.json()

  // Host checks room members
  const membersRes = await stack.api(
    makeRequest('/api/party/members', {
      cookie: host.sessionCookie,
      token: inviteData.token,
    }),
  )
  assert.equal(membersRes.status, 200)
  const membersData = (await membersRes.json()) as {
    members: Array<{ accountId: string; role: string }>
  }
  assert.ok(membersData.members.some((m) => m.accountId === host.account.id && m.role === 'host'))
  assert.ok(membersData.members.some((m) => m.accountId === guest.account.id && m.role === 'guest'))

  // Host revokes party invitations
  const revokeRes = await stack.api(
    makeRequest('/api/party/invitations', {
      method: 'DELETE',
      cookie: host.sessionCookie,
      token: inviteData.token,
    }),
  )
  assert.equal(revokeRes.status, 200)
  assert.deepEqual(await revokeRes.json(), { revoked: true })

  // Guest attempting to access with revoked invitation token is rejected
  const revokedAccess = await stack.api(
    makeRequest('/api/party', {
      cookie: guest.sessionCookie,
      token: inviteData.token,
    }),
  )
  assert.equal(revokedAccess.status, 404)

  // Regression for H1 (#86): original guest token is also invalidated on revocation
  const originalTokenRevokedAccess = await stack.api(
    makeRequest('/api/party', {
      cookie: guest.sessionCookie,
      token: roomKeys.guest,
    }),
  )
  assert.equal(
    originalTokenRevokedAccess.status,
    404,
    'Original guest token must be rejected after invitation revocation',
  )
  const history = () =>
    stack.api(makeRequest(`/api/party/messages?room=${id}`, { cookie: guest.sessionCookie }))
  assert.equal((await history()).status, 404, 'a saved room ID cannot bypass revocation')
  const replacement = await stack.api(
    makeRequest('/api/party/invitations', { cookie: host.sessionCookie, method: 'POST', body: {} }),
  )
  assert.equal(replacement.status, 201)
  assert.equal((await history()).status, 404, 'issuing a new invite does not readmit former guests')
  const { token: fresh } = await replacement.json()
  const rejoined = await stack.api(
    makeRequest('/api/party', { cookie: guest.sessionCookie, token: fresh }),
  )
  assert.equal(rejoined.status, 200)
  assert.equal((await history()).status, 200)
})

test('explicit invitations and room IDs never fall back to an unrelated owned room', async () => {
  const stack = setup()
  const owner = await signIn(stack, 'owner')
  const { sessionCookie: cookie } = await signIn(stack, 'visitor')
  const keys = await createRoom(stack, owner.sessionCookie)
  await createRoom(stack, cookie, { dj: 'Gigi', current: sunTrack() })
  const joined = await stack.api(makeRequest('/api/party', { cookie, token: keys.guest }))
  const { id } = await joined.json()
  const path = `/api/party?room=${id}`
  for (const token of ['broken', 'x'.repeat(32)]) {
    assert.equal((await stack.api(makeRequest(path, { cookie, token }))).status, 404)
  }
  assert.equal((await stack.api(makeRequest('/api/party?room=missing', { cookie }))).status, 404)
  assert.equal(
    (await stack.api(makeRequest('/api/party?room=missing', { cookie, token: keys.guest }))).status,
    404,
  )
  assert.equal((await (await stack.api(makeRequest(path, { cookie }))).json()).id, id)
  assert.equal((await stack.api(makeRequest(path, { method: 'DELETE', cookie }))).status, 403)
  assert.equal((await (await stack.api(makeRequest('/api/party', { cookie }))).json()).dj, 'Gigi')
})

test('invitation negative authorisation: guests cannot issue or revoke invitations', async () => {
  const stack = setup()
  const host = await signIn(stack, 'neg-host')
  const guest = await signIn(stack, 'neg-guest')
  const roomKeys = await createRoom(stack, host.sessionCookie)

  // Guest attempts to issue an invitation -> 403
  const guestIssue = await stack.api(
    makeRequest('/api/party/invitations', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: roomKeys.guest,
      body: {},
    }),
  )
  assert.equal(guestIssue.status, 403, 'Guest must not be allowed to issue invitations')

  // Guest attempts to revoke invitations -> 403
  const guestRevoke = await stack.api(
    makeRequest('/api/party/invitations', {
      method: 'DELETE',
      cookie: guest.sessionCookie,
      token: roomKeys.guest,
    }),
  )
  assert.equal(guestRevoke.status, 403, 'Guest must not be allowed to revoke invitations')
})

test('scope leak: party members endpoint isolates members across rooms', async () => {
  const stack = setup()
  const hostA = await signIn(stack, 'host-a')
  const guestA = await signIn(stack, 'guest-a')
  const hostB = await signIn(stack, 'host-b')
  const guestB = await signIn(stack, 'guest-b')

  const roomA = await createRoom(stack, hostA.sessionCookie)
  const roomB = await createRoom(stack, hostB.sessionCookie)

  // Guest A joins Room A
  await stack.api(makeRequest('/api/party', { cookie: guestA.sessionCookie, token: roomA.guest }))
  // Guest B joins Room B
  await stack.api(makeRequest('/api/party', { cookie: guestB.sessionCookie, token: roomB.guest }))

  // Query members of Room A
  const membersARes = await stack.api(
    makeRequest('/api/party/members', { cookie: hostA.sessionCookie, token: roomA.guest }),
  )
  assert.equal(membersARes.status, 200)
  const membersA = ((await membersARes.json()) as { members: Array<{ accountId: string }> }).members
  const memberAIds = membersA.map((m) => m.accountId)

  assert.ok(memberAIds.includes(hostA.account.id), 'Room A must include Host A')
  assert.ok(memberAIds.includes(guestA.account.id), 'Room A must include Guest A')
  assert.equal(memberAIds.includes(hostB.account.id), false, 'Room A must not leak Host B')
  assert.equal(memberAIds.includes(guestB.account.id), false, 'Room A must not leak Guest B')

  // Query members of Room B
  const membersBRes = await stack.api(
    makeRequest('/api/party/members', { cookie: hostB.sessionCookie, token: roomB.guest }),
  )
  assert.equal(membersBRes.status, 200)
  const membersB = ((await membersBRes.json()) as { members: Array<{ accountId: string }> }).members
  const memberBIds = membersB.map((m) => m.accountId)

  assert.ok(memberBIds.includes(hostB.account.id), 'Room B must include Host B')
  assert.ok(memberBIds.includes(guestB.account.id), 'Room B must include Guest B')
  assert.equal(memberBIds.includes(hostA.account.id), false, 'Room B must not leak Host A')
  assert.equal(memberBIds.includes(guestA.account.id), false, 'Room B must not leak Guest A')
})

test('queue mutations reject stale revisions with 409 Conflict and suppress concurrent duplicate track requests', async () => {
  const stack = setup()
  const host = await signIn(stack, 'queue-host')
  const guest = await signIn(stack, 'queue-guest')

  const room = await createRoom(stack, host.sessionCookie)

  // Guest requests a track
  const req1 = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: room.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal(req1.status, 200)
  const req1Body = await req1.json()
  assert.deepEqual(req1Body.requests, ['sp-sun-1'])
  assert.equal(req1Body.revision, 2)

  // Guest attempts to queue the same track concurrently (duplicate suppression)
  const duplicateReq = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: guest.sessionCookie,
      token: room.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal(duplicateReq.status, 200)
  const dupBody = await duplicateReq.json()
  assert.deepEqual(dupBody.requests, ['sp-sun-1'])
  assert.equal(dupBody.revision, 2)

  // Host attempts to change current track with a STALE revision (passing revision 1 when room is at revision 2) -> 409 Conflict
  const staleChange = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { current: sunTrack(), dj: 'Gigi', revision: 1 },
    }),
  )
  assert.equal(staleChange.status, 409, 'Stale revision update must return 409 Conflict')

  // Host updates current track with matching revision (revision 2) -> 200 OK, revision becomes 3
  const validChange = await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { current: sunTrack(), dj: 'Gigi', revision: 2 },
    }),
  )
  assert.equal(validChange.status, 200)
  const validBody = await validChange.json()
  assert.equal(validBody.current, 'sp-sun-1')
  assert.equal(validBody.revision, 3)
})

test('queue moves reject guests, stale revisions and invalid input without changing the order', async () => {
  const stack = setup()
  const { sessionCookie: cookie } = await signIn(stack, 'move-host')
  const guest = await signIn(stack, 'move-guest')
  const { guest: token } = await createRoom(stack, cookie)
  for (const track of [sunTrack(), nightTrack()]) {
    const response = await stack.api(
      makeRequest('/api/party/requests', { method: 'POST', cookie, body: { track } }),
    )
    assert.equal(response.status, 200)
  }
  const move = (body: unknown, actor = cookie) =>
    stack.api(
      makeRequest('/api/party/requests/sp-night-1/move', {
        method: 'POST',
        cookie: actor,
        token,
        body,
      }),
    )
  const target = { beforeTrackId: 'sp-sun-1', revision: 3 }
  assert.equal((await move(target, guest.sessionCookie)).status, 403)
  assert.equal((await move({ ...target, revision: 2 })).status, 409)
  assert.equal((await move({ ...target, revision: '3' })).status, 400)
  assert.equal((await move({ ...target, beforeTrackId: 1 })).status, 400)
  const unchanged = await (await stack.api(makeRequest('/api/party', { cookie }))).json()
  assert.equal(unchanged.revision, 3)
  assert.deepEqual(unchanged.requests, ['sp-sun-1', 'sp-night-1'])
  const moved = await move(target)
  assert.equal(moved.status, 200)
  const updated = await moved.json()
  assert.equal(updated.revision, 4)
  assert.deepEqual(updated.requests, ['sp-night-1', 'sp-sun-1'])
})

test('guests can withdraw only their own queue entries and only at a matching revision', async () => {
  const stack = setup()
  const host = await signIn(stack, 'withdraw-host')
  const { sessionCookie: cookie } = await signIn(stack, 'withdraw-guest')
  const { guest: token } = await createRoom(stack, host.sessionCookie)
  const add = (actor: string, track: ReturnType<typeof realTrack>) =>
    stack.api(
      makeRequest('/api/party/requests', { method: 'POST', cookie: actor, token, body: { track } }),
    )
  await add(host.sessionCookie, sunTrack())
  await add(cookie, sunTrack()) // A duplicate does not transfer ownership.
  await add(cookie, nightTrack())
  const remove = (id: string, revision: number) =>
    stack.api(
      makeRequest(`/api/party/requests/${id}`, {
        method: 'DELETE',
        cookie,
        token,
        body: { revision },
      }),
    )
  assert.equal((await remove('sp-sun-1', 3)).status, 403)
  assert.equal((await remove('sp-night-1', 2)).status, 409)
  const withdrawn = await remove('sp-night-1', 3)
  assert.equal(withdrawn.status, 200)
  const room = await withdrawn.json()
  assert.deepEqual(room.requests, ['sp-sun-1'])
  assert.equal(room.revision, 4)
  const { events } = await (await stack.api(makeRequest('/api/playback/events', { cookie }))).json()
  assert.deepEqual(
    events
      .filter((event: { kind: string }) => event.kind === 'queue-remove')
      .map((event: { trackId: string }) => event.trackId),
    ['sp-night-1'],
  )
})

test('DELETE /api/party/requests/:trackId removes track from queue and emits queue-remove telemetry', async () => {
  const stack = setup()
  const host = await signIn(stack, 'delete-host')
  const room = await createRoom(stack, host.sessionCookie)

  // Queue two tracks
  await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { track: sunTrack() },
    }),
  )
  await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { track: nightTrack() },
    }),
  )

  const state1 = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }))
  ).json()
  assert.deepEqual(state1.requests, ['sp-sun-1', 'sp-night-1'])

  // Delete first track from queue
  const delRes = await stack.api(
    makeRequest('/api/party/requests/sp-sun-1', {
      method: 'DELETE',
      cookie: host.sessionCookie,
      token: room.guest,
    }),
  )
  assert.equal(delRes.status, 200)
  const state2 = await delRes.json()
  assert.deepEqual(state2.requests, ['sp-night-1'])

  // Verify telemetry recorded
  const telemetryRes = await stack.api(
    makeRequest('/api/playback/events', { cookie: host.sessionCookie }),
  )
  assert.equal(telemetryRes.status, 200)
  const events = (
    (await telemetryRes.json()) as { events: Array<{ kind: string; trackId: string }> }
  ).events
  assert.ok(events.some((e) => e.kind === 'queue-remove' && e.trackId === 'sp-sun-1'))
})

test('queue and chat are scoped to active DJ persona', async () => {
  const stack = setup()
  const host = await signIn(stack, 'dj-scope-host')
  const room = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })

  // Add track for Rusty
  await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { track: sunTrack() },
    }),
  )
  const rustyState = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }))
  ).json()
  assert.deepEqual(rustyState.requests, ['sp-sun-1'])

  // Switch DJ to The Iron Tyrant
  await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { current: realTrack(), dj: 'The Iron Tyrant', revision: rustyState.revision },
    }),
  )

  const ironState = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }))
  ).json()
  assert.equal(ironState.dj, 'The Iron Tyrant')
  assert.deepEqual(ironState.requests, []) // Iron Tyrant queue starts empty

  // Queue track for Iron Tyrant
  await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { track: metalTrack() },
    }),
  )
  const ironUpdated = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }))
  ).json()
  assert.deepEqual(ironUpdated.requests, ['sp-metal-1'])

  // Switch back to Rusty
  await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: room.guest,
      body: { current: realTrack(), dj: 'Rusty', revision: ironUpdated.revision },
    }),
  )
  const rustyRestored = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }))
  ).json()
  assert.deepEqual(rustyRestored.requests, ['sp-sun-1'])
})

test('first-time login seeds the default DJs as editable custom DJs and PUT updates name and prompt', async () => {
  const stack = setup()
  const user = await signIn(stack, 'first-time-dj-user')

  const list0 = await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  assert.equal(list0.status, 200)
  const initial = (await list0.json()) as {
    djs: Array<{ id: string; name: string; style: string; prompt: string | null }>
    total: number
    maxAllowed: number
  }
  assert.equal(initial.total, presetDjs.length)
  assert.equal(initial.maxAllowed, MAX_CUSTOM_DJS_PER_ACCOUNT)
  assert.deepEqual(
    initial.djs.map((dj) => [dj.name, dj.style, dj.prompt]),
    presetDjs.map((preset) => [preset.dj, preset.style, preset.prompt]),
  )

  const seededId = initial.djs[0].id
  const renameRes = await stack.api(
    makeRequest(`/api/djs/${seededId}`, {
      method: 'PUT',
      cookie: user.sessionCookie,
      body: {
        name: 'Steel DJ',
        prompt: 'Announce each song with aggressive metal facts.',
      },
    }),
  )
  assert.equal(renameRes.status, 200)
  const updated = (await renameRes.json()) as { id: string; name: string; prompt: string | null }
  assert.equal(updated.id, seededId)
  assert.equal(updated.name, 'Steel DJ')
  assert.equal(updated.prompt, 'Announce each song with aggressive metal facts.')

  const list1 = await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  const afterEdit = (await list1.json()) as {
    djs: Array<{ name: string; prompt: string | null }>
    total: number
  }
  assert.equal(afterEdit.total, presetDjs.length)
  const edited = afterEdit.djs.find((dj) => dj.name === 'Steel DJ')
  assert.equal(edited?.prompt, 'Announce each song with aggressive metal facts.')
})

test('a tier allowance below the ceiling limits custom DJs and is reported as maxAllowed', async (t) => {
  setConfigForTesting({ tiers: { free: { maxCustomDjs: 2 } } })
  t.after(resetConfigForTesting)
  const stack = setup()
  const user = await signIn(stack, 'tier-dj-user')
  const list = await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  const listed = (await list.json()) as { total: number; maxAllowed: number }
  // Seeding stops at the allowance: Rusty and Gigi, not Vex.
  assert.equal(listed.total, 2)
  assert.equal(listed.maxAllowed, 2)

  const create = (name: string) =>
    stack.api(
      makeRequest('/api/djs', {
        method: 'POST',
        cookie: user.sessionCookie,
        body: { name, style: 'Pop' },
      }),
    )
  const refused = await create('Third DJ')
  assert.equal(refused.status, 400)
  assert.equal((await refused.json()).error, 'Maximum of 2 custom DJs per account reached')
})

test('custom DJ endpoints allow CRUD, arbitrary renaming, and enforce the custom DJ ceiling', async () => {
  const stack = setup()
  const user = await signIn(stack, 'custom-dj-user')

  // First-time accounts are seeded with the default DJs as editable custom DJs
  const list0 = await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  assert.equal(list0.status, 200)
  const initial = (await list0.json()) as {
    djs: Array<{ id: string; name: string }>
    total: number
    maxAllowed: number
  }
  assert.equal(initial.total, presetDjs.length)
  assert.equal(initial.maxAllowed, MAX_CUSTOM_DJS_PER_ACCOUNT)
  assert.equal(initial.djs[0].name, 'Rusty')
  const seededId = initial.djs[0].id

  // Create DJ 2
  const create1 = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { name: 'Heavy Metal Gigi', prompt: 'Announce heavy metal trivia', style: 'Metal' },
    }),
  )
  assert.equal(create1.status, 201)
  const dj1 = (await create1.json()) as { id: string; name: string }
  assert.equal(dj1.name, 'Heavy Metal Gigi')

  // Create DJ 3 with a 4000-character prompt (MAX_CUSTOM_DJ_PROMPT_LENGTH)
  const prompt4000 = 'x'.repeat(4000)
  const create2 = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { name: 'Chill Vex', prompt: prompt4000, style: 'Ambient' },
    }),
  )
  assert.equal(create2.status, 201)
  const dj2 = (await create2.json()) as { id: string; name: string; prompt: string }
  assert.equal(dj2.prompt.length, 4000)

  // Attempting to create a DJ with 4001 characters returns 400 Bad Request
  const tooLongCreate = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { name: 'Too Long DJ', prompt: 'x'.repeat(4001), style: 'Ambient' },
    }),
  )
  assert.equal(tooLongCreate.status, 400)

  // The seeded DJs plus the 2 created
  const seeded = presetDjs.length
  const list3 = await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  assert.equal(list3.status, 200)
  const list3Data = (await list3.json()) as { djs: Array<{ name: string }>; total: number }
  assert.equal(list3Data.total, seeded + 2)
  assert.equal(list3Data.djs.length, seeded + 2)

  // Fill the remaining slots up to the ceiling
  for (let n = seeded + 3; n <= MAX_CUSTOM_DJS_PER_ACCOUNT; n++) {
    const filler = await stack.api(
      makeRequest('/api/djs', {
        method: 'POST',
        cookie: user.sessionCookie,
        body: { name: `Filler DJ ${n}`, style: 'Pop' },
      }),
    )
    assert.equal(filler.status, 201, `DJ ${n} must be created`)
  }

  // One DJ past the ceiling must return 400 Bad Request
  const createExcess = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { name: 'Excess DJ', prompt: 'Should fail', style: 'Pop' },
    }),
  )
  assert.equal(createExcess.status, 400)
  const errBody = await createExcess.json()
  assert.match(errBody.error, new RegExp(`Maximum of ${MAX_CUSTOM_DJS_PER_ACCOUNT} custom DJs`))

  // Update / Rename the seeded DJ and DJ 1
  const renameSeeded = await stack.api(
    makeRequest(`/api/djs/${seededId}`, {
      method: 'PUT',
      cookie: user.sessionCookie,
      body: { name: 'Disco Rusty', style: 'Disco' },
    }),
  )
  assert.equal(renameSeeded.status, 200)
  const dj3 = (await renameSeeded.json()) as { id: string; name: string }
  assert.equal(dj3.name, 'Disco Rusty')

  const renameRes = await stack.api(
    makeRequest(`/api/djs/${dj1.id}`, {
      method: 'PUT',
      cookie: user.sessionCookie,
      body: { name: 'Thrash Metal Gigi', style: 'Thrash Metal' },
    }),
  )
  assert.equal(renameRes.status, 200)
  const renamedDj = (await renameRes.json()) as { name: string; style: string }
  assert.equal(renamedDj.name, 'Thrash Metal Gigi')
  assert.equal(renamedDj.style, 'Thrash Metal')

  // Delete DJ 2
  const deleteRes = await stack.api(
    makeRequest(`/api/djs/${dj2.id}`, {
      method: 'DELETE',
      cookie: user.sessionCookie,
    }),
  )
  assert.equal(deleteRes.status, 200)

  // One slot is free again
  const listAfterDelete = await (
    await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  ).json()
  assert.equal(listAfterDelete.total, MAX_CUSTOM_DJS_PER_ACCOUNT - 1)

  // Another account cannot access or mutate user's DJs
  const other = await signIn(stack, 'other-dj-user')
  const unauthorizedPut = await stack.api(
    makeRequest(`/api/djs/${dj1.id}`, {
      method: 'PUT',
      cookie: other.sessionCookie,
      body: { name: 'Hacked DJ' },
    }),
  )
  assert.equal(unauthorizedPut.status, 404)

  // Scope-leak check (#107): other account only sees its own seeded DJs, never the user's
  const otherList = await stack.api(makeRequest('/api/djs', { cookie: other.sessionCookie }))
  assert.equal(otherList.status, 200)
  const otherData = (await otherList.json()) as {
    djs: Array<{ id: string; name: string }>
    total: number
  }
  assert.equal(otherData.total, presetDjs.length)
  assert.equal(otherData.djs[0].name, 'Rusty')
  assert.notEqual(otherData.djs[0].id, seededId)
  assert.notEqual(otherData.djs[0].id, dj1.id)

  // Duplicate-name rejection (#108): creating a DJ with an existing name returns 409 Conflict
  const duplicateCreate = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: user.sessionCookie,
      body: { name: 'Thrash Metal Gigi', style: 'Heavy Metal' },
    }),
  )
  assert.equal(duplicateCreate.status, 409, 'Duplicate DJ name on create must return 409')

  // Duplicate-name rejection (#108): renaming a DJ to an existing DJ name returns 409 Conflict
  const duplicateRename = await stack.api(
    makeRequest(`/api/djs/${dj3.id}`, {
      method: 'PUT',
      cookie: user.sessionCookie,
      body: { name: 'Thrash Metal Gigi' },
    }),
  )
  assert.equal(duplicateRename.status, 409, 'Duplicate DJ name on rename must return 409')
})

test('GET /api/profile returns synthesised musical taste profile derived from play history', async () => {
  const stack = setup()
  const user = await signIn(stack, 'profile-user')

  // Record some plays
  const room = await createRoom(stack, user.sessionCookie)
  await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: user.sessionCookie,
      token: room.guest,
      body: { current: nightTrack(), dj: 'Rusty' },
    }),
  )
  await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: user.sessionCookie,
      token: room.guest,
      body: { current: metalTrack(), dj: 'Rusty' },
    }),
  )

  const profileRes = await stack.api(makeRequest('/api/profile', { cookie: user.sessionCookie }))
  assert.equal(profileRes.status, 200)
  const profile = (await profileRes.json()) as {
    profile: { topGenres: string[]; discoveryPosture: string }
  }
  assert.ok(Array.isArray(profile.profile.topGenres))
  assert.equal(profile.profile.discoveryPosture, 'balanced')
})

test('POST /api/insights requires authentication', async () => {
  const stack = setup()
  const unauthenticated = await stack.api(
    makeRequest('/api/insights', { method: 'POST', body: { kind: 'dna' } }),
  )
  assert.equal(unauthenticated.status, 401)
  assert.deepEqual(await unauthenticated.json(), {
    error: 'Sign in with Spotify to use Encore',
  })
})

test('POST /api/insights requires ListenBrainz sharing consent for Musical DNA', async () => {
  const stack = setup({ handler: listeningHandler('ok') })
  const { sessionCookie } = await signIn(stack, 'dna-consent')

  const notConnected = await stack.api(
    makeRequest('/api/insights', {
      method: 'POST',
      cookie: sessionCookie,
      body: { kind: 'dna' },
    }),
  )
  assert.equal(notConnected.status, 200)
  assert.deepEqual(await notConnected.json(), {
    status: 'consent_required',
    origin: 'connected',
    method: 'none',
    dna: null,
  })

  await connectListenBrainz(stack, sessionCookie, true)
  const sharingOff = await stack.api(
    makeRequest('/api/listening/listenbrainz', {
      method: 'POST',
      cookie: sessionCookie,
      body: { shareForAi: false },
    }),
  )
  assert.equal((await sharingOff.json()).shareForAi, false)

  const consentRequired = await stack.api(
    makeRequest('/api/insights', {
      method: 'POST',
      cookie: sessionCookie,
      body: { kind: 'dna' },
    }),
  )
  assert.equal(consentRequired.status, 200)
  assert.deepEqual(await consentRequired.json(), {
    status: 'consent_required',
    origin: 'connected',
    method: 'none',
    dna: null,
  })
})

test('POST /api/insights returns verified Musical DNA when sharing is permitted', async () => {
  const stack = setup({ handler: listeningHandler('ok') })
  const { sessionCookie } = await signIn(stack, 'dna-ready')
  await connectListenBrainz(stack, sessionCookie, true)

  const invalid = await stack.api(
    makeRequest('/api/insights', {
      method: 'POST',
      cookie: sessionCookie,
      body: { kind: 'connection' },
    }),
  )
  assert.equal(invalid.status, 400, 'connection insights were retired')

  const response = await stack.api(
    makeRequest('/api/insights', {
      method: 'POST',
      cookie: sessionCookie,
      body: { kind: 'dna' },
    }),
  )
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.status, 'ready')
  assert.equal(body.origin, 'connected')
  assert.equal(body.method, 'rules')
  assert.ok(body.dna)
  assert.equal(body.dna.totalTracks, 2)
  assert.equal(body.dna.uniqueArtists, 2)
  assert.ok(Array.isArray(body.dna.topGenres))
  assert.ok(Array.isArray(body.dna.patterns))
  // Two distinct artists with one track each: descriptive summary only.
  assert.deepEqual(body.dna.patterns, [])
})

// Phase 8 MU3: unexpected track connection discovery.
test('the retired connection insight and cross-participant endpoint are gone', async () => {
  const stack = setup()
  const { sessionCookie } = await signIn(stack, 'no-connections')
  const insight = await stack.api(
    makeRequest('/api/insights', {
      method: 'POST',
      cookie: sessionCookie,
      body: { kind: 'connection', currentTrackId: 'sp-red-1' },
    }),
  )
  assert.equal(insight.status, 400)
  const party = await stack.api(
    makeRequest('/api/party/connections', { method: 'POST', cookie: sessionCookie, body: {} }),
  )
  assert.equal(party.status, 404)
})

test('the retired room sharing and consensus endpoints are gone', async () => {
  const stack = setup()
  const host = await signIn(stack, 'retired-host')
  const keys = await createRoom(stack, host.sessionCookie)
  for (const path of ['/api/party/sharing', '/api/party/consensus']) {
    const response = await stack.api(
      makeRequest(path, {
        method: 'POST',
        cookie: host.sessionCookie,
        token: keys.guest,
        body: { optedIn: true },
      }),
    )
    assert.equal(response.status, 404, path)
  }
})

test('host-only rotation resolves by genre, excluding current, without sending user or room metadata', async () => {
  const stack = setup({
    handler: async (url) => {
      // The room DJ's own genre (Rusty: rock), never the browser's.
      assert.equal(new URL(url).searchParams.get('q'), 'genre:"rock"')
      return json({
        tracks: {
          items: ['sp-red-1', 'different'].map((id) => ({
            id,
            name: id,
            uri: 'spotify:track:' + id,
            artists: [{ name: 'Band' }],
            album: { images: [{ url: `https://i.scdn.co/image/${id}` }] },
            duration_ms: 120000,
          })),
        },
      })
    },
  })
  const host = await signIn(stack, 'host')
  const guest = await signIn(stack, 'guest')
  const keys = await (
    await stack.api(
      makeRequest('/api/party', {
        method: 'POST',
        cookie: host.sessionCookie,
        body: { dj: 'Rusty', current: realTrack() },
      }),
    )
  ).json()
  const ask = (cookie: string, genre = 'metal') =>
    stack.api(
      makeRequest('/api/party/rotation', {
        method: 'POST',
        cookie,
        token: keys.guest,
        body: { genre, offset: 0 },
      }),
    )
  assert.equal((await ask(guest.sessionCookie)).status, 403)
  assert.equal((await ask(host.sessionCookie, 'arbitrary input')).status, 400)
  const response = await ask(host.sessionCookie)
  assert.equal(response.status, 200)
  const { track } = await response.json()
  assert.equal(track.id, 'different')
  assert.equal(track.albumArtUrl, 'https://i.scdn.co/image/different')
})

test('the AI DJ picks the queue song first; the genre search is only the fallback', async () => {
  const requests: PickRequest[] = []
  let pickNothing = false
  const picker: DjPicker = {
    next: async (request) => {
      requests.push(request)
      if (pickNothing) return null
      return {
        track: {
          id: 'b182',
          provider: 'spotify',
          uri: 'spotify:track:b182',
          title: 'All the Small Things',
          artist: 'blink-182',
        },
        reason: 'Pure pop punk joy.',
      }
    },
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const genreSearches: string[] = []
  const stack = setup({
    picker,
    handler: async (url) => {
      if (url.startsWith('https://api.listenbrainz.org/'))
        return json({
          payload: {
            listens: [
              {
                listened_at: 1710500400,
                track_metadata: { track_name: 'Ocean Avenue', artist_name: 'Yellowcard' },
              },
            ],
          },
        })
      genreSearches.push(new URL(url).searchParams.get('q') ?? '')
      return json({
        tracks: {
          items: [
            {
              id: 'genre-1',
              name: 'Genre Song',
              uri: 'spotify:track:genre-1',
              artists: [{ name: 'Band' }],
              duration_ms: 200000,
            },
          ],
        },
      })
    },
  })
  const host = await signIn(stack, 'picks-host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const rotate = () =>
    stack.api(
      makeRequest('/api/party/rotation', {
        method: 'POST',
        cookie: host.sessionCookie,
        token: keys.guest,
        body: { genre: 'pop punk', offset: 0 },
      }),
    )
  const picked = await (await rotate()).json()
  assert.deepEqual(
    { id: picked.track.id, reason: picked.reason },
    { id: 'b182', reason: 'Pure pop punk joy.' },
  )
  assert.deepEqual(genreSearches, [], 'no genre search when the DJ picks')
  const [first] = requests
  assert.equal(first.dj, 'Rusty')
  assert.ok(first.excluded.has(realTrack().id), 'the current song is never picked')

  pickNothing = true
  const fallback = await (await rotate()).json()
  assert.equal(fallback.track.id, 'genre-1')
  // The room DJ's genre (Rusty: rock), not the genre the browser sent.
  assert.deepEqual(genreSearches, ['genre:"rock"'])
})

test('Ask DJ for next answers with the AI DJ pick and its in-character reason', async () => {
  const picker: DjPicker = {
    next: async () => ({
      track: {
        id: 'nfg',
        provider: 'spotify',
        uri: 'spotify:track:nfg',
        title: 'My Friends Over You',
        artist: 'New Found Glory',
      },
      reason: 'Singalong chorus incoming, mate!',
    }),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'ask-host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const response = await stack.api(
    makeRequest('/api/party/recommendation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: {},
    }),
  )
  assert.equal(response.status, 200)
  const recommendation = await response.json()
  assert.equal(recommendation.source, 'model')
  assert.equal(recommendation.track.id, 'nfg')
  assert.equal(recommendation.reason, 'Singalong chorus incoming, mate!')
})

test('a DJ rotation pick quietly starts cover discovery for its artist and room DJ', async () => {
  const discovered: Array<{ roomId: string; dj: string; artist: string }> = []
  const covers: CoverScout = {
    discover: async (input) => {
      discovered.push(input)
    },
    pick: async () => null,
  }
  const stack = setup({
    covers,
    handler: async () =>
      json({
        tracks: {
          items: [
            {
              id: 'adtr-1',
              name: 'The Downfall of Us All',
              uri: 'spotify:track:adtr-1',
              artists: [{ name: 'A Day to Remember' }],
              duration_ms: 200000,
            },
          ],
        },
      }),
  })
  const host = await signIn(stack, 'host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const response = await stack.api(
    makeRequest('/api/party/rotation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { genre: 'metal', offset: 0 },
    }),
  )
  assert.equal(response.status, 200)
  const party = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: keys.guest }))
  ).json()
  assert.deepEqual(discovered, [{ roomId: party.id, dj: 'Rusty', artist: 'A Day to Remember' }])
})

test('each custom DJ keeps its own cover suggestion interval from the offered choices', async () => {
  const stack = setup()
  const user = await signIn(stack, 'covers')
  const created = await (
    await stack.api(
      makeRequest('/api/djs', {
        method: 'POST',
        cookie: user.sessionCookie,
        body: { name: 'Punk', style: 'Pop punk' },
      }),
    )
  ).json()
  assert.equal(created.coverIntervalMinutes, null, 'new DJs use the configured default')
  const save = (coverIntervalMinutes: unknown) =>
    stack.api(
      makeRequest('/api/djs/' + created.id, {
        method: 'PUT',
        cookie: user.sessionCookie,
        body: { coverIntervalMinutes },
      }),
    )
  for (const minutes of [0, 15, 60]) {
    const saved = await save(minutes)
    assert.equal(saved.status, 200)
    assert.equal((await saved.json()).coverIntervalMinutes, minutes)
  }
  assert.equal((await save(20)).status, 400)
  const listed = await (
    await stack.api(makeRequest('/api/djs', { cookie: user.sessionCookie }))
  ).json()
  const punk = listed.djs.find((dj: { id: string }) => dj.id === created.id)
  assert.equal(punk.coverIntervalMinutes, 60)
  assert.equal(punk.style, 'Pop punk', 'changing the interval leaves the rest alone')
})

test('the DJ queue depth reaches the host page and DJ picks queue behind requests', async (t) => {
  setConfigForTesting({ dj: { queueDepth: 3 } })
  t.after(resetConfigForTesting)
  const stack = setup()
  const host = await signIn(stack, 'host')
  const guest = await signIn(stack, 'guest')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const add = (cookie: string, track: object, djPick?: boolean) =>
    stack.api(
      makeRequest('/api/party/requests', {
        method: 'POST',
        cookie,
        token: keys.guest,
        body: djPick === undefined ? { track } : { track, djPick },
      }),
    )
  const party = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: keys.guest }))
  ).json()
  assert.equal(party.queueDepth, 3)
  assert.equal((await add(guest.sessionCookie, sunTrack(), true)).status, 403, 'host-only flag')
  assert.equal((await add(host.sessionCookie, metalTrack(), true)).status, 200)
  const requested = await (await add(guest.sessionCookie, sunTrack())).json()
  assert.deepEqual(requested.requests, [sunTrack().id, metalTrack().id])
})

test('rotation never picks a song already queued for the DJ', async () => {
  const stack = setup({
    handler: async () =>
      json({
        tracks: {
          items: ['queued-pick', 'fresh-pick'].map((id) => ({
            id,
            name: id,
            uri: 'spotify:track:' + id,
            artists: [{ name: 'Band' }],
            duration_ms: 120000,
          })),
        },
      }),
  })
  const host = await signIn(stack, 'host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const queued = {
    ...sunTrack(),
    id: 'queued-pick',
    uri: 'spotify:track:queued-pick',
  }
  const add = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { track: queued, djPick: true },
    }),
  )
  assert.equal(add.status, 200)
  const response = await stack.api(
    makeRequest('/api/party/rotation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { genre: 'metal', offset: 0 },
    }),
  )
  assert.equal((await response.json()).track.id, 'fresh-pick')
})

test('the host prepares song packages; a due announcement is posted and voiced as its song starts', async (t) => {
  setConfigForTesting({
    dj: { commentaryIntervalMs: 60000 },
    secrets: { openRouterApiKey: 'test-key' },
  })
  t.after(resetConfigForTesting)
  const posted: AnnouncementDelivery[] = []
  const packager = createSongPackager({
    writeComment: async ({ track, next }) => `[excited] ${track.title}, then ${next?.title}`,
    render: async () => ({ bytes: new Uint8Array([7, 7]), contentType: 'audio/mpeg' }),
    announce: (delivery) => {
      posted.push(delivery)
    },
  })
  const stack = setup({ packager })
  const host = await signIn(stack, 'host')
  const guest = await signIn(stack, 'guest')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const call = (cookie: string, path: string, body?: object) =>
    stack.api(makeRequest(path, { method: body ? 'POST' : 'GET', cookie, token: keys.guest, body }))
  for (const track of [sunTrack(), metalTrack()]) {
    assert.equal((await call(host.sessionCookie, '/api/party/requests', { track })).status, 200)
  }
  assert.equal((await call(guest.sessionCookie, '/api/party/dj/prepare', {})).status, 403)
  assert.equal(
    (await call(host.sessionCookie, '/api/party/dj/prepare', { startsInMs: -1 })).status,
    400,
  )
  const prepared = await (
    await call(host.sessionCookie, '/api/party/dj/prepare', { startsInMs: 30000 })
  ).json()
  assert.deepEqual(
    prepared.packages.map((p: { trackId: string }) => p.trackId),
    [sunTrack().id, metalTrack().id],
  )
  await new Promise((resolve) => setImmediate(resolve))
  const party = await (await call(host.sessionCookie, '/api/party')).json()
  assert.equal(party.djVoice, true, 'the server voices announcements, so no browser speech')
  const started = await call(host.sessionCookie, '/api/party/current', {
    dj: 'Rusty',
    current: sunTrack(),
    revision: party.revision,
  })
  assert.equal(started.status, 200)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].text, `[excited] ${sunTrack().title}, then ${metalTrack().title}`)
  assert.equal(posted[0].audio, true)
  const clipPath = `/api/party/dj/announcements/${posted[0].announcementId}/audio`
  assert.equal((await call(guest.sessionCookie, clipPath)).status, 403)
  const clip = await call(host.sessionCookie, clipPath)
  assert.equal(clip.status, 200)
  assert.equal(clip.headers.get('content-type'), 'audio/mpeg')
  assert.equal(clip.headers.get('cache-control'), 'no-store')
  assert.deepEqual([...new Uint8Array(await clip.arrayBuffer())], [7, 7])
  assert.equal(
    (await call(host.sessionCookie, '/api/party/dj/announcements/nope/audio')).status,
    404,
  )
})

test('a slow AI DJ pick gives way to the genre search within the request time limit', async (t) => {
  setConfigForTesting({ dj: { pickTimeoutMs: 50 } })
  t.after(resetConfigForTesting)
  const signals: (AbortSignal | undefined)[] = []
  const picker: DjPicker = {
    // Never answers, like an AI model that runs past the request time limit.
    // The AI keeps working for the room, but this request gives up its turn.
    next: (request) => {
      signals.push(request.signal)
      return new Promise(() => {})
    },
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({
    picker,
    handler: async () =>
      json({
        tracks: {
          items: [
            {
              id: 'genre-1',
              name: 'Genre Song',
              uri: 'spotify:track:genre-1',
              artists: [{ name: 'Band' }],
              duration_ms: 200000,
            },
          ],
        },
      }),
  })
  const host = await signIn(stack, 'slow-pick-host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const started = performance.now()
  const response = await stack.api(
    makeRequest('/api/party/rotation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { genre: 'pop punk', offset: 0 },
    }),
  )
  assert.equal(response.status, 200)
  assert.equal((await response.json()).track.id, 'genre-1')
  assert.ok(performance.now() - started < 2000, 'the fallback must not wait for the slow pick')
  assert.equal(signals.length, 1)
  assert.equal(signals[0]?.aborted, true, 'the timed-out pick is told to take nothing')
})

// The host's mute list: songs and artists the DJ must never pick.
const muteTrack = (id: string, title: string, artist: string) => ({
  id,
  provider: 'spotify' as const,
  uri: `spotify:track:${id}`,
  title,
  artist,
  durationMs: 200000,
})

test('muted artists are private to each account and can be unmuted', async () => {
  const stack = setup()
  const host = await signIn(stack, 'mute-list-host')
  const other = await signIn(stack, 'mute-list-other')
  const mute = await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { artist: 'The Afterhours' },
    }),
  )
  assert.equal(mute.status, 201)
  const created = await mute.json()
  assert.equal(created.artistKey, 'afterhours')
  const list = async (cookie: string) =>
    (
      await (await stack.api(makeRequest('/api/library/muted-artists', { cookie }))).json()
    ).artists.map((a: { artistName: string }) => a.artistName)
  assert.deepEqual(await list(host.sessionCookie), ['The Afterhours'])
  assert.deepEqual(await list(other.sessionCookie), [])
  const bad = await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { artist: '   ' },
    }),
  )
  assert.equal(bad.status, 400)
  const unmute = await stack.api(
    makeRequest('/api/library/muted-artists/afterhours', {
      method: 'DELETE',
      cookie: host.sessionCookie,
    }),
  )
  assert.deepEqual(await unmute.json(), { unmuted: true })
  assert.deepEqual(await list(host.sessionCookie), [])
})

test('muting removes the DJ picks it covers from the host room; people keep their requests', async () => {
  const stack = setup()
  const host = await signIn(stack, 'mute-clean-host')
  const guest = await signIn(stack, 'mute-clean-guest')
  const room = await createRoom(stack, host.sessionCookie)
  const queue = async (cookie: string, track: ReturnType<typeof muteTrack>, djPick: boolean) =>
    assert.equal(
      (
        await stack.api(
          makeRequest('/api/party/requests', {
            method: 'POST',
            cookie,
            token: room.guest,
            body: { track, ...(djPick ? { djPick: true } : {}) },
          }),
        )
      ).status,
      200,
    )
  await queue(guest.sessionCookie, muteTrack('p-req', 'Nightmare', 'Polaris'), false)
  await queue(host.sessionCookie, muteTrack('p-dj', 'Masochist', 'Polaris'), true)
  await queue(host.sessionCookie, muteTrack('a-dj', 'Blackhole', 'Architects'), true)
  await queue(host.sessionCookie, muteTrack('e-dj', 'Gungrave', 'ERRA'), true)
  const requests = async () =>
    (
      await (
        await stack.api(
          makeRequest('/api/party', { cookie: host.sessionCookie, token: room.guest }),
        )
      ).json()
    ).requests
  assert.deepEqual(await requests(), ['p-req', 'p-dj', 'a-dj', 'e-dj'])

  await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { artist: 'Polaris' },
    }),
  )
  assert.deepEqual(await requests(), ['p-req', 'a-dj', 'e-dj'], "the guest's request stays")

  await stack.api(
    makeRequest('/api/library/muted', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { trackId: 'a-dj', title: 'Blackhole', artist: 'Architects' },
    }),
  )
  assert.deepEqual(await requests(), ['p-req', 'e-dj'])
})

test('the DJ can never queue a muted song or artist, but people still can', async () => {
  const stack = setup()
  const host = await signIn(stack, 'mute-gate-host')
  const room = await createRoom(stack, host.sessionCookie)
  await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { artist: 'Polaris' },
    }),
  )
  const add = (djPick: boolean) =>
    stack.api(
      makeRequest('/api/party/requests', {
        method: 'POST',
        cookie: host.sessionCookie,
        token: room.guest,
        body: {
          track: muteTrack('p-1', 'Nightmare', 'Polaris'),
          ...(djPick ? { djPick: true } : {}),
        },
      }),
    )
  const refused = await add(true)
  assert.equal(refused.status, 422)
  assert.match((await refused.json()).error, /mute list/)
  assert.equal((await add(false)).status, 200, "a person's own request is not blocked")
})

test("the DJ's picks and suggestions skip the host's muted songs and artists", async () => {
  let aiTrack = muteTrack('ai-p', 'Nightmare', 'Polaris')
  const picker: DjPicker = {
    next: async () => ({ track: aiTrack, reason: 'Heavy.' }),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const genreItems = [
    {
      id: 'g-p',
      name: 'Masochist',
      uri: 'spotify:track:g-p',
      artists: [{ name: 'Polaris' }],
      duration_ms: 200000,
    },
    {
      id: 'g-ok',
      name: 'Gungrave',
      uri: 'spotify:track:g-ok',
      artists: [{ name: 'ERRA' }],
      duration_ms: 200000,
    },
  ]
  const stack = setup({ picker, handler: async () => json({ tracks: { items: genreItems } }) })
  const host = await signIn(stack, 'mute-pick-host')
  const room = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { artist: 'Polaris' },
    }),
  )
  const call = async (path: string, body: unknown) =>
    (
      await stack.api(
        makeRequest(path, { method: 'POST', cookie: host.sessionCookie, token: room.guest, body }),
      )
    ).json()
  // The AI's pick by a muted artist is skipped; the genre search skips one too.
  const rotation = await call('/api/party/rotation', { genre: 'metalcore', offset: 0 })
  assert.equal(rotation.track.id, 'g-ok')
  const suggestion = await call('/api/party/recommendation', {})
  assert.notEqual(suggestion.track?.artist, 'Polaris')
  // A muted song is skipped the same way.
  aiTrack = muteTrack('ai-ok', 'Blackhole', 'Architects')
  await stack.api(
    makeRequest('/api/library/muted', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { trackId: 'ai-ok', title: 'Blackhole', artist: 'Architects' },
    }),
  )
  // Mutes apply on top of the cached genre page: muting its last song leaves nothing.
  await stack.api(
    makeRequest('/api/library/muted', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { trackId: 'g-ok', title: 'Gungrave', artist: 'ERRA' },
    }),
  )
  const none = await call('/api/party/rotation', { genre: 'metalcore', offset: 0 })
  assert.equal(none.track, null, 'nothing left that is not muted')
})

// Proactive picks (the queue top-up and Request suggestion) come only from the
// current DJ's genre: no chat history, listening taste or room history.
async function blastBeatsRoom(stack: Stack, code: string) {
  const host = await signIn(stack, code)
  const created = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { name: 'DJ Blast Beats', prompt: 'Heavy riffs.', style: 'Metalcore' },
    }),
  )
  assert.equal(created.status, 201)
  const keys = await createRoom(stack, host.sessionCookie, {
    dj: 'DJ Blast Beats',
    current: realTrack(),
  })
  const post = async (path: string, body: unknown) =>
    stack.api(
      makeRequest(path, { method: 'POST', cookie: host.sessionCookie, token: keys.guest, body }),
    )
  return { host, keys, post }
}

const genreHit = (id: string, name: string, artist: string) => ({
  id,
  name,
  uri: `spotify:track:${id}`,
  artists: [{ name: artist }],
  duration_ms: 200000,
})

test("the queue top-up searches the room DJ's own genre, whatever the browser sends", async () => {
  const searches: string[] = []
  const stack = setup({
    handler: async (url) => {
      searches.push(new URL(url).searchParams.get('q') ?? '')
      return json({ tracks: { items: [genreHit('mc-1', 'The Sinner', 'Memphis May Fire')] } })
    },
  })
  const room = await blastBeatsRoom(stack, 'genre-top-up-host')
  // A browser that has not loaded the custom DJs sends the wrong genre.
  const response = await room.post('/api/party/rotation', { genre: 'dance', offset: 0 })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).track.id, 'mc-1')
  assert.deepEqual(searches, ['genre:"metalcore"'])
})

test('the AI picker is given only the DJ, never chat, taste, history or the current song', async () => {
  const requests: Record<string, unknown>[] = []
  const picker: DjPicker = {
    next: async (request) => {
      requests.push(request as unknown as Record<string, unknown>)
      return { track: muteTrack('mc-ai', 'Nightmare', 'Polaris') }
    },
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker })
  const room = await blastBeatsRoom(stack, 'genre-picker-host')
  await room.post('/api/party/rotation', { genre: 'dance', offset: 0 })
  await room.post('/api/party/recommendation', {})
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.dj, 'DJ Blast Beats')
    for (const key of ['taste', 'recent', 'current'])
      assert.equal(key in request, false, `a proactive pick must not carry ${key}`)
  }
})

test("Request suggestion picks in the DJ's genre and never from the room's history", async () => {
  const items = [genreHit('mc-2', 'Hollow Bodies', 'blessthefall')]
  const searches: string[] = []
  const stack = setup({
    handler: async (url) => {
      searches.push(new URL(url).searchParams.get('q') ?? '')
      return json({ tracks: { items } })
    },
  })
  const room = await blastBeatsRoom(stack, 'genre-suggest-host')
  // A pop punk song in the room's history (queued earlier by a person).
  await room.post('/api/party/requests', { track: muteTrack('pp-1', 'Dumpweed', 'blink-182') })
  const suggestion = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(suggestion.track.id, 'mc-2')
  assert.equal(suggestion.dj, 'DJ Blast Beats')
  assert.deepEqual(searches, ['genre:"metalcore"'])
})

test('when the genre has nothing to offer, Request suggestion says so rather than reaching outside it', async () => {
  const stack = setup({ handler: async () => json({ tracks: { items: [] } }) })
  const room = await blastBeatsRoom(stack, 'genre-empty-host')
  await room.post('/api/party/requests', { track: muteTrack('pp-1', 'Dumpweed', 'blink-182') })
  const none = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(none.track, undefined)
  assert.match(none.reason, /metalcore/i)
})

test("the genre search uses the listener's market and skips songs not written in Latin script", async () => {
  const markets: (string | null)[] = []
  const items = [
    genreHit('ru-1', 'Наш рай', 'RECODA'),
    genreHit('jp-1', 'Seishun', 'バンド'),
    genreHit('mc-3', 'Fake Your Death', 'Polaris'),
  ]
  const stack = setup({
    handler: async (url) => {
      markets.push(new URL(url).searchParams.get('market'))
      return json({ tracks: { items } })
    },
  })
  const room = await blastBeatsRoom(stack, 'genre-latin-host')
  const rotation = await (
    await room.post('/api/party/rotation', { genre: 'metalcore', offset: 0 })
  ).json()
  assert.equal(rotation.track.id, 'mc-3')
  const suggestion = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(suggestion.track.id, 'mc-3')
  assert.deepEqual(markets, ['from_token'])
})

test('a genre suggestion carries the DJ’s own line on why it was chosen, given only the DJ and the song', async () => {
  const asked: Record<string, unknown>[] = []
  const pitch: SuggestionPitch = async (input) => {
    asked.push(input as unknown as Record<string, unknown>)
    return 'Polaris keep the riffs tight and the chorus huge. Perfect for lifting the room.'
  }
  const stack = setup({
    pitch,
    handler: async () => json({ tracks: { items: [genreHit('mc-4', 'Masochist', 'Polaris')] } }),
  })
  const room = await blastBeatsRoom(stack, 'genre-pitch-host')
  const suggestion = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(
    suggestion.reason,
    'Polaris keep the riffs tight and the chorus huge. Perfect for lifting the room.',
  )
  assert.equal(asked.length, 1)
  assert.equal(asked[0].dj, 'DJ Blast Beats')
  assert.equal((asked[0].track as { id: string }).id, 'mc-4')
  for (const key of ['taste', 'recent', 'current', 'history', 'messages'])
    assert.equal(key in asked[0], false, `a suggestion pitch must not carry ${key}`)
})

test('a slow suggestion pitch gives way to the plain line within the request time limit', async (t) => {
  setConfigForTesting({ dj: { pitchTimeoutMs: 50 } })
  t.after(resetConfigForTesting)
  const stack = setup({
    // Never answers, like an AI model that runs past the request time limit.
    pitch: () => new Promise(() => {}),
    handler: async () => json({ tracks: { items: [genreHit('mc-5', 'Masochist', 'Polaris')] } }),
  })
  const room = await blastBeatsRoom(stack, 'genre-slow-pitch-host')
  const started = Date.now()
  const suggestion = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(suggestion.track.id, 'mc-5')
  assert.equal(suggestion.reason, 'Keeping the vibe going with Masochist by Polaris.')
  assert.ok(Date.now() - started < 2000, 'the suggestion does not wait on the pitch')
})

test("the DJ's batch warms when a room opens and when its DJ changes", async () => {
  const warmed: { roomId: string; dj: string; ownerId?: string }[] = []
  const picker: DjPicker = {
    next: async () => null,
    warm: (input) => void warmed.push(input),
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'warm-host')
  const keys = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  assert.equal(warmed.length, 1, 'opening a room warms its DJ')
  assert.equal(warmed[0].dj, 'Rusty')
  const roomId = warmed[0].roomId
  const party = await (
    await stack.api(makeRequest('/api/party', { cookie: host.sessionCookie, token: keys.guest }))
  ).json()
  assert.equal(party.id, roomId)
  // Switching DJ warms the new DJ; a request that keeps the DJ does not.
  await stack.api(
    makeRequest('/api/party/current', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { dj: 'Gigi', revision: party.revision },
    }),
  )
  assert.deepEqual(warmed.slice(1), [{ roomId, dj: 'Gigi', ownerId: warmed[0].ownerId }])
  assert.ok(warmed[0].ownerId, 'a warm names the room owner, whose seed it can start from')
})

test('Request suggestion traces each step: the AI pick, the genre search and the pitch', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const picker: DjPicker = {
    next: async () => null,
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({
    picker,
    logger,
    pitch: async () => 'Fits the room.',
    handler: async () => json({ tracks: { items: [genreHit('mc-6', 'Masochist', 'Polaris')] } }),
  })
  const room = await blastBeatsRoom(stack, 'genre-trace-host')
  await room.post('/api/party/recommendation', {})
  const records = sink.lines.map((line) => JSON.parse(line))
  const pick = records.find((record) => record.msg === 'dj_proactive_pick')
  assert.equal(pick?.level, 'trace')
  assert.equal(pick.source, 'fallback')
  assert.equal(pick.dj, 'DJ Blast Beats')
  assert.equal(pick.track_id, 'mc-6')
  assert.equal(typeof pick.model_ms, 'number')
  assert.equal(typeof pick.genre_ms, 'number')
  const pitched = records.find((record) => record.msg === 'suggestion_pitch')
  assert.equal(pitched?.outcome, 'ai')
  assert.equal(typeof pitched.ms, 'number')
})

const settle = async (done: () => boolean) => {
  for (let i = 0; i < 50 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

test('queue top-ups never wait for a batch the AI is building, and name the songs the room has', async () => {
  const requests: Parameters<DjPicker['next']>[0][] = []
  const picker: DjPicker = {
    next: async (request) => (requests.push(request), null),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'no-wait-host')
  const keys = await createRoom(stack, host.sessionCookie)
  await stack.api(
    makeRequest('/api/party/rotation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { genre: 'pop', offset: 0 },
    }),
  )
  assert.equal(requests[0]?.wait, false)
  assert.ok(
    requests[0]?.inRoom?.some((song) => song.title === realTrack().title),
    'the playing song is named, so the picker skips it without a lookup',
  )
})

test("an account's existing DJs each get a starter batch, one at a time", async (t) => {
  setConfigForTesting({ dj: { seedBackfillGapMs: 0 } })
  t.after(resetConfigForTesting)
  const seeded: string[] = []
  const picker: DjPicker = {
    next: async () => null,
    warm: () => {},
    reset: () => true,
    seed: async (input) => void seeded.push(input.dj),
    forget: async () => {},
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'backfill-host')
  const listed = (await (
    await stack.api(makeRequest('/api/djs', { cookie: host.sessionCookie }))
  ).json()) as { djs: { name: string }[] }
  await settle(() => seeded.length >= listed.djs.length)
  assert.deepEqual(
    seeded,
    listed.djs.map((dj) => dj.name),
  )
  // Once per account while the server runs.
  await stack.api(makeRequest('/api/djs', { cookie: host.sessionCookie }))
  await settle(() => false)
  assert.equal(seeded.length, listed.djs.length)
})

test("a DJ's first batch is seeded when it is created or its style or prompt changes", async () => {
  const seeded: { ownerId: string; dj: string }[] = []
  const forgotten: { ownerId: string; dj: string }[] = []
  const owners: (string | undefined)[] = []
  const picker: DjPicker = {
    next: async (request) => (owners.push(request.ownerId), null),
    warm: (input) => void owners.push(input.ownerId),
    reset: () => true,
    seed: async (input) => void seeded.push(input),
    forget: async (input) => void forgotten.push(input),
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'seed-host')
  const djs = (await (
    await stack.api(makeRequest('/api/djs', { cookie: host.sessionCookie }))
  ).json()) as { djs: { id: string; name: string }[] }
  const accountId = seeded[0]?.ownerId
  assert.ok(accountId, 'the first starter DJ is seeded when the account is set up')
  assert.deepEqual(seeded, [{ ownerId: accountId, dj: djs.djs[0].name }])
  seeded.length = 0
  const created = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { name: 'DJ Vintergrav', prompt: 'Cold and grim.', style: 'Norwegian black metal' },
    }),
  )
  assert.equal(created.status, 201)
  const dj = await created.json()
  assert.deepEqual(seeded, [{ ownerId: accountId, dj: 'DJ Vintergrav' }])
  // A new style drops the old seed and builds a new one.
  await stack.api(
    makeRequest(`/api/djs/${dj.id}`, {
      method: 'PUT',
      cookie: host.sessionCookie,
      body: { style: 'Atmospheric black metal' },
    }),
  )
  assert.deepEqual(forgotten, [{ ownerId: accountId, dj: 'DJ Vintergrav' }])
  assert.deepEqual(seeded.at(-1), { ownerId: accountId, dj: 'DJ Vintergrav' })
  // Rooms tell the picker whose seed to start from.
  const keys = await createRoom(stack, host.sessionCookie, {
    dj: 'DJ Vintergrav',
    current: realTrack(),
  })
  await stack.api(
    makeRequest('/api/party/rotation', {
      method: 'POST',
      cookie: host.sessionCookie,
      token: keys.guest,
      body: { genre: 'black metal', offset: 0 },
    }),
  )
  assert.ok(owners.length >= 2)
  assert.ok(owners.every((owner) => owner === accountId))
})

test('a model pick keeps its own reason and asks for no extra pitch', async () => {
  let pitched = 0
  const picker: DjPicker = {
    next: async () => ({
      track: muteTrack('mc-ai2', 'Nightmare', 'Polaris'),
      reason: 'A modern classic.',
    }),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker, pitch: async () => (pitched++, 'unused') })
  const room = await blastBeatsRoom(stack, 'genre-model-reason-host')
  const suggestion = await (await room.post('/api/party/recommendation', {})).json()
  assert.equal(suggestion.reason, 'A modern classic.')
  assert.equal(pitched, 0)
})

test("guests see the room DJ's genre, never its prompt, and it follows a DJ switch", async () => {
  const stack = setup()
  const { keys, post } = await blastBeatsRoom(stack, 'genre-chip-host')
  const guest = await signIn(stack, 'genre-chip-guest')
  const asGuest = async () =>
    (
      await stack.api(makeRequest('/api/party', { cookie: guest.sessionCookie, token: keys.guest }))
    ).json()
  const seen = await asGuest()
  assert.equal(seen.dj, 'DJ Blast Beats')
  assert.equal(seen.djGenre, 'Metalcore')
  assert.doesNotMatch(JSON.stringify(seen), /Heavy riffs/)
  // The host switches to a preset: the genre follows.
  const switched = await post('/api/party/current', { dj: 'Gigi', revision: seen.revision })
  assert.equal(switched.status, 200)
  assert.equal((await switched.json()).djGenre, 'pop')
  assert.equal((await asGuest()).djGenre, 'pop')
})

test('when Spotify rate-limits the app, the DJ waits as told instead of retrying', async (t) => {
  t.after(resetSpotifyRateLimitForTesting)
  let spotifyCalls = 0
  const stack = setup({
    handler: async (url) => {
      if (url.startsWith('https://api.spotify.com/v1/search')) {
        spotifyCalls += 1
        return new Response('{"error":{"status":429}}', {
          status: 429,
          headers: { 'retry-after': '20' },
        })
      }
      throw new Error('unexpected fetch ' + url)
    },
  })
  const { post, host } = await blastBeatsRoom(stack, 'rate-limit-host')
  const topUp = await post('/api/party/rotation', { genre: 'metalcore', offset: 0 })
  assert.equal(topUp.status, 503)
  const body = await topUp.json()
  assert.equal(body.retryAfterMs, 20_000)
  assert.match(body.error, /Spotify is busy/)
  assert.equal(topUp.headers.get('retry-after'), '20')
  // While paused, the DJ does not ask Spotify again: not for a top-up, a
  // suggestion, or a listener's + lookup (which says busy, not "not found").
  assert.equal((await post('/api/party/rotation', { genre: 'metalcore', offset: 0 })).status, 503)
  assert.equal((await post('/api/party/recommendation', {})).status, 503)
  const lookup = await stack.api(
    makeRequest('/api/spotify/resolve', {
      method: 'POST',
      cookie: host.sessionCookie,
      body: { title: 'Sound of Truth', artist: 'As I Lay Dying' },
    }),
  )
  assert.equal(lookup.status, 503)
  assert.match((await lookup.json()).error, /Spotify is busy/)
  assert.equal(spotifyCalls, 1)
})

test('top-ups pick from a cached page of genre songs until it is used up', async () => {
  const searches: string[] = []
  const page = (start: number) =>
    Array.from({ length: 20 }, (_, i) =>
      genreHit(`sp-g-${start + i}`, `Genre Song ${start + i}`, `Band ${start + i}`),
    )
  const stack = setup({
    handler: async (url) => {
      const parsed = new URL(url)
      if (parsed.pathname === '/v1/search') {
        searches.push(`${parsed.searchParams.get('limit')}@${parsed.searchParams.get('offset')}`)
        return json({ tracks: { items: page(Number(parsed.searchParams.get('offset'))) } })
      }
      throw new Error('unexpected fetch ' + url)
    },
  })
  const { post } = await blastBeatsRoom(stack, 'genre-page-host')
  const picked: string[] = []
  for (let i = 0; i < 3; i++) {
    const response = await post('/api/party/rotation', { genre: 'metalcore', offset: i })
    const { track } = await response.json()
    picked.push(track.id)
    // Queue it, as the page does, so the next top-up skips it.
    assert.equal((await post('/api/party/requests', { track, djPick: true })).status, 200)
  }
  assert.deepEqual(picked, ['sp-g-0', 'sp-g-1', 'sp-g-2'])
  assert.deepEqual(
    searches,
    [`${SPOTIFY_SEARCH_MAX_LIMIT}@0`],
    'one search served all three top-ups',
  )
})

test('a used-up genre page leads to the next page, and played songs are never picked again', async () => {
  const searches: string[] = []
  const stack = setup({
    handler: async (url) => {
      const parsed = new URL(url)
      if (parsed.pathname === '/v1/search') {
        const offset = Number(parsed.searchParams.get('offset'))
        searches.push(String(offset))
        // The first page holds only the song already playing in the room.
        const items =
          offset === 0
            ? [genreHit('sp-red-1', 'Red Lights', 'The Afterhours')]
            : [genreHit('sp-next', 'Next Page Song', 'Band')]
        return json({ tracks: { items } })
      }
      throw new Error('unexpected fetch ' + url)
    },
  })
  const { post } = await blastBeatsRoom(stack, 'genre-next-page-host')
  const { track } = await (
    await post('/api/party/rotation', { genre: 'metalcore', offset: 0 })
  ).json()
  assert.equal(track.id, 'sp-next')
  assert.deepEqual(searches, ['0', String(SPOTIFY_SEARCH_MAX_LIMIT)])
})

test('song lookups are cached: repeats and "not found" are free, failures are retried', async () => {
  let searches = 0
  let fail = true
  const stack = setup({
    handler: async (url) => {
      if (url.startsWith('https://api.spotify.com/v1/search')) {
        searches += 1
        const q = new URL(url).searchParams.get('q') ?? ''
        if (q.includes('Flaky') && fail) return new Response('oops', { status: 500 })
        if (q.includes('Sound of Truth'))
          return json({
            tracks: { items: [genreHit('sp-truth', 'Sound of Truth', 'As I Lay Dying')] },
          })
        return json({ tracks: { items: [] } })
      }
      throw new Error('unexpected fetch ' + url)
    },
  })
  const { sessionCookie: cookie } = await signIn(stack, 'lookup-cache-host')
  const lookup = async (title: string, artist: string) =>
    (
      await (
        await stack.api(
          makeRequest('/api/spotify/resolve', { method: 'POST', cookie, body: { title, artist } }),
        )
      ).json()
    ).track
  assert.equal((await lookup('Sound of Truth', 'As I Lay Dying')).id, 'sp-truth')
  const afterFirst = searches
  assert.equal((await lookup('Sound of Truth', 'As I Lay Dying')).id, 'sp-truth')
  assert.equal(searches, afterFirst, 'a repeat lookup is served from the cache')
  assert.equal(await lookup('No Such Song', 'Nobody'), null)
  const afterMissing = searches
  assert.equal(await lookup('No Such Song', 'Nobody'), null)
  assert.equal(searches, afterMissing, '"not found" is cached too')
  assert.equal(await lookup('Flaky', 'Band'), null)
  const afterFailure = searches
  fail = false
  await lookup('Flaky', 'Band')
  assert.ok(searches > afterFailure, 'a failed request is never cached')
})

test('My music covers: recent tracks carry the cover Spotify sends, and mutes keep the song cover', async () => {
  const cover = 'https://i.scdn.co/image/recent-cover'
  const stack = setup({
    handler: async (url) => {
      if (url.startsWith('https://api.spotify.com/v1/me/player/recently-played'))
        return json({
          items: [
            {
              played_at: '2026-03-15T10:00:00.000Z',
              track: {
                id: 'sp-covered',
                name: 'Covered Song',
                artists: [{ name: 'Cover Band' }],
                album: { images: [{ url: cover }] },
              },
            },
            {
              played_at: '2026-03-15T09:00:00.000Z',
              // A cover the shared schema rejects is dropped, never passed on.
              track: {
                id: 'sp-bad-cover',
                name: 'Plain Song',
                artists: [{ name: 'Plain Band' }],
                album: { images: [{ url: 'http://insecure.example/cover.jpg' }] },
              },
            },
          ],
        })
      throw new Error('unexpected fetch ' + url)
    },
  })
  const { sessionCookie: cookie } = await signIn(stack, 'covers-host')
  const recent = await (await stack.api(makeRequest('/api/listening/spotify', { cookie }))).json()
  assert.equal(recent.items[0].albumArtUrl, cover)
  assert.equal('albumArtUrl' in recent.items[1], false)

  const post = (path: string, body: unknown) =>
    stack.api(makeRequest(path, { method: 'POST', cookie, body }))
  const songCover = 'https://i.scdn.co/image/muted-song'
  assert.equal(
    (
      await post('/api/library/muted', {
        trackId: 'sp-muted',
        title: 'Muted Song',
        artist: 'Muted Band',
        albumArtUrl: songCover,
      })
    ).status,
    201,
  )
  // Muting again without a cover keeps the one already stored.
  await post('/api/library/muted', {
    trackId: 'sp-muted',
    title: 'Muted Song',
    artist: 'Muted Band',
  })
  await post('/api/library/muted-artists', { artist: 'Muted Band', albumArtUrl: songCover })
  const songs = (await (await stack.api(makeRequest('/api/library/muted', { cookie }))).json())
    .muted
  assert.equal(songs[0].albumArtUrl, songCover)
  const artists = (
    await (await stack.api(makeRequest('/api/library/muted-artists', { cookie }))).json()
  ).artists
  assert.equal(artists[0].albumArtUrl, songCover)
  // Only https covers are accepted.
  assert.equal(
    (
      await post('/api/library/muted', {
        trackId: 'sp-x',
        title: 'X',
        artist: 'Y',
        albumArtUrl: 'javascript:alert(1)',
      })
    ).status,
    400,
  )
})

test('every mute and unmute is recorded, private to the account, newest first', async () => {
  const stack = setup()
  const host = await signIn(stack, 'mute-events-host')
  const other = await signIn(stack, 'mute-events-other')
  const send = (method: string, path: string, body?: unknown, cookie = host.sessionCookie) =>
    stack.api(makeRequest(path, { method, cookie, ...(body ? { body } : {}) }))
  await send('POST', '/api/library/muted', { trackId: 'sp-1', title: 'Song', artist: 'Band' })
  await send('POST', '/api/library/muted-artists', { artist: 'The Afterhours' })
  await send('DELETE', '/api/library/muted/sp-1')
  await send('DELETE', '/api/library/muted-artists/afterhours')
  // Unmuting something that is not muted changes nothing and records nothing.
  await send('DELETE', '/api/library/muted/sp-never')
  const events = async (cookie: string) =>
    (await (await stack.api(makeRequest('/api/library/mute-events', { cookie }))).json()).events
  const mine = await events(host.sessionCookie)
  assert.deepEqual(
    mine.map(
      (event: {
        action: string
        target: string
        trackId: string | null
        artistKey: string | null
      }) => [event.action, event.target, event.trackId ?? event.artistKey],
    ),
    [
      ['unmute', 'artist', 'afterhours'],
      ['unmute', 'song', 'sp-1'],
      ['mute', 'artist', 'afterhours'],
      ['mute', 'song', 'sp-1'],
    ],
  )
  assert.ok(mine.every((event: { accountId: string }) => event.accountId === host.account.id))
  assert.deepEqual(await events(other.sessionCookie), [], 'mute history is private')
  const cleared = await send('DELETE', '/api/library/mute-events')
  assert.deepEqual(await cleared.json(), { deleted: 4 })
  assert.deepEqual(await events(host.sessionCookie), [])
})

// Spotify rejects a search limit above 10 for this app ("Invalid limit").
const spotifyLike = (url: string) => {
  const limit = Number(new URL(url).searchParams.get('limit'))
  if (limit > 10) return json({ error: { status: 400, message: 'Invalid limit' } }, 400)
  return json({ tracks: { items: [genreHit('lim-1', 'Sinner', 'Memphis May Fire')] } })
}

test('the genre search asks Spotify for no more songs than it allows', async () => {
  const stack = setup({ handler: async (url) => spotifyLike(url) })
  const room = await blastBeatsRoom(stack, 'search-limit-host')
  const response = await room.post('/api/party/rotation', { genre: 'dance', offset: 0 })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).track.id, 'lim-1')
})

test('a failed DJ pick logs why, with the Spotify status, and no token', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, format: 'json' })
  const stack = setup({
    logger,
    handler: async () => json({ error: { status: 400, message: 'Invalid limit' } }, 400),
  })
  const room = await blastBeatsRoom(stack, 'pick-log-host')
  const response = await room.post('/api/party/rotation', { genre: 'dance', offset: 0 })
  assert.equal(response.status, 502)
  const records = sink.lines.map((line) => JSON.parse(line))
  const failure = records.find((r) => r.msg === 'dj_pick_failed')
  assert.ok(failure, 'a dj_pick_failed warning is logged')
  assert.equal(failure.level, 'warn')
  assert.equal(failure.route, '/api/party/rotation')
  assert.equal(failure.reason, 'spotify_search_failed')
  assert.equal(failure.spotify_status, 400)
  assert.equal(failure.spotify_message, 'Invalid limit')
  assert.ok(!sink.lines.join('\n').includes('at-pick-log-host'), 'no access token in the logs')
})

// Host telemetry (owner direction, 28 December 2026): every host action is
// recorded with its song, queue, app and DJ context, derived on the server.
test('host telemetry records every server-side host action with its context', async () => {
  const offers = [
    muteTrack('sp-offer-1', 'Offer One', 'Offer Band'),
    muteTrack('sp-offer-2', 'Offer Two', 'Offer Band'),
  ]
  let offer = 0
  const picker: DjPicker = {
    next: async () => ({ track: offers[offer++ % offers.length], reason: 'Fits.' }),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const djEventRepo = new InMemoryDjEventRepository()
  const stack = setup({ picker, djEventRepo })
  const host = await signIn(stack, 'telemetry-host')
  const guest = await signIn(stack, 'telemetry-guest')
  const cookie = host.sessionCookie
  type Event = Record<string, unknown> & { kind: string }
  const events = async (who = cookie): Promise<Event[]> =>
    (await (await stack.api(makeRequest('/api/playback/events', { cookie: who }))).json()).events
  const latest = async (kind: string, who = cookie) =>
    (await events(who)).find((event) => event.kind === kind)

  // Custom DJ create, edit and delete: what changed, never the prompt text.
  const created = await (
    await stack.api(
      makeRequest('/api/djs', {
        method: 'POST',
        cookie,
        body: { name: 'Nyx', style: 'Metalcore', prompt: 'Heavy and fast.' },
      }),
    )
  ).json()
  await stack.api(
    makeRequest(`/api/djs/${created.id}`, {
      method: 'PUT',
      cookie,
      body: { style: 'Black metal', prompt: 'Cold and raw.' },
    }),
  )
  await stack.api(makeRequest(`/api/djs/${created.id}`, { method: 'DELETE', cookie }))
  const djEvents = (await djEventRepo.findByAccount(host.account.id, 10)).reverse()
  const nyx = djEvents.filter((event) => event.djId === created.id)
  assert.deepEqual(
    nyx.map((event) => event.action),
    ['create', 'edit', 'delete'],
  )
  assert.deepEqual(nyx[1].changed.sort(), ['prompt', 'style'])
  assert.deepEqual([nyx[1].styleBefore, nyx[1].styleAfter], ['Metalcore', 'Black metal'])
  assert.ok(nyx[1].versionBefore && nyx[1].versionAfter)
  assert.notEqual(nyx[1].versionBefore, nyx[1].versionAfter)
  assert.doesNotMatch(JSON.stringify(djEvents), /Heavy and fast|Cold and raw/)

  // Opening a room with a song starts it; opening it again resumes it.
  const room = await createRoom(stack, cookie, { dj: 'Rusty', current: realTrack() })
  const start = await latest('room-start')
  assert.equal(start?.trackId, 'sp-red-1')
  assert.equal(start?.trackSource, 'seed')
  assert.deepEqual([start?.dj, start?.djStyle], ['Rusty', 'rock'])
  await stack.api(makeRequest('/api/party', { method: 'PUT', cookie }))
  assert.ok(await latest('room-resume'))

  const post = (path: string, body: unknown, who = cookie) =>
    stack.api(makeRequest(path, { method: 'POST', cookie: who, token: room.guest, body }))
  // Adds: where from, where it landed, the queue length and its source.
  await post('/api/party/requests', { track: sunTrack(), origin: 'recent-tracks' })
  const add = await latest('queue-add')
  assert.deepEqual(
    [add?.trackId, add?.origin, add?.toIndex, add?.queueLength, add?.replay, add?.trackSource],
    ['sp-sun-1', 'recent-tracks', 0, 1, false, 'host'],
  )
  await post('/api/party/requests', { track: nightTrack(), djPick: true })
  const pick = await latest('queue-add')
  assert.deepEqual(
    [pick?.trackId, pick?.origin, pick?.trackSource],
    ['sp-night-1', 'dj-pick', 'dj'],
  )
  // A guest's request is theirs, not the host's.
  await post(
    '/api/party/requests',
    { track: realTrack({ id: 'sp-guest-1', uri: 'spotify:track:spguest1' }) },
    guest.sessionCookie,
  )
  const request = await latest('request', guest.sessionCookie)
  assert.deepEqual([request?.actorClass, request?.trackSource], ['guest', 'request'])
  assert.equal(
    (await events()).some((event) => event.trackId === 'sp-guest-1'),
    false,
  )

  // Reorder: from and to positions and the queue length.
  let party = await (
    await stack.api(makeRequest('/api/party', { cookie, token: room.guest }))
  ).json()
  const order = party.requests as string[]
  const last = order[order.length - 1]
  await post(`/api/party/requests/${last}/move`, {
    beforeTrackId: order[0],
    revision: party.revision,
  })
  const move = await latest('queue-move')
  assert.deepEqual(
    [move?.fromIndex, move?.toIndex, move?.queueLength],
    [order.length - 1, 0, order.length],
  )

  // Remove: its own kind (no longer recorded as a dismissed suggestion).
  party = await (await stack.api(makeRequest('/api/party', { cookie, token: room.guest }))).json()
  const removed = party.requests[1] as string
  await stack.api(
    makeRequest(`/api/party/requests/${removed}`, { method: 'DELETE', cookie, token: room.guest }),
  )
  const remove = await latest('queue-remove')
  assert.deepEqual(
    [remove?.trackId, remove?.fromIndex, remove?.queueLength],
    [removed, 1, party.requests.length],
  )
  assert.equal(await latest('skip-suggestion'), undefined)

  // Playing a queued song: what it replaced and its source.
  party = await (await stack.api(makeRequest('/api/party', { cookie, token: room.guest }))).json()
  const next = party.requestTracks[0]
  await post('/api/party/current', { current: next, dj: 'Rusty', revision: party.revision })
  const play = await latest('play')
  assert.deepEqual([play?.trackId, play?.relatedTrackId], [next.id, 'sp-red-1'])
  // Adding it again later is a replay.
  await post('/api/party/requests', { track: next, origin: 'recent-tracks' })
  assert.equal((await latest('queue-add'))?.replay, true)

  // Suggestions: each one offered, and one replaced without being added.
  await post('/api/party/recommendation', {})
  await post('/api/party/recommendation', {})
  const offered = (await events()).filter((event) => event.kind === 'suggestion-requested')
  assert.deepEqual(offered.map((event) => event.trackId).sort(), ['sp-offer-1', 'sp-offer-2'])
  assert.equal((await latest('suggestion-ignored'))?.trackId, 'sp-offer-1')

  // Changing the room's DJ: before and after.
  party = await (await stack.api(makeRequest('/api/party', { cookie, token: room.guest }))).json()
  await post('/api/party/current', { dj: 'Gigi', revision: party.revision })
  const change = await latest('dj-change')
  assert.deepEqual(
    [change?.trackId, change?.valueBefore, change?.valueAfter],
    [null, 'Rusty', 'Gigi'],
  )

  // Mutes from the room carry the room, its DJ and the song; a guest's never
  // carry the host's room.
  await stack.api(
    makeRequest('/api/library/muted', {
      method: 'POST',
      cookie,
      body: {
        trackId: 'sp-sun-1',
        title: 'Sun',
        artist: 'Band',
        roomId: party.id,
        origin: 'queue',
      },
    }),
  )
  await stack.api(
    makeRequest('/api/library/muted-artists', {
      method: 'POST',
      cookie: guest.sessionCookie,
      body: { artist: 'Band', roomId: party.id, origin: 'player' },
    }),
  )
  const muteEvents = async (who: string) =>
    (await (await stack.api(makeRequest('/api/library/mute-events', { cookie: who }))).json())
      .events
  const [mute] = await muteEvents(cookie)
  assert.deepEqual(
    [mute.roomId, mute.dj, mute.djStyle, mute.title, mute.artist, mute.origin],
    [party.id, 'Gigi', 'pop', 'Sun', 'Band', 'queue'],
  )
  const [guestMute] = await muteEvents(guest.sessionCookie)
  assert.deepEqual([guestMute.roomId, guestMute.dj, guestMute.origin], [null, null, 'player'])

  // Closing the room.
  await stack.api(makeRequest('/api/party', { method: 'DELETE', cookie, token: room.guest }))
  const close = await latest('room-close')
  assert.equal(close?.roomId, party.id)
})

test('the browser reports only player-side telemetry, and the server adds the context', async () => {
  const stack = setup()
  const host = await signIn(stack, 'player-telemetry-host')
  const room = await createRoom(stack, host.sessionCookie, { dj: 'Rusty', current: realTrack() })
  const send = (body: unknown) =>
    stack.api(
      makeRequest('/api/party/playback/events', {
        method: 'POST',
        cookie: host.sessionCookie,
        token: room.guest,
        body,
      }),
    )
  const skip = await send({
    kind: 'skip',
    trackId: 'sp-red-1',
    positionMs: 42000,
    durationMs: 200000,
    relatedTrackId: 'sp-sun-1',
    origin: 'player',
  })
  assert.equal(skip.status, 201)
  const recorded = await skip.json()
  assert.deepEqual(
    [recorded.positionMs, recorded.durationMs, recorded.relatedTrackId, recorded.origin],
    [42000, 200000, 'sp-sun-1', 'player'],
  )
  assert.deepEqual([recorded.dj, recorded.djStyle, recorded.trackSource], ['Rusty', 'rock', 'seed'])
  const volume = await (
    await send({ kind: 'volume', trackId: 'sp-red-1', valueBefore: '80', valueAfter: '35' })
  ).json()
  assert.deepEqual([volume.valueBefore, volume.valueAfter], ['80', '35'])
  const voice = await send({ kind: 'voice-toggle', valueAfter: 'off' })
  assert.equal(voice.status, 201)
  assert.equal((await voice.json()).trackId, null)
  for (const kind of ['stop', 'complete', 'queue-empty', 'external-pause', 'external-seek'])
    assert.equal((await send({ kind, trackId: 'sp-red-1', positionMs: 1000 })).status, 201, kind)
  // Kinds the server records itself cannot be sent from the browser.
  for (const kind of ['queue-add', 'room-close', 'dj-change', 'suggestion-requested'])
    assert.equal((await send({ kind, trackId: 'sp-red-1' })).status, 400, kind)
  assert.equal((await send({ kind: 'skip', trackId: 'sp-red-1', positionMs: -1 })).status, 400)
})

test('a telemetry failure never fails what the host did', async () => {
  const broken = async () => {
    throw new Error('telemetry store down')
  }
  const djEventRepo: DjEventRepository = { record: broken, findByAccount: broken }
  const roomRepo = new InMemoryRoomRepository()
  // Only the replay lookup fails; the queue itself works.
  class ReplayLookupDown extends InMemoryQueueRepository {
    override wasPlayed = broken
  }
  const queueRepo = new ReplayLookupDown(roomRepo)
  const stack = setup({ djEventRepo, roomRepo, queueRepo })
  const host = await signIn(stack, 'broken-telemetry-host')
  const cookie = host.sessionCookie

  const created = await stack.api(
    makeRequest('/api/djs', {
      method: 'POST',
      cookie,
      body: { name: 'Nyx', style: 'Metalcore', prompt: 'Heavy and fast.' },
    }),
  )
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const edited = await stack.api(
    makeRequest(`/api/djs/${id}`, { method: 'PUT', cookie, body: { style: 'Black metal' } }),
  )
  assert.equal(edited.status, 200)
  const deleted = await stack.api(makeRequest(`/api/djs/${id}`, { method: 'DELETE', cookie }))
  assert.ok(deleted.ok, `deleting a DJ succeeds, got ${deleted.status}`)

  const room = await stack.api(
    makeRequest('/api/party', {
      method: 'POST',
      cookie,
      body: { dj: 'Rusty', current: realTrack() },
    }),
  )
  assert.equal(room.status, 201)
  const queued = await stack.api(
    makeRequest('/api/party/requests', {
      method: 'POST',
      cookie,
      body: { track: muteTrack('sp-broken-1', 'Still Queued', 'Band') },
    }),
  )
  assert.equal(queued.status, 200)
  assert.deepEqual((await queued.json()).requests, ['sp-broken-1'])
})

test("switching DJs drops a suggestion waiting in the old DJ's queue", async () => {
  const offer = muteTrack('sp-wait-1', 'Waiting', 'Band')
  const picker: DjPicker = {
    next: async () => ({ track: offer, reason: 'Fits.' }),
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker })
  const host = await signIn(stack, 'switch-host')
  const cookie = host.sessionCookie
  const post = (path: string, body: object) =>
    stack.api(makeRequest(`/api/party/${path}`, { method: 'POST', cookie, body }))
  let room = await (
    await stack.api(
      makeRequest('/api/party', {
        method: 'POST',
        cookie,
        body: { dj: 'Rusty', current: realTrack() },
      }),
    )
  ).json()
  assert.equal((await post('recommendation', {})).status, 200)
  room = await (await post('requests', { track: offer, revision: room.revision })).json()
  // Rusty to Gigi: the suggestion was Rusty's, offered before the switch.
  room = await (
    await post('current', { dj: 'Gigi', current: room.currentTrack, revision: room.revision })
  ).json()
  const played = await post('current', { dj: 'Gigi', current: offer, revision: room.revision })
  assert.equal(played.status, 200)
  const kinds = (
    await (await stack.api(makeRequest('/api/playback/events', { cookie }))).json()
  ).events.map(
    (event: { kind: string; trackId: string | null }) => `${event.kind}:${event.trackId}`,
  )
  assert.ok(kinds.includes('play:sp-wait-1'), 'played as a plain queued song: ' + kinds)
  assert.ok(!kinds.includes('accept:sp-wait-1'), 'not an acceptance after a DJ switch: ' + kinds)
})

const firstOffer = muteTrack('sp-wait-2', 'Waiting', 'Band')
const nextOffer = muteTrack('sp-next-1', 'Next', 'Another band')

// Pause only the chosen operation. The test proceeds when the request has
// actually reached that await, even on a slow test runner.
function holdOperation() {
  let entered!: () => void
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    ready,
    release,
    pause: () => {
      entered()
      return released
    },
  }
}

async function suggestionRoom(
  next: DjPicker['next'] = async () => ({ track: firstOffer, reason: 'Fits.' }),
  pitch?: SuggestionPitch,
) {
  const roomRepo = new InMemoryRoomRepository()
  const queueRepo = new InMemoryQueueRepository(roomRepo)
  const pendingRecommendations = new Map<string, PendingRecommendation>()
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const picker: DjPicker = {
    next,
    warm: () => {},
    reset: () => true,
    seed: async () => {},
    forget: async () => {},
  }
  const stack = setup({ picker, pitch, roomRepo, queueRepo, pendingRecommendations, logger })
  const { sessionCookie: cookie } = await signIn(stack, 'suggestion-host')
  await createRoom(stack, cookie)
  const room = await (await stack.api(makeRequest('/api/party', { cookie }))).json()
  const post = (path: string, body: object) =>
    stack.api(makeRequest(`/api/party/${path}?room=${room.id}`, { method: 'POST', cookie, body }))
  const events = async (): Promise<PlaybackEvent[]> =>
    (await (await stack.api(makeRequest('/api/playback/events', { cookie }))).json()).events
  const play = (current: ReturnType<typeof muteTrack>, dj = 'Rusty', revision = room.revision) =>
    post('current', { current, dj, revision })
  const holdRead = (number: number) => {
    const gate = holdOperation()
    const read = queueRepo.getRequests.bind(queueRepo)
    queueRepo.getRequests = async (...args) => {
      const result = await read(...args)
      if (--number === 0) await gate.pause()
      return result
    }
    return gate
  }
  return {
    post,
    play,
    events,
    room,
    roomRepo,
    queueRepo,
    openAnother: () => createRoom(stack, cookie),
    recommendLatest: () =>
      stack.api(makeRequest('/api/party/recommendation', { method: 'POST', cookie, body: {} })),
    holdRoomRead: () => {
      const gate = holdOperation()
      const find = roomRepo.findById.bind(roomRepo)
      roomRepo.findById = async (id) => {
        roomRepo.findById = find
        const snapshot = await find(id)
        await gate.pause()
        return snapshot
      }
      return gate
    },
    holdRead,
    advance: stack.advance,
    recommend: () => post('recommendation', {}),
    close: () => stack.api(makeRequest(`/api/party?room=${room.id}`, { method: 'DELETE', cookie })),
    held: () => pendingRecommendations.get(room.id),
    stale: () =>
      sink.lines
        .map((line) => JSON.parse(line))
        .filter(
          (line) =>
            line.msg === 'suggestion_rejected' && line.level === 'trace' && line.reason === 'stale',
        )
        .map((line) => line.event),
  }
}

test('a suggestion queued and then played under the same DJ counts as accepted', async () => {
  const host = await suggestionRoom()
  assert.equal((await host.recommend()).status, 200)
  const queued = await host.post('requests', {
    track: firstOffer,
    revision: host.room.revision,
    djPick: true,
    origin: 'suggestion',
  })
  assert.equal(queued.status, 200)
  assert.equal((await host.play(firstOffer, 'Rusty', (await queued.json()).revision)).status, 200)
  const events = (await host.events()).filter((e) => e.trackId === firstOffer.id)
  const added = events.find((e) => e.kind === 'queue-add')
  assert.deepEqual([added?.origin, added?.trackSource], ['suggestion', 'dj'])
  assert.ok(events.some((e) => e.kind === 'accept'))
  assert.ok(!events.some((e) => e.kind === 'suggestion-ignored'))
})

for (const [name, origin, elapsed, expected] of [
  ['implicit live', undefined, 999, 'suggestion'],
  ['explicit wins', 'chat', 0, 'chat'],
  ['exact expiry', undefined, 1000, null],
] as const) {
  test(`queue-add origin #376: ${name}`, async (t) => {
    setConfigForTesting({ rooms: { pendingRecommendationTtlMs: 1000 } })
    t.after(resetConfigForTesting)
    const host = await suggestionRoom()
    assert.equal((await host.recommend()).status, 200)
    host.advance(elapsed)
    assert.equal((await host.post('requests', { track: firstOffer, origin })).status, 200)
    assert.equal((await host.events()).find((e) => e.kind === 'queue-add')?.origin, expected)
  })
}

test('queue-add origin #376: a pitch arriving after the expiry sweep cannot tag the add', async (t) => {
  setConfigForTesting({ rooms: { pendingRecommendationTtlMs: 1000 } })
  t.after(resetConfigForTesting)
  const pitch = holdOperation()
  const add = holdOperation()
  const host = await suggestionRoom(
    async () => ({ track: firstOffer }),
    async () => {
      await pitch.pause()
      return 'Fits.'
    },
  )
  const adding = host.queueRepo.addTrack.bind(host.queueRepo)
  host.queueRepo.addTrack = async (...args) => {
    await add.pause()
    return adding(...args)
  }
  const pending = host.recommend()
  await pitch.ready
  host.advance(1000)
  const queued = host.post('requests', { track: firstOffer })
  await add.ready
  pitch.release()
  assert.equal((await pending).status, 200)
  add.release()
  assert.equal((await queued).status, 200)
  assert.equal((await host.events()).find((e) => e.kind === 'queue-add')?.origin, null)
})

for (const [name, played, later, read] of [
  ['false acceptance', nextOffer, nextOffer, 2],
  ['false ignore', muteTrack('sp-other', 'Other', 'Band'), nextOffer, 2],
  ['same song offered again', nextOffer, firstOffer, 2],
  ['before the current song update', nextOffer, nextOffer, 1],
] as const) {
  test(`a delayed queue read cannot settle a later offer #378: ${name}`, async () => {
    const pick = holdOperation()
    let calls = 0
    const host = await suggestionRoom(async () => {
      if (++calls === 1) return { track: firstOffer, reason: 'First.' }
      await pick.pause()
      return { track: later, reason: 'Second.' }
    })
    assert.equal((await host.recommend()).status, 200)
    const pending = host.recommend()
    await pick.ready
    const queue = host.holdRead(read)
    const playing = host.play(played)
    await queue.ready
    pick.release()
    assert.equal((await pending).status, 200)
    queue.release()
    assert.equal((await playing).status, 200)
    const events = await host.events()
    const play = events.find((e) => e.kind === 'play' || e.kind === 'accept')
    assert.deepEqual([play?.kind, play?.trackSource], ['play', 'host'])
    assert.deepEqual(
      events.filter((e) => e.kind === 'suggestion-ignored').map((e) => e.trackId),
      [firstOffer.id],
    )
    assert.equal(host.held()?.trackId, later.id)
    assert.deepEqual(host.stale(), ['play'])
  })
}

for (const stage of ['pick', 'pitch'] as const) {
  for (const change of ['supersede', 'switch', 'close'] as const) {
    test(`a late ${stage} is stale after ${change} with no previous offer #379`, async () => {
      const gate = holdOperation()
      let calls = 0
      const host = await suggestionRoom(
        async () => {
          if (++calls > 1) return { track: nextOffer, reason: 'New.' }
          if (stage === 'pick') await gate.pause()
          return { track: firstOffer }
        },
        async () => {
          if (stage === 'pitch') await gate.pause()
          return 'Old.'
        },
      )
      const old = host.recommend()
      await gate.ready
      const changed = await (change === 'close'
        ? host.close()
        : change === 'switch'
          ? host.post('current', { dj: 'Gigi', revision: host.room.revision })
          : host.recommend())
      assert.equal(changed.status, 200)
      gate.release()
      const response = await old
      if (change === 'close') assert.equal(host.held(), undefined)
      else {
        const switched = change === 'switch'
        const played = switched ? firstOffer : nextOffer
        const revision = switched ? (await changed.json()).revision : host.room.revision
        assert.equal((await host.play(played, switched ? 'Gigi' : 'Rusty', revision)).status, 200)
        const events = await host.events()
        const play = events.find((e) => e.kind === 'play' || e.kind === 'accept')
        assert.deepEqual(
          [play?.kind, play?.trackSource],
          switched ? ['play', 'host'] : ['accept', 'recommendation'],
        )
        assert.ok(!events.some((e) => e.kind === 'suggestion-ignored'))
      }
      assert.equal(response.status, 409)
      assert.ok(host.stale().length > 0)
    })
  }
}

for (const operation of ['replace', 'switch'] as const) {
  test(`a delayed ${operation} queue read leaves the new DJ offer intact #378`, async () => {
    let calls = 0
    const host = await suggestionRoom(async () => ({
      track: ++calls === 1 ? firstOffer : nextOffer,
      reason: 'Fits.',
    }))
    assert.equal((await host.recommend()).status, 200)
    const replacing = operation === 'replace'
    const queue = host.holdRead(replacing ? 2 : 1)
    const old = replacing
      ? host.recommend()
      : host.post('current', { dj: 'Gigi', revision: host.room.revision })
    await queue.ready
    assert.equal((await host.recommend()).status, 200)
    queue.release()
    const result = await old
    assert.equal(host.held()?.trackId, nextOffer.id)
    assert.equal(result.status, replacing ? 409 : 200)
    assert.ok(host.stale().includes(replacing ? 'replace' : 'switched'))
    const ignored = (await host.events()).filter((e) => e.kind === 'suggestion-ignored')
    assert.deepEqual(
      ignored.map((e) => e.trackId),
      replacing ? [firstOffer.id] : [],
    )
  })
}

test('closing the room also invalidates a pick begun during the final database write #379', async () => {
  const closing = holdOperation()
  const pick = holdOperation()
  const host = await suggestionRoom(async () => {
    await pick.pause()
    return { track: firstOffer, reason: 'Late.' }
  })
  const closeRoom = host.roomRepo.delete.bind(host.roomRepo)
  host.roomRepo.delete = async (id) => {
    await closing.pause()
    return closeRoom(id)
  }
  const closed = host.close()
  await closing.ready
  const pending = host.recommend()
  await pick.ready
  closing.release()
  assert.equal((await closed).status, 200)
  pick.release()
  assert.equal((await pending).status, 409)
  assert.equal(host.held(), undefined)
})

for (const change of ['switch', 'switch back', 'close', 'evict', 'newer request'] as const) {
  test(`an older room lookup cannot start a pick after ${change} #379`, async (t) => {
    setConfigForTesting({ tiers: { free: { maxActiveRooms: 1 } } })
    t.after(resetConfigForTesting)
    let picks = 0
    const host = await suggestionRoom(async () => {
      picks++
      return { track: firstOffer, reason: 'Fits.' }
    })
    const read = host.holdRoomRead()
    const old = host.recommend()
    await read.ready
    if (change === 'evict') await host.openAnother()
    else if (change === 'close') assert.equal((await host.close()).status, 200)
    else if (change === 'newer request') assert.equal((await host.recommend()).status, 200)
    else {
      const switched = await host.post('current', { dj: 'Gigi', revision: host.room.revision })
      assert.equal(switched.status, 200)
      if (change === 'switch back')
        assert.equal(
          (await host.post('current', { dj: 'Rusty', revision: (await switched.json()).revision }))
            .status,
          200,
        )
    }
    const held = host.held()
    read.release()
    assert.equal((await old).status, 409)
    assert.equal(host.held(), held)
    assert.equal(picks, change === 'newer request' ? 1 : 0)
    assert.ok(host.stale().includes('request'))
  })
}

test('a delayed implicit latest-room lookup cannot displace an offer already played #379', async () => {
  const host = await suggestionRoom()
  const read = holdOperation()
  const find = host.roomRepo.findActiveByOwner.bind(host.roomRepo)
  host.roomRepo.findActiveByOwner = async (owner) => {
    host.roomRepo.findActiveByOwner = find
    const snapshot = await find(owner)
    await read.pause()
    return snapshot
  }
  const old = host.recommendLatest()
  await read.ready
  assert.equal((await host.recommend()).status, 200)
  assert.equal((await host.play(firstOffer)).status, 200)
  read.release()
  assert.equal((await old).status, 409)
  assert.equal(host.held(), undefined)
})

for (const stage of ['waiting', 'pitch'] as const) {
  test(`automatic room archival withdraws a ${stage} suggestion #379`, async (t) => {
    setConfigForTesting({ tiers: { free: { maxActiveRooms: 1 } } })
    t.after(resetConfigForTesting)
    const pitch = holdOperation()
    const host = await suggestionRoom(
      async () => ({ track: firstOffer }),
      async () => {
        await pitch.pause()
        return 'Fits.'
      },
    )
    const old = host.recommend()
    await pitch.ready
    if (stage === 'waiting') {
      pitch.release()
      assert.equal((await old).status, 200)
    }
    await host.openAnother()
    assert.equal(await host.roomRepo.findById(host.room.id), null)
    pitch.release()
    if (stage === 'pitch') assert.equal((await old).status, 409)
    assert.equal(host.held(), undefined)
  })
}

async function holdOffer() {
  const gate = holdOperation()
  const host = await suggestionRoom(
    async () => ({ track: firstOffer }),
    async () => {
      await gate.pause()
      return 'Fits.'
    },
  )
  const pending = host.recommend()
  await gate.ready
  const publish = async () => {
    gate.release()
    assert.equal((await pending).status, 200)
  }
  return { host, publish }
}

for (const queued of [false, true]) {
  test(`a play held at room lookup cannot accept a later offer (queued=${queued}) #378`, async () => {
    const { host, publish } = await holdOffer()
    let revision = host.room.revision
    if (queued)
      revision = (await (await host.post('requests', { track: firstOffer, revision })).json())
        .revision
    const read = host.holdRoomRead()
    const playing = host.play(firstOffer, 'Rusty', revision)
    await read.ready
    await publish()
    const held = host.held()
    read.release()
    assert.equal((await playing).status, 200)
    const play = (await host.events()).find((e) => e.kind === 'accept' || e.kind === 'play')
    assert.deepEqual([play?.kind, play?.trackSource], ['play', queued ? 'request' : 'host'])
    assert.equal(host.held(), held)
    assert.ok(host.stale().includes('play'))
  })
}

test('a queue add begun before a live offer cannot inherit its origin #378', async () => {
  const { host, publish } = await holdOffer()
  const gate = holdOperation()
  const add = host.queueRepo.addTrack.bind(host.queueRepo)
  host.queueRepo.addTrack = async (...args) => {
    const result = await add(...args)
    await gate.pause()
    return result
  }
  const queued = host.post('requests', { track: firstOffer, revision: host.room.revision })
  await gate.ready
  await publish()
  gate.release()
  assert.equal((await queued).status, 200)
  assert.equal((await host.events()).find((e) => e.kind === 'queue-add')?.origin, null)
  assert.equal(host.held()?.trackId, firstOffer.id)
})

for (const superseded of [true, false]) {
  test(`a failing pick reports the current request status (superseded=${superseded}) #379`, async () => {
    const host = await suggestionRoom()
    const read = holdOperation()
    const get = host.queueRepo.getRequests.bind(host.queueRepo)
    host.queueRepo.getRequests = async () => {
      host.queueRepo.getRequests = get
      await read.pause()
      throw new Error('Queue unavailable')
    }
    const old = host.recommend()
    await read.ready
    if (superseded) assert.equal((await host.recommend()).status, 200)
    read.release()
    assert.equal((await old).status, superseded ? 409 : 502)
    assert.equal(host.held()?.trackId, superseded ? firstOffer.id : undefined)
    assert.deepEqual(host.stale(), superseded ? ['finish'] : [])
  })
}

test('a pick in flight when the owner opens two other rooms cannot return an archived offer #379', async () => {
  const pick = holdOperation()
  const host = await suggestionRoom(async () => {
    await pick.pause()
    return { track: firstOffer, reason: 'Fits.' }
  })
  const old = host.recommend()
  await pick.ready
  await host.openAnother()
  assert.ok(await host.roomRepo.findById(host.room.id))
  await host.openAnother()
  assert.equal(await host.roomRepo.findById(host.room.id), null)
  pick.release()
  assert.equal((await old).status, 409)
  assert.equal(host.held(), undefined)
})
