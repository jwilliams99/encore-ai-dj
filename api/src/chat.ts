import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import {
  GUEST_ROOM_CHAT_PER_MINUTE,
  MAX_HTTP_BODY_BYTES,
  djChatMessageSchema,
  djChatRequestSchema,
  djChatResponseSchema,
  parseChatMentions,
  type DjChatActionCard,
  type DjChatMessage,
  type DjChatResponse,
} from '@encore/contracts'
import { guestRoute, guestDigest, bindGuest, guestBudget } from './guest.ts'
import { isTrustedOrigin, type createAuth } from './auth.ts'
import { config } from './config/index.ts'
import { entitlementsFor } from './entitlements.ts'
import type { RoomRepository } from './repositories/room-repository.ts'
import { roomAccessId } from './repositories/invitation-repository.ts'
import type { ChatMessageRepository } from './repositories/chat-message-repository.ts'

// MU1: the app's first WebSocket surface — a room-scoped party chat transport.
// Connections authenticate with the canonical session cookie (hashed-key
// lookup), bind to the persisted Phase 3 rooms and memberships, and relay
// human-to-human and DJ messages. Chat persistence and history replay are
// MU1b; the conversational DJ engine wires onto the pipeline entry point in
// MU2; the browser chat pane is MU4.
export const CHAT_PATH = '/api/party/chat'

// DJ pipeline entry point (threat-model item 6 stays relay-only here): MU2
// registers the conversational engine, which receives every relayed human
// message and answers through sendDjMessage.
export type DjPipelineSink = {
  onHumanMessage(message: DjChatMessage, contextSince?: number): void | Promise<void>
}

export type PartyChatOptions = {
  auth: Pick<ReturnType<typeof createAuth>, 'bindSession'>
  roomRepo: RoomRepository
  chatMessageRepo?: ChatMessageRepository
  clock?: () => number
  djPipeline?: DjPipelineSink
}

// announcementId marks a live DJ announcement whose voice clip the host may
// play; it travels on the frame only, so replayed history is never spoken.
type DjReply = {
  contextSince?: number
  dj?: string
  text: string
  actionCard?: DjChatActionCard
  announcementId?: string
}

export type PartyChat = {
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void
  sendDjMessage(roomId: string, input: DjReply): Promise<boolean>
  humansPresent(roomId: string): number
  close(): Promise<void>
}

type Connection = {
  guestSince?: number
  socket: WebSocket
  accountId: string
  roomId: string
  accessId: string
  isActive: () => Promise<boolean>
  // Per-connection minute bucket, mirroring the MU0b player-token pattern.
  bucket: { minute: number; count: number }
  // The account's allowance, resolved once when the connection opens.
  rateLimitPerMinute: number
}

const upgradeReasons: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  500: 'Internal Server Error',
}

