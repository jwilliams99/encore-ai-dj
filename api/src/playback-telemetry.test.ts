import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApi, type PendingRecommendation } from './api.ts'
import { InMemoryTrackPlayRepository } from './repositories/track-play-repository.ts'
import { PENDING_RECOMMENDATION_TTL_MS } from '@encore/contracts'
import { resetConfigForTesting, setConfigForTesting } from './config/index.ts'
import type { Auth } from './auth.ts'

const base = 'http://localhost'

type TestAccount = { id: string; name: string }
type Api = ReturnType<typeof createApi>
type PlaybackEventView = {
  id: string
  roomId: string | null
  accountId: string
  actorClass: string
  trackId: string
  kind: string
  createdAt: string
}

const host: TestAccount = { id: 'host-1', name: 'Party Host' }
const guest: TestAccount = { id: 'guest-1', name: 'Party Guest' }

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

// Switchable mock auth: one API instance, several acting accounts. The actor
// class under test must come from the server-side room role, never from here.
function setup(
  options: {
    clock?: () => number
    pendingRecommendations?: Map<string, PendingRecommendation>
  } = {},
) {
  let user: TestAccount | null = host
  const auth: Auth = {
    handle: async () => null,
    current: async () => user,
    accessToken: async () => 'test-access-token',
  }
  const trackPlayRepo = new InMemoryTrackPlayRepository()
  // Request suggestion searches the room DJ's genre on Spotify.
  const fetcher = (async () =>
    Response.json({
      tracks: {
        items: ['gen-1', 'gen-2'].map((id) => ({
          id,
          name: `Genre ${id}`,
          uri: `spotify:track:${id}`,
          artists: [{ name: 'Band' }],
          duration_ms: 200000,
        })),
      },
    })) as unknown as typeof fetch
  const api = createApi(auth, { trackPlayRepo, fetcher, ...options })
  return {
    api,
    trackPlayRepo,
    as(next: TestAccount | null) {
      user = next
    },
  }
}

function request(path: string, options: { method?: string; body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { origin: base }
  if (options.token) headers.authorization = 'Bearer ' + options.token
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  return new Request(base + path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

async function createRoom(api: Api, body: unknown = { dj: 'Rusty', current: realTrack() }) {
  const response = await api(request('/api/party', { method: 'POST', body }))
  assert.equal(response.status, 201)
  return (await response.json()) as { guest: string; host: string }
}

const emitEvent = (api: Api, body: unknown, token?: string) =>
  api(request('/api/party/playback/events', { method: 'POST', body, token }))

// Opening and closing a room are telemetry too (covered in api.test.ts);
// these tests count only the actions they make themselves.
const roomLifecycle = new Set(['room-start', 'room-resume', 'room-close'])

async function ownEvents(api: Api): Promise<PlaybackEventView[]> {
  const response = await api(request('/api/playback/events'))
  assert.equal(response.status, 200)
  return ((await response.json()) as { events: PlaybackEventView[] }).events.filter(
    (event) => !roomLifecycle.has(event.kind),
  )
}

test('playback telemetry records events with server-derived actor class for host and guest', async () => {
  const stack = setup()
  const keys = await createRoom(stack.api)

  const hostEvent = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })
  assert.equal(hostEvent.status, 201)
  const hostBody = (await hostEvent.json()) as PlaybackEventView
  assert.equal(hostBody.actorClass, 'host')
  assert.equal(hostBody.accountId, host.id)
  assert.equal(hostBody.kind, 'play')
  assert.equal(hostBody.trackId, 'sp-red-1')
  assert.ok(hostBody.id)
  assert.ok(hostBody.roomId)
  assert.ok(hostBody.createdAt)

  // A joined guest's event records against the guest's own account with the
  // guest actor class and the same server-resolved room binding.
  stack.as(guest)
  const guestEvent = await emitEvent(stack.api, { kind: 'volume', trackId: 'sp-red-1' }, keys.guest)
  assert.equal(guestEvent.status, 201)
  const guestBody = (await guestEvent.json()) as PlaybackEventView
  assert.equal(guestBody.actorClass, 'guest')
  assert.equal(guestBody.accountId, guest.id)
  assert.equal(guestBody.roomId, hostBody.roomId)
})

test('playback telemetry rejects client-asserted actor identity, unknown kinds and unauthenticated calls', async () => {
  const stack = setup()
  await createRoom(stack.api)

  // The strict input schema rejects any client-asserted actor class, account
  // or room binding: those are derived server-side from the session (threat
  // model 5), never accepted from the request body.
  const assertedClass = await emitEvent(stack.api, {
    kind: 'play',
    trackId: 'sp-red-1',
    actorClass: 'dj',
  })
  assert.equal(assertedClass.status, 400)
  const assertedAccount = await emitEvent(stack.api, {
    kind: 'play',
    trackId: 'sp-red-1',
    accountId: guest.id,
  })
  assert.equal(assertedAccount.status, 400)
  const assertedRoom = await emitEvent(stack.api, {
    kind: 'play',
    trackId: 'sp-red-1',
    roomId: 'room-other',
  })
  assert.equal(assertedRoom.status, 400)
  const unknownKind = await emitEvent(stack.api, { kind: 'manipulate', trackId: 'sp-red-1' })
  assert.equal(unknownKind.status, 400)
  const missingTrack = await emitEvent(stack.api, { kind: 'play' })
  assert.equal(missingTrack.status, 400)

  // Negative authorisation: signed-out callers are rejected on both surfaces.
  stack.as(null)
  const anonymousRead = await stack.api(request('/api/playback/events'))
  assert.equal(anonymousRead.status, 401)
  const anonymousEmit = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })
  assert.equal(anonymousEmit.status, 401)

  // A signed-in stranger with no room membership cannot emit room-bound events.
  stack.as({ id: 'stranger-1', name: 'Stranger' })
  const strangerEmit = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })
  assert.equal(strangerEmit.status, 404)
})

