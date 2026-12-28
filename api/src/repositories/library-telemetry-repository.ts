import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'

export type LikedSongRecord = {
  id: string
  accountId: string
  provider: 'spotify'
  providerTrackId: string
  title: string
  artist: string
  addedAt: string | null
  syncedAt: string
}

export type DjTrackEventRecord = {
  id: string
  roomId: string | null
  accountId: string
  djId: string | null
  trackId: string
  event: 'recommended' | 'accepted' | 'skipped'
  createdAt: string
}

export type MutedTrackRecord = {
  id: string
  accountId: string
  trackId: string
  title: string
  artist: string
  reason: string | null
  createdAt: string
  expiresAt: string | null
  albumArtUrl: string | null
}

export interface LikedSongRepository {
  upsertBatch(
    accountId: string,
    items: Array<{
      providerTrackId: string
      title: string
      artist: string
      addedAt?: string | null
    }>,
  ): Promise<number>
  findByAccount(accountId: string, limit?: number): Promise<LikedSongRecord[]>
}

export interface DjTrackEventRepository {
  recordEvent(event: {
    roomId?: string | null
    accountId: string
    djId?: string | null
    trackId: string
    event: 'recommended' | 'accepted' | 'skipped'
  }): Promise<DjTrackEventRecord>
  findByAccount(accountId: string, limit?: number): Promise<DjTrackEventRecord[]>
}

export interface MutedTrackRepository {
  muteTrack(data: {
    accountId: string
    trackId: string
    title: string
    artist: string
    reason?: string | null
    expiresAt?: string | null
    albumArtUrl?: string | null
  }): Promise<MutedTrackRecord>
  unmuteTrack(accountId: string, trackId: string): Promise<boolean>
  findActiveMuted(accountId: string, now?: number): Promise<MutedTrackRecord[]>
  isMuted(accountId: string, trackId: string, now?: number): Promise<boolean>
}

export class InMemoryLikedSongRepository implements LikedSongRepository {
  private items: LikedSongRecord[] = []

  async upsertBatch(
    accountId: string,
    items: Array<{
      providerTrackId: string
      title: string
      artist: string
      addedAt?: string | null
    }>,
  ): Promise<number> {
    const now = new Date().toISOString()
    let count = 0
    for (const item of items) {
      const idx = this.items.findIndex(
        (e) =>
          e.accountId === accountId &&
          e.provider === 'spotify' &&
          e.providerTrackId === item.providerTrackId,
      )
      const record: LikedSongRecord = {
        id: idx >= 0 ? this.items[idx].id : randomUUID(),
        accountId,
        provider: 'spotify',
        providerTrackId: item.providerTrackId,
        title: item.title,
        artist: item.artist,
        addedAt: item.addedAt ?? null,
        syncedAt: now,
      }
      if (idx >= 0) {
        this.items[idx] = record
      } else {
        this.items.push(record)
      }
      count++
    }
    return count
  }

  async findByAccount(accountId: string, limit = 100): Promise<LikedSongRecord[]> {
    return this.items.filter((item) => item.accountId === accountId).slice(0, limit)
  }
}

export class InMemoryDjTrackEventRepository implements DjTrackEventRepository {
  private events: DjTrackEventRecord[] = []

  async recordEvent(event: {
    roomId?: string | null
    accountId: string
    djId?: string | null
    trackId: string
    event: 'recommended' | 'accepted' | 'skipped'
  }): Promise<DjTrackEventRecord> {
    const record: DjTrackEventRecord = {
      id: randomUUID(),
      roomId: event.roomId ?? null,
      accountId: event.accountId,
      djId: event.djId ?? null,
      trackId: event.trackId,
      event: event.event,
      createdAt: new Date().toISOString(),
    }
    this.events.push(record)
    return record
  }

  async findByAccount(accountId: string, limit = 100): Promise<DjTrackEventRecord[]> {
    return this.events
      .filter((e) => e.accountId === accountId)
      .slice(-limit)
      .reverse()
  }
}

export class InMemoryMutedTrackRepository implements MutedTrackRepository {
  private muted: MutedTrackRecord[] = []

  async muteTrack(data: {
    accountId: string
    trackId: string
    title: string
    artist: string
    reason?: string | null
    expiresAt?: string | null
    albumArtUrl?: string | null
  }): Promise<MutedTrackRecord> {
    const idx = this.muted.findIndex(
      (m) => m.accountId === data.accountId && m.trackId === data.trackId,
    )
    const record: MutedTrackRecord = {
      id: idx >= 0 ? this.muted[idx].id : randomUUID(),
      accountId: data.accountId,
      trackId: data.trackId,
      title: data.title,
      artist: data.artist,
      reason: data.reason ?? null,
      createdAt: new Date().toISOString(),
      expiresAt: data.expiresAt ?? null,
      // Muting again without a cover keeps the one already known.
      albumArtUrl: data.albumArtUrl ?? (idx >= 0 ? this.muted[idx].albumArtUrl : null),
    }
    if (idx >= 0) {
      this.muted[idx] = record
    } else {
      this.muted.push(record)
    }
    return record
  }

  async unmuteTrack(accountId: string, trackId: string): Promise<boolean> {
    const prevLen = this.muted.length
    this.muted = this.muted.filter((m) => !(m.accountId === accountId && m.trackId === trackId))
    return this.muted.length < prevLen
  }

  async findActiveMuted(accountId: string, now = Date.now()): Promise<MutedTrackRecord[]> {
    return this.muted.filter(
      (m) => m.accountId === accountId && (!m.expiresAt || new Date(m.expiresAt).getTime() > now),
    )
  }

  async isMuted(accountId: string, trackId: string, now = Date.now()): Promise<boolean> {
    return this.muted.some(
      (m) =>
        m.accountId === accountId &&
        m.trackId === trackId &&
        (!m.expiresAt || new Date(m.expiresAt).getTime() > now),
    )
  }
}

