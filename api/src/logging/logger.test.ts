import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  createLogger,
  createMemorySink,
  getLogContext,
  runWithLogContext,
  redact,
  type LogRecord,
  type MemorySink,
} from './index.ts'

function parseJsonLine(line: string): LogRecord {
  return JSON.parse(line) as LogRecord
}

test('logger emits structured JSON envelope with required fields', () => {
  const sink = createMemorySink()
  const log = createLogger({
    service: 'encore-api',
    env: 'test',
    component: 'unit',
    sink,
    format: 'json',
  })

  log.info('hello structured world', { route: '/api/health' })

  assert.equal(sink.lines.length, 1)
  const record = parseJsonLine(sink.lines[0]!)
  assert.equal(typeof record.ts, 'string')
  assert.ok(!Number.isNaN(Date.parse(record.ts)), 'ts must be an ISO-8601 timestamp')
  assert.equal(record.level, 'info')
  assert.equal(record.msg, 'hello structured world')
  assert.equal(record.service, 'encore-api')
  assert.equal(record.env, 'test')
  assert.equal(record.component, 'unit')
  assert.equal(record.request_id, undefined)
  assert.equal(record.route, '/api/health')
})

test('logger levels write debug, info, warn and error records', () => {
  const sink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'levels', sink })

  log.debug('d')
  log.info('i')
  log.warn('w')
  log.error('e')

  assert.deepEqual(
    sink.lines.map((line) => parseJsonLine(line).level),
    ['debug', 'info', 'warn', 'error'],
  )
  assert.deepEqual(
    sink.lines.map((line) => parseJsonLine(line).msg),
    ['d', 'i', 'w', 'e'],
  )
})

test('trace sits below debug and is written only when the level allows it', () => {
  const sink = createMemorySink()
  const quiet = createLogger({ service: 'encore-api', env: 'test', sink })
  quiet.trace('t')
  quiet.debug('d')
  assert.deepEqual(
    sink.lines.map((line) => parseJsonLine(line).level),
    ['debug'],
    'the default level (debug) keeps trace off and debug on',
  )
  sink.clear()
  const tracing = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  tracing.trace('t', { detail: 1 })
  tracing.child({ component: 'dj-picker' }).trace('child')
  assert.deepEqual(
    sink.lines.map((line) => [parseJsonLine(line).level, parseJsonLine(line).msg]),
    [
      ['trace', 't'],
      ['trace', 'child'],
    ],
    'a child keeps its parent level',
  )
  sink.clear()
  const warnOnly = createLogger({ service: 'encore-api', env: 'test', sink, level: 'warn' })
  warnOnly.trace('t')
  warnOnly.debug('d')
  warnOnly.info('i')
  warnOnly.warn('w')
  warnOnly.error('e')
  assert.deepEqual(
    sink.lines.map((line) => parseJsonLine(line).level),
    ['warn', 'error'],
  )
})

test('child logger inherits bindings and can override component', () => {
  const sink = createMemorySink()
  const parent = createLogger({
    service: 'encore-api',
    env: 'test',
    component: 'http',
    sink,
    bindings: { region: 'ap-southeast-2' },
  })
  const child = parent.child({ component: 'auth', account_id: 'acc_1' })

  child.info('child event')

  const record = parseJsonLine(sink.lines[0]!)
  assert.equal(record.component, 'auth')
  assert.equal(record.region, 'ap-southeast-2')
  assert.equal(record.account_id, 'acc_1')
  assert.equal(record.service, 'encore-api')
})

function databaseFixture(protocol: 'postgres' | 'postgresql') {
  const url = new URL(protocol + '://db.invalid/encore')
  url.username = 'fixture'
  url.password = randomUUID()
  return url.href
}

