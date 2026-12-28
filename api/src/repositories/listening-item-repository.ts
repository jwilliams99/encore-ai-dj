import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'
import { MAX_LISTENING_TEXT_LENGTH } from '@encore/contracts'

export type ListeningItemRecord = {
  id: string
  accountId: string
  provider: 'spotify' | 'listenbrainz'
  itemKey: string
  title: string
  artist: string
  playedAt: string | null
  importedAt: string
}

export type UpsertListeningItemInput = {
  id: string
  title: string
  artist: string
  playedAt?: string | null
}

export interface ListeningItemRepository {
  upsertMany(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    items: UpsertListeningItemInput[],
  ): Promise<number>
  findByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    limit?: number,
  ): Promise<ListeningItemRecord[]>
  deleteByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
  ): Promise<number>
}

function parseValidDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed)
}

function formatValidIso(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  const parsed = Date.parse(String(value))
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString()
}

export class KnexListeningItemRepository implements ListeningItemRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async upsertMany(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    items: UpsertListeningItemInput[],
  ): Promise<number> {
    if (items.length === 0) return 0
    let count = 0
    for (const item of items) {
      const id = randomBytes(16).toString('base64url')
      const title = item.title.trim().slice(0, MAX_LISTENING_TEXT_LENGTH)
      const artist = item.artist.trim().slice(0, MAX_LISTENING_TEXT_LENGTH)
      const itemKey = item.id.trim().slice(0, 128)
      const playedAt = parseValidDate(item.playedAt)
      await withDeleted(this.db, 'listening_items')
        .insert({
          id,
          account_id: accountId,
          provider,
          item_key: itemKey,
          title,
          artist,
          played_at: playedAt,
        })
        .onConflict(['account_id', 'provider', 'item_key'])
        .merge({
          title,
          artist,
          played_at: playedAt,
          imported_at: this.db.fn.now(),
          deleted_at: null,
        })
      count++
    }
    return count
  }

  async findByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    limit = 50,
  ): Promise<ListeningItemRecord[]> {
    const rows = await live(this.db, 'listening_items')
      .where({ account_id: accountId, provider })
      .orderBy('imported_at', 'desc')
      .orderBy('item_key', 'asc')
      .limit(limit)

    return rows.map((row) => ({
      id: String(row.id),
      accountId: String(row.account_id),
      provider: row.provider as 'spotify' | 'listenbrainz',
      itemKey: String(row.item_key),
      title: String(row.title),
      artist: String(row.artist),
      playedAt: formatValidIso(row.played_at),
      importedAt: formatValidIso(row.imported_at) ?? new Date().toISOString(),
    }))
  }

  async deleteByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
  ): Promise<number> {
    // Soft delete: stored recent plays are kept for analysis.
    return live(this.db, 'listening_items')
      .where({ account_id: accountId, provider })
      .update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryListeningItemRepository implements ListeningItemRepository {
  private readonly items = new Map<string, ListeningItemRecord>()

  async upsertMany(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    items: UpsertListeningItemInput[],
  ): Promise<number> {
    const importedAt = new Date().toISOString()
    for (const item of items) {
      const key = `${accountId}:${provider}:${item.id}`
      const existing = this.items.get(key)
      const validDate = parseValidDate(item.playedAt)
      const record: ListeningItemRecord = {
        id: existing?.id ?? randomBytes(16).toString('base64url'),
        accountId,
        provider,
        itemKey: item.id,
        title: item.title,
        artist: item.artist,
        playedAt: validDate ? validDate.toISOString() : null,
        importedAt,
      }
      this.items.set(key, record)
    }
    return items.length
  }

  async findByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
    limit = 50,
  ): Promise<ListeningItemRecord[]> {
    return Array.from(this.items.values())
      .filter((i) => i.accountId === accountId && i.provider === provider)
      .sort(
        (a, b) => b.importedAt.localeCompare(a.importedAt) || a.itemKey.localeCompare(b.itemKey),
      )
      .slice(0, limit)
  }

  async deleteByAccountAndProvider(
    accountId: string,
    provider: 'spotify' | 'listenbrainz',
  ): Promise<number> {
    let deleted = 0
    for (const [key, item] of this.items) {
      if (item.accountId === accountId && item.provider === provider) {
        this.items.delete(key)
        deleted++
      }
    }
    return deleted
  }
}
