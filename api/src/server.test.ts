import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { closeDb, createDb, createDbConfig, getDb } from './db/connection.ts'
import { resetConfigForTesting, setConfigForTesting } from './config/index.ts'
import { startServer } from './server.ts'

test('startServer executes pending database migrations before listening', async () => {
  const rootDb = getDb()
  const schemaName = 'server_boot_test_' + Date.now()
  await rootDb.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  let server: Server | undefined

  try {
    // Before server start, the schema is unmigrated
    const beforeAccounts = await testDb.schema.hasTable('accounts')
    assert.equal(beforeAccounts, false, 'accounts table should not exist before migration')

    // startServer should run migrations and start listening on an ephemeral port
    server = await startServer({ db: testDb, port: 0, host: '127.0.0.1' })

    // After server start, migrations must have run
    const afterAccounts = await testDb.schema.hasTable('accounts')
    assert.equal(afterAccounts, true, 'accounts table must exist after startServer migration')
    const afterSessions = await testDb.schema.hasTable('sessions')
    assert.equal(afterSessions, true, 'sessions table must exist after startServer migration')
    const afterConnections = await testDb.schema.hasTable('listening_connections')
    assert.equal(
      afterConnections,
      true,
      'listening_connections table must exist after startServer migration',
    )

    // Verify HTTP server is listening
    assert.ok(server.listening, 'server must be listening')
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve) => server!.close(() => resolve()))
    }
    await testDb.destroy()
    await rootDb.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
  }
})

test('startServer configures graceful shutdown and closes db on stop signal', async () => {
  const rootDb = getDb()
  const schemaName = 'server_shutdown_test_' + Date.now()
  await rootDb.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  let closed = false
  const server = await startServer({
    db: testDb,
    port: 0,
    host: '127.0.0.1',
    onClose: async () => {
      closed = true
      await testDb.destroy()
    },
  })
  assert.ok(server.listening)

  try {
    // startServer should attach a stop/shutdown helper
    assert.equal(typeof (server as unknown as { stop?: () => Promise<void> }).stop, 'function')
    await (server as unknown as { stop: () => Promise<void> }).stop()
    assert.equal(server.listening, false, 'server should stop listening after shutdown')
    assert.equal(closed, true, 'onClose cleanup callback should be executed on shutdown')
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (!closed) {
      await testDb.destroy()
    }
    await rootDb.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
  }
})

test('shutdown handles stop rejection cleanly without unhandled rejection', async () => {
  const rootDb = getDb()
  const schemaName = 'server_shutdown_error_test_' + Date.now()
  await rootDb.raw(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)

  const testDb = createDb({
    ...createDbConfig(),
    searchPath: [schemaName],
  })

  let server: Server | undefined
  const errors: unknown[] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => {
    errors.push(args)
  }

  try {
    server = await startServer({
      db: testDb,
      port: 0,
      host: '127.0.0.1',
      onClose: async () => {
        throw new Error('simulated cleanup rejection')
      },
    })

    // Emit SIGTERM to trigger shutdown
    process.emit('SIGTERM')

    // Wait a brief tick for async shutdown promise chain to settle
    await new Promise((resolve) => setTimeout(resolve, 50))

    assert.equal(process.exitCode, 1, 'process.exitCode must be set to 1 on shutdown error')
    assert.ok(
      errors.some((err) => String(err).includes('simulated cleanup rejection')),
      'shutdown error must be caught and logged to console.error',
    )
  } finally {
    console.error = originalError
    process.exitCode = undefined
    if (server?.listening) {
      await new Promise<void>((resolve) => server!.close(() => resolve()))
    }
    await testDb.destroy().catch(() => {})
    await rootDb.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
  }
})

test('Spotify catalogue diagnostics name missing settings once at startup without exposing values', async (t) => {
  const root = getDb()
  const schema = 'catalogue_startup_' + Date.now()
  await root.schema.createSchema(schema)
  const db = createDb({ ...createDbConfig(), searchPath: [schema] })
  t.after(async () => {
    resetConfigForTesting()
    await db.destroy()
    await root.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema])
    await closeDb()
  })
  const warnings = t.mock.method(console, 'error', () => {})
  for (const [spotifyClientId, spotifyClientSecret, missing] of [
    ['example-client', '', 'SPOTIFY_CLIENT_SECRET'],
    ['', 'example-secret', 'SPOTIFY_CLIENT_ID'],
    ['example-client', 'example-secret', ''],
  ]) {
    setConfigForTesting({
      secrets: { spotifyClientId, spotifyClientSecret },
      server: { logLevel: 'warn', logFormat: 'json' },
    })
    warnings.mock.resetCalls()
    const server = await startServer({ db, port: 0, host: '127.0.0.1', onClose: async () => {} })
    try {
      assert.ok(server.listening)
      const logs = warnings.mock.calls.map(({ arguments: args }) => args.join(' '))
      const diagnostic = logs.filter((line) => line.includes('spotify_catalogue_unavailable'))
      assert.equal(diagnostic.length, missing ? 1 : 0)
      if (missing) assert.deepEqual(JSON.parse(diagnostic[0]).missing, [missing])
      assert.doesNotMatch(logs.join(' '), /example-client|example-secret/)
    } finally {
      await server.stop()
    }
  }
})
