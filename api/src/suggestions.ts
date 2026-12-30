import { MAX_TOTAL_ACTIVE_ROOMS } from '@encore/contracts'

// A song can still be waiting in Coming up while the next pick is in flight.
// These identities are independent. A fresh symbol per request also distinguishes
// repeat offers of the same song at the same clock time, even after eviction.
export type Suggestion = {
  phase: 'offered' | 'switching'
  id: symbol
  offeredAt: number
  trackId: string
  expires: number
}
export type SuggestionState = ({ phase: 'none'; trackId?: never } | Suggestion) & {
  request?: symbol
}
type QueueRead = { offerId: symbol | undefined; now: number; queued: boolean }
export type SuggestionEvent =
  | { type: 'request'; request: symbol; started: number; previous?: number }
  | { type: 'picked'; request: symbol }
  | { type: 'finish'; request: symbol }
  | { type: 'offer'; request: symbol; offeredAt: number; trackId: string; expires: number }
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
  const { phase, id, offeredAt, trackId, expires } = state
  return { phase, id, offeredAt, trackId, expires }
}

export function transition(state: SuggestionState, event: SuggestionEvent): SuggestionResult {
  const reject = (reason: 'invalid' | 'stale'): SuggestionResult => ({
    state,
    rejected: { reason, event },
  })
  if (event.type === 'request') {
    if (event.previous !== undefined && event.started <= event.previous) return reject('stale')
    return { state: { ...state, request: event.request } }
  }
  if ('request' in event && event.request !== state.request) return reject('stale')
  if (event.type === 'picked') return { state }
  if (event.type === 'finish') return { state: withoutRequest(state) }
  if (event.type === 'offer') {
    return {
      state: {
        phase: 'offered',
        id: event.request,
        offeredAt: event.offeredAt,
        trackId: event.trackId,
        expires: event.expires,
      },
    }
  }
  if (event.type === 'close' || event.type === 'switchDj') {
    // Withdraw the old DJ's offer immediately. Only its queue result can
    // decide whether to record an ignore, never a play by the new DJ.
    if (event.type === 'switchDj' && state.phase === 'offered' && !expired(state, event.now)) {
      return {
        state: {
          phase: 'switching',
          id: state.id,
          offeredAt: state.offeredAt,
          trackId: state.trackId,
          expires: state.expires,
        },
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
  stamp(): number
  dispatch(roomId: string, event: SuggestionEvent): SuggestionResult
  waiting(roomId: string, now: number, started?: number): Suggestion | undefined
  prune(now: number, capacity: number): void
}

// A lookup can be outstanding before we even know the room ID. Order these
// requests and publications independently of the clock (which can tie). Only
// authorised requests and committed room changes advance a room's boundary.
export function createSuggestions(rooms = new Map<string, SuggestionState>()): Suggestions {
  let limit = MAX_TOTAL_ACTIVE_ROOMS
  let sequence = 0
  const stamp = () => ++sequence
  const latest = new Map<string, number>()
  let forgotten = 0
  const trim = (entries: Map<string, SuggestionState> | Map<string, number>) => {
    while (entries.size > limit) {
      const [oldest, value] = entries.entries().next().value!
      // If history overflows, never admit a lookup older than a discarded
      // boundary for an unknown room. Live offers and picks keep their IDs.
      if (typeof value === 'number') forgotten = Math.max(forgotten, value)
      entries.delete(oldest)
    }
  }
  return {
    stamp,
    dispatch(roomId, event) {
      const stateBefore = rooms.get(roomId) ?? NO_SUGGESTION
      const result = transition(
        stateBefore,
        event.type === 'request' ? { ...event, previous: latest.get(roomId) ?? forgotten } : event,
      )
      if (result.rejected) return result
      if (event.type === 'request' || event.type === 'switchDj' || event.type === 'close') {
        latest.delete(roomId)
        latest.set(roomId, event.type === 'request' ? event.started : stamp())
        trim(latest)
      }
      const { state } = result
      if (state.phase === 'none' && !state.request) rooms.delete(roomId)
      else {
        rooms.set(roomId, state)
        trim(rooms)
      }
      return result
    },
    waiting(roomId, now, started = Infinity) {
      const held = rooms.get(roomId)
      return held?.phase === 'offered' && held.offeredAt < started && !expired(held, now)
        ? held
        : undefined
    },
    prune(now, capacity) {
      for (const [roomId, state] of rooms) {
        // The offer may expire while a distinct request is still live.
        // waiting() hides it until the request completes or supersedes it.
        if (!state.request && state.phase !== 'none' && expired(state, now)) rooms.delete(roomId)
      }
      limit = capacity
      trim(rooms)
      trim(latest)
    },
  }
}
