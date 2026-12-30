import { prunePendingStates } from './oauth.ts'

// The DJ's waiting suggestion for each room (#147, #159, #329), as one
// explicit machine (global rule IMPLICIT_STATE_MACHINES.md).
//
// A suggestion is offered when the host asks the DJ for one, and ends in one
// of three ways: the host plays it (accepted), something else replaces it
// while it isn't waiting in Coming up (ignored), or it lapses (expired,
// dropped by a DJ switch, or the room closes), which records nothing.
//
// Two facts are deliberately not stored here:
// - Whether the suggestion waits in Coming up. The room's queue already holds
//   that, so callers read it and pass it on the events that need it.
// - Whether it has expired. That's computed from the clock: every event treats
//   an expired suggestion as none.
//
// Process-local, like the map it replaces: it only attributes telemetry.

export type Suggestion = { trackId: string; expires: number }
export type SuggestionState = { phase: 'none' } | ({ phase: 'offered' } & Suggestion)
export type SuggestionEvent =
  // The DJ suggests a song. Replaces any suggestion still held.
  | { type: 'offer'; trackId: string; expires: number }
  // The host asks for another suggestion.
  | { type: 'replace'; now: number; queued: boolean }
  // The room's current song changes to trackId.
  | { type: 'play'; trackId: string; now: number; queued: boolean }
  // The room switches DJ: the old DJ's suggestion never carries over.
  | { type: 'switchDj'; now: number; queued: boolean }
  | { type: 'close' }
export type SuggestionOutcome = { kind: 'accepted' | 'ignored'; trackId: string }
export type SuggestionResult = {
  state: SuggestionState
  // What the caller records: an acceptance or a suggestion-ignored event.
  outcome?: SuggestionOutcome
  rejected?: { reason: 'invalid'; event: SuggestionEvent }
}

export const NO_SUGGESTION: SuggestionState = { phase: 'none' }

const expired = (suggestion: Suggestion, now: number) => suggestion.expires <= now

const ended = (kind: SuggestionOutcome['kind'], trackId: string): SuggestionResult => ({
  state: NO_SUGGESTION,
  outcome: { kind, trackId },
})

export function transition(state: SuggestionState, event: SuggestionEvent): SuggestionResult {
  if (event.type === 'offer') {
    return { state: { phase: 'offered', trackId: event.trackId, expires: event.expires } }
  }
  if (state.phase === 'none') return { state, rejected: { reason: 'invalid', event } }
  if (event.type === 'close' || expired(state, event.now)) return { state: NO_SUGGESTION }
  if (event.type === 'play' && event.trackId === state.trackId) {
    return ended('accepted', state.trackId)
  }
  // Waiting in Coming up: taken up, not ignored, so playing it later still
  // counts as accepting it. A DJ switch drops it silently instead.
  if (event.queued) return event.type === 'switchDj' ? { state: NO_SUGGESTION } : { state }
  return ended('ignored', state.trackId)
}

export type Suggestions = {
  dispatch(roomId: string, event: SuggestionEvent): SuggestionResult
  // The room's suggestion, unless there is none or it has expired.
  waiting(roomId: string, now: number): Suggestion | undefined
  // Forgets expired suggestions, then the oldest rooms beyond capacity.
  prune(now: number, capacity: number): void
}

// The only way routes read or change suggestions. The map is injectable so
// tests can watch the sweep (#159).
export function createSuggestions(rooms = new Map<string, Suggestion>()): Suggestions {
  const stateOf = (roomId: string): SuggestionState => {
    const held = rooms.get(roomId)
    return held ? { phase: 'offered', ...held } : NO_SUGGESTION
  }
  return {
    dispatch(roomId, event) {
      const result = transition(stateOf(roomId), event)
      if (result.state.phase === 'none') rooms.delete(roomId)
      else rooms.set(roomId, { trackId: result.state.trackId, expires: result.state.expires })
      return result
    },
    waiting(roomId, now) {
      const held = rooms.get(roomId)
      return held && !expired(held, now) ? held : undefined
    },
    prune(now, capacity) {
      prunePendingStates(rooms, now, capacity)
    },
  }
}
