import {
  KnexGuestSessions,
  InMemoryGuestSessions,
  type GuestSessions,
} from './guest-session-repository.ts'
import { randomBytes } from 'node:crypto'
import { MAX_ACTIVE_ROOMS_PER_OWNER, MAX_TOTAL_ACTIVE_ROOMS } from '@encore/contracts'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'
import { hashSecret } from './crypto.ts'
import {
  InMemoryInvitationRepository,
  KnexInvitationRepository,
  type InvitationRepository,
} from './invitation-repository.ts'

export const hashRoomKey = hashSecret

export type RoomRecord = {
  id: string
  ownerId: string
  hostKey: string
  guestKey: string
  dj: string
  currentTrack: string | null
  revision: number
  createdAt: string
  updatedAt: string
}

export type CreateRoomInput = {
  id?: string
  ownerId: string
  hostKey: string
  guestKey: string
  dj: string
  currentTrack: string | null
  revision?: number
}

export type CreateRoomOptions = {
  reuseLatest?: boolean
  maxPerOwner?: number
  maxTotal?: number
  onArchived?: (roomId: string) => void
}

export interface RoomRepository {
  readonly guests: GuestSessions
  readonly invitations: InvitationRepository
  create(input: CreateRoomInput, options?: CreateRoomOptions): Promise<RoomRecord>
  findById(id: string): Promise<RoomRecord | null>
  findActiveByOwner(ownerId: string): Promise<RoomRecord[]>
  updateCurrentTrack(
    id: string,
    currentTrack: string | undefined,
    dj?: string,
    expectedRevision?: number,
  ): Promise<RoomRecord | null>
  incrementRevision(id: string): Promise<number | null>
  rotateGuestKey(id: string, newGuestKey: string): Promise<void>
  delete(id: string): Promise<boolean>
  countActive(): Promise<number>
}

function mapRoomRow(row: Record<string, unknown>): RoomRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    hostKey: String(row.host_key),
    guestKey: String(row.guest_key),
    dj: String(row.dj),
    currentTrack: row.current_track === null ? null : String(row.current_track),
    revision: Number(row.revision),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }
}

export class KnexRoomRepository implements RoomRepository {
  private readonly db: Knex
  readonly guests: GuestSessions
  readonly invitations: InvitationRepository

  constructor(db: Knex) {
    this.db = db
    this.invitations = new KnexInvitationRepository(db)
    this.guests = new KnexGuestSessions(db)
  }

  async create(input: CreateRoomInput, options: CreateRoomOptions = {}): Promise<RoomRecord> {
    const { maxPerOwner = MAX_ACTIVE_ROOMS_PER_OWNER, maxTotal = MAX_TOTAL_ACTIVE_ROOMS } = options

    const archived: string[] = []
    const created = await this.db.transaction(async (trx) => {
      // Before the first room exists, only the owner's row can serialise opens.
      await trx('accounts').where({ id: input.ownerId }).forUpdate().first('id')
      const ownerRooms = await live(trx, 'rooms')
        .where({ owner_id: input.ownerId })
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .forUpdate()

      if (options.reuseLatest && ownerRooms.length) return mapRoomRow(ownerRooms.at(-1))

      // Evict oldest room(s) if owner quota is exceeded
      if (ownerRooms.length >= maxPerOwner) {
        const toEvictCount = ownerRooms.length - maxPerOwner + 1
        const toEvictIds = ownerRooms.slice(0, toEvictCount).map((r) => r.id)
        archived.push(...toEvictIds)
        // Evicting closes the room: it is archived, never erased.
        await live(trx, 'rooms').whereIn('id', toEvictIds).update({ closed_at: trx.fn.now() })
      }

      // Check global capacity
      const [{ count }] = await live(trx, 'rooms').count()
      if (Number(count) >= maxTotal) {
        const err = new Error('Party limit reached')
        ;(err as Error & { statusCode: number }).statusCode = 429
        throw err
      }

      const id = input.id ?? randomBytes(16).toString('base64url')
      const [row] = await withDeleted(trx, 'rooms')
        .insert({
          id,
          owner_id: input.ownerId,
          host_key: hashRoomKey(input.hostKey),
          guest_key: hashRoomKey(input.guestKey),
          dj: input.dj,
          current_track: input.currentTrack,
          revision: input.revision ?? 1,
        })
        .returning('*')
      await new KnexInvitationRepository(trx).recordMembership(id, input.ownerId, 'host')
      return mapRoomRow(row)
    })
    // A failed quota check rolls back the closures as well as the open.
    for (const id of archived) options.onArchived?.(id)
    return created
  }

  async findById(id: string): Promise<RoomRecord | null> {
    const row = await live(this.db, 'rooms').where({ id }).first()
    return row ? mapRoomRow(row) : null
  }

  async findActiveByOwner(ownerId: string): Promise<RoomRecord[]> {
    const rows = await live(this.db, 'rooms')
      .where({ owner_id: ownerId })
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
    return rows.map(mapRoomRow)
  }

