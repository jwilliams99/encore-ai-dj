import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_SUGGESTION,
  createSuggestions,
  transition,
  type SuggestionEvent,
  type SuggestionState,
} from './suggestions.ts'

// Phase 13 MU2: the DJ's waiting suggestion for a room as one explicit
// machine (global rule IMPLICIT_STATE_MACHINES.md). Replaces the
// pendingRecommendations map edits spread across api.ts (#147, #159, #329).
// Whether the suggestion waits in Coming up is read from the room's queue and
// carried on the events; expiry is computed from the clock.

const NOW = 1_000
const LATER = 2_000
const EARLIER = 500

const id = Symbol()
const request = Symbol()
const offered = { phase: 'offered', offeredAt: 2, trackId: 'a', expires: LATER, id } as const
const states = {
  none: NO_SUGGESTION,
  offered,
  switching: { ...offered, phase: 'switching' },
  expired: { ...offered, expires: EARLIER },
} satisfies Record<string, SuggestionState>

const read = { offerId: id, now: NOW, queued: false }
const events = {
  request: { type: 'request', request, started: 1 },
  picked: { type: 'picked', request },
  finish: { type: 'finish', request },
  offer: { type: 'offer', offeredAt: 2, request, trackId: 'b', expires: LATER },
  replace: { type: 'replace', request, ...read },
  play: { type: 'play', trackId: 'a', ...read },
  switchDj: { type: 'switchDj', now: NOW },
  switched: { type: 'switched', ...read },
  close: { type: 'close' },
} satisfies Record<SuggestionEvent['type'], SuggestionEvent>

// Each column is one starting phase, with expiry as a clock boundary.
// A matching request is in flight in each cell.
type Outcome = SuggestionState['phase'] | 'accepted' | 'ignored' | 'stale'
const table = {
  //           none       offered       switching    expired
  request: ['none', 'offered', 'switching', 'offered'],
  picked: ['none', 'offered', 'switching', 'offered'],
  finish: ['none', 'offered', 'switching', 'offered'],
  offer: ['offered', 'offered', 'offered', 'offered'],
  replace: ['stale', 'ignored', 'stale', 'none'],
  play: ['stale', 'accepted', 'stale', 'none'],
  switchDj: ['none', 'switching', 'none', 'none'],
  switched: ['stale', 'stale', 'ignored', 'stale'],
  close: ['none', 'none', 'none', 'none'],
} satisfies Record<keyof typeof events, [Outcome, Outcome, Outcome, Outcome]>

test('every phase against every event with a pick in flight', () => {
  for (const type of Object.keys(events) as Array<keyof typeof events>) {
    const event = events[type]
    for (const [i, initial] of Object.values(states).entries()) {
      const state = { ...initial, request }
      const expected = table[type][i]
      const result = transition(state, event)
      const label = `${Object.keys(states)[i]} × ${type}`
      if (expected === 'stale') {
        assert.deepEqual(result, { state, rejected: { reason: 'stale', event } }, label)
        assert.equal(result.state, state)
        continue
      }
      assert.equal(result.rejected, undefined, label)
      const ended = expected === 'accepted' || expected === 'ignored'
      assert.equal(result.state.phase, ended ? 'none' : expected, label)
      assert.deepEqual(result.outcome, ended ? { kind: expected, trackId: 'a' } : undefined, label)
      const keep = ['request', 'picked', 'replace', 'play', 'switched'].includes(type)
      assert.equal(result.state.request, keep ? request : undefined, label)
    }
  }
})

test('missing offers reject inapplicable moves and late results never restore them', () => {
  for (const event of [events.switchDj, events.close]) {
    // Even when the picker has not yet started, a room lookup may be outstanding.
    assert.deepEqual(transition(NO_SUGGESTION, event), { state: NO_SUGGESTION })
  }
  {
    const event = { ...events.play, offerId: undefined }
    assert.deepEqual(transition(NO_SUGGESTION, event), {
      state: NO_SUGGESTION,
      rejected: { reason: 'invalid', event },
    })
  }
  for (const event of [events.picked, events.finish, events.offer, events.replace]) {
    for (const state of Object.values(states)) {
      assert.deepEqual(transition(state, event), { state, rejected: { reason: 'stale', event } })
    }
  }
})

test('a waiting suggestion expires exactly at its deadline', () => {
  const result = transition({ ...offered, expires: NOW }, events.play)
  assert.deepEqual(result, { state: NO_SUGGESTION })
})

