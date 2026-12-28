import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Knex } from 'knex'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import { KnexChatMessageRepository } from './chat-message-repository.ts'
import { KnexDjRepository } from './dj-repository.ts'
import { KnexMutedTrackRepository } from './library-telemetry-repository.ts'
import { KnexLikeRepository } from './like-repository.ts'
import { KnexListeningEventRepository } from './listening-event-repository.ts'
import { KnexListeningItemRepository } from './listening-item-repository.ts'
import { KnexMuteEventRepository } from './mute-event-repository.ts'
import { KnexMutedArtistRepository } from './muted-artist-repository.ts'
import { KnexPlaybackEventRepository } from './playback-event-repository.ts'
import { KnexPlaylistRepository } from './playlist-repository.ts'
import { KnexQueueRepository } from './queue-repository.ts'
import { KnexRoomRepository } from './room-repository.ts'
import { KnexRoomTrackRepository } from './room-track-repository.ts'

// Owner direction (28 December 2026): every delete is a soft delete, so all
// data is kept for later analysis. Each delete below must leave its rows in
// the database, marked, while the app stops returning them.

const count = async (db: Knex, table: string, where: Record<string, unknown> = {}) =>
  Number((await db(table).where(where).count('* as n').first())?.n)
const marked = async (
  db: Knex,
  table: string,
  where: Record<string, unknown>,
  column = 'deleted_at',
) => Number((await db(table).where(where).whereNotNull(column).count('* as n').first())?.n)

