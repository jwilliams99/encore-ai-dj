import type { Knex } from 'knex'

export async function up(db: Knex) {
  await db.schema.createTable('guest_sessions', (table) => {
    table.string('key', 64).primary()
    table.string('account_id', 64).notNullable().unique().references('accounts.id')
    table.string('invitation_id', 64).notNullable().references('invitations.id').index()
    table.string('room_id', 64).notNullable().references('rooms.id').index()
    table.bigInteger('joined_at').notNullable()
    table.bigInteger('expires_at').notNullable().index()
  })
  // The earliest eligible chat context for this reply survives reconnects.
  await db.schema.alterTable('chat_messages', (table) =>
    table.bigInteger('context_since').nullable(),
  )
}

export async function down(db: Knex) {
  await db.schema.alterTable('chat_messages', (table) => table.dropColumn('context_since'))
  await db.schema.dropTable('guest_sessions')
}
