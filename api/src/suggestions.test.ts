import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_SUGGESTION,
  createSuggestions,
  transition,
  type Suggestion,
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

const states: Record<string, SuggestionState> = {
  none: NO_SUGGESTION,
  offered: { phase: 'offered', trackId: 'a', expires: LATER },
  // Not a phase: an offered suggestion past its expiry, which every event
  // treats as no suggestion.
  expired: { phase: 'offered', trackId: 'a', expires: EARLIER },
}

const events: Record<string, SuggestionEvent> = {
  offer: { type: 'offer', trackId: 'b', expires: LATER },
  'replace (not queued)': { type: 'replace', now: NOW, queued: false },
  'replace (queued)': { type: 'replace', now: NOW, queued: true },
  'play the suggestion': { type: 'play', trackId: 'a', now: NOW, queued: true },
  'play another (not queued)': { type: 'play', trackId: 'b', now: NOW, queued: false },
  'play another (queued)': { type: 'play', trackId: 'b', now: NOW, queued: true },
  'switchDj (not queued)': { type: 'switchDj', now: NOW, queued: false },
  'switchDj (queued)': { type: 'switchDj', now: NOW, queued: true },
  close: { type: 'close' },
}

// Every situation × every event: the next phase, with what the caller records
// (an acceptance or an ignored suggestion), or the rejection.
type Outcome = 'none' | 'offered' | 'accepted' | 'ignored' | 'invalid'
const table: Record<string, Record<string, Outcome>> = {
  none: {
    offer: 'offered',
    'replace (not queued)': 'invalid',
    'replace (queued)': 'invalid',
    'play the suggestion': 'invalid',
    'play another (not queued)': 'invalid',
    'play another (queued)': 'invalid',
    'switchDj (not queued)': 'invalid',
    'switchDj (queued)': 'invalid',
    close: 'invalid',
  },
  offered: {
    offer: 'offered',
    'replace (not queued)': 'ignored',
    // Waiting in Coming up: taken up, not ignored, so it stays.
    'replace (queued)': 'offered',
    'play the suggestion': 'accepted',
    'play another (not queued)': 'ignored',
    'play another (queued)': 'offered',
    'switchDj (not queued)': 'ignored',
    // The old DJ's queue: dropped, never ignored (#329).
    'switchDj (queued)': 'none',
    close: 'none',
  },
  expired: {
    offer: 'offered',
    'replace (not queued)': 'none',
    'replace (queued)': 'none',
    'play the suggestion': 'none',
    'play another (not queued)': 'none',
    'play another (queued)': 'none',
    'switchDj (not queued)': 'none',
    'switchDj (queued)': 'none',
    close: 'none',
  },
}

test('every situation against every event gives the expected next state', () => {
  for (const [situation, row] of Object.entries(table)) {
    for (const [name, expected] of Object.entries(row)) {
      const state = states[situation]
      const event = events[name]
      const result = transition(state, event)
      const label = `${situation} × ${name}`
      if (expected === 'invalid') {
        assert.deepEqual(result.rejected, { reason: 'invalid', event }, label)
        assert.equal(result.state, state, `${label}: an invalid event leaves the state unchanged`)
        assert.equal(result.outcome, undefined, label)
        continue
      }
      assert.equal(result.rejected, undefined, label)
      if (expected === 'accepted' || expected === 'ignored') {
        assert.equal(result.state.phase, 'none', label)
        assert.deepEqual(result.outcome, { kind: expected, trackId: 'a' }, label)
        continue
      }
      assert.equal(result.state.phase, expected, label)
      assert.equal(result.outcome, undefined, `${label}: nothing to record`)
    }
  }
})

test('a waiting suggestion still waiting at its exact expiry time has expired', () => {
  const state: SuggestionState = { phase: 'offered', trackId: 'a', expires: NOW }
  const result = transition(state, { type: 'play', trackId: 'a', now: NOW, queued: false })
  assert.deepEqual(result, { state: NO_SUGGESTION })
})

test('a new offer replaces the waiting suggestion with the new song and expiry', () => {
  const result = transition(states.offered, { type: 'offer', trackId: 'b', expires: 3_000 })
  assert.deepEqual(result, { state: { phase: 'offered', trackId: 'b', expires: 3_000 } })
})

test('queued and then played under the same DJ is accepted (the gap the PR #328 review found)', () => {
  const queued = transition(states.offered, { type: 'replace', now: NOW, queued: true })
  assert.equal(queued.state, states.offered, 'a queued suggestion survives a new request')
  const played = transition(queued.state, { type: 'play', trackId: 'a', now: NOW, queued: true })
  assert.deepEqual(played.outcome, { kind: 'accepted', trackId: 'a' })
})

test('queued and then switched to another DJ is dropped, never ignored or accepted', () => {
  const switched = transition(states.offered, { type: 'switchDj', now: NOW, queued: true })
  assert.deepEqual(switched, { state: NO_SUGGESTION })
  const played = transition(switched.state, { type: 'play', trackId: 'a', now: NOW, queued: true })
  assert.equal(played.outcome, undefined, 'playing it later is a plain queued song')
})

test('the room store keeps one suggestion per room and forgets it when it ends', () => {
  const rooms = new Map<string, Suggestion>()
  const suggestions = createSuggestions(rooms)
  suggestions.dispatch('r1', { type: 'offer', trackId: 'a', expires: LATER })
  suggestions.dispatch('r2', { type: 'offer', trackId: 'b', expires: LATER })
  assert.deepEqual(rooms.get('r1'), { trackId: 'a', expires: LATER })
  assert.deepEqual(suggestions.waiting('r1', NOW), { trackId: 'a', expires: LATER })
  assert.equal(suggestions.waiting('r1', LATER), undefined, 'expired at its expiry time')
  const played = suggestions.dispatch('r1', { type: 'play', trackId: 'a', now: NOW, queued: false })
  assert.deepEqual(played.outcome, { kind: 'accepted', trackId: 'a' })
  assert.equal(rooms.has('r1'), false, 'an ended suggestion leaves the map')
  assert.equal(rooms.has('r2'), true, 'other rooms are untouched')
  const rejected = suggestions.dispatch('r1', { type: 'close' })
  assert.equal(rejected.rejected?.reason, 'invalid')
})

test('pruning removes expired suggestions and the oldest rooms beyond capacity (#159)', () => {
  const rooms = new Map<string, Suggestion>()
  const suggestions = createSuggestions(rooms)
  suggestions.dispatch('old', { type: 'offer', trackId: 'a', expires: EARLIER })
  suggestions.dispatch('r1', { type: 'offer', trackId: 'b', expires: LATER })
  suggestions.dispatch('r2', { type: 'offer', trackId: 'c', expires: LATER })
  suggestions.prune(NOW, 1)
  assert.deepEqual([...rooms.keys()], ['r2'])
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
    { type: 'offer', request: old, trackId: 'a', expires: LATER },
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
  const result = transition(current, { type: 'switchDj', now: NOW, queued: false })
  assert.equal(result.state.phase, 'switching')
  assert.ok(!('request' in result.state))
  assert.equal(result.outcome, undefined)
})
