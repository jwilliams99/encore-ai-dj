import { createApi } from '../api.ts'
import type { Auth } from '../auth.ts'
import { resetConfigForTesting, setConfigForTesting } from '../config/index.ts'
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

test('only the authenticated listener can see the notice, authorise optional uses or leave', async (t) => {
  t.after(resetConfigForTesting)
  await isolated(async (db) => {
    const accounts = new KnexAccountRepository(db)
    const host = await accounts.upsertBySpotifyId('host', 'Host')
    const guest = await accounts.upsertBySpotifyId('guest', 'Guest')
    let user: typeof host | null = null
    const auth: Auth = {
      handle: async () => null,
      current: async () => user,
      accessToken: async () => null,
    }
    const time = Date.now()
    const clock = () => time
    setConfigForTesting({ server: { env: 'test' } })
    const api = createApi(auth, { syntheticEvidence: db, clock })
    const account = (data?: unknown, handler = api) =>
      handler(
        new Request('http://localhost/api/mi', {
          method: data ? 'POST' : 'GET',
          headers: { origin: 'http://localhost', 'content-type': 'application/json' },
          body: data ? JSON.stringify(data) : undefined,
        }),
      )
    assert.equal((await account()).status, 401)
    user = host
    assert.equal((await account(undefined, createApi(auth))).status, 404)
    assert.equal(
      (await account({ type: 'permission', purpose: 'core', allowed: false })).status,
      400,
    )
    assert.equal((await account({ type: 'notice', at: time })).status, 400)
    assert.equal((await account({ type: 'exit', accountId: guest.id })).status, 400)
    assert.equal(
      (await account({ type: 'permission', purpose: 'research', allowed: true })).status,
      409,
    )
    const { createEvidence } = await import('./evidence.ts')
    const mi = createEvidence(db, clock)
    const notice = {
      type: 'notice',
      at: time - 10,
      cohort: 'existing',
      joinedAt: time - 20,
      effectiveAt: time - 5,
      expiresAt: time + 1000,
      noticeVersion: 'example-1',
      policy: 'core-1',
      rights: 'fixture-1',
    } as const
    assert.equal(await mi.change(host.id, notice), true)
    const current = async () => {
      const response = await account()
      assert.equal(response.status, 200)
      return response.json()
    }
    const view = await current()
    assert.equal(view.eligible, true)
    assert.match(view.notice.text, /across rooms/)
    assert.equal(view.notice.version, notice.noticeVersion)
    assert.deepEqual(view.permissions, { research: false, commercial: false, disclosure: false })
    for (const allowed of [true, false]) {
      const r = await account({ type: 'permission', purpose: 'research', allowed })
      assert.equal(r.status, 200)
      assert.equal((await current()).permissions.research, allowed)
      assert.equal((await current()).eligible, true)
    }
    user = guest
    assert.equal((await current()).eligible, false)
    assert.equal((await current()).notice, null)
    user = host
    assert.equal((await account({ type: 'exit' })).status, 200)
    assert.equal((await current()).eligible, false)
    assert.equal(await mi.change(host.id, { ...notice, at: time, effectiveAt: time + 1 }), false)
    await assert.rejects(db.migrate.down({ name: '0026_mi_evidence.ts' }), /Preserve MI evidence/)
  })
})
