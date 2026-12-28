import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { live, withDeleted } from './live.ts'
import type { RoomTrack } from '@encore/contracts'

export type RoomTrackSource = 'seed' | 'host' | 'request'

// Flattened record: `id` is the provider track ID, so tracks round-trip as
// RoomTrack once source/addedBy/createdAt are stripped by the API layer.
export type RoomTrackRecord = RoomTrack & {
  source: RoomTrackSource
  addedBy: string | null
  createdAt: string
}

export interface RoomTrackRepository {
  upsert(
    roomId: string,
    track: RoomTrack,
    source: RoomTrackSource,
    addedBy?: string | null,
  ): Promise<RoomTrackRecord>
  findByRoom(roomId: string): Promise<RoomTrackRecord[]>
  deleteByRoom(roomId: string): Promise<number>
}

function buildRecord(
  track: RoomTrack,
  source: RoomTrackSource,
  addedBy: string | null,
  existing?: RoomTrackRecord,
): RoomTrackRecord {
  return {
    ...track,
    albumArtUrl: track.albumArtUrl ?? existing?.albumArtUrl,
    previewUrl: track.previewUrl ?? null,
    genre: track.genre ?? null,
    source,
    addedBy,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  }
}

function mapRoomTrackRow(row: Record<string, unknown>): RoomTrackRecord {
  return {
    id: String(row.track_id),
    provider: 'spotify',
    uri: String(row.uri),
    title: String(row.title),
    artist: String(row.artist),
    ...(row.album_art_url == null ? {} : { albumArtUrl: String(row.album_art_url) }),
    previewUrl: row.preview_url == null ? null : String(row.preview_url),
    ...(row.duration_ms == null ? {} : { durationMs: Number(row.duration_ms) }),
    genre: row.genre == null ? null : String(row.genre),
    source: row.source as RoomTrackSource,
    addedBy: row.added_by == null ? null : String(row.added_by),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  }
}

export class KnexRoomTrackRepository implements RoomTrackRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async upsert(
    roomId: string,
    track: RoomTrack,
    source: RoomTrackSource,
    addedBy?: string | null,
  ): Promise<RoomTrackRecord> {
    const id = randomBytes(16).toString('base64url')
    const [row] = await withDeleted(this.db, 'room_tracks')
      .insert({
        id,
        room_id: roomId,
        track_id: track.id,
        provider: track.provider,
        uri: track.uri,
        title: track.title,
        artist: track.artist,
        album_art_url: track.albumArtUrl ?? null,
        preview_url: track.previewUrl ?? null,
        duration_ms: track.durationMs ?? null,
        genre: track.genre ?? null,
        source,
        added_by: addedBy ?? null,
        deleted_at: null,
      })
      .onConflict(['room_id', 'track_id'])
      .merge([
        'deleted_at',
        'provider',
        'uri',
        'title',
        'artist',
        ...(track.albumArtUrl ? ['album_art_url'] : []),
        'preview_url',
        'duration_ms',
        'genre',
        'source',
        'added_by',
      ])
      .returning('*')
    return mapRoomTrackRow(row)
  }

  async findByRoom(roomId: string): Promise<RoomTrackRecord[]> {
    const rows = await live(this.db, 'room_tracks')
      .where({ room_id: roomId })
      .orderBy('created_at', 'asc')
      .orderBy('track_id', 'asc')
    return rows.map(mapRoomTrackRow)
  }

  async deleteByRoom(roomId: string): Promise<number> {
    // Soft delete: a closed room's songs are kept for analysis.
    return live(this.db, 'room_tracks')
      .where({ room_id: roomId })
      .update({ deleted_at: this.db.fn.now() })
  }
}

export class InMemoryRoomTrackRepository implements RoomTrackRepository {
  // Keyed by room + track. Entries for rooms evicted by quota may
  // orphan here; acceptable for the in-memory stack since DELETE /api/party
  // calls deleteByRoom explicitly.
  private readonly entries = new Map<string, RoomTrackRecord>()

  private key(roomId: string, trackId: string): string {
    return `${roomId}\u0000${trackId}`
  }

  async upsert(
    roomId: string,
    track: RoomTrack,
    source: RoomTrackSource,
    addedBy?: string | null,
  ): Promise<RoomTrackRecord> {
    const key = this.key(roomId, track.id)
    const record = buildRecord(track, source, addedBy ?? null, this.entries.get(key))
    this.entries.set(key, record)
    return record
  }

  async findByRoom(roomId: string): Promise<RoomTrackRecord[]> {
    const prefix = `${roomId}\u0000`
    const records: RoomTrackRecord[] = []
    for (const [key, record] of this.entries) {
      if (key.startsWith(prefix)) records.push(record)
    }
    return records.sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )
  }

  async deleteByRoom(roomId: string): Promise<number> {
    const prefix = `${roomId}\u0000`
    let deleted = 0
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key)
        deleted += 1
      }
    }
    return deleted
  }
}

// Strip persistence metadata so room-track records round-trip as RoomTrack values.
export const toRoomTrack = (record: RoomTrackRecord): RoomTrack => ({
  id: record.id,
  provider: record.provider,
  uri: record.uri,
  title: record.title,
  artist: record.artist,
  ...(record.albumArtUrl ? { albumArtUrl: record.albumArtUrl } : {}),
  previewUrl: record.previewUrl ?? null,
  ...(record.durationMs === undefined ? {} : { durationMs: record.durationMs }),
  genre: record.genre ?? null,
})

// Track metadata belongs to the room, but an unplayed request belongs to its DJ.
export function tracksForDj(
  records: readonly RoomTrackRecord[],
  requests: readonly string[],
  currentId: string | null,
): RoomTrack[] {
  const active = new Set(requests)
  return records
    .filter((track) => track.source !== 'request' || track.id === currentId || active.has(track.id))
    .map(toRoomTrack)
}
