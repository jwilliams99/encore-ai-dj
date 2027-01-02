import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { z } from 'zod'
import { question, version, maxCalls, type Question } from './council.ts'
import { due, type State } from './lifecycle.ts'

export const migrations = {
  directory: fileURLToPath(new URL('./migrations', import.meta.url)),
  extension: 'ts',
  tableName: 'worker_migrations',
}
const label = z.string().regex(/^[a-z0-9-]{1,32}$/)
const demand = z.strictObject({
  room: label,
  owner: label,
  revision: z.int().positive().max(2147483647),
  expires: z.int().positive(),
  input: question,
})
export type Input = {
  id: string
  room: string
  owner: string
  revision: number
  expires: string
  epoch: number
  question: Question
}
type Limits = { enabled: boolean; epoch: number; global_limit: number; account_limit: number }

// Row locking requires UPDATE on at least one column. The guard has no meaning or authority.
export async function grantRunner(db: Knex, role: string, schema = role) {
  await db.raw('grant usage on schema ?? to ??', [schema, role])
  for (const table of ['worker_control', 'worker_scopes', 'worker_accounts']) {
    await db.raw('grant select, update (guard) on ??.?? to ??', [schema, table, role])
  }
  await db.raw('grant select on ??.worker_inputs to ??', [schema, role])
  for (const table of ['worker_reservations', 'worker_snapshots', 'worker_jobs', 'worker_calls']) {
    await db.raw('grant select, insert on ??.?? to ??', [schema, table, role])
  }
  await db.raw('grant update (state, due, computed) on ??.worker_jobs to ??', [schema, role])
  await db.raw(
    'grant update (outcome, answer, output_units, latency_ms) on ??.worker_calls to ??',
    [schema, role],
  )
}

export async function stop(db: Knex, paused: boolean) {
  await db('worker_control')
    .where({ id: 1, enabled: paused })
    .update({ enabled: !paused })
    .increment('epoch', 1)
}
export async function exitAccount(db: Knex, owner: string) {
  await db('worker_accounts')
    .insert({ owner, active: false })
    .onConflict('owner')
    .merge({ active: false })
}

// Only the operator writes fictional demand. A revision freezes the entire room, policy and evidence window.
export async function submit(db: Knex, data: z.infer<typeof demand>) {
  const { room, owner, revision, expires, input } = demand.parse(data)
  return db.transaction(async (trx) => {
    const control = await trx('worker_control').forShare().first()
    if (!control.enabled) return false
    await trx('worker_accounts').insert({ owner }).onConflict().ignore()
    if (!(await trx('worker_accounts').where({ owner, active: true }).forShare().first()))
      return false
    // Serialise even the first update to a room. This lock lives only for the transaction.
    await trx.raw('select pg_advisory_xact_lock(hashtext(?))', [room])
    const previous = await trx('worker_scopes').where({ room }).forUpdate().first()
    if (previous && revision <= previous.revision) return false
    const id = randomUUID()
    await trx('worker_inputs').insert({
      id,
      owner,
      room,
      revision,
      epoch: control.epoch,
      expires,
      question: input,
    })
    await trx('worker_scopes').insert({ room, revision, input_id: id }).onConflict('room').merge()
    return true
  })
}

// The scope pointer is a durable per-room cursor. Anti-join also finds commits arriving out of order.
export async function reconcile(db: Knex, now: number) {
  const batch = 16
  const rows = await db('worker_scopes as s')
    .join('worker_inputs as i', 's.input_id', 'i.id')
    .join('worker_control as c', 'c.epoch', 'i.epoch')
    .join('worker_accounts as a', 'a.owner', 'i.owner')
    .leftJoin('worker_jobs as j', 'j.id', 'i.id')
    .whereNull('j.id')
    .where('i.expires', '>', now)
    .where({ 'a.active': true, 'c.enabled': true })
    .orderBy('s.room')
    .limit(batch)
    .select('i.id')
  const state: State = { phase: 'queued' }
  if (rows.length)
    await db('worker_jobs')
      .insert(rows.map(({ id }) => ({ id, kind: 'fixture', version, state, due: due(state) })))
      .onConflict('id')
      .ignore()
}

export async function authority(db: Knex, id: string, clock: () => number, reserving = false) {
  const query = db('worker_control').where({ id: 1 })
  const control: Limits = await (reserving ? query.forUpdate() : query.forShare()).first()
  if (!control.enabled) return null
  const row: Input = await db('worker_inputs').where({ id, epoch: control.epoch }).first()
  if (!row) return null
  const account = await db('worker_accounts')
    .where({ owner: row.owner, active: true })
    .forShare()
    .first()
  const current = await db('worker_scopes').where({ input_id: id }).forShare().first()
  return account && current && Number(row.expires) > clock() ? { row, control } : null
}

export async function current(db: Knex, owner: string, room: string, now?: number) {
  const clock = () => now ?? Date.now()
  return db.transaction(async (trx) => {
    const selected = await trx('worker_scopes').where({ room }).first()
    if (!selected) return null
    const auth = await authority(trx, selected.input_id, clock)
    if (!auth || auth.row.owner !== owner) return null
    const snapshot = await trx('worker_snapshots').where({ job: auth.row.id, version }).first()
    return Number(auth.row.expires) > clock() ? (snapshot?.result ?? null) : null
  })
}

export const dayOf = (now: number) => Math.floor(now / 86_400_000)
// Held under the control row lock. One simulated unit covers a full bounded dispatch.
// Keep worst-case reservations even when a call times out or execution stops early.
export async function reserve(db: Knex, row: Input, limits: Limits, now: number) {
  const day = dayOf(now)
  const existing = await db('worker_reservations').where({ job: row.id }).first()
  if (existing) return existing.day === day
  const daily = db('worker_reservations').where({ day })
  const total = await daily.clone().sum('units as used').first()
  const account = await daily.clone().where({ owner: row.owner }).sum('units as used').first()
  if (
    Number(total?.used) + maxCalls > limits.global_limit ||
    Number(account?.used) + maxCalls > limits.account_limit
  )
    return false
  await db('worker_reservations').insert({ job: row.id, owner: row.owner, day, units: maxCalls })
  return true
}
