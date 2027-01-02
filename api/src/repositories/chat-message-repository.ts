import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted, softDelete } from './live.ts'
import {
  djChatActionCardSchema,
  type DjChatActionCard,
  type RoomTrack,
  type DjChatMessage,
  MAX_CHAT_MESSAGES_PER_ROOM,
} from '@encore/contracts'
import { KnexRoomRepository, type RoomRepository } from './room-repository.ts'
import { roomAccessId, type InvitationRepository } from './invitation-repository.ts'

type ChatReadOptions = {
  guestSince?: number
  sinceMs?: number
  limit?: number
  dj?: string
  window?: 'latest' | 'oldest'
}
type MemberReadOptions = ChatReadOptions & { now?: number }

async function requireMember(
  rooms: RoomRepository | undefined,
  invitations: InvitationRepository | undefined,
  roomId: string,
  accountId: string,
  now = Date.now(),
) {
  const room = await rooms?.findById(roomId)
  if (!room || !(await roomAccessId(room, accountId, invitations, now))) {
    throw Object.assign(new Error('Non-member chat read rejected'), { statusCode: 403 })
  }
}

export type ChatMessageRecord = DjChatMessage & {
  deletedAt?: string | null
}

export interface ChatMessageRepository {
  create(message: DjChatMessage): Promise<DjChatMessage>
  findByRoom(roomId: string, options?: ChatReadOptions): Promise<DjChatMessage[]>
  findForMember(
    roomId: string,
    accountId: string,
    options?: MemberReadOptions,
  ): Promise<DjChatMessage[]>
  findById(id: string, includeDeleted?: boolean): Promise<DjChatMessage | null>
  /**
   * Stub for future message edit functionality.
   * Invariant: Must reject or refuse mutation if the message has been soft-deleted (deleted_at IS NOT NULL).
   * No HTTP route exists yet in MU1b.
   */
  updateMessage?(messageId: string, accountId: string, text: string): Promise<DjChatMessage | null>
  deleteMessage(messageId: string, accountId: string): Promise<boolean>
  deleteByRoom(roomId: string): Promise<number>
  deleteByAccountInRoom(roomId: string, accountId: string): Promise<number>
  deleteByAccount(accountId: string): Promise<number>
  deleteOlderThan(cutoffMs: number): Promise<number>
}

// Redact secrets and tokens so no credential or token persists in message text
// (threat model item 4 / privacy invariant).
export function redactSecrets(text: string): string {
  let cleaned = text
  // Bearer tokens
  cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
  // Spotify access tokens (BQ...)
  cleaned = cleaned.replace(/BQ[A-Za-z0-9_-]{30,}/g, '[REDACTED]')
  // Anthropic / OpenAI / GitHub tokens
  cleaned = cleaned.replace(/(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})/g, '[REDACTED]')
  // Private key blocks
  cleaned = cleaned.replace(
    /-----BEGIN [A-Z ]+ PRIVATE KEY-----[\s\S]+?-----END [A-Z ]+ PRIVATE KEY-----/g,
    '[REDACTED]',
  )
  return cleaned
}

// Only retain fields used by a replayed song button. A click still goes
// through the usual catalogue and room checks for the named guest.
function songOffer(sender: unknown, value: unknown): DjChatActionCard | undefined {
  if (sender !== 'dj' || value == null) return
  const card = djChatActionCardSchema.safeParse(value)
  if (!card.success) return
  const track = ({ id, provider, uri, title, artist }: RoomTrack) => ({
    id,
    provider,
    uri,
    title,
    artist,
  })
  const offer = card.data
  if (offer.type === 'queue_suggestion') return { type: offer.type, track: track(offer.track) }
  if (offer.type === 'running_order') return { type: offer.type, tracks: offer.tracks.map(track) }
}

function mapChatMessageRow(row: Record<string, unknown>): DjChatMessage {
  const actionCard = songOffer(row.sender, row.song_offer)
  let mentions: string[] = []
  if (Array.isArray(row.mentions)) {
    mentions = row.mentions as string[]
  } else if (typeof row.mentions === 'string') {
    try {
      mentions = JSON.parse(row.mentions) as string[]
    } catch {
      mentions = []
    }
  }
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    sender: row.sender as 'human' | 'dj',
    senderId: String(row.sender_id),
    senderName: String(row.sender_name),
    text: String(row.text),
    mentions,
    ...(actionCard ? { actionCard } : {}),
    ...(row.context_since != null ? { contextSince: Number(row.context_since) } : {}),
    ...(row.dj ? { dj: String(row.dj) } : {}),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  }
}