test('queue actions emit actor-attributed telemetry against the acting account', async () => {
  const stack = setup()
  const keys = await createRoom(stack.api)

  // A guest track request records a 'request' event against the guest.
  stack.as(guest)
  const guestRequest = await stack.api(
    request('/api/party/requests', {
      method: 'POST',
      token: keys.guest,
      body: { track: sunTrack() },
    }),
  )
  assert.equal(guestRequest.status, 200)
  const guestEvents = await ownEvents(stack.api)
  assert.equal(guestEvents.length, 1)
  assert.equal(guestEvents[0].kind, 'request')
  assert.equal(guestEvents[0].actorClass, 'guest')
  assert.equal(guestEvents[0].accountId, guest.id)
  assert.equal(guestEvents[0].trackId, 'sp-sun-1')

  // A host queue addition records a 'queue-add' event against the host; the
  // guest's event never appears in the host's view.
  stack.as(host)
  const hostQueue = await stack.api(
    request('/api/party/requests', { method: 'POST', body: { track: nightTrack() } }),
  )
  assert.equal(hostQueue.status, 200)
  const hostEvents = await ownEvents(stack.api)
  assert.equal(hostEvents.length, 1)
  assert.equal(hostEvents[0].kind, 'queue-add')
  assert.equal(hostEvents[0].actorClass, 'host')
  assert.equal(hostEvents[0].accountId, host.id)
  assert.equal(hostEvents[0].trackId, 'sp-night-1')
})

test('accepted DJ recommendations attribute as recommendation source with accept telemetry (#147)', async () => {
  const stack = setup()
  await createRoom(stack.api)

  // The DJ suggests a song from a search in its genre.
  const recommendationResponse = await stack.api(
    request('/api/party/recommendation', { method: 'POST', body: {} }),
  )
  assert.equal(recommendationResponse.status, 200)
  const recommendation = (await recommendationResponse.json()) as {
    source: string
    track: Record<string, unknown> & { id: string }
  }
  assert.equal(recommendation.source, 'fallback')
  assert.equal(recommendation.track.id, 'gen-1')

  // Accepting the recommendation through the current-track transition records
  // the play as source 'recommendation' and emits an 'accept' event.
  const accepted = await stack.api(
    request('/api/party/current', {
      method: 'POST',
      body: { dj: 'Rusty', current: recommendation.track },
    }),
  )
  assert.equal(accepted.status, 200)
  const plays = await stack.trackPlayRepo.findByAccount(host.id)
  assert.equal(plays[0].source, 'recommendation')
  let events = await ownEvents(stack.api)
  assert.equal(events[0].kind, 'accept')
  assert.equal(events[0].trackId, 'gen-1')
  assert.equal(events[0].actorClass, 'host')

  // A queued request played by the host stays attributed as source 'request'.
  await stack.api(request('/api/party/requests', { method: 'POST', body: { track: nightTrack() } }))
  const playedRequest = await stack.api(
    request('/api/party/current', { method: 'POST', body: { dj: 'Rusty', current: nightTrack() } }),
  )
  assert.equal(playedRequest.status, 200)
  const afterRequest = await stack.trackPlayRepo.findByAccount(host.id)
  assert.equal(afterRequest[0].source, 'request')
  events = await ownEvents(stack.api)
  assert.equal(events[0].kind, 'play')
  assert.equal(events[0].trackId, 'sp-night-1')

  // A direct host pick with no pending recommendation stays attributed as 'host'.
  const hostPick = await stack.api(
    request('/api/party/current', { method: 'POST', body: { dj: 'Rusty', current: metalTrack() } }),
  )
  assert.equal(hostPick.status, 200)
  const afterHost = await stack.trackPlayRepo.findByAccount(host.id)
  assert.equal(afterHost[0].source, 'host')
  events = await ownEvents(stack.api)
  assert.equal(events[0].kind, 'play')
  assert.equal(events[0].trackId, 'sp-metal-1')

  // Action-card flow: a second recommendation queued first and played later is
  // still attributed as an acceptance, not as a plain request play.
  const secondResponse = await stack.api(
    request('/api/party/recommendation', { method: 'POST', body: {} }),
  )
  assert.equal(secondResponse.status, 200)
  const secondTrack = ((await secondResponse.json()) as { track: Record<string, unknown> }).track
  const secondQueue = await stack.api(
    request('/api/party/requests', { method: 'POST', body: { track: secondTrack } }),
  )
  assert.equal(secondQueue.status, 200)
  const secondPlay = await stack.api(
    request('/api/party/current', { method: 'POST', body: { dj: 'Rusty', current: secondTrack } }),
  )
  assert.equal(secondPlay.status, 200)
  const afterAcceptance = await stack.trackPlayRepo.findByAccount(host.id)
  assert.equal(afterAcceptance[0].source, 'recommendation')
  events = await ownEvents(stack.api)
  assert.equal(events[0].kind, 'accept')
})

