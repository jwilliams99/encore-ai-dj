import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { MAX_CUSTOM_DJS_PER_ACCOUNT } from '@encore/contracts'
import { getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import {
  KnexSessionRepository,
  hashSessionKey,
  encryptToken,
  decryptToken,
  resolveTokenEncryptionKey,
} from './session-repository.ts'
import { KnexListeningItemRepository } from './listening-item-repository.ts'
import { KnexTrackPlayRepository } from './track-play-repository.ts'
import { KnexRoomRepository, hashRoomKey } from './room-repository.ts'
import { KnexInvitationRepository, hashInvitationToken } from './invitation-repository.ts'
import { InMemoryQueueRepository, KnexQueueRepository } from './queue-repository.ts'
import { KnexDjRepository } from './dj-repository.ts'
import { KnexRoomTrackRepository } from './room-track-repository.ts'
import { KnexProfileRepository } from './profile-repository.ts'
import { createAuth } from '../auth.ts'
import { json } from '../test-utils.ts'

const base = 'https://app.example'

before(async () => {
  const db = getDb()
  await db.migrate.latest()
})

test('AccountRepository creates and updates accounts by spotify_id', async () => {
  const db = getDb()
  const repo = new KnexAccountRepository(db)

  try {
    const account = await repo.upsertBySpotifyId('sp-test-1', 'Alex Original')
    assert.ok(account.id)
    assert.equal(account.name, 'Alex Original')

    const found = await repo.findById(account.id)
    assert.deepEqual(found, account)

    // Upserting same spotify_id updates name and preserves account ID atomically
    const updated = await repo.upsertBySpotifyId('sp-test-1', 'Alex Renamed')
    assert.equal(updated.id, account.id)
    assert.equal(updated.name, 'Alex Renamed')
  } finally {
    await db('accounts').where({ spotify_id: 'sp-test-1' }).delete()
    await closeDb()
  }
})

test('SessionRepository creates, reads, updates tokens, and deletes sessions with token at-rest encryption and hashed keys', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const sessionRepo = new KnexSessionRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-session-user', 'Session User')
    const key = 'sess-' + Date.now()

    await sessionRepo.create(key, {
      accountId: account.id,
      access: 'access-token-1',
      refresh: 'refresh-token-1',
      tokenExpires: Date.now() + 3600000,
      expires: Date.now() + 14400000,
    })

    // Verify session key is hashed at rest (not stored plaintext)
    const rawDbRow = await db('sessions')
      .where({ key: hashSessionKey(key) })
      .first()
    assert.ok(rawDbRow)
    assert.notEqual(rawDbRow.key, key)
    assert.equal(rawDbRow.key, hashSessionKey(key))

    // Verify access and refresh tokens are encrypted at rest in PostgreSQL
    assert.notEqual(rawDbRow.access_token, 'access-token-1')
    assert.notEqual(rawDbRow.refresh_token, 'refresh-token-1')
    assert.match(rawDbRow.access_token, /^[\w-]+:[\w-]+:[\w-]+$/)
    assert.match(rawDbRow.refresh_token, /^[\w-]+:[\w-]+:[\w-]+$/)

    const active = await sessionRepo.find(key, Date.now())
    assert.ok(active)
    assert.equal(active.account.id, account.id)
    assert.equal(active.account.name, 'Session User')
    assert.equal(active.access, 'access-token-1')
    assert.equal(active.refresh, 'refresh-token-1')

    // Update tokens
    await sessionRepo.updateTokens(key, 'access-token-2', 'refresh-token-2', Date.now() + 7200000)
    const refreshed = await sessionRepo.find(key, Date.now())
    assert.equal(refreshed?.access, 'access-token-2')
    assert.equal(refreshed?.refresh, 'refresh-token-2')

    // Delete session
    await sessionRepo.delete(key)
    const deleted = await sessionRepo.find(key, Date.now())
    assert.equal(deleted, null)
  } finally {
    await db('sessions')
      .where({
        account_id:
          (await db('accounts').where({ spotify_id: 'sp-session-user' }).first())?.id ?? '',
      })
      .delete()
    await db('accounts').where({ spotify_id: 'sp-session-user' }).delete()
    await closeDb()
  }
})

test('SessionRepository find returns null for expired session in database', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const sessionRepo = new KnexSessionRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-expired-user', 'Expired User')
    const key = 'sess-expired-' + Date.now()

    await sessionRepo.create(key, {
      accountId: account.id,
      access: 'expired-access',
      refresh: 'expired-refresh',
      tokenExpires: 1000,
      expires: 2000,
    })

    // Assert find returns null when clock is past expires_at, even though row exists in DB
    const found = await sessionRepo.find(key, 3000)
    assert.equal(found, null)

    // Row is still in database before sweep
    const rawRow = await db('sessions')
      .where({ key: hashSessionKey(key) })
      .first()
    assert.ok(rawRow)

    // Sweep removes expired rows
    await sessionRepo.sweepExpired(3000)
    const sweptRow = await db('sessions')
      .where({ key: hashSessionKey(key) })
      .first()
    assert.equal(sweptRow, undefined)
  } finally {
    await db('sessions')
      .where({
        account_id:
          (await db('accounts').where({ spotify_id: 'sp-expired-user' }).first())?.id ?? '',
      })
      .delete()
    await db('accounts').where({ spotify_id: 'sp-expired-user' }).delete()
    await closeDb()
  }
})

