import type { Knex } from 'knex'

// Sign-ins are kept as telemetry only (owner direction, 28 December 2026).
// Sessions are credentials and are removed on sign-out and expiry; this table
// records that an account signed in, and when, with no session key or token.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('sign_in_events', (table) => {
    table.string('id', 64).primary()
    table
      .string('account_id', 64)
      .notNullable()
      .references('id')
      .inTable('accounts')
      .onDelete('CASCADE')
    table.string('provider', 16).notNullable()
    table.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now()).notNullable()
    table.timestamp('deleted_at', { useTz: true }).nullable().index()
    table.index(['account_id', 'created_at'])
  })
}

export async function down(knex: Knex): Promise<void> {
  // Rolling back would drop recorded telemetry, so refuse while any exists.
  if (await knex('sign_in_events').select(knex.raw('1')).first()) {
    throw new Error('Sign-in telemetry is kept for analysis: export it before rolling back')
  }
  await knex.schema.dropTable('sign_in_events')
}
