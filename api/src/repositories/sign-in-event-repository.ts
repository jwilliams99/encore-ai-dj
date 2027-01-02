import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'

// Every successful sign-in (migration 0025), kept forever as telemetry.
// Sessions themselves are credentials and are not kept.
export type SignInProvider = 'spotify' | 'guest'
export type SignInEvent = {
  id: string
  accountId: string
  provider: SignInProvider
  createdAt: string
}
export type NewSignInEvent = Pick<SignInEvent, 'accountId' | 'provider'>

export interface SignInEventRepository {
  record(event: NewSignInEvent): Promise<unknown>
  /** Oldest first. */
  all(): Promise<SignInEvent[]>
}

const toEvent = (row: Record<string, unknown>): SignInEvent => ({
  id: String(row.id),
  accountId: String(row.account_id),
  provider: row.provider as SignInProvider,
  createdAt: new Date(row.created_at as string | Date).toISOString(),
})

export class KnexSignInEventRepository implements SignInEventRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async record(event: NewSignInEvent): Promise<SignInEvent> {
    const [row] = await withDeleted(this.db, 'sign_in_events')
      .insert({ id: randomUUID(), account_id: event.accountId, provider: event.provider })
      .returning('*')
    return toEvent(row)
  }

  async all(): Promise<SignInEvent[]> {
    const rows = await live(this.db, 'sign_in_events').orderBy([
      { column: 'created_at', order: 'asc' },
      { column: 'id', order: 'asc' },
    ])
    return rows.map(toEvent)
  }
}

export class InMemorySignInEventRepository implements SignInEventRepository {
  private events: SignInEvent[] = []

  async record(event: NewSignInEvent): Promise<SignInEvent> {
    const stored = { ...event, id: randomUUID(), createdAt: new Date().toISOString() }
    this.events.push(stored)
    return { ...stored }
  }

  async all(): Promise<SignInEvent[]> {
    return this.events.map((event) => ({ ...event }))
  }
}
