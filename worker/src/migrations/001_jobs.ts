import type { Knex } from 'knex'

export async function up(db: Knex) {
  await db.schema.createTable('worker_control', (t) => {
    t.integer('id').primary().checkIn(['1'])
    t.boolean('enabled').notNullable().defaultTo(false)
    t.integer('epoch').notNullable().defaultTo(1)
    t.integer('account_limit').notNullable().defaultTo(70)
    t.integer('global_limit').notNullable().defaultTo(700)
    t.boolean('guard')
  })
  await db('worker_control').insert({ id: 1 })
  await db.schema.createTable('worker_accounts', (t) => {
    t.string('owner', 32).primary()
    t.boolean('active').notNullable().defaultTo(true)
    t.boolean('guard')
  })
  await db.schema.createTable('worker_inputs', (t) => {
    t.uuid('id').primary()
    t.string('room', 32).notNullable()
    t.string('owner', 32)
      .notNullable()
      .references('owner')
      .inTable('worker_accounts')
      .onDelete('RESTRICT')
    t.integer('revision').notNullable()
    t.integer('epoch').notNullable()
    t.bigInteger('expires').notNullable()
    t.jsonb('question').notNullable()
    t.unique(['room', 'revision'])
    t.unique(['room', 'revision', 'id'])
  })
  await db.schema.createTable('worker_scopes', (t) => {
    t.string('room', 32).primary()
    t.integer('revision').notNullable()
    t.uuid('input_id').notNullable().unique()
    t.foreign(['room', 'revision', 'input_id'])
      .references(['room', 'revision', 'id'])
      .inTable('worker_inputs')
      .onDelete('RESTRICT')
    t.boolean('guard')
  })
  await db.schema.createTable('worker_jobs', (t) => {
    t.uuid('id').primary().references('id').inTable('worker_inputs').onDelete('RESTRICT')
    t.string('kind').notNullable().checkIn(['fixture'])
    t.string('version').notNullable()
    t.jsonb('state').notNullable()
    t.bigInteger('due')
    t.jsonb('computed')
    t.index(['due', 'id'])
  })
  await db.schema.createTable('worker_reservations', (t) => {
    t.uuid('job').primary().references('id').inTable('worker_jobs').onDelete('RESTRICT')
    t.string('owner', 32)
      .notNullable()
      .references('owner')
      .inTable('worker_accounts')
      .onDelete('RESTRICT')
    t.integer('day').notNullable()
    t.integer('units').notNullable()
    t.index(['day', 'owner'])
  })
  await db.schema.createTable('worker_calls', (t) => {
    t.string('id').primary()
    t.uuid('job')
      .notNullable()
      .references('job')
      .inTable('worker_reservations')
      .onDelete('RESTRICT')
      .index()
    t.string('model').notNullable()
    t.string('round').notNullable()
    t.string('version').notNullable()
    t.integer('input_units').notNullable()
    t.integer('output_units')
    t.integer('latency_ms')
    t.string('outcome').notNullable()
    t.jsonb('answer')
  })
  await db.schema.createTable('worker_snapshots', (t) => {
    t.uuid('job').primary().references('id').inTable('worker_jobs').onDelete('RESTRICT')
    t.jsonb('result').notNullable()
    t.string('version').notNullable()
    t.bigInteger('published').notNullable()
  })
}
export async function down(db: Knex) {
  if ((await db('worker_inputs').first()) || (await db('worker_accounts').first()))
    throw Error('Preserve recorded worker evidence before rollback')
  for (const table of [
    'worker_snapshots',
    'worker_calls',
    'worker_reservations',
    'worker_jobs',
    'worker_scopes',
    'worker_inputs',
    'worker_accounts',
    'worker_control',
  ])
    await db.schema.dropTable(table)
}
