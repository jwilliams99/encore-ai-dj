import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'

export type TrackPlayRecord = {
  id: string
  accountId: string
  trackId: string
  source: 'host' | 'request' | 'recommendation'
  genre: string
  playedAt: string
}

export type GenreAggregation = {
  genre: string
  count: number
}

export type PlayContext = { roomId: string | null; dj: string | null }

export interface TrackPlayRepository {
  recordPlay(
    accountId: string,
    trackId: string,
    source: 'host' | 'request' | 'recommendation',
    genre: string,
    // The room and DJ the play happened under (migration 0024).
    context?: PlayContext,
  ): Promise<TrackPlayRecord>
  findByAccount(accountId: string, limit?: number): Promise<TrackPlayRecord[]>
  getTopGenresByAccount(accountId: string, limit?: number): Promise<GenreAggregation[]>
}

export class KnexTrackPlayRepository implements TrackPlayRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async recordPlay(
    accountId: string,
    trackId: string,
    source: 'host' | 'request' | 'recommendation',
    genre: string,
    context?: PlayContext,
  ): Promise<TrackPlayRecord> {
    const id = randomBytes(16).toString('base64url')
    const [row] = await this.db('track_plays')
      .insert({
        id,
        account_id: accountId,
        track_id: trackId,
        source,
        genre,
        room_id: context?.roomId ?? null,
        dj: context?.dj ?? null,
      })
      .returning(['id', 'account_id', 'track_id', 'source', 'genre', 'played_at'])

    return {
      id: String(row.id),
      accountId: String(row.account_id),
      trackId: String(row.track_id),
      source: row.source as 'host' | 'request' | 'recommendation',
      genre: String(row.genre),
      playedAt: new Date(row.played_at).toISOString(),
    }
  }

  async findByAccount(accountId: string, limit = 50): Promise<TrackPlayRecord[]> {
    const rows = await this.db('track_plays')
      .where({ account_id: accountId })
      .orderBy('played_at', 'desc')
      .limit(limit)

    return rows.map((row) => ({
      id: String(row.id),
      accountId: String(row.account_id),
      trackId: String(row.track_id),
      source: row.source as 'host' | 'request' | 'recommendation',
      genre: String(row.genre),
      playedAt: new Date(row.played_at).toISOString(),
    }))
  }

  async getTopGenresByAccount(accountId: string, limit = 5): Promise<GenreAggregation[]> {
    const rows = await this.db('track_plays')
      .where({ account_id: accountId })
      .select('genre')
      .count('* as count')
      .groupBy('genre')
      .orderBy('count', 'desc')
      .limit(limit)

    return rows.map((row) => ({
      genre: String(row.genre),
      count: Number(row.count),
    }))
  }
}

export class InMemoryTrackPlayRepository implements TrackPlayRepository {
  private readonly plays: TrackPlayRecord[] = []

  async recordPlay(
    accountId: string,
    trackId: string,
    source: 'host' | 'request' | 'recommendation',
    genre: string,
  ): Promise<TrackPlayRecord> {
    const record: TrackPlayRecord = {
      id: randomBytes(16).toString('base64url'),
      accountId,
      trackId,
      source,
      genre,
      playedAt: new Date().toISOString(),
    }
    this.plays.unshift(record)
    return record
  }

  async findByAccount(accountId: string, limit = 50): Promise<TrackPlayRecord[]> {
    return this.plays.filter((p) => p.accountId === accountId).slice(0, limit)
  }

  async getTopGenresByAccount(accountId: string, limit = 5): Promise<GenreAggregation[]> {
    const counts = new Map<string, number>()
    for (const play of this.plays) {
      if (play.accountId === accountId) {
        counts.set(play.genre, (counts.get(play.genre) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .map(([genre, count]) => ({ genre, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
  }
}
