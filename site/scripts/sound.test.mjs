import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers'
import { createSound } from '../src/js/sound.js'
import { DEFAULT_ACCENT } from '../src/js/accents.js'
import { AUDIO } from '../src/js/audio-manifest.js'
import {
  LOUDNESS,
  LOUDNESS_TARGET_LUFS,
  VOICE_PEAK_ABOVE_SONG_LU,
  songGain,
} from '../src/js/loudness.js'

// Just enough of the browser's audio to see what plays, and in what order.
const played = []
class FakeAudio {
  constructor() {
    this.src = ''
    this.currentTime = 0
    this.paused = true
    this.listeners = {}
  }
  addEventListener(type, fn) {
    ;(this.listeners[type] ??= []).push(fn)
  }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn)
  }
  emit(type) {
    for (const fn of [...(this.listeners[type] ?? [])]) fn()
  }
  async play() {
    this.paused = false
    played.push(`${this.src}@${this.currentTime}`)
  }
  pause() {
    this.paused = true
    this.emit('pause')
  }
}
const node = () => ({
  gain: { value: 1, setTargetAtTime() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
  frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
  start() {},
  stop() {},
  connect: (next) => next,
  disconnect() {},
  fftSize: 0,
  frequencyBinCount: 8,
  getByteFrequencyData() {},
})
class FakeContext {
  currentTime = 0
  destination = {}
  createGain = node
  createAnalyser = node
  // Counts synthesised notes: the page has no synthesised beat any more.
  createOscillator() {
    oscillators.push(1)
    return node()
  }
  createBiquadFilter = node
  createBufferSource = node
  sampleRate = 8
  createBuffer(channels, length) {
    return { getChannelData: () => new Float32Array(length) }
  }
  // Remember which gain each audio element plays through.
  createMediaElementSource(element) {
    const source = node()
    source.connect = (next) => {
      gainOf.set(element, next)
      return next
    }
    return source
  }
  async resume() {}
  async suspend() {}
}
const gainOf = new Map()
const oscillators = []
globalThis.window = { AudioContext: FakeContext }
const elements = []
globalThis.Audio = class extends FakeAudio {
  constructor() {
    super()
    elements.push(this)
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const rusty = { id: 'rusty' }
const vex = { id: 'vex' }
const setup = () => {
  played.length = 0
  elements.length = 0
  const sound = createSound({
    tracks: { rusty: '/songs/rusty.mp3', vex: '/songs/vex.mp3' },
    intros: { au: { rusty: '/intros/rusty.mp3', vex: '/intros/vex.mp3' } },
    loudness: LOUDNESS,
  })
  const playing = (src) => elements.find((el) => el.src === src && !el.paused)
  return { sound, playing }
}
const finishIntro = async (playing, src) => {
  playing(src).emit('ended')
  await tick()
}

test('the DJ announces their song, then it plays from the top', async () => {
  const { sound, playing } = setup()
  await sound.start(rusty)
  assert.deepEqual(played, ['/intros/rusty.mp3@0'], 'only the intro so far')
  await finishIntro(playing, '/intros/rusty.mp3')
  assert.deepEqual(played, ['/intros/rusty.mp3@0', '/songs/rusty.mp3@0'])
})

test('starting another DJ stops the song, plays their intro, then their song', async () => {
  const { sound, playing } = setup()
  await sound.start(rusty)
  await finishIntro(playing, '/intros/rusty.mp3')
  await sound.start(vex)
  assert.ok(!playing('/songs/rusty.mp3'), 'Rusty’s song stopped')
  assert.equal(played.at(-1), '/intros/vex.mp3@0')
  await finishIntro(playing, '/intros/vex.mp3')
  assert.equal(played.at(-1), '/songs/vex.mp3@0')
})

test('stopping during the intro means the song never starts', async () => {
  const { sound, playing } = setup()
  await sound.start(rusty)
  const intro = playing('/intros/rusty.mp3')
  sound.stop()
  intro.emit('ended')
  await tick()
  assert.deepEqual(played, ['/intros/rusty.mp3@0'])
})

test('a DJ started mid-intro takes straight over', async () => {
  const { sound, playing } = setup()
  await sound.start(rusty)
  await sound.start(vex)
  await tick()
  assert.ok(!played.includes('/songs/rusty.mp3@0'), 'Rusty’s song never starts')
  assert.equal(played.at(-1), '/intros/vex.mp3@0')
  await finishIntro(playing, '/intros/vex.mp3')
  assert.deepEqual(played.slice(-2), ['/intros/vex.mp3@0', '/songs/vex.mp3@0'])
})

test('“Play the song” plays the song alone, from the top', async () => {
  const { sound } = setup()
  await sound.start(rusty, { intro: false })
  await tick()
  assert.deepEqual(played, ['/songs/rusty.mp3@0'])
})

test('without a song file nothing plays: there is no synthesised beat (owner approval, 29 December 2026)', async () => {
  played.length = 0
  oscillators.length = 0
  const sound = createSound({ tracks: {}, intros: {} })
  // The old DJ data had a tempo, bass line and chord for the synthesiser.
  await sound.start({ ...rusty, tempo: 128, bass: [0], chord: [52] })
  await new Promise((resolve) => setTimeout(resolve, 80))
  sound.stop()
  assert.deepEqual(played, [])
  assert.equal(oscillators.length, 0)
})

test('without an intro the song starts straight away', async () => {
  played.length = 0
  const sound = createSound({ tracks: { rusty: '/songs/rusty.mp3' }, intros: {} })
  await sound.start(rusty)
  await tick()
  assert.deepEqual(played, ['/songs/rusty.mp3@0'])
})

test('a song plays once and, when it ends, the run is told which DJ finished', async () => {
  const finished = []
  played.length = 0
  elements.length = 0
  const sound = createSound({
    tracks: { rusty: '/songs/rusty.mp3' },
    intros: {},
    onSongEnd: (dj) => finished.push(dj.id),
  })
  await sound.start(rusty)
  await tick()
  const song = elements.find((el) => el.src === '/songs/rusty.mp3')
  assert.notEqual(song.loop, true, 'songs no longer loop')
  song.emit('ended')
  assert.deepEqual(finished, ['rusty'])
})

test('a song that ends after the music was stopped does not move the run on', async () => {
  const finished = []
  elements.length = 0
  const sound = createSound({
    tracks: { rusty: '/songs/rusty.mp3' },
    intros: {},
    onSongEnd: (dj) => finished.push(dj.id),
  })
  await sound.start(rusty)
  await tick()
  sound.stop()
  elements.find((el) => el.src === '/songs/rusty.mp3').emit('ended')
  assert.deepEqual(finished, [])
})

// Loudness a file reaches through its gain, in LUFS.
const heardAt = (lufs, gain) => lufs + 20 * Math.log10(gain)

// Intros are measured by their loudest moment (EBU R128 momentary maximum),
// songs by their integrated loudness (owner direction, 29 December 2026): a
// DJ whose delivery swings from low lines to a shout isn't boosted until the
// shout towers over the music.
test('each DJ’s loudest moment sits the same amount above their song', async () => {
  const { sound, playing } = setup()
  for (const dj of [rusty, vex]) {
    await sound.start(dj)
    const intro = playing(`/intros/${dj.id}.mp3`)
    const voice = heardAt(LOUDNESS.intros.au[dj.id], gainOf.get(intro).gain.value)
    await finishIntro(playing, `/intros/${dj.id}.mp3`)
    const song = playing(`/songs/${dj.id}.mp3`)
    const music = heardAt(LOUDNESS.songs[dj.id], gainOf.get(song).gain.value)
    assert.ok(
      Math.abs(voice - (LOUDNESS_TARGET_LUFS + VOICE_PEAK_ABOVE_SONG_LU)) < 0.1,
      `${dj.id}'s loudest moment at ${voice.toFixed(1)} LUFS`,
    )
    assert.ok(
      Math.abs(music - LOUDNESS_TARGET_LUFS) < 0.1,
      `${dj.id}'s song at ${music.toFixed(1)} LUFS`,
    )
  }
})

test('every intro and song has a loudness measurement', () => {
  for (const [accent, intros] of Object.entries(AUDIO.intros))
    for (const id of Object.keys(intros))
      assert.equal(
        typeof LOUDNESS.intros[accent]?.[id],
        'number',
        `intros/${accent}/${id} is measured`,
      )
  for (const id of Object.keys(AUDIO.songs))
    assert.equal(typeof LOUDNESS.songs[id], 'number', `songs/${id} is measured`)
})

// The flags at the top of the page choose the DJs' accent (owner direction,
// 29 December 2026): each accent has its own intros, loudness and cues.
test('the chosen accent picks that accent’s intro, loudness and cue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  played.length = 0
  elements.length = 0
  const sound = createSound({
    tracks: { vex: '/songs/vex.mp3' },
    intros: { au: { vex: '/intros/au/vex.mp3' }, uk: { vex: '/intros/uk/vex.mp3' } },
    loudness: { intros: { au: { vex: -13 }, uk: { vex: -20 } }, songs: { vex: -9.4 } },
    cues: { au: { vex: 7.9 }, uk: { vex: 2 } },
  })
  await sound.start(vex, { accent: 'uk' })
  await flush()
  const intro = elements.find((el) => el.src === '/intros/uk/vex.mp3')
  assert.deepEqual(played, ['/intros/uk/vex.mp3@0'], 'the British intro plays')
  assert.ok(
    Math.abs(
      heardAt(-20, gainOf.get(intro).gain.value) -
        (LOUDNESS_TARGET_LUFS + VOICE_PEAK_ABOVE_SONG_LU),
    ) < 0.1,
    'at the British take’s own loudness',
  )
  intro.currentTime = 2
  t.mock.timers.tick(2000)
  await flush()
  assert.deepEqual(
    played,
    ['/intros/uk/vex.mp3@0', '/songs/vex.mp3@0'],
    'at the British take’s cue',
  )
})

test('without an accent the DJs speak in the default one', async () => {
  const { sound } = setup()
  await sound.start(rusty)
  assert.equal(DEFAULT_ACCENT, 'au')
  assert.deepEqual(played, ['/intros/rusty.mp3@0'])
})

test('a DJ with a cue starts their song partway through the intro (owner direction, 29 December 2026)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  played.length = 0
  elements.length = 0
  const cue = 7.83
  const sound = createSound({
    tracks: { vex: '/songs/vex.mp3' },
    intros: { au: { vex: '/intros/vex.mp3' } },
    cues: { au: { vex: cue } },
  })
  await sound.start(vex)
  await flush()
  const intro = elements.find((el) => el.src === '/intros/vex.mp3')
  assert.ok(
    elements.some((el) => el.src === '/songs/vex.mp3' && el.preload === 'auto'),
    'the song loads while the DJ talks',
  )
  assert.deepEqual(played, ['/intros/vex.mp3@0'], 'no song before the cue')
  intro.currentTime = cue
  t.mock.timers.tick(cue * 1000)
  await flush()
  assert.deepEqual(played, ['/intros/vex.mp3@0', '/songs/vex.mp3@0'], 'the song starts at the cue')
  assert.equal(intro.paused, false, 'the DJ finishes over the song')
  intro.emit('ended')
  await flush()
  assert.equal(played.length, 2, 'the end of the intro does not restart the song')
})

test('a cue that fires after another DJ started does nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  played.length = 0
  elements.length = 0
  const sound = createSound({
    tracks: { vex: '/songs/vex.mp3', rusty: '/songs/rusty.mp3' },
    intros: { au: { vex: '/intros/vex.mp3', rusty: '/intros/rusty.mp3' } },
    cues: { au: { vex: 7.83 } },
  })
  await sound.start(vex)
  await flush()
  await sound.start(rusty)
  await flush()
  elements.find((el) => el.src === '/intros/rusty.mp3').currentTime = 9
  t.mock.timers.tick(8000)
  await flush()
  assert.ok(!played.includes('/songs/vex.mp3@0'), 'Vex’s song never starts')
})