export function createPartyChat(options: PartyChatOptions): PartyChat {
  const { auth, roomRepo, chatMessageRepo, djPipeline } = options
  const invitationRepo = roomRepo.invitations
  const clock = options.clock ?? Date.now
  const take = guestBudget(clock)

  // Frame payloads are capped at the canonical HTTP body limit; oversized
  // frames are closed with 1009 at the protocol layer (threat model 6).
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_HTTP_BODY_BYTES })
  const connections = new Map<string, Set<Connection>>()
  // Departures settle only after the grace window: a reconnect inside the
  // window cancels the pending departure, so a brief disconnect never flaps
  // the settled presence count broadcast to the room.
  const pendingDepartures = new Map<string, Map<string, NodeJS.Timeout>>()
  let closed = false

  const accountConnections = (roomId: string, accountId: string) => {
    let count = 0
    for (const connection of connections.get(roomId) ?? []) {
      if (connection.accountId === accountId) count++
    }
    return count
  }

  const humansPresent = (roomId: string) => {
    const humans = new Set<string>()
    for (const connection of connections.get(roomId) ?? []) humans.add(connection.accountId)
    // Humans inside their grace window still count as present.
    for (const accountId of pendingDepartures.get(roomId)?.keys() ?? []) humans.add(accountId)
    return humans.size
  }

  const send = (socket: WebSocket, frame: DjChatResponse) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(djChatResponseSchema.parse(frame)))
    }
  }

  const authorisedRoom = async (connection: Connection) => {
    if (connection.socket.readyState !== WebSocket.OPEN) return null
    try {
      const [active, room] = await Promise.all([
        connection.isActive(),
        roomRepo.findById(connection.roomId),
      ])
      if (
        active &&
        room &&
        (await roomAccessId(room, connection.accountId, invitationRepo, clock())) ===
          connection.accessId
      )
        return room
      connection.socket.close(1008, 'access_ended')
    } catch {
      connection.socket.close(1011, 'access_check_failed')
    }
    return null
  }

  const visible = (connection: Connection, frame: DjChatResponse, dj: string) => {
    if (frame.type !== 'message') return true
    const { message } = frame
    const since = connection.guestSince
    return since === undefined
      ? !message.dj || message.dj === dj
      : message.dj === dj &&
          Date.parse(message.createdAt) >= since &&
          (message.contextSince === undefined || message.contextSince >= since)
  }
  const guestPayload = (frame: DjChatResponse) =>
    JSON.stringify(frame, (key, value) =>
      ['previewUrl', 'contextSince', 'announcementId'].includes(key) ? undefined : value,
    )
  const broadcast = async (roomId: string, frame: DjChatResponse) => {
    const payload = JSON.stringify(djChatResponseSchema.parse(frame))
    await Promise.all(
      Array.from(connections.get(roomId) ?? [], async (connection) => {
        const room = await authorisedRoom(connection)
        if (!room || connection.socket.readyState !== WebSocket.OPEN) return
        if (!visible(connection, frame, room.dj)) return
        connection.socket.send(connection.guestSince === undefined ? payload : guestPayload(frame))
      }),
    )
  }

  const presenceFrame = (roomId: string): DjChatResponse => ({
    type: 'presence',
    roomId,
    humans: humansPresent(roomId),
  })

  // Upgrade rejections answer as plain HTTP before any handshake completes, so
  // clients see honest status codes (401/403/404) rather than a socket drop.
  const reject = (socket: Duplex, status: number) => {
    if (socket.destroyed) return
    socket.write(
      `HTTP/1.1 ${status} ${upgradeReasons[status] ?? 'Error'}\r\nConnection: close\r\n\r\n`,
    )
    socket.destroy()
  }

  const onFrame = async (
    connection: Connection,
    senderName: string,
    data: Buffer,
    isBinary: boolean,
  ) => {
    // Per-connection rate limit: every inbound frame counts, including
    // invalid ones, so abuse cannot probe the schema for free.
    const minute = Math.floor(clock() / 60000)
    const count = connection.bucket.minute === minute ? connection.bucket.count + 1 : 1
    connection.bucket = { minute, count }
    if (
      count > connection.rateLimitPerMinute ||
      (connection.guestSince !== undefined &&
        (!take('sender:' + connection.accountId, connection.rateLimitPerMinute) ||
          !take('room:' + connection.roomId, GUEST_ROOM_CHAT_PER_MINUTE)))
    ) {
      send(connection.socket, {
        type: 'error',
        code: 'rate_limited',
        message: 'Too many chat frames; slow down',
      })
      connection.socket.close(1008, 'rate_limited')
      return
    }
    if (isBinary) {
      send(connection.socket, {
        type: 'error',
        code: 'binary_unsupported',
        message: 'Chat frames must be JSON text',
      })
      return
    }
    let parsed: unknown = null
    try {
      parsed = JSON.parse(data.toString('utf8'))
    } catch {
      parsed = null
    }
    const frame = parsed === null ? null : djChatRequestSchema.safeParse(parsed)
    if (!frame || !frame.success) {
      send(connection.socket, {
        type: 'error',
        code: 'invalid_frame',
        message: 'Chat frames must be a bounded send frame',
      })
      return
    }
    const room = await authorisedRoom(connection)
    if (!room) return
    const message = djChatMessageSchema.parse({
      id: randomBytes(16).toString('base64url'),
      roomId: connection.roomId,
      sender: 'human',
      // Sender identity is server-derived from the session, never
      // client-asserted (threat model 5).
      senderId: connection.accountId,
      senderName,
      text: frame.data.text,
      mentions: parseChatMentions(frame.data.text),
      dj: room.dj,
      createdAt: new Date(clock()).toISOString(),
    })
    if (chatMessageRepo) {
      try {
        await chatMessageRepo.create(message)
      } catch (err) {
        console.error('Encore: failed to persist chat message:', err)
      }
    }
    await broadcast(connection.roomId, { type: 'message', message })
    if (djPipeline) {
      // DJ pipeline entry point: delivery failures are isolated from the
      // human-to-human relay.
      try {
        const latest = await roomRepo.guests.latest(room.id, clock())
        // A timestamp tie cannot establish that a message followed admission.
        const since =
          latest === null ? connection.guestSince : Math.max(latest + 1, connection.guestSince ?? 0)
        if (since !== undefined && Date.parse(message.createdAt) < since) return
        if (connection.guestSince !== undefined && !(await authorisedRoom(connection))) return
        await djPipeline.onHumanMessage(message, since)
      } catch (err) {
        console.error('Encore: DJ pipeline delivery failed:', err)
      }
    }
  }

  const detach = (connection: Connection) => {
    if (closed) return
    const room = connections.get(connection.roomId)
    if (room) {
      room.delete(connection)
      if (room.size === 0) connections.delete(connection.roomId)
    }
    // The account is still connected elsewhere (another tab): nothing settles.
    if (accountConnections(connection.roomId, connection.accountId) > 0) return
    let departures = pendingDepartures.get(connection.roomId)
    if (!departures) {
      departures = new Map()
      pendingDepartures.set(connection.roomId, departures)
    }
    if (departures.has(connection.accountId)) return
    const settled = departures
    const timer = setTimeout(() => {
      settled.delete(connection.accountId)
      if (settled.size === 0) pendingDepartures.delete(connection.roomId)
      void broadcast(connection.roomId, presenceFrame(connection.roomId))
    }, config().chat.presenceGraceMs)
    settled.set(connection.accountId, timer)
  }

  const attach = (
    socket: WebSocket,
    account: { id: string; name: string },
    roomId: string,
    accessId: string,
    isActive: () => Promise<boolean>,
    rateLimitPerMinute: number,
    guestSince?: number,
  ) => {
    const connection: Connection = {
      socket,
      accountId: account.id,
      guestSince,
      roomId,
      accessId,
      isActive,
      bucket: { minute: -1, count: 0 },
      rateLimitPerMinute,
    }
    let room = connections.get(roomId)
    if (!room) {
      room = new Set()
      connections.set(roomId, room)
    }
    room.add(connection)

    const departures = pendingDepartures.get(roomId)
    const pendingTimer = departures?.get(account.id)
    if (departures && pendingTimer) {
      // Reconnect inside the grace window: cancel the departure; the settled
      // count never dropped, so no flap is broadcast.
      clearTimeout(pendingTimer)
      departures.delete(account.id)
      if (departures.size === 0) pendingDepartures.delete(roomId)
      send(socket, presenceFrame(roomId))
    } else if (accountConnections(roomId, account.id) === 1) {
      // A newly present human settles the count immediately.
      void broadcast(roomId, presenceFrame(roomId))
    } else {
      // An extra connection for an already-present human changes no count;
      // the newcomer still receives the current settled presence.
      send(socket, presenceFrame(roomId))
    }

    socket.on('message', (data, isBinary) => {
      void onFrame(connection, account.name, Buffer.from(data as ArrayBuffer), isBinary)
    })
    socket.on('close', () => detach(connection))
    socket.on('error', () => {
      // Transport errors end the connection; presence settles through detach.
      try {
        socket.terminate()
      } catch {
        // Socket already gone
      }
    })

    // MU1b: Reconnection continuity: replay persisted history within the
    // retention window to the connecting member in chronological order.
    if (chatMessageRepo) {
      void (async () => {
        try {
          const room = await authorisedRoom(connection)
          if (!room) return
          const sinceMs = clock() - config().chat.retentionMs
          const history = await chatMessageRepo.findByRoom(roomId, {
            sinceMs,
            guestSince,
            limit: config().chat.maxMessagesPerRoom,
            dj: room.dj,
          })
          if ((await authorisedRoom(connection))?.dj !== room.dj) return
          for (const msg of history) {
            const frame = { type: 'message' as const, message: msg }
            if (!visible(connection, frame, room.dj)) continue
            if (guestSince === undefined) send(socket, frame)
            else if (socket.readyState === WebSocket.OPEN) socket.send(guestPayload(frame))
          }
        } catch (err) {
          console.error('Encore: failed to replay chat history:', err)
        }
      })()
    }
  }

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    void (async () => {
      try {
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
        const named = guestRoute.exec(url.pathname)
        if (url.pathname !== CHAT_PATH && named?.[2] !== 'chat') return reject(socket, 404)
        // Session authentication reuses the canonical hashed-key lookup: the
        // raw session key exists only in the client cookie and in memory.
        const headers = new Headers()
        if (typeof request.headers.cookie === 'string') {
          headers.set('cookie', request.headers.cookie)
        }
        if (request.headers.origin) headers.set('origin', request.headers.origin)
        const upgrade = new Request(url.href, { headers })
        if (!isTrustedOrigin(upgrade)) return reject(socket, 403)
        if (named) {
          const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
          if (request.headers.origin !== proto + '://' + request.headers.host)
            return reject(socket, 403)
          const id = named[1]
          const digest = guestDigest(upgrade, id)
          const roomId = url.searchParams.get('room')
          const access = await bindGuest(roomRepo, clock, digest, id, roomId)
          if (typeof access === 'number') return reject(socket, access)
          const { guest } = access
          const active = async () =>
            typeof (await bindGuest(roomRepo, clock, digest, id, roomId)) !== 'number'
          const { chatRatePerMinute } = await entitlementsFor(id)
          if (!socket.destroyed)
            wss.handleUpgrade(request, socket, head, (ws) =>
              attach(
                ws,
                guest.account,
                guest.roomId,
                guest.invitationId,
                active,
                chatRatePerMinute,
                guest.joinedAt + 1,
              ),
            )
          return
        }
        const session = await auth.bindSession(upgrade)
        if (!session) return reject(socket, 401)
        const roomId = url.searchParams.get('room')
        if (!roomId) return reject(socket, 400)
        const room = await roomRepo.findById(roomId)
        if (!room) return reject(socket, 404)
        const accessId = await roomAccessId(room, session.account.id, invitationRepo, clock())
        if (!accessId) return reject(socket, 403)
        if (socket.destroyed) return
        const { chatRatePerMinute } = await entitlementsFor(session.account.id)
        wss.handleUpgrade(request, socket, head, (ws) =>
          attach(ws, session.account, room.id, accessId, session.isActive, chatRatePerMinute),
        )
      } catch (err) {
        console.error('Encore: party chat upgrade failed:', err)
        reject(socket, 500)
      }
    })()
  }

  // DJ relay entry point: MU2's conversational engine answers through here.
  // Unknown or closed rooms and out-of-contract text are refused honestly.
  const sendDjMessage = async (roomId: string, input: DjReply): Promise<boolean> => {
    const room = await roomRepo.findById(roomId)
    if (!room || (input.dj !== undefined && input.dj !== room.dj)) return false
    const parsed = djChatMessageSchema.safeParse({
      id: randomBytes(16).toString('base64url'),
      roomId,
      sender: 'dj',
      senderId: room.dj,
      senderName: room.dj,
      text: input.text,
      mentions: parseChatMentions(input.text),
      actionCard: input.actionCard,
      ...(input.contextSince === undefined ? {} : { contextSince: input.contextSince }),
      dj: room.dj,
      createdAt: new Date(clock()).toISOString(),
    })
    if (!parsed.success) {
      const fallback = 'I couldn’t send that suggestion. Please try another title and artist.'
      if (!input.actionCard && input.text === fallback) return false
      return sendDjMessage(roomId, { dj: room.dj, text: fallback })
    }
    if (chatMessageRepo) {
      try {
        await chatMessageRepo.create(parsed.data)
      } catch (err) {
        console.error('Encore: failed to persist DJ chat message:', err)
      }
    }
    await broadcast(roomId, {
      type: 'message',
      message: parsed.data,
      ...(input.announcementId ? { announcementId: input.announcementId } : {}),
    })
    return true
  }

  const close = async () => {
    closed = true
    for (const departures of pendingDepartures.values()) {
      for (const timer of departures.values()) clearTimeout(timer)
    }
    pendingDepartures.clear()
    for (const room of connections.values()) {
      for (const connection of room) {
        try {
          connection.socket.close(1001, 'server shutting down')
        } catch {
          // Socket already gone
        }
      }
    }
    connections.clear()
    await new Promise<void>((resolveClose) => wss.close(() => resolveClose()))
  }

  return { handleUpgrade, sendDjMessage, humansPresent, close }
}
