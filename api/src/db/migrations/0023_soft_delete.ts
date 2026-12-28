import type { Knex } from 'knex'

// Every delete is a soft delete (owner direction, 28 December 2026): all data
// is kept for later analysis. A delete marks the row with deleted_at and the
// app stops returning it; nothing is erased.
// - Closing a room marks rooms.closed_at instead of deleting the row, so its
//   songs, chat, covers, invitations and playback events stay linked to it.
// - Queue entries are unique per room, DJ and song, so a removed entry cannot
//   stay in queue_items. Each played, removed or cleared entry is copied to
//   queue_item_history first, with why it left.
// - Custom DJ names stay unique among an account's live DJs only, so a deleted
//   DJ's name can be used again, and the custom DJ ceiling counts live DJs.
// Frozen literals: a migration never reads shared constants or live config.
const SOFT_DELETED = [
  'muted_tracks',
  'muted_artists',
  'track_likes',
  'like_events',
  'mute_events',
  'playback_events',
  'listening_events',
  'listening_items',
  'spotify_playlists',
  'spotify_playlist_tracks',
  'custom_djs',
  'room_tracks',
] as const
const DJ_LIMIT = 20
const LIVE_DJ_NAME_INDEX = 'custom_djs_account_live_name_unique'

function limitFunction(liveOnly: boolean): string {
  const live = liveOnly ? ' AND deleted_at IS NULL' : ''
  return `
    CREATE OR REPLACE FUNCTION check_max_djs_per_account() RETURNS TRIGGER AS $$
    BEGIN
      PERFORM 1 FROM accounts WHERE id = NEW.account_id FOR UPDATE;
      IF (SELECT count(*) FROM custom_djs WHERE account_id = NEW.account_id${live}) >= ${DJ_LIMIT} THEN
        RAISE EXCEPTION 'Maximum of ${DJ_LIMIT} custom DJs per account exceeded' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `
}

export async function up(knex: Knex): Promise<void> {
  for (const name of SOFT_DELETED) {
    await knex.schema.alterTable(name, (table) => {
      table.timestamp('deleted_at', { useTz: true }).nullable().index()
    })
  }
  await knex.schema.alterTable('rooms', (table) => {
    table.timestamp('closed_at', { useTz: true }).nullable().index()
  })
  await knex.schema.alterTable('custom_djs', (table) => {
    table.dropUnique(['account_id', 'name'])
    table.unique(['account_id', 'name'], {
      indexName: LIVE_DJ_NAME_INDEX,
      predicate: knex.whereNull('deleted_at'),
    })
  })
  await knex.raw(limitFunction(true))
  await knex.schema.createTable('queue_item_history', (table) => {
    table.string('id', 64).primary()
    table.string('room_id', 64).nullable().references('id').inTable('rooms').onDelete('SET NULL')
    table.string('track_id', 64).notNullable()
    table.string('dj', 64).nullable()
    table.string('added_by', 64).nullable()
    table.integer('position').notNullable()
    table.timestamp('queued_at', { useTz: true }).notNullable()
    table.timestamp('removed_at', { useTz: true }).defaultTo(knex.fn.now()).notNullable()
    // played, removed (by a person or the DJ) or cleared (the room closed).
    table.string('reason', 16).notNullable()
    table.index(['room_id', 'removed_at'])
  })
}

export async function down(knex: Knex): Promise<void> {
  const closed = await knex('rooms').whereNotNull('closed_at').select('id').first()
  const reused = await knex('custom_djs')
    .groupBy('account_id', 'name')
    .having(knex.raw('count(*) > 1'))
    .select('account_id')
    .first()
  let marked = false
  for (const name of SOFT_DELETED) {
    if (await knex(name).whereNotNull('deleted_at').select(knex.raw('1')).first()) marked = true
  }
  // Rolling back would bring soft-deleted rows back or erase them, so refuse.
  if (closed || reused || marked) {
    throw new Error(
      'Soft-deleted data is kept for analysis: export it before rolling back soft deletes',
    )
  }
  await knex.schema.dropTable('queue_item_history')
  await knex.raw(limitFunction(false))
  await knex.schema.alterTable('custom_djs', (table) => {
    table.dropIndex(['account_id', 'name'], LIVE_DJ_NAME_INDEX)
    table.unique(['account_id', 'name'])
  })
  await knex.schema.alterTable('rooms', (table) => {
    table.dropColumn('closed_at')
  })
  for (const name of SOFT_DELETED) {
    await knex.schema.alterTable(name, (table) => {
      table.dropColumn('deleted_at')
    })
  }
}
