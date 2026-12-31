import type { Knex } from 'knex'

// User-generated data, telemetry and chat logs are only soft-deleted (owner
// direction, 28 December 2026): a deleted row is marked and kept for analysis.
// Sessions are credentials, the deliberate exception (hard-delete.test.ts).
// These are the tables, each with the column that marks it.
export const SOFT_DELETE_COLUMNS = {
  chat_messages: 'deleted_at',
  custom_djs: 'deleted_at',
  dj_events: 'deleted_at',
  like_events: 'deleted_at',
  listening_events: 'deleted_at',
  listening_items: 'deleted_at',
  mi_access: 'deleted_at',
  mi_attempts: 'deleted_at',
  mi_exposures: 'deleted_at',
  mi_observations: 'deleted_at',
  mi_permissions: 'deleted_at',
  mi_rights_requests: 'deleted_at',
  mute_events: 'deleted_at',
  muted_artists: 'deleted_at',
  muted_tracks: 'deleted_at',
  playback_events: 'deleted_at',
  room_tracks: 'deleted_at',
  rooms: 'closed_at',
  sign_in_events: 'deleted_at',
  spotify_playlist_tracks: 'deleted_at',
  spotify_playlists: 'deleted_at',
  track_likes: 'deleted_at',
} as const
export type SoftDeletedTable = keyof typeof SOFT_DELETE_COLUMNS

// The one way to read or change the rows people can see: deleted rows (and
// closed rooms) are left out. A guard test fails if repository code queries one
// of these tables any other way.
export function live(db: Knex, table: SoftDeletedTable) {
  return db(table).whereNull(`${table}.${SOFT_DELETE_COLUMNS[table]}`)
}

// Every row, deleted or not. Only for inserts and upserts (which may bring a
// deleted row back), and for deliberate reads of deleted rows.
export function withDeleted(db: Knex, table: SoftDeletedTable) {
  return db(table)
}

// Soft-deletes the live rows the query selects and returns how many it marked.
export function softDelete(
  db: Knex,
  table: SoftDeletedTable,
  where: (query: ReturnType<typeof live>) => ReturnType<typeof live>,
): Promise<number> {
  return where(live(db, table)).update({ [SOFT_DELETE_COLUMNS[table]]: db.fn.now() })
}
