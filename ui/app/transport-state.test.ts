import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_TRANSPORT,
  expectedPaused,
  isCurrent,
  transition,
  transportView,
  type TransportEvent,
  type TransportState,
} from './transport-state.ts'

// Phase 13 MU1: the host and guest transport as one explicit machine
// (global rule IMPLICIT_STATE_MACHINES.md). Replaces the playing, paused,
// transportReady and openerBusy flags, the dead isAnnouncing flag, the
// expectedPaused ref and the playbackGeneration ref in page.tsx.

const base = { generation: 3, request: 7 }
const states: Record<string, TransportState> = {
  idle: { ...base, phase: 'idle' },
  choosing: { ...base, phase: 'choosing' },
  loading: { ...base, phase: 'loading', trackId: 'a', opener: false },
  playing: { ...base, phase: 'playing', trackId: 'a', controllable: true, expectedPaused: null },
  paused: { ...base, phase: 'paused', trackId: 'a', controllable: true, expectedPaused: null },
}

const events: Record<TransportEvent['type'], TransportEvent> = {
  choose: { type: 'choose' },
  'opener-ended': { type: 'opener-ended' },
  stop: { type: 'stop' },
  start: { type: 'start', trackId: 'b' },
  started: { type: 'started', request: 7, trackId: 'a', playing: true, controllable: true },
  failed: { type: 'failed', request: 7 },
  handover: { type: 'handover', trackId: 'b', playing: true, controllable: true },
  toggle: { type: 'toggle' },
  toggled: { type: 'toggled', request: 7, paused: true },
  reported: { type: 'reported', paused: true },
  supersede: { type: 'supersede' },
}

// Every phase × every event: the next phase, or the rejection.
type Outcome = TransportState['phase'] | 'invalid' | 'stale'
const table: Record<string, Record<TransportEvent['type'], Outcome>> = {
  idle: {
    choose: 'choosing',
    'opener-ended': 'invalid',
    stop: 'idle',
    start: 'loading',
    started: 'stale',
    failed: 'stale',
    handover: 'invalid',
    toggle: 'invalid',
    toggled: 'invalid',
    reported: 'invalid',
    supersede: 'idle',
  },
  choosing: {
    choose: 'invalid',
    'opener-ended': 'idle',
    stop: 'choosing',
    start: 'loading',
    started: 'stale',
    failed: 'stale',
    handover: 'invalid',
    toggle: 'invalid',
    toggled: 'invalid',
    reported: 'invalid',
    supersede: 'choosing',
  },
  loading: {
    choose: 'invalid',
    'opener-ended': 'invalid',
    stop: 'idle',
    start: 'invalid',
    started: 'playing',
    failed: 'idle',
    handover: 'invalid',
    toggle: 'invalid',
    toggled: 'invalid',
    reported: 'invalid',
    supersede: 'loading',
  },
  playing: {
    choose: 'invalid',
    'opener-ended': 'invalid',
    stop: 'idle',
    start: 'invalid',
    started: 'stale',
    failed: 'stale',
    handover: 'playing',
    toggle: 'playing',
    toggled: 'paused',
    reported: 'playing',
    supersede: 'playing',
  },
  paused: {
    choose: 'invalid',
    'opener-ended': 'invalid',
    stop: 'idle',
    start: 'invalid',
    started: 'stale',
    failed: 'stale',
    handover: 'playing',
    toggle: 'paused',
    toggled: 'paused',
    reported: 'paused',
    supersede: 'paused',
  },
}

test('every phase against every event', () => {
  for (const [phase, row] of Object.entries(table)) {
    for (const [type, outcome] of Object.entries(row)) {
      const before = states[phase]
      const result = transition(before, events[type as TransportEvent['type']])
      const label = `${phase} + ${type}`
      if (outcome === 'invalid' || outcome === 'stale') {
        assert.equal(result.rejected?.reason, outcome, label)
        assert.equal(result.state, before, `${label}: a rejected event changes nothing`)
      } else {
        assert.equal(result.rejected, undefined, label)
        assert.equal(result.state.phase, outcome, label)
      }
    }
  }
})

test('the table covers every phase and every event', () => {
  assert.deepEqual(Object.keys(table).sort(), Object.keys(states).sort())
  for (const row of Object.values(table))
    assert.deepEqual(Object.keys(row).sort(), Object.keys(events).sort())
})

test('the machine starts idle', () => {
  assert.equal(INITIAL_TRANSPORT.phase, 'idle')
})

test('stop supersedes the playback request, so a late start is stale', () => {
  const { state: stopped } = transition(states.idle, { type: 'stop' })
  assert.equal(stopped.request, base.request + 1)
  const { state: loading } = transition(stopped, { type: 'start', trackId: 'b' })
  const late = transition(loading, {
    ...(events.started as object),
    request: base.request,
  } as TransportEvent)
  assert.equal(late.rejected?.reason, 'stale')
  const current = transition(loading, {
    type: 'started',
    request: stopped.request,
    trackId: 'b',
    playing: true,
    controllable: false,
  })
  assert.deepEqual(current.state, {
    generation: base.generation,
    request: stopped.request,
    phase: 'playing',
    trackId: 'b',
    controllable: false,
    expectedPaused: null,
  })
})

