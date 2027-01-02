import { GUEST_LOOKUPS_PER_MINUTE } from '@encore/contracts'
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
import { KnexChatMessageRepository } from './repositories/chat-message-repository.ts'
import { KnexPlaybackEventRepository } from './repositories/playback-event-repository.ts'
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
      ? {
          playbackEventRepo: new KnexPlaybackEventRepository(db),
          queueRepo: new KnexQueueRepository(db),
          roomTrackRepo: new KnexRoomTrackRepository(db),
        }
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

test('guest credentials, attribution and rollback keep user data separate', async (t) => {
  const schema = 'guest_' + randomUUID().replaceAll('-', '')
  const root = createDb()
  const db = createDb({ ...createDbConfig(), searchPath: [schema] })
  try {
    await root.schema.createSchema(schema)
    await db.migrate.latest()
    const { join, room, advance, rooms } = await fixture(db)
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
    const attributed = await new KnexQueueRepository(db).guestRequests(room.id, room.dj)
    assert.equal(attributed.length, 1)
    assert.equal(attributed[0].trackId, track.id)
    assert.match(attributed[0].name, /Ana · Guest/)
    await t.test('a retry never duplicates the guest request event', async () => {
      assert.equal((await call('requests', { ...song, revision: 2 })).status, 409)
      const events = await new KnexPlaybackEventRepository(db).findByAccount(guestId)
      assert.equal(events.length, 1)
      const [event] = events
      assert.equal(event.accountId, guestId)
      assert.equal(event.actorClass, 'guest')
      assert.equal(event.kind, 'request')
      assert.equal(event.roomId, room.id)
      assert.equal(event.trackId, track.id)
      assert.equal(event.dj, room.dj)
      assert.equal(event.origin, 'chat')
      assert.equal(event.trackSource, 'request')
      assert.equal(event.toIndex, 0)
      assert.equal(event.queueLength, 1)
    })
    const since = Number(credential.joined_at) + 1
    assert.equal(await rooms.guests.latest(room.id, since), since - 1)
    const history = new KnexChatMessageRepository(db)
    const message = {
      id: 'eligible',
      roomId: room.id,
      sender: 'dj' as const,
      senderId: room.dj,
      senderName: room.dj,
      text: 'eligible',
      dj: room.dj,
      mentions: [],
      createdAt: new Date(since).toISOString(),
      contextSince: since,
    }
    await history.create(message)
    await history.create({
      ...message,
      id: 'delayed',
      contextSince: 0,
      createdAt: new Date(since + 1).toISOString(),
    })
    await history.create({
      ...message,
      id: 'previous',
      dj: 'Previous',
      createdAt: new Date(since + 2).toISOString(),
    })
    const visible = await history.findByRoom(room.id, { dj: room.dj, guestSince: since, limit: 1 })
    assert.deepEqual(
      visible.map((m) => m.id),
      ['eligible'],
    )
    advance()
    assert.equal((await call()).status, 401)
    assert.equal((await db('guest_sessions')).length, 0)
    await db.migrate.down({ name: '0026_guest_sessions.ts' })
    assert.equal(await db.schema.hasTable('guest_sessions'), false)
    await db.migrate.latest()
    assert.equal((await db('chat_messages')).length, 3)
    assert.equal((await db('queue_items')).length, 1)
    assert.equal((await db('sign_in_events')).length, 1)
    const migration = { name: '0028_chat_song_offers.ts' }
    await t.test('the offer column rolls back safely before the first offer', async () => {
      await db.migrate.down(migration)
      assert.equal(await db.schema.hasColumn('chat_messages', 'song_offer'), false)
      await db.migrate.up(migration)
      assert.equal((await history.findById('eligible'))?.actionCard, undefined)
    })
    await t.test(
      'eligible direct song offers survive PostgreSQL replay without preview URLs',
      async () => {
        const offer = {
          ...message,
          id: 'offer',
          text: 'I found Daylight by Band on Spotify.',
          actionCard: {
            type: 'queue_suggestion' as const,
            track: { ...track, previewUrl: 'https://example.test/preview' },
          },
        }
        await history.create(offer)
        await history.create({
          ...offer,
          id: 'earlier-context',
          contextSince: 0,
          createdAt: new Date(since + 50).toISOString(),
        })
        const replay = await history.findByRoom(room.id, { dj: room.dj, guestSince: since })
        assert.deepEqual(replay.find((m) => m.id === 'offer')?.actionCard, {
          type: 'queue_suggestion',
          track,
        })
        assert.equal(
          replay.some((m) => m.id === 'earlier-context'),
          false,
        )
        assert.equal(JSON.stringify(replay).includes('preview'), false)
        const stored = await db('chat_messages').where({ id: offer.id }).first('song_offer')
        assert.equal(JSON.stringify(stored.song_offer).includes('preview'), false)
        const order = {
          ...offer,
          id: 'order',
          actionCard: { type: 'running_order' as const, tracks: [track] },
        }
        await history.create(order)
        assert.deepEqual((await history.findById('order'))?.actionCard, order.actionCard)
        await assert.rejects(db.migrate.down(migration), /song offers/)
        assert.equal((await history.findById('offer'))?.actionCard?.type, 'queue_suggestion')
      },
    )
  } finally {
    await db.destroy()
    await root.schema.dropSchemaIfExists(schema, true)
    await root.destroy()
  }
})

test('closed rooms and replaced invitations cannot admit a late guest or reuse an old session', async () => {
  for (const action of ['close', 'replace', 'expire']) {
    const { rooms, room, advance, join } = await fixture()
    const guest = await join()
    const invitation = await rooms.invitations.findValidInvitation(invite, Date.now())
    assert.ok(invitation)
    const before = await rooms.invitations.findMembershipsByRoom(room.id, Date.now())
    assert.ok(before.some((m) => m.accountId === guest.guestId))
    if (action === 'close') await rooms.delete(room.id)
    if (action === 'replace') {
      await rooms.invitations.revokeByRoom(room.id)
      await rooms.invitations.createInvitation(room.id, 'y'.repeat(32), Date.now() + 60000)
    }
    if (action === 'expire') advance()
    assert.equal(
      await rooms.guests.admit(invitation, 'Late', 'unissued', () =>
        action === 'expire' ? invitation.expiresAt : Date.now(),
      ),
      null,
    )
    for (const res of [await guest.call(), await guest.call('requests', song)])
      assert.equal(res.status, action === 'expire' ? 401 : 403)
  }
})

test('stale and invalid requests spend no catalogue budget and repeated lookups stop at the limit', async () => {
  let calls = 0
  const { join } = await fixture(undefined, async () => {
    calls++
    return { ...track, uri: 'spotify:track:other' }
  })
  const guest = await join()
  assert.equal((await guest.call('requests', { ...song, revision: 0 })).status, 409)
  assert.equal((await guest.call('requests', { ...song, addedBy: 'owner' })).status, 400)
  assert.equal(calls, 0)
  for (let i = 0; i < GUEST_LOOKUPS_PER_MINUTE; i++)
    assert.equal((await guest.call('requests', song)).status, 422)
  assert.equal((await guest.call('requests', song)).status, 429)
  assert.equal(calls, GUEST_LOOKUPS_PER_MINUTE)
})
