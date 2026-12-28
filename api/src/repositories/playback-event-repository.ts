import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import type { PlaybackActorClass, PlaybackEventKind } from '@encore/contracts'

export type PlaybackEventRecord = {
  id: string
  roomId: string | null
  accountId: string
  actorClass: PlaybackActorClass
  trackId: string
  kind: PlaybackEventKind
  createdAt: string
}

export type NewPlaybackEvent = {
  roomId?: string | null
  accountId: string
  actorClass: PlaybackActorClass
  trackId: string
  kind: PlaybackEventKind
}

export interface PlaybackEventRepository {
  recordEvent(event: NewPlaybackEvent): Promise<PlaybackEventRecord>
  findByAccount(accountId: string, limit?: number): Promise<PlaybackEventRecord[]>
  deleteByAccount(accountId: string): Promise<number>
  deleteByRoom(roomId: string): Promise<number>
  deleteOlderThan(cutoffMs: number): Promise<number>
}

function mapPlaybackEventRow(row: Record<string, unknown>): PlaybackEventRecord {
  return {
    id: String(row.id),
    roomId: row.room_id == null ? null : String(row.room_id),
    accountId: String(row.account_id),
    actorClass: row.actor_class as PlaybackActorClass,
    trackId: String(row.track_id),
    kind: row.kind as PlaybackEventKind,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  }
}

export class KnexPlaybackEventRepository implements PlaybackEventRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async recordEvent(event: NewPlaybackEvent): Promise<PlaybackEventRecord> {
    const [row] = await this.db('playback_events')
      .insert({
        id: randomBytes(16).toString('base64url'),
        room_id: event.roomId ?? null,
        account_id: event.accountId,
        actor_class: event.actorClass,
        track_id: event.trackId,
        kind: event.kind,
        created_at: this.db.fn.now(),
      })
      .returning('*')
    return mapPlaybackEventRow(row)
  }

  async findByAccount(accountId: string, limit = 100): Promise<PlaybackEventRecord[]> {
    const rows = await this.db('playback_events')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .orderBy('created_at', 'desc')
      .limit(limit)
    return rows.map(mapPlaybackEventRow)
  }

  async deleteByAccount(accountId: string): Promise<number> {
    return this.softDelete(this.db('playback_events').where({ account_id: accountId }))
  }

  async deleteByRoom(roomId: string): Promise<number> {
    return this.softDelete(this.db('playback_events').where({ room_id: roomId }))
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    return this.softDelete(this.db('playback_events').where('created_at', '<', new Date(cutoffMs)))
  }

  // Soft delete: telemetry is kept for analysis; the app stops returning it.
  private softDelete(query: Knex.QueryBuilder): Promise<number> {
    return query.whereNull('deleted_at').update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryPlaybackEventRepository implements PlaybackEventRepository {
  private events: PlaybackEventRecord[] = []

  async recordEvent(event: NewPlaybackEvent): Promise<PlaybackEventRecord> {
    const record: PlaybackEventRecord = {
      id: randomBytes(16).toString('base64url'),
      roomId: event.roomId ?? null,
      accountId: event.accountId,
      actorClass: event.actorClass,
      trackId: event.trackId,
      kind: event.kind,
      createdAt: new Date().toISOString(),
    }
    this.events.push(record)
    return record
  }

  async findByAccount(accountId: string, limit = 100): Promise<PlaybackEventRecord[]> {
    return this.events
      .filter((event) => event.accountId === accountId)
      .slice(-limit)
      .reverse()
  }

  async deleteByAccount(accountId: string): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => event.accountId !== accountId)
    return before - this.events.length
  }

  async deleteByRoom(roomId: string): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => event.roomId !== roomId)
    return before - this.events.length
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => Date.parse(event.createdAt) >= cutoffMs)
    return before - this.events.length
  }
}
