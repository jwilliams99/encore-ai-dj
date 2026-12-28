import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'

// MU0d: synced Spotify playlists are per-account display-and-seed snapshots.
// A re-sync replaces the account's snapshot wholesale, so stale provider data
// never accumulates; playlist content is never AI-eligible in this merge unit.
export type PlaylistTrackRecord = {
  providerTrackId: string
  uri: string
  title: string
  artist: string
  previewUrl: string | null
  durationMs?: number
  position: number
}

export type PlaylistRecord = {
  id: string
  accountId: string
  provider: 'spotify'
  providerPlaylistId: string
  name: string
  tracks: PlaylistTrackRecord[]
  syncedAt: string
}

export type NewPlaylistTrack = {
  providerTrackId: string
  uri: string
  title: string
  artist: string
  previewUrl?: string | null
  durationMs?: number | null
}

export type NewPlaylist = {
  providerPlaylistId: string
  name: string
  tracks: NewPlaylistTrack[]
}

export interface PlaylistRepository {
  replaceForAccount(accountId: string, playlists: NewPlaylist[]): Promise<number>
  findByAccount(accountId: string): Promise<PlaylistRecord[]>
  deleteByProviderId(accountId: string, providerPlaylistId: string): Promise<boolean>
  deleteByAccount(accountId: string): Promise<number>
  deleteOlderThan(cutoffMs: number): Promise<number>
}

function newId(): string {
  return randomBytes(16).toString('base64url')
}

function toTrackRecord(row: Record<string, unknown>, position: number): PlaylistTrackRecord {
  return {
    providerTrackId: String(row.provider_track_id),
    uri: String(row.uri),
    title: String(row.title),
    artist: String(row.artist),
    previewUrl: row.preview_url == null ? null : String(row.preview_url),
    ...(row.duration_ms == null ? {} : { durationMs: Number(row.duration_ms) }),
    position: row.position == null ? position : Number(row.position),
  }
}

export class KnexPlaylistRepository implements PlaylistRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async replaceForAccount(accountId: string, playlists: NewPlaylist[]): Promise<number> {
    // Atomic snapshot replacement, as soft deletes: the previous sync's
    // playlists and songs are marked deleted (kept for analysis) in the same
    // transaction as the new snapshot. A playlist synced again comes back.
    await this.db.transaction(async (trx) => {
      await trx('spotify_playlists')
        .where({ account_id: accountId })
        .whereNull('deleted_at')
        .update({ deleted_at: trx.fn.now() })
      for (const playlist of playlists) {
        const [row] = await trx('spotify_playlists')
          .insert({
            id: newId(),
            account_id: accountId,
            provider: 'spotify',
            provider_playlist_id: playlist.providerPlaylistId,
            name: playlist.name,
            synced_at: trx.fn.now(),
            deleted_at: null,
          })
          .onConflict(['account_id', 'provider_playlist_id'])
          .merge(['name', 'synced_at', 'deleted_at'])
          .returning('id')
        const playlistId = String(row.id)
        await trx('spotify_playlist_tracks')
          .where({ playlist_id: playlistId })
          .whereNull('deleted_at')
          .update({ deleted_at: trx.fn.now() })
        if (playlist.tracks.length === 0) continue
        await trx('spotify_playlist_tracks').insert(
          playlist.tracks.map((track, position) => ({
            id: newId(),
            playlist_id: playlistId,
            provider_track_id: track.providerTrackId,
            uri: track.uri,
            title: track.title,
            artist: track.artist,
            preview_url: track.previewUrl ?? null,
            duration_ms: track.durationMs ?? null,
            position,
          })),
        )
      }
    })
    return playlists.length
  }

  async findByAccount(accountId: string): Promise<PlaylistRecord[]> {
    const rows = await this.db('spotify_playlists')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .orderBy('name', 'asc')
    if (rows.length === 0) return []
    const trackRows = await this.db('spotify_playlist_tracks')
      .whereIn(
        'playlist_id',
        rows.map((row) => row.id),
      )
      .whereNull('deleted_at')
      .orderBy('position', 'asc')
    const tracksByPlaylist = new Map<string, PlaylistTrackRecord[]>()
    for (const row of trackRows) {
      const tracks = tracksByPlaylist.get(String(row.playlist_id)) ?? []
      tracks.push(toTrackRecord(row, tracks.length))
      tracksByPlaylist.set(String(row.playlist_id), tracks)
    }
    return rows.map((row) => ({
      id: String(row.id),
      accountId: String(row.account_id),
      provider: String(row.provider) as 'spotify',
      providerPlaylistId: String(row.provider_playlist_id),
      name: String(row.name),
      syncedAt: row.synced_at instanceof Date ? row.synced_at.toISOString() : String(row.synced_at),
      tracks: tracksByPlaylist.get(String(row.id)) ?? [],
    }))
  }

  async deleteByProviderId(accountId: string, providerPlaylistId: string): Promise<boolean> {
    const deleted = await this.softDelete(
      this.db('spotify_playlists').where({
        account_id: accountId,
        provider_playlist_id: providerPlaylistId,
      }),
    )
    return deleted > 0
  }

  async deleteByAccount(accountId: string): Promise<number> {
    return this.softDelete(this.db('spotify_playlists').where({ account_id: accountId }))
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    return this.softDelete(this.db('spotify_playlists').where('synced_at', '<', new Date(cutoffMs)))
  }

  // Soft delete: a removed playlist and its songs are kept for analysis.
  private softDelete(query: Knex.QueryBuilder): Promise<number> {
    return query.whereNull('deleted_at').update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryPlaylistRepository implements PlaylistRepository {
  private playlists: PlaylistRecord[] = []

  async replaceForAccount(accountId: string, playlists: NewPlaylist[]): Promise<number> {
    this.playlists = this.playlists.filter((playlist) => playlist.accountId !== accountId)
    const syncedAt = new Date().toISOString()
    for (const playlist of playlists) {
      this.playlists.push({
        id: newId(),
        accountId,
        provider: 'spotify',
        providerPlaylistId: playlist.providerPlaylistId,
        name: playlist.name,
        syncedAt,
        tracks: playlist.tracks.map((track, position) => ({
          providerTrackId: track.providerTrackId,
          uri: track.uri,
          title: track.title,
          artist: track.artist,
          previewUrl: track.previewUrl ?? null,
          ...(track.durationMs == null ? {} : { durationMs: track.durationMs }),
          position,
        })),
      })
    }
    return playlists.length
  }

  async findByAccount(accountId: string): Promise<PlaylistRecord[]> {
    return this.playlists
      .filter((playlist) => playlist.accountId === accountId)
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async deleteByProviderId(accountId: string, providerPlaylistId: string): Promise<boolean> {
    const before = this.playlists.length
    this.playlists = this.playlists.filter(
      (playlist) =>
        !(playlist.accountId === accountId && playlist.providerPlaylistId === providerPlaylistId),
    )
    return this.playlists.length < before
  }

  async deleteByAccount(accountId: string): Promise<number> {
    const before = this.playlists.length
    this.playlists = this.playlists.filter((playlist) => playlist.accountId !== accountId)
    return before - this.playlists.length
  }

  async deleteOlderThan(cutoffMs: number): Promise<number> {
    const before = this.playlists.length
    this.playlists = this.playlists.filter((playlist) => Date.parse(playlist.syncedAt) >= cutoffMs)
    return before - this.playlists.length
  }
}
