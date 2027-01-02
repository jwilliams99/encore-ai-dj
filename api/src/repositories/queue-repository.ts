import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { live } from './live.ts'
import { moveRequest } from '@encore/contracts'
import type { RoomRepository } from './room-repository.ts'

export type QueueItemRecord = {
  id: string
  roomId: string
  trackId: string
  addedBy: string | null
  dj?: string | null
  position: number
  createdAt: string
}

export type AddTrackResult = {
  queued: boolean
  revision: number
  requests: string[]
}

type RemovalOptions = { addedBy?: string; revision?: number }

function checkRevision(current: number, expected?: number) {
  if (expected !== undefined && current !== expected) {
    throw Object.assign(new Error('Queue revision conflict'), { statusCode: 409 })
  }
}

function checkWithdrawal(removed: boolean, addedBy?: string) {
  if (!removed && addedBy !== undefined) {
    throw Object.assign(new Error('Only your own requests can be withdrawn'), { statusCode: 403 })
  }
}

type GuestRequest = { name: string; trackId: string }
export interface QueueRepository {
  guestRequests(roomId: string, dj: string): Promise<GuestRequest[]>
  getRequests(roomId: string, dj?: string): Promise<string[]>
  // The DJ's own picks (nobody's request) queued for the room's DJ.
  getDjPicks(roomId: string, dj: string): Promise<string[]>
  // A person's request (addedBy set) queues ahead of DJ picks (no addedBy),
  // so the songs a DJ keeps queued never delay what people asked for. A DJ
  // pick queues at the end.
  addTrack(
    roomId: string,
    trackId: string,
    addedBy?: string,
    expectedRevision?: number,
    dj?: string,
  ): Promise<AddTrackResult>
  popTrack(roomId: string, trackId: string, dj?: string): Promise<string[]>
  removeTrack(
    roomId: string,
    trackId: string,
    dj?: string,
    options?: RemovalOptions,
  ): Promise<{ removed: boolean; revision: number; requests: string[] }>
  moveTrack(
    roomId: string,
    trackId: string,
    beforeTrackId: string | null,
    expectedRevision?: number,
    dj?: string,
  ): Promise<{ moved: boolean; revision: number; requests: string[] }>
  clearByRoom(roomId: string): Promise<number>
  // Whether the room has already played this song (a later add is a replay).
  wasPlayed(roomId: string, trackId: string): Promise<boolean>
}

// Why an entry left the queue, as kept in queue_item_history.
type QueueExitReason = 'played' | 'removed' | 'cleared'

// Queue entries are unique per room, DJ and song, so one that leaves the queue
// cannot stay in queue_items. It is copied to queue_item_history: data is never
// erased (owner direction, 28 December 2026). The delete comes first and
// returns the rows it removed, so when removals race (two playback advances,
// or a pop while the room closes) only the one that deleted an entry copies
// it, and each entry reaches the history exactly once (#326).
async function moveToHistory(
  trx: Knex,
  entries: Knex.QueryBuilder,
  reason: QueueExitReason,
): Promise<number> {
  const rows: Array<Record<string, unknown>> = await entries.clone().delete().returning('*')
  if (rows.length === 0) return 0
  await trx('queue_item_history').insert(
    rows.map((row) => ({
      id: randomBytes(16).toString('base64url'),
      room_id: row.room_id,
      track_id: row.track_id,
      dj: row.dj,
      added_by: row.added_by,
      position: row.position,
      queued_at: row.created_at,
      reason,
    })),
  )
  return rows.length
}

