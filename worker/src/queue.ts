import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import {
  council,
  simulate,
  version,
  type Adapter,
  type Journal,
  type Request,
  type Result,
} from './council.ts'
import { authority, reconcile, reserve, dayOf } from './database.ts'
import { transition, due, owns, type Event, type State } from './lifecycle.ts'

type Claim = { id: string; token: string }
type Job = { id: string; version: string; state: State; computed: Result | null }
async function move(db: Knex, job: Job, event: Event) {
  const { state, rejected } = transition(job.state, event)
  if (rejected) {
    console.debug('worker transition rejected', rejected.reason, event.type)
    return null
  }
  await db('worker_jobs')
    .where({ id: job.id })
    .update({ state, due: due(state) })
  return state
}
const locked = (db: Knex, id: string): Promise<Job | undefined> =>
  db('worker_jobs').where({ id }).forUpdate().first()
const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data))

export function openQueue(db: Knex, clock = Date.now) {
  async function claim() {
    await reconcile(db, clock())
    return db.transaction(async (trx) => {
      const job: Job = await trx('worker_jobs')
        .where('due', '<=', clock())
        .orderBy(['due', 'id'])
        .forUpdate()
        .skipLocked()
        .first()
      if (!job) return null
      const token = randomUUID()
      const valid = job.version === version && (await authority(trx, job.id, clock))
      const next = await move(
        trx,
        job,
        valid ? { type: 'take', token, now: clock() } : { type: 'cancel', now: clock() },
      )
      return next?.phase === 'claimed' ? { id: job.id, token } : null
    })
  }
  async function retry(c: Claim) {
    return db.transaction(async (trx) => {
      const job = await locked(trx, c.id)
      return !!job && !!(await move(trx, job, { type: 'retry', token: c.token, now: clock() }))
    })
  }

  // All commit points take the same locks, then check the actual time after waiting.
  async function guarded<T>(c: Claim, action: (trx: Knex, job: Job, now: number) => Promise<T>) {
    return db.transaction(async (trx) => {
      const job = await locked(trx, c.id)
      if (!job) return null
      const valid = await authority(trx, c.id, clock)
      const now = clock()
      if (!owns(job.state, c.token, now)) return null
      if (!valid) {
        await move(trx, job, { type: 'cancel', now })
        return null
      }
      return action(trx, job, now)
    })
  }

  // Commit a unique dispatch before computation. Only validated, typed replies can be replayed.
  function journal(c: Claim): Journal {
    return async (r: Request, dispatch) => {
      const prior = await guarded(c, async (trx, _, now) => {
        const known = await trx('worker_calls').where({ id: r.id, job: c.id }).first()
        if (known) return { known }
        const budget = await trx('worker_reservations')
          .where({ job: c.id, day: dayOf(now) })
          .first()
        if (!budget) return null
        await trx('worker_calls').insert({
          job: c.id,
          id: r.id,
          round: r.round,
          model: r.model,
          version,
          input_units: bytes(r),
          outcome: 'uncertain',
        })
        return { known: null }
      })
      if (!prior) throw Error('expired')
      if (prior.known) {
        if (prior.known.outcome !== 'validated') throw Error('no verified reply')
        return prior.known.answer
      }
      const started = clock()
      const answer = await dispatch().catch(() => null)
      const saved = await guarded(c, async (trx, _, now) =>
        trx('worker_calls')
          .where({ job: c.id, id: r.id, outcome: 'uncertain' })
          .update({
            answer,
            outcome: answer ? 'validated' : 'invalid',
            output_units: answer ? bytes(answer) : 0,
            latency_ms: Math.max(0, now - started),
          }),
      )
      if (!saved || !answer) throw Error('incomplete')
      return answer
    }
  }
  async function compute(c: Claim, ask: Adapter = simulate) {
    const work = await db.transaction(async (trx) => {
      const job = await locked(trx, c.id)
      if (!job) return null
      const auth = await authority(trx, c.id, clock, true)
      const now = clock()
      const state = await move(trx, job, { type: 'start', token: c.token, now })
      if (!state) return null
      if (!auth) {
        await move(trx, { ...job, state }, { type: 'cancel', now })
        return null
      }
      const allowed = await reserve(trx, auth.row, auth.control, now)
      return { question: auth.row.question, allowed, cached: job.computed }
    })
    if (!work) return false
    const value =
      work.cached ??
      (work.allowed
        ? await council(c.id, work.question, ask, {}, journal(c))
        : { path: 'fallback', claims: [], reason: 'budget' })
    return !!(await guarded(c, async (trx) =>
      trx('worker_jobs').where({ id: c.id }).update({ computed: value }),
    ))
  }

  async function publish(c: Claim) {
    return (
      (await guarded(c, async (trx, job, now) => {
        if (!job.computed || !(await move(trx, job, { type: 'finish', token: c.token, now })))
          return null
        await trx('worker_snapshots').insert({
          job: c.id,
          version,
          published: now,
          result: job.computed,
        })
        return job.computed.path
      })) ?? 'stale'
    )
  }
  async function run(c: Claim, ask: Adapter = simulate) {
    return (await compute(c, ask)) ? publish(c) : 'stale'
  }
  return { claim, compute, publish, run, retry }
}
