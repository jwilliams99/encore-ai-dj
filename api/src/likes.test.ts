import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApi } from './api.ts'
import type { Auth } from './auth.ts'

const base = 'http://localhost'

type TestAccount = { id: string; name: string }
type Api = ReturnType<typeof createApi>
type LikeEventView = Record<string, unknown>

const host: TestAccount = { id: 'like-host', name: 'Party Host' }
const guest: TestAccount = { id: 'like-guest', name: 'Party Guest' }

const realTrack = (overrides: Record<string, unknown> = {}) => ({
  id: 'sp-red-1',
  provider: 'spotify',
  uri: 'spotify:track:spred1',
  title: 'Red Lights',
  artist: 'The Afterhours',
  previewUrl: null,
  durationMs: 210000,
  genre: 'indie dance',
  albumArtUrl: 'https://i.scdn.co/image/red',
  ...overrides,
})
const sunTrack = () =>
  realTrack({
    id: 'sp-sun-1',
    uri: 'spotify:track:spsun1',
    title: 'Sun Room',
    artist: 'Mira Lane',
    genre: 'disco',
    durationMs: 180000,
    albumArtUrl: null,
  })

function setup() {
  let user: TestAccount | null = host
  const auth: Auth = {
    handle: async () => null,
    current: async () => user,
    accessToken: async () => 'test-access-token',
  }
  const fetcher = (async () => Response.json({ tracks: { items: [] } })) as unknown as typeof fetch
  const api = createApi(auth, { fetcher })
  return {
    api,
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

// A Roxy room (the account's own Roxy DJ, genre "Electronic / Pop") playing Red Lights, with Sun Room queued.
async function roomWithQueue(api: Api) {
  const created = await api(
    request('/api/party', { method: 'POST', body: { dj: 'Roxy', current: realTrack() } }),
  )
  assert.equal(created.status, 201)
  const keys = (await created.json()) as { guest: string; host: string }
  const queued = await api(
    request('/api/party/requests', { method: 'POST', body: { track: sunTrack() } }),
  )
  assert.equal(queued.status, 200)
  return keys
}

const like = (api: Api, body: unknown, token?: string) =>
  api(request('/api/party/likes', { method: 'POST', body, token }))
const likedIds = async (api: Api) => {
  const response = await api(request('/api/library/likes'))
  assert.equal(response.status, 200)
  return ((await response.json()) as { trackIds: string[] }).trackIds
}
const likeEvents = async (api: Api) => {
  const response = await api(request('/api/library/like-events'))
  assert.equal(response.status, 200)
  return ((await response.json()) as { events: LikeEventView[] }).events
}

test('liking the playing song records everything known about it, the DJ and the time', async () => {
  const stack = setup()
  await roomWithQueue(stack.api)
  const response = await like(stack.api, { trackId: 'sp-red-1', liked: true, source: 'player' })
  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), { trackId: 'sp-red-1', liked: true })
  assert.deepEqual(await likedIds(stack.api), ['sp-red-1'])
  const [event] = await likeEvents(stack.api)
  const { id, roomId, createdAt, ...rest } = event
  assert.ok(id && roomId)
  assert.ok(!Number.isNaN(Date.parse(String(createdAt))), 'the time is recorded')
  assert.deepEqual(rest, {
    accountId: host.id,
    actorClass: 'host',
    action: 'like',
    source: 'player',
    dj: 'Roxy',
    djGenre: 'Electronic / Pop',
    trackId: 'sp-red-1',
    uri: 'spotify:track:spred1',
    title: 'Red Lights',
    artist: 'The Afterhours',
    genre: 'indie dance',
    albumArtUrl: 'https://i.scdn.co/image/red',
    durationMs: 210000,
    previewUrl: null,
    playing: true,
    queuePosition: null,
    addedBy: host.id,
    trackSource: 'seed',
  })
})

test('a queued song can be liked and unliked; every click is kept, newest first', async () => {
  const stack = setup()
  await roomWithQueue(stack.api)
  await like(stack.api, { trackId: 'sp-sun-1', liked: true, source: 'queue' })
  assert.deepEqual(await likedIds(stack.api), ['sp-sun-1'])
  const unliked = await like(stack.api, { trackId: 'sp-sun-1', liked: false, source: 'queue' })
  assert.equal(unliked.status, 201)
  assert.deepEqual(await likedIds(stack.api), [])
  const events = await likeEvents(stack.api)
  assert.deepEqual(
    events.map((event) => [event.action, event.trackId, event.playing, event.queuePosition]),
    [
      ['unlike', 'sp-sun-1', false, 0],
      ['like', 'sp-sun-1', false, 0],
    ],
  )
  assert.equal(events[0].genre, 'disco')
  assert.equal(events[0].trackSource, 'request')
})

test('a guest can like a song; likes and their history are private to each account', async () => {
  const stack = setup()
  const keys = await roomWithQueue(stack.api)
  stack.as(guest)
  const response = await like(
    stack.api,
    { trackId: 'sp-red-1', liked: true, source: 'player' },
    keys.guest,
  )
  assert.equal(response.status, 201)
  const [event] = await likeEvents(stack.api)
  assert.equal(event.actorClass, 'guest')
  assert.equal(event.accountId, guest.id)
  assert.deepEqual(await likedIds(stack.api), ['sp-red-1'])
  stack.as(host)
  assert.deepEqual(await likedIds(stack.api), [], 'the host does not see the guest’s likes')
  assert.deepEqual(await likeEvents(stack.api), [])
  stack.as(guest)
  const cleared = await stack.api(request('/api/library/like-events', { method: 'DELETE' }))
  assert.deepEqual(await cleared.json(), { deleted: 1 })
  assert.deepEqual(await likeEvents(stack.api), [])
})

test('the server, not the client, says what the song, DJ and genre were', async () => {
  const stack = setup()
  await roomWithQueue(stack.api)
  for (const body of [
    { trackId: 'sp-red-1', liked: true, source: 'player', dj: 'Fake' },
    { trackId: 'sp-red-1', liked: true, source: 'player', genre: 'polka' },
    { trackId: 'sp-red-1', liked: true, source: 'player', title: 'Spoof' },
    { trackId: 'sp-red-1', liked: true, source: 'sidebar' },
    { trackId: 'sp-red-1', liked: 'yes', source: 'player' },
    { liked: true, source: 'player' },
  ]) {
    assert.equal((await like(stack.api, body)).status, 400, JSON.stringify(body))
  }
  // Only a song that is playing or queued in the room can be liked.
  const elsewhere = await like(stack.api, { trackId: 'sp-nowhere', liked: true, source: 'queue' })
  assert.equal(elsewhere.status, 404)
  assert.deepEqual(await likeEvents(stack.api), [])
})

test('likes need a signed-in member of the room', async () => {
  const stack = setup()
  await roomWithQueue(stack.api)
  stack.as(null)
  assert.equal(
    (await like(stack.api, { trackId: 'sp-red-1', liked: true, source: 'player' })).status,
    401,
  )
  assert.equal((await stack.api(request('/api/library/likes'))).status, 401)
  stack.as({ id: 'stranger', name: 'Stranger' })
  assert.equal(
    (await like(stack.api, { trackId: 'sp-red-1', liked: true, source: 'player' })).status,
    404,
  )
})
