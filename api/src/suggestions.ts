// Red-first stub for phase 13 MU2.
export type Suggestion = { trackId: string; expires: number }
export type SuggestionState = { phase: 'none' } | ({ phase: 'offered' } & Suggestion)
export type SuggestionEvent =
  | { type: 'offer'; trackId: string; expires: number }
  | { type: 'replace'; now: number; queued: boolean }
  | { type: 'play'; trackId: string; now: number; queued: boolean }
  | { type: 'switchDj'; now: number; queued: boolean }
  | { type: 'close' }
export type SuggestionResult = {
  state: SuggestionState
  outcome?: { kind: 'accepted' | 'ignored'; trackId: string }
  rejected?: { reason: 'invalid'; event: SuggestionEvent }
}
export const NO_SUGGESTION: SuggestionState = { phase: 'none' }
export function transition(state: SuggestionState, _event: SuggestionEvent): SuggestionResult {
  return { state }
}
export function createSuggestions(_rooms = new Map<string, Suggestion>()) {
  return {
    dispatch: (_roomId: string, event: SuggestionEvent): SuggestionResult =>
      transition(NO_SUGGESTION, event),
    waiting: (_roomId: string, _now: number): Suggestion | undefined => undefined,
    prune: (_now: number, _capacity: number) => {},
  }
}
