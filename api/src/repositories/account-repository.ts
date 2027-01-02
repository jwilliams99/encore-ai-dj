import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'

export type Account = {
  id: string
  name: string
  spotifyId?: string | null
}

export interface AccountRepository {
  upsertBySpotifyId(spotifyId: string, name: string): Promise<Account>
  findById(id: string): Promise<Account | null>
}

export class KnexAccountRepository implements AccountRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async createGuest(account: { id: string; name: string }) {
    await this.db('accounts').insert(account)
  }
  async upsertBySpotifyId(spotifyId: string, name: string): Promise<Account> {
    const id = randomBytes(16).toString('base64url')
    const [row] = await this.db('accounts')
      .insert({
        id,
        spotify_id: spotifyId,
        name,
      })
      .onConflict('spotify_id')
      .merge({ name, updated_at: this.db.fn.now() })
      .returning(['id', 'name', 'spotify_id'])
    return {
      id: String(row.id),
      name: String(row.name),
      spotifyId: row.spotify_id ? String(row.spotify_id) : null,
    }
  }

  async findById(id: string): Promise<Account | null> {
    const row = await this.db('accounts').where({ id }).first()
    if (!row) return null
    return {
      id: String(row.id),
      name: String(row.name),
      spotifyId: row.spotify_id ? String(row.spotify_id) : null,
    }
  }
}

export class InMemoryAccountRepository implements AccountRepository {
  private readonly accounts = new Map<string, Account>()
  async createGuest(account: { id: string; name: string }) {
    this.accounts.set(account.id, { ...account, spotifyId: null })
  }
  private readonly bySpotify = new Map<string, string>()

  async upsertBySpotifyId(spotifyId: string, name: string): Promise<Account> {
    const existingId = this.bySpotify.get(spotifyId)
    if (existingId) {
      const existing = this.accounts.get(existingId)!
      existing.name = name
      return existing
    }
    const id = randomBytes(16).toString('base64url')
    const account = { id, name, spotifyId }
    this.accounts.set(id, account)
    this.bySpotify.set(spotifyId, id)
    return account
  }

  async findById(id: string): Promise<Account | null> {
    return this.accounts.get(id) ?? null
  }
}
