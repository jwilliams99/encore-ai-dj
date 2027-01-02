import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import knex from 'knex'
import { simulate } from './src/council.ts'
import { leaseMs } from './src/lifecycle.ts'
import {
  migrations,
  grantRunner,
  submit,
  stop,
  exitAccount,
  openQueue,
  current,
} from './src/store.ts'

const connection = env.DATABASE_URL || {
  user: env.POSTGRES_USER,
  password: env.POSTGRES_PASSWORD,
  host: env.POSTGRES_HOST || '127.0.0.1',
  port: Number(env.POSTGRES_PORT || 5433),
  database: env.POSTGRES_DB,
}
const input = {
  from: 10,
  until: 20,
  candidates: ['A'],
  facts: [{ id: 1, candidate: 'A', signal: 'return', at: 12 }],
}
const request = (room = 'r', revision = 1, owner = 'host') => ({
  room,
  owner,
  revision,
  expires: 2_000_000,
  input,
})
async function fixture(t) {
  const name = 'sim_' + randomUUID().replaceAll('-', '')
  const db = knex({ client: 'pg', connection, searchPath: [name] })
  await db.schema.createSchema(name)
  const runner = knex({
    client: 'pg',
    connection,
    searchPath: [name],
    pool: {
      afterCreate(client, done) {
        client.query('set role "' + name + '"', (error) => done(error, client))
      },
    },
  })
  t.after(async () => {
    await runner.destroy()
    await db.schema.dropSchemaIfExists(name, true)
    await db.raw('drop role if exists ??', [name])
    await db.destroy()
  })
  await db.raw('create role ?? nologin', [name])
  await db.raw('grant usage on schema ?? to ??', [name, name])
  await db.migrate.latest(migrations)
  await grantRunner(db, name, name)
  let now = 100
  return {
    db,
    runner,
    clock: () => now,
    advance: (n) => {
      now += n
    },
    queue: openQueue(runner, () => now),
  }
}
test('restricted runner cannot change inputs, stop or read unrelated tables and rollback keeps evidence', async (t) => {
  const { runner, db, queue } = await fixture(t)
  await db.schema.createTable('private_sessions', (t) => t.string('key'))
  for (const op of [
    runner('private_sessions').select('*'),
    runner('worker_inputs').insert({ room: 'x' }),
    runner('worker_control').update({ enabled: true }),
    runner('worker_snapshots').del(),
  ]) {
    await assert.rejects(op, { code: '42501' })
  }
  await db.migrate.down(migrations)
  await db.migrate.latest(migrations)
  assert.equal(await db.schema.hasTable('private_sessions'), true)
  await grantRunner(db, await db.raw('select current_schema() as name').then((r) => r.rows[0].name))
  await submit(db, request())
  assert.equal(await queue.claim(), null)
  await stop(db, false)
  await submit(db, request('r', 2))
  assert.ok(await queue.claim())
  await assert.rejects(db.migrate.down(migrations), /preserve/i)
})
test('two claimants, two rooms and the last account and global slots cannot overspend', async (t) => {
  const { runner, db, clock, queue } = await fixture(t)
  const other = openQueue(runner, clock)
  await stop(db, false)
  await db('worker_control').update({ account_limit: 7, global_limit: 14 })
  await Promise.all([submit(db, request()), submit(db, request())])
  const winners = (await Promise.all([queue.claim(), other.claim()])).filter(Boolean)
  assert.equal(winners.length, 1)
  await submit(db, request('b'))
  const pair = [winners[0], await other.claim()]
  const paths = await Promise.all(pair.map((c) => queue.run(c)))
  assert.deepEqual(paths.sort(), ['council', 'fallback'])
  await submit(db, request('c', 1, 'second'))
  await submit(db, request('d', 1, 'third'))
  const claims = await Promise.all([queue.claim(), other.claim()])
  assert.ok(claims.every(Boolean))
  assert.deepEqual((await Promise.all(claims.map((c) => queue.run(c)))).sort(), [
    'council',
    'fallback',
  ])
  assert.equal((await db('worker_calls')).length, 14)
  assert.equal(await current(db, 'other', 'r', clock()), null)
  assert.equal(await submit(db, request()), false)
  assert.equal(await queue.claim(), null)
})
test('crash before work and after computation, late publication and retries do not charge twice', async (t) => {
  const { db, runner, queue, clock, advance } = await fixture(t)
  await stop(db, false)
  await submit(db, request())
  const lost = await queue.claim()
  advance(leaseMs)
  const restarted = openQueue(runner, clock)
  const second = await restarted.claim()
  assert.notEqual(second.token, lost.token)
  assert.equal(await queue.run(lost), 'stale')
  let calls = 0
  const count = (r) => {
    calls++
    return simulate(r)
  }
  assert.equal(await restarted.compute(second, count), true)
  assert.equal(await current(db, 'host', 'r', clock()), null)
  advance(leaseMs)
  const third = await queue.claim()
  assert.equal(await restarted.publish(second), 'stale')
  assert.equal(await queue.run(third, count), 'council')
  assert.equal(await queue.publish(third), 'stale')
  assert.equal(calls, 7)
  assert.equal((await db('worker_snapshots')).length, 1)
  assert.equal((await current(db, 'host', 'r', clock())).claims.length, 1)
  assert.equal((await db('worker_reservations')).length, 1)
  await submit(db, request('z'))
  const attempt = await queue.claim()
  assert.ok(await queue.retry(attempt))
  assert.equal(await queue.claim(), null)
  advance(1000)
  assert.ok(await queue.claim())
})
test('coalescing supersedes running work and exit cancels a late chair and hides published results', async (t) => {
  const { db, clock, queue } = await fixture(t)
  await stop(db, false)
  await submit(db, request())
  const old = await queue.claim()
  await submit(db, request('r', 3))
  assert.equal(await submit(db, request('r', 2)), false)
  assert.equal(await queue.run(old), 'stale')
  assert.equal(await queue.run(await queue.claim()), 'council')
  assert.ok(await current(db, 'host', 'r', clock()))
  await submit(db, request('new'))
  let sent = 0
  assert.equal(
    await queue.run(await queue.claim(), async (r) => {
      sent++
      if (r.round === 'chair') await exitAccount(db, 'host')
      return simulate(r)
    }),
    'stale',
  )
  assert.equal(sent, 7)
  assert.equal(await current(db, 'host', 'r', clock()), null)
  assert.equal(await submit(db, request('r', 4)), false)
  assert.equal((await db('worker_snapshots')).length, 1)
})
test('pause, expired rights and ownership changes invalidate old claims and snapshots', async (t) => {
  const { db, queue, advance, clock } = await fixture(t)
  await stop(db, false)
  await submit(db, { ...request(), expires: 150 })
  const claim = await queue.claim()
  advance(51)
  assert.equal(await queue.run(claim), 'stale')
  await submit(db, request('r', 2))
  assert.equal(await queue.run(await queue.claim()), 'council')
  await submit(db, request('r', 3, 'second'))
  assert.equal(await current(db, 'host', 'r', clock()), null)
  const old = await queue.claim()
  await stop(db, true)
  assert.equal(await queue.claim(), null)
  await stop(db, false)
  assert.equal(await queue.run(old), 'stale')
  assert.equal(await current(db, 'second', 'r', clock()), null)
})
test('a lost response cannot reissue a charged call and later rounds never start', async (t) => {
  const { db, queue, advance } = await fixture(t)
  await stop(db, false)
  await submit(db, request())
  const old = await queue.claim()
  let count = 0
  assert.equal(
    await queue.run(old, (r) => {
      if (++count === 3) advance(leaseMs)
      return simulate(r)
    }),
    'stale',
  )
  assert.equal(
    await queue.run(await queue.claim(), (r) => {
      count++
      return simulate(r)
    }),
    'fallback',
  )
  assert.equal(count, 3)
  assert.equal((await db('worker_calls')).length, 3)
})

