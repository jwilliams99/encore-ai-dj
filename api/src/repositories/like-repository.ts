import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import type { LikeEvent } from '@encore/contracts'

// Each account's liked songs, and every like and unlike with everything known
// about the song (migration 0022). Private to the account.
export type LikedSong = {
  trackId: string
  title: string
  artist: string
  albumArtUrl: string | null
}
export type NewLikeEvent = Omit<LikeEvent, 'id' | 'createdAt'>

export interface LikeRepository {
  setLiked(accountId: string, song: LikedSong, liked: boolean): Promise<void>
  /** Newest first. */
  likedTrackIds(accountId: string): Promise<string[]>
  recordEvent(event: NewLikeEvent): Promise<LikeEvent>
  /** Newest first. */
  findEvents(accountId: string, limit: number): Promise<LikeEvent[]>
  deleteEvents(accountId: string): Promise<number>
}

type EventRow = {
  id: string
  account_id: string
  room_id: string | null
  actor_class: LikeEvent['actorClass']
  action: LikeEvent['action']
  source: LikeEvent['source']
  dj: string
  dj_genre: string | null
  track_id: string
  uri: string | null
  title: string
  artist: string
  genre: string | null
  album_art_url: string | null
  duration_ms: number | null
  preview_url: string | null
  playing: boolean
  queue_position: number | null
  added_by: string | null
  track_source: string | null
  created_at: Date | string
}

const toEvent = (row: EventRow): LikeEvent => ({
  id: row.id,
  accountId: row.account_id,
  roomId: row.room_id,
  actorClass: row.actor_class,
  action: row.action,
  source: row.source,
  dj: row.dj,
  djGenre: row.dj_genre,
  trackId: row.track_id,
  uri: row.uri,
  title: row.title,
  artist: row.artist,
  genre: row.genre,
  albumArtUrl: row.album_art_url,
  durationMs: row.duration_ms,
  previewUrl: row.preview_url,
  playing: row.playing,
  queuePosition: row.queue_position,
  addedBy: row.added_by,
  trackSource: row.track_source,
  createdAt: new Date(row.created_at).toISOString(),
})

const newestFirst = [
  { column: 'created_at', order: 'desc' },
  { column: 'id', order: 'desc' },
] as const

export class KnexLikeRepository implements LikeRepository {
  private readonly knex: Knex

  constructor(knex: Knex) {
    this.knex = knex
  }

  async setLiked(accountId: string, song: LikedSong, liked: boolean): Promise<void> {
    if (!liked) {
      // Soft delete: an unlike keeps the row for analysis.
      await this.knex('track_likes')
        .where({ account_id: accountId, track_id: song.trackId })
        .whereNull('deleted_at')
        .update({ deleted_at: this.knex.fn.now() })
      return
    }
    await this.knex('track_likes')
      .insert({
        id: randomUUID(),
        account_id: accountId,
        track_id: song.trackId,
        title: song.title,
        artist: song.artist,
        album_art_url: song.albumArtUrl,
        created_at: this.knex.fn.now(),
        deleted_at: null,
      })
      .onConflict(['account_id', 'track_id'])
      // Liking an unliked song again brings its row back, as the newest like.
      .merge(['title', 'artist', 'album_art_url', 'created_at', 'deleted_at'])
  }

  async likedTrackIds(accountId: string): Promise<string[]> {
    const rows: Array<{ track_id: string }> = await this.knex('track_likes')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .orderBy([...newestFirst])
      .select('track_id')
    return rows.map((row) => row.track_id)
  }

  async recordEvent(event: NewLikeEvent): Promise<LikeEvent> {
    const [row] = await this.knex('like_events')
      .insert({
        id: randomUUID(),
        account_id: event.accountId,
        room_id: event.roomId,
        actor_class: event.actorClass,
        action: event.action,
        source: event.source,
        dj: event.dj,
        dj_genre: event.djGenre,
        track_id: event.trackId,
        uri: event.uri,
        title: event.title,
        artist: event.artist,
        genre: event.genre,
        album_art_url: event.albumArtUrl,
        duration_ms: event.durationMs,
        preview_url: event.previewUrl,
        playing: event.playing,
        queue_position: event.queuePosition,
        added_by: event.addedBy,
        track_source: event.trackSource,
      })
      .returning('*')
    return toEvent(row)
  }

  async findEvents(accountId: string, limit: number): Promise<LikeEvent[]> {
    const rows = await this.knex('like_events')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .orderBy([...newestFirst])
      .limit(limit)
    return rows.map(toEvent)
  }

  async deleteEvents(accountId: string): Promise<number> {
    return this.knex('like_events')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .update({ deleted_at: this.knex.fn.now() })
  }
}

export class InMemoryLikeRepository implements LikeRepository {
  private liked: Array<LikedSong & { accountId: string }> = []
  private events: LikeEvent[] = []

  async setLiked(accountId: string, song: LikedSong, liked: boolean): Promise<void> {
    this.liked = this.liked.filter(
      (l) => !(l.accountId === accountId && l.trackId === song.trackId),
    )
    if (liked) this.liked.push({ accountId, ...song })
  }

  async likedTrackIds(accountId: string): Promise<string[]> {
    return this.liked
      .filter((l) => l.accountId === accountId)
      .reverse()
      .map((l) => l.trackId)
  }

  async recordEvent(event: NewLikeEvent): Promise<LikeEvent> {
    const stored = { id: randomUUID(), createdAt: new Date().toISOString(), ...event }
    this.events.push(stored)
    return { ...stored }
  }

  async findEvents(accountId: string, limit: number): Promise<LikeEvent[]> {
    return this.events
      .filter((event) => event.accountId === accountId)
      .reverse()
      .slice(0, limit)
      .map((event) => ({ ...event }))
  }

  async deleteEvents(accountId: string): Promise<number> {
    const before = this.events.length
    this.events = this.events.filter((event) => event.accountId !== accountId)
    return before - this.events.length
  }
}
