import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'
import { AUDIO } from '../src/js/audio-manifest.js'
import { SONG_LENGTH_MS, audioPlan } from './audio-plan.mjs'

const srcFile = (url) => new URL(`../src${url}`, import.meta.url)

test('every DJ has a spoken intro and a full-length song, served from the site itself', () => {
  for (const dj of DJS) {
    for (const url of [AUDIO.intros[dj.id], AUDIO.songs[dj.id]]) {
      assert.match(url, /^\/audio\/(intros|songs)\/[a-z0-9-]+\.mp3$/, `${dj.name}: ${url}`)
      assert.ok(existsSync(srcFile(url)), `${url} is in site/src`)
    }
  }
  assert.ok(SONG_LENGTH_MS > 3 * 60_000, 'songs run over three minutes')
})

test('each DJ introduces their own song by name', () => {
  for (const dj of DJS) {
    assert.ok(dj.song.title, `${dj.name} has a song`)
    assert.ok(dj.intro.includes(dj.name), `${dj.name} says their name`)
    assert.ok(dj.intro.includes(dj.song.title), `${dj.name} names "${dj.song.title}"`)
  }
})

test('the audio plan speaks each intro in its own voice and records the song prompts', () => {
  const plan = audioPlan()
  assert.deepEqual(
    plan.intros.map((intro) => intro.text),
    DJS.map((dj) => dj.intro),
  )
  assert.equal(new Set(plan.intros.map((intro) => intro.voiceId)).size, DJS.length)
  for (const song of plan.songs) {
    const dj = DJS.find((d) => d.id === song.dj)
    assert.match(song.prompt, new RegExp(dj.style, 'i'), `${dj.name}'s prompt names the genre`)
  }
  assert.equal(audioPlan({ ENCORE_VOICE_VEX: 'other' }).intros[2].voiceId, 'other')
})

test('the old DJs’ audio is gone', () => {
  for (const old of ['roxy', 'luna', 'frankie']) {
    assert.ok(!existsSync(srcFile(`/audio/tracks/${old}.mp3`)), `${old} track removed`)
    assert.ok(!existsSync(srcFile(`/audio/voices/${old}-0.mp3`)), `${old} voices removed`)
  }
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
