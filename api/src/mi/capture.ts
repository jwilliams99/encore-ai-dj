import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import type { ListenerReport } from '@encore/contracts'
import { live, withDeleted } from '../repositories/live.ts'
import { eligible, type Access } from './eligibility.ts'

// Only the server-side selector can supply decisions and playback command IDs.
// The browser can confirm presentation or delivery, never the chooser or intent.
export type Decision = {
  roomId: string
  revision: number
  dj: string
  djVersion: string
  recording: string
  surface: 'suggestion' | 'rotation' | 'queue'
  source: 'dj' | 'fallback' | 'host' | 'guest'
  session: string
  rank: number
  alternatives: readonly string[]
  reason: string
  accessRevision: number
}
type Scope = { account_id: string; revision: number }
type Choice = Scope & {
  id: string
  decision_id: string
  recording: string
  room_id: string
  room_revision: number
  dj: string
  source: Decision['source']
  context: Decision
  created_at: Date
}
type Fact = {
  kind: string
  attemptId: string | null
  roomId: string
  recording: string
  exposureId: string
  decisionId: string
}
type Locked = <T>(
  accountId: string,
  run: (trx: Knex, state: Access, now: number) => Promise<T>,
) => Promise<T>

async function current(db: Knex, scope: Scope, id: string) {
  const exposure: Choice | undefined = await live(db, 'mi_exposures')
    .where({ ...scope, id })
    .first()
  if (!exposure) return null
  const room = await live(db, 'rooms')
    .where({ id: exposure.room_id, owner_id: scope.account_id, dj: exposure.dj })
    .forShare()
    .first()
  return room ? { room, exposure } : null
}

async function latestOffer(db: Knex, scope: Scope, exposure: Choice) {
  const latest = await live(db, 'mi_exposures')
    .where({ ...scope, room_id: exposure.room_id })
    .whereRaw("context->>'surface' = ?", ['suggestion'])
    .orderBy('sequence', 'desc')
    .first('id')
  return latest?.id === exposure.id
}
function observations(db: Knex, scope: Scope, id: string) {
  return live(db, 'mi_observations').where({ ...scope, exposure_id: id })
}

