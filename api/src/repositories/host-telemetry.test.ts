import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Knex } from 'knex'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import { InMemoryDjEventRepository, KnexDjEventRepository } from './dj-event-repository.ts'
import { KnexMuteEventRepository } from './mute-event-repository.ts'
import { KnexPlaybackEventRepository } from './playback-event-repository.ts'
import { InMemoryQueueRepository, KnexQueueRepository } from './queue-repository.ts'
import { KnexRoomRepository } from './room-repository.ts'
import { KnexTrackPlayRepository } from './track-play-repository.ts'

// Host telemetry (owner direction, 28 December 2026): every host action is
// recorded with where it happened in the song, the queue and the app.

async function withSchema(run: (db: Knex) => Promise<void>) {
  const schemaName = 'host_telemetry_test_' + Date.now()
  await getDb().raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const db = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await db.migrate.latest()
    await run(db)
  } finally {
    await db.destroy()
    await getDb().raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
}

test('host telemetry is stored with its song, queue, app and DJ context in PostgreSQL', async () => {
  await withSchema(async (db) => {
    const host = await new KnexAccountRepository(db).upsertBySpotifyId('sp-tele-host', 'Host')
    const room = await new KnexRoomRepository(db).create({
      ownerId: host.id,
      hostKey: 'host-key-tele',
      guestKey: 'guest-key-tele',
      dj: 'Rusty',
      currentTrack: null,
    })

    // Playback events carry every new field, and room events need no song.
    const playback = new KnexPlaybackEventRepository(db)
    const skip = await playback.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 't1',
      kind: 'skip',
      positionMs: 42_000,
      durationMs: 200_000,
      relatedTrackId: 't2',
      origin: 'player',
      trackSource: 'dj',
      dj: 'Rusty',
      djStyle: 'Metalcore',
    })
    assert.equal(skip.positionMs, 42_000)
    assert.equal(skip.durationMs, 200_000)
    assert.equal(skip.relatedTrackId, 't2')
    assert.equal(skip.origin, 'player')
    assert.equal(skip.trackSource, 'dj')
    assert.equal(skip.djStyle, 'Metalcore')
    const move = await playback.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 't3',
      kind: 'queue-move',
      fromIndex: 3,
      toIndex: 0,
      queueLength: 5,
      replay: false,
    })
    assert.deepEqual(
      [move.fromIndex, move.toIndex, move.queueLength, move.replay],
      [3, 0, 5, false],
    )
    const change = await playback.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: null,
      kind: 'dj-change',
      valueBefore: 'Rusty',
      valueAfter: 'Nyx',
    })
    assert.equal(change.trackId, null)
    assert.deepEqual([change.valueBefore, change.valueAfter], ['Rusty', 'Nyx'])
    assert.equal(change.positionMs, null, 'fields not given are null')
    const stored = await playback.findByAccount(host.id)
    assert.deepEqual(stored.map((event) => event.kind).sort(), ['dj-change', 'queue-move', 'skip'])

    // Mute events know the room, DJ, song and where the mute was done.
    const mutes = new KnexMuteEventRepository(db)
    const mute = await mutes.record({
      accountId: host.id,
      action: 'mute',
      target: 'song',
      trackId: 't1',
      artistKey: null,
      roomId: room.id,
      dj: 'Rusty',
      djStyle: 'Metalcore',
      title: 'Song',
      artist: 'Band',
      origin: 'queue',
    })
    assert.deepEqual(
      [mute.roomId, mute.dj, mute.djStyle, mute.title, mute.artist, mute.origin],
      [room.id, 'Rusty', 'Metalcore', 'Song', 'Band', 'queue'],
    )
    const bare = await mutes.record({
      accountId: host.id,
      action: 'unmute',
      target: 'artist',
      trackId: null,
      artistKey: 'band',
    })
    assert.equal(bare.roomId, null, 'a mute from My music has no room')

    // Plays know their room and DJ.
    const plays = new KnexTrackPlayRepository(db)
    await plays.recordPlay(host.id, 't1', 'host', 'metalcore', { roomId: room.id, dj: 'Rusty' })
    const play = await db('track_plays').where({ track_id: 't1' }).first()
    assert.deepEqual([play.room_id, play.dj], [room.id, 'Rusty'])

    // DJ changes: what changed, with style and fingerprint before and after.
    const djEvents = new KnexDjEventRepository(db)
    await djEvents.record({
      accountId: host.id,
      djId: 'dj-1',
      djName: 'Nyx',
      action: 'edit',
      changed: ['style', 'prompt'],
      styleBefore: 'Metalcore',
      styleAfter: 'Black metal',
      versionBefore: 'aaaa',
      versionAfter: 'bbbb',
      coverIntervalBefore: null,
      coverIntervalAfter: null,
    })
    const [edit] = await djEvents.findByAccount(host.id, 10)
    assert.deepEqual(edit.changed, ['style', 'prompt'])
    assert.deepEqual([edit.styleBefore, edit.styleAfter], ['Metalcore', 'Black metal'])
    assert.deepEqual([edit.versionBefore, edit.versionAfter], ['aaaa', 'bbbb'])

    // A replay is a song this room already played (from the queue history).
    const queue = new KnexQueueRepository(db)
    assert.equal(await queue.wasPlayed(room.id, 'r1'), false)
    await queue.addTrack(room.id, 'r1', host.id)
    await queue.popTrack(room.id, 'r1')
    assert.equal(await queue.wasPlayed(room.id, 'r1'), true)
    await queue.addTrack(room.id, 'r2', host.id)
    await queue.removeTrack(room.id, 'r2')
    assert.equal(await queue.wasPlayed(room.id, 'r2'), false, 'removed is not played')
  })
})

test('the in-memory repositories keep DJ events and played songs too', async () => {
  const djEvents = new InMemoryDjEventRepository()
  await djEvents.record({
    accountId: 'acc',
    djId: 'dj-1',
    djName: 'Nyx',
    action: 'create',
    changed: [],
    styleBefore: null,
    styleAfter: 'Black metal',
    versionBefore: null,
    versionAfter: 'bbbb',
    coverIntervalBefore: null,
    coverIntervalAfter: 30,
  })
  assert.equal((await djEvents.findByAccount('acc', 10))[0].action, 'create')
  assert.deepEqual(await djEvents.findByAccount('other', 10), [])
  const queue = new InMemoryQueueRepository()
  await queue.addTrack('room', 'r1', 'acc', undefined, 'Rusty')
  assert.equal(await queue.wasPlayed('room', 'r1'), false)
  await queue.popTrack('room', 'r1', 'Rusty')
  assert.equal(await queue.wasPlayed('room', 'r1'), true)
})
