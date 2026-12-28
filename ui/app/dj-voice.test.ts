import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DJ_VOICE_GAIN, isDjVoicePlaying, playDjVoice, stopDjVoice } from './dj-voice.ts'

function fakeAudio(options: { fail?: boolean } = {}) {
  const audio = {
    played: false,
    paused: false,
    onended: null as (() => void) | null,
    onerror: null as (() => void) | null,
    play: async () => {
      if (options.fail) throw new Error('blocked')
      audio.played = true
    },
    pause: () => {
      audio.paused = true
    },
  }
  return audio
}

const deps = (audio: ReturnType<typeof fakeAudio>, ducks: boolean[], status = 200) => ({
  duck: (lowered: boolean) => ducks.push(lowered),
  fetcher: (async () => new Response('clip', { status })) as unknown as typeof fetch,
  createAudio: () => audio,
  createUrl: () => 'blob:clip',
  revokeUrl: () => {},
})

test('the DJ voice lowers the music while it plays and restores it at the end', async () => {
  const ducks: boolean[] = []
  const audio = fakeAudio()
  assert.equal(await playDjVoice('/clip', deps(audio, ducks)), true)
  assert.equal(audio.played, true)
  assert.deepEqual(ducks, [true])
  assert.equal(isDjVoicePlaying(), true)
  audio.onended?.()
  assert.deepEqual(ducks, [true, false])
  assert.equal(isDjVoicePlaying(), false)
})

test('a missing clip never touches the music; a blocked or stopped clip restores it', async () => {
  const ducks: boolean[] = []
  assert.equal(await playDjVoice('/clip', deps(fakeAudio(), ducks, 404)), false)
  assert.deepEqual(ducks, [])
  assert.equal(await playDjVoice('/clip', deps(fakeAudio({ fail: true }), ducks)), false)
  assert.deepEqual(ducks, [true, false])
  const audio = fakeAudio()
  await playDjVoice('/clip', deps(audio, ducks))
  stopDjVoice()
  assert.equal(audio.paused, true)
  assert.deepEqual(ducks, [true, false, true, false])
  audio.onended?.()
  assert.deepEqual(ducks, [true, false, true, false], 'restored once')
})

test('a new announcement replaces one still playing', async () => {
  const ducks: boolean[] = []
  const first = fakeAudio()
  const second = fakeAudio()
  await playDjVoice('/one', deps(first, ducks))
  await playDjVoice('/two', deps(second, ducks))
  assert.equal(first.paused, true)
  assert.equal(second.played, true)
  assert.deepEqual(ducks, [true, false, true])
  second.onended?.()
})

test('the DJ voice is boosted 20% before it plays, and still plays if the boost fails', async () => {
  const ducks: boolean[] = []
  const audio = fakeAudio()
  const boosts: Array<[unknown, number, boolean]> = []
  const played = await playDjVoice('/clip', {
    ...deps(audio, ducks),
    boost: async (element, gain) => {
      boosts.push([element, gain, audio.played])
    },
  })
  assert.equal(played, true)
  assert.equal(DJ_VOICE_GAIN, 1.2)
  assert.deepEqual(boosts, [[audio, DJ_VOICE_GAIN, false]], 'boosted once, before playing')
  stopDjVoice()

  const unboosted = fakeAudio()
  const stillPlayed = await playDjVoice('/clip', {
    ...deps(unboosted, ducks),
    boost: async () => {
      throw new Error('no audio engine')
    },
  })
  assert.equal(stillPlayed, true)
  assert.equal(unboosted.played, true)
  stopDjVoice()
})