export class KnexQueueRepository implements QueueRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async guestRequests(roomId: string, dj: string): Promise<GuestRequest[]> {
    return this.db('queue_items as q')
      .join('accounts as a', 'a.id', 'q.added_by')
      .where({ 'q.room_id': roomId, 'q.dj': dj })
      .whereNull('a.spotify_id')
      .select('a.name', 'q.track_id as trackId')
  }
  private async getRequestsTrx(trx: Knex, roomId: string, dj?: string): Promise<string[]> {
    let query = trx('queue_items')
      .where({ room_id: roomId })
      .orderBy('position', 'asc')
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .select('track_id')
    if (dj !== undefined) query = query.andWhere({ dj })
    const rows = await query
    return rows.map((r) => String(r.track_id))
  }

  async getRequests(roomId: string, dj?: string): Promise<string[]> {
    return this.getRequestsTrx(this.db, roomId, dj)
  }

  async getDjPicks(roomId: string, dj: string): Promise<string[]> {
    const rows = await this.db('queue_items')
      .where({ room_id: roomId, dj })
      .whereNull('added_by')
      .select('track_id')
    return rows.map((row) => String(row.track_id))
  }

  async addTrack(
    roomId: string,
    trackId: string,
    addedBy?: string,
    expectedRevision?: number,
    dj?: string,
  ): Promise<AddTrackResult> {
    return this.db.transaction(async (trx) => {
      // Lock room row FOR UPDATE to serialise concurrent queue mutations
      const room = await live(trx, 'rooms').where({ id: roomId }).forUpdate().first()
      if (!room) throw new Error('Room not found')

      const currentRevision = Number(room.revision)
      checkRevision(currentRevision, expectedRevision)

      dj ??= String(room.dj)
      if (room.current_track === trackId) {
        const requests = await this.getRequestsTrx(trx, roomId, dj)
        return { queued: false, revision: currentRevision, requests }
      }

      // Determine next position sequentially under lock
      const maxPosRow = await trx('queue_items')
        .where({ room_id: roomId, dj })
        .max('position as maxPos')
        .first()
      const nextPos = (Number(maxPosRow?.maxPos) || 0) + 1

      const id = randomBytes(16).toString('base64url')
      const inserted = await trx('queue_items')
        .insert({
          id,
          room_id: roomId,
          track_id: trackId,
          added_by: addedBy ?? null,
          dj,
          position: nextPos,
        })
        .onConflict(['room_id', 'dj', 'track_id'])
        .ignore()
        .returning('id')

      // If conflict was ignored, do not bump revision
      if (!inserted || inserted.length === 0) {
        const requests = await this.getRequestsTrx(trx, roomId, dj)
        return { queued: false, revision: currentRevision, requests }
      }

      // A person's request moves ahead of the first DJ pick, still under the
      // room lock. Positions are not unique, so the shift needs no ordering.
      if (addedBy !== undefined) {
        const firstPick = await trx('queue_items')
          .where({ room_id: roomId, dj })
          .whereNull('added_by')
          .min('position as pos')
          .first()
        if (firstPick?.pos !== null && firstPick?.pos !== undefined) {
          const pickPosition = Number(firstPick.pos)
          await trx('queue_items')
            .where({ room_id: roomId, dj })
            .andWhere('position', '>=', pickPosition)
            .andWhereNot({ id })
            .increment('position', 1)
          await trx('queue_items').where({ id }).update({ position: pickPosition })
        }
      }

      // Atomically bump room revision
      const [updated] = await live(trx, 'rooms')
        .where({ id: roomId })
        .update({
          revision: trx.raw('revision + 1'),
          updated_at: trx.fn.now(),
        })
        .returning('revision')

      const requests = await this.getRequestsTrx(trx, roomId, dj)
      return { queued: true, revision: Number(updated.revision), requests }
    })
  }

  async popTrack(roomId: string, trackId: string, dj?: string): Promise<string[]> {
    await this.db.transaction(async (trx) => {
      let query = trx('queue_items').where({ room_id: roomId, track_id: trackId })
      if (dj !== undefined) query = query.andWhere({ dj })
      await moveToHistory(trx, query, 'played')
    })
    return this.getRequests(roomId, dj)
  }

  async removeTrack(
    roomId: string,
    trackId: string,
    dj?: string,
    { addedBy, revision }: RemovalOptions = {},
  ): Promise<{ removed: boolean; revision: number; requests: string[] }> {
    return this.db.transaction(async (trx) => {
      const room = await live(trx, 'rooms').where({ id: roomId }).forUpdate().first()
      if (!room) throw new Error('Room not found')

      const currentRevision = Number(room.revision)
      checkRevision(currentRevision, revision)
      dj ??= String(room.dj)
      const entry = trx('queue_items').where({ room_id: roomId, track_id: trackId, dj })
      if (addedBy !== undefined) entry.andWhere({ added_by: addedBy })
      const count = await moveToHistory(trx, entry, 'removed')
      checkWithdrawal(count > 0, addedBy)
      if (count === 0) {
        const requests = await this.getRequestsTrx(trx, roomId, dj)
        return { removed: false, revision: currentRevision, requests }
      }

      const [updated] = await live(trx, 'rooms')
        .where({ id: roomId })
        .update({
          revision: trx.raw('revision + 1'),
          updated_at: trx.fn.now(),
        })
        .returning('revision')

      const requests = await this.getRequestsTrx(trx, roomId, dj)
      return { removed: true, revision: Number(updated.revision), requests }
    })
  }

  async moveTrack(
    roomId: string,
    trackId: string,
    beforeTrackId: string | null,
    expectedRevision?: number,
    dj?: string,
  ): Promise<{ moved: boolean; revision: number; requests: string[] }> {
    return this.db.transaction(async (trx) => {
      const room = await live(trx, 'rooms').where({ id: roomId }).forUpdate().first()
      if (!room) throw new Error('Room not found')

      const currentRevision = Number(room.revision)
      checkRevision(currentRevision, expectedRevision)

      dj ??= String(room.dj)
      const scopedRows = await trx('queue_items')
        .where({ room_id: roomId, dj })
        .orderBy('position', 'asc')
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .select('id', 'track_id', 'position')
      const beforeIds = scopedRows.map((r) => String(r.track_id))
      const nextIds = moveRequest(beforeIds, trackId, beforeTrackId)
      if (!nextIds || nextIds === beforeIds) {
        return { moved: false, revision: currentRevision, requests: beforeIds }
      }

      const positions = new Map(nextIds.map((id, index) => [id, index + 1]))
      for (const row of scopedRows) {
        const position = positions.get(String(row.track_id))
        if (position !== undefined && position !== Number(row.position)) {
          await trx('queue_items').where({ id: row.id }).update({ position })
        }
      }

      const [updated] = await live(trx, 'rooms')
        .where({ id: roomId })
        .update({
          revision: trx.raw('revision + 1'),
          updated_at: trx.fn.now(),
        })
        .returning('revision')

      const requests = await this.getRequestsTrx(trx, roomId, dj)
      return { moved: true, revision: Number(updated.revision), requests }
    })
  }

  async wasPlayed(roomId: string, trackId: string): Promise<boolean> {
    const row = await this.db('queue_item_history')
      .where({ room_id: roomId, track_id: trackId, reason: 'played' })
      .first('id')
    return !!row
  }

  async clearByRoom(roomId: string): Promise<number> {
    return this.db.transaction((trx) =>
      moveToHistory(trx, trx('queue_items').where({ room_id: roomId }), 'cleared'),
    )
  }
}

