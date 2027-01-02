import { startServer } from './server.ts'
import { KnexRoomTrackRepository } from './repositories/room-track-repository.ts'
import { KnexQueueRepository } from './repositories/queue-repository.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import {
  MAX_HTTP_BODY_BYTES,
  djChatResponseSchema,
  type DjChatErrorCode,
  type DjChatMessage,
  type DjChatResponse,
} from '@encore/contracts'
import { createAuth } from './auth.ts'
import { createEncoreServer } from './http.ts'
import { CHAT_PATH, createPartyChat, type DjPipelineSink } from './chat.ts'
import { resetConfigForTesting, setConfigForTesting } from './config/index.ts'
import {
  InMemoryAccountRepository,
  KnexAccountRepository,
} from './repositories/account-repository.ts'
import {
  InMemorySessionRepository,
  KnexSessionRepository,
  hashSessionKey,
} from './repositories/session-repository.ts'
import { InMemoryRoomRepository, KnexRoomRepository } from './repositories/room-repository.ts'
import {
  InMemoryChatMessageRepository,
  KnexChatMessageRepository,
  type ChatMessageRepository,
} from './repositories/chat-message-repository.ts'
import { createDb, createDbConfig, getDb, closeDb } from './db/connection.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type SignedIn = { cookie: string; account: { id: string; name: string } }
type PresenceFrame = Extract<DjChatResponse, { type: 'presence' }>
type ErrorFrame = Extract<DjChatResponse, { type: 'error' }>

type Client = {
  ws: WebSocket
  frames: DjChatResponse[]
  messages: DjChatMessage[]
  closed: Promise<{ code: number; reason: string }>
  waitFor(
    predicate: (frame: DjChatResponse) => boolean,
    timeoutMs?: number,
    sinceIndex?: number,
  ): Promise<DjChatResponse>
  waitForMessage(
    predicate?: (message: DjChatMessage) => boolean,
    timeoutMs?: number,
  ): Promise<DjChatMessage>
  waitForPresence(humans?: number, timeoutMs?: number, sinceIndex?: number): Promise<PresenceFrame>
  waitForError(code: DjChatErrorCode, timeoutMs?: number): Promise<ErrorFrame>
  send(text: string): void
  sendRaw(payload: string | Buffer): void
}

class UpgradeRejected extends Error {
  status: number
  constructor(status: number) {
    super(`upgrade rejected with status ${status}`)
    this.status = status
  }
}

function buildClient(ws: WebSocket): Client {
  const client: Client = {
    ws,
    frames: [],
    messages: [],
    closed: new Promise((resolve) => {
      ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }))
    }),
    waitFor: (predicate, timeoutMs = 3000, sinceIndex = 0) =>
      new Promise<DjChatResponse>((resolve, reject) => {
        const found = () => client.frames.slice(sinceIndex).find(predicate)
        const existing = found()
        if (existing) return resolve(existing)
        const timer = setTimeout(() => {
          ws.off('message', onMessage)
          reject(new Error('timed out waiting for chat frame'))
        }, timeoutMs)
        const onMessage = () => {
          const frame = found()
          if (frame) {
            clearTimeout(timer)
            ws.off('message', onMessage)
            resolve(frame)
          }
        }
        ws.on('message', onMessage)
      }),
    waitForMessage: async (predicate = () => true, timeoutMs = 3000) => {
      const frame = await client.waitFor(
        (candidate) => candidate.type === 'message' && predicate(candidate.message),
        timeoutMs,
      )
      assert.ok(frame.type === 'message')
      return frame.message
    },
    waitForPresence: async (humans, timeoutMs = 3000, sinceIndex = 0) => {
      const frame = await client.waitFor(
        (candidate) =>
          candidate.type === 'presence' && (humans === undefined || candidate.humans === humans),
        timeoutMs,
        sinceIndex,
      )
      assert.ok(frame.type === 'presence')
      return frame
    },
    waitForError: async (code, timeoutMs = 3000) => {
      const frame = await client.waitFor(
        (candidate) => candidate.type === 'error' && candidate.code === code,
        timeoutMs,
      )
      assert.ok(frame.type === 'error')
      return frame
    },
    send: (text) => ws.send(JSON.stringify({ type: 'send', text })),
    sendRaw: (payload) => ws.send(payload),
  }
  ws.on('message', (data) => {
    // Every server frame must satisfy the shared envelope contract; a frame
    // that fails to parse fails the test loudly.
    const frame = djChatResponseSchema.parse(JSON.parse(String(data)))
    client.frames.push(frame)
    if (frame.type === 'message') client.messages.push(frame.message)
  })
  return client
}

