import { MAX_TOTAL_ACTIVE_ROOMS } from '@encore/contracts'

// A song can still be waiting in Coming up while the next pick is in flight.
// These identities are independent. A fresh symbol per request also distinguishes
// repeat offers of the same song at the same clock time, even after eviction.
export type Suggestion = {
  phase: 'offered' | 'switching'
  id: symbol
  trackId: string
  expires: number
}
export type SuggestionState = ({ phase: 'none'; trackId?: never } | Suggestion) & {
  request?: symbol
}
type QueueRead = { offerId: symbol | undefined; now: number; queued: boolean }
export type SuggestionEvent =
  | { type: 'request'; request: symbol }
  | { type: 'picked'; request: symbol }
  | { type: 'finish'; request: symbol }
  | { type: 'offer'; request: symbol; trackId: string; expires: number }
  | ({ type: 'replace'; request: symbol } & QueueRead)
  | ({ type: 'play'; trackId: string } & QueueRead)
  | { type: 'switchDj'; now: number }
  | ({ type: 'switched' } & QueueRead)
  | { type: 'close' }

export type SuggestionOutcome = { kind: 'accepted' | 'ignored'; trackId: string }
export type SuggestionResult = {
  state: SuggestionState
  outcome?: SuggestionOutcome
  rejected?: { reason: 'invalid' | 'stale'; event: SuggestionEvent }
}

export const NO_SUGGESTION: SuggestionState = { phase: 'none' }
const expired = (suggestion: Suggestion, now: number) => suggestion.expires <= now

function withoutRequest(state: SuggestionState): SuggestionState {
  if (state.phase === 'none') return NO_SUGGESTION
  const { phase, id, trackId, expires } = state
  return { phase, id, trackId, expires }
}

export function transition(state: SuggestionState, event: SuggestionEvent): SuggestionResult {
  const reject = (reason: 'invalid' | 'stale'): SuggestionResult => ({
    state,
    rejected: { reason, event },
  })
  if (event.type === 'request') return { state: { ...state, request: event.request } }
  if ('request' in event && event.request !== state.request) return reject('stale')
  if (event.type === 'picked') return { state }
  if (event.type === 'finish') return { state: withoutRequest(state) }
  if (event.type === 'offer') {
    return {
      state: {
        phase: 'offered',
        id: event.request,
        trackId: event.trackId,
        expires: event.expires,
      },
    }
  }
  if (event.type === 'close' || event.type === 'switchDj') {
    if (state.phase === 'none' && !state.request) return reject('invalid')
    // Withdraw the old DJ's offer immediately. Only its queue result can
    // decide whether to record an ignore, never a play by the new DJ.
    if (event.type === 'switchDj' && state.phase === 'offered' && !expired(state, event.now)) {
      return {
        state: { phase: 'switching', id: state.id, trackId: state.trackId, expires: state.expires },
      }
    }
    return { state: NO_SUGGESTION }
  }

  const phase = event.type === 'switched' ? 'switching' : 'offered'
  if (state.phase !== phase || event.offerId !== state.id) {
    if (event.offerId || state.phase === phase) return reject('stale')
    // A successful pick may have no previous offer to replace.
    return event.type === 'replace' ? { state } : reject('invalid')
  }
  const cleared: SuggestionState = state.request
    ? { phase: 'none', request: state.request }
    : NO_SUGGESTION
  if (expired(state, event.now)) return { state: cleared }
  if (event.type === 'play' && event.trackId === state.trackId) {
    return { state: cleared, outcome: { kind: 'accepted', trackId: state.trackId } }
  }
  // A queued suggestion stays eligible for acceptance under the same DJ.
  if (event.queued) return { state: event.type === 'switched' ? cleared : state }
  return { state: cleared, outcome: { kind: 'ignored', trackId: state.trackId } }
}

export type Suggestions = {
  dispatch(roomId: string, event: SuggestionEvent): SuggestionResult
  waiting(roomId: string, now: number): Suggestion | undefined
  prune(now: number, capacity: number): void
}

// The active room limit bounds both offers and unfinished requests. Eviction
// needs no tombstone because late results still carry their original identity.
export function createSuggestions(rooms = new Map<string, SuggestionState>()): Suggestions {
  let limit = MAX_TOTAL_ACTIVE_ROOMS
  const trim = () => {
    while (rooms.size > limit) {
      const oldest = rooms.keys().next().value
      if (oldest === undefined) break
      rooms.delete(oldest)
    }
  }
  return {
    dispatch(roomId, event) {
      const result = transition(rooms.get(roomId) ?? NO_SUGGESTION, event)
      if (result.rejected) return result
      const { state } = result
      if (state.phase === 'none' && !state.request) rooms.delete(roomId)
      else {
        rooms.set(roomId, state)
        trim()
      }
      return result
    },
    waiting(roomId, now) {
      const held = rooms.get(roomId)
      return held?.phase === 'offered' && !expired(held, now) ? held : undefined
    },
    prune(now, capacity) {
      for (const [roomId, state] of rooms) {
        // The offer may expire while a distinct request is still live.
        // waiting() hides it until the request completes or supersedes it.
        if (!state.request && state.phase !== 'none' && expired(state, now)) rooms.delete(roomId)
      }
      limit = capacity
      trim()
    },
  }
}
