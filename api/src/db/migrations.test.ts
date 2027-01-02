import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_CUSTOM_DJ_PROMPT_LENGTH,
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  COVER_INTERVAL_MINUTES_CHOICES,
  createDjInputSchema,
  djChatMessageSchema,
  djNameSchema,
  djTrackEventSchema,
  listeningItemSchema,
  muteArtistInputSchema,
  muteTrackInputSchema,
  playlistSchema,
  playlistTrackSchema,
  partySchema,
  roomTrackSchema,
  updateDjInputSchema,
} from '@encore/contracts'
import { createDb, createDbConfig, getDb, closeDb } from './connection.ts'
import { KnexRoomRepository } from '../repositories/room-repository.ts'
import { KnexMuteEventRepository } from '../repositories/mute-event-repository.ts'
import { KnexLikeRepository } from '../repositories/like-repository.ts'

test('migration 0001 creates accounts, sessions and listening_connections tables reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    // Run latest migrations in isolated test schema
    const [_batchNo, log] = await testDb.migrate.latest()
    assert.ok(Array.isArray(log))
    assert.ok(log.length > 0, 'Migration should run at least one file')

    // Verify accounts table exists and has required columns
    const hasAccounts = await testDb.schema.hasTable('accounts')
    assert.equal(hasAccounts, true, 'accounts table must exist')
    const hasAccountsId = await testDb.schema.hasColumn('accounts', 'id')
    assert.equal(hasAccountsId, true, 'accounts.id must exist')
    const hasSpotifyId = await testDb.schema.hasColumn('accounts', 'spotify_id')
    assert.equal(hasSpotifyId, true, 'accounts.spotify_id must exist')
    const hasAccountsName = await testDb.schema.hasColumn('accounts', 'name')
    assert.equal(hasAccountsName, true, 'accounts.name must exist')

    // Verify sessions table exists and has required columns
    const hasSessions = await testDb.schema.hasTable('sessions')
    assert.equal(hasSessions, true, 'sessions table must exist')
    const hasSessionKey = await testDb.schema.hasColumn('sessions', 'key')
    assert.equal(hasSessionKey, true, 'sessions.key must exist')
    const hasAccountId = await testDb.schema.hasColumn('sessions', 'account_id')
    assert.equal(hasAccountId, true, 'sessions.account_id must exist')
    const hasAccessToken = await testDb.schema.hasColumn('sessions', 'access_token')
    assert.equal(hasAccessToken, true, 'sessions.access_token must exist')
    const hasRefreshToken = await testDb.schema.hasColumn('sessions', 'refresh_token')
    assert.equal(hasRefreshToken, true, 'sessions.refresh_token must exist')
    const hasExpiresAt = await testDb.schema.hasColumn('sessions', 'expires_at')
    assert.equal(hasExpiresAt, true, 'sessions.expires_at must exist')

    // Verify listening_connections table exists and has required columns
    const hasConnections = await testDb.schema.hasTable('listening_connections')
    assert.equal(hasConnections, true, 'listening_connections table must exist')
    const hasConnUsername = await testDb.schema.hasColumn('listening_connections', 'username')
    assert.equal(hasConnUsername, true, 'listening_connections.username must exist')
    const hasShareForAi = await testDb.schema.hasColumn('listening_connections', 'share_for_ai')
    assert.equal(hasShareForAi, true, 'listening_connections.share_for_ai must exist')

    // Test rollback in isolated test schema
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('listening_connections'), false)
    assert.equal(await testDb.schema.hasTable('sessions'), false)
    assert.equal(await testDb.schema.hasTable('accounts'), false)

    // Re-run latest migration cleanly
    const [_reBatch, reLog] = await testDb.migrate.latest()
    assert.ok(reLog.length > 0, 'Migration should re-run cleanly after rollback')
    assert.equal(await testDb.schema.hasTable('accounts'), true)
    assert.equal(await testDb.schema.hasTable('sessions'), true)
    assert.equal(await testDb.schema.hasTable('listening_connections'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0002 creates listening_items and track_plays tables reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0002_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    // Verify listening_items exists with required columns
    const hasListeningItems = await testDb.schema.hasTable('listening_items')
    assert.equal(hasListeningItems, true, 'listening_items table must exist')
    for (const col of [
      'id',
      'account_id',
      'provider',
      'item_key',
      'title',
      'artist',
      'played_at',
      'imported_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('listening_items', col),
        true,
        `listening_items.${col} must exist`,
      )
    }

    // Verify track_plays exists with required columns
    const hasTrackPlays = await testDb.schema.hasTable('track_plays')
    assert.equal(hasTrackPlays, true, 'track_plays table must exist')
    for (const col of ['id', 'account_id', 'track_id', 'source', 'genre', 'played_at']) {
      assert.equal(
        await testDb.schema.hasColumn('track_plays', col),
        true,
        `track_plays.${col} must exist`,
      )
    }

    // Verify rollback drops tables in reverse order
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('track_plays'), false)
    assert.equal(await testDb.schema.hasTable('listening_items'), false)

    // Re-running migration recreates them
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('listening_items'), true)
    assert.equal(await testDb.schema.hasTable('track_plays'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0003 creates rooms, memberships, invitations and queue_items tables reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0003_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    // Verify rooms exists with required columns
    assert.equal(await testDb.schema.hasTable('rooms'), true, 'rooms table must exist')
    for (const col of [
      'id',
      'owner_id',
      'host_key',
      'guest_key',
      'dj',
      'current_track',
      'revision',
      'created_at',
      'updated_at',
    ]) {
      assert.equal(await testDb.schema.hasColumn('rooms', col), true, `rooms.${col} must exist`)
    }

    // Verify memberships exists with required columns
    assert.equal(await testDb.schema.hasTable('memberships'), true, 'memberships table must exist')
    for (const col of ['id', 'room_id', 'account_id', 'role', 'joined_at']) {
      assert.equal(
        await testDb.schema.hasColumn('memberships', col),
        true,
        `memberships.${col} must exist`,
      )
    }

    // Verify invitations exists with required columns
    assert.equal(await testDb.schema.hasTable('invitations'), true, 'invitations table must exist')
    for (const col of ['id', 'room_id', 'token', 'revoked', 'expires_at', 'created_at']) {
      assert.equal(
        await testDb.schema.hasColumn('invitations', col),
        true,
        `invitations.${col} must exist`,
      )
    }

    // Verify queue_items exists with required columns
    assert.equal(await testDb.schema.hasTable('queue_items'), true, 'queue_items table must exist')
    for (const col of ['id', 'room_id', 'track_id', 'added_by', 'position', 'created_at']) {
      assert.equal(
        await testDb.schema.hasColumn('queue_items', col),
        true,
        `queue_items.${col} must exist`,
      )
    }

    // Verify rollback drops tables in reverse order
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('queue_items'), false)
    assert.equal(await testDb.schema.hasTable('invitations'), false)
    assert.equal(await testDb.schema.hasTable('memberships'), false)
    assert.equal(await testDb.schema.hasTable('rooms'), false)

    // Re-running migration recreates them
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('rooms'), true)
    assert.equal(await testDb.schema.hasTable('memberships'), true)
    assert.equal(await testDb.schema.hasTable('invitations'), true)
    assert.equal(await testDb.schema.hasTable('queue_items'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0004 creates user_profiles and custom_djs tables and the trigger enforces the custom DJ ceiling reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0004_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    // Verify user_profiles table exists with required columns
    assert.equal(
      await testDb.schema.hasTable('user_profiles'),
      true,
      'user_profiles table must exist',
    )
    for (const col of [
      'account_id',
      'top_genres',
      'tempo_preference',
      'energy_preference',
      'discovery_posture',
      'updated_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('user_profiles', col),
        true,
        `user_profiles.${col} must exist`,
      )
    }

    // Verify custom_djs table exists with required columns
    assert.equal(await testDb.schema.hasTable('custom_djs'), true, 'custom_djs table must exist')
    for (const col of ['id', 'account_id', 'name', 'prompt', 'style', 'created_at', 'updated_at']) {
      assert.equal(
        await testDb.schema.hasColumn('custom_djs', col),
        true,
        `custom_djs.${col} must exist`,
      )
    }

    // Insert an account for constraint testing
    await testDb('accounts').insert({
      id: 'acc-dj-limit-test',
      name: 'DJ Limit Tester',
    })

    // The latest migration sets the ceiling: fill every slot, then expect the next insert to fail
    const ceiling = MAX_CUSTOM_DJS_PER_ACCOUNT
    const limitError = new RegExp(`Maximum of ${ceiling} custom DJs`)
    for (let i = 1; i <= ceiling; i++) {
      await testDb('custom_djs').insert({
        id: `dj-${i}`,
        account_id: 'acc-dj-limit-test',
        name: `DJ Number ${i}`,
        prompt: `Persona prompt ${i}`,
        style: 'House',
      })
    }

    // One more custom DJ must be rejected by the database trigger
    await assert.rejects(
      async () => {
        await testDb('custom_djs').insert({
          id: 'dj-excess',
          account_id: 'acc-dj-limit-test',
          name: 'DJ Excess',
          prompt: 'Should fail',
          style: 'Techno',
        })
      },
      limitError,
      `Database must enforce max ${ceiling} custom DJs per account`,
    )

    // Concurrency test: race two concurrent inserts for the last slot across multiple rounds
    for (let round = 1; round <= 5; round++) {
      const accountId = `acc-dj-race-${round}`
      await testDb('accounts').insert({ id: accountId, name: `Race Account ${round}` })
      await testDb('custom_djs').insert(
        Array.from({ length: ceiling - 1 }, (_, i) => ({
          id: `dj-${round}-${i}`,
          account_id: accountId,
          name: `DJ ${i}`,
          style: 'House',
        })),
      )
      // Race two concurrent inserts for the remaining slot
      const results = await Promise.allSettled([
        testDb('custom_djs').insert({
          id: `dj-${round}-c1`,
          account_id: accountId,
          name: 'DJ C1',
          style: 'Electro',
        }),
        testDb('custom_djs').insert({
          id: `dj-${round}-c2`,
          account_id: accountId,
          name: 'DJ C2',
          style: 'Techno',
        }),
      ])
      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter((r) => r.status === 'rejected')
      assert.equal(
        fulfilled.length,
        1,
        `Round ${round}: exactly one concurrent insert must succeed`,
      )
      assert.equal(
        rejected.length,
        1,
        `Round ${round}: the other concurrent insert must be rejected`,
      )
      const rows = await testDb('custom_djs').where({ account_id: accountId })
      assert.equal(
        rows.length,
        ceiling,
        `Round ${round}: total custom DJs must never exceed ${ceiling}`,
      )
    }

    // Accounts above the original limit block rolling back 0015, so clear them first
    await testDb('custom_djs').delete()

    // Rollback drops tables cleanly
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('custom_djs'), false)
    assert.equal(await testDb.schema.hasTable('user_profiles'), false)

    // Re-running recreates tables and trigger cleanly
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('user_profiles'), true)
    assert.equal(await testDb.schema.hasTable('custom_djs'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0005 creates liked_songs, dj_track_events and muted_tracks tables reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0005_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    // Verify liked_songs table exists with required columns
    assert.equal(await testDb.schema.hasTable('liked_songs'), true, 'liked_songs table must exist')
    for (const col of [
      'id',
      'account_id',
      'provider',
      'provider_track_id',
      'title',
      'artist',
      'added_at',
      'synced_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('liked_songs', col),
        true,
        `liked_songs.${col} must exist`,
      )
    }

    // Verify dj_track_events table exists with required columns
    assert.equal(
      await testDb.schema.hasTable('dj_track_events'),
      true,
      'dj_track_events table must exist',
    )
    for (const col of ['id', 'room_id', 'account_id', 'dj_id', 'track_id', 'event', 'created_at']) {
      assert.equal(
        await testDb.schema.hasColumn('dj_track_events', col),
        true,
        `dj_track_events.${col} must exist`,
      )
    }

    // Verify muted_tracks table exists with required columns
    assert.equal(
      await testDb.schema.hasTable('muted_tracks'),
      true,
      'muted_tracks table must exist',
    )
    for (const col of [
      'id',
      'account_id',
      'track_id',
      'title',
      'artist',
      'reason',
      'created_at',
      'expires_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('muted_tracks', col),
        true,
        `muted_tracks.${col} must exist`,
      )
    }

    // Rollback drops tables cleanly in reverse order
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('muted_tracks'), false)
    assert.equal(await testDb.schema.hasTable('dj_track_events'), false)
    assert.equal(await testDb.schema.hasTable('liked_songs'), false)

    // Re-running migration recreates them
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('liked_songs'), true)
    assert.equal(await testDb.schema.hasTable('dj_track_events'), true)
    assert.equal(await testDb.schema.hasTable('muted_tracks'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0006 creates room_tracks table reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0006_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    assert.equal(await testDb.schema.hasTable('room_tracks'), true, 'room_tracks table must exist')
    for (const col of [
      'id',
      'room_id',
      'track_id',
      'provider',
      'uri',
      'title',
      'artist',
      'preview_url',
      'duration_ms',
      'genre',
      'source',
      'added_by',
      'created_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('room_tracks', col),
        true,
        `room_tracks.${col} must exist`,
      )
    }

    // Rollback drops the table cleanly
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('room_tracks'), false)

    // Re-running migration recreates it
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('room_tracks'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0007 expands custom_djs.prompt to accommodate 4000 characters reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0007_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    for (let i = 0; i < 7; i++) await testDb.migrate.up()

    const accountId = 'acc_mig_0007'
    await testDb('accounts').insert({
      id: accountId,
      spotify_id: 'sp_mig_0007',
      name: 'Mig Test User',
    })

    const prompt4000 = 'x'.repeat(4000)
    await testDb('custom_djs').insert({
      id: 'dj_mig_0007',
      account_id: accountId,
      name: 'DJ Big Prompt',
      prompt: prompt4000,
      style: 'Techno',
    })

    const inserted = await testDb('custom_djs').where({ id: 'dj_mig_0007' }).first()
    assert.ok(inserted)
    assert.equal(inserted.prompt.length, 4000)

    // Rollback of 0007 truncates and alters back to varchar(1000).
    await testDb.migrate.down()
    const rolledBack = await testDb('custom_djs').where({ id: 'dj_mig_0007' }).first()
    assert.ok(rolledBack)
    assert.equal(rolledBack.prompt.length, 1000)

    // Re-migrating to latest alters back to TEXT and allows updating to 4000 chars again
    await testDb.migrate.latest()
    await testDb('custom_djs').where({ id: 'dj_mig_0007' }).update({ prompt: prompt4000 })
    const reMigrated = await testDb('custom_djs').where({ id: 'dj_mig_0007' }).first()
    assert.ok(reMigrated)
    assert.equal(reMigrated.prompt.length, 4000)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0008 creates playback_events table reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0008_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    assert.equal(
      await testDb.schema.hasTable('playback_events'),
      true,
      'playback_events table must exist',
    )
    for (const col of [
      'id',
      'room_id',
      'account_id',
      'actor_class',
      'track_id',
      'kind',
      'created_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('playback_events', col),
        true,
        `playback_events.${col} must exist`,
      )
    }

    // Rollback drops the table cleanly
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('playback_events'), false)

    // Re-running migration recreates it
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('playback_events'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0009 creates spotify_playlists and spotify_playlist_tracks tables reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0009_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    assert.equal(
      await testDb.schema.hasTable('spotify_playlists'),
      true,
      'spotify_playlists table must exist',
    )
    for (const col of [
      'id',
      'account_id',
      'provider',
      'provider_playlist_id',
      'name',
      'synced_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('spotify_playlists', col),
        true,
        `spotify_playlists.${col} must exist`,
      )
    }

    assert.equal(
      await testDb.schema.hasTable('spotify_playlist_tracks'),
      true,
      'spotify_playlist_tracks table must exist',
    )
    for (const col of [
      'id',
      'playlist_id',
      'provider_track_id',
      'uri',
      'title',
      'artist',
      'preview_url',
      'duration_ms',
      'position',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('spotify_playlist_tracks', col),
        true,
        `spotify_playlist_tracks.${col} must exist`,
      )
    }

    // Account deletion cascades to synced playlists and their track snapshots.
    await testDb('accounts').insert({ id: 'acc_mig_0009', name: 'Playlist Mig' })
    await testDb('spotify_playlists').insert({
      id: 'pl_mig_0009',
      account_id: 'acc_mig_0009',
      provider_playlist_id: 'pl-night',
      name: 'Late Night Drive',
    })
    await testDb('spotify_playlist_tracks').insert({
      id: 'trk_mig_0009',
      playlist_id: 'pl_mig_0009',
      provider_track_id: 'sp-low-1',
      uri: 'spotify:track:sp-low-1',
      title: 'Low Orbit',
      artist: 'Astral Club',
      position: 0,
    })
    await testDb('accounts').where({ id: 'acc_mig_0009' }).delete()
    assert.equal(
      await testDb('spotify_playlists')
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )
    assert.equal(
      await testDb('spotify_playlist_tracks')
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )

    // Playlist deletion cascades to its track snapshots.
    await testDb('accounts').insert({ id: 'acc_mig_0009b', name: 'Playlist Mig 2' })
    await testDb('spotify_playlists').insert({
      id: 'pl_mig_0009b',
      account_id: 'acc_mig_0009b',
      provider_playlist_id: 'pl-morning',
      name: 'Morning Commute',
    })
    await testDb('spotify_playlist_tracks').insert({
      id: 'trk_mig_0009b',
      playlist_id: 'pl_mig_0009b',
      provider_track_id: 'sp-sun-1',
      uri: 'spotify:track:sp-sun-1',
      title: 'Sun Room',
      artist: 'Mira Lane',
      position: 0,
    })
    await testDb('spotify_playlists').where({ id: 'pl_mig_0009b' }).delete()
    assert.equal(
      await testDb('spotify_playlist_tracks')
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )

    // Rollback drops the tables cleanly (tracks first), re-run recreates them.
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('spotify_playlist_tracks'), false)
    assert.equal(await testDb.schema.hasTable('spotify_playlists'), false)
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('spotify_playlists'), true)
    assert.equal(await testDb.schema.hasTable('spotify_playlist_tracks'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0010 creates chat_messages table reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0010_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    assert.equal(
      await testDb.schema.hasTable('chat_messages'),
      true,
      'chat_messages table must exist',
    )
    for (const col of [
      'id',
      'room_id',
      'sender',
      'sender_id',
      'sender_name',
      'text',
      'mentions',
      'created_at',
      'deleted_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('chat_messages', col),
        true,
        `chat_messages.${col} must exist`,
      )
    }

    // Room deletion cascades to chat_messages
    await testDb('accounts').insert({ id: 'acc_mig_0010', name: 'Chat Mig' })
    await testDb('rooms').insert({
      id: 'room_mig_0010',
      owner_id: 'acc_mig_0010',
      host_key: 'hk-10',
      guest_key: 'gk-10',
      dj: 'Rusty',
      current_track: 'sp-1',
      revision: 1,
    })
    await testDb('chat_messages').insert({
      id: 'msg_mig_0010',
      room_id: 'room_mig_0010',
      sender: 'human',
      sender_id: 'acc_mig_0010',
      sender_name: 'Chat Mig',
      text: 'Hello world',
      mentions: JSON.stringify([]),
    })

    await testDb('rooms').where({ id: 'room_mig_0010' }).delete()
    assert.equal(
      await testDb('chat_messages')
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )

    // Rollback drops the table cleanly
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('chat_messages'), false)

    // Re-running migration recreates it
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('chat_messages'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0011 creates listening_events table reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0011_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()

    assert.equal(
      await testDb.schema.hasTable('listening_events'),
      true,
      'listening_events table must exist',
    )
    for (const col of [
      'id',
      'account_id',
      'provider',
      'track_id',
      'title',
      'artist',
      'played_at',
      'event_key',
      'created_at',
    ]) {
      assert.equal(
        await testDb.schema.hasColumn('listening_events', col),
        true,
        `listening_events.${col} must exist`,
      )
    }

    // Account deletion cascades to listening events.
    await testDb('accounts').insert({ id: 'acc_mig_0011', name: 'Events Mig' })
    await testDb('listening_events').insert({
      account_id: 'acc_mig_0011',
      provider: 'spotify',
      track_id: 'sp-red-1',
      title: 'Red Lights',
      artist: 'The Afterhours',
      played_at: new Date('2026-03-15T10:00:00.000Z'),
      event_key: 'spotify:sp-red-1:2026-03-15T10:00:00.000Z',
    })
    await testDb('accounts').where({ id: 'acc_mig_0011' }).delete()
    assert.equal(
      await testDb('listening_events')
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )

    // Unique (account_id, provider, event_key) rejects duplicate keys.
    await testDb('accounts').insert({ id: 'acc_mig_0011b', name: 'Events Mig 2' })
    await testDb('listening_events').insert({
      account_id: 'acc_mig_0011b',
      provider: 'listenbrainz',
      track_id: 'lb-1',
      title: 'Red Lights',
      artist: 'The Afterhours',
      played_at: new Date('2026-03-15T11:00:00.000Z'),
      event_key: 'lb:lb-1:2026-03-15T11:00:00.000Z',
    })
    await assert.rejects(async () => {
      await testDb('listening_events').insert({
        account_id: 'acc_mig_0011b',
        provider: 'listenbrainz',
        track_id: 'lb-1',
        title: 'Red Lights',
        artist: 'The Afterhours',
        played_at: new Date('2026-03-15T11:00:00.000Z'),
        event_key: 'lb:lb-1:2026-03-15T11:00:00.000Z',
      })
    })

    // Rollback drops the table cleanly; re-run recreates it.
    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasTable('listening_events'), false)
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasTable('listening_events'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0012 adds dj column to queue_items and chat_messages reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0012_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  try {
    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasColumn('queue_items', 'dj'), true)
    assert.equal(await testDb.schema.hasColumn('chat_messages', 'dj'), true)

    await testDb.migrate.rollback()
    assert.equal(await testDb.schema.hasColumn('queue_items', 'dj'), false)
    assert.equal(await testDb.schema.hasColumn('chat_messages', 'dj'), false)

    await testDb.migrate.latest()
    assert.equal(await testDb.schema.hasColumn('queue_items', 'dj'), true)
    assert.equal(await testDb.schema.hasColumn('chat_messages', 'dj'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0014 retains legacy requests under the active DJ and refuses a lossy rollback', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0014_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 13; i++) await testDb.migrate.up()
    await testDb('accounts').insert({ id: 'owner', name: 'Host' })
    await testDb('rooms').insert({
      id: 'r',
      owner_id: 'owner',
      host_key: 'hk',
      guest_key: 'gk',
      dj: 'Gigi',
      current_track: 'sp-a',
    })
    const request = { room_id: 'r', track_id: 'sp-b', position: 2 }
    await testDb('queue_items').insert({ ...request, id: 'original' })
    await testDb.migrate.up()
    assert.equal((await testDb('queue_items').first()).dj, 'Gigi')
    await assert.rejects(
      testDb('queue_items').insert({ ...request, id: 'duplicate', dj: 'Gigi' }),
      { code: '23505' },
    )
    await testDb('queue_items').insert({ ...request, id: 'second', dj: 'Rusty' })
    await assert.rejects(testDb.migrate.down(), /multiple DJs/)
    assert.equal((await testDb('queue_items')).length, 2)
    await testDb('queue_items').where({ id: 'second' }).delete()
    await testDb.migrate.down()
    await assert.rejects(testDb('queue_items').insert({ ...request, id: 'second', dj: 'Rusty' }), {
      code: '23505',
    })
    await testDb.migrate.up()
    assert.equal((await testDb('queue_items').first()).position, 2)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0013 preserves existing rooms, bounds old invites and supports idle rooms', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0013_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 12; i++) await testDb.migrate.up()
    await testDb('accounts').insert({ id: 'owner', name: 'Owner' })
    const room = { id: 'room', owner_id: 'owner', host_key: 'hk', guest_key: 'gk', dj: 'Gigi' }
    await testDb('rooms').insert({ ...room, current_track: 'sp-1', expires_at: 1, revision: 7 })
    await testDb('queue_items').insert({ id: 'q', room_id: 'room', track_id: 'sp-2', position: 1 })
    const created = new Date('2026-01-01T00:00:00Z')
    const distant = Date.parse('2126-01-01T00:00:00Z')
    await testDb('rooms').insert({
      ...room,
      id: 'extended',
      guest_key: 'extended-key',
      current_track: 'sp-2',
      expires_at: distant,
    })
    await testDb('invitations').insert({
      id: 'legacy',
      room_id: 'room',
      token: 'hashed',
      expires_at: distant,
      created_at: created,
    })
    await testDb('invitations').insert({
      id: 'extended',
      room_id: 'extended',
      token: 'hashed-extended',
      expires_at: distant,
      created_at: created,
    })
    await testDb.migrate.up()
    assert.equal(await testDb.schema.hasColumn('rooms', 'expires_at'), false)
    assert.equal(await testDb.schema.hasColumn('memberships', 'invitation_id'), true)
    assert.equal(await testDb.schema.hasColumn('room_tracks', 'album_art_url'), true)
    const saved = await testDb('rooms').where({ id: 'room' }).first()
    assert.equal(saved.current_track, 'sp-1')
    assert.equal(saved.revision, 7)
    assert.equal((await testDb('queue_items').first()).track_id, 'sp-2')
    const invite = await testDb('invitations').where({ id: 'legacy' }).first()
    assert.equal(Number(invite.expires_at), 1)
    const extended = await testDb('invitations').where({ id: 'extended' }).first()
    assert.equal(Number(extended.expires_at), created.getTime() + 14_400_000)
    await testDb('rooms').insert({ ...room, id: 'idle', guest_key: 'idle-key' })
    assert.equal((await testDb('rooms').where({ id: 'idle' }).first()).current_track, null)
    await assert.rejects(testDb.migrate.down(), /idle rooms/)
    await testDb('rooms').where({ id: 'idle' }).update({ current_track: 'sp-3' })
    await testDb.migrate.down()
    assert.equal(await testDb.schema.hasColumn('rooms', 'expires_at'), true)
    assert.equal(await testDb.schema.hasColumn('memberships', 'invitation_id'), false)
    assert.equal(await testDb.schema.hasColumn('room_tracks', 'album_art_url'), false)
    await testDb.migrate.latest()
    assert.equal((await testDb('rooms')).length, 3)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0015 raises the custom DJ ceiling from 3 to 20 and refuses a lossy rollback', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0015_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  const addDjs = (from: number, to: number) =>
    testDb('custom_djs').insert(
      Array.from({ length: to - from + 1 }, (_, i) => ({
        id: `dj-${from + i}`,
        account_id: 'owner',
        name: `DJ ${from + i}`,
        style: 'House',
      })),
    )
  try {
    for (let i = 0; i < 14; i++) await testDb.migrate.up()
    await testDb('accounts').insert({ id: 'owner', name: 'Owner' })
    await addDjs(1, 3)
    await assert.rejects(addDjs(4, 4), /Maximum of 3 custom DJs/)

    await testDb.migrate.up()
    await addDjs(4, 20)
    await assert.rejects(addDjs(21, 21), /Maximum of 20 custom DJs/)

    await assert.rejects(testDb.migrate.down(), /more than 3 custom DJs/)
    assert.equal((await testDb('custom_djs')).length, 20)
    await testDb('custom_djs').whereNotIn('id', ['dj-1', 'dj-2', 'dj-3']).delete()
    await testDb.migrate.down()
    await assert.rejects(addDjs(4, 4), /Maximum of 3 custom DJs/)

    await testDb.migrate.up()
    await addDjs(4, 20)
    assert.equal((await testDb('custom_djs')).length, 20)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0016 adds a per-DJ cover interval limited to the offered choices', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0016_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 16; i++) await testDb.migrate.up()
    await testDb('accounts').insert({ id: 'owner', name: 'Owner' })
    await testDb('custom_djs').insert({
      id: 'dj-1',
      account_id: 'owner',
      name: 'Punk',
      style: 'Punk',
    })
    const [fresh] = await testDb('custom_djs').where({ id: 'dj-1' })
    assert.equal(fresh.cover_interval_minutes, null, 'unset means the configured default')
    for (const minutes of COVER_INTERVAL_MINUTES_CHOICES) {
      await testDb('custom_djs').where({ id: 'dj-1' }).update({ cover_interval_minutes: minutes })
    }
    await assert.rejects(
      testDb('custom_djs').where({ id: 'dj-1' }).update({ cover_interval_minutes: 20 }),
      /custom_djs_cover_interval_minutes_check/,
    )
    await testDb.migrate.down()
    assert.equal(await testDb.schema.hasColumn('custom_djs', 'cover_interval_minutes'), false)
    await testDb.migrate.up()
    assert.equal(await testDb.schema.hasColumn('custom_djs', 'cover_interval_minutes'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0017 adds a private, per-account artist mute list reversibly', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0017_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 17; i++) await testDb.migrate.up()
    for (const col of ['id', 'account_id', 'artist_key', 'artist_name', 'created_at'])
      assert.ok(await testDb.schema.hasColumn('muted_artists', col), `muted_artists.${col}`)
    await testDb('accounts').insert({ id: 'owner', name: 'Owner' })
    const row = { account_id: 'owner', artist_key: 'polaris', artist_name: 'Polaris' }
    await testDb('muted_artists').insert({ id: 'm1', ...row })
    await assert.rejects(testDb('muted_artists').insert({ id: 'm2', ...row }), /unique/i)
    await testDb.migrate.down()
    assert.equal(await testDb.schema.hasTable('muted_artists'), false)
    assert.ok(await testDb.schema.hasTable('custom_djs'), 'rollback drops only the new table')
    await testDb.migrate.up()
    assert.equal(await testDb.schema.hasTable('muted_artists'), true)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('bounded columns are at least as wide as the validation limits that feed them', async () => {
  // Column widths are storage ceilings: a value that passes validation but
  // exceeds its column fails at the database with a 500 instead of a 400.
  // Raising a limit past its column needs a migration, never just a config
  // or schema change.
  const maxLengthOf = (schema: z.ZodType): number | null => {
    let current: z.ZodType = schema
    while (current instanceof z.ZodOptional || current instanceof z.ZodNullable) {
      current = current.unwrap() as z.ZodType
    }
    return current instanceof z.ZodString ? current.maxLength : null
  }
  const bounded: Array<[table: string, column: string, label: string, schema: z.ZodType]> = [
    ['custom_djs', 'name', 'createDjInputSchema.name', createDjInputSchema.shape.name],
    ['custom_djs', 'name', 'updateDjInputSchema.name', updateDjInputSchema.shape.name],
    ['custom_djs', 'style', 'createDjInputSchema.style', createDjInputSchema.shape.style],
    ['custom_djs', 'style', 'updateDjInputSchema.style', updateDjInputSchema.shape.style],
    ['rooms', 'dj', 'djNameSchema', djNameSchema],
    ['queue_items', 'dj', 'djNameSchema', djNameSchema],
    ['chat_messages', 'dj', 'djNameSchema', djNameSchema],
    ['rooms', 'current_track', 'roomTrackSchema.id', roomTrackSchema.shape.id],
    ['queue_items', 'track_id', 'roomTrackSchema.id', roomTrackSchema.shape.id],
    ['room_tracks', 'track_id', 'roomTrackSchema.id', roomTrackSchema.shape.id],
    ['room_tracks', 'uri', 'roomTrackSchema.uri', roomTrackSchema.shape.uri],
    ['room_tracks', 'title', 'roomTrackSchema.title', roomTrackSchema.shape.title],
    ['room_tracks', 'artist', 'roomTrackSchema.artist', roomTrackSchema.shape.artist],
    ['room_tracks', 'genre', 'roomTrackSchema.genre', roomTrackSchema.shape.genre],
    ['track_likes', 'track_id', 'roomTrackSchema.id', roomTrackSchema.shape.id],
    ['track_likes', 'title', 'roomTrackSchema.title', roomTrackSchema.shape.title],
    ['track_likes', 'artist', 'roomTrackSchema.artist', roomTrackSchema.shape.artist],
    ['like_events', 'track_id', 'roomTrackSchema.id', roomTrackSchema.shape.id],
    ['like_events', 'uri', 'roomTrackSchema.uri', roomTrackSchema.shape.uri],
    ['like_events', 'title', 'roomTrackSchema.title', roomTrackSchema.shape.title],
    ['like_events', 'artist', 'roomTrackSchema.artist', roomTrackSchema.shape.artist],
    ['like_events', 'genre', 'roomTrackSchema.genre', roomTrackSchema.shape.genre],
    ['like_events', 'dj', 'partySchema.dj', partySchema.shape.dj],
    ['like_events', 'dj_genre', 'partySchema.djGenre', partySchema.shape.djGenre],
    [
      'spotify_playlist_tracks',
      'provider_track_id',
      'playlistTrackSchema.id',
      playlistTrackSchema.shape.id,
    ],
    ['spotify_playlist_tracks', 'uri', 'playlistTrackSchema.uri', playlistTrackSchema.shape.uri],
    [
      'spotify_playlist_tracks',
      'title',
      'playlistTrackSchema.title',
      playlistTrackSchema.shape.title,
    ],
    [
      'spotify_playlist_tracks',
      'artist',
      'playlistTrackSchema.artist',
      playlistTrackSchema.shape.artist,
    ],
    [
      'spotify_playlist_tracks',
      'preview_url',
      'playlistTrackSchema.previewUrl',
      playlistTrackSchema.shape.previewUrl,
    ],
    ['spotify_playlists', 'name', 'playlistSchema.name', playlistSchema.shape.name],
    [
      'spotify_playlists',
      'provider_playlist_id',
      'playlistSchema.providerPlaylistId',
      playlistSchema.shape.providerPlaylistId,
    ],
    [
      'chat_messages',
      'sender_name',
      'djChatMessageSchema.senderName',
      djChatMessageSchema.shape.senderName,
    ],
    [
      'chat_messages',
      'sender_id',
      'djChatMessageSchema.senderId',
      djChatMessageSchema.shape.senderId,
    ],
    ['chat_messages', 'room_id', 'djChatMessageSchema.roomId', djChatMessageSchema.shape.roomId],
    ['listening_items', 'title', 'listeningItemSchema.title', listeningItemSchema.shape.title],
    ['listening_items', 'artist', 'listeningItemSchema.artist', listeningItemSchema.shape.artist],
    [
      'muted_tracks',
      'track_id',
      'muteTrackInputSchema.trackId',
      muteTrackInputSchema.shape.trackId,
    ],
    ['muted_tracks', 'title', 'muteTrackInputSchema.title', muteTrackInputSchema.shape.title],
    ['muted_tracks', 'artist', 'muteTrackInputSchema.artist', muteTrackInputSchema.shape.artist],
    ['muted_tracks', 'reason', 'muteTrackInputSchema.reason', muteTrackInputSchema.shape.reason],
    [
      'muted_artists',
      'artist_name',
      'muteArtistInputSchema.artist',
      muteArtistInputSchema.shape.artist,
    ],
    [
      'muted_artists',
      'artist_key',
      'muteArtistInputSchema.artist',
      muteArtistInputSchema.shape.artist,
    ],
    ['dj_track_events', 'track_id', 'djTrackEventSchema.trackId', djTrackEventSchema.shape.trackId],
    ['dj_track_events', 'room_id', 'djTrackEventSchema.roomId', djTrackEventSchema.shape.roomId],
    ['dj_track_events', 'dj_id', 'djTrackEventSchema.djId', djTrackEventSchema.shape.djId],
  ]
  // Long free text must stay in unbounded columns.
  const unbounded: Array<[table: string, column: string, limit: number]> = [
    ['chat_messages', 'text', MAX_CHAT_MESSAGE_LENGTH],
    ['custom_djs', 'prompt', MAX_CUSTOM_DJ_PROMPT_LENGTH],
  ]

  const db = getDb()
  const schemaName = 'mig_test_widths_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await testDb.migrate.latest()
    const rows: Array<{ table_name: string; column_name: string; width: number | null }> =
      await testDb('information_schema.columns')
        .where({ table_schema: schemaName })
        .select('table_name', 'column_name', { width: 'character_maximum_length' })
    const widthOf = (table: string, column: string) => {
      const row = rows.find((r) => r.table_name === table && r.column_name === column)
      assert.ok(row, `${table}.${column} must exist`)
      return row.width
    }

    const problems: string[] = []
    for (const [table, column, label, schema] of bounded) {
      const width = widthOf(table, column)
      const limit = maxLengthOf(schema)
      if (width === null) continue
      if (limit === null) {
        problems.push(`${label} has no max length but ${table}.${column} is varchar(${width})`)
      } else if (limit > width) {
        problems.push(`${label} allows ${limit} but ${table}.${column} is varchar(${width})`)
      }
    }
    for (const [table, column, limit] of unbounded) {
      const width = widthOf(table, column)
      if (width !== null && width < limit) {
        problems.push(`${table}.${column} is varchar(${width}) but must hold ${limit}`)
      }
    }
    assert.deepEqual(problems, [])
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0019 removes the retired evaluator demo account and its data, and nothing else', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0019_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 18; i++) await testDb.migrate.up()
    for (const [id, spotifyId, name] of [
      ['acc_demo', 'demo-evaluator', 'Evaluator Demo'],
      ['acc_real', 'sp_real_0019', 'Real Listener'],
    ]) {
      await testDb('accounts').insert({ id, spotify_id: spotifyId, name })
      await testDb('custom_djs').insert({
        id: `dj_${id}`,
        account_id: id,
        name: 'DJ Test',
        prompt: 'Plays things.',
        style: 'Techno',
      })
      // Rows as the schema stood at 0018: today's repositories need later columns.
      await testDb('rooms').insert({
        id: `room_${id}`,
        owner_id: id,
        host_key: `host_${id}`,
        guest_key: `guest_${id}`,
        dj: 'DJ Test',
        current_track: null,
      })
    }
    await testDb.migrate.up()
    const count = async (table: string, where: Record<string, string>) =>
      Number((await testDb(table).where(where).count('* as n').first())?.n)
    assert.equal(await count('accounts', { spotify_id: 'demo-evaluator' }), 0)
    assert.equal(await count('custom_djs', { account_id: 'acc_demo' }), 0)
    assert.equal(await count('rooms', { owner_id: 'acc_demo' }), 0)
    assert.equal(await count('accounts', { id: 'acc_real' }), 1, 'real accounts are untouched')
    assert.equal(await count('custom_djs', { account_id: 'acc_real' }), 1)
    assert.equal(await count('rooms', { owner_id: 'acc_real' }), 1)
    // Rolling back restores nothing (the demo is retired) and does not fail.
    await testDb.migrate.down()
    assert.equal(await count('accounts', { spotify_id: 'demo-evaluator' }), 0)
    assert.equal(await count('accounts', { id: 'acc_real' }), 1)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0020 adds covers to mutes and backfills songs from room_tracks', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0020_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    for (let i = 0; i < 19; i++) await testDb.migrate.up()
    await testDb('accounts').insert({ id: 'acc_0020', spotify_id: 'sp_0020', name: 'Owner' })
    const room = { id: 'room_0020' }
    await testDb('rooms').insert({
      id: room.id,
      owner_id: 'acc_0020',
      host_key: 'host_0020',
      guest_key: 'guest_0020',
      dj: 'DJ',
      current_track: null,
    })
    await testDb('room_tracks').insert({
      id: 'rt_0020',
      room_id: room.id,
      track_id: 'sp-known',
      provider: 'spotify',
      uri: 'spotify:track:sp-known',
      title: 'Known',
      artist: 'Band',
      source: 'request',
      album_art_url: 'https://i.scdn.co/image/known',
    })
    for (const trackId of ['sp-known', 'sp-unknown'])
      await testDb('muted_tracks').insert({
        id: `m_${trackId}`,
        account_id: 'acc_0020',
        track_id: trackId,
        title: 'T',
        artist: 'A',
      })
    await testDb.migrate.up()
    const art = async (trackId: string) =>
      (await testDb('muted_tracks').where({ track_id: trackId }).first()).album_art_url
    assert.equal(await art('sp-known'), 'https://i.scdn.co/image/known')
    assert.equal(await art('sp-unknown'), null)
    assert.equal(await testDb.schema.hasColumn('muted_artists', 'album_art_url'), true)
    await testDb.migrate.down()
    assert.equal(await testDb.schema.hasColumn('muted_tracks', 'album_art_url'), false)
    assert.equal(await testDb.schema.hasColumn('muted_artists', 'album_art_url'), false)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0021 adds mute_events and keeps playback events when their room is deleted', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0021_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await testDb.migrate.latest()
    await testDb('accounts').insert({ id: 'acc_0021', spotify_id: 'sp_0021', name: 'Owner' })
    const events = new KnexMuteEventRepository(testDb)
    await events.record({
      accountId: 'acc_0021',
      action: 'mute',
      target: 'artist',
      trackId: null,
      artistKey: 'polaris',
    })
    assert.equal((await events.findByAccount('acc_0021', 10))[0].artistKey, 'polaris')
    await assert.rejects(
      testDb('mute_events').insert({
        id: 'bad',
        account_id: 'acc_0021',
        action: 'snooze',
        target: 'song',
      }),
      /mute_events_action_check/,
    )
    const room = await new KnexRoomRepository(testDb).create({
      ownerId: 'acc_0021',
      hostKey: 'host_0021',
      guestKey: 'guest_0021',
      dj: 'DJ',
      currentTrack: null,
    })
    await testDb('playback_events').insert({
      id: 'pe_0021',
      room_id: room.id,
      account_id: 'acc_0021',
      actor_class: 'host',
      track_id: 'sp-1',
      kind: 'play',
    })
    await testDb('rooms').where({ id: room.id }).delete()
    const kept = await testDb('playback_events').where({ id: 'pe_0021' }).first()
    assert.ok(kept, 'the playback event outlives its room')
    assert.equal(kept.room_id, null)
    // Deleting the account still deletes its telemetry.
    await testDb('accounts').where({ id: 'acc_0021' }).delete()
    assert.equal(Number((await testDb('mute_events').count('* as n').first())?.n), 0)
    assert.equal(Number((await testDb('playback_events').count('* as n').first())?.n), 0)
    // Later migrations stay applied; this rolls back 0021 alone.
    await testDb.migrate.down({ name: '0021_mute_events_keep_telemetry.ts' })
    assert.equal(await testDb.schema.hasTable('mute_events'), false)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0022 keeps each account’s liked songs and every like and unlike', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0022_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await testDb.migrate.latest()
    await testDb('accounts').insert({ id: 'acc_0022', spotify_id: 'sp_0022', name: 'Owner' })
    const room = await new KnexRoomRepository(testDb).create({
      ownerId: 'acc_0022',
      hostKey: 'host_0022',
      guestKey: 'guest_0022',
      dj: 'DJ',
      currentTrack: null,
    })
    const likes = new KnexLikeRepository(testDb)
    const song = { trackId: 'sp-1', title: 'Song', artist: 'Band', albumArtUrl: null }
    await likes.setLiked('acc_0022', song, true)
    // Liking twice keeps one row (atomic upsert).
    await likes.setLiked('acc_0022', song, true)
    assert.deepEqual(await likes.likedTrackIds('acc_0022'), ['sp-1'])
    const event = await likes.recordEvent({
      accountId: 'acc_0022',
      roomId: room.id,
      actorClass: 'host',
      action: 'like',
      source: 'player',
      dj: 'DJ',
      djGenre: 'rock',
      trackId: 'sp-1',
      uri: 'spotify:track:sp1',
      title: 'Song',
      artist: 'Band',
      genre: 'rock',
      albumArtUrl: null,
      durationMs: 200000,
      previewUrl: null,
      playing: true,
      queuePosition: null,
      addedBy: 'acc_0022',
      trackSource: 'seed',
    })
    assert.equal((await likes.findEvents('acc_0022', 10))[0].id, event.id)
    await assert.rejects(
      testDb('like_events').insert({
        id: 'bad',
        account_id: 'acc_0022',
        actor_class: 'host',
        action: 'love',
        source: 'player',
        dj: 'DJ',
        track_id: 'sp-1',
        title: 'Song',
        artist: 'Band',
        playing: false,
      }),
      /like_events_action_check/,
    )
    await likes.setLiked('acc_0022', song, false)
    assert.deepEqual(await likes.likedTrackIds('acc_0022'), [])
    // Like events outlive their room, like other telemetry.
    await testDb('rooms').where({ id: room.id }).delete()
    const kept = await testDb('like_events').where({ id: event.id }).first()
    assert.equal(kept.room_id, null)
    // Deleting the account deletes its likes and their history.
    await likes.setLiked('acc_0022', song, true)
    await testDb('accounts').where({ id: 'acc_0022' }).delete()
    assert.equal(Number((await testDb('like_events').count('* as n').first())?.n), 0)
    assert.equal(Number((await testDb('track_likes').count('* as n').first())?.n), 0)
    await testDb.migrate.down({ name: '0023_soft_delete.ts' })
    await testDb.migrate.down({ name: '0022_track_likes.ts' })
    assert.equal(await testDb.schema.hasTable('like_events'), false)
    assert.equal(await testDb.schema.hasTable('track_likes'), false)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0023 makes deletes soft: the DJ ceiling counts live DJs and rollback never loses data', async () => {
  const db = getDb()
  const schemaName = 'mig_test_0023_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await testDb.migrate.latest()
    await testDb('accounts').insert({ id: 'acc_0023', spotify_id: 'sp_0023', name: 'Owner' })
    const dj = (n: number) => ({
      id: `dj_0023_${n}`,
      account_id: 'acc_0023',
      name: `DJ ${n}`,
      prompt: 'Plays things.',
      style: 'Techno',
    })
    for (let n = 1; n <= 20; n++) await testDb('custom_djs').insert(dj(n))
    await assert.rejects(testDb('custom_djs').insert(dj(21)), /custom DJs per account/)
    // A soft-deleted DJ frees its slot and its name.
    await testDb('custom_djs').where({ id: 'dj_0023_1' }).update({ deleted_at: testDb.fn.now() })
    await testDb('custom_djs').insert({ ...dj(21), name: 'DJ 1' })
    await assert.rejects(testDb('custom_djs').insert(dj(22)), /custom DJs per account/)
    // Rolling back would lose the soft-deleted DJ, so it is refused.
    await testDb.migrate.down({ name: '0025_sign_in_events.ts' })
    await testDb.migrate.down({ name: '0024_host_telemetry.ts' })
    await assert.rejects(
      testDb.migrate.down({ name: '0023_soft_delete.ts' }),
      /export it before rolling back soft deletes/,
    )
    assert.equal(await testDb.schema.hasColumn('custom_djs', 'deleted_at'), true)
    // With no soft-deleted data, the rollback restores the earlier schema.
    await testDb('custom_djs').where({ account_id: 'acc_0023' }).delete()
    await testDb.migrate.down({ name: '0023_soft_delete.ts' })
    assert.equal(await testDb.schema.hasColumn('custom_djs', 'deleted_at'), false)
    assert.equal(await testDb.schema.hasColumn('rooms', 'closed_at'), false)
    assert.equal(await testDb.schema.hasTable('queue_item_history'), false)
    await testDb('custom_djs').insert(dj(1))
    await assert.rejects(testDb('custom_djs').insert({ ...dj(2), name: 'DJ 1' }), /unique/)
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('migration 0025 keeps sign-ins: rollback refuses once any is recorded', async () => {
  const db = getDb()
  const schemaName = 'm0025_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  try {
    await testDb.migrate.latest()
    await testDb.migrate.down({ name: '0025_sign_in_events.ts' })
    await testDb.migrate.latest()
    const [account] = await testDb('accounts')
      .insert({ id: 'acc-0025', spotify_id: 'sp-0025', name: 'Signer' })
      .returning('id')
    await testDb('sign_in_events').insert({
      id: 'si-1',
      account_id: account.id,
      provider: 'spotify',
    })
    await assert.rejects(
      testDb.migrate.down({ name: '0025_sign_in_events.ts' }),
      /Sign-in telemetry is kept for analysis/,
    )
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})