export function capture(locked: Locked) {
  const decide = (accountId: string, decision: Decision) =>
    locked(accountId, async (db, state, now) => {
      if (!eligible(state, now, now, decision.accessRevision)) return null
      const room = await live(db, 'rooms')
        .where({
          id: decision.roomId,
          owner_id: accountId,
          dj: decision.dj,
          revision: decision.revision,
        })
        .forShare()
        .first()
      if (!room) return null
      const id = randomUUID()
      await withDeleted(db, 'mi_exposures').insert({
        id,
        decision_id: randomUUID(),
        account_id: accountId,
        revision: state.revision,
        recording: decision.recording,
        source: decision.source,
        room_id: room.id,
        dj: room.dj,
        room_revision: room.revision,
        context: decision,
        created_at: new Date(now),
      })
      return id
    })

  const placed = (accountId: string, id: string, eventId: string, revision: number) =>
    locked(accountId, async (db, state, now) => {
      if (!eligible(state, now, now, state.revision)) return false
      const scope = { account_id: accountId, revision: state.revision }
      const match = await current(db, scope, id)
      if (
        !match ||
        match.room.revision !== revision ||
        match.exposure.room_revision + 1 !== revision
      )
        return false
      const { exposure } = match
      const identifiers = {
        room_id: exposure.room_id,
        dj: exposure.dj,
        track_id: exposure.recording,
      }
      const entry = await db('queue_items').where(identifiers).forShare().first()
      if (!entry || entry.created_at < exposure.created_at) return false
      const event = await live(db, 'playback_events')
        .where({ ...identifiers, id: eventId })
        .where('created_at', '>=', entry.created_at)
        .forShare()
        .first()
      if (!event) return false
      const guest = entry.added_by !== null && entry.added_by !== accountId
      if (
        event.account_id !== (entry.added_by ?? accountId) ||
        event.actor_class !== (guest ? 'guest' : 'host') ||
        event.kind !== (guest ? 'request' : 'queue-add')
      )
        return false
      const automatic = entry.added_by === null
      if (event.track_source !== (guest ? 'request' : automatic ? 'dj' : 'host')) return false
      const suggested = exposure.context.surface === 'suggestion'
      if (suggested && !(await latestOffer(db, scope, exposure))) return false
      const shown =
        suggested && (await observations(db, scope, id).where({ kind: 'visible' }).first())
      const deliberate =
        !guest &&
        !automatic &&
        event.origin !== 'dj-pick' &&
        (suggested ? !!shown : exposure.context.surface === 'queue' && exposure.source === 'host')
      const kind = guest ? 'guest' : automatic ? 'automatic' : deliberate ? 'choice' : 'unknown'
      const [saved] = await withDeleted(db, 'mi_observations')
        .insert({
          ...scope,
          id: randomUUID(),
          exposure_id: id,
          event_id: eventId,
          queue_id: entry.id,
          kind,
          occurred_at: event.created_at,
          created_at: new Date(now),
        })
        .onConflict()
        .ignore()
        .returning('id')
      return !!saved
    })

  const attempt = (accountId: string, id: string, eventId: string, revision: number) =>
    locked(accountId, async (db, state, now) => {
      if (!eligible(state, now, now, state.revision)) return null
      const scope = { account_id: accountId, revision: state.revision }
      const match = await current(db, scope, id)
      if (
        !match ||
        match.room.revision !== revision ||
        match.room.current_track !== match.exposure.recording
      )
        return null
      const { exposure } = match
      const command = await live(db, 'playback_events')
        .where({
          id: eventId,
          account_id: accountId,
          actor_class: 'host',
          room_id: exposure.room_id,
          track_id: exposure.recording,
          dj: exposure.dj,
        })
        .whereIn('kind', ['play', 'accept'])
        .whereNotNull('track_source')
        .where('created_at', '>=', exposure.created_at)
        .forShare()
        .first()
      if (!command) return null
      const placement = await observations(db, scope, id).whereNotNull('queue_id').first()
      if (command.track_source === 'request' && !placement) return null
      // Only consecutive commands for this exact exposure can continue its
      // chain. A revision gap could hide a switch back or re-queue.
      const previous = await live(db, 'mi_attempts')
        .where({ ...scope, exposure_id: id })
        .orderBy('room_revision', 'desc')
        .first('room_revision')
      const expected = previous?.room_revision ?? exposure.room_revision + (placement ? 1 : 0)
      if (revision !== expected + 1) return null
      if (
        !placement &&
        exposure.context.surface === 'suggestion' &&
        !(await latestOffer(db, scope, exposure))
      )
        return null
      const attemptId = randomUUID()
      const [saved] = await withDeleted(db, 'mi_attempts')
        .insert({
          ...scope,
          id: attemptId,
          exposure_id: id,
          event_id: eventId,
          room_revision: revision,
          created_at: new Date(now),
        })
        .onConflict()
        .ignore()
        .returning('id')
      return saved ? attemptId : null
    })

  const report = (accountId: string, event: ListenerReport) =>
    locked(accountId, async (db, state, now) => {
      if (!eligible(state, now, now, state.revision)) return false
      const scope = { account_id: accountId, revision: state.revision }
      const match = await current(db, scope, event.exposureId)
      if (!match || match.exposure.recording !== event.recording) return false
      const { room, exposure } = match
      const where = { ...scope, exposure_id: exposure.id }
      if (event.type === 'visible') {
        if (
          exposure.context.surface !== 'suggestion' ||
          room.revision !== exposure.room_revision ||
          !(await latestOffer(db, scope, exposure))
        )
          return false
      } else {
        if (room.current_track !== event.recording) return false
        const attempt = await live(db, 'mi_attempts')
          .where({ ...where, id: event.attemptId, room_revision: room.revision })
          .first()
        if (
          !attempt ||
          !(await live(db, 'playback_events')
            .where({ id: attempt.event_id, account_id: accountId })
            .first())
        )
          return false
      }
      const attempt_id = event.type === 'visible' ? null : event.attemptId
      const existing = await observations(db, scope, exposure.id)
        .where({ attempt_id })
        .whereNull('queue_id')
        .first()
      if (existing) return existing.kind === event.type
      await withDeleted(db, 'mi_observations').insert({
        ...where,
        id: randomUUID(),
        attempt_id,
        kind: event.type,
        occurred_at: new Date(now),
        created_at: new Date(now),
      })
      return true
    })

  const read = (accountId: string) =>
    locked(accountId, async (db, state, now): Promise<Fact[]> => {
      if (!eligible(state, now, now, state.revision)) return []
      const scope = { account_id: accountId, revision: state.revision }
      const playback = () => live(db, 'playback_events').select('id')
      const attempts = live(db, 'mi_attempts')
        .where(scope)
        .whereIn('event_id', playback())
        .select('id')
      const rooms = live(db, 'rooms').where({ owner_id: accountId }).select('id')
      const exposures = live(db, 'mi_exposures').where(scope).whereIn('room_id', rooms).as('e')
      return live(db, 'mi_observations')
        .where({
          'mi_observations.account_id': accountId,
          'mi_observations.revision': state.revision,
        })
        .join(exposures, 'mi_observations.exposure_id', 'e.id')
        .where((q) => q.whereNull('event_id').orWhereIn('event_id', playback()))
        .where((q) => q.whereNull('attempt_id').orWhereIn('attempt_id', attempts))
        .select(
          'kind',
          'attempt_id as attemptId',
          'e.room_id as roomId',
          'e.recording',
          'exposure_id as exposureId',
          'e.decision_id as decisionId',
        )
    })
  return { decide, placed, attempt, report, read }
}
