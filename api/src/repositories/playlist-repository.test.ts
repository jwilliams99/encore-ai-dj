import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import {
  KnexPlaylistRepository,
  InMemoryPlaylistRepository,
  type NewPlaylist,
} from './playlist-repository.ts'

const nightPlaylist = (name = 'Late Night Drive'): NewPlaylist => ({
  providerPlaylistId: 'pl-night',
  name,
  tracks: [
    {
      providerTrackId: 'sp-low-1',
      uri: 'spotify:track:sp-low-1',
      title: 'Low Orbit',
      artist: 'Astral Club',
      previewUrl: 'https://p.scdn.co/mp3-preview/low',
      durationMs: 190000,
    },
    {
      providerTrackId: 'sp-sun-1',
      uri: 'spotify:track:sp-sun-1',
      title: 'Sun Room',
      artist: 'Mira Lane',
      previewUrl: null,
    },
  ],
})

const morningPlaylist: NewPlaylist = {
  providerPlaylistId: 'pl-morning',
  name: 'Morning Commute',
  tracks: [],
}

const tableCount = async (db: Awaited<ReturnType<typeof getDb>>, table: string) =>
  Number((await db(table).count('* as count').first())?.count)

test('InMemoryPlaylistRepository replaces, scopes, prunes and deletes synced playlists', async () => {
  const repo = new InMemoryPlaylistRepository()
  assert.equal(await repo.replaceForAccount('acc-a', [nightPlaylist(), morningPlaylist]), 2)

  // Reads are account-scoped and deterministic (name order); tracks keep order.
  const owned = await repo.findByAccount('acc-a')
  assert.deepEqual(
    owned.map((playlist) => playlist.name),
    ['Late Night Drive', 'Morning Commute'],
  )
  assert.deepEqual(await repo.findByAccount('acc-b'), [])
  const tracks = owned[0].tracks
  assert.deepEqual(
    tracks.map((track) => track.providerTrackId),
    ['sp-low-1', 'sp-sun-1'],
  )
  assert.deepEqual(
    tracks.map((track) => track.position),
    [0, 1],
  )
  assert.equal(tracks[0].previewUrl, 'https://p.scdn.co/mp3-preview/low')
  assert.equal(tracks[0].durationMs, 190000)
  assert.equal(tracks[1].previewUrl, null)
  assert.equal(tracks[1].durationMs, undefined)
  assert.equal(owned[0].provider, 'spotify')
  assert.equal(owned[0].accountId, 'acc-a')
  assert.ok(owned[0].id)
  assert.ok(owned[0].syncedAt)

  // Re-sync replaces the account snapshot wholesale.
  assert.equal(await repo.replaceForAccount('acc-a', [nightPlaylist('Renamed Drive')]), 1)
  const refreshed = await repo.findByAccount('acc-a')
  assert.equal(refreshed.length, 1)
  assert.equal(refreshed[0].name, 'Renamed Drive')

  // Single-playlist deletion never crosses accounts.
  assert.equal(await repo.deleteByProviderId('acc-b', 'pl-night'), false)
  assert.equal(await repo.deleteByProviderId('acc-a', 'pl-night'), true)
  assert.deepEqual(await repo.findByAccount('acc-a'), [])

  // Retention pruning removes snapshots older than the cutoff.
  await repo.replaceForAccount('acc-a', [nightPlaylist()])
  assert.equal(await repo.deleteOlderThan(Date.now() - 60_000), 0)
  assert.equal(await repo.deleteOlderThan(Date.now() + 60_000), 1)
  assert.deepEqual(await repo.findByAccount('acc-a'), [])

  // Account deletion removes only that account's playlists.
  await repo.replaceForAccount('acc-a', [nightPlaylist()])
  await repo.replaceForAccount('acc-b', [morningPlaylist])
  assert.equal(await repo.deleteByAccount('acc-a'), 1)
  assert.equal((await repo.findByAccount('acc-b')).length, 1)
})