export class KnexLikedSongRepository implements LikedSongRepository {
  private knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async upsertBatch(
    accountId: string,
    items: Array<{
      providerTrackId: string
      title: string
      artist: string
      addedAt?: string | null
    }>,
  ): Promise<number> {
    if (items.length === 0) return 0
    let count = 0
    for (const item of items) {
      await this.knex('liked_songs')
        .insert({
          id: randomUUID(),
          account_id: accountId,
          provider: 'spotify',
          provider_track_id: item.providerTrackId,
          title: item.title,
          artist: item.artist,
          added_at: item.addedAt ? new Date(item.addedAt) : null,
          synced_at: this.knex.fn.now(),
        })
        .onConflict(['account_id', 'provider', 'provider_track_id'])
        .merge(['title', 'artist', 'added_at', 'synced_at'])
      count++
    }
    return count
  }

  async findByAccount(accountId: string, limit = 100): Promise<LikedSongRecord[]> {
    const rows = await this.knex('liked_songs')
      .where({ account_id: accountId })
      .orderBy('synced_at', 'desc')
      .limit(limit)
    return rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      provider: r.provider,
      providerTrackId: r.provider_track_id,
      title: r.title,
      artist: r.artist,
      addedAt: r.added_at ? new Date(r.added_at).toISOString() : null,
      syncedAt: new Date(r.synced_at).toISOString(),
    }))
  }
}

export class KnexDjTrackEventRepository implements DjTrackEventRepository {
  private knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async recordEvent(event: {
    roomId?: string | null
    accountId: string
    djId?: string | null
    trackId: string
    event: 'recommended' | 'accepted' | 'skipped'
  }): Promise<DjTrackEventRecord> {
    const id = randomUUID()
    const [inserted] = await this.knex('dj_track_events')
      .insert({
        id,
        room_id: event.roomId ?? null,
        account_id: event.accountId,
        dj_id: event.djId ?? null,
        track_id: event.trackId,
        event: event.event,
        created_at: this.knex.fn.now(),
      })
      .returning('*')
    return {
      id: inserted.id,
      roomId: inserted.room_id,
      accountId: inserted.account_id,
      djId: inserted.dj_id,
      trackId: inserted.track_id,
      event: inserted.event,
      createdAt: new Date(inserted.created_at).toISOString(),
    }
  }

  async findByAccount(accountId: string, limit = 100): Promise<DjTrackEventRecord[]> {
    const rows = await this.knex('dj_track_events')
      .where({ account_id: accountId })
      .orderBy('created_at', 'desc')
      .limit(limit)
    return rows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      accountId: r.account_id,
      djId: r.dj_id,
      trackId: r.track_id,
      event: r.event,
      createdAt: new Date(r.created_at).toISOString(),
    }))
  }
}

export class KnexMutedTrackRepository implements MutedTrackRepository {
  private knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async muteTrack(data: {
    accountId: string
    trackId: string
    title: string
    artist: string
    reason?: string | null
    expiresAt?: string | null
    albumArtUrl?: string | null
  }): Promise<MutedTrackRecord> {
    const id = randomUUID()
    const [record] = await this.knex('muted_tracks')
      .insert({
        id,
        account_id: data.accountId,
        track_id: data.trackId,
        title: data.title,
        artist: data.artist,
        reason: data.reason ?? null,
        created_at: this.knex.fn.now(),
        expires_at: data.expiresAt ? new Date(data.expiresAt) : null,
        album_art_url: data.albumArtUrl ?? null,
        deleted_at: null,
      })
      .onConflict(['account_id', 'track_id'])
      // Muting again without a cover keeps the one already stored; muting an
      // unmuted song again brings its row back.
      .merge([
        'deleted_at',
        'title',
        'artist',
        'reason',
        'expires_at',
        ...(data.albumArtUrl ? ['album_art_url'] : []),
      ])
      .returning('*')
    return {
      id: record.id,
      accountId: record.account_id,
      trackId: record.track_id,
      title: record.title,
      artist: record.artist,
      reason: record.reason,
      createdAt: new Date(record.created_at).toISOString(),
      expiresAt: record.expires_at ? new Date(record.expires_at).toISOString() : null,
      albumArtUrl: record.album_art_url ?? null,
    }
  }

  async unmuteTrack(accountId: string, trackId: string): Promise<boolean> {
    // Soft delete: the row is kept for analysis.
    const count = await this.knex('muted_tracks')
      .where({ account_id: accountId, track_id: trackId })
      .whereNull('deleted_at')
      .update({ deleted_at: this.knex.fn.now() })
    return count > 0
  }

  async findActiveMuted(accountId: string, now = Date.now()): Promise<MutedTrackRecord[]> {
    const nowDate = new Date(now)
    const rows = await this.knex('muted_tracks')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .andWhere((builder) => {
        builder.whereNull('expires_at').orWhere('expires_at', '>', nowDate)
      })
      .orderBy('created_at', 'desc')
    return rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      trackId: r.track_id,
      title: r.title,
      artist: r.artist,
      reason: r.reason,
      createdAt: new Date(r.created_at).toISOString(),
      expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
      albumArtUrl: r.album_art_url ?? null,
    }))
  }

  async isMuted(accountId: string, trackId: string, now = Date.now()): Promise<boolean> {
    const nowDate = new Date(now)
    const [row] = await this.knex('muted_tracks')
      .where({ account_id: accountId, track_id: trackId })
      .whereNull('deleted_at')
      .andWhere((builder) => {
        builder.whereNull('expires_at').orWhere('expires_at', '>', nowDate)
      })
      .limit(1)
    return !!row
  }
}