test('redaction masks authorization headers, tokens, cookies and secrets in objects', () => {
  const input = {
    authorization: 'Bearer super-secret-token',
    Authorization: 'Basic abcdef',
    cookie: 'encore_session=raw-session-value',
    Cookie: 'other=value',
    access_token: 'tok_live_abcdef',
    refresh_token: 'ref_live_abcdef',
    api_key: randomUUID(),
    apiKey: 'keyCamelCase',
    client_secret: 'shh-secret',
    password: 'hunter2',
    db_url: databaseFixture('postgres'),
    database_url: databaseFixture('postgresql'),
    DATABASE_URL: databaseFixture('postgres'),
    nested: {
      token: 'nested-token-value',
      safe: 'visible',
      headers: {
        authorization: 'Bearer nested',
      },
    },
    list: [{ secret: 'list-secret' }, { ok: true }],
  }

  const redacted = redact(input) as typeof input

  assert.equal(redacted.authorization, '[REDACTED]')
  assert.equal(redacted.Authorization, '[REDACTED]')
  assert.equal(redacted.cookie, '[REDACTED]')
  assert.equal(redacted.Cookie, '[REDACTED]')
  assert.equal(redacted.access_token, '[REDACTED]')
  assert.equal(redacted.refresh_token, '[REDACTED]')
  assert.equal(redacted.api_key, '[REDACTED]')
  assert.equal(redacted.apiKey, '[REDACTED]')
  assert.equal(redacted.client_secret, '[REDACTED]')
  assert.equal(redacted.password, '[REDACTED]')
  assert.equal(redacted.db_url, '[REDACTED]')
  assert.equal(redacted.database_url, '[REDACTED]')
  assert.equal(redacted.DATABASE_URL, '[REDACTED]')
  assert.equal(redacted.nested.token, '[REDACTED]')
  assert.equal(redacted.nested.safe, 'visible')
  assert.equal(redacted.nested.headers.authorization, '[REDACTED]')
  assert.equal(redacted.list[0]!.secret, '[REDACTED]')
  assert.equal(redacted.list[1]!.ok, true)
})

test('redaction masks high-entropy secrets and canary values inside strings', () => {
  const canary = 'ENCORE_SECRET_CANARY_VALUE_DO_NOT_LOG'
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const jwt = [encode({ typ: 'JWT', alg: 'none' }), encode({ sub: 'fixture' }), 'fixture'].join('.')
  const bearerLine = 'Authorization: Bearer encore_test_token_abcdefghijklmnopqrstuvwxyz012345'
  const dbLine = 'connecting with ' + databaseFixture('postgres')
  const cookieLine = 'Cookie: encore_session=abc123; Path=/'

  assert.equal(redact(canary), '[REDACTED]')
  assert.equal(redact(jwt), '[REDACTED]')
  assert.match(String(redact(`token=${jwt}`)), /\[REDACTED\]/)
  assert.match(String(redact(bearerLine)), /\[REDACTED\]/)
  assert.equal(String(redact(bearerLine)).includes('encore_test_token_'), false)
  assert.equal(redact(dbLine), 'connecting with [REDACTED]')
  assert.match(String(redact(cookieLine)), /\[REDACTED\]/)
  assert.equal(String(redact(cookieLine)).includes('abc123'), false)
})

test('logger redacts sensitive fields before writing records', () => {
  const sink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'redact', sink })

  log.error('auth failed', {
    authorization: 'Bearer leak-me',
    cookie: 'session=raw',
    detail: 'ok-to-see',
    nested: { access_token: 'tok_abc' },
  })

  const line = sink.lines[0]!
  assert.equal(line.includes('leak-me'), false)
  assert.equal(line.includes('session=raw'), false)
  assert.equal(line.includes('tok_abc'), false)
  const record = parseJsonLine(line)
  assert.equal(record.authorization, '[REDACTED]')
  assert.equal(record.cookie, '[REDACTED]')
  assert.equal(record.detail, 'ok-to-see')
  assert.equal((record.nested as { access_token: string }).access_token, '[REDACTED]')
})

test('AsyncLocalStorage propagates request_id and account_id into log records', async () => {
  const sink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'als', sink })

  await runWithLogContext({ request_id: 'req-123', account_id: 'acc-9' }, async () => {
    assert.deepEqual(getLogContext(), { request_id: 'req-123', account_id: 'acc-9' })
    log.info('inside context')
    await Promise.resolve()
    log.warn('still inside')
  })

  assert.equal(getLogContext(), undefined)

  const first = parseJsonLine(sink.lines[0]!)
  const second = parseJsonLine(sink.lines[1]!)
  assert.equal(first.request_id, 'req-123')
  assert.equal(first.account_id, 'acc-9')
  assert.equal(second.request_id, 'req-123')
  assert.equal(second.account_id, 'acc-9')
  assert.equal(first.msg, 'inside context')
  assert.equal(second.msg, 'still inside')
})

