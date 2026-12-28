import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDb, createDbConfig, getDb, closeDb } from '../db/connection.ts'
import { KnexAccountRepository } from './account-repository.ts'
import { SOFT_DELETE_COLUMNS } from './live.ts'
import { KnexSignInEventRepository } from './sign-in-event-repository.ts'

test('sign-ins are soft-delete telemetry, kept forever', () => {
  assert.equal(SOFT_DELETE_COLUMNS.sign_in_events, 'deleted_at')
})

test('KnexSignInEventRepository records each sign-in in PostgreSQL, with no session data', async () => {
  const db = getDb()
  const schemaName = 'signin_test_' + Date.now()
  await db.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
  const testDb = createDb({ ...createDbConfig(), searchPath: [schemaName] })
  await testDb.migrate.latest()
  try {
    const account = await new KnexAccountRepository(testDb).upsertBySpotifyId('sp-si', 'Signer')
    const repo = new KnexSignInEventRepository(testDb)
    await repo.record({ accountId: account.id, provider: 'spotify' })
    await repo.record({ accountId: account.id, provider: 'spotify' })
    const events = await repo.all()
    assert.equal(events.length, 2)
    assert.ok(events.every((event) => event.accountId === account.id))
    assert.ok(events.every((event) => event.provider === 'spotify'))
    // Telemetry only: no session key, token or other credential is stored.
    const columns = Object.keys(await testDb('sign_in_events').columnInfo()).sort()
    assert.deepEqual(columns, ['account_id', 'created_at', 'deleted_at', 'id', 'provider'])
  } finally {
    await testDb.destroy()
    await db.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await closeDb()
  }
})
