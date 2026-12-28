import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'

export type ListeningEventRecord = {
  id: string
  accountId: string
  provider: string
  trackId: string
  title: string
  artist: string
  playedAt: string
  eventKey: string
  createdAt: string
}

export type NewListeningEvent = {
  accountId: string
  provider: string
  trackId: string
  title: string
  artist: string
  playedAt: Date
  eventKey: string
}

export interface ListeningEventRepository {
  recordEvent(event: NewListeningEvent): Promise<ListeningEventRecord>
  recordEvents(events: NewListeningEvent[]): Promise<number>
  findEventsByWindow(
    accountId: string,
    provider: string,
    startUtc: Date,
    endUtc: Date,
  ): Promise<ListeningEventRecord[]>
  deleteByAccount(accountId: string): Promise<number>
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  const parsed = Date.parse(String(value))
  if (Number.isNaN(parsed)) return String(value)
  return new Date(parsed).toISOString()
}

function mapListeningEventRow(row: Record<string, unknown>): ListeningEventRecord {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    provider: String(row.provider),
    trackId: String(row.track_id),
    title: String(row.title),
    artist: String(row.artist),
    playedAt: toIso(row.played_at),
    eventKey: String(row.event_key),
    createdAt: toIso(row.created_at),
  }
}

function rowFromEvent(event: NewListeningEvent): Record<string, unknown> {
  return {
    account_id: event.accountId,
    provider: event.provider,
    track_id: event.trackId,
    title: event.title,
    artist: event.artist,
    played_at: event.playedAt,
    event_key: event.eventKey,
  }
}

export class KnexListeningEventRepository implements ListeningEventRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async recordEvent(event: NewListeningEvent): Promise<ListeningEventRecord> {
    const [row] = await withDeleted(this.db, 'listening_events')
      .insert(rowFromEvent(event))
      .onConflict(['account_id', 'provider', 'event_key'])
      // A play imported again after its history was deleted comes back, as a
      // hard delete then a fresh import did; live rows are left alone.
      .merge({ deleted_at: null })
      .whereNotNull('listening_events.deleted_at')
      .returning('*')
    if (row) return mapListeningEventRow(row)

    const existing = await withDeleted(this.db, 'listening_events')
      .where({
        account_id: event.accountId,
        provider: event.provider,
        event_key: event.eventKey,
      })
      .first()
    if (!existing) {
      throw new Error('listening event insert ignored without existing row')
    }
    return mapListeningEventRow(existing)
  }

  async recordEvents(events: NewListeningEvent[]): Promise<number> {
    if (events.length === 0) return 0
    const rows = await withDeleted(this.db, 'listening_events')
      .insert(events.map(rowFromEvent))
      .onConflict(['account_id', 'provider', 'event_key'])
      // A play imported again after its history was deleted comes back, as a
      // hard delete then a fresh import did; live rows are left alone.
      .merge({ deleted_at: null })
      .whereNotNull('listening_events.deleted_at')
      .returning('id')
    return rows.length
  }

  async findEventsByWindow(
    accountId: string,
    provider: string,
    startUtc: Date,
    endUtc: Date,
  ): Promise<ListeningEventRecord[]> {
    // Half-open interval [startUtc, endUtc).
    const rows = await live(this.db, 'listening_events')
      .where({ account_id: accountId, provider })
      .andWhere('played_at', '>=', startUtc)
      .andWhere('played_at', '<', endUtc)
      .orderBy('played_at', 'asc')
      .orderBy('event_key', 'asc')
    return rows.map(mapListeningEventRow)
  }

  async deleteByAccount(accountId: string): Promise<number> {
    // Soft delete: listening history is kept for analysis.
    return live(this.db, 'listening_events')
      .where({ account_id: accountId })
      .update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryListeningEventRepository implements ListeningEventRepository {
  private events: ListeningEventRecord[] = []

  async recordEvent(event: NewListeningEvent): Promise<ListeningEventRecord> {
    const existing = this.events.find(
      (row) =>
        row.accountId === event.accountId &&
        row.provider === event.provider &&
        row.eventKey === event.eventKey,
    )
    if (existing) return existing

    const record: ListeningEventRecord = {
      id: randomUUID(),
      accountId: event.accountId,
      provider: event.provider,
      trackId: event.trackId,
      title: event.title,
      artist: event.artist,
      playedAt: event.playedAt.toISOString(),
      eventKey: event.eventKey,
      createdAt: new Date().toISOString(),
    }
    this.events.push(record)
    return record
  }

  async recordEvents(events: NewListeningEvent[]): Promise<number> {
    let inserted = 0
    for (const event of events) {
      const before = this.events.length
      await this.recordEvent(event)
      if (this.events.length > before) inserted++
    }
    return inserted
  }

  async findEventsByWindow(
    accountId: string,
    provider: string,
    startUtc: Date,
    endUtc: Date,
  ): Promise<ListeningEventRecord[]> {
    const startMs = startUtc.getTime()
    const endMs = endUtc.getTime()
    return this.events
      .filter(
        (event) =>
          event.accountId === accountId &&
          event.provider === provider &&
          Date.parse(event.playedAt) >= startMs &&
          Date.parse(event.playedAt) < endMs,
      )
      .sort(
        (a, b) =>
          Date.parse(a.playedAt) - Date.parse(b.playedAt) || a.eventKey.localeCompare(b.eventKey),
      )
  }

  async deleteByAccount(accountId: string): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => event.accountId !== accountId)
    return before - this.events.length
  }
}
