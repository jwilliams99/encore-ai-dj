import { capture } from './capture.ts'
import type { Knex } from 'knex'
import { config } from '../config/index.ts'
import { live, withDeleted } from '../repositories/live.ts'
import { eligible, initial, transition, type Access, type Change } from './eligibility.ts'
import type { OptionalPurpose, ListenerRight } from '@encore/contracts'

const text =
  'In this simulation Encore builds a mandatory taste profile across rooms from your DJ recommendations, queue choices and playback. It helps select music. Only Encore handles these fictional events. They stay in isolated storage until the test ends. Research, commercial trials and disclosure are separate and off by default. You may request access, correction, restriction or erasure, or leave Encore. Leaving stops processing. This notice does not grant consent.'

export function createEvidence(db: Knex, clock: () => number) {
  if (config().server.env !== 'test') throw new Error('Synthetic MI is available only in tests')

  // One account lock orders rights changes and captures across rooms and tabs.
  function locked<T>(
    accountId: string,
    run: (trx: Knex, state: Access, now: number) => Promise<T>,
  ) {
    return db.transaction(async (trx) => {
      if (!(await trx('accounts').where({ id: accountId }).forUpdate().first('id')))
        throw new Error('Unknown synthetic account')
      const row = await live(trx, 'mi_access')
        .where({ account_id: accountId })
        .orderBy('revision', 'desc')
        .first()
      const state: Access = row?.access ?? initial
      return run(trx, state, clock())
    })
  }

  const change = (accountId: string, event: Change) =>
    locked(accountId, async (trx, before, now) => {
      const result = transition(before, event)
      if (result.rejected || event.at > now) return false
      const { state } = result
      await withDeleted(trx, 'mi_access').insert({
        account_id: accountId,
        revision: state.revision,
        access: state,
        created_at: new Date(now),
      })
      return true
    })

  const permission = (accountId: string, purpose: OptionalPurpose, allowed: boolean) =>
    locked(accountId, async (trx, state, now) => {
      if (!eligible(state, now, now, state.revision)) return false
      const scope = { account_id: accountId, revision: state.revision, purpose }
      const last = await live(trx, 'mi_permissions').where(scope).orderBy('version', 'desc').first()
      if (last?.allowed === allowed) return true
      await withDeleted(trx, 'mi_permissions').insert({
        ...scope,
        version: (last?.version ?? 0) + 1,
        allowed,
        created_at: new Date(now),
      })
      return true
    })

  // Acknowledgement only. A request neither changes eligibility nor promises deletion.
  const requestRight = (accountId: string, request: ListenerRight) =>
    locked(accountId, async (trx, _state, now) => {
      await withDeleted(trx, 'mi_rights_requests')
        .insert({ account_id: accountId, request, created_at: new Date(now) })
        .onConflict(['account_id', 'request'])
        .ignore()
      return true
    })

  const view = (accountId: string) =>
    locked(accountId, async (trx, state, now) => {
      const active = eligible(state, now, now, state.revision)
      const permissions = { research: false, commercial: false, disclosure: false }
      if (active) {
        const rows = await live(trx, 'mi_permissions')
          .where({ account_id: accountId, revision: state.revision })
          .distinctOn('purpose')
          .orderBy('purpose')
          .orderBy('version', 'desc')
        for (const row of rows) permissions[row.purpose as OptionalPurpose] = row.allowed
      }
      const notice =
        'notice' in state
          ? { text, version: state.notice.noticeVersion, effectiveAt: state.notice.effectiveAt }
          : null
      const requested = await live(trx, 'mi_rights_requests')
        .where({ account_id: accountId })
        .orderBy('request')
        .pluck('request')
      return { notice, eligible: active, permissions, requested }
    })
  return { change, view, permission, requestRight, ...capture(locked) }
}
