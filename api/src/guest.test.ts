import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApi } from './api.ts'
import { createAuth } from './auth.ts'
import { createDb, createDbConfig } from './db/connection.ts'
import { InMemoryRoomRepository, KnexRoomRepository } from './repositories/room-repository.ts'
import { KnexQueueRepository } from './repositories/queue-repository.ts'
import { KnexRoomTrackRepository } from './repositories/room-track-repository.ts'
import { KnexAccountRepository } from './repositories/account-repository.ts'
import { hashSecret } from './repositories/crypto.ts'
import type { Knex } from 'knex'

const origin = 'https://encore.test'
const invite = 'i'.repeat(32)
const song = { title: 'Daylight', artist: 'Band', revision: 1 }
const track = {
  provider: 'spotify' as const,
  title: song.title,
  artist: song.artist,
  id: 'day',
  uri: 'spotify:track:day',
}

async function fixture(db?: Knex, resolveGuestTrack = async () => track) {
  let now = Date.now()
  const ownerId = db
    ? (await new KnexAccountRepository(db).upsertBySpotifyId('owner', 'Owner')).id
    : 'owner'
  const rooms = db ? new KnexRoomRepository(db) : new InMemoryRoomRepository()
  const input = { ownerId, hostKey: 'host', guestKey: 'guest', dj: 'Rusty', currentTrack: null }
  const room = await rooms.create(input)
  const other = await rooms.create({ ...input, guestKey: 'another' })
  await rooms.invitations.createInvitation(room.id, invite, now + 60000)
  const auth = createAuth({ clientId: 'id', redirectUri: origin + '/callback' })
  const api = createApi(auth, {
    roomRepo: rooms,
    clock: () => now,
    resolveGuestTrack,
    ...(db
      ? { queueRepo: new KnexQueueRepository(db), roomTrackRepo: new KnexRoomTrackRepository(db) }
      : {}),
  })
  function send(path: string, body?: unknown, cookie = '', site = origin) {
    return api(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin: site, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }),
    )
  }
  async function join() {
    const res = await send('guest/join', { invite, name: '  Ana  ' })
    assert.equal(res.status, 201)
    const { guestId, roomId } = (await res.json()) as { guestId: string; roomId: string }
    assert.equal(roomId, room.id)
    const header = res.headers.get('set-cookie')!
    for (const part of ['HttpOnly', 'SameSite=', 'Secure', 'Max-Age=60'])
      assert.ok(header.includes(part), part)
    const cookie = header.split(';')[0]
    const call = (action = 'room', body?: unknown, id = room.id, credentials = cookie) =>
      send('guest/' + guestId + '/' + action + '?room=' + id, body, credentials)
    return { guestId, cookie, call }
  }
  return {
    send,
    join,
    room,
    other,
    rooms,
    advance: () => {
      now += 60001
    },
  }
}

test('guest admission rejects missing, expired, revoked, cross-origin and forged invitations', async () => {
  const { send, rooms, room, advance } = await fixture()
  const valid = { name: 'Ana', invite }
  const path = 'guest/join'
  for (const name of ['', '  ', 'A'.repeat(70), 'Host', 'DJ', 'A\u202eB', '<script>'])
    assert.equal((await send(path, { invite, name })).status, 400, name)
  assert.equal((await send(path, { ...valid, role: 'host' })).status, 400)
  assert.equal((await send(path, { name: 'Ana' })).status, 400)
  assert.equal((await send(path, valid, '', 'https://other.test')).status, 403)
  assert.equal((await send(path, valid, '', '')).status, 403)
  assert.equal((await send(path, { ...valid, invite: 'x'.repeat(32) })).status, 403)
  await rooms.invitations.revokeByRoom(room.id)
  assert.equal((await send(path, valid)).status, 403)
  advance()
  assert.equal((await send(path, valid)).status, 403)
})
test('only the invited room is accessible and each name gets a separate session', async () => {
  const { join, send, other, advance } = await fixture()
  const a = await join(),
    b = await join()
  assert.notEqual(a.guestId, b.guestId)
  assert.equal((await a.call('room', undefined, other.id)).status, 403)
  assert.equal((await a.call('room', undefined, undefined, b.cookie)).status, 401)
  for (const path of [
    'auth/musicbrainz/start',
    'profile',
    'spotify/player-token',
    'party',
    'library/likes',
    'djs',
    'listening/history',
  ])
    assert.equal((await send(path, undefined, a.cookie)).status, 401, path)
  for (const path of ['party', 'party/invitations', 'spotify/play', 'party/requests'])
    assert.equal((await send(path, {}, a.cookie)).status, 401, path)
  assert.equal((await a.call('requests', { ...song, djPick: true })).status, 400)
  assert.equal((await a.call('requests', { ...song, track })).status, 400)
  assert.equal((await a.call('room')).status, 200)
  assert.equal((await a.call('leave', {})).status, 204)
  assert.equal((await a.call()).status, 401)
  assert.equal((await b.call()).status, 200)
  advance()
  assert.equal((await b.call()).status, 401)
})
test('join bursts are bounded even when names change', async () => {
  const { send } = await fixture()
  const responses = await Promise.all(
    Array.from({ length: 65 }, (_, i) => send('guest/join', { name: 'Sam ' + i, invite })),
  )
  assert.ok(responses.some((r) => r.status === 201))
  assert.ok(responses.some((r) => r.status === 429))
})
test('revocation during provider lookup prevents a late request', async () => {
  const { join, rooms, room } = await fixture(undefined, async () => {
    await rooms.invitations.revokeByRoom(room.id)
    return track
  })
  const a = await join()
  assert.equal((await a.call('requests', song)).status, 403)
  assert.equal((await a.call()).status, 403)
})

test('guest credentials, attribution and rollback keep user data separate', async () => {
  const schema = 'guest_' + randomUUID().replaceAll('-', '')
  const root = createDb()
  const db = createDb({ ...createDbConfig(), searchPath: [schema] })
  try {
    await root.schema.createSchema(schema)
    await db.migrate.latest()
    const { join, room, advance } = await fixture(db)
    const { guestId, cookie, call } = await join()
    const key = cookie.split('=')[1]
    const credential = await db('guest_sessions').where({ account_id: guestId }).first()
    assert.equal(credential.key, hashSecret(key))
    assert.ok(!JSON.stringify(credential).includes(key))
    assert.equal((await db('accounts').where({ id: guestId }).first()).spotify_id, null)
    assert.equal(
      (await db('sign_in_events').where({ account_id: guestId }).first()).provider,
      'guest',
    )
    assert.equal((await db('sessions')).length, 0)
    const results = await Promise.all([call('requests', song), call('requests', song)])
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(
      (await db('queue_items').where({ room_id: room.id })).map((row) => row.added_by),
      [guestId],
    )
    advance()
    assert.equal((await call()).status, 401)
    assert.equal((await db('guest_sessions')).length, 0)
    await db.migrate.down()
    assert.equal(await db.schema.hasTable('guest_sessions'), false)
    await db.migrate.latest()
    assert.equal((await db('queue_items')).length, 1)
    assert.equal((await db('sign_in_events')).length, 1)
  } finally {
    await db.destroy()
    await root.schema.dropSchemaIfExists(schema, true)
    await root.destroy()
  }
})
