export type Notice = {
  type: 'notice'
  cohort: 'new' | 'existing'
  at: number
  joinedAt: number
  effectiveAt: number
  expiresAt: number
  noticeVersion: string
  policy: string
  rights: string
}
export type Change = Notice | { type: 'restrict' | 'reinstate' | 'exit'; at: number }

type Version = { revision: number; updated: number }
export type Access = Version &
  ({ phase: 'unknown' | 'exited' } | { phase: 'covered' | 'restricted'; notice: Notice })

export const initial: Access = { phase: 'unknown', revision: 0, updated: 0 }
type Result = { state: Access; rejected?: { reason: 'invalid' | 'stale'; event: Change } }

export function transition(state: Access, event: Change): Result {
  const reject = (reason: 'invalid' | 'stale'): Result => ({ state, rejected: { reason, event } })
  if (!Number.isSafeInteger(event.at)) return reject('invalid')
  if (event.at < state.updated) return reject('stale')
  if (state.phase === 'exited') return reject('invalid')
  const version = { revision: state.revision + 1, updated: event.at }
  switch (event.type) {
    case 'notice':
      if (
        state.phase === 'restricted' ||
        !event.policy ||
        !event.rights ||
        !event.noticeVersion ||
        ![event.joinedAt, event.effectiveAt, event.expiresAt].every(Number.isSafeInteger) ||
        event.expiresAt <= event.effectiveAt ||
        event.effectiveAt <= event.at ||
        event.joinedAt > event.effectiveAt ||
        (event.cohort === 'new' ? event.at >= event.joinedAt : event.joinedAt > event.at)
      )
        return reject('invalid')
      return { state: { ...version, phase: 'covered', notice: event } }
    case 'exit':
      return { state: { ...version, phase: 'exited' } }
    case 'restrict':
      return state.phase === 'covered'
        ? { state: { ...version, phase: 'restricted', notice: state.notice } }
        : reject('invalid')
    case 'reinstate':
      if (state.phase !== 'restricted' || event.at >= state.notice.expiresAt)
        return reject('invalid')
      return { state: { ...version, phase: 'covered', notice: state.notice } }
  }
}

// Eligibility is recalculated at use. A new interval never revives prior observations.
export function eligible(state: Access, occurred: number, now: number, revision: number) {
  return (
    state.phase === 'covered' &&
    revision === state.revision &&
    occurred >= Math.max(state.updated, state.notice.effectiveAt) &&
    occurred <= now &&
    now < state.notice.expiresAt
  )
}
