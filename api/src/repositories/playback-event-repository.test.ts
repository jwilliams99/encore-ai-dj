import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import { KnexRoomRepository } from './room-repository.ts'
import {
  KnexPlaybackEventRepository,
  InMemoryPlaybackEventRepository,
} from './playback-event-repository.ts'

test('InMemoryPlaybackEventRepository records, scopes and deletes playback events', async () => {
  const repo = new InMemoryPlaybackEventRepository()

  const first = await repo.recordEvent({
    roomId: 'room-1',
    accountId: 'acc-host',
    actorClass: 'host',
    trackId: 'sp-1',
    kind: 'play',
  })
  assert.ok(first.id)
  assert.ok(first.createdAt)
  assert.equal(first.roomId, 'room-1')
  assert.equal(first.actorClass, 'host')
  await repo.recordEvent({
    roomId: 'room-1',
    accountId: 'acc-guest',
    actorClass: 'guest',
    trackId: 'sp-1',
    kind: 'pause',
  })
  const second = await repo.recordEvent({
    roomId: 'room-2',
    accountId: 'acc-host',
    actorClass: 'host',
    trackId: 'sp-2',
    kind: 'queue-add',
  })

  // Reads are account-scoped, newest first.
  const hostEvents = await repo.findByAccount('acc-host')
  assert.deepEqual(
    hostEvents.map((event) => event.id),
    [second.id, first.id],
  )
  assert.equal((await repo.findByAccount('acc-guest')).length, 1)
  assert.deepEqual(await repo.findByAccount('acc-stranger'), [])

  // Room-scoped purge clears every actor's events for that room only.
  assert.equal(await repo.deleteByRoom('room-1'), 2)
  assert.deepEqual(await repo.findByAccount('acc-guest'), [])
  assert.deepEqual(
    (await repo.findByAccount('acc-host')).map((event) => event.id),
    [second.id],
  )

  // Retention pruning removes events older than the cutoff.
  assert.equal(await repo.deleteOlderThan(Date.now() - 60_000), 0)
  assert.equal(await repo.deleteOlderThan(Date.now() + 60_000), 1)
  assert.deepEqual(await repo.findByAccount('acc-host'), [])

  // Account deletion removes only that account's events.
  await repo.recordEvent({ accountId: 'acc-a', actorClass: 'host', trackId: 'sp-3', kind: 'play' })
  await repo.recordEvent({
    accountId: 'acc-b',
    actorClass: 'guest',
    trackId: 'sp-3',
    kind: 'request',
  })
  assert.equal(await repo.deleteByAccount('acc-a'), 1)
  assert.equal((await repo.findByAccount('acc-b')).length, 1)
})

test('KnexPlaybackEventRepository records, scopes and prunes playback events, keeping them when their room goes, in PostgreSQL', async () => {
  // Isolated schema (the migrations.test.ts pattern): a second suite calling
  // migrate.latest() on the shared public schema races repositories.test.ts on
  // a fresh database — concurrent CREATE TABLE knex_migrations collides with a
  // duplicate pg_type key. Isolating keeps this suite independent and leaves no
  // residue behind.
  const db = getDb()
  const schemaName = 'pbe_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })
  await testDb.migrate.latest()
  const accountRepo = new KnexAccountRepository(testDb)
  const roomRepo = new KnexRoomRepository(testDb)
  const repo = new KnexPlaybackEventRepository(testDb)

  try {
    const host = await accountRepo.upsertBySpotifyId('sp-pbe-host', 'Playback Host')
    const guest = await accountRepo.upsertBySpotifyId('sp-pbe-guest', 'Playback Guest')
    const room = await roomRepo.create({
      id: 'room-pbe-' + Date.now(),
      ownerId: host.id,
      hostKey: 'hk-pbe',
      guestKey: 'gk-pbe',
      dj: 'Rusty',
      currentTrack: 'sp-red-1',
      revision: 1,
    })

    const recorded = await repo.recordEvent({
      roomId: room.id,
      accountId: guest.id,
      actorClass: 'guest',
      trackId: 'sp-red-1',
      kind: 'request',
    })
    assert.ok(recorded.id)
    assert.equal(recorded.roomId, room.id)
    assert.equal(recorded.accountId, guest.id)
    assert.equal(recorded.actorClass, 'guest')
    assert.equal(recorded.kind, 'request')
    assert.ok(recorded.createdAt)
    await repo.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 'sp-red-1',
      kind: 'queue-add',
    })

    // Reads are account-scoped, newest first.
    const hostEvents = await repo.findByAccount(host.id)
    assert.equal(hostEvents.length, 1)
    assert.equal(hostEvents[0].kind, 'queue-add')
    assert.equal((await repo.findByAccount(guest.id)).length, 1)

    // Retention pruning: a past cutoff removes nothing, a future cutoff clears
    // the room's events.
    assert.equal(await repo.deleteOlderThan(Date.now() - 60_000), 0)
    assert.equal(await repo.deleteOlderThan(Date.now() + 60_000), 2)
    assert.deepEqual(await repo.findByAccount(host.id), [])
    assert.deepEqual(await repo.findByAccount(guest.id), [])

    // Room-scoped purge.
    await repo.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 'sp-red-1',
      kind: 'play',
    })
    assert.equal(await repo.deleteByRoom(room.id), 1)
    assert.deepEqual(await repo.findByAccount(host.id), [])

    // Account deletion removes only that account's events.
    await repo.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 'sp-red-1',
      kind: 'accept',
    })
    await repo.recordEvent({
      roomId: room.id,
      accountId: guest.id,
      actorClass: 'guest',
      trackId: 'sp-red-1',
      kind: 'pause',
    })
    assert.equal(await repo.deleteByAccount(guest.id), 1)
    assert.equal((await repo.findByAccount(host.id)).length, 1)

    // Telemetry is kept forever: deleting the room clears the event's room link.
    await testDb('rooms').where({ id: room.id }).delete()
    const kept = await repo.findByAccount(host.id)
    assert.equal(kept.length, 1)
    assert.equal(kept[0].roomId, null)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})
