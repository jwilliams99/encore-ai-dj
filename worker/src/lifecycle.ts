export const leaseMs = 30_000
const maxAttempts = 3
const retryMs = 1000
type Lease = { token: string; until: number; tries: number }
export type State =
  | { phase: 'queued' }
  | ({ phase: 'claimed' | 'running' } & Lease)
  | { phase: 'retrying'; after: number; tries: number }
  | { phase: 'succeeded' | 'cancelled' | 'failed' }
export type Event =
  | { type: 'take' | 'start' | 'finish' | 'retry'; now: number; token: string }
  | { type: 'cancel'; now: number }
type Result = { state: State; rejected?: { reason: 'invalid' | 'stale'; event: Event } }
export function transition(state: State, event: Event): Result {
  const reject = (reason: 'invalid' | 'stale' = 'invalid'): Result => ({
    state,
    rejected: { reason, event },
  })
  switch (state.phase) {
    case 'succeeded':
    case 'cancelled':
    case 'failed':
      return reject()
  }
  if (event.type === 'cancel') return { state: { phase: 'cancelled' } }
  if (event.type === 'take') {
    if (
      ('until' in state && state.until > event.now) ||
      (state.phase === 'retrying' && state.after > event.now)
    )
      return reject()
    const tries = state.phase === 'queued' ? 1 : state.tries + 1
    if (tries > maxAttempts) return { state: { phase: 'failed' } }
    return { state: { phase: 'claimed', token: event.token, until: event.now + leaseMs, tries } }
  }
  if (!('token' in state)) return reject()
  if (state.token !== event.token || state.until <= event.now) return reject('stale')
  if (event.type === 'retry') {
    return {
      state:
        state.tries >= maxAttempts
          ? { phase: 'failed' }
          : {
              phase: 'retrying',
              tries: state.tries,
              after: event.now + retryMs * 2 ** (state.tries - 1),
            },
    }
  }
  if (event.type === 'start' && state.phase === 'claimed')
    return { state: { ...state, phase: 'running' } }
  if (event.type === 'finish' && state.phase === 'running') return { state: { phase: 'succeeded' } }
  return reject()
}

// A null due time keeps terminal jobs out of the polling index.
export function due(state: State) {
  switch (state.phase) {
    case 'claimed':
    case 'running':
      return state.until
    case 'retrying':
      return state.after
    case 'queued':
      return 0
    default:
      return null
  }
}

export function owns(state: State, token: string, now: number) {
  return state.phase === 'running' && state.token === token && state.until > now
}