  async updateCurrentTrack(
    id: string,
    currentTrack: string | undefined,
    dj?: string,
    expectedRevision?: number,
  ): Promise<RoomRecord | null> {
    let query = live(this.db, 'rooms').where({ id })
    if (expectedRevision !== undefined) {
      query = query.andWhere({ revision: expectedRevision })
    }
    const updates: Record<string, unknown> = {
      revision: this.db.raw('revision + 1'),
      updated_at: this.db.fn.now(),
    }
    if (currentTrack !== undefined) updates.current_track = currentTrack
    if (dj !== undefined) {
      updates.dj = dj
    }
    const [row] = await query.update(updates).returning('*')
    return row ? mapRoomRow(row) : null
  }

  async incrementRevision(id: string): Promise<number | null> {
    const [row] = await live(this.db, 'rooms')
      .where({ id })
      .update({
        revision: this.db.raw('revision + 1'),
        updated_at: this.db.fn.now(),
      })
      .returning('revision')
    return row ? Number(row.revision) : null
  }

  async rotateGuestKey(id: string, newGuestKey: string): Promise<void> {
    await live(this.db, 'rooms')
      .where({ id })
      .update({
        guest_key: hashRoomKey(newGuestKey),
        updated_at: this.db.fn.now(),
      })
  }

  async delete(id: string): Promise<boolean> {
    // Closing a room archives it: the row and everything linked to it (songs,
    // chat, covers, invitations, playback events) are kept for analysis.
    const count = await live(this.db, 'rooms').where({ id }).update({ closed_at: this.db.fn.now() })
    return count > 0
  }

  async countActive(): Promise<number> {
    const [{ count }] = await live(this.db, 'rooms').count()
    return Number(count)
  }
}

export class InMemoryRoomRepository implements RoomRepository {
  private readonly rooms = new Map<string, RoomRecord>()
  readonly invitations = new InMemoryInvitationRepository((id) => this.rooms.has(id))
  readonly guests = new InMemoryGuestSessions(this.invitations)

  async create(input: CreateRoomInput, options: CreateRoomOptions = {}): Promise<RoomRecord> {
    const { maxPerOwner = MAX_ACTIVE_ROOMS_PER_OWNER, maxTotal = MAX_TOTAL_ACTIVE_ROOMS } = options
    const owned = [...this.rooms.values()].filter((room) => room.ownerId === input.ownerId)
    const latest = owned.at(-1)
    if (options.reuseLatest && latest) return { ...latest }
    const evicted = owned.slice(0, Math.max(0, owned.length - maxPerOwner + 1))
    if (this.rooms.size - evicted.length >= maxTotal) {
      const err = new Error('Party limit reached')
      ;(err as Error & { statusCode: number }).statusCode = 429
      throw err
    }
    for (const room of evicted) {
      this.rooms.delete(room.id)
      options.onArchived?.(room.id)
    }

    const id = input.id ?? randomBytes(16).toString('base64url')
    const nowIso = new Date().toISOString()
    const record: RoomRecord = {
      id,
      ownerId: input.ownerId,
      hostKey: hashRoomKey(input.hostKey),
      guestKey: hashRoomKey(input.guestKey),
      dj: input.dj,
      currentTrack: input.currentTrack,
      revision: input.revision ?? 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    this.rooms.set(id, { ...record })
    await this.invitations.recordMembership(id, input.ownerId, 'host')
    return record
  }

  async findById(id: string): Promise<RoomRecord | null> {
    const r = this.rooms.get(id)
    return r ? { ...r } : null
  }

  async findActiveByOwner(ownerId: string): Promise<RoomRecord[]> {
    return [...this.rooms.values()].filter((r) => r.ownerId === ownerId).map((r) => ({ ...r }))
  }

  async updateCurrentTrack(
    id: string,
    currentTrack: string | undefined,
    dj?: string,
    expectedRevision?: number,
  ): Promise<RoomRecord | null> {
    const r = this.rooms.get(id)
    if (!r) return null
    if (expectedRevision !== undefined && r.revision !== expectedRevision) {
      return null
    }
    if (currentTrack !== undefined) r.currentTrack = currentTrack
    if (dj !== undefined) r.dj = dj
    r.revision += 1
    r.updatedAt = new Date().toISOString()
    return { ...r }
  }

  async incrementRevision(id: string): Promise<number | null> {
    const r = this.rooms.get(id)
    if (!r) return null
    r.revision += 1
    r.updatedAt = new Date().toISOString()
    return r.revision
  }

  async rotateGuestKey(id: string, newGuestKey: string): Promise<void> {
    const r = this.rooms.get(id)
    if (r) {
      r.guestKey = hashRoomKey(newGuestKey)
      r.updatedAt = new Date().toISOString()
    }
  }

  async delete(id: string): Promise<boolean> {
    return this.rooms.delete(id)
  }

  async countActive(): Promise<number> {
    return this.rooms.size
  }
}