async function withSchema(run: (db: Knex) => Promise<void>) {
  const schemaName = 'soft_delete_test_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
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

const track = (id: string, title = 'Song ' + id, artist = 'Band') => ({
  id,
  provider: 'spotify' as const,
  uri: 'spotify:track:' + id,
  title,
  artist,
})

test('every delete is a soft delete: the rows stay, marked, and the app no longer returns them', async () => {
  await withSchema(async (db) => {
    const accounts = new KnexAccountRepository(db)
    const host = await accounts.upsertBySpotifyId('sp-soft-host', 'Host')
    const rooms = new KnexRoomRepository(db)
    const room = await rooms.create({
      ownerId: host.id,
      hostKey: 'host-key-soft',
      guestKey: 'guest-key-soft',
      dj: 'Rusty',
      currentTrack: null,
    })

    // Muted songs: unmuting keeps the row; muting again brings it back.
    const mutedTracks = new KnexMutedTrackRepository(db)
    const muted = await mutedTracks.muteTrack({
      accountId: host.id,
      trackId: 't1',
      title: 'A',
      artist: 'B',
    })
    assert.equal(await mutedTracks.unmuteTrack(host.id, 't1'), true)
    assert.equal(await mutedTracks.isMuted(host.id, 't1'), false)
    assert.deepEqual(await mutedTracks.findActiveMuted(host.id), [])
    assert.equal(await marked(db, 'muted_tracks', { track_id: 't1' }), 1)
    assert.equal(await mutedTracks.unmuteTrack(host.id, 't1'), false, 'already unmuted')
    const again = await mutedTracks.muteTrack({
      accountId: host.id,
      trackId: 't1',
      title: 'A',
      artist: 'B',
    })
    assert.equal(again.id, muted.id)
    assert.equal(await mutedTracks.isMuted(host.id, 't1'), true)

    // Muted artists.
    const mutedArtists = new KnexMutedArtistRepository(db)
    await mutedArtists.muteArtist(host.id, 'Polaris')
    assert.equal(await mutedArtists.unmuteArtist(host.id, 'polaris'), true)
    assert.deepEqual(await mutedArtists.findByAccount(host.id), [])
    assert.equal(await marked(db, 'muted_artists', { artist_key: 'polaris' }), 1)
    assert.equal(await mutedArtists.unmuteArtist(host.id, 'polaris'), false)
    await mutedArtists.muteArtist(host.id, 'Polaris')
    assert.equal((await mutedArtists.findByAccount(host.id)).length, 1)

    // Likes and like history.
    const likes = new KnexLikeRepository(db)
    const song = { trackId: 'l1', title: 'Liked', artist: 'Band', albumArtUrl: null }
    await likes.setLiked(host.id, song, true)
    await likes.setLiked(host.id, song, false)
    assert.deepEqual(await likes.likedTrackIds(host.id), [])
    assert.equal(await marked(db, 'track_likes', { track_id: 'l1' }), 1)
    await likes.setLiked(host.id, song, true)
    assert.deepEqual(await likes.likedTrackIds(host.id), ['l1'])
    await likes.recordEvent({
      accountId: host.id,
      roomId: room.id,
      actorClass: 'host',
      action: 'like',
      source: 'player',
      dj: 'Rusty',
      djGenre: 'rock',
      trackId: 'l1',
      uri: 'spotify:track:l1',
      title: 'Liked',
      artist: 'Band',
      genre: null,
      albumArtUrl: null,
      durationMs: null,
      previewUrl: null,
      playing: true,
      queuePosition: null,
      addedBy: null,
      trackSource: null,
    })
    assert.equal(await likes.deleteEvents(host.id), 1)
    assert.deepEqual(await likes.findEvents(host.id, 10), [])
    assert.equal(await marked(db, 'like_events', { account_id: host.id }), 1)

    // Mute history.
    const muteEvents = new KnexMuteEventRepository(db)
    await muteEvents.record({
      accountId: host.id,
      action: 'mute',
      target: 'song',
      trackId: 't1',
      artistKey: null,
    })
    assert.equal(await muteEvents.deleteByAccount(host.id), 1)
    assert.deepEqual(await muteEvents.findByAccount(host.id, 10), [])
    assert.equal(await marked(db, 'mute_events', { account_id: host.id }), 1)

    // Playback history, by account and by retention cut-off.
    const playback = new KnexPlaybackEventRepository(db)
    await playback.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 'p1',
      kind: 'play',
    })
    assert.equal(await playback.deleteByAccount(host.id), 1)
    assert.deepEqual(await playback.findByAccount(host.id), [])
    await playback.recordEvent({
      roomId: room.id,
      accountId: host.id,
      actorClass: 'host',
      trackId: 'p2',
      kind: 'skip',
    })
    assert.equal(await playback.deleteOlderThan(Date.now() + 60_000), 1)
    assert.deepEqual(await playback.findByAccount(host.id), [])
    assert.equal(await count(db, 'playback_events'), 2, 'both events are still stored')
    assert.equal(await marked(db, 'playback_events', {}), 2)

    // Listening history and stored recent plays.
    const listening = new KnexListeningEventRepository(db)
    await listening.recordEvent({
      accountId: host.id,
      provider: 'encore',
      trackId: 'e1',
      title: 'Heard',
      artist: 'Band',
      playedAt: new Date(),
      eventKey: 'encore:e1:soft',
    })
    assert.equal(await listening.deleteByAccount(host.id), 1)
    assert.deepEqual(
      await listening.findEventsByWindow(
        host.id,
        'encore',
        new Date(0),
        new Date(Date.now() + 60_000),
      ),
      [],
    )
    assert.equal(await marked(db, 'listening_events', { account_id: host.id }), 1)
    const items = new KnexListeningItemRepository(db)
    await items.upsertMany(host.id, 'spotify', [{ id: 'i1', title: 'Recent', artist: 'Band' }])
    assert.equal(await items.deleteByAccountAndProvider(host.id, 'spotify'), 1)
    assert.deepEqual(await items.findByAccountAndProvider(host.id, 'spotify'), [])
    assert.equal(await marked(db, 'listening_items', { account_id: host.id }), 1)
    await items.upsertMany(host.id, 'spotify', [{ id: 'i1', title: 'Recent', artist: 'Band' }])
    assert.equal(
      (await items.findByAccountAndProvider(host.id, 'spotify')).length,
      1,
      'a fresh sync brings it back',
    )

    // Synced playlists: removal, replacement and retention all keep the rows.
    const playlists = new KnexPlaylistRepository(db)
    const playlist = (id: string) => ({
      providerPlaylistId: id,
      name: 'List ' + id,
      tracks: [
        { providerTrackId: 'pt-' + id, uri: 'spotify:track:pt' + id, title: 'T', artist: 'A' },
      ],
    })
    await playlists.replaceForAccount(host.id, [playlist('a'), playlist('b')])
    assert.equal(await playlists.deleteByProviderId(host.id, 'a'), true)
    assert.deepEqual(
      (await playlists.findByAccount(host.id)).map((p) => p.providerPlaylistId),
      ['b'],
    )
    await playlists.replaceForAccount(host.id, [playlist('c')])
    assert.deepEqual(
      (await playlists.findByAccount(host.id)).map((p) => p.providerPlaylistId),
      ['c'],
    )
    assert.equal(await playlists.deleteByAccount(host.id), 1)
    assert.deepEqual(await playlists.findByAccount(host.id), [])
    assert.equal(await count(db, 'spotify_playlists'), 3, 'every playlist is still stored')
    assert.equal(await count(db, 'spotify_playlist_tracks'), 3, 'and every playlist song')
    await playlists.replaceForAccount(host.id, [playlist('a')])
    assert.deepEqual(
      (await playlists.findByAccount(host.id)).map((p) => p.providerPlaylistId),
      ['a'],
    )
    assert.equal(await playlists.deleteOlderThan(Date.now() + 60_000), 1)
    assert.deepEqual(await playlists.findByAccount(host.id), [])

    // Custom DJs: a deleted DJ is kept; its name can be used again.
    const djs = new KnexDjRepository(db)
    const before = await djs.countByAccount(host.id)
    const dj = await djs.create(host.id, { name: 'DJ Soft', prompt: 'Soft.', style: 'Soft rock' })
    assert.equal(await djs.delete(dj.id, host.id), true)
    assert.equal(await djs.findById(dj.id, host.id), null)
    assert.equal(
      (await djs.listByAccount(host.id)).some((d) => d.id === dj.id),
      false,
    )
    assert.equal(await djs.countByAccount(host.id), before)
    assert.equal(await marked(db, 'custom_djs', { id: dj.id }), 1)
    assert.equal(await djs.delete(dj.id, host.id), false, 'already deleted')
    const reused = await djs.create(host.id, {
      name: 'DJ Soft',
      prompt: 'New.',
      style: 'Soft rock',
    })
    assert.notEqual(reused.id, dj.id)

    // The queue: played, removed and cleared songs go to the queue history.
    const queue = new KnexQueueRepository(db)
    await queue.addTrack(room.id, 'q1', host.id)
    await queue.addTrack(room.id, 'q2', host.id)
    await queue.addTrack(room.id, 'q3')
    await queue.popTrack(room.id, 'q1')
    await queue.removeTrack(room.id, 'q2')
    await queue.clearByRoom(room.id)
    assert.deepEqual(await queue.getRequests(room.id), [])
    const history = await db('queue_item_history').where({ room_id: room.id }).orderBy('removed_at')
    assert.deepEqual(
      history.map((row) => [row.track_id, row.reason]),
      [
        ['q1', 'played'],
        ['q2', 'removed'],
        ['q3', 'cleared'],
      ],
    )
    assert.equal(
      (await queue.addTrack(room.id, 'q1', host.id)).queued,
      true,
      'a song can be queued again',
    )

    // Room songs and chat.
    const roomTracks = new KnexRoomTrackRepository(db)
    await roomTracks.upsert(room.id, track('r1'), 'host', host.id)
    assert.equal(await roomTracks.deleteByRoom(room.id), 1)
    assert.deepEqual(await roomTracks.findByRoom(room.id), [])
    assert.equal(await marked(db, 'room_tracks', { room_id: room.id }), 1)
    const chat = new KnexChatMessageRepository(db)
    const message = (id: string) => ({
      id,
      roomId: room.id,
      sender: 'human' as const,
      senderId: host.id,
      senderName: 'Host',
      text: 'hello ' + id,
      mentions: [],
      createdAt: new Date().toISOString(),
    })
    for (const id of ['c1', 'c2', 'c3', 'c4']) await chat.create(message(id))
    await chat.deleteMessage('c1', host.id)
    await chat.deleteByAccountInRoom(room.id, host.id)
    await chat.create(message('c5'))
    await chat.deleteOlderThan(Date.now() + 60_000)
    await chat.create(message('c6'))
    await chat.deleteByRoom(room.id)
    assert.deepEqual(await chat.findByRoom(room.id), [])
    assert.equal(
      await count(db, 'chat_messages', { room_id: room.id }),
      6,
      'every message is still stored',
    )
    assert.equal(await marked(db, 'chat_messages', { room_id: room.id }), 6)

    // Closing a room archives it: it is gone from the app, its data stays.
    assert.equal(await rooms.delete(room.id), true)
    assert.equal(await rooms.findById(room.id), null)
    assert.deepEqual(await rooms.findActiveByOwner(host.id), [])
    assert.equal(await rooms.countActive(), 0)
    assert.equal(await marked(db, 'rooms', { id: room.id }, 'closed_at'), 1)
    assert.equal(await count(db, 'queue_item_history', { room_id: room.id }), 3)
    assert.equal(await rooms.delete(room.id), false, 'already closed')
  })
})

