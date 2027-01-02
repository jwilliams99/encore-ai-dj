import type { Knex } from 'knex'
import { randomBytes } from 'node:crypto'
import {
  KnexAccountRepository,
  InMemoryAccountRepository,
  type AccountRepository,
} from './account-repository.ts'
import { hashSecret } from './crypto.ts'
import { live } from './live.ts'
import {
  KnexInvitationRepository,
  type InvitationRecord,
  type InvitationRepository,
} from './invitation-repository.ts'
import {
  KnexSignInEventRepository,
  InMemorySignInEventRepository,
} from './sign-in-event-repository.ts'
import { KnexQueueRepository, type QueueRepository } from './queue-repository.ts'
import { KnexRoomTrackRepository, type RoomTrackRepository } from './room-track-repository.ts'
import type { RoomTrack } from '@encore/contracts'

export type GuestSession = {
  account: { id: string; name: string }
  roomId: string
  invitationId: string
  joinedAt: number
  expiresAt: number
}
type Clock = () => number
type RequestInput = {
  guest: GuestSession
  digest: string
  track: RoomTrack
  revision: number
  dj: string
  clock: Clock
  queue: QueueRepository
  tracks: RoomTrackRepository
}
export interface GuestSessions {
  readonly accounts: Pick<AccountRepository, 'findById'>
  admit(
    invite: InvitationRecord,
    name: string,
    key: string,
    clock: Clock,
  ): Promise<GuestSession | null>
  find(digest: string, now: number): Promise<GuestSession | null>
  latest(roomId: string, now: number): Promise<number | null>
  remove(digest: string): Promise<void>
  sweep(now: number): Promise<void>
  request(input: RequestInput): Promise<{ requests: string[] } | 'duplicate' | 'denied'>
}

function identity(invite: InvitationRecord, name: string, joinedAt: number): GuestSession {
  const id = randomBytes(16).toString('hex')
  return {
    account: { id, name: name + ' · Guest ' + id.slice(0, 6) },
    roomId: invite.roomId,
    invitationId: invite.id,
    expiresAt: invite.expiresAt,
    joinedAt,
  }
}
async function enqueue({ guest, track, revision, dj, queue, tracks }: RequestInput) {
  const result = await queue.addTrack(guest.roomId, track.id, guest.account.id, revision, dj)
  if (!result.queued) return 'duplicate' as const
  await tracks.upsert(guest.roomId, track, 'request', guest.account.id)
  return { requests: result.requests }
}

