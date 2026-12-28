import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'
import type { MuteEvent } from '@encore/contracts'

// Every mute and unmute of a song or artist, kept forever and private to the
// account (migration 0021). Since migration 0024 each also records the room,
// its DJ and style, the song and where in the app it was done (null from My
// music, or when not known).
type MuteContext = 'roomId' | 'dj' | 'djStyle' | 'title' | 'artist' | 'origin'
export type NewMuteEvent = Omit<MuteEvent, 'id' | 'createdAt' | MuteContext> &
  Partial<Pick<MuteEvent, MuteContext>>

export interface MuteEventRepository {
  record(event: NewMuteEvent): Promise<MuteEvent>
  /** Newest first. */
  findByAccount(accountId: string, limit: number): Promise<MuteEvent[]>
  deleteByAccount(accountId: string): Promise<number>
}

type Row = {
  id: string
  account_id: string
  action: MuteEvent['action']
  target: MuteEvent['target']
  track_id: string | null
  artist_key: string | null
  room_id: string | null
  dj: string | null
  dj_style: string | null
  title: string | null
  artist: string | null
  origin: string | null
  created_at: Date | string
}

const toEvent = (row: Row): MuteEvent => ({
  id: row.id,
  accountId: row.account_id,
  action: row.action,
  target: row.target,
  trackId: row.track_id,
  artistKey: row.artist_key,
  roomId: row.room_id ?? null,
  dj: row.dj ?? null,
  djStyle: row.dj_style ?? null,
  title: row.title ?? null,
  artist: row.artist ?? null,
  origin: row.origin ?? null,
  createdAt: new Date(row.created_at).toISOString(),
})

export class KnexMuteEventRepository implements MuteEventRepository {
  private readonly knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async record(event: NewMuteEvent): Promise<MuteEvent> {
    const [row] = await withDeleted(this.knex, 'mute_events')
      .insert({
        id: randomUUID(),
        account_id: event.accountId,
        action: event.action,
        target: event.target,
        track_id: event.trackId,
        artist_key: event.artistKey,
        room_id: event.roomId ?? null,
        dj: event.dj ?? null,
        dj_style: event.djStyle ?? null,
        title: event.title ?? null,
        artist: event.artist ?? null,
        origin: event.origin ?? null,
      })
      .returning('*')
    return toEvent(row)
  }

  async findByAccount(accountId: string, limit: number): Promise<MuteEvent[]> {
    const rows = await live(this.knex, 'mute_events')
      .where({ account_id: accountId })
      .orderBy([
        { column: 'created_at', order: 'desc' },
        { column: 'id', order: 'desc' },
      ])
      .limit(limit)
    return rows.map(toEvent)
  }

  async deleteByAccount(accountId: string): Promise<number> {
    // Soft delete: the history is kept for analysis.
    return live(this.knex, 'mute_events')
      .where({ account_id: accountId })
      .update({ deleted_at: this.knex.fn.now() })
  }
}

export class InMemoryMuteEventRepository implements MuteEventRepository {
  private events: MuteEvent[] = []

  async record(event: NewMuteEvent): Promise<MuteEvent> {
    const stored: MuteEvent = {
      roomId: null,
      dj: null,
      djStyle: null,
      title: null,
      artist: null,
      origin: null,
      ...event,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    }
    this.events.push(stored)
    return { ...stored }
  }

  async findByAccount(accountId: string, limit: number): Promise<MuteEvent[]> {
    return this.events
      .filter((event) => event.accountId === accountId)
      .reverse()
      .slice(0, limit)
      .map((event) => ({ ...event }))
  }

  async deleteByAccount(accountId: string): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => event.accountId !== accountId)
    return before - this.events.length
  }
}
