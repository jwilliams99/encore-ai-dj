import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'

// Every custom DJ create, edit and delete (migration 0024), kept forever for
// the room musical fingerprint. The prompt itself is never copied here: only
// its djVersion fingerprint, so a change can be seen without the text.
export type DjEventAction = 'create' | 'edit' | 'delete'
export type DjEvent = {
  id: string
  accountId: string
  djId: string
  djName: string
  action: DjEventAction
  changed: string[]
  styleBefore: string | null
  styleAfter: string | null
  versionBefore: string | null
  versionAfter: string | null
  coverIntervalBefore: number | null
  coverIntervalAfter: number | null
  createdAt: string
}
export type NewDjEvent = Omit<DjEvent, 'id' | 'createdAt'>

export interface DjEventRepository {
  record(event: NewDjEvent): Promise<DjEvent>
  /** Newest first. */
  findByAccount(accountId: string, limit: number): Promise<DjEvent[]>
}

const toEvent = (row: Record<string, unknown>): DjEvent => ({
  id: String(row.id),
  accountId: String(row.account_id),
  djId: String(row.dj_id),
  djName: String(row.dj_name),
  action: row.action as DjEventAction,
  changed: Array.isArray(row.changed) ? row.changed.map(String) : [],
  styleBefore: row.style_before == null ? null : String(row.style_before),
  styleAfter: row.style_after == null ? null : String(row.style_after),
  versionBefore: row.version_before == null ? null : String(row.version_before),
  versionAfter: row.version_after == null ? null : String(row.version_after),
  coverIntervalBefore: row.cover_interval_before == null ? null : Number(row.cover_interval_before),
  coverIntervalAfter: row.cover_interval_after == null ? null : Number(row.cover_interval_after),
  createdAt: new Date(row.created_at as string | Date).toISOString(),
})

export class KnexDjEventRepository implements DjEventRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async record(event: NewDjEvent): Promise<DjEvent> {
    const [row] = await withDeleted(this.db, 'dj_events')
      .insert({
        id: randomUUID(),
        account_id: event.accountId,
        dj_id: event.djId,
        dj_name: event.djName,
        action: event.action,
        changed: JSON.stringify(event.changed),
        style_before: event.styleBefore,
        style_after: event.styleAfter,
        version_before: event.versionBefore,
        version_after: event.versionAfter,
        cover_interval_before: event.coverIntervalBefore,
        cover_interval_after: event.coverIntervalAfter,
      })
      .returning('*')
    return toEvent(row)
  }

  async findByAccount(accountId: string, limit: number): Promise<DjEvent[]> {
    const rows = await live(this.db, 'dj_events')
      .where({ account_id: accountId })
      .orderBy([
        { column: 'created_at', order: 'desc' },
        { column: 'id', order: 'desc' },
      ])
      .limit(limit)
    return rows.map(toEvent)
  }
}

export class InMemoryDjEventRepository implements DjEventRepository {
  private events: DjEvent[] = []

  async record(event: NewDjEvent): Promise<DjEvent> {
    const stored = { ...event, id: randomUUID(), createdAt: new Date().toISOString() }
    this.events.push(stored)
    return { ...stored, changed: [...stored.changed] }
  }

  async findByAccount(accountId: string, limit: number): Promise<DjEvent[]> {
    return this.events
      .filter((event) => event.accountId === accountId)
      .reverse()
      .slice(0, limit)
      .map((event) => ({ ...event, changed: [...event.changed] }))
  }
}
