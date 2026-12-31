import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { createDb, createDbConfig } from '../db/connection.ts'
import { KnexAccountRepository } from '../repositories/account-repository.ts'
import { KnexPlaybackEventRepository } from '../repositories/playback-event-repository.ts'

async function isolated(run: (db: Knex) => Promise<void>) {
  const schema = 'mi_' + randomUUID().replaceAll('-', '')
  const admin = createDb()
  const db = createDb({ ...createDbConfig(), searchPath: [schema] })
  try {
    await admin.schema.createSchema(schema)
    await db.migrate.latest()
    await run(db)
  } finally {
    await db.destroy()
    try {
      await admin.schema.dropSchemaIfExists(schema, true)
    } finally {
      await admin.destroy()
    }
  }
}

test('0026 supports fresh databases, populated upgrades and lossless rollback without importing history', async () => {
  await isolated(async (db) => {
    const tables = ['mi_access', 'mi_permissions', 'mi_exposures', 'mi_attempts', 'mi_observations']
    for (const table of tables) assert.equal(await db.schema.hasTable(table), true, table)
    await db.migrate.down({ name: '0026_mi_evidence.ts' })
    for (const table of tables) assert.equal(await db.schema.hasTable(table), false)
    const host = await new KnexAccountRepository(db).upsertBySpotifyId('fixture', 'Fixture')
    const events = new KnexPlaybackEventRepository(db)
    const legacy = await events.recordEvent({
      accountId: host.id,
      trackId: null,
      actorClass: 'host',
      kind: 'room-close',
    })
    await db.migrate.latest()
    assert.deepEqual(await events.findByAccount(host.id), [legacy])
    assert.deepEqual(await db('mi_observations').select('*'), [])
  })
})