test('an unaccepted pending recommendation expires independently of the room (#159)', async () => {
  let now = 0
  const pendingRecommendations = new Map<string, PendingRecommendation>()
  const stack = setup({ clock: () => now, pendingRecommendations })
  await createRoom(stack.api)

  // Issue a recommendation; it is held pending for the room.
  const recommendationResponse = await stack.api(
    request('/api/party/recommendation', { method: 'POST', body: {} }),
  )
  assert.equal(recommendationResponse.status, 200)
  assert.equal(pendingRecommendations.size, 1, 'the issued recommendation is held for the room')

  now += PENDING_RECOMMENDATION_TTL_MS
  const after = await stack.api(request('/api/party'))
  assert.equal(after.status, 200, 'the room remains open')
  assert.equal(pendingRecommendations.size, 0, 'expiry without acceptance clears the entry')
})

test('scope leak: users read and delete only their own playback events', async () => {
  const stack = setup()
  const keys = await createRoom(stack.api)
  const hostEmit = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })
  assert.equal(hostEmit.status, 201)

  stack.as(guest)
  const guestEmit = await emitEvent(stack.api, { kind: 'pause', trackId: 'sp-red-1' }, keys.guest)
  assert.equal(guestEmit.status, 201)
  const guestEvents = await ownEvents(stack.api)
  assert.equal(guestEvents.length, 1)
  assert.ok(guestEvents.every((event) => event.accountId === guest.id))

  stack.as(host)
  const hostEvents = await ownEvents(stack.api)
  assert.equal(hostEvents.length, 1)
  assert.ok(hostEvents.every((event) => event.accountId === host.id))

  // User-facing deletion removes only the caller's events.
  stack.as(guest)
  const deleted = await stack.api(request('/api/playback/events', { method: 'DELETE' }))
  assert.equal(deleted.status, 200)
  assert.deepEqual(await deleted.json(), { deleted: 1 })
  assert.deepEqual(await ownEvents(stack.api), [])
  stack.as(host)
  const surviving = await ownEvents(stack.api)
  assert.equal(surviving.length, 1)
  assert.equal(surviving[0].accountId, host.id)
})

test('retention: playback events are kept forever by default', async () => {
  // Anchored to the real clock because in-memory records timestamp at record time.
  let now = Date.now()
  const stack = setup({ clock: () => now })
  await createRoom(stack.api)
  const emitted = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })
  assert.equal(emitted.status, 201)
  // Years later the event is still there.
  now += 5 * 365 * 24 * 60 * 60 * 1000
  assert.equal((await ownEvents(stack.api)).length, 1)
})

test('retention: a configured retention period still prunes older playback events', async () => {
  const retentionMs = 30 * 24 * 60 * 60 * 1000
  setConfigForTesting({ retention: { playbackEventMs: retentionMs } })
  try {
    let now = Date.now()
    const stack = setup({ clock: () => now })
    await createRoom(stack.api)
    assert.equal((await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' })).status, 201)
    now += retentionMs - 60_000
    assert.equal((await ownEvents(stack.api)).length, 1)
    now += 120_000
    assert.deepEqual(await ownEvents(stack.api), [])
  } finally {
    resetConfigForTesting()
  }
})

test('closing a party keeps its playback telemetry', async () => {
  const stack = setup()
  const roomA = await createRoom(stack.api)
  const emitA = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-red-1' }, roomA.guest)
  assert.equal(emitA.status, 201)
  const bodyA = (await emitA.json()) as PlaybackEventView

  const roomB = await createRoom(stack.api, { dj: 'Gigi', current: sunTrack() })
  const emitB = await emitEvent(stack.api, { kind: 'play', trackId: 'sp-sun-1' }, roomB.guest)
  assert.equal(emitB.status, 201)
  const bodyB = (await emitB.json()) as PlaybackEventView
  assert.notEqual(bodyA.roomId, bodyB.roomId)

  // Closing room A keeps every event (telemetry is kept forever).
  const closed = await stack.api(request('/api/party', { method: 'DELETE', token: roomA.guest }))
  assert.equal(closed.status, 200)
  const events = await ownEvents(stack.api)
  assert.deepEqual(events.map((event) => event.roomId).sort(), [bodyA.roomId, bodyB.roomId].sort())
})
