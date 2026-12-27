import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DJ_TOP_UP_RETRY_MS,
  djSearchLabel,
  needsDjTopUp,
  trackCompletion,
  rotation,
} from './continuity.ts'

test('only a natural SDK completion advances once, never a pause or another track', () => {
  const end = trackCompletion('uri')
  const state = (paused: boolean, position: number, uri = 'uri') => ({
    paused,
    position,
    duration: 30000,
    track_window: { current_track: { uri } },
  })
  assert.equal(end(state(true, 0)), false)
  assert.equal(end(state(false, 0)), false)
  assert.equal(end(state(true, 0)), false)
  assert.equal(end(state(false, 29900)), false)
  assert.equal(end(state(true, 0, 'other')), false)
  assert.equal(end(state(false, 29900)), false)
  assert.equal(end(state(true, 0)), true)
  assert.equal(end(state(true, 0)), false)
})
test('DJ rotation honours an authored style and advances through the pool', () => {
  const previous = rotation('metal')
  assert.deepEqual(rotation('rock metal', previous), { genre: 'metal', offset: 1 })
  assert.deepEqual(rotation('rock metal'), { genre: 'metal', offset: 0 })
  assert.deepEqual(rotation('disco', previous), { genre: 'disco', offset: 0 })
  assert.deepEqual(rotation('unknown', previous), { genre: 'metal', offset: 1 })
})
test('the most specific matching genre wins, by whole words', () => {
  assert.equal(rotation('Pop punk').genre, 'pop punk')
  assert.equal(rotation('Pop-Punk / Emo').genre, 'pop punk')
  assert.equal(rotation('Thrash metal').genre, 'thrash metal')
  assert.equal(rotation('Electronic / Pop').genre, 'electronic')
  assert.equal(rotation('Emotional ballads').genre, 'dance', 'emo needs the whole word')
})

test('the DJ tops up whenever the host has the room open, until the queue holds its depth', () => {
  const room = (requests: number, queueDepth?: number) => ({
    requests: Array.from({ length: requests }, (_, i) => `sp-${i}`),
    ...(queueDepth ? { queueDepth } : {}),
  })
  // Playing, paused, stopped or just reloaded: the state of playback is irrelevant.
  assert.equal(needsDjTopUp(room(0), false), true)
  assert.equal(needsDjTopUp(room(4), false), true)
  assert.equal(needsDjTopUp(room(5), false), false, 'the default depth is five songs')
  assert.equal(needsDjTopUp(room(6), false), false)
  assert.equal(needsDjTopUp(room(2, 3), false), true)
  assert.equal(needsDjTopUp(room(3, 3), false), false)
  // Guests never ask the DJ for picks, and there is nothing to fill without a room.
  assert.equal(needsDjTopUp(room(0), true), false)
  assert.equal(needsDjTopUp(undefined, false), false)
  assert.ok(DJ_TOP_UP_RETRY_MS > 0)
})

test('the searching row says how many more songs the DJ is looking for', () => {
  const room = (requests: number, queueDepth?: number) => ({
    requests: Array.from({ length: requests }, (_, i) => `sp-${i}`),
    queueDepth,
  })
  assert.equal(djSearchLabel('Steel DJ', room(2)), 'Steel DJ is looking for 3 more songs')
  assert.equal(djSearchLabel('Steel DJ', room(4)), 'Steel DJ is looking for 1 more song')
  assert.equal(djSearchLabel('Gigi', room(1, 3)), 'Gigi is looking for 2 more songs')
  // Never zero or negative while a search is running.
  assert.equal(djSearchLabel('Gigi', room(7, 5)), 'Gigi is looking for 1 more song')
})