test('a result that expires while the read is pending stays hidden', async (t) => {
  const { db, queue, clock, advance } = await fixture(t)
  await stop(db, false)
  await submit(db, { ...request(), expires: 150 })
  assert.equal(await queue.run(await queue.claim()), 'council')
  t.mock.method(Date, 'now', clock)
  assert.equal((await current(db, 'host', 'r')).path, 'council')
  const pending = current(db, 'host', 'r')
  advance(50)
  assert.equal(await pending, null)
})

test('a late commit is picked up and a replacement during review fences publication', async (t) => {
  const { db, clock, queue } = await fixture(t)
  await stop(db, false)
  const early = await db.transaction(async (tx) => {
    assert.ok(await submit(tx, request('a')))
    assert.ok(await submit(db, request('z', 1, 'other')))
    const committed = await queue.claim()
    assert.ok(committed)
    assert.equal(await queue.claim(), null)
    return committed
  })
  assert.equal(await queue.run(early), 'council')
  const claim = await queue.claim()
  assert.ok(claim)
  let changed = false
  const outcome = await queue.run(claim, async (r) => {
    if (!changed && r.round === 'review') {
      changed = true
      await submit(db, request('a', 2))
    }
    return simulate(r)
  })
  assert.ok(changed)
  assert.equal(outcome, 'stale')
  assert.equal(await current(db, 'host', 'a', clock()), null)
  assert.equal(await queue.run(await queue.claim()), 'council')
  assert.equal((await db('worker_snapshots')).length, 2)
  assert.equal((await current(db, 'other', 'z', clock())).path, 'council')
})
