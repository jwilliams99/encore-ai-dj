// Tapping a DJ's name in "Pick a DJ" plays them, as their "Hear" button does
// (owner direction, 29 December 2026).
import assert from 'node:assert/strict'
import test from 'node:test'
import { pickAction } from '../src/js/picker.js'

test('tapping a DJ’s name plays their intro, then their song', () => {
  assert.equal(pickAction({ picked: 'gigi', hearing: null }), 'hear')
  assert.equal(pickAction({ picked: 'gigi', hearing: 'rusty' }), 'hear', 'another DJ takes over')
})

test('tapping the name of the DJ you are hearing stops them, as “Stop playing” does', () => {
  assert.equal(pickAction({ picked: 'rusty', hearing: 'rusty' }), 'stop')
})