export class InMemoryQueueRepository implements QueueRepository {
  private readonly items = new Map<string, QueueItemRecord[]>()
  private readonly played = new Set<string>()

  async wasPlayed(roomId: string, trackId: string): Promise<boolean> {
    return this.played.has(`${roomId}\n${trackId}`)
  }
  private readonly roomRepo?: RoomRepository

  constructor(roomRepo?: RoomRepository) {
    this.roomRepo = roomRepo
  }

  async guestRequests(roomId: string, dj: string) {
    const result: GuestRequest[] = []
    for (const item of this.items.get(roomId) ?? []) {
      if (item.dj !== dj || !item.addedBy) continue
      const account = await this.roomRepo?.guests.accounts.findById(item.addedBy)
      if (account && account.spotifyId === null)
        result.push({ name: account.name, trackId: item.trackId })
    }
    return result
  }

  async getRequests(roomId: string, dj?: string): Promise<string[]> {
    const list = this.items.get(roomId) ?? []
    return list
      .filter((i) => dj === undefined || i.dj === null || i.dj === dj)
      .map((i) => i.trackId)
  }

  async getDjPicks(roomId: string, dj: string): Promise<string[]> {
    return (this.items.get(roomId) ?? [])
      .filter((i) => (i.dj === null || i.dj === dj) && !i.addedBy)
      .map((i) => i.trackId)
  }

