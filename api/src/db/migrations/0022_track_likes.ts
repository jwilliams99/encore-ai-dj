import type { Knex } from 'knex'

// Likes (thumbs up on the playing song or a song in Coming up).
// - track_likes: the songs each account has liked now, which fills the icon.
// - like_events: every like and unlike, with everything known about the song,
//   the DJ and the time. Kept forever (owner direction, 26 December 2026) and
//   outliving their room, like playback events.
// Widths follow the room track contract (roomTrackSchema); covers and preview
// links are text, as in room_tracks.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('track_likes', (table) => {
    table.string('id', 64).primary()
    table
      .string('account_id', 64)
      .notNullable()
      .references('id')
      .inTable('accounts')
      .onDelete('CASCADE')
    table.string('track_id', 64).notNullable()
    table.string('title', 255).notNullable()
    table.string('artist', 255).notNullable()
    table.text('album_art_url')
    table.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now()).notNullable()
    table.unique(['account_id', 'track_id'])
  })
  await knex.schema.createTable('like_events', (table) => {
    table.string('id', 64).primary()
    table
      .string('account_id', 64)
      .notNullable()
      .references('id')
      .inTable('accounts')
      .onDelete('CASCADE')
      .index()
    table.string('room_id', 64).references('id').inTable('rooms').onDelete('SET NULL')
    table.string('actor_class', 16).notNullable()
    table.string('action', 16).notNullable()
    table.string('source', 16).notNullable()
    table.string('dj', 64).notNullable()
    table.string('dj_genre', 64)
    table.string('track_id', 64).notNullable().index()
    table.string('uri', 128)
    table.string('title', 255).notNullable()
    table.string('artist', 255).notNullable()
    table.string('genre', 64)
    table.text('album_art_url')
    table.integer('duration_ms')
    table.text('preview_url')
    table.boolean('playing').notNullable()
    table.integer('queue_position')
    table.string('added_by', 64)
    table.string('track_source', 16)
    table.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now()).notNullable()
    table.check("?? in ('like', 'unlike')", ['action'], 'like_events_action_check')
    table.check("?? in ('player', 'queue')", ['source'], 'like_events_source_check')
    table.check("?? in ('host', 'guest')", ['actor_class'], 'like_events_actor_check')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('like_events')
  await knex.schema.dropTableIfExists('track_likes')
}
