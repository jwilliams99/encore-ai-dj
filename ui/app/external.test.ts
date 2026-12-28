import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXTERNAL_SEEK_TOLERANCE_MS } from '@encore/contracts'
import { externalControl, type PlayerSnapshot } from './external.ts'

const song = 'spotify:track:one'
const at = (positionMs: number, time: number, over: Partial<PlayerSnapshot> = {}) => ({
  uri: song,
  paused: false,
  positionMs,
  durationMs: 200_000,
  at: time,
  ...over,
})

test('a pause or resume Encore did not ask for was done outside Encore', () => {
  const playing = at(10_000, 0)
  assert.deepEqual(externalControl(playing, at(11_000, 1000, { paused: true }), { paused: null }), {
    kind: 'external-pause',
    positionMs: 11_000,
  })
  assert.equal(
    externalControl(playing, at(11_000, 1000, { paused: true }), { paused: true }),
    null,
    "Encore's own pause is not external",
  )
  const paused = at(11_000, 1000, { paused: true })
  assert.deepEqual(externalControl(paused, at(11_000, 5000), { paused: null }), {
    kind: 'external-resume',
    positionMs: 11_000,
  })
})

test('a jump the clock does not explain is a seek outside Encore', () => {
  const playing = at(10_000, 0)
  assert.equal(externalControl(playing, at(15_000, 5000), { paused: null }), null, 'time passing')
  assert.equal(
    externalControl(playing, at(15_000 + EXTERNAL_SEEK_TOLERANCE_MS - 1, 5000), { paused: null }),
    null,
    'within tolerance',
  )
  assert.deepEqual(externalControl(playing, at(90_000, 5000), { paused: null }), {
    kind: 'external-seek',
    positionMs: 90_000,
    valueBefore: '15000',
    valueAfter: '90000',
  })
  // Seeking back while paused.
  const paused = at(60_000, 0, { paused: true })
  assert.deepEqual(externalControl(paused, at(5_000, 2000, { paused: true }), { paused: null }), {
    kind: 'external-seek',
    positionMs: 5_000,
    valueBefore: '60000',
    valueAfter: '5000',
  })
})

test('moving to another song mid-way is a skip outside Encore; the end of a song is not', () => {
  const midway = at(30_000, 0)
  assert.deepEqual(
    externalControl(midway, at(0, 1000, { uri: 'spotify:track:two' }), { paused: null }),
    { kind: 'external-skip', positionMs: 31_000, relatedUri: 'spotify:track:two' },
  )
  const ending = at(199_000, 0)
  assert.equal(
    externalControl(ending, at(0, 1500, { uri: 'spotify:track:two' }), { paused: null }),
    null,
    'Spotify moving on at the end of a song is a handover',
  )
  assert.equal(externalControl(null, midway, { paused: null }), null, 'nothing to compare yet')
})
