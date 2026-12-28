import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DjChatMessage } from '@encore/contracts'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import { KnexRoomRepository, InMemoryRoomRepository } from './room-repository.ts'
import { KnexInvitationRepository, InMemoryInvitationRepository } from './invitation-repository.ts'
import {
  type ChatMessageRepository,
  KnexChatMessageRepository,
  InMemoryChatMessageRepository,
} from './chat-message-repository.ts'

const makeMessage = (overrides: Partial<DjChatMessage> = {}): DjChatMessage => ({
  id: 'msg-' + Math.random().toString(36).slice(2, 10),
  roomId: 'room-1',
  sender: 'human',
  senderId: 'acc-host',
  senderName: 'Host',
  text: 'Hello party',
  mentions: [],
  createdAt: new Date().toISOString(),
  ...overrides,
})

async function checkReplayWindow(repo: ChatMessageRepository, roomId: string, senderId: string) {
  const start = Date.now() - 1000
  const message = (id: string, offset: number, dj = 'Rusty') =>
    makeMessage({ id, roomId, senderId, dj, createdAt: new Date(start + offset).toISOString() })
  await repo.create(message('c', 2))
  await repo.create(message('b', 1))
  await repo.create(message('a', 1))
  await repo.create(message('deleted', 3))
  await repo.deleteMessage('deleted', senderId)
  await repo.create(message('other', 4, 'Gigi'))

  const options = { dj: 'Rusty', sinceMs: start + 1, limit: 2 }
  const replay = await repo.findForMember(roomId, senderId, options)
  assert.deepEqual(
    replay.map((m) => m.id),
    ['b', 'c'],
  )
  assert.deepEqual(await repo.findByRoom(roomId, options), replay)
  assert.deepEqual(await repo.findByRoom(roomId, { ...options, limit: 0 }), [])
  const original = await repo.findByRoom(roomId, { ...options, window: 'oldest' })
  assert.deepEqual(
    original.map((m) => m.id),
    ['a', 'b'],
  )
}

