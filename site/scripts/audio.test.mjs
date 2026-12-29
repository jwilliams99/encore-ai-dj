import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'
import { AUDIO } from '../src/js/audio-manifest.js'
import { SONG_LENGTH_MS, audioPlan } from './audio-plan.mjs'
import { ACCENTS } from '../src/js/accents.js'

const srcFile = (url) => new URL(`../src${url}`, import.meta.url)

test('every DJ has a spoken intro in every accent and a full-length song, served from the site itself', () => {
  assert.deepEqual(Object.keys(AUDIO.intros).sort(), ACCENTS.map((a) => a.id).sort())
  for (const dj of DJS) {
    for (const { id: accent } of ACCENTS) {
      const url = AUDIO.intros[accent][dj.id]
      assert.equal(url, `/audio/intros/${accent}/${dj.id}.mp3`, `${dj.name} (${accent})`)
      assert.ok(existsSync(srcFile(url)), `${url} is in site/src`)
    }
    const song = AUDIO.songs[dj.id]
    assert.equal(song, `/audio/songs/${dj.id}.mp3`, `${dj.name}'s song`)
    assert.ok(existsSync(srcFile(song)), `${song} is in site/src`)
  }
  assert.ok(SONG_LENGTH_MS > 3 * 60_000, 'songs run over three minutes')
})

test('each DJ introduces their own song by name', () => {
  for (const dj of DJS) {
    assert.ok(dj.song.title, `${dj.name} has a song`)
    for (const { id } of ACCENTS) {
      assert.ok(dj.intro[id].includes(dj.name), `${dj.name} (${id}) says their name`)
      assert.ok(dj.intro[id].includes(dj.song.title), `${dj.name} (${id}) names "${dj.song.title}"`)
    }
  }
})

test('the audio plan speaks each intro in its own voice and records the song prompts', () => {
  const plan = audioPlan()
  assert.ok(
    plan.intros.every(
      (intro) => intro.text === DJS.find((dj) => dj.id === intro.dj).intro[intro.accent],
    ),
    'each accent speaks its own lines',
  )
  // Each accent speaks every intro, each in its own voice.
  for (const { id: accent } of ACCENTS) {
    const intros = plan.intros.filter((intro) => intro.accent === accent)
    assert.deepEqual(
      intros.map((intro) => intro.dj),
      DJS.map((dj) => dj.id),
      `${accent} covers every DJ`,
    )
    assert.equal(new Set(intros.map((intro) => intro.voiceId)).size, DJS.length)
  }
  assert.equal(new Set(plan.intros.map((intro) => intro.voiceId)).size, DJS.length * ACCENTS.length)
  assert.ok(plan.intros.every((intro) => intro.file === `intros/${intro.accent}/${intro.dj}.mp3`))
  for (const song of plan.songs) {
    const dj = DJS.find((d) => d.id === song.dj)
    assert.match(song.prompt, new RegExp(dj.style, 'i'), `${dj.name}'s prompt names the genre`)
  }
  const overridden = audioPlan({ ENCORE_VOICE_UK_VEX: 'other' }).intros
  assert.equal(overridden.find((i) => i.accent === 'uk' && i.dj === 'vex').voiceId, 'other')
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