test('a queue entry reaches the queue history exactly once, however many removals race for it (#326)', async () => {
  await withSchema(async (db) => {
    const host = await new KnexAccountRepository(db).upsertBySpotifyId('sp-race-host', 'Host')
    const room = await new KnexRoomRepository(db).create({
      ownerId: host.id,
      hostKey: 'host-key-race',
      guestKey: 'guest-key-race',
      dj: 'Rusty',
      currentTrack: null,
    })
    const queue = new KnexQueueRepository(db)
    const racers = 8
    for (let round = 0; round < 5; round++) {
      const song = `race-${round}`
      await queue.addTrack(room.id, song, host.id)
      await queue.addTrack(room.id, `${song}-other`, host.id)
      // Advancing playback twice at once, and closing the room meanwhile.
      await Promise.all([
        ...Array.from({ length: racers }, () => queue.popTrack(room.id, song)),
        queue.clearByRoom(room.id),
        queue.clearByRoom(room.id),
      ])
      const history = await db('queue_item_history').where({ room_id: room.id, track_id: song })
      assert.equal(history.length, 1, `${song} is in the history once`)
      const other = await db('queue_item_history').where({
        room_id: room.id,
        track_id: `${song}-other`,
      })
      assert.equal(other.length, 1, `${song}-other is in the history once`)
      assert.deepEqual(await queue.getRequests(room.id), [])
    }
  })
})