export class KnexGuestSessions implements GuestSessions {
  readonly accounts: KnexAccountRepository
  private readonly db: Knex
  constructor(db: Knex) {
    this.db = db
    this.accounts = new KnexAccountRepository(db)
  }
  async admit(invite: InvitationRecord, name: string, key: string, clock: Clock) {
    return this.db.transaction(async (trx) => {
      const invitations = new KnexInvitationRepository(trx)
      if (!(await invitations.lockValid(invite.roomId, invite.id, clock))) return null
      const guest = identity(invite, name, clock())
      if (guest.joinedAt >= guest.expiresAt) return null
      await new KnexAccountRepository(trx).createGuest(guest.account)
      await invitations.recordMembership(guest.roomId, guest.account.id, 'guest', invite.id)
      await trx('guest_sessions').insert({
        key: hashSecret(key),
        account_id: guest.account.id,
        room_id: guest.roomId,
        invitation_id: invite.id,
        joined_at: guest.joinedAt,
        expires_at: guest.expiresAt,
      })
      await new KnexSignInEventRepository(trx).record({
        accountId: guest.account.id,
        provider: 'guest',
      })
      return guest
    })
  }
  async find(digest: string, now: number) {
    const row = await this.db('guest_sessions as s')
      .join('accounts as a', 'a.id', 's.account_id')
      .where('s.key', digest)
      .whereNull('a.spotify_id')
      .first('s.*', 'a.name')
    if (!row) return null
    if (Number(row.expires_at) <= now) {
      await this.remove(digest)
      return null
    }
    return {
      account: { id: String(row.account_id), name: String(row.name) },
      roomId: String(row.room_id),
      invitationId: String(row.invitation_id),
      joinedAt: Number(row.joined_at),
      expiresAt: Number(row.expires_at),
    }
  }
  async latest(roomId: string, now: number) {
    const row = await this.db('guest_sessions as s')
      .join('invitations as i', 'i.id', 's.invitation_id')
      .where({ 's.room_id': roomId, 'i.revoked': false })
      .where('s.expires_at', '>', now)
      .max('s.joined_at as latest')
      .first()
    return row?.latest == null ? null : Number(row.latest)
  }
  async remove(digest: string) {
    await this.db('guest_sessions').where({ key: digest }).delete()
  }
  async sweep(now: number) {
    await this.db('guest_sessions').where('expires_at', '<=', now).delete()
  }
  async request(input: RequestInput) {
    const { guest, digest, clock } = input
    return this.db.transaction(async (trx) => {
      const room = await live(trx, 'rooms').where({ id: guest.roomId }).forUpdate().first('dj')
      if (!room || room.dj !== input.dj) return 'denied' as const
      const session = await trx('guest_sessions')
        .where({
          key: digest,
          account_id: guest.account.id,
          room_id: guest.roomId,
          invitation_id: guest.invitationId,
        })
        .forShare()
        .first()
      if (
        !session ||
        !(await new KnexInvitationRepository(trx).lockValid(
          guest.roomId,
          guest.invitationId,
          clock,
        ))
      )
        return 'denied' as const
      return enqueue({
        ...input,
        queue: new KnexQueueRepository(trx),
        tracks: new KnexRoomTrackRepository(trx),
      })
    })
  }
}

export class InMemoryGuestSessions implements GuestSessions {
  readonly accounts = new InMemoryAccountRepository()
  private readonly sessions = new Map<string, GuestSession>()
  private readonly invitations: InvitationRepository
  private readonly events = new InMemorySignInEventRepository()
  constructor(invitations: InvitationRepository) {
    this.invitations = invitations
  }
  async admit(invite: InvitationRecord, name: string, key: string, clock: Clock) {
    const guest = identity(invite, name, clock())
    if (
      !(await this.invitations.recordGuestMembership(
        guest.roomId,
        guest.account.id,
        invite.id,
        clock,
      ))
    )
      return null
    await this.accounts.createGuest(guest.account)
    this.sessions.set(hashSecret(key), guest)
    await this.events.record({ accountId: guest.account.id, provider: 'guest' })
    return guest
  }
  async find(digest: string, now: number) {
    const entry = this.sessions.get(digest)
    if (entry && entry.expiresAt <= now) this.sessions.delete(digest)
    return this.sessions.get(digest) ?? null
  }
  async latest(roomId: string, now: number) {
    const members = await this.invitations.findMembershipsByRoom(roomId, now)
    let latest: number | null = null
    for (const guest of this.sessions.values()) {
      if (
        guest.roomId === roomId &&
        guest.expiresAt > now &&
        members.some(
          (m) => m.accountId === guest.account.id && m.invitationId === guest.invitationId,
        )
      )
        latest = Math.max(latest ?? guest.joinedAt, guest.joinedAt)
    }
    return latest
  }
  async remove(digest: string) {
    this.sessions.delete(digest)
  }
  async sweep(now: number) {
    for (const [key, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(key)
  }
  async request(input: RequestInput) {
    const members = await this.invitations.findMembershipsByRoom(input.guest.roomId, input.clock())
    if (
      !this.sessions.has(input.digest) ||
      !members.some(
        (m) =>
          m.accountId === input.guest.account.id && m.invitationId === input.guest.invitationId,
      )
    )
      return 'denied' as const
    return enqueue(input)
  }
}
