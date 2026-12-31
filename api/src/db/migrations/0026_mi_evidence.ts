import type { Knex } from 'knex'

const tables = [
  'mi_access',
  'mi_rights_requests',
  'mi_permissions',
  'mi_exposures',
  'mi_attempts',
  'mi_observations',
]

// Accounts serialise policy changes and evidence writes. IDs are opaque and
// scoped by the access revision. No backfill from pre-notice playback.
function scope(table: Knex.CreateTableBuilder) {
  table.string('account_id', 64).notNullable().references('id').inTable('accounts')
  table.integer('revision').notNullable()
  table.timestamp('deleted_at', { useTz: true }).nullable()
  table.timestamp('created_at', { useTz: true }).notNullable()
}
const key = ['account_id', 'revision']
function link(t: Knex.CreateTableBuilder) {
  scope(t)
  t.foreign(key).references(key).inTable('mi_access')
}
export async function up(db: Knex) {
  await db.schema.createTable('mi_access', (t) => {
    scope(t)
    t.primary(key)
    t.jsonb('access').notNullable()
  })
  await db.schema.createTable('mi_rights_requests', (t) => {
    t.string('account_id', 64).notNullable().references('id').inTable('accounts')
    t.string('request', 24).notNullable()
    t.timestamp('created_at', { useTz: true }).notNullable()
    t.timestamp('deleted_at', { useTz: true }).nullable()
    t.primary(['account_id', 'request'])
    t.check("?? in ('access','correction','objection','restriction','erasure')", ['request'])
  })
  await db.schema.createTable('mi_permissions', (t) => {
    link(t)
    t.string('purpose', 24).notNullable()
    t.integer('version').notNullable()
    t.boolean('allowed').notNullable()
    t.primary([...key, 'purpose', 'version'])
    t.check("?? in ('research','commercial','disclosure')", ['purpose'])
  })
  await db.schema.createTable('mi_exposures', (t) => {
    link(t)
    t.uuid('id').primary()
    t.bigIncrements('sequence', { primaryKey: false })
    t.uuid('decision_id').notNullable().unique()
    t.string('room_id', 64).notNullable().references('id').inTable('rooms')
    t.integer('room_revision').notNullable()
    t.string('dj', 64).notNullable()
    t.string('recording', 128).notNullable()
    t.string('source', 16).notNullable()
    t.jsonb('context').notNullable()
    t.index([...key, 'room_id', 'created_at'])
    t.unique([...key, 'id'])
  })
  await db.schema.createTable('mi_attempts', (t) => {
    link(t)
    t.uuid('id').primary()
    t.uuid('exposure_id').notNullable()
    t.foreign([...key, 'exposure_id'])
      .references([...key, 'id'])
      .inTable('mi_exposures')
    t.string('event_id', 64).notNullable().unique().references('id').inTable('playback_events')
    t.integer('room_revision').notNullable()
    t.unique([...key, 'exposure_id', 'id'])
  })
  await db.schema.createTable('mi_observations', (t) => {
    link(t)
    t.uuid('id').primary()
    t.uuid('exposure_id').notNullable()
    t.foreign([...key, 'exposure_id'])
      .references([...key, 'id'])
      .inTable('mi_exposures')
    t.uuid('attempt_id').nullable()
    t.foreign([...key, 'exposure_id', 'attempt_id'])
      .references([...key, 'exposure_id', 'id'])
      .inTable('mi_attempts')
    t.string('event_id', 64).nullable().unique().references('id').inTable('playback_events')
    t.string('queue_id', 64).nullable().unique()
    t.string('kind', 24).notNullable()
    t.timestamp('occurred_at', { useTz: true }).notNullable()
    t.unique(['attempt_id', 'kind'])
    t.index([...key, 'exposure_id', 'kind'])
    t.unique(['exposure_id', 'kind'], {
      predicate: db.queryBuilder().whereNull('attempt_id'),
      indexName: 'mi_exposure_once',
    })
  })
}

export async function down(db: Knex) {
  for (const table of tables) {
    if (await db(table).first()) throw new Error('Preserve MI evidence before rolling back')
  }
  for (const table of [...tables].reverse()) await db.schema.dropTable(table)
}