test('a song trim raises that song on top of its loudness match (owner direction, 29 December 2026)', async () => {
  played.length = 0
  elements.length = 0
  const trim = 1.1
  const sound = createSound({
    tracks: { vex: '/songs/vex.mp3' },
    intros: {},
    loudness: LOUDNESS,
    trims: { vex: trim },
  })
  await sound.start(vex)
  await tick()
  const song = elements.find((el) => el.src === '/songs/vex.mp3')
  const expected = songGain(LOUDNESS.songs.vex) * trim
  assert.ok(
    Math.abs(gainOf.get(song).gain.value - expected) < 1e-9,
    `Vex's song gain ${gainOf.get(song).gain.value}, expected ${expected}`,
  )
})

test('a stopped or superseded start cannot resume an old DJ after unlocking audio', async (t) => {
  const { sound } = setup()
  const unlock = Promise.withResolvers()
  t.mock.method(FakeContext.prototype, 'resume', () => unlock.promise)
  const first = sound.start(rusty)
  sound.stop()
  const second = sound.start(vex)
  unlock.resolve()
  await Promise.all([first, second])
  assert.deepEqual(played, ['/intros/vex.mp3@0'])
})

test('post-gain bins use the context sample rate and retain peaks without normalising fades', async (t) => {
  const frame = t.mock.fn()
  t.mock.method(
    globalThis.window,
    'AudioContext',
    class extends FakeContext {
      sampleRate = 96000
      createAnalyser = () => ({
        ...node(),
        get frequencyBinCount() {
          return this.fftSize / 2
        },
        getByteFrequencyData(bins) {
          bins.fill(0)
          bins[Math.round((175 * this.fftSize) / this.sampleRate)] = 170
          bins[Math.round((8500 * this.fftSize) / this.sampleRate)] = 85
        },
        sampleRate: this.sampleRate,
      })
    },
  )
  globalThis.window.requestAnimationFrame = frame
  const levels = []
  const sound = createSound({ onSpectrum: (bars) => levels.push([...bars]) })
  await sound.start(rusty)
  assert.equal(frame.mock.callCount(), 1)
  frame.mock.calls[0].arguments[0]()
  assert.deepEqual(levels, [[0, 170, 0, 0, 0, 0, 85]])
  sound.stop()
  frame.mock.calls[1].arguments[0]()
  assert.equal(levels.length, 1, 'no stale frame')
})
