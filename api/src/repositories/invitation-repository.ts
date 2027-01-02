import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { hashSecret } from './crypto.ts'
import { live } from './live.ts'
import type { RoomRecord } from './room-repository.ts'

export const hashInvitationToken = hashSecret

export type InvitationRecord = {
  id: string
  roomId: string
  token: string
  revoked: boolean
  expiresAt: number
  createdAt: string
}

export type MembershipRecord = {
  id: string
  roomId: string
  accountId: string
  role: 'host' | 'guest'
  invitationId: string | null
  joinedAt: string
}

export interface InvitationRepository {
  createInvitation(roomId: string, rawToken: string, expiresAt: number): Promise<InvitationRecord>
  findValidInvitation(rawToken: string, now: number): Promise<InvitationRecord | null>
  revokeByRoom(roomId: string): Promise<number>
  recordMembership(
    roomId: string,
    accountId: string,
    role: 'host' | 'guest',
    invitationId?: string,
  ): Promise<void>
  findMembershipsByRoom(roomId: string, now: number): Promise<MembershipRecord[]>
  // Records a guest's membership only while the room is open and the
  // invitation is still valid, in one step that closing or revocation can't
  // interleave with (phase 13 MU3): a late admission can't overwrite a newer
  // one or join a closed room.
  recordGuestMembership(
    roomId: string,
    accountId: string,
    invitationId: string,
    clock: () => number,
  ): Promise<boolean>
}

// An existing socket must not inherit a new invitation accepted in another tab.
export async function roomAccessId(
  room: RoomRecord,
  accountId: string,
  invitations: InvitationRepository | undefined,
  now: number,
): Promise<string | null> {
  if (room.ownerId === accountId) return 'host'
  const members = await invitations?.findMembershipsByRoom(room.id, now)
  return members?.find((member) => member.accountId === accountId)?.invitationId ?? null
}

export class KnexInvitationRepository implements InvitationRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async createInvitation(
    roomId: string,
    rawToken: string,
    expiresAt: number,
  ): Promise<InvitationRecord> {
    const id = randomBytes(16).toString('base64url')
    const hashed = hashInvitationToken(rawToken)
    const [row] = await this.db('invitations')
      .insert({
        id,
        room_id: roomId,
        token: hashed,
        revoked: false,
        expires_at: expiresAt,
      })
      .returning('*')
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      token: String(row.token),
      revoked: Boolean(row.revoked),
      expiresAt: Number(row.expires_at),
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }
  }

  async findValidInvitation(rawToken: string, now: number): Promise<InvitationRecord | null> {
    const hashed = hashInvitationToken(rawToken)
    const row = await this.db('invitations')
      .where({ token: hashed, revoked: false })
      .andWhere('expires_at', '>', now)
      .first()
    if (!row) return null
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      token: String(row.token),
      revoked: Boolean(row.revoked),
      expiresAt: Number(row.expires_at),
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }
  }

  async revokeByRoom(roomId: string): Promise<number> {
    return this.db('invitations')
      .where({ room_id: roomId, revoked: false })
      .update({ revoked: true })
  }

  async recordMembership(
    roomId: string,
    accountId: string,
    role: 'host' | 'guest',
    invitationId?: string,
  ): Promise<void> {
    await this.db('memberships')
      .insert({
        id: randomBytes(16).toString('base64url'),
        room_id: roomId,
        account_id: accountId,
        role,
        invitation_id: invitationId ?? null,
      })
      .onConflict(['room_id', 'account_id'])
      .merge(['role', 'invitation_id'])
  }

  async lockValid(roomId: string, invitationId: string, clock: () => number) {
    const open = await live(this.db, 'rooms').where({ id: roomId }).forShare().first('id')
    if (!open) return false
    const valid = await this.db('invitations')
      .where({ id: invitationId, room_id: roomId, revoked: false })
      .forShare()
      .first('expires_at')
    // Either lock can wait past expiry. Sample time only after both return.
    return !!valid && Number(valid.expires_at) > clock()
  }

  async recordGuestMembership(
    roomId: string,
    accountId: string,
    invitationId: string,
    clock: () => number,
  ): Promise<boolean> {
    return this.db.transaction(async (trx) => {
      // FOR SHARE holds off closing the room and revokeByRoom until this
      // commits; a close or revocation that committed first leaves no row.
      const repo = new KnexInvitationRepository(trx)
      if (!(await repo.lockValid(roomId, invitationId, clock))) return false
      await repo.recordMembership(roomId, accountId, 'guest', invitationId)
      return true
    })
  }

  async findMembershipsByRoom(roomId: string, now: number): Promise<MembershipRecord[]> {
    const rows = await this.db('memberships as m')
      .leftJoin('invitations as i', 'm.invitation_id', 'i.id')
      .where('m.room_id', roomId)
      .andWhere((q) =>
        q
          .where('m.role', 'host')
          .orWhere((guest) =>
            guest
              .where('i.room_id', roomId)
              .where('i.revoked', false)
              .where('i.expires_at', '>', now),
          ),
      )
      .orderBy('m.joined_at', 'asc')
      .select('m.*')
    return rows.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      accountId: String(row.account_id),
      role: row.role as 'host' | 'guest',
      invitationId: row.invitation_id,
      joinedAt: row.joined_at instanceof Date ? row.joined_at.toISOString() : String(row.joined_at),
    }))
  }
}

