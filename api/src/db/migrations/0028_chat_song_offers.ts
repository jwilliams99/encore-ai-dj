import type { Knex } from 'knex'

export async function up(db: Knex) {
  await db.schema.alterTable('chat_messages', (table) => {
    table.jsonb('song_offer').nullable()
  })
}

export async function down(db: Knex) {
  // Knex runs this migration in a transaction. Hold off concurrent inserts
  // between checking for retained offers and dropping the empty column.
  await db.raw('LOCK TABLE chat_messages IN ACCESS EXCLUSIVE MODE')
  if (await db('chat_messages').whereNotNull('song_offer').first('id')) {
    throw new Error('Export saved song offers before rolling back chat storage')
  }
  await db.schema.alterTable('chat_messages', (table) => table.dropColumn('song_offer'))
}