function openChat(
  port: number,
  roomId: string | null,
  cookie?: string,
  origin?: string,
  path = CHAT_PATH,
): Promise<Client> {
  return new Promise((resolve, reject) => {
    const query = roomId === null ? '' : `?room=${encodeURIComponent(roomId)}`
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}${query}`, {
      headers: cookie ? { cookie } : undefined,
      origin,
    })
    ws.on('open', () => resolve(buildClient(ws)))
    ws.on('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 0
      ws.terminate()
      reject(new UpgradeRejected(status))
    })
    ws.on('error', reject)
  })
}

async function expectPolicyClose(client: Client) {
  const outcome = await Promise.race([client.closed, client.waitForMessage()])
  assert.ok('code' in outcome && outcome.code === 1008)
  assert.deepEqual(client.messages, [])
}

async function expectUpgradeStatus(
  port: number,
  roomId: string | null,
  cookie: string | undefined,
  expected: number,
): Promise<void> {
  try {
    const client = await openChat(port, roomId, cookie)
    client.ws.terminate()
    assert.fail('expected the upgrade to be rejected, but the connection opened')
  } catch (err) {
    assert.ok(err instanceof UpgradeRejected, `expected UpgradeRejected, got ${String(err)}`)
    assert.equal(err.status, expected)
  }
}

type HubOptions = {
  presenceGraceMs?: number
  rateLimitPerMinute?: number
  djPipeline?: DjPipelineSink
  chatMessageRepo?: ChatMessageRepository
}

function setupChatHub(options: HubOptions = {}) {
  // Limits come from configuration; each test starts from the defaults.
  setConfigForTesting({
    ...(options.presenceGraceMs === undefined
      ? {}
      : { chat: { presenceGraceMs: options.presenceGraceMs } }),
    ...(options.rateLimitPerMinute === undefined
      ? {}
      : { tiers: { free: { chatRatePerMinute: options.rateLimitPerMinute } } }),
  })
  let now = 1_750_000_000_000
  const clock = () => now
  const accountRepo = new InMemoryAccountRepository()
  const sessionRepo = new InMemorySessionRepository(accountRepo)
  const roomRepo = new InMemoryRoomRepository()
  const invitationRepo = roomRepo.invitations
  const auth = createAuth({
    clientId: 'cid',
    redirectUri: 'http://app.test/api/auth/spotify/callback',
    clock,
    accountRepo,
    sessionRepo,
  })
  const chat = createPartyChat({
    auth,
    roomRepo,
    clock,
    ...(options.djPipeline === undefined ? {} : { djPipeline: options.djPipeline }),
    ...(options.chatMessageRepo === undefined ? {} : { chatMessageRepo: options.chatMessageRepo }),
  })
  return {
    chat,
    accountRepo,
    sessionRepo,
    roomRepo,
    invitationRepo,
    now: () => now,
    advance(ms: number) {
      now += ms
    },
  }
}

type ChatHub = ReturnType<typeof setupChatHub>

async function withChatServer<T>(
  options: HubOptions,
  run: (context: {
    port: number
    hub: ChatHub
    signIn: (name: string) => Promise<SignedIn>
    createRoom: (ownerId: string, memberIds: string[], id?: string) => Promise<string>
  }) => Promise<T>,
): Promise<T> {
  const hub = setupChatHub(options)
  const server = createEncoreServer(async () => Response.json({ ok: true }), {
    onUpgrade: hub.chat.handleUpgrade,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  const signIn = async (name: string): Promise<SignedIn> => {
    const account = await hub.accountRepo.upsertBySpotifyId(`sp-${name}`, name)
    const key = randomBytes(18).toString('base64url')
    await hub.sessionRepo.create(key, {
      accountId: account.id,
      expires: hub.now() + 3_600_000,
      access: 'at-test',
      refresh: 'rt-test',
      tokenExpires: hub.now() + 3_600_000,
    })
    return { cookie: `encore_session=${key}`, account: { id: account.id, name: account.name } }
  }
  const createRoom = async (ownerId: string, memberIds: string[], id?: string) => {
    const guestKey = randomBytes(12).toString('base64url')
    const room = await hub.roomRepo.create({
      ...(id ? { id } : {}),
      ownerId,
      hostKey: randomBytes(12).toString('base64url'),
      guestKey,
      dj: 'Rusty',
      currentTrack: null,
    })
    const invite = await hub.invitationRepo.createInvitation(
      room.id,
      guestKey,
      hub.now() + 1_800_000,
    )
    for (const memberId of memberIds) {
      await hub.invitationRepo.recordMembership(room.id, memberId, 'guest', invite.id)
    }
    return room.id
  }
  try {
    return await run({ port, hub, signIn, createRoom })
  } finally {
    await hub.chat.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('party chat relays human and DJ messages to every member and the DJ pipeline entry point', async () => {
  const delivered: DjChatMessage[] = []
  const djPipeline: DjPipelineSink = {
    onHumanMessage: (message) => {
      delivered.push(message)
    },
  }
  await withChatServer({ djPipeline }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id], 'room-relay')

    const hostClient = await openChat(port, roomId, host.cookie)
    const guestClient = await openChat(port, roomId, guest.cookie)
    try {
      // Both members see the settled presence count on join.
      await hostClient.waitForPresence(1)
      await guestClient.waitForPresence(2)

      // Human-to-human relay: the message reaches every room participant with
      // server-derived sender identity, room binding and parsed mentions.
      hostClient.send('Hey @Rusty play @Gigi next')
      const message = await guestClient.waitForMessage()
      assert.equal(message.roomId, roomId)
      assert.equal(message.sender, 'human')
      assert.equal(message.senderId, host.account.id)
      assert.equal(message.senderName, 'Host')
      assert.equal(message.text, 'Hey @Rusty play @Gigi next')
      assert.deepEqual(message.mentions, ['Rusty', 'Gigi'])
      assert.ok(message.id)
      assert.ok(message.createdAt)
      // The sender receives its own message on the same ordered stream.
      await hostClient.waitForMessage((candidate) => candidate.id === message.id)

      // The DJ pipeline entry point receives the same relayed message (MU2
      // wires the conversational engine onto this hook).
      assert.equal(delivered.length, 1)
      assert.deepEqual(delivered[0], message)

      // DJ relay: the hub entry point broadcasts a DJ-sender message to every
      // human connection in the room.
      const sent = await hub.chat.sendDjMessage(roomId, { text: 'Queueing something loud @Guest' })
      assert.equal(sent, true)
      for (const client of [hostClient, guestClient]) {
        const djMessage = await client.waitForMessage((candidate) => candidate.sender === 'dj')
        assert.equal(djMessage.senderId, 'Rusty')
        assert.equal(djMessage.senderName, 'Rusty')
        assert.equal(djMessage.roomId, roomId)
        assert.equal(djMessage.text, 'Queueing something loud @Guest')
        assert.deepEqual(djMessage.mentions, ['Guest'])
      }

      // DJ relay to an unknown room is refused.
      assert.equal(await hub.chat.sendDjMessage('room-not-here', { text: 'hello' }), false)
    } finally {
      hostClient.ws.terminate()
      guestClient.ws.terminate()
    }
  })
})

test('party chat rejects unauthenticated, unknown-room, closed-room and non-member upgrades', async () => {
  await withChatServer({}, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const stranger = await signIn('Stranger')
    const roomId = await createRoom(host.account.id, [], 'room-gate')

    // Negative authorisation: no session cookie and a bogus cookie are 401.
    await expectUpgradeStatus(port, roomId, undefined, 401)
    await expectUpgradeStatus(port, roomId, 'encore_session=not-a-real-key', 401)
    await assert.rejects(openChat(port, roomId, host.cookie, 'https://other.test'), { status: 403 })

    // Room binding: a missing room parameter is 400; unknown rooms are 404.
    await expectUpgradeStatus(port, null, host.cookie, 400)
    await expectUpgradeStatus(port, 'room-does-not-exist', host.cookie, 404)

    // Membership scope: a signed-in non-member is 403 — session auth alone
    // never grants room access.
    await expectUpgradeStatus(port, roomId, stranger.cookie, 403)

    const closedRoom = await createRoom(host.account.id, [])
    await hub.roomRepo.delete(closedRoom)
    await expectUpgradeStatus(port, closedRoom, host.cookie, 404)

    // Positive control: the member still connects after all rejections.
    const client = await openChat(port, roomId, host.cookie)
    await client.waitForPresence(1)
    client.ws.terminate()
  })
})

test('revoked or expired guests lose live chat and cannot reconnect with a saved room ID', async () => {
  for (const revoke of [true, false]) {
    const chatMessageRepo = new InMemoryChatMessageRepository()
    await withChatServer({ chatMessageRepo }, async ({ port, hub, signIn, createRoom }) => {
      const host = await signIn('Host')
      const guest = await signIn('Guest')
      const id = await createRoom(host.account.id, [guest.account.id])
      const client = await openChat(port, id, guest.cookie)
      await client.waitForPresence(1)
      if (revoke) await hub.invitationRepo.revokeByRoom(id)
      else hub.advance(1_800_000)
      await expectUpgradeStatus(port, id, guest.cookie, 403)
      client.send('not allowed')
      await hub.chat.sendDjMessage(id, { text: 'current members only' })
      await expectPolicyClose(client)
      assert.deepEqual(
        (await chatMessageRepo.findByRoom(id)).map((m) => m.sender),
        ['dj'],
      )
    })
  }
})

test('a previous connection cannot inherit a replacement invitation or survive logout', async () => {
  await withChatServer({}, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const id = await createRoom(host.account.id, [guest.account.id])
    const original = await openChat(port, id, guest.cookie)
    await original.waitForPresence(1)
    await hub.invitationRepo.revokeByRoom(id)
    const fresh = await hub.invitationRepo.createInvitation(id, 'replacement', hub.now() + 60_000)
    await hub.invitationRepo.recordMembership(id, guest.account.id, 'guest', fresh.id)
    await hub.chat.sendDjMessage(id, { text: 'fresh admission only' })
    await expectPolicyClose(original)

    const current = await openChat(port, id, guest.cookie)
    await current.waitForPresence(1)
    await hub.sessionRepo.delete(guest.cookie.slice('encore_session='.length))
    await hub.chat.sendDjMessage(id, { text: 'signed in only' })
    await expectPolicyClose(current)
  })
})

test('chat checks admission again when delayed history is ready for replay', async () => {
  let deliver!: (messages: DjChatMessage[]) => void
  const history = new Promise<DjChatMessage[]>((resolve) => {
    deliver = resolve
  })
  const repo = new InMemoryChatMessageRepository()
  repo.findByRoom = () => history
  await withChatServer({ chatMessageRepo: repo }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id])
    const client = await openChat(port, roomId, guest.cookie)
    await client.waitForPresence(1)
    await hub.invitationRepo.revokeByRoom(roomId)
    deliver([
      {
        id: 'historic',
        roomId,
        sender: 'dj',
        senderId: 'Rusty',
        senderName: 'Rusty',
        text: 'members only',
        mentions: [],
        createdAt: new Date(hub.now()).toISOString(),
      },
    ])
    await expectPolicyClose(client)
  })
})

test('closed rooms and expired sessions stop live senders', async () => {
  for (const close of [true, false]) {
    await withChatServer({}, async ({ port, hub, signIn, createRoom }) => {
      const host = await signIn('Host')
      const id = await createRoom(host.account.id, [])
      const client = await openChat(port, id, host.cookie)
      await client.waitForPresence(1)
      if (close) await hub.roomRepo.delete(id)
      else hub.advance(3_600_000)
      client.send('no longer authorised')
      await expectPolicyClose(client)
    })
  }
})

test('party chat keeps room channels isolated with no cross-room scope leak', async () => {
  await withChatServer({}, async ({ port, signIn, createRoom }) => {
    const hostA = await signIn('HostA')
    const guestA = await signIn('GuestA')
    const hostB = await signIn('HostB')
    const roomA = await createRoom(hostA.account.id, [guestA.account.id], 'room-a')
    const roomB = await createRoom(hostB.account.id, [], 'room-b')

    const clientA1 = await openChat(port, roomA, hostA.cookie)
    const clientA2 = await openChat(port, roomA, guestA.cookie)
    const clientB = await openChat(port, roomB, hostB.cookie)
    try {
      await clientA2.waitForPresence(2)
      await clientB.waitForPresence(1)

      // Messages in room A never reach the room B connection.
      clientA1.send('room A only chatter')
      await clientA2.waitForMessage()
      await sleep(50)
      assert.equal(
        clientB.frames.filter((frame) => frame.type === 'message').length,
        0,
        'room B must never receive room A messages',
      )

      // Messages in room B never reach the room A connections.
      clientB.send('room B only chatter')
      await sleep(50)
      assert.equal(
        clientA1.frames.filter((frame) => frame.type === 'message').length,
        1,
        'room A must never receive room B messages',
      )
      assert.equal(clientA2.frames.filter((frame) => frame.type === 'message').length, 1)

      // A member of room A cannot attach to room B (cross-room scope leak).
      await expectUpgradeStatus(port, roomB, hostA.cookie, 403)
      await expectUpgradeStatus(port, roomB, guestA.cookie, 403)
    } finally {
      clientA1.ws.terminate()
      clientA2.ws.terminate()
      clientB.ws.terminate()
    }
  })
})

test('party chat enforces per-connection rate limits and rejects abusive frames', async () => {
  await withChatServer({ rateLimitPerMinute: 5 }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id], 'room-rate')

    const hostClient = await openChat(port, roomId, host.cookie)
    const guestClient = await openChat(port, roomId, guest.cookie)
    try {
      await guestClient.waitForPresence(2)

      // Five sends inside the minute bucket all relay.
      for (let i = 1; i <= 5; i++) hostClient.send(`message ${i}`)
      await guestClient.waitForMessage((message) => message.text === 'message 5')
      assert.equal(guestClient.messages.length, 5)

      // The sixth frame trips the limit: an error frame then a policy close.
      hostClient.send('message 6')
      await hostClient.waitForError('rate_limited')
      const closed = await hostClient.closed
      assert.equal(closed.code, 1008)
      assert.equal(closed.reason, 'rate_limited')
      // The abusive connection stops relaying; the other member is unaffected.
      assert.equal(guestClient.messages.length, 5)

      // A fresh connection in a later minute bucket is allowed again.
      hub.advance(60_000)
      const hostClient2 = await openChat(port, roomId, host.cookie)
      try {
        hostClient2.send('after the minute rolled over')
        const relayed = await guestClient.waitForMessage(
          (message) => message.text === 'after the minute rolled over',
        )
        assert.equal(relayed.senderId, host.account.id)
      } finally {
        hostClient2.ws.terminate()
      }
    } finally {
      hostClient.ws.terminate()
      guestClient.ws.terminate()
    }

    // Invalid and binary frames are rejected with honest error frames and the
    // connection stays open; every inbound frame counts against the limit, so
    // abuse cannot probe the schema for free.
    const abuser = await openChat(port, roomId, guest.cookie)
    try {
      abuser.sendRaw('this is not json')
      await abuser.waitForError('invalid_frame')

      abuser.sendRaw(JSON.stringify({ type: 'send' }))
      abuser.sendRaw(JSON.stringify({ type: 'send', text: 'hi', sender: 'dj' }))
      abuser.sendRaw(Buffer.from([0xff, 0xfe, 0xfd]))
      await abuser.waitForError('binary_unsupported')
      assert.equal(abuser.ws.readyState, WebSocket.OPEN)

      // The four frames above plus two more trip the five-frame bucket.
      abuser.sendRaw('still not json')
      abuser.sendRaw('nor this')
      await abuser.waitForError('rate_limited')
      const closed = await abuser.closed
      assert.equal(closed.code, 1008)
    } finally {
      abuser.ws.terminate()
    }
  })
})

test('party chat caps frame payloads at MAX_HTTP_BODY_BYTES', async () => {
  await withChatServer({}, async ({ port, signIn, createRoom }) => {
    const host = await signIn('Host')
    const roomId = await createRoom(host.account.id, [], 'room-cap')
    const client = await openChat(port, roomId, host.cookie)
    await client.waitForPresence()

    // An oversized payload is closed with 1009 (message too big) at the
    // protocol layer, aligned with the HTTP body limit.
    client.sendRaw(JSON.stringify({ type: 'send', text: 'x'.repeat(MAX_HTTP_BODY_BYTES + 1024) }))
    const closed = await client.closed
    assert.equal(closed.code, 1009)

    // A payload within the frame cap but over the message bound is an honest
    // schema error, not a transport close.
    const client2 = await openChat(port, roomId, host.cookie)
    try {
      client2.sendRaw(JSON.stringify({ type: 'send', text: 'x'.repeat(4096) }))
      await client2.waitForError('invalid_frame')
      assert.equal(client2.ws.readyState, WebSocket.OPEN)
    } finally {
      client2.ws.terminate()
    }
  })
})

test('party chat settles presence through the grace window against flapping', async () => {
  await withChatServer({ presenceGraceMs: 250 }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id], 'room-presence')

    const hostClient = await openChat(port, roomId, host.cookie)
    try {
      // Joins settle immediately: the first human sees 1, the second 2.
      await hostClient.waitForPresence(1)
      const guestClient = await openChat(port, roomId, guest.cookie)
      await hostClient.waitForPresence(2)
      assert.equal(hub.chat.humansPresent(roomId), 2)

      // A second connection for the same account never inflates the count.
      const hostSecond = await openChat(port, roomId, host.cookie)
      await hostSecond.waitForPresence(2)
      await sleep(30)
      assert.equal(hub.chat.humansPresent(roomId), 2)
      const presenceFramesBefore = hostClient.frames.filter((f) => f.type === 'presence').length
      hostSecond.ws.terminate()
      await sleep(30)
      // Closing the duplicate connection changes nothing: the account is still
      // connected and no flap is broadcast.
      assert.equal(
        hostClient.frames.filter((f) => f.type === 'presence').length,
        presenceFramesBefore,
      )
      assert.equal(hub.chat.humansPresent(roomId), 2)

      // Flap protection: a disconnect followed by a reconnect inside the grace
      // window never decrements the settled count — no departure frame is
      // broadcast to the remaining member.
      const framesBeforeFlap = hostClient.frames.length
      guestClient.ws.close()
      await sleep(40)
      const guestAgain = await openChat(port, roomId, guest.cookie)
      await guestAgain.waitForPresence(2)
      await sleep(40)
      assert.equal(hub.chat.humansPresent(roomId), 2)
      assert.ok(
        !hostClient.frames
          .slice(framesBeforeFlap)
          .some((frame) => frame.type === 'presence' && frame.humans === 1),
        'a reconnect inside the grace window must not flap the presence count',
      )

      // After the grace window elapses with no reconnect, the departure
      // settles and the remaining member sees the decremented count. The wait
      // only considers frames recorded after the close so the historical
      // humans=1 frame from the initial join cannot satisfy it early.
      const framesBeforeSettle = hostClient.frames.length
      guestAgain.ws.close()
      const settled = await hostClient.waitForPresence(1, 3000, framesBeforeSettle)
      assert.equal(settled.roomId, roomId)
      assert.equal(hub.chat.humansPresent(roomId), 1)
    } finally {
      hostClient.ws.terminate()
    }

    // The last human leaving settles to zero after the grace window.
    await sleep(300)
    assert.equal(hub.chat.humansPresent(roomId), 0)
  })
})

test('party chat disconnects and reconnects cleanly with relay intact', async () => {
  await withChatServer({ presenceGraceMs: 60 }, async ({ port, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id], 'room-reconnect')

    const hostClient = await openChat(port, roomId, host.cookie)
    const guestClient = await openChat(port, roomId, guest.cookie)
    try {
      await guestClient.waitForPresence(2)
      const framesBeforeClose = hostClient.frames.length
      guestClient.ws.close()
      const closed = await guestClient.closed
      assert.ok(
        closed.code === 1000 || closed.code === 1005,
        `client-initiated close must be clean, got ${closed.code}`,
      )

      // Reconnect after the departure settled: presence and relay both work.
      // The waits are scoped to frames recorded after the close so historical
      // frames cannot satisfy them early.
      await sleep(120)
      await hostClient.waitForPresence(1, 3000, framesBeforeClose)
      const framesBeforeRejoin = hostClient.frames.length
      const guestAgain = await openChat(port, roomId, guest.cookie)
      try {
        await hostClient.waitForPresence(2, 3000, framesBeforeRejoin)
        guestAgain.send('I am back @Rusty')
        const relayed = await hostClient.waitForMessage(
          (message) => message.text === 'I am back @Rusty',
        )
        assert.equal(relayed.senderId, guest.account.id)
        assert.deepEqual(relayed.mentions, ['Rusty'])
      } finally {
        guestAgain.ws.terminate()
      }
    } finally {
      hostClient.ws.terminate()
    }
  })
})

test('a delayed DJ reply is not relabelled or saved after a DJ switch', async () => {
  const chatMessageRepo = new InMemoryChatMessageRepository()
  await withChatServer({ chatMessageRepo }, async ({ hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const room = await createRoom(host.account.id, [])
    const late = { dj: 'Rusty', text: 'Old reply' }
    await hub.roomRepo.updateCurrentTrack(room, undefined, 'Gigi', 1)
    assert.equal(await hub.chat.sendDjMessage(room, late), false)
    assert.deepEqual(await chatMessageRepo.findByRoom(room), [])
    assert.equal(await hub.chat.sendDjMessage(room, { dj: 'Gigi', text: 'New reply' }), true)
    assert.deepEqual(
      (await chatMessageRepo.findByRoom(room)).map((msg) => msg.dj),
      ['Gigi'],
    )
  })
})

test('party chat binds to persisted Postgres rooms, memberships and hashed session keys', async () => {
  // Isolated schema (the migrations.test.ts pattern) keeps this suite
  // independent of concurrent migrate.latest() calls and leaves no residue.
  const db = getDb()
  const schemaName = 'chat_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  await testDb.migrate.latest()
  const accountRepo = new KnexAccountRepository(testDb)
  const sessionRepo = new KnexSessionRepository(testDb)
  const roomRepo = new KnexRoomRepository(testDb)
  setConfigForTesting({
    secrets: { openRouterApiKey: 'stub', spotifyClientId: 'stub', spotifyClientSecret: 'stub' },
    dj: { model: 'stub' },
  })
  const originalFetch = globalThis.fetch
  const actions = [
    { type: 'queue_suggestion', title: 'Next', artist: 'Band' },
    { type: 'running_order', tracks: [{ id: 'sp-2' }, { id: 'sp-1' }] },
    { type: 'queue_suggestion', title: 'New', artist: 'Band' },
  ]
  const modelRequests: string[] = []
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://accounts.spotify.com/'))
      return Response.json({ access_token: 'stub' })
    if (String(url).startsWith('https://api.spotify.com/'))
      return Response.json({
        tracks: {
          items: [
            {
              id: 'sp-3',
              uri: 'spotify:track:sp-3',
              name: 'New',
              artists: [{ name: 'Band' }],
              duration_ms: 180000,
            },
          ],
        },
      })
    modelRequests.push(String(init?.body))
    const adaptation = actions.shift()
    return adaptation
      ? Response.json({
          choices: [{ message: { content: JSON.stringify({ reply: 'My pick', adaptation }) } }],
        })
      : new Response(null, { status: 503 })
  }
  const server = await startServer({
    db: testDb,
    host: '127.0.0.1',
    port: 0,
    onClose: async () => {},
  })
  const { port } = server.address() as AddressInfo
  try {
    const host = await accountRepo.upsertBySpotifyId('sp-chat-host', 'Chat Host')
    const stranger = await accountRepo.upsertBySpotifyId('sp-chat-stranger', 'Chat Stranger')
    const hostKey = randomBytes(18).toString('base64url')
    const strangerKey = randomBytes(18).toString('base64url')
    const now = Date.now()
    await sessionRepo.create(hostKey, {
      accountId: host.id,
      expires: now + 3_600_000,
      access: 'at-chat',
      refresh: 'rt-chat',
      tokenExpires: now + 3_600_000,
    })
    await sessionRepo.create(strangerKey, {
      accountId: stranger.id,
      expires: now + 3_600_000,
      access: 'at-chat',
      refresh: 'rt-chat',
      tokenExpires: now + 3_600_000,
    })

    // The persisted session row stores only the SHA-256 digest of the key.
    const sessionRow = await testDb('sessions')
      .where({ key: hashSessionKey(hostKey) })
      .first()
    assert.ok(sessionRow, 'the session must be stored under its hashed key')
    const rawRow = await testDb('sessions').where({ key: hostKey }).first()
    assert.equal(rawRow, undefined, 'the raw session key must never be persisted')

    const room = await roomRepo.create({
      id: 'room-pg-chat',
      ownerId: host.id,
      hostKey: 'hk-chat',
      guestKey: 'gk-chat',
      dj: 'Rusty',
      currentTrack: 'sp-1',
      revision: 1,
    })
    // Positive authorisation against persisted rooms and memberships.
    const hostClient = await openChat(port, room.id, `encore_session=${hostKey}`)
    await hostClient.waitForPresence(1)
    const tracks = new KnexRoomTrackRepository(testDb)
    await new KnexChatMessageRepository(testDb).create({
      id: 'luna-only',
      roomId: room.id,
      dj: 'Gigi',
      sender: 'human',
      senderId: host.id,
      senderName: host.name,
      text: 'Gigi conversation only',
      mentions: [],
      createdAt: new Date(now).toISOString(),
    })
    await tracks.upsert(
      room.id,
      {
        id: 'sp-other',
        title: 'Gigi only',
        artist: 'Band',
        provider: 'spotify',
        uri: 'spotify:track:sp-other',
      },
      'request',
      host.id,
    )
    await new KnexQueueRepository(testDb).addTrack(room.id, 'sp-other', host.id, undefined, 'Gigi')
    for (const [id, title] of [
      ['sp-1', 'First'],
      ['sp-2', 'Next'],
    ]) {
      await tracks.upsert(
        room.id,
        { id, title, artist: 'Band', provider: 'spotify', uri: 'spotify:track:' + id },
        'host',
        host.id,
      )
    }
    const seen = new Set<string>()
    // The last round has the model down: the fallback offers only Rusty's own
    // queue (empty here), never songs the room played before, so no card.
    for (const expected of [['sp-2'], ['sp-2', 'sp-1'], ['sp-3'], null]) {
      hostClient.send('@Rusty suggest a song')
      const reply = await hostClient.waitForMessage((m) => m.sender === 'dj' && !seen.has(m.id))
      seen.add(reply.id)
      const card = reply.actionCard
      if (expected === null) {
        assert.equal(card, undefined, reply.text)
        continue
      }
      assert.ok(card, reply.text)
      const suggestions = card.type === 'running_order' ? card.tracks : [card.track]
      assert.deepEqual(
        suggestions.map((t) => t.id),
        expected,
      )
      for (const track of suggestions)
        for (const field of ['source', 'addedBy', 'createdAt']) assert.ok(!(field in track))
    }
    const echoed = await hostClient.waitForMessage((m) => m.sender === 'human')
    assert.equal(modelRequests.length, 4)
    assert.doesNotMatch(modelRequests.join(' '), /Gigi conversation only/)
    assert.equal(echoed.roomId, room.id)
    assert.equal(echoed.senderName, 'Chat Host')
    hostClient.ws.terminate()

    // Negative authorisation: a signed-in non-member is rejected against the
    // persisted membership set; no session is 401.
    await expectUpgradeStatus(port, room.id, `encore_session=${strangerKey}`, 403)
    await expectUpgradeStatus(port, room.id, undefined, 401)
  } finally {
    globalThis.fetch = originalFetch
    resetConfigForTesting()
    await server.stop()
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})

test('party chat persists messages and replays history within retention on reconnect', async () => {
  const chatMessageRepo = new InMemoryChatMessageRepository()
  await withChatServer({ chatMessageRepo }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const guest = await signIn('Guest')
    const roomId = await createRoom(host.account.id, [guest.account.id], 'room-persist-replay')

    // Seed an expired message older than retention
    const expiredCutoff = hub.now() - 25 * 60 * 60 * 1000
    await chatMessageRepo.create({
      id: 'msg-ancient',
      roomId,
      sender: 'human',
      senderId: host.account.id,
      senderName: host.account.name,
      text: 'Ancient message older than retention',
      mentions: [],
      createdAt: new Date(expiredCutoff).toISOString(),
    })

    const hostClient = await openChat(port, roomId, host.cookie)
    const guestClient = await openChat(port, roomId, guest.cookie)
    try {
      await guestClient.waitForPresence(2)

      // Host sends a message within retention
      hostClient.send('First live message @Rusty')
      const msg1 = await guestClient.waitForMessage((m) => m.text === 'First live message @Rusty')
      assert.equal(msg1.senderId, host.account.id)

      // DJ sends a message
      await hub.chat.sendDjMessage(roomId, { text: 'DJ replying live' })
      const msg2 = await guestClient.waitForMessage((m) => m.text === 'DJ replying live')
      assert.equal(msg2.sender, 'dj')

      // Verify messages are persisted in repo
      const stored = await chatMessageRepo.findByRoom(roomId)
      assert.ok(stored.some((m) => m.id === msg1.id))
      assert.ok(stored.some((m) => m.id === msg2.id))

      // Guest disconnects
      guestClient.ws.close()
      await guestClient.closed

      // Guest reconnects
      const guestReconnected = await openChat(port, roomId, guest.cookie)
      try {
        await guestReconnected.waitForPresence(2)

        // The reconnected guest receives replayed history of messages within retention
        const replayed1 = await guestReconnected.waitForMessage((m) => m.id === msg1.id)
        assert.equal(replayed1.text, 'First live message @Rusty')
        const replayed2 = await guestReconnected.waitForMessage((m) => m.id === msg2.id)
        assert.equal(replayed2.text, 'DJ replying live')

        // Ancient message older than retention is NOT replayed
        assert.ok(!guestReconnected.messages.some((m) => m.id === 'msg-ancient'))
      } finally {
        guestReconnected.ws.terminate()
      }
    } finally {
      hostClient.ws.terminate()
    }
  })
})

test('party chat sends and relays DJ messages with action cards', async () => {
  const chatMessageRepo = new InMemoryChatMessageRepository()
  await withChatServer({ chatMessageRepo }, async ({ port, hub, signIn, createRoom }) => {
    const host = await signIn('Host')
    const roomId = await createRoom(host.account.id, [], 'room-dj-card')

    const hostClient = await openChat(port, roomId, host.cookie)
    try {
      await hostClient.waitForPresence(1)

      const sent = await hub.chat.sendDjMessage(roomId, {
        text: 'How about Daft Punk?',
        actionCard: {
          type: 'queue_suggestion',
          track: {
            id: 'sp-daft-1',
            provider: 'spotify',
            uri: 'spotify:track:sp-daft-1',
            title: 'Around the World',
            artist: 'Daft Punk',
          },
          reason: 'Classic groove',
        },
      })
      assert.equal(sent, true)

      const received = await hostClient.waitForMessage((m) => m.sender === 'dj')
      assert.equal(received.text, 'How about Daft Punk?')
      assert.ok(received.actionCard)
      assert.equal(received.actionCard.type, 'queue_suggestion')
      if (received.actionCard.type === 'queue_suggestion') {
        assert.equal(received.actionCard.track.id, 'sp-daft-1')
      }

      // Action card persisted in repo
      const stored = await chatMessageRepo.findByRoom(roomId)
      const djMsg = stored.find((m) => m.sender === 'dj')
      assert.ok(djMsg?.actionCard)
      const invalid = { ...received.actionCard, reason: 'x'.repeat(5000) }
      assert.equal(
        await hub.chat.sendDjMessage(roomId, { text: 'Invalid card', actionCard: invalid }),
        true,
      )
      const fallback = await hostClient.waitForMessage(
        (m) => m.sender === 'dj' && m.id !== received.id,
      )
      assert.equal(fallback.actionCard, undefined)
      assert.match(fallback.text, /try/i)
    } finally {
      hostClient.ws.terminate()
    }
  })
})

test('named guests cannot inherit host rights, pre-join messages or a delayed DJ reply', async () => {
  const history = new InMemoryChatMessageRepository()
  const contexts = new Map<string, number | undefined>()
  const pipeline = {
    onHumanMessage(message: DjChatMessage, since?: number) {
      contexts.set(message.text, since)
    },
  }
  await withChatServer(
    { chatMessageRepo: history, djPipeline: pipeline },
    async ({ port, hub, signIn, createRoom }) => {
      const host = await signIn('Host')
      const id = await createRoom(host.account.id, [])
      const other = await createRoom(host.account.id, [])
      const origin = 'http://127.0.0.1:' + port
      const join = async () => {
        const invite = randomBytes(24).toString('base64url')
        await hub.invitationRepo.createInvitation(id, invite, hub.now() + 5000)
        const { createApi } = await import('./api.ts')
        const api = createApi(createAuth({ clientId: 'id', redirectUri: origin }), {
          roomRepo: hub.roomRepo,
          clock: hub.now,
        })
        const res = await api(
          new Request(origin + '/api/guest/join', {
            method: 'POST',
            headers: { origin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ invite, name: 'Lee' }),
          }),
        )
        assert.equal(res.status, 201)
        const { guestId } = (await res.json()) as { guestId: string }
        const cookie = res.headers.get('set-cookie')!.split(';')[0] + '; ' + host.cookie
        const path = '/api/guest/' + guestId + '/chat'
        await assert.rejects(openChat(port, other, cookie, origin, path), { status: 403 })
        await assert.rejects(openChat(port, id, host.cookie, origin, path), { status: 401 })
        return () => openChat(port, id, cookie, origin, path)
      }
      const owner = await openChat(port, id, host.cookie)
      owner.send('Before anyone joined')
      await owner.waitForMessage()
      hub.advance(10)
      const first = await (await join())()
      hub.advance(10)
      first.send('Before the second guest')
      const msg = await owner.waitForMessage((m) => m.text === 'Before the second guest')
      assert.notEqual(msg.senderId, host.account.id)
      assert.match(msg.senderName, /Lee.*Guest/i)
      const since = hub.now() - 1
      hub.advance(10)
      const reconnect = await join()
      const newest = hub.now()
      const second = await reconnect()
      hub.advance(10)
      await hub.chat.sendDjMessage(id, { text: 'Delayed context', contextSince: since })
      await first.waitForMessage((m) => m.text === 'Delayed context')
      owner.send('Everyone can see this')
      await second.waitForMessage((m) => m.text === 'Everyone can see this')
      second.ws.close()
      await second.closed
      const again = await reconnect()
      await again.waitForMessage((m) => m.text === 'Everyone can see this')
      assert.equal(contexts.get('Everyone can see this'), newest + 1)
      assert.equal(contexts.get('Before the second guest'), since - 8)
      for (const client of [second, again])
        assert.deepEqual(
          client.messages.map((m) => m.text),
          ['Everyone can see this'],
        )
      await hub.invitationRepo.revokeByRoom(id)
      again.send('Too late')
      assert.equal((await again.closed).code, 1008)
      assert.ok(!owner.messages.some((m) => m.text === 'Too late'))
    },
  )
})
