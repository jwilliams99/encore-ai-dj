import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'
import { artistKey } from '../dj/blocklist.ts'

export type MutedArtistRecord = {
  id: string
  accountId: string
  artistKey: string
  artistName: string
  createdAt: string
  albumArtUrl: string | null
}

// The host's private list of artists the DJ must never pick.
export interface MutedArtistRepository {
  /** Adds the artist (idempotent: the same artist, however spelt, is one entry). */
  muteArtist(
    accountId: string,
    artistName: string,
    albumArtUrl?: string | null,
  ): Promise<MutedArtistRecord>
  unmuteArtist(accountId: string, key: string): Promise<boolean>
  findByAccount(accountId: string): Promise<MutedArtistRecord[]>
}

const toRecord = (row: {
  id: string
  account_id: string
  artist_key: string
  artist_name: string
  created_at: Date | string
  album_art_url?: string | null
}): MutedArtistRecord => ({
  id: row.id,
  accountId: row.account_id,
  artistKey: row.artist_key,
  artistName: row.artist_name,
  createdAt: new Date(row.created_at).toISOString(),
  albumArtUrl: row.album_art_url ?? null,
})

export class KnexMutedArtistRepository implements MutedArtistRepository {
  private readonly knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async muteArtist(
    accountId: string,
    artistName: string,
    albumArtUrl?: string | null,
  ): Promise<MutedArtistRecord> {
    const key = artistKey(artistName)
    if (!key) throw new Error('Artist name required')
    // Atomic upsert: concurrent mutes of the same artist leave one row.
    const [row] = await withDeleted(this.knex, 'muted_artists')
      .insert({
        id: randomUUID(),
        account_id: accountId,
        artist_key: key,
        artist_name: artistName.trim(),
        album_art_url: albumArtUrl ?? null,
        deleted_at: null,
      })
      .onConflict(['account_id', 'artist_key'])
      .merge(['deleted_at', 'artist_name', ...(albumArtUrl ? ['album_art_url'] : [])])
      .returning('*')
    return toRecord(row)
  }

  async unmuteArtist(accountId: string, key: string): Promise<boolean> {
    const count = await live(this.knex, 'muted_artists')
      .where({ account_id: accountId, artist_key: key })
      .update({ deleted_at: this.knex.fn.now() })
    return count > 0
  }

  async findByAccount(accountId: string): Promise<MutedArtistRecord[]> {
    const rows = await live(this.knex, 'muted_artists')
      .where({ account_id: accountId })
      .orderBy('created_at', 'desc')
    return rows.map(toRecord)
  }
}

export class InMemoryMutedArtistRepository implements MutedArtistRepository {
  private rows: MutedArtistRecord[] = []

  async muteArtist(
    accountId: string,
    artistName: string,
    albumArtUrl?: string | null,
  ): Promise<MutedArtistRecord> {
    const key = artistKey(artistName)
    if (!key) throw new Error('Artist name required')
    const existing = this.rows.find((r) => r.accountId === accountId && r.artistKey === key)
    if (existing) {
      existing.artistName = artistName.trim()
      if (albumArtUrl) existing.albumArtUrl = albumArtUrl
      return { ...existing }
    }
    const record: MutedArtistRecord = {
      id: randomUUID(),
      accountId,
      artistKey: key,
      artistName: artistName.trim(),
      createdAt: new Date().toISOString(),
      albumArtUrl: albumArtUrl ?? null,
    }
    this.rows.push(record)
    return { ...record }
  }

  async unmuteArtist(accountId: string, key: string): Promise<boolean> {
    const before = this.rows.length
    this.rows = this.rows.filter((r) => !(r.accountId === accountId && r.artistKey === key))
    return this.rows.length < before
  }

  async findByAccount(accountId: string): Promise<MutedArtistRecord[]> {
    return this.rows
      .filter((r) => r.accountId === accountId)
      .reverse()
      .map((r) => ({ ...r }))
  }
}