test('a new request supersedes the previous pick without disturbing a queued song', () => {
  const started = transition({ ...offered, request: Symbol() }, events.request)
  const queued = transition(started.state, { ...events.replace, queued: true })
  assert.equal(queued.state, started.state)
  const played = transition(queued.state, { ...events.play, queued: true })
  assert.deepEqual(played.outcome, { kind: 'accepted', trackId: 'a' })
  assert.deepEqual(transition(played.state, events.offer), {
    state: { phase: 'offered', offeredAt: 2, trackId: 'b', expires: LATER, id: request },
  })
})

test('a queued song survives another play but a DJ switch drops it silently', () => {
  const other = { ...events.play, trackId: 'b' }
  assert.equal(transition(offered, { ...other, queued: true }).state, offered)
  assert.deepEqual(transition(offered, other).outcome, { kind: 'ignored', trackId: 'a' })
  const switched = transition(offered, events.switchDj)
  assert.deepEqual(transition(switched.state, { ...events.switched, queued: true }), {
    state: NO_SUGGESTION,
  })
})

test('the room store keeps concurrent picks separate, removes ended work and bounds storage', () => {
  const rooms = new Map<string, SuggestionState>()
  const store = createSuggestions(rooms)
  for (const room of ['old', 'r1', 'r2']) {
    store.dispatch(room, events.request)
    store.dispatch(room, { ...events.offer, expires: room === 'old' ? EARLIER : LATER })
  }
  assert.equal(store.waiting('r2', NOW)?.trackId, 'b')
  assert.equal(store.waiting('r2', LATER), undefined)
  store.prune(NOW, 1)
  assert.deepEqual([...rooms.keys()], ['r2'])
  store.dispatch('r2', { ...events.request, started: 3 })
  store.prune(LATER, 1)
  assert.equal(store.waiting('r2', LATER), undefined)
  assert.equal(store.dispatch('r2', events.offer).rejected, undefined)
  store.dispatch('r2', events.close)
  assert.equal(rooms.size, 0)
  store.dispatch('r3', { ...events.request, started: 4 })
  store.dispatch('r4', { ...events.request, started: 5 })
  assert.equal(rooms.size, 1)
  assert.equal(store.dispatch('r3', events.offer).rejected?.reason, 'stale')
  store.dispatch('r4', events.finish)
  assert.equal(rooms.size, 0)
})

test('stale queue results and pitches have no outcome and preserve the exact state', () => {
  const id = Symbol()
  const request = Symbol()
  const old = Symbol()
  const current = { ...states.offered, id, request }
  const stale = [
    { type: 'play', offerId: old, trackId: 'a', now: NOW, queued: false },
    { type: 'replace', offerId: old, request, now: NOW, queued: false },
    { type: 'replace', offerId: id, request: old, now: NOW, queued: false },
    { type: 'offer', offeredAt: 2, request: old, trackId: 'a', expires: LATER },
  ] as const
  for (const event of stale) {
    const result = transition(current, event)
    assert.equal(result.state, current, event.type)
    assert.equal(result.outcome, undefined)
    assert.deepEqual(result.rejected, { reason: 'stale', event })
  }
})

test('a play consumes the offer without cancelling a newer pick', () => {
  const request = Symbol()
  const id = Symbol()
  const current = { ...states.offered, id, request }
  const play = { type: 'play', offerId: id, trackId: 'a', now: NOW, queued: false } as const
  assert.deepEqual(transition(current, play), {
    state: { phase: 'none', request },
    outcome: { kind: 'accepted', trackId: 'a' },
  })
})

test('a switch immediately hides the old offer and cancels the pick before the queue read', () => {
  const current = { ...states.offered, id: Symbol(), request: Symbol() }
  const result = transition(current, { type: 'switchDj', now: NOW })
  assert.equal(result.state.phase, 'switching')
  assert.ok(!('request' in result.state))
  assert.equal(result.outcome, undefined)
})

test('a superseded room lookup is rejected before registering a request', () => {
  const lookup = { ...events.request, started: 1, previous: 2 }
  for (const state of Object.values(states)) {
    assert.deepEqual(transition(state, lookup), {
      state,
      rejected: { reason: 'stale', event: lookup },
    })
  }
})

test('late lookups stay stale after room history fills while independent work is preserved', () => {
  const store = createSuggestions()
  store.prune(NOW, 2)
  const lookup = { ...events.request, started: store.stamp() }
  store.dispatch('first', events.switchDj)
  assert.equal(store.dispatch('other', lookup).rejected, undefined)
  store.dispatch('third', events.close)
  assert.equal(store.dispatch('first', lookup).rejected?.reason, 'stale')
  assert.equal(store.dispatch('other', events.picked).rejected, undefined)
})