test('InMemoryChatMessageRepository: scope-leak, retention, deletion and secret redaction', async (t) => {
  const roomRepo = new InMemoryRoomRepository()
  const invitationRepo = new InMemoryInvitationRepository()
  const repo = new InMemoryChatMessageRepository(roomRepo, invitationRepo)

  const roomA = await roomRepo.create({
    id: 'room-a',
    ownerId: 'acc-host-a',
    hostKey: 'hk-a',
    guestKey: 'gk-a',
    dj: 'Rusty',
    currentTrack: 'sp-1',
    revision: 1,
  })
  await invitationRepo.recordMembership(roomA.id, 'acc-host-a', 'host')
  const invite = await invitationRepo.createInvitation(roomA.id, 'gk-a', Date.now() + 3600000)
  await invitationRepo.recordMembership(roomA.id, 'acc-guest-a', 'guest', invite.id)

  const roomB = await roomRepo.create({
    id: 'room-b',
    ownerId: 'acc-host-b',
    hostKey: 'hk-b',
    guestKey: 'gk-b',
    dj: 'Gigi',
    currentTrack: 'sp-2',
    revision: 1,
  })
  await invitationRepo.recordMembership(roomB.id, 'acc-host-b', 'host')

  // Create messages in Room A
  await repo.create(
    makeMessage({
      id: 'msg-1',
      roomId: 'room-a',
      senderId: 'acc-host-a',
      senderName: 'Host A',
      text: 'Welcome to room A',
    }),
  )
  await repo.create(
    makeMessage({
      id: 'msg-2',
      roomId: 'room-a',
      senderId: 'acc-guest-a',
      senderName: 'Guest A',
      text: 'Glad to be in room A @Rusty',
      mentions: ['Rusty'],
    }),
  )

  // Create message in Room B
  await repo.create(
    makeMessage({
      id: 'msg-b',
      roomId: 'room-b',
      senderId: 'acc-host-b',
      senderName: 'Host B',
      text: 'This is room B',
    }),
  )

  // 1. Positive authorisation: Host A and Guest A can read messages for Room A
  const hostARead = await repo.findForMember('room-a', 'acc-host-a')
  assert.equal(hostARead.length, 2)
  assert.deepEqual(
    hostARead.map((m) => m.id),
    ['msg-1', 'msg-2'],
  )

  const guestARead = await repo.findForMember('room-a', 'acc-guest-a')
  assert.equal(guestARead.length, 2)
  await invitationRepo.revokeByRoom(roomA.id)
  await assert.rejects(repo.findForMember(roomA.id, 'acc-guest-a'), { statusCode: 403 })

  // 2. Negative authorisation: Stranger cannot read messages for Room A (rejected with 403)
  await assert.rejects(
    async () => {
      await repo.findForMember('room-a', 'acc-stranger')
    },
    (err: Error & { statusCode?: number }) =>
      err.statusCode === 403 || /rejected/i.test(err.message),
    'Non-member read must be rejected',
  )

  // 3. Scope-leak: Host B cannot read Room A messages, and Room B read returns only Room B
  await assert.rejects(
    async () => {
      await repo.findForMember('room-a', 'acc-host-b')
    },
    (err: Error & { statusCode?: number }) =>
      err.statusCode === 403 || /rejected/i.test(err.message),
    'Cross-room read must be rejected for non-member',
  )
  const hostBRead = await repo.findForMember('room-b', 'acc-host-b')
  assert.equal(hostBRead.length, 1)
  assert.equal(hostBRead[0].id, 'msg-b')

  // 4. Deletion: User can delete own message (soft delete)
  const deletedOwn = await repo.deleteMessage('msg-2', 'acc-guest-a')
  assert.equal(deletedOwn, true)
  const afterGuestDelete = await repo.findForMember('room-a', 'acc-host-a')
  assert.equal(afterGuestDelete.length, 1)
  assert.equal(afterGuestDelete[0].id, 'msg-1')
  // Soft-delete invariant: message still exists, but is omitted from findForMember and findByRoom
  const softDeletedMsg = await repo.findById('msg-2', true)
  assert.ok(softDeletedMsg, 'soft-deleted message must still exist in store')
  assert.equal(softDeletedMsg.id, 'msg-2')
  assert.equal(await repo.findById('msg-2'), null, 'findById without includeDeleted returns null')
  assert.ok(!(await repo.findByRoom('room-a')).some((m) => m.id === 'msg-2'))

  // Guard against resurrection: creating with an existing soft-deleted ID does not un-delete or mutate
  await repo.create(
    makeMessage({
      id: 'msg-2',
      roomId: 'room-a',
      senderId: 'acc-guest-a',
      text: 'Trying to resurrect msg-2',
    }),
  )
  assert.equal(
    await repo.findById('msg-2'),
    null,
    'resurrected message must remain omitted from default findById',
  )
  assert.ok(
    !(await repo.findByRoom('room-a')).some((m) => m.id === 'msg-2'),
    'resurrected message must not appear in room messages',
  )
  const msg2Raw = await repo.findById('msg-2', true)
  assert.notEqual(
    msg2Raw?.text,
    'Trying to resurrect msg-2',
    'soft-deleted message text must not be mutated',
  )

  // 5. Deletion: Deleting another user's message is rejected
  await assert.rejects(
    async () => {
      await repo.deleteMessage('msg-1', 'acc-guest-a')
    },
    (err: Error & { statusCode?: number }) =>
      err.statusCode === 403 || /cannot delete/i.test(err.message),
    'Deleting another user message must be rejected',
  )

  // 6. Retention pruning: deleteOlderThan removes expired messages
  await repo.create(
    makeMessage({
      id: 'msg-old',
      roomId: 'room-a',
      senderId: 'acc-host-a',
      createdAt: new Date(Date.now() - 100_000).toISOString(),
    }),
  )
  assert.equal(await repo.deleteOlderThan(Date.now() - 50_000), 1)
  const afterPrune = await repo.findForMember('room-a', 'acc-host-a')
  assert.ok(!afterPrune.some((m) => m.id === 'msg-old'))

  // 7. Purge on party close: deleteByRoom clears room-scoped messages (including soft-deleted)
  assert.equal(await repo.deleteByRoom('room-a'), 2)
  assert.deepEqual(await repo.findForMember('room-a', 'acc-host-a'), [])
  // Room B messages remain intact
  assert.equal((await repo.findForMember('room-b', 'acc-host-b')).length, 1)

  // 8. Room-scoped bulk delete by account: deleteByAccountInRoom removes messages only in specified room (#196)
  await repo.create(
    makeMessage({
      id: 'msg-iso-a',
      roomId: 'room-a',
      senderId: 'acc-host-a',
      text: 'Message in A',
    }),
  )
  await repo.create(
    makeMessage({
      id: 'msg-iso-b',
      roomId: 'room-b',
      senderId: 'acc-host-a',
      text: 'Message in B',
    }),
  )
  assert.equal(await repo.deleteByAccountInRoom('room-a', 'acc-host-a'), 1)
  const roomAAfterIso = await repo.findForMember('room-a', 'acc-host-a')
  assert.equal(roomAAfterIso.length, 0)
  const roomBAfterIso = await repo.findByRoom('room-b')
  assert.ok(roomBAfterIso.some((m) => m.id === 'msg-iso-b'))

  // 9. Secrets and tokens protection: tokens are not persisted in message text
  const spotifyTokenFixture = 'BQ' + 'test_access_token_fixture_value_1234567890'
  const bearerTokenFixture = 'Bearer ' + 'secret_access_token_fixture_value_abc123'
  const msgWithSecret = await repo.create(
    makeMessage({
      id: 'msg-secret',
      roomId: 'room-b',
      senderId: 'acc-host-b',
      text: `Here is my key: ${spotifyTokenFixture} and ${bearerTokenFixture}`,
    }),
  )
  assert.ok(!msgWithSecret.text.includes(spotifyTokenFixture))
  assert.ok(!msgWithSecret.text.includes('secret_access_token_fixture_value_abc123'))
  assert.ok(msgWithSecret.text.includes('[REDACTED]'))

  await t.test('replay returns the newest visible messages in chronological order', () =>
    checkReplayWindow(repo, roomA.id, roomA.ownerId),
  )
})

