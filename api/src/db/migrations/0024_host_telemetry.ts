import type { Knex } from 'knex'

// Host telemetry (owner direction, 28 December 2026): capture everything a host
// does to the music. Existing tables are extended; old rows keep nulls.
// - playback_events: where in the song and the queue, the song's source, where
//   in the app, before and after values, the related song, the room's DJ and
//   style, and whether an add replays a song already played in the room. Room
//   events with no song (a DJ change, closing the room) have no track_id.
// - mute_events: the room, DJ, style, song and where the mute was done.
// - track_plays: the room and DJ each play happened under.
// - dj_events: every custom DJ create, edit and delete, with what changed.
// Widths follow the existing columns (DJ names and styles are 64, song text
// 255, track ids 128).
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('playback_events', (table) => {
    table.string('track_id', 128).nullable().alter()
    table.integer('position_ms').nullable()
    table.integer('duration_ms').nullable()
    table.integer('from_index').nullable()
    table.integer('to_index').nullable()
    table.integer('queue_length').nullable()
    table.string('track_source', 16).nullable()
    table.string('origin', 32).nullable()
    table.string('value_before', 64).nullable()
    table.string('value_after', 64).nullable()
    table.string('related_track_id', 128).nullable()
    table.string('dj', 64).nullable()
    table.string('dj_style', 64).nullable()
    table.boolean('replay').nullable()
    table.index(['room_id', 'created_at'])
  })
  await knex.schema.alterTable('mute_events', (table) => {
    table.string('room_id', 64).nullable().references('id').inTable('rooms').onDelete('SET NULL')
    table.string('dj', 64).nullable()
    table.string('dj_style', 64).nullable()
    table.string('title', 255).nullable()
    table.string('artist', 255).nullable()
    table.string('origin', 32).nullable()
  })
  await knex.schema.alterTable('track_plays', (table) => {
    table.string('room_id', 64).nullable().references('id').inTable('rooms').onDelete('SET NULL')
    table.string('dj', 64).nullable()
  })
  await knex.schema.createTable('dj_events', (table) => {
    table.string('id', 64).primary()
    table
      .string('account_id', 64)
      .notNullable()
      .references('id')
      .inTable('accounts')
      .onDelete('CASCADE')
      .index()
    table.string('dj_id', 64).notNullable().index()
    table.string('dj_name', 64).notNullable()
    table.string('action', 16).notNullable() // 'create' | 'edit' | 'delete'
    table.jsonb('changed').notNullable().defaultTo('[]') // field names
    table.string('style_before', 64).nullable()
    table.string('style_after', 64).nullable()
    // djVersion fingerprints of the style and prompt, never the prompt text.
    table.string('version_before', 32).nullable()
    table.string('version_after', 32).nullable()
    table.integer('cover_interval_before').nullable()
    table.integer('cover_interval_after').nullable()
    table.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now()).notNullable()
    table.timestamp('deleted_at', { useTz: true }).nullable().index()
    table.check("?? in ('create', 'edit', 'delete')", ['action'], 'dj_events_action_check')
  })
}

export async function down(knex: Knex): Promise<void> {
  // Rolling back would drop recorded telemetry, so refuse while any exists.
  const recorded =
    (await knex('dj_events').select(knex.raw('1')).first()) ||
    (await knex('playback_events').whereNotNull('dj').select(knex.raw('1')).first()) ||
    (await knex('playback_events').whereNull('track_id').select(knex.raw('1')).first()) ||
    (await knex('mute_events').whereNotNull('origin').select(knex.raw('1')).first()) ||
    (await knex('track_plays').whereNotNull('dj').select(knex.raw('1')).first())
  if (recorded) {
    throw new Error('Host telemetry is kept for analysis: export it before rolling back')
  }
  await knex.schema.dropTable('dj_events')
  await knex.schema.alterTable('track_plays', (table) => {
    table.dropForeign(['room_id'])
    table.dropColumns('room_id', 'dj')
  })
  await knex.schema.alterTable('mute_events', (table) => {
    table.dropForeign(['room_id'])
    table.dropColumns('room_id', 'dj', 'dj_style', 'title', 'artist', 'origin')
  })
  await knex.schema.alterTable('playback_events', (table) => {
    table.dropIndex(['room_id', 'created_at'])
    table.dropColumns(
      'position_ms',
      'duration_ms',
      'from_index',
      'to_index',
      'queue_length',
      'track_source',
      'origin',
      'value_before',
      'value_after',
      'related_track_id',
      'dj',
      'dj_style',
      'replay',
    )
    table.string('track_id', 128).notNullable().alter()
  })
}
