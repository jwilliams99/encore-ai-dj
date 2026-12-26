import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'
import { AUDIO } from '../src/js/audio-manifest.js'
import { DEFAULT_VOICE_ID, TRACK_PROMPTS, audioPlan } from './audio-plan.mjs'

const srcFile = (url) => new URL(`../src${url}`, import.meta.url)

test('every audio file the manifest lists exists, served from the site itself', () => {
  const listed = [...Object.values(AUDIO.voices).flat(), ...Object.values(AUDIO.tracks)].filter(
    Boolean,
  )
  for (const url of listed) {
    assert.match(url, /^\/audio\/(voices|tracks)\/[a-z0-9-]+\.mp3$/)
    assert.ok(existsSync(srcFile(url)), `${url} is in site/src`)
  }
})

test('each DJ has one voice slot per typed line, and a track prompt', () => {
  for (const dj of DJS) {
    assert.equal(AUDIO.voices[dj.id].length, dj.lines.length, `${dj.name} voice slots`)
    assert.ok(TRACK_PROMPTS[dj.id], `${dj.name} has a track prompt`)
  }
})

test('the audio plan speaks the DJs’ own lines, with per-DJ voice overrides', () => {
  const plan = audioPlan({ ENCORE_VOICE_LUNA: 'luna-voice' })
  assert.deepEqual(
    plan.voices.map((v) => v.lines),
    DJS.map((dj) => dj.lines),
  )
  assert.equal(plan.voices.find((v) => v.dj === 'luna').voiceId, 'luna-voice')
  assert.equal(plan.voices.find((v) => v.dj === 'roxy').voiceId, DEFAULT_VOICE_ID)
})

test('the CSP lets the site play only its own audio', () => {
  const headers = readFileSync(srcFile('/_headers'), 'utf8')
  assert.match(headers, /media-src 'self'/)
})

test('the generator never writes the API key anywhere', () => {
  const script = readFileSync(new URL('./generate-audio.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(script, /writeFile\([^)]*key/)
  assert.doesNotMatch(script, /console\.\w+\([^)]*\bkey\b/)
})