test('a failed start for an older request leaves the newer one loading', () => {
  const result = transition(states.loading, { type: 'failed', request: base.request - 1 })
  assert.equal(result.rejected?.reason, 'stale')
})

test('a start that reports it is not playing leaves the transport idle', () => {
  const result = transition(states.loading, {
    ...(events.started as object),
    playing: false,
  } as TransportEvent)
  assert.equal(result.state.phase, 'idle')
})

test('the DJ’s opener keeps saying “Choosing…” until the song plays', () => {
  const { state: loading } = transition(states.choosing, { type: 'start', trackId: 'b' })
  assert.equal(loading.phase === 'loading' && loading.opener, true)
  assert.equal(transportView(loading).choosing, true)
  const { state: playing } = transition(loading, events.started)
  assert.equal(transportView(playing).choosing, false)
})

test('stopping while the DJ chooses keeps choosing; only the opener ends it', () => {
  const { state } = transition(states.choosing, { type: 'stop' })
  assert.equal(state.phase, 'choosing')
  assert.equal(state.request, base.request + 1)
})

test('a pause Encore asks for is expected, so it isn’t reported as an outside pause', () => {
  const { state: asked } = transition(states.playing, { type: 'toggle' })
  assert.equal(expectedPaused(asked), true)
  const { state: done } = transition(asked, { type: 'toggled', request: 7, paused: true })
  assert.equal(done.phase, 'paused')
  assert.equal(expectedPaused(done), true, 'still expected until the player reports it')
  const { state: seen } = transition(done, { type: 'reported', paused: true })
  assert.equal(expectedPaused(seen), null)
})

test('a resume Encore asks for is expected as not paused', () => {
  const { state } = transition(states.paused, { type: 'toggle' })
  assert.equal(expectedPaused(state), false)
})

test('a control that failed or can’t be used expects nothing and changes nothing', () => {
  const { state: asked } = transition(states.playing, { type: 'toggle' })
  for (const paused of [false, null]) {
    const { state } = transition(asked, { type: 'toggled', request: 7, paused })
    assert.equal(state.phase, 'playing')
    assert.equal(expectedPaused(state), null)
  }
})

test('an outside pause while playing leaves the expectation alone', () => {
  const { state } = transition(states.playing, { type: 'reported', paused: true })
  assert.equal(state.phase, 'playing')
  assert.equal(expectedPaused(state), null)
  const asked = transition(states.playing, { type: 'toggle' }).state
  const outside = transition(asked, { type: 'reported', paused: false }).state
  assert.equal(expectedPaused(outside), true, 'a report that doesn’t match keeps waiting')
})

test('a handover starts the next song fresh', () => {
  const asked = transition(states.paused, { type: 'toggle' }).state
  const { state } = transition(asked, events.handover)
  assert.deepEqual(state, {
    ...base,
    phase: 'playing',
    trackId: 'b',
    controllable: true,
    expectedPaused: null,
  })
  const silent = transition(states.playing, {
    ...(events.handover as object),
    playing: false,
  } as TransportEvent)
  assert.equal(silent.state.phase, 'idle')
})

test('superseding moves the generation on and marks older work as not current', () => {
  const { state } = transition(states.playing, { type: 'supersede' })
  assert.equal(state.generation, base.generation + 1)
  assert.equal(isCurrent(state, base.generation), false)
  assert.equal(isCurrent(state, base.generation + 1), true)
})

test('the view gives the labels the controls use', () => {
  assert.deepEqual(transportView(states.idle), {
    playing: false,
    paused: false,
    controllable: false,
    choosing: false,
  })
  assert.deepEqual(transportView(states.loading), {
    playing: false,
    paused: false,
    controllable: false,
    choosing: false,
  })
  assert.deepEqual(transportView(states.paused), {
    playing: true,
    paused: true,
    controllable: true,
    choosing: false,
  })
  assert.equal(transportView(states.choosing).choosing, true)
})

// Review of #370 (issue #371): a pause or resume that resolves after Stop and
// a new start must not pause the new song.
test('a pause result from before a stop is stale for the next song', () => {
  const asked = transition(states.playing, { type: 'toggle' }).state
  const stopped = transition(asked, { type: 'stop' }).state
  const loading = transition(stopped, { type: 'start', trackId: 'b' }).state
  const playing = transition(loading, {
    type: 'started',
    request: stopped.request,
    trackId: 'b',
    playing: true,
    controllable: true,
  }).state
  const late = transition(playing, { type: 'toggled', request: base.request, paused: true })
  assert.equal(late.rejected?.reason, 'stale')
  assert.equal(late.state.phase, 'playing')
})