export class KnexChatMessageRepository implements ChatMessageRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async create(message: DjChatMessage): Promise<DjChatMessage> {
    const id = message.id || randomBytes(16).toString('base64url')
    const existing = await withDeleted(this.db, 'chat_messages').where({ id }).first()
    if (existing && existing.deleted_at) {
      // Do not mutate or resurrect soft-deleted message
      return mapChatMessageRow(existing)
    }
    const sanitizedText = redactSecrets(message.text)
    const [row] = await withDeleted(this.db, 'chat_messages')
      .insert({
        id,
        room_id: message.roomId,
        sender: message.sender,
        sender_id: message.senderId,
        sender_name: message.senderName,
        text: sanitizedText,
        mentions: JSON.stringify(message.mentions || []),
        dj: message.dj ?? null,
        context_since: message.contextSince ?? null,
        song_offer: songOffer(message.sender, message.actionCard) ?? null,
        created_at: message.createdAt ? new Date(message.createdAt) : this.db.fn.now(),
      })
      .onConflict('id')
      .merge(['text', 'mentions'])
      .whereNull('chat_messages.deleted_at')
      .returning('*')
    return mapChatMessageRow(row ?? existing)
  }

  async findByRoom(roomId: string, options?: ChatReadOptions): Promise<DjChatMessage[]> {
    const order = options?.window === 'oldest' ? 'asc' : 'desc'
    let query = live(this.db, 'chat_messages')
      .where({ room_id: roomId })
      .orderBy('created_at', order)
      .orderBy('id', order)

    if (options?.sinceMs !== undefined) {
      query = query.andWhere('created_at', '>=', new Date(options.sinceMs))
    }
    const since = options?.guestSince
    if (since !== undefined) {
      query = query
        .andWhere({ dj: options?.dj })
        .andWhere('created_at', '>=', new Date(since))
        .andWhere((b) => b.whereNull('context_since').orWhere('context_since', '>=', since))
    } else if (options?.dj !== undefined) {
      query = query.andWhere((b) => b.where({ dj: options.dj }).orWhereNull('dj'))
    }
    const rows = await query.limit(options?.limit ?? MAX_CHAT_MESSAGES_PER_ROOM)
    if (order === 'desc') rows.reverse()
    return rows.map(mapChatMessageRow)
  }

  async findForMember(
    roomId: string,
    accountId: string,
    options?: MemberReadOptions,
  ): Promise<DjChatMessage[]> {
    const rooms = new KnexRoomRepository(this.db)
    await requireMember(rooms, rooms.invitations, roomId, accountId, options?.now)
    return this.findByRoom(roomId, options)
  }

  async findById(id: string, includeDeleted = false): Promise<DjChatMessage | null> {
    const rows = includeDeleted
      ? withDeleted(this.db, 'chat_messages')
      : live(this.db, 'chat_messages')
    const row = await rows.where({ id }).first()
    return row ? mapChatMessageRow(row) : null
  }

  async updateMessage(
    _messageId: string,
    _accountId: string,
    _text: string,
  ): Promise<DjChatMessage | null> {
    // Future edit route implementation invariant: refuse mutation if soft-deleted
    throw new Error('Message edit is not implemented in MU1b')
  }

  async deleteMessage(messageId: string, accountId: string): Promise<boolean> {
    const row = await withDeleted(this.db, 'chat_messages').where({ id: messageId }).first()
    if (!row) return false
    if (row.sender !== 'human' || String(row.sender_id) !== accountId) {
      const err = new Error('Cannot delete another user message')
      ;(err as Error & { statusCode: number }).statusCode = 403
      throw err
    }
    await softDelete(this.db, 'chat_messages', (q) => q.where({ id: messageId }))
    return true
  }

  // Every chat delete is a soft delete: messages are kept for analysis.
  async deleteByRoom(roomId: string): Promise<number> {
    return live(this.db, 'chat_messages')
      .where({ room_id: roomId })
      .update({ deleted_at: this.db.fn.now() })
  }

  async deleteByAccountInRoom(roomId: string, accountId: string): Promise<number> {
    return live(this.db, 'chat_messages')
      .where({ room_id: roomId, sender: 'human', sender_id: accountId })
      .update({ deleted_at: this.db.fn.now() })
  }

  async deleteByAccount(accountId: string): Promise<number> {
    return live(this.db, 'chat_messages')
      .where({ sender: 'human', sender_id: accountId })
      .update({ deleted_at: this.db.fn.now() })
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    return live(this.db, 'chat_messages')
      .where('created_at', '<', new Date(cutoffMs))
      .update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryChatMessageRepository implements ChatMessageRepository {
  private messages: (DjChatMessage & { deletedAt?: string | null })[] = []
  private readonly roomRepo?: RoomRepository
  private readonly invitationRepo?: InvitationRepository

  constructor(roomRepo?: RoomRepository, invitationRepo?: InvitationRepository) {
    this.roomRepo = roomRepo
    this.invitationRepo = invitationRepo
  }

  async create(message: DjChatMessage): Promise<DjChatMessage> {
    const record = {
      ...message,
      id: message.id || randomBytes(16).toString('base64url'),
      text: redactSecrets(message.text),
      mentions: message.mentions ? [...message.mentions] : [],
      createdAt: message.createdAt || new Date().toISOString(),
      deletedAt: null,
    }
    const idx = this.messages.findIndex((m) => m.id === record.id)
    if (idx >= 0) {
      if (this.messages[idx].deletedAt) {
        // Do not mutate or resurrect soft-deleted messages
        const { deletedAt: _, ...rest } = this.messages[idx]
        return { ...rest, mentions: [...rest.mentions] }
      }
      this.messages[idx] = {
        ...this.messages[idx],
        text: record.text,
        mentions: record.mentions,
      }
      const { deletedAt: _, ...rest } = this.messages[idx]
      return { ...rest, mentions: [...rest.mentions] }
    } else {
      this.messages.push(record)
    }
    const { deletedAt: _, ...rest } = record
    return { ...rest, mentions: [...rest.mentions] }
  }

  async findByRoom(roomId: string, options?: ChatReadOptions): Promise<DjChatMessage[]> {
    const sinceMs = options?.sinceMs
    const limit = options?.limit ?? MAX_CHAT_MESSAGES_PER_ROOM
    const dj = options?.dj
    if (limit <= 0) return []

    const visible = this.messages
      .filter(
        (m) =>
          m.roomId === roomId &&
          !m.deletedAt &&
          (options?.guestSince === undefined ||
            (m.dj === dj &&
              Date.parse(m.createdAt) >= options.guestSince &&
              (m.contextSince === undefined || m.contextSince >= options.guestSince))) &&
          (sinceMs === undefined || Date.parse(m.createdAt) >= sinceMs) &&
          (dj === undefined || m.dj === undefined || m.dj === null || m.dj === dj),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    const page = options?.window === 'oldest' ? visible.slice(0, limit) : visible.slice(-limit)
    return page.map((m) => {
      const { deletedAt: _, ...rest } = m
      return { ...rest, mentions: [...rest.mentions] }
    })
  }

  async findForMember(
    roomId: string,
    accountId: string,
    options?: MemberReadOptions,
  ): Promise<DjChatMessage[]> {
    await requireMember(this.roomRepo, this.invitationRepo, roomId, accountId, options?.now)
    return this.findByRoom(roomId, options)
  }

  async findById(id: string, includeDeleted = false): Promise<DjChatMessage | null> {
    const msg = this.messages.find((m) => m.id === id && (includeDeleted || !m.deletedAt))
    if (!msg) return null
    const { deletedAt: _, ...rest } = msg
    return { ...rest, mentions: [...rest.mentions] }
  }

  async updateMessage(
    _messageId: string,
    _accountId: string,
    _text: string,
  ): Promise<DjChatMessage | null> {
    // Future edit route implementation invariant: refuse mutation if soft-deleted
    throw new Error('Message edit is not implemented in MU1b')
  }

  async deleteMessage(messageId: string, accountId: string): Promise<boolean> {
    const msg = this.messages.find((m) => m.id === messageId)
    if (!msg) return false
    if (msg.sender !== 'human' || msg.senderId !== accountId) {
      const err = new Error('Cannot delete another user message')
      ;(err as Error & { statusCode: number }).statusCode = 403
      throw err
    }
    msg.deletedAt = new Date().toISOString()
    return true
  }

  async deleteByRoom(roomId: string): Promise<number> {
    const before = this.messages.length
    this.messages = this.messages.filter((m) => m.roomId !== roomId)
    return before - this.messages.length
  }

  async deleteByAccountInRoom(roomId: string, accountId: string): Promise<number> {
    let count = 0
    const nowIso = new Date().toISOString()
    for (const m of this.messages) {
      if (m.roomId === roomId && m.sender === 'human' && m.senderId === accountId && !m.deletedAt) {
        m.deletedAt = nowIso
        count++
      }
    }
    return count
  }

  async deleteByAccount(accountId: string): Promise<number> {
    let count = 0
    const nowIso = new Date().toISOString()
    for (const m of this.messages) {
      if (m.sender === 'human' && m.senderId === accountId && !m.deletedAt) {
        m.deletedAt = nowIso
        count++
      }
    }
    return count
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    const before = this.messages.length
    this.messages = this.messages.filter((m) => Date.parse(m.createdAt) >= cutoffMs)
    return before - this.messages.length
  }
}