  async addTrack(
    roomId: string,
    trackId: string,
    addedBy?: string,
    expectedRevision?: number,
    dj?: string,
  ): Promise<AddTrackResult> {
    const room = this.roomRepo ? await this.roomRepo.findById(roomId) : null
    const currentRev = room ? room.revision : 1
    checkRevision(currentRev, expectedRevision)

    dj ??= room?.dj
    if (room?.currentTrack === trackId) {
      const requests = await this.getRequests(roomId, dj)
      return { queued: false, revision: currentRev, requests }
    }

    const list = this.items.get(roomId) ?? []
    if (
      list.some((i) => i.trackId === trackId && (dj === undefined || i.dj === null || i.dj === dj))
    ) {
      return { queued: false, revision: currentRev, requests: await this.getRequests(roomId, dj) }
    }

    const id = randomBytes(16).toString('base64url')
    const item: QueueItemRecord = {
      id,
      roomId,
      trackId,
      addedBy: addedBy ?? null,
      dj: dj ?? null,
      position: list.length + 1,
      createdAt: new Date().toISOString(),
    }
    // A person's request goes ahead of the first DJ pick for this DJ.
    const firstPick =
      addedBy === undefined
        ? -1
        : list.findIndex((i) => i.addedBy === null && (dj === undefined || i.dj === dj))
    const updatedList =
      firstPick === -1
        ? [...list, item]
        : [...list.slice(0, firstPick), item, ...list.slice(firstPick)]
    updatedList.forEach((entry, index) => (entry.position = index + 1))
    this.items.set(roomId, updatedList)

    let nextRev = currentRev + 1
    if (this.roomRepo) {
      const bumped = await this.roomRepo.incrementRevision(roomId)
      if (bumped !== null) nextRev = bumped
    }
    return { queued: true, revision: nextRev, requests: await this.getRequests(roomId, dj) }
  }

  async popTrack(roomId: string, trackId: string, dj?: string): Promise<string[]> {
    const list = this.items.get(roomId) ?? []
    const idx = list.findIndex(
      (i) => i.trackId === trackId && (dj === undefined || i.dj === null || i.dj === dj),
    )
    if (idx !== -1) {
      list.splice(idx, 1)
      this.played.add(`${roomId}\n${trackId}`)
    }
    return this.getRequests(roomId, dj)
  }

  async removeTrack(
    roomId: string,
    trackId: string,
    dj?: string,
    { addedBy, revision }: RemovalOptions = {},
  ): Promise<{ removed: boolean; revision: number; requests: string[] }> {
    const room = await this.roomRepo?.findById(roomId)
    const currentRev = room?.revision ?? 1
    checkRevision(currentRev, revision)
    dj ??= room?.dj
    const list = this.items.get(roomId) ?? []
    const idx = list.findIndex(
      (i) =>
        i.trackId === trackId &&
        (dj === undefined || i.dj === null || i.dj === dj) &&
        (addedBy === undefined || i.addedBy === addedBy),
    )
    checkWithdrawal(idx !== -1, addedBy)
    if (idx === -1) {
      return { removed: false, revision: currentRev, requests: await this.getRequests(roomId, dj) }
    }
    list.splice(idx, 1)
    let nextRev = currentRev + 1
    if (this.roomRepo) {
      const bumped = await this.roomRepo.incrementRevision(roomId)
      if (bumped !== null) nextRev = bumped
    }
    return { removed: true, revision: nextRev, requests: await this.getRequests(roomId, dj) }
  }

  async moveTrack(
    roomId: string,
    trackId: string,
    beforeTrackId: string | null,
    expectedRevision?: number,
    dj?: string,
  ): Promise<{ moved: boolean; revision: number; requests: string[] }> {
    const room = this.roomRepo ? await this.roomRepo.findById(roomId) : null
    const currentRev = room ? room.revision : 1
    checkRevision(currentRev, expectedRevision)

    const beforeIds = await this.getRequests(roomId, dj)
    const nextIds = moveRequest(beforeIds, trackId, beforeTrackId)
    if (!nextIds || nextIds === beforeIds) {
      return { moved: false, revision: currentRev, requests: beforeIds }
    }

    const items = this.items.get(roomId) ?? []
    const inScope = (item: QueueItemRecord) =>
      dj === undefined || item.dj === null || item.dj === dj
    const byId = new Map(items.filter(inScope).map((i) => [i.trackId, i]))
    const reordered = nextIds.map((id, i) => ({ ...byId.get(id)!, position: i + 1 }))
    this.items.set(roomId, [...items.filter((item) => !inScope(item)), ...reordered])

    let nextRev = currentRev + 1
    if (this.roomRepo) {
      const bumped = await this.roomRepo.incrementRevision(roomId)
      if (bumped !== null) nextRev = bumped
    }
    return { moved: true, revision: nextRev, requests: nextIds }
  }

  async clearByRoom(roomId: string): Promise<number> {
    const list = this.items.get(roomId) ?? []
    this.items.delete(roomId)
    return list.length
  }
}
