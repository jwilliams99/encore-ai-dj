import assert from 'node:assert/strict'
import test from 'node:test'
import { DJS, rotationAfter } from '../src/js/djs.js'

test('after the chosen DJ, every other DJ follows once, in order, wrapping round', () => {
  const ids = DJS.map((dj) => dj.id)
  for (const [i, id] of ids.entries()) {
    const expected = [...ids.slice(i + 1), ...ids.slice(0, i)]
    assert.deepEqual(
      rotationAfter(id).map((dj) => dj.id),
      expected,
    )
  }
})

test('the rotation is a fresh list each time', () => {
  const first = rotationAfter(DJS[0].id)
  first.shift()
  assert.equal(rotationAfter(DJS[0].id).length, DJS.length - 1)
})