export class InMemoryInvitationRepository implements InvitationRepository {
  private readonly invitations = new Map<string, InvitationRecord>()
  private readonly memberships = new Map<string, MembershipRecord>()

  // Whether a room is still open, from the room store that owns this one.
  private readonly roomIsOpen: (roomId: string) => boolean

  constructor(roomIsOpen: (roomId: string) => boolean = () => true) {
    this.roomIsOpen = roomIsOpen
  }

  async createInvitation(
    roomId: string,
    rawToken: string,
    expiresAt: number,
  ): Promise<InvitationRecord> {
    const id = randomBytes(16).toString('base64url')
    const hashed = hashInvitationToken(rawToken)
    const nowIso = new Date().toISOString()
    const record: InvitationRecord = {
      id,
      roomId,
      token: hashed,
      revoked: false,
      expiresAt,
      createdAt: nowIso,
    }
    this.invitations.set(id, record)
    return record
  }

  async findValidInvitation(rawToken: string, now: number): Promise<InvitationRecord | null> {
    const hashed = hashInvitationToken(rawToken)
    for (const inv of this.invitations.values()) {
      if (inv.token === hashed && !inv.revoked && inv.expiresAt > now) {
        return { ...inv }
      }
    }
    return null
  }

  async revokeByRoom(roomId: string): Promise<number> {
    let count = 0
    for (const inv of this.invitations.values()) {
      if (inv.roomId === roomId && !inv.revoked) {
        inv.revoked = true
        count++
      }
    }
    return count
  }

  async recordMembership(
    roomId: string,
    accountId: string,
    role: 'host' | 'guest',
    invitationId?: string,
  ): Promise<void> {
    const key = `${roomId}:${accountId}`
    const existing = this.memberships.get(key)
    this.memberships.set(key, {
      id: existing?.id ?? randomBytes(16).toString('base64url'),
      roomId,
      accountId,
      role,
      invitationId: invitationId ?? null,
      joinedAt: existing?.joinedAt ?? new Date().toISOString(),
    })
  }

  // Synchronous check and write: nothing can run in between.
  async recordGuestMembership(
    roomId: string,
    accountId: string,
    invitationId: string,
    clock: () => number,
  ): Promise<boolean> {
    const invite = this.invitations.get(invitationId)
    if (!this.roomIsOpen(roomId)) return false
    if (!invite || invite.roomId !== roomId || invite.revoked || invite.expiresAt <= clock())
      return false
    // recordMembership writes before its first await, so nothing runs between.
    void this.recordMembership(roomId, accountId, 'guest', invitationId)
    return true
  }

  async findMembershipsByRoom(roomId: string, now: number): Promise<MembershipRecord[]> {
    const res: MembershipRecord[] = []
    for (const m of this.memberships.values()) {
      if (m.roomId !== roomId) continue
      const invite = m.invitationId && this.invitations.get(m.invitationId)
      if (
        m.role === 'host' ||
        (invite && invite.roomId === roomId && !invite.revoked && invite.expiresAt > now)
      ) {
        res.push({ ...m })
      }
    }
    return res.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
  }
}
