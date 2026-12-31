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
  return { state, rejected: { reason: 'invalid', event } }
}
export function eligible(_state: Access, _occurred: number, _now: number, _revision: number) {
  return false
}
