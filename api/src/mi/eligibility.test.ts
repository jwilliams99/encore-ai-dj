import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initial, transition, eligible, type Access, type Change } from './eligibility.ts'

const notice = {
  type: 'notice',
  at: 10,
  cohort: 'new',
  joinedAt: 15,
  effectiveAt: 20,
  expiresAt: 100,
  noticeVersion: 'example-1',
  policy: 'policy-1',
  rights: 'fixture-1',
} as const
const state = transition(initial, notice).state
const restricted = transition(state, { type: 'restrict', at: 25 }).state
const exited = transition(state, { type: 'exit', at: 25 }).state

test('without a prior notice, current rights and a matching revision, no event qualifies', () => {
  assert.equal(eligible(initial, 20, 20, 0), false)
  assert.equal(eligible(state, 19, 21, 1), false)
  assert.equal(eligible(state, 22, 21, 1), false)
  assert.equal(eligible(state, 20, 21, 1), true)
  assert.equal(eligible(state, 20, 100, 1), false)
  assert.equal(eligible(restricted, 24, 25, 1), false)
  assert.equal(eligible(exited, 24, 25, 1), false)
  assert.equal(transition(initial, { ...notice, joinedAt: 18, at: 19 }).rejected?.reason, 'invalid')
  assert.equal(transition(initial, { ...notice, joinedAt: 21 }).rejected?.reason, 'invalid')
  assert.equal(transition(initial, { ...notice, at: 20 }).rejected?.reason, 'invalid')
  const existing = transition(initial, { ...notice, cohort: 'existing', joinedAt: 1 }).state
  assert.equal(eligible(existing, 20, 20, 1), true)
  const restored = transition(restricted, { type: 'reinstate', at: 26 }).state
  assert.equal(eligible(restored, 26, 26, 1), false)
  assert.equal(eligible(restored, 25, 26, 3), false)
  assert.equal(eligible(restored, 26, 26, 3), true)
  assert.equal(transition(restored, { type: 'restrict', at: 24 }).rejected?.reason, 'stale')
})

test('eligibility transitions are explicit and account exit is final', () => {
  const events: Change[] = [
    { ...notice, cohort: 'existing', at: 30, effectiveAt: 40 },
    { type: 'restrict', at: 30 },
    { type: 'reinstate', at: 30 },
    { type: 'exit', at: 30 },
  ]
  const rows: [Access, string[]][] = [
    [initial, ['covered', '-', '-', 'exited']],
    [state, ['covered', 'restricted', '-', 'exited']],
    [restricted, ['-', '-', 'covered', 'exited']],
    [exited, ['-', '-', '-', '-']],
  ]
  for (const [before, expected] of rows)
    events.forEach((event, index) => {
      const result = transition(before, event)
      if (expected[index] === '-') {
        assert.equal(result.rejected?.reason, 'invalid')
        assert.equal(result.state, before)
      } else {
        assert.equal(result.rejected, undefined)
        assert.equal(result.state.phase, expected[index])
        assert.equal(result.state.revision, before.revision + 1)
      }
    })
})