test('createAuth persists sessions to PostgreSQL surviving auth instance restart', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const sessionRepo = new KnexSessionRepository(db)

  const now = 10000
  const fetcher = (async (input: RequestInfo | URL) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      return json({ access_token: 'at-persist', refresh_token: 'rt-persist', expires_in: 3600 })
    }
    if (String(input) === 'https://api.spotify.com/v1/me') {
      return json({ id: 'sp-persist-user', display_name: 'Persistent Listener' })
    }
    throw new Error('unexpected ' + String(input))
  }) as typeof fetch

  try {
    const auth1 = createAuth({
      clientId: 'cid',
      redirectUri: base + '/api/auth/spotify/callback',
      fetcher,
      clock: () => now,
      accountRepo,
      sessionRepo,
    })

    // Start OAuth flow
    const startRes = await auth1.handle(new Request(base + '/api/auth/spotify/start'))
    assert.equal(startRes?.status, 302)
    const location = new URL(startRes!.headers.get('location')!)
    const state = location.searchParams.get('state')!
    const stateCookie = startRes!.headers
      .getSetCookie()
      .find((c) => c.startsWith('encore_oauth_state='))!
      .split(';')[0]

    // Complete OAuth callback
    const callbackRes = await auth1.handle(
      new Request(
        `${base}/api/auth/spotify/callback?state=${encodeURIComponent(state)}&code=good-code`,
        { headers: { cookie: stateCookie } },
      ),
    )
    assert.equal(callbackRes?.status, 302)
    const sessionCookie = callbackRes!.headers
      .getSetCookie()
      .find((c) => c.startsWith('encore_session='))!
      .split(';')[0]

    // Simulate server restart: instantiate brand new createAuth pointing to same DB repositories
    const auth2 = createAuth({
      clientId: 'cid',
      redirectUri: base + '/api/auth/spotify/callback',
      fetcher,
      clock: () => now,
      accountRepo,
      sessionRepo,
    })

    const sessionRes = await auth2.handle(
      new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }),
    )
    assert.equal(sessionRes?.status, 200)
    const sessionBody = await sessionRes!.json()
    assert.equal(sessionBody.authenticated, true)
    assert.equal(sessionBody.user.name, 'Persistent Listener')
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-persist-user' }).first()
    if (account) {
      await db('sessions').where({ account_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('decryptToken round-trips encrypted payloads and passes legacy plaintext through silently', () => {
  const warnings: string[] = []
  const warn = (message: string) => warnings.push(message)

  const encrypted = encryptToken('access-token-value')
  assert.equal(decryptToken(encrypted, warn), 'access-token-value')
  assert.equal(warnings.length, 0)

  // Legacy plaintext rows predate encryption; pass-through is expected and must stay silent
  assert.equal(decryptToken('legacy-plaintext-token', warn), 'legacy-plaintext-token')
  assert.equal(warnings.length, 0)
})

test('decryptToken requires the full authentication tag written by encryptToken', () => {
  const [iv, tag, ciphertext] = encryptToken('test value').split(':')
  const bytes = Buffer.from(tag, 'base64url')
  assert.equal(bytes.length, 16)
  const shortTag = bytes.subarray(0, 12).toString('base64url')
  const warnings: string[] = []
  assert.equal(
    decryptToken([iv, shortTag, ciphertext].join(':'), (message) => warnings.push(message)),
    null,
  )
  assert.equal(warnings.length, 1)
})

test('decryptToken warns once with a non-sensitive diagnostic and returns null when decryption fails', () => {
  const warnings: string[] = []
  const warn = (message: string) => warnings.push(message)

  const encrypted = encryptToken('access-token-value')
  const [iv, tag, ciphertext] = encrypted.split(':')
  // Flip a full byte of the auth tag so AES-GCM authentication genuinely fails
  // (flipping the last base64url character can be lost in padding bits)
  const tagBytes = Buffer.from(tag, 'base64url')
  tagBytes[0] = tagBytes[0] ^ 0xff
  const tamperedTag = tagBytes.toString('base64url')
  const tampered = `${iv}:${tamperedTag}:${ciphertext}`

  // decryptToken must fail closed and return null rather than returning raw ciphertext
  assert.equal(decryptToken(tampered, warn), null)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /decryption failed/)
  for (const part of [iv, tamperedTag, ciphertext, 'access-token-value']) {
    assert.ok(!warnings[0].includes(part))
  }
})

test('resolveTokenEncryptionKey derives a 32-byte key and falls back only when unset', () => {
  const custom = resolveTokenEncryptionKey('my-custom-prod-token-secret-123456')
  assert.equal(custom.length, 32)
  assert.deepEqual(resolveTokenEncryptionKey('  my-custom-prod-token-secret-123456  '), custom)
  const fallback = resolveTokenEncryptionKey('')
  assert.equal(fallback.length, 32)
  assert.notDeepEqual(fallback, custom)
})

test('KnexSessionRepository invalidates sessions and returns null when key rotation fails decryption', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const keyA = 'key-A-secret-value-32-bytes-long!'
  const keyB = 'key-B-secret-value-32-bytes-long!'
  const silentWarn = () => {}
  const sessionRepoA = new KnexSessionRepository(db, { tokenKey: keyA, warn: silentWarn })
  const sessionRepoB = new KnexSessionRepository(db, { tokenKey: keyB, warn: silentWarn })

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-rotated-user', 'Rotated User')
    const key = 'sess-rot-' + Date.now()

    await sessionRepoA.create(key, {
      accountId: account.id,
      access: 'access-secret-A',
      refresh: 'refresh-secret-A',
      tokenExpires: Date.now() + 3600000,
      expires: Date.now() + 14400000,
    })

    const sessionA = await sessionRepoA.find(key, Date.now())
    assert.equal(sessionA?.access, 'access-secret-A')

    const sessionB = await sessionRepoB.find(key, Date.now())
    assert.equal(sessionB, null)

    const rawRow = await db('sessions')
      .where({ key: hashSessionKey(key) })
      .first()
    assert.equal(rawRow, undefined)
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-rotated-user' }).first()
    if (account) {
      await db('sessions').where({ account_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('ListeningItemRepository upserts imported tracks idempotently, reads by account and provider, and deletes on user request', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const itemRepo = new KnexListeningItemRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-items-user', 'Items User')
    const items = [
      {
        id: 'sp-track-1',
        title: 'Song One',
        artist: 'Artist One',
        playedAt: new Date().toISOString(),
      },
      {
        id: 'sp-track-2',
        title: 'Song Two',
        artist: 'Artist Two',
        playedAt: new Date().toISOString(),
      },
    ]

    const inserted = await itemRepo.upsertMany(account.id, 'spotify', items)
    assert.equal(inserted, 2)

    const reinserted = await itemRepo.upsertMany(account.id, 'spotify', items)
    assert.equal(reinserted, 2)

    const found = await itemRepo.findByAccountAndProvider(account.id, 'spotify')
    assert.equal(found.length, 2)
    assert.deepEqual(found.map((f) => f.itemKey).sort(), ['sp-track-1', 'sp-track-2'])
    assert.ok(found.some((f) => f.title === 'Song One'))

    const deleted = await itemRepo.deleteByAccountAndProvider(account.id, 'spotify')
    assert.equal(deleted, 2)
    const afterDelete = await itemRepo.findByAccountAndProvider(account.id, 'spotify')
    assert.equal(afterDelete.length, 0)
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-items-user' }).first()
    if (account) {
      await db('listening_items').where({ account_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('ListeningItemRepository safely handles malformed or invalid playedAt dates without throwing or crashing', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const itemRepo = new KnexListeningItemRepository(db)

  try {
    const account = await repoCreateAccount(
      accountRepo,
      'sp-invalid-date-user',
      'Invalid Date User',
    )
    const items = [
      {
        id: 'sp-bad-date-1',
        title: 'Malformed Date Song',
        artist: 'Bad Date Artist',
        playedAt: 'not-a-valid-iso-date',
      },
      {
        id: 'sp-bad-date-2',
        title: 'Numeric Garbage Date',
        artist: 'Bad Date Artist',
        playedAt: '2026-99-99T99:99:99Z',
      },
      {
        id: 'sp-valid-date-1',
        title: 'Valid Date Song',
        artist: 'Good Date Artist',
        playedAt: '2026-12-19T10:00:00.000Z',
      },
    ]

    const inserted = await itemRepo.upsertMany(account.id, 'spotify', items)
    assert.equal(inserted, 3)

    const found = await itemRepo.findByAccountAndProvider(account.id, 'spotify')
    assert.equal(found.length, 3)

    const badItem1 = found.find((i) => i.itemKey === 'sp-bad-date-1')
    assert.ok(badItem1)
    assert.equal(badItem1.playedAt, null)

    const badItem2 = found.find((i) => i.itemKey === 'sp-bad-date-2')
    assert.ok(badItem2)
    assert.equal(badItem2.playedAt, null)

    const validItem = found.find((i) => i.itemKey === 'sp-valid-date-1')
    assert.ok(validItem)
    assert.equal(validItem.playedAt, '2026-12-19T10:00:00.000Z')
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-invalid-date-user' }).first()
    if (account) {
      await db('listening_items').where({ account_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('TrackPlayRepository records in-app track plays and aggregates genre history', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const playRepo = new KnexTrackPlayRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-plays-user', 'Plays User')

    await playRepo.recordPlay(account.id, 'sp-red-1', 'host', 'Indie dance')
    await playRepo.recordPlay(account.id, 'sp-night-1', 'request', 'House')
    await playRepo.recordPlay(account.id, 'sp-coast-1', 'recommendation', 'Synth pop')
    await playRepo.recordPlay(account.id, 'sp-sun-1', 'host', 'Disco')
    await playRepo.recordPlay(account.id, 'sp-pulse-1', 'request', 'House')

    const plays = await playRepo.findByAccount(account.id)
    assert.equal(plays.length, 5)

    const topGenres = await playRepo.getTopGenresByAccount(account.id)
    assert.ok(topGenres.length >= 1)
    assert.equal(topGenres[0].genre, 'House')
    assert.equal(topGenres[0].count, 2)
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-plays-user' }).first()
    if (account) {
      await db('track_plays').where({ account_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('concurrent owner opens across PostgreSQL connections create once and recover after restart', async () => {
  const db = getDb()
  const account = await repoCreateAccount(new KnexAccountRepository(db), 'sp-room-open', 'Opening')
  try {
    const open = (index: number) =>
      new KnexRoomRepository(db).create(
        {
          ownerId: account.id,
          dj: 'Rusty',
          currentTrack: null,
          hostKey: `host-${index}`,
          guestKey: `guest-${index}`,
        },
        { reuseLatest: true },
      )
    const rooms = await Promise.all(Array.from({ length: 8 }, (_, index) => open(index)))
    assert.equal(new Set(rooms.map((room) => room.id)).size, 1)
    const room = rooms[0]
    assert.equal(room.currentTrack, null)
    const repo = new KnexRoomRepository(db)
    assert.deepEqual(await repo.findActiveByOwner(account.id), [room])
    const members = await new KnexInvitationRepository(db).findMembershipsByRoom(
      room.id,
      Date.now(),
    )
    assert.deepEqual(
      members.map((m) => [m.accountId, m.role]),
      [[account.id, 'host']],
    )
    const queue = new KnexQueueRepository(db)
    await queue.addTrack(room.id, 'sp-1', account.id, 1, room.dj)
    const reopened = await open(9)
    assert.equal(reopened.id, room.id)
    assert.equal(reopened.revision, 2)
    assert.deepEqual(await new KnexQueueRepository(db).getRequests(room.id, room.dj), ['sp-1'])
  } finally {
    await db('accounts').where({ id: account.id }).delete()
    await closeDb()
  }
})

test('RoomRepository persists an idle room with hashed keys, updates the track and enforces quota', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-room-user', 'Room User')

    const hostKey = randomUUID()
    const guestKey = randomUUID()
    const room = await roomRepo.create({
      id: 'room-' + Date.now(),
      ownerId: account.id,
      hostKey,
      guestKey,
      dj: 'Rusty',
      currentTrack: null,
      revision: 1,
    })

    assert.ok(room.id)
    assert.equal(room.ownerId, account.id)
    assert.equal(room.currentTrack, null)
    assert.equal(room.revision, 1)

    // Verify raw credentials are NEVER stored at rest in PostgreSQL
    const rawRow = await db('rooms').where({ id: room.id }).first()
    assert.ok(rawRow)
    assert.notEqual(rawRow.host_key, hostKey)
    assert.equal(rawRow.host_key, hashRoomKey(hostKey))
    assert.notEqual(rawRow.guest_key, guestKey)
    assert.equal(rawRow.guest_key, hashRoomKey(guestKey))

    // Lookup active by owner (host authority recovery)
    const ownerRooms = await roomRepo.findActiveByOwner(account.id)
    assert.equal(ownerRooms.length, 1)
    assert.equal(ownerRooms[0].id, room.id)

    // Update current track
    const updated = await roomRepo.updateCurrentTrack(room.id, 'sp-sun-1', 'Gigi')
    assert.ok(updated)
    assert.equal(updated.currentTrack, 'sp-sun-1')
    assert.equal(updated.dj, 'Gigi')
    assert.equal(updated.revision, 2)

    assert.deepEqual(await new KnexRoomRepository(db).findById(room.id), updated)
    const activeCount = await roomRepo.countActive()
    assert.ok(activeCount >= 1)

    // Test transactional quota eviction in Knex: creating rooms beyond maxPerOwner=2 evicts oldest
    const room2 = await roomRepo.create(
      {
        id: 'room2-' + Date.now(),
        ownerId: account.id,
        hostKey: 'hk-2',
        guestKey: 'gk-2',
        dj: 'Rusty',
        currentTrack: 'sp-red-1',
      },
      { maxPerOwner: 2, maxTotal: 100 },
    )
    const archived: string[] = []
    const limits = {
      maxPerOwner: 2,
      maxTotal: 100,
      onArchived: (roomId: string) => archived.push(roomId),
    }
    await assert.rejects(
      roomRepo.create({ ...room2, id: 'blocked' }, { ...limits, maxTotal: 1 }),
      /Party limit reached/,
    )
    assert.deepEqual(archived, [])
    assert.ok(await roomRepo.findById(room.id))
    const room3 = await roomRepo.create(
      {
        id: 'room3-' + Date.now(),
        ownerId: account.id,
        hostKey: 'hk-3',
        guestKey: 'gk-3',
        dj: 'Rusty',
        currentTrack: 'sp-red-1',
      },
      limits,
    )
    assert.deepEqual(archived, [room.id])
    // First room should have been evicted
    assert.equal(await roomRepo.findById(room.id), null)
    assert.ok(await roomRepo.findById(room2.id))
    assert.ok(await roomRepo.findById(room3.id))

    assert.equal(await roomRepo.delete(room2.id), true)
    assert.equal(await roomRepo.findById(room2.id), null)
    assert.ok(await roomRepo.findById(room3.id))
  } finally {
    const account = await db('accounts').where({ spotify_id: 'sp-room-user' }).first()
    if (account) {
      await db('rooms').where({ owner_id: account.id }).delete()
      await db('accounts').where({ id: account.id }).delete()
    }
    await closeDb()
  }
})

test('RoomTrackRepository upserts room-scoped tracks, merges conflicts atomically, and cascades room deletion', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const roomTrackRepo = new KnexRoomTrackRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-rt-user', 'Room Track User')
    const room = await roomRepo.create({
      id: 'room-rt-' + Date.now(),
      ownerId: account.id,
      hostKey: 'hk-rt',
      guestKey: 'gk-rt',
      dj: 'Rusty',
      currentTrack: 'sp-red-1',
      revision: 1,
    })

    const seeded = await roomTrackRepo.upsert(
      room.id,
      {
        id: 'sp-red-1',
        provider: 'spotify',
        uri: 'spotify:track:spred1',
        title: 'Red Lights',
        artist: 'The Afterhours',
        albumArtUrl: 'https://i.scdn.co/image/red',
        previewUrl: null,
        durationMs: 210000,
        genre: 'indie dance',
      },
      'seed',
      account.id,
    )
    assert.equal(seeded.id, 'sp-red-1')
    assert.equal(seeded.albumArtUrl, 'https://i.scdn.co/image/red')
    assert.equal(seeded.source, 'seed')
    assert.equal(seeded.addedBy, account.id)
    assert.ok(seeded.createdAt)

    await roomTrackRepo.upsert(
      room.id,
      {
        id: 'sp-sun-1',
        provider: 'spotify',
        uri: 'spotify:track:spsun1',
        title: 'Sun Room',
        artist: 'Mira Lane',
        genre: 'disco',
      },
      'request',
      account.id,
    )

    // Tracks are room-scoped: an unknown room sees none of them
    const inRoom = await roomTrackRepo.findByRoom(room.id)
    assert.deepEqual(
      inRoom.map((r) => r.id),
      ['sp-red-1', 'sp-sun-1'],
    )
    assert.deepEqual(await roomTrackRepo.findByRoom('room-rt-unknown'), [])

    // Re-upsert merges metadata on the unique (room_id, track_id) pair
    await roomTrackRepo.upsert(
      room.id,
      {
        id: 'sp-red-1',
        provider: 'spotify',
        uri: 'spotify:track:spred1',
        title: 'Red Lights (Remaster)',
        artist: 'The Afterhours',
        genre: 'indie dance',
      },
      'host',
      account.id,
    )
    const merged = await roomTrackRepo.findByRoom(room.id)
    assert.equal(merged.length, 2)
    const red = merged.find((r) => r.id === 'sp-red-1')!
    assert.equal(red.title, 'Red Lights (Remaster)')
    assert.equal(red.source, 'host')
    assert.equal(red.albumArtUrl, 'https://i.scdn.co/image/red')
    const newArt = 'https://i.scdn.co/image/remaster'
    await roomTrackRepo.upsert(room.id, { ...red, albumArtUrl: newArt }, 'host', account.id)
    await roomTrackRepo.upsert(room.id, { ...red, albumArtUrl: null }, 'host', account.id)
    const restored = await new KnexRoomTrackRepository(db).findByRoom(room.id)
    assert.equal(restored.find((r) => r.id === red.id)?.albumArtUrl, newArt)
    assert.equal(restored.find((r) => r.id === 'sp-sun-1')?.albumArtUrl, undefined)

    // deleteByRoom clears only that room's tracks
    assert.equal(await roomTrackRepo.deleteByRoom(room.id), 2)
    assert.deepEqual(await roomTrackRepo.findByRoom(room.id), [])

    // Room deletion cascades to room_tracks
    await roomTrackRepo.upsert(
      room.id,
      {
        id: 'sp-night-1',
        provider: 'spotify',
        uri: 'spotify:track:spnight1',
        title: 'Two Past Midnight',
        artist: 'Juniper Signal',
        genre: 'house',
      },
      'seed',
      account.id,
    )
    await db('rooms').where({ id: room.id }).delete()
    assert.deepEqual(await roomTrackRepo.findByRoom(room.id), [])
  } finally {
    const acc = await db('accounts').where({ spotify_id: 'sp-rt-user' }).first()
    if (acc) {
      await db('rooms').where({ owner_id: acc.id }).delete()
      await db('accounts').where({ id: acc.id }).delete()
    }
    await closeDb()
  }
})

test('InvitationRepository creates invitations with hashed tokens, records memberships, and revokes by room', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const inviteRepo = new KnexInvitationRepository(db)

  try {
    const hostAccount = await repoCreateAccount(accountRepo, 'sp-inv-host', 'Invite Host')
    const guestAccount = await repoCreateAccount(accountRepo, 'sp-inv-guest', 'Invite Guest')
    const now = 500000
    const expiresAt = now + 4 * 60 * 60 * 1000

    const room = await roomRepo.create({
      id: 'room-inv-' + Date.now(),
      ownerId: hostAccount.id,
      hostKey: 'hk-inv-test',
      guestKey: 'gk-inv-test',
      dj: 'Rusty',
      currentTrack: 'sp-red-1',
      revision: 1,
    })

    // Create invitation
    const rawToken = 'secret-invite-token-abc'
    const invitation = await inviteRepo.createInvitation(room.id, rawToken, expiresAt)
    assert.equal(invitation.roomId, room.id)
    assert.equal(invitation.revoked, false)

    // Verify raw token is hashed at rest in PostgreSQL
    const rawRow = await db('invitations').where({ id: invitation.id }).first()
    assert.ok(rawRow)
    assert.notEqual(rawRow.token, rawToken)
    assert.equal(rawRow.token, hashInvitationToken(rawToken))

    // Valid invitation lookup by raw token
    const valid = await inviteRepo.findValidInvitation(rawToken, now)
    assert.ok(valid)
    assert.equal(valid.id, invitation.id)
    assert.equal(valid.roomId, room.id)

    // Expired invitation returns null
    assert.equal(await inviteRepo.findValidInvitation(rawToken, expiresAt + 1), null)

    // Record memberships
    await inviteRepo.recordMembership(room.id, hostAccount.id, 'host')
    await inviteRepo.recordMembership(room.id, guestAccount.id, 'guest', invitation.id)
    // Duplicate recording is idempotent
    await inviteRepo.recordMembership(room.id, guestAccount.id, 'guest', invitation.id)

    const members = await inviteRepo.findMembershipsByRoom(room.id, now)
    assert.equal(members.length, 2)
    assert.ok(members.some((m) => m.accountId === hostAccount.id && m.role === 'host'))
    assert.ok(members.some((m) => m.accountId === guestAccount.id && m.role === 'guest'))
    const activeIds = async (at: number) =>
      (await inviteRepo.findMembershipsByRoom(room.id, at)).map((member) => member.accountId)
    assert.deepEqual(await activeIds(expiresAt), [hostAccount.id])

    // Revoke invitations for room
    const revokedCount = await inviteRepo.revokeByRoom(room.id)
    assert.equal(revokedCount, 1)

    // Revoked invitation lookup returns null
    assert.equal(await inviteRepo.findValidInvitation(rawToken, now), null)
    const fresh = await inviteRepo.createInvitation(room.id, 'replacement-token', expiresAt)
    assert.deepEqual(await activeIds(now), [hostAccount.id])
    // A guest is admitted only while the invitation is still valid, in one
    // locked step, so a late admission with the revoked invitation can't
    // overwrite the membership the replacement recorded (phase 13 MU3).
    assert.equal(
      await inviteRepo.recordGuestMembership(room.id, guestAccount.id, fresh.id, () => now),
      true,
    )
    assert.ok((await activeIds(now)).includes(guestAccount.id))
    assert.equal(
      await inviteRepo.recordGuestMembership(room.id, guestAccount.id, invitation.id, () => now),
      false,
    )
    assert.ok((await activeIds(now)).includes(guestAccount.id), 'the newer admission stands')
    assert.equal(
      await inviteRepo.recordGuestMembership(room.id, guestAccount.id, fresh.id, () => expiresAt),
      false,
      'an expired invitation admits no one',
    )
    // Closing the room is checked in the same locked step: a guest admitted
    // late, after the room closed, gets no membership.
    const otherGuest = await repoCreateAccount(accountRepo, 'sp-inv-late', 'Late Guest')
    const membersBefore = (await db('memberships').where({ room_id: room.id })).length
    await roomRepo.delete(room.id)
    assert.equal(
      await inviteRepo.recordGuestMembership(room.id, otherGuest.id, fresh.id, () => now),
      false,
      'a closed room admits no one',
    )
    assert.equal((await db('memberships').where({ room_id: room.id })).length, membersBefore)
  } finally {
    for (const spId of ['sp-inv-host', 'sp-inv-guest', 'sp-inv-late']) {
      const acc = await db('accounts').where({ spotify_id: spId }).first()
      if (acc) {
        await db('rooms').where({ owner_id: acc.id }).delete()
        await db('accounts').where({ id: acc.id }).delete()
      }
    }
    await closeDb()
  }
})

test('QueueRepository adds tracks, suppresses duplicates, pops tracks, and clears by room in PostgreSQL', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const queueRepo = new KnexQueueRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-q-user', 'Queue User')
    const room = await roomRepo.create({
      id: 'room-q-' + Date.now(),
      ownerId: account.id,
      hostKey: 'hk-q',
      guestKey: 'gk-q',
      dj: 'Rusty',
      currentTrack: 'sp-red-1',
    })

    // Add track
    const res1 = await queueRepo.addTrack(room.id, 'sp-sun-1', account.id)
    assert.equal(res1.queued, true)
    assert.equal(res1.revision, 2)
    assert.deepEqual(res1.requests, ['sp-sun-1'])

    const requests1 = await queueRepo.getRequests(room.id)
    assert.deepEqual(requests1, ['sp-sun-1'])

    // Duplicate track is suppressed
    const resDup = await queueRepo.addTrack(room.id, 'sp-sun-1', account.id)
    assert.equal(resDup.queued, false)
    assert.equal(resDup.revision, 2)
    assert.deepEqual(resDup.requests, ['sp-sun-1'])

    const requestsDup = await queueRepo.getRequests(room.id)
    assert.deepEqual(requestsDup, ['sp-sun-1'])

    // Add second track
    const res2 = await queueRepo.addTrack(room.id, 'sp-night-1', account.id)
    assert.equal(res2.queued, true)
    assert.equal(res2.revision, 3)
    assert.deepEqual(res2.requests, ['sp-sun-1', 'sp-night-1'])

    const requests2 = await queueRepo.getRequests(room.id)
    assert.deepEqual(requests2, ['sp-sun-1', 'sp-night-1'])

    // Pop first track
    const afterPop = await queueRepo.popTrack(room.id, 'sp-sun-1')
    assert.deepEqual(afterPop, ['sp-night-1'])

    // Clear by room
    const cleared = await queueRepo.clearByRoom(room.id)
    assert.equal(cleared, 1)

    const afterClear = await queueRepo.getRequests(room.id)
    assert.deepEqual(afterClear, [])
  } finally {
    const acc = await db('accounts').where({ spotify_id: 'sp-q-user' }).first()
    if (acc) {
      await db('rooms').where({ owner_id: acc.id }).delete()
      await db('accounts').where({ id: acc.id }).delete()
    }
    await closeDb()
  }
})

for (const store of ['memory', 'PostgreSQL']) {
  test(`${store} keeps the same song in independent DJ queues through moves and playback`, async () => {
    const db = getDb()
    const account = await repoCreateAccount(new KnexAccountRepository(db), 'sp-dj-move', 'DJ Host')
    try {
      const room = await new KnexRoomRepository(db).create({
        ownerId: account.id,
        dj: 'Rusty',
        hostKey: 'dj-move-h',
        guestKey: 'dj-move-g',
        currentTrack: null,
      })
      const queue = store === 'memory' ? new InMemoryQueueRepository() : new KnexQueueRepository(db)
      const add = (dj: string, id: string) => queue.addTrack(room.id, id, account.id, undefined, dj)
      for (const dj of ['Gigi', 'Rusty']) {
        assert.equal((await add(dj, 'one')).queued, true)
        assert.equal((await add(dj, 'two')).queued, true)
        assert.equal((await add(dj, 'one')).queued, false)
      }
      await queue.moveTrack(room.id, 'two', 'one', undefined, 'Gigi')
      assert.deepEqual(await queue.getRequests(room.id, 'Rusty'), ['one', 'two'])
      assert.deepEqual(await queue.getRequests(room.id, 'Gigi'), ['two', 'one'])
      await queue.popTrack(room.id, 'two', 'Gigi')
      await queue.removeTrack(room.id, 'one', 'Rusty')
      assert.deepEqual(await queue.getRequests(room.id, 'Gigi'), ['one'])
      assert.deepEqual(await queue.getRequests(room.id, 'Rusty'), ['two'])
    } finally {
      await db('accounts').where({ id: account.id }).delete()
      await closeDb()
    }
  })
}

for (const store of ['memory', 'PostgreSQL']) {
  test(`${store} queues people's requests ahead of DJ picks, in arrival order`, async () => {
    const db = getDb()
    const account = await repoCreateAccount(new KnexAccountRepository(db), 'sp-dj-depth', 'Host')
    try {
      const room = await new KnexRoomRepository(db).create({
        ownerId: account.id,
        dj: 'Rusty',
        hostKey: 'dj-depth-h',
        guestKey: 'dj-depth-g',
        currentTrack: null,
      })
      const queue = store === 'memory' ? new InMemoryQueueRepository() : new KnexQueueRepository(db)
      const pick = (id: string) => queue.addTrack(room.id, id, undefined, undefined, 'Rusty')
      const request = (id: string) => queue.addTrack(room.id, id, account.id, undefined, 'Rusty')
      await pick('dj-1')
      await pick('dj-2')
      await pick('dj-3')
      assert.deepEqual((await request('ask-1')).requests, ['ask-1', 'dj-1', 'dj-2', 'dj-3'])
      assert.deepEqual((await request('ask-2')).requests, [
        'ask-1',
        'ask-2',
        'dj-1',
        'dj-2',
        'dj-3',
      ])
      assert.deepEqual((await pick('dj-4')).requests.at(-1), 'dj-4', 'a DJ pick goes last')
      assert.equal((await request('dj-2')).queued, false, 'a queued song is not repeated')
      // Another DJ's picks do not hold back this DJ's requests, and vice versa.
      await queue.addTrack(room.id, 'other-pick', undefined, undefined, 'Gigi')
      await request('ask-3')
      assert.deepEqual(await queue.getRequests(room.id, 'Rusty'), [
        'ask-1',
        'ask-2',
        'ask-3',
        'dj-1',
        'dj-2',
        'dj-3',
        'dj-4',
      ])
      assert.deepEqual(await queue.getRequests(room.id, 'Gigi'), ['other-pick'])
      await queue.popTrack(room.id, 'ask-1', 'Rusty')
      await request('ask-4')
      assert.deepEqual((await queue.getRequests(room.id, 'Rusty')).slice(0, 4), [
        'ask-2',
        'ask-3',
        'ask-4',
        'dj-1',
      ])
    } finally {
      await db('accounts').where({ id: account.id }).delete()
      await closeDb()
    }
  })
}

test('QueueRepository scopes requests by DJ and supports removeTrack with revision bump', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const queueRepo = new KnexQueueRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-dj-queue-user', 'DJ Queue User')
    const room = await roomRepo.create({
      id: 'room-djq-' + Date.now(),
      ownerId: account.id,
      hostKey: 'hk-djq',
      guestKey: 'gk-djq',
      dj: 'Rusty',
      currentTrack: 'sp-seed-1',
      revision: 1,
    })

    // Add track for Rusty
    await queueRepo.addTrack(room.id, 'sp-rusty-1', account.id, undefined, 'Rusty')
    // Add track for Iron Tyrant
    await queueRepo.addTrack(room.id, 'sp-iron-1', account.id, undefined, 'The Iron Tyrant')

    // Scoped reads return only that DJ's queue
    const rustyQueue = await queueRepo.getRequests(room.id, 'Rusty')
    assert.deepEqual(rustyQueue, ['sp-rusty-1'])

    const ironQueue = await queueRepo.getRequests(room.id, 'The Iron Tyrant')
    assert.deepEqual(ironQueue, ['sp-iron-1'])

    const remove = (addedBy: string, revision: number) =>
      queueRepo.removeTrack(room.id, 'sp-iron-1', 'The Iron Tyrant', { addedBy, revision })
    await assert.rejects(remove('another-member', 3), { statusCode: 403 })
    await assert.rejects(remove(account.id, 2), { statusCode: 409 })
    const removed = await remove(account.id, 3)
    assert.equal(removed.removed, true)
    assert.equal(removed.revision, 4)
    assert.deepEqual(removed.requests, [])

    const afterRemove = await queueRepo.getRequests(room.id, 'The Iron Tyrant')
    assert.deepEqual(afterRemove, [])

    // Rusty queue remains intact
    assert.deepEqual(await queueRepo.getRequests(room.id, 'Rusty'), ['sp-rusty-1'])
  } finally {
    const acc = await db('accounts').where({ spotify_id: 'sp-dj-queue-user' }).first()
    if (acc) {
      await db('rooms').where({ owner_id: acc.id }).delete()
      await db('accounts').where({ id: acc.id }).delete()
    }
    await closeDb()
  }
})

test('QueueRepository and RoomRepository concurrency: concurrent duplicate adds suppress duplicates with single revision bump, concurrent distinct adds order sequentially, and concurrent revision updates reject conflicts', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const roomRepo = new KnexRoomRepository(db)
  const queueRepo = new KnexQueueRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-conc-user', 'Conc User')
    const room = await roomRepo.create({
      id: 'room-conc-' + Date.now(),
      ownerId: account.id,
      hostKey: 'hk-conc',
      guestKey: 'gk-conc',
      dj: 'Rusty',
      currentTrack: 'sp-red-1',
      revision: 1,
    })

    // 1. Concurrent duplicate add: Promise.all([addTrack('sp-sun-1'), addTrack('sp-sun-1')])
    const [res1, res2] = await Promise.all([
      queueRepo.addTrack(room.id, 'sp-sun-1', account.id),
      queueRepo.addTrack(room.id, 'sp-sun-1', account.id),
    ])
    // Exactly one is queued, the other is suppressed
    assert.equal(res1.queued !== res2.queued, true, 'Exactly one concurrent add must succeed')
    // Both return the same consistent revision (2)
    assert.equal(res1.revision, 2)
    assert.equal(res2.revision, 2)

    // Exactly one row in PostgreSQL
    const rowsInDb = await db('queue_items').where({ room_id: room.id, track_id: 'sp-sun-1' })
    assert.equal(rowsInDb.length, 1)

    // Room revision is bumped exactly once in database
    const roomInDb = await db('rooms').where({ id: room.id }).first()
    assert.equal(Number(roomInDb.revision), 2)

    // 2. Concurrent distinct adds: Promise.all([addTrack('sp-night-1'), addTrack('sp-coast-1')])
    const [res3, res4] = await Promise.all([
      queueRepo.addTrack(room.id, 'sp-night-1', account.id),
      queueRepo.addTrack(room.id, 'sp-coast-1', account.id),
    ])
    assert.equal(res3.queued, true)
    assert.equal(res4.queued, true)

    // Positions are distinct sequential integers
    const positionsInDb = await db('queue_items')
      .where({ room_id: room.id })
      .orderBy('position', 'asc')
      .select('track_id', 'position')
    const positions = positionsInDb.map((p) => Number(p.position))
    assert.deepEqual(positions, [1, 2, 3])

    // 3. Concurrent conflicting updates on current track with expectedRevision
    const currentRoom = await roomRepo.findById(room.id)
    const revBefore = currentRoom!.revision
    const [upd1, upd2] = await Promise.all([
      roomRepo.updateCurrentTrack(room.id, 'sp-sun-1', 'Gigi', revBefore),
      roomRepo.updateCurrentTrack(room.id, 'sp-night-1', 'Vex', revBefore),
    ])
    // Exactly one update succeeds; the other fails due to revision mismatch
    const succeeded = [upd1, upd2].filter((u) => u !== null)
    const failed = [upd1, upd2].filter((u) => u === null)
    assert.equal(succeeded.length, 1, 'Exactly one concurrent update must succeed')
    assert.equal(failed.length, 1, 'The competing concurrent update must return null conflict')
  } finally {
    const acc = await db('accounts').where({ spotify_id: 'sp-conc-user' }).first()
    if (acc) {
      await db('rooms').where({ owner_id: acc.id }).delete()
      await db('accounts').where({ id: acc.id }).delete()
    }
    await closeDb()
  }
})

test('DjRepository creates custom DJs up to the ceiling, allows renaming, and rejects one more with a limit error in PostgreSQL', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const djRepo = new KnexDjRepository(db)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-dj-repo-user', 'DJ Repo User')

    // Create 3 DJs
    const dj1 = await djRepo.create(account.id, {
      name: 'Heavy Metal Gigi',
      prompt: 'Announce heavy metal facts with high energy',
      style: 'Metal',
    })
    assert.ok(dj1.id)
    assert.equal(dj1.name, 'Heavy Metal Gigi')
    assert.equal(dj1.accountId, account.id)

    const dj2 = await djRepo.create(account.id, {
      name: 'Ambient Vex',
      prompt: 'Speak softly and focus on ambient soundscapes',
      style: 'Ambient',
    })
    const dj3 = await djRepo.create(account.id, {
      name: 'Disco Rusty',
      prompt: 'Bring upbeat disco commentary',
      style: 'Disco',
    })

    assert.equal((await djRepo.listByAccount(account.id)).length, 3)

    // Fill the remaining slots up to the ceiling
    for (let n = 4; n <= MAX_CUSTOM_DJS_PER_ACCOUNT; n++) {
      await djRepo.create(account.id, { name: `Filler DJ ${n}`, style: 'Pop' })
    }
    assert.equal((await djRepo.listByAccount(account.id)).length, MAX_CUSTOM_DJS_PER_ACCOUNT)

    // Rename DJ
    const renamed = await djRepo.update(dj1.id, account.id, { name: 'Thrash Metal Gigi' })
    assert.ok(renamed)
    assert.equal(renamed.name, 'Thrash Metal Gigi')

    // One DJ past the ceiling must reject with a limit error
    await assert.rejects(
      async () => {
        await djRepo.create(account.id, {
          name: 'Excess DJ',
          prompt: 'Should fail',
          style: 'Techno',
        })
      },
      new RegExp(`Maximum of ${MAX_CUSTOM_DJS_PER_ACCOUNT} custom DJs`),
      'Must reject a custom DJ past the ceiling',
    )

    // Delete a DJ opens a slot
    const deleted = await djRepo.delete(dj2.id, account.id)
    assert.equal(deleted, true)

    const listAfterDelete = await djRepo.listByAccount(account.id)
    assert.equal(listAfterDelete.length, MAX_CUSTOM_DJS_PER_ACCOUNT - 1)

    // Duplicate name on create must reject with statusCode 409 (#108)
    await assert.rejects(
      async () => {
        await djRepo.create(account.id, {
          name: 'Thrash Metal Gigi',
          prompt: 'Duplicate create',
          style: 'Metal',
        })
      },
      (err: unknown) => (err as Error & { statusCode?: number })?.statusCode === 409,
      'Duplicate DJ name on create must reject with 409',
    )

    // Duplicate name on update/rename must reject with statusCode 409 (#108)
    await assert.rejects(
      async () => {
        await djRepo.update(dj3.id, account.id, {
          name: 'Thrash Metal Gigi',
        })
      },
      (err: unknown) => (err as Error & { statusCode?: number })?.statusCode === 409,
      'Duplicate DJ name on rename must reject with 409',
    )

    // The freed slot can be filled again with a 4000-character prompt
    const prompt4000 = 'x'.repeat(4000)
    const djNew = await djRepo.create(account.id, {
      name: 'Synth Rusty',
      prompt: prompt4000,
      style: 'Synthwave',
    })
    assert.ok(djNew.id)
    assert.equal(djNew.prompt?.length, 4000)
    assert.equal((await djRepo.listByAccount(account.id)).length, MAX_CUSTOM_DJS_PER_ACCOUNT)

    const updated4000 = await djRepo.update(djNew.id, account.id, { prompt: prompt4000 })
    assert.equal(updated4000?.prompt?.length, 4000)

    // Scope-leak check at repository level (#107): other account sees zero DJs
    const otherAccount = await repoCreateAccount(
      accountRepo,
      'sp-other-repo-user',
      'Other Repo User',
    )
    const otherList = await djRepo.listByAccount(otherAccount.id)
    assert.equal(otherList.length, 0)
  } finally {
    for (const sp of ['sp-dj-repo-user', 'sp-other-repo-user']) {
      const acc = await db('accounts').where({ spotify_id: sp }).first()
      if (acc) {
        await db('custom_djs').where({ account_id: acc.id }).delete()
        await db('accounts').where({ id: acc.id }).delete()
      }
    }
    await closeDb()
  }
})

test('ProfileRepository synthesises musical taste profile from in-app plays and persists in PostgreSQL', async () => {
  const db = getDb()
  const accountRepo = new KnexAccountRepository(db)
  const playRepo = new KnexTrackPlayRepository(db)
  const profileRepo = new KnexProfileRepository(db, playRepo)

  try {
    const account = await repoCreateAccount(accountRepo, 'sp-prof-user', 'Profile User')

    // Record some plays
    await playRepo.recordPlay(account.id, 'sp-red-1', 'host', 'Indie dance')
    await playRepo.recordPlay(account.id, 'sp-night-1', 'request', 'House')
    await playRepo.recordPlay(account.id, 'sp-pulse-1', 'request', 'House')

    const profile = await profileRepo.synthesiseAndSave(account.id)
    assert.ok(profile)
    assert.equal(profile.accountId, account.id)
    assert.ok(Array.isArray(profile.topGenres))
    assert.ok(profile.topGenres.includes('House'))

    const fetched = await profileRepo.findByAccount(account.id)
    assert.ok(fetched)
    assert.equal(fetched.accountId, account.id)
    assert.deepEqual(fetched.topGenres, profile.topGenres)
  } finally {
    const acc = await db('accounts').where({ spotify_id: 'sp-prof-user' }).first()
    if (acc) {
      await db('user_profiles').where({ account_id: acc.id }).delete()
      await db('track_plays').where({ account_id: acc.id }).delete()
      await db('accounts').where({ id: acc.id }).delete()
    }
    await closeDb()
  }
})
async function repoCreateAccount(repo: KnexAccountRepository, spotifyId: string, name: string) {
  return repo.upsertBySpotifyId(spotifyId, name)
}
