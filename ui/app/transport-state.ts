// Phase 13 MU1: the room player's transport as one explicit state machine
// (global rule IMPLICIT_STATE_MACHINES.md). It replaces page.tsx's playing,
// paused, transportReady and openerBusy flags, the expectedPaused ref, and the
// queueGeneration and playbackGeneration refs, whose combinations allowed
// states such as "paused while not playing".
//
// Phases:
//   idle      nothing playing (never started, stopped, finished or unavailable)
//   choosing  the DJ is choosing the opening song
//   loading   a song is starting; opener says the DJ chose it
//   playing   a song is playing on this device
//   paused    the same song, paused
//
// Two counters travel with every phase:
//   generation  moves on when the room's song is changed, the room is left or
//               the user signs out; work begun under an older one is dropped
//   request     moves on at every stop; a start result for an older request is
//               stale
//
// The transition is pure. Audio, network calls, timers and telemetry stay in
// page.tsx, which reacts to the result and logs rejections to its trace.

export type TransportState = { generation: number; request: number } & (
  | { phase: 'idle' }
  | { phase: 'choosing' }
  | { phase: 'loading'; trackId: string; opener: boolean }
  | {
      phase: 'playing' | 'paused'
      trackId: string
      // The session exposes pause, resume and volume.
      controllable: boolean
      // What Encore last asked the player to do (true = pause), until the
      // player reports it; anything else it reports came from outside Encore.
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
  | { type: 'toggled'; request: number; paused: boolean | null }
  | { type: 'reported'; paused: boolean }
  | { type: 'supersede' }

export type TransportRejection = { reason: 'invalid' | 'stale'; event: TransportEvent }
export type TransportResult = { state: TransportState; rejected?: TransportRejection }

export const INITIAL_TRANSPORT: TransportState = { generation: 0, request: 0, phase: 'idle' }

type Counters = Pick<TransportState, 'generation' | 'request'>
const counters = ({ generation, request }: TransportState): Counters => ({ generation, request })

// A session that started (or was handed the next song) plays it, unless the
// player says it isn't playing, as with an unavailable song.
function begin(
  state: TransportState,
  { trackId, playing, controllable }: { trackId: string; playing: boolean; controllable: boolean },
): TransportState {
  if (!playing) return { ...counters(state), phase: 'idle' }
  return { ...counters(state), phase: 'playing', trackId, controllable, expectedPaused: null }
}

export function transition(state: TransportState, event: TransportEvent): TransportResult {
  const next = (s: TransportState): TransportResult => ({ state: s })
  const reject = (reason: TransportRejection['reason']): TransportResult => ({
    state,
    rejected: { reason, event },
  })
  const sounding = state.phase === 'playing' || state.phase === 'paused'

  switch (event.type) {
    case 'supersede':
      return next({ ...state, generation: state.generation + 1 })
    case 'stop': {
      const request = state.request + 1
      // Stopping the music doesn't stop the DJ choosing the opener.
      if (state.phase === 'choosing') return next({ ...state, request })
      return next({ generation: state.generation, request, phase: 'idle' })
    }
    case 'choose':
      if (state.phase !== 'idle') return reject('invalid')
      return next({ ...counters(state), phase: 'choosing' })
    case 'opener-ended':
      if (state.phase !== 'choosing') return reject('invalid')
      return next({ ...counters(state), phase: 'idle' })
    case 'start':
      if (state.phase !== 'idle' && state.phase !== 'choosing') return reject('invalid')
      return next({
        ...counters(state),
        phase: 'loading',
        trackId: event.trackId,
        opener: state.phase === 'choosing',
      })
    case 'started':
      if (state.phase !== 'loading' || event.request !== state.request) return reject('stale')
      return next(begin(state, event))
    case 'failed':
      if (state.phase !== 'loading' || event.request !== state.request) return reject('stale')
      return next({ ...counters(state), phase: 'idle' })
    case 'handover':
      if (!sounding) return reject('invalid')
      return next(begin(state, event))
    case 'toggle':
      if (!sounding) return reject('invalid')
      return next({ ...state, expectedPaused: state.phase === 'playing' })
    case 'toggled': {
      if (!sounding) return reject('invalid')
      // A pause or resume asked of an earlier session.
      if (event.request !== state.request) return reject('stale')
      const wasPaused = state.phase === 'paused'
      // A control that failed, or can't be used, changed nothing.
      if (event.paused === null || event.paused === wasPaused)
        return next({ ...state, expectedPaused: null })
      return next({ ...state, phase: event.paused ? 'paused' : 'playing' })
    }
    case 'reported':
      if (!sounding) return reject('invalid')
      if (state.expectedPaused !== event.paused) return next(state)
      return next({ ...state, expectedPaused: null })
  }
}

// What the controls show.
export function transportView(state: TransportState) {
  const sounding = state.phase === 'playing' || state.phase === 'paused'
  return {
    playing: sounding,
    paused: state.phase === 'paused',
    controllable: sounding && state.controllable,
    choosing: state.phase === 'choosing' || (state.phase === 'loading' && state.opener),
  }
}

// Whether work begun under `generation` still applies.
export const isCurrent = (state: TransportState, generation: number) =>
  state.generation === generation

// What Encore last asked the player to do, for telling outside controls apart.
export const expectedPaused = (state: TransportState): boolean | null =>
  state.phase === 'playing' || state.phase === 'paused' ? state.expectedPaused : null
