import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transition } from './src/lifecycle.ts'

test('lease transitions reject all inapplicable events and obsolete owners without mutation', () => {
  const owner = { token: 'original', until: 40, tries: 1 }
  const claimed = { phase: 'claimed', ...owner }
  const running = { phase: 'running', ...owner }
  const states = [
    { phase: 'queued' },
    claimed,
    running,
    { phase: 'retrying', tries: 1, after: 15 },
    { phase: 'succeeded' },
    { phase: 'cancelled' },
    { phase: 'failed' },
  ]
  const matrix = [
    ['claimed', 'claimed', 'claimed', 'claimed', null, null, null],
    [null, 'running', null, null, null, null, null],
    [null, null, 'succeeded', null, null, null, null],
    [null, 'retrying', 'retrying', null, null, null, null],
    ['cancelled', 'cancelled', 'cancelled', 'cancelled', null, null, null],
  ]
  const take = { type: 'take', token: 'new', now: 40 }
  const events = [
    take,
    ...['start', 'finish', 'retry', 'cancel'].map((type) => ({ type, now: 20, token: 'original' })),
  ]
  events.forEach((event, i) =>
    states.forEach((before, j) => {
      const replay = transition(Object.freeze(before), event)
      if (matrix[i][j]) {
        assert.equal(replay.state.phase, matrix[i][j])
        assert.equal(replay.rejected, undefined)
      } else {
        assert.equal(replay.rejected.reason, 'invalid')
        assert.equal(replay.state, before)
      }
    }),
  )
  for (const event of events.slice(1, 4)) {
    const state = event.type === 'start' ? claimed : running
    for (const late of [
      { ...event, token: 'old' },
      { ...event, now: 40 },
    ]) {
      const rejected = transition(state, late)
      assert.equal(rejected.rejected.reason, 'stale')
      assert.equal(rejected.state, state)
    }
  }
  assert.equal(transition(running, { ...take, now: 39 }).rejected.reason, 'invalid')
  assert.equal(transition(states[3], { ...take, now: 14 }).rejected.reason, 'invalid')
  assert.equal(transition({ ...running, tries: 3 }, take).state.phase, 'failed')
  assert.equal(transition({ ...running, tries: 3 }, events[3]).state.phase, 'failed')
  assert.equal(transition(running, take).state.token, 'new')
})