test('nested runWithLogContext merges and restores outer context', async () => {
  const sink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'nested', sink })

  await runWithLogContext({ request_id: 'outer', account_id: 'a1' }, async () => {
    log.info('outer-before')
    await runWithLogContext({ account_id: 'a2', room_id: 'r1' }, async () => {
      const ctx = getLogContext()
      assert.equal(ctx?.request_id, 'outer')
      assert.equal(ctx?.account_id, 'a2')
      assert.equal(ctx?.room_id, 'r1')
      log.info('inner')
    })
    const restored = getLogContext()
    assert.equal(restored?.request_id, 'outer')
    assert.equal(restored?.account_id, 'a1')
    assert.equal(restored?.room_id, undefined)
    log.info('outer-after')
  })

  assert.deepEqual(
    sink.lines.map((line) => {
      const r = parseJsonLine(line)
      return { msg: r.msg, request_id: r.request_id, account_id: r.account_id, room_id: r.room_id }
    }),
    [
      { msg: 'outer-before', request_id: 'outer', account_id: 'a1', room_id: undefined },
      { msg: 'inner', request_id: 'outer', account_id: 'a2', room_id: 'r1' },
      { msg: 'outer-after', request_id: 'outer', account_id: 'a1', room_id: undefined },
    ],
  )
})

test('memory sink captures lines without writing to console', () => {
  const originalLog = console.log
  const originalError = console.error
  const consoleLines: string[] = []
  console.log = (...args: unknown[]) => {
    consoleLines.push(args.map(String).join(' '))
  }
  console.error = (...args: unknown[]) => {
    consoleLines.push(args.map(String).join(' '))
  }

  try {
    const sink = createMemorySink()
    const log = createLogger({ service: 'encore-api', env: 'test', component: 'sink', sink })
    log.info('captured only')
    log.error('also captured')

    assert.equal(sink.lines.length, 2)
    assert.equal(consoleLines.length, 0)
    assert.equal(parseJsonLine(sink.lines[0]!).msg, 'captured only')
    assert.equal(parseJsonLine(sink.lines[1]!).msg, 'also captured')
  } finally {
    console.log = originalLog
    console.error = originalError
  }
})

test('pretty format is human-readable and still redacts secrets', () => {
  const sink = createMemorySink()
  const log = createLogger({
    service: 'encore-api',
    env: 'test',
    component: 'pretty',
    sink,
    format: 'pretty',
  })

  log.warn('pretty event', { authorization: 'Bearer secret', ok: 1 })

  assert.equal(sink.lines.length, 1)
  const line = sink.lines[0]!
  assert.match(line, /WARN/)
  assert.match(line, /pretty event/)
  assert.equal(line.includes('Bearer secret'), false)
  assert.match(line, /\[REDACTED\]/)
})

test('error objects are serialised with name and message without leaking stacks by default', () => {
  const sink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'errors', sink })
  const err = new Error('Database pool exhausted')
  err.name = 'PoolError'

  log.error('handler failed', { err })

  const record = parseJsonLine(sink.lines[0]!)
  const logged = record.err as { name: string; message: string; stack?: string }
  assert.equal(logged.name, 'PoolError')
  assert.equal(logged.message, 'Database pool exhausted')
  assert.equal(logged.stack, undefined)
})

test('createMemorySink clear resets captured lines for isolated assertions', () => {
  const sink: MemorySink = createMemorySink()
  const log = createLogger({ service: 'encore-api', env: 'test', component: 'clear', sink })
  log.info('one')
  assert.equal(sink.lines.length, 1)
  sink.clear()
  assert.equal(sink.lines.length, 0)
  log.info('two')
  assert.equal(sink.lines.length, 1)
  assert.equal(parseJsonLine(sink.lines[0]!).msg, 'two')
})