test('KnexChatMessageRepository: scope-leak, retention, deletion and cascade in PostgreSQL', async (t) => {
  const db = getDb()
  const schemaName = 'cmr_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })
  await testDb.migrate.latest()

  const accountRepo = new KnexAccountRepository(testDb)
  const roomRepo = new KnexRoomRepository(testDb)
  const invitationRepo = new KnexInvitationRepository(testDb)
  const repo = new KnexChatMessageRepository(testDb)

  try {
    const hostA = await accountRepo.upsertBySpotifyId('sp-host-a', 'Host A')
    const guestA = await accountRepo.upsertBySpotifyId('sp-guest-a', 'Guest A')
    const hostB = await accountRepo.upsertBySpotifyId('sp-host-b', 'Host B')
    const stranger = await accountRepo.upsertBySpotifyId('sp-stranger', 'Stranger')

    const roomA = await roomRepo.create({
      id: 'room-pg-a',
      ownerId: hostA.id,
      hostKey: 'hk-pga',
      guestKey: 'gk-pga',
      dj: 'Rusty',
      currentTrack: 'sp-1',
      revision: 1,
    })
    await invitationRepo.recordMembership(roomA.id, hostA.id, 'host')
    const invite = await invitationRepo.createInvitation(roomA.id, 'gk-pga', Date.now() + 3600000)
    await invitationRepo.recordMembership(roomA.id, guestA.id, 'guest', invite.id)

    const roomB = await roomRepo.create({
      id: 'room-pg-b',
      ownerId: hostB.id,
      hostKey: 'hk-pgb',
      guestKey: 'gk-pgb',
      dj: 'Gigi',
      currentTrack: 'sp-2',
      revision: 1,
    })
    await invitationRepo.recordMembership(roomB.id, hostB.id, 'host')

    // Insert messages
    await repo.create(
      makeMessage({
        id: 'msg-pga-1',
        roomId: roomA.id,
        senderId: hostA.id,
        senderName: hostA.name,
        text: 'Room A initial message',
      }),
    )
    await repo.create(
      makeMessage({
        id: 'msg-pga-2',
        roomId: roomA.id,
        senderId: guestA.id,
        senderName: guestA.name,
        text: 'Guest message @Rusty',
        mentions: ['Rusty'],
      }),
    )
    await repo.create(
      makeMessage({
        id: 'msg-pgb-1',
        roomId: roomB.id,
        senderId: hostB.id,
        senderName: hostB.name,
        text: 'Room B message',
      }),
    )

    // Positive authorisation: members read room messages
    const hostARead = await repo.findForMember(roomA.id, hostA.id)
    assert.equal(hostARead.length, 2)
    assert.deepEqual(
      hostARead.map((m) => m.id),
      ['msg-pga-1', 'msg-pga-2'],
    )
    assert.deepEqual(hostARead[1].mentions, ['Rusty'])

    const guestARead = await repo.findForMember(roomA.id, guestA.id)
    assert.equal(guestARead.length, 2)
    await invitationRepo.revokeByRoom(roomA.id)
    await assert.rejects(repo.findForMember(roomA.id, guestA.id), { statusCode: 403 })

    // Negative authorisation: stranger read rejected
    await assert.rejects(
      async () => {
        await repo.findForMember(roomA.id, stranger.id)
      },
      (err: Error & { statusCode?: number }) =>
        err.statusCode === 403 || /rejected/i.test(err.message),
      'Stranger read must be rejected with 403',
    )

    // Scope-leak: cross-room read rejected
    await assert.rejects(
      async () => {
        await repo.findForMember(roomA.id, hostB.id)
      },
      (err: Error & { statusCode?: number }) =>
        err.statusCode === 403 || /rejected/i.test(err.message),
      'Cross-room read must be rejected for non-member',
    )

    // User can delete own message (soft delete)
    const deleted = await repo.deleteMessage('msg-pga-2', guestA.id)
    assert.equal(deleted, true)
    const afterDelete = await repo.findForMember(roomA.id, hostA.id)
    assert.equal(afterDelete.length, 1)
    assert.equal(afterDelete[0].id, 'msg-pga-1')

    // Soft-delete invariant: message row still exists in DB with non-null deleted_at
    const dbRow = await testDb('chat_messages').where({ id: 'msg-pga-2' }).first()
    assert.ok(dbRow, 'message row must still exist in database after soft delete')
    assert.ok(dbRow.deleted_at, 'deleted_at must be populated after soft delete')
    assert.equal(
      await repo.findById('msg-pga-2'),
      null,
      'findById without includeDeleted returns null in PG',
    )
    assert.ok(!(await repo.findByRoom(roomA.id)).some((m) => m.id === 'msg-pga-2'))

    // Guard against resurrection in PostgreSQL: inserting with soft-deleted ID does not un-delete or mutate
    await repo.create(
      makeMessage({
        id: 'msg-pga-2',
        roomId: roomA.id,
        senderId: guestA.id,
        text: 'Trying to resurrect msg-pga-2 in PG',
      }),
    )
    assert.equal(
      await repo.findById('msg-pga-2'),
      null,
      'resurrected message must remain omitted from findById in PG',
    )
    assert.ok(
      !(await repo.findByRoom(roomA.id)).some((m) => m.id === 'msg-pga-2'),
      'resurrected message must not appear in room messages in PG',
    )
    const dbRowAfterResurrect = await testDb('chat_messages').where({ id: 'msg-pga-2' }).first()
    assert.ok(
      dbRowAfterResurrect.deleted_at,
      'deleted_at must remain set after resurrection attempt in PG',
    )
    assert.notEqual(
      dbRowAfterResurrect.text,
      'Trying to resurrect msg-pga-2 in PG',
      'text must not be mutated on soft-deleted row',
    )

    // Deleting another user's message is rejected
    await assert.rejects(
      async () => {
        await repo.deleteMessage('msg-pga-1', guestA.id)
      },
      (err: Error & { statusCode?: number }) =>
        err.statusCode === 403 || /cannot delete/i.test(err.message),
      'Deleting another user message must be rejected with 403',
    )

    // Closing the room soft-deletes its live messages; every row is kept.
    const storedInA = Number(
      (await testDb('chat_messages').where({ room_id: roomA.id }).count('* as n').first())?.n,
    )
    assert.equal(await repo.deleteByRoom(roomA.id), 1)
    assert.deepEqual(await repo.findForMember(roomA.id, hostA.id), [])
    assert.equal(
      Number(
        (await testDb('chat_messages').where({ room_id: roomA.id }).count('* as n').first())?.n,
      ),
      storedInA,
    )

    // Room-scoped bulk delete by account (#196)
    await repo.create(
      makeMessage({
        id: 'msg-pg-iso-a',
        roomId: roomA.id,
        senderId: hostA.id,
        text: 'PG Message in A',
      }),
    )
    await repo.create(
      makeMessage({
        id: 'msg-pg-iso-b',
        roomId: roomB.id,
        senderId: hostA.id,
        text: 'PG Message in B',
      }),
    )
    assert.equal(await repo.deleteByAccountInRoom(roomA.id, hostA.id), 1)
    assert.deepEqual(await repo.findForMember(roomA.id, hostA.id), [])
    const roomBMessages = await repo.findByRoom(roomB.id)
    assert.ok(roomBMessages.some((m) => m.id === 'msg-pg-iso-b'))

    // Room B messages intact
    assert.ok((await repo.findForMember(roomB.id, hostB.id)).length >= 1)

    await t.test('replay returns the newest visible messages in chronological order', () =>
      checkReplayWindow(repo, roomA.id, hostA.id),
    )

    // Room cascade: deleting room cascades to chat_messages
    await testDb('rooms').where({ id: roomB.id }).delete()
    assert.equal(
      await testDb('chat_messages')
        .where({ room_id: roomB.id })
        .count('* as count')
        .first()
        .then((r) => Number(r?.count)),
      0,
    )
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})