test('KnexPlaylistRepository replaces, scopes, prunes and cascades synced playlists in PostgreSQL', async () => {
  // Isolated schema (the migrations.test.ts pattern) keeps this suite
  // independent of the shared public schema and leaves no residue behind.
  const db = getDb()
  const schemaName = 'plr_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })
  await testDb.migrate.latest()
  const accountRepo = new KnexAccountRepository(testDb)
  const repo = new KnexPlaylistRepository(testDb)

  try {
    const owner = await accountRepo.upsertBySpotifyId('sp-plr-owner', 'Playlist Owner')
    const stranger = await accountRepo.upsertBySpotifyId('sp-plr-stranger', 'Playlist Stranger')

    assert.equal(await repo.replaceForAccount(owner.id, [nightPlaylist(), morningPlaylist]), 2)

    // Reads are account-scoped; track snapshots round-trip in order.
    const owned = await repo.findByAccount(owner.id)
    assert.deepEqual(
      owned.map((playlist) => playlist.name),
      ['Late Night Drive', 'Morning Commute'],
    )
    assert.deepEqual(await repo.findByAccount(stranger.id), [])
    const tracks = owned[0].tracks
    assert.deepEqual(
      tracks.map((track) => track.providerTrackId),
      ['sp-low-1', 'sp-sun-1'],
    )
    assert.equal(tracks[0].title, 'Low Orbit')
    assert.equal(tracks[0].artist, 'Astral Club')
    assert.equal(tracks[0].uri, 'spotify:track:sp-low-1')
    assert.equal(tracks[0].previewUrl, 'https://p.scdn.co/mp3-preview/low')
    assert.equal(tracks[0].durationMs, 190000)
    assert.equal(tracks[1].previewUrl, null)
    assert.equal(tracks[1].durationMs, undefined)
    assert.equal(owned[0].provider, 'spotify')
    assert.equal(owned[0].accountId, owner.id)
    assert.ok(owned[0].syncedAt)

    // Re-sync replaces the snapshot without violating the unique constraint.
    assert.equal(await repo.replaceForAccount(owner.id, [nightPlaylist('Renamed Drive')]), 1)
    const refreshed = await repo.findByAccount(owner.id)
    assert.equal(refreshed.length, 1)
    assert.equal(refreshed[0].name, 'Renamed Drive')

    // Single-playlist deletion never crosses accounts, and is a soft delete:
    // the playlist and its song snapshots are kept.
    const storedTracks = await tableCount(testDb, 'spotify_playlist_tracks')
    assert.equal(await repo.deleteByProviderId(stranger.id, 'pl-night'), false)
    assert.equal(await repo.deleteByProviderId(owner.id, 'pl-night'), true)
    assert.equal(await repo.deleteByProviderId(owner.id, 'pl-night'), false)
    assert.deepEqual(await repo.findByAccount(owner.id), [])
    assert.equal(await tableCount(testDb, 'spotify_playlist_tracks'), storedTracks)

    // Retention pruning removes snapshots older than the cutoff.
    await repo.replaceForAccount(owner.id, [nightPlaylist()])
    await repo.replaceForAccount(stranger.id, [morningPlaylist])
    assert.equal(await repo.deleteOlderThan(Date.now() - 60_000), 0)
    assert.equal(await repo.deleteOlderThan(Date.now() + 60_000), 2)
    assert.deepEqual(await repo.findByAccount(owner.id), [])
    assert.deepEqual(await repo.findByAccount(stranger.id), [])

    // Account deletion removes only that account's playlists.
    await repo.replaceForAccount(owner.id, [nightPlaylist()])
    await repo.replaceForAccount(stranger.id, [morningPlaylist])
    assert.equal(await repo.deleteByAccount(owner.id), 1)
    assert.equal((await repo.findByAccount(stranger.id)).length, 1)

    // Removing an account row (the app never does) still cascades in the
    // database to its playlists and their track snapshots; the owner's
    // soft-deleted playlists are untouched.
    const ownerPlaylists = await testDb('spotify_playlists').where({ account_id: owner.id })
    await testDb('accounts').where({ id: stranger.id }).delete()
    assert.equal(await tableCount(testDb, 'spotify_playlists'), ownerPlaylists.length)
    assert.equal(
      Number(
        (
          await testDb('spotify_playlist_tracks')
            .whereNotIn(
              'playlist_id',
              ownerPlaylists.map((row) => row.id),
            )
            .count('* as n')
            .first()
        )?.n,
      ),
      0,
    )
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})
