// Red-first stub for phase 13 MU1.
export type TransportState = { generation: number; request: number } & (
  | { phase: 'idle' }
  | { phase: 'choosing' }
  | { phase: 'loading'; trackId: string; opener: boolean }
  | {
      phase: 'playing' | 'paused'
      trackId: string
      controllable: boolean
      expectedPaused: boolean | null
    }
)
export type TransportEvent =
  | { type: 'choose' }
  | { type: 'opener-ended' }
  | { type: 'stop' }
  | { type: 'start'; trackId: string }
  | { type: 'started'; request: number; trackId: string; playing: boolean; controllable: boolean }
  | { type: 'failed'; request: number }
  | { type: 'handover'; trackId: string; playing: boolean; controllable: boolean }
  | { type: 'toggle' }
  | { type: 'toggled'; paused: boolean | null }
  | { type: 'reported'; paused: boolean }
  | { type: 'supersede' }
export type TransportResult = {
  state: TransportState
  rejected?: { reason: 'invalid' | 'stale'; event: TransportEvent }
}
export const INITIAL_TRANSPORT: TransportState = { generation: 0, request: 0, phase: 'choosing' }
export const transition = (state: TransportState, _event: TransportEvent): TransportResult => ({
  state,
})
export const transportView = (_state: TransportState) => ({
  playing: false,
  paused: false,
  controllable: false,
  choosing: false,
})
export const isCurrent = (_state: TransportState, _generation: number) => true
export const expectedPaused = (_state: TransportState): boolean | null => null
