import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted, softDelete } from './live.ts'
import type { PlaybackActorClass, PlaybackEventKind } from '@encore/contracts'

// Host telemetry context (migration 0024): where in the song, the queue and
// the app, the song's source, before and after values, the related song, and
// the room's DJ and style. Null when not known or not relevant.
export type PlaybackEventContext = {
  positionMs: number | null
  durationMs: number | null
  fromIndex: number | null
  toIndex: number | null
  queueLength: number | null
  trackSource: string | null
  origin: string | null
  valueBefore: string | null
  valueAfter: string | null
  relatedTrackId: string | null
  dj: string | null
  djStyle: string | null
  replay: boolean | null
}

export type PlaybackEventRecord = PlaybackEventContext & {
  id: string
  roomId: string | null
  accountId: string
  actorClass: PlaybackActorClass
  // Null for room events with no song (a DJ change, closing the room).
  trackId: string | null
  kind: PlaybackEventKind
  createdAt: string
}

export type NewPlaybackEvent = Partial<PlaybackEventContext> & {
  roomId?: string | null
  accountId: string
  actorClass: PlaybackActorClass
  trackId: string | null
  kind: PlaybackEventKind
}

const CONTEXT_COLUMNS = {
  positionMs: 'position_ms',
  durationMs: 'duration_ms',
  fromIndex: 'from_index',
  toIndex: 'to_index',
  queueLength: 'queue_length',
  trackSource: 'track_source',
  origin: 'origin',
  valueBefore: 'value_before',
  valueAfter: 'value_after',
  relatedTrackId: 'related_track_id',
  dj: 'dj',
  djStyle: 'dj_style',
  replay: 'replay',
} as const satisfies Record<keyof PlaybackEventContext, string>

function contextOf(event: Partial<PlaybackEventContext>): PlaybackEventContext {
  return Object.fromEntries(
    Object.keys(CONTEXT_COLUMNS).map((key) => [
      key,
      event[key as keyof PlaybackEventContext] ?? null,
    ]),
  ) as PlaybackEventContext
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
    trackId: row.track_id == null ? null : String(row.track_id),
    kind: row.kind as PlaybackEventKind,
    ...(Object.fromEntries(
      Object.entries(CONTEXT_COLUMNS).map(([key, column]) => [key, row[column] ?? null]),
    ) as PlaybackEventContext),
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
    const [row] = await withDeleted(this.db, 'playback_events')
      .insert({
        id: randomBytes(16).toString('base64url'),
        room_id: event.roomId ?? null,
        account_id: event.accountId,
        actor_class: event.actorClass,
        track_id: event.trackId,
        kind: event.kind,
        ...Object.fromEntries(
          Object.entries(contextOf(event)).map(([key, value]) => [
            CONTEXT_COLUMNS[key as keyof PlaybackEventContext],
            value,
          ]),
        ),
        created_at: this.db.fn.now(),
      })
      .returning('*')
    return mapPlaybackEventRow(row)
  }

  async findByAccount(accountId: string, limit = 100): Promise<PlaybackEventRecord[]> {
    const rows = await live(this.db, 'playback_events')
      .where({ account_id: accountId })
      .orderBy('created_at', 'desc')
      .limit(limit)
    return rows.map(mapPlaybackEventRow)
  }

  async deleteByAccount(accountId: string): Promise<number> {
    return softDelete(this.db, 'playback_events', (q) => q.where({ account_id: accountId }))
  }

  async deleteByRoom(roomId: string): Promise<number> {
    return softDelete(this.db, 'playback_events', (q) => q.where({ room_id: roomId }))
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    return softDelete(this.db, 'playback_events', (q) =>
      q.where('created_at', '<', new Date(cutoffMs)),
    )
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
      ...contextOf(event),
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
