// The music behind "Turn it up". Each DJ announces their song with a spoken
// intro, then the song plays from the top; without generated files, a short
// loop synthesised in the browser stands in (their own tempo, bass line and
// chord). Sound starts only when a visitor asks for it. Switching DJ while the
// music plays stops the song and starts the new DJ's announcement. A song plays
// once; onSongEnd hears when it finishes, so the page can hand over to the next
// DJ. level() feeds the glow and the page's pulse.

import { songGain, voiceGain as voiceGainFor } from './loudness.js'

const LOOKAHEAD_S = 0.12
const SCHEDULE_EVERY_MS = 25
const MASTER_VOLUME = 0.22

const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12)

// Each intro and song plays through its own gain, set from its measured
// loudness (loudness.js), so every song plays equally loud and each DJ's
// loudest moment sits the same amount above their song. A song's trim
// (trims.js) multiplies its gain on top. Gains above
// 1 are safe: they come before the master volume.
export function createSound({
  tracks = {},
  intros = {},
  loudness = { intros: {}, songs: {} },
  cues = {},
  trims = {},
  onSongEnd = () => {},
} = {}) {
  let context = null
  let master = null
  let analyser = null
  let samples = null
  let timer = null
  let dj = null
  let step = 0
  let nextTime = 0
  let beat = 0
  let track = null
  let trackGain = null
  let voiceGain = null
  let musicBus = null
  let announcer = null
  // Bumped by every announcement and stop, so a stale one never carries on.
  let turn = 0

  const envelope = (gain, time, peak, decay) => {
    gain.gain.setValueAtTime(peak, time)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay)
  }
  const voice = (type, freq, time, peak, decay, filterHz) => {
    const osc = context.createOscillator()
    const gain = context.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, time)
    let node = osc
    if (filterHz) {
      const filter = context.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(filterHz, time)
      osc.connect(filter)
      node = filter
    }
    node.connect(gain).connect(musicBus)
    envelope(gain, time, peak, decay)
    osc.start(time)
    osc.stop(time + decay + 0.05)
    return osc
  }
  const kick = (time) => {
    const osc = voice('sine', 150, time, 0.9, 0.35)
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.3)
  }
  const hat = (time, open) => {
    const length = context.sampleRate * (open ? 0.12 : 0.04)
    const buffer = context.createBuffer(1, length, context.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    const source = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const gain = context.createGain()
    source.buffer = buffer
    filter.type = 'highpass'
    filter.frequency.value = 7000
    source.connect(filter).connect(gain).connect(musicBus)
    envelope(gain, time, open ? 0.12 : 0.08, open ? 0.12 : 0.04)
    source.start(time)
  }

  // Sixteen sixteenth notes a bar: kick on the beat, hats off it, bass on the
  // eighths, and the DJ's chord once a bar.
  const playStep = (time) => {
    const sixteenth = step % 16
    if (sixteenth % 4 === 0) {
      kick(time)
      beat = 1
    }
    if (sixteenth % 4 === 2) hat(time, dj.tempo > 110 && sixteenth === 14)
    else if (dj.tempo > 110 && sixteenth % 2 === 1) hat(time, false)
    if (sixteenth % 2 === 0) {
      const note = 33 + dj.bass[(sixteenth / 2) % dj.bass.length]
      voice('sawtooth', frequency(note), time, 0.18, 0.22, 600)
    }
    if (sixteenth === 0) {
      for (const note of dj.chord) voice('triangle', frequency(note), time, 0.05, 1.8, 2200)
    }
    step += 1
  }

  let playing = false
  const silence = () => {
    clearInterval(timer)
    timer = null
    track.pause()
    announcer.pause()
  }
  // The DJ's song from the top if one was generated, otherwise the loop.
  const playSong = async () => {
    const url = tracks[dj.id]
    if (url) {
      if (!track.src.endsWith(url)) track.src = url
      trackGain.gain.value = songGain(loudness.songs[dj.id]) * (trims[dj.id] ?? 1)
      track.currentTime = 0
      try {
        await track.play()
        return
      } catch {
        // Fall back to the synthesised loop.
      }
    }
    track.pause()
    step = 0
    nextTime = context.currentTime + 0.05
    timer = setInterval(schedule, SCHEDULE_EVERY_MS)
  }
  // Resolves when the intro finishes, fails or is cut off.
  const spoken = () =>
    new Promise((resolve) => {
      const done = () => {
        for (const type of ['ended', 'error', 'pause']) announcer.removeEventListener(type, done)
        resolve()
      }
      for (const type of ['ended', 'error', 'pause']) announcer.addEventListener(type, done)
    })
  // Resolves when the intro reaches the DJ's cue (cues.js); never without one.
  // It checks the intro's own clock, so a stall while loading doesn't make the
  // song come in early.
  const cueReached = (cue, mine) =>
    new Promise((resolve) => {
      if (typeof cue !== 'number') return
      const check = () => {
        if (mine !== turn) return
        const left = cue - announcer.currentTime
        if (left <= 0) resolve()
        else setTimeout(check, left * 1000)
      }
      check()
    })
  // The DJ's intro, then their song: at their cue if they have one, otherwise
  // when the intro ends. The song loads while the DJ talks.
  const announce = async () => {
    const mine = ++turn
    silence()
    const song = tracks[dj.id]
    if (song && !track.src.endsWith(song)) {
      track.preload = 'auto'
      track.src = song
    }
    const url = intros[dj.id]
    if (url) {
      announcer.src = url
      voiceGain.gain.value = voiceGainFor(loudness.intros[dj.id])
      announcer.currentTime = 0
      const finished = spoken()
      try {
        await announcer.play()
        await Promise.race([finished, cueReached(cues[dj.id], mine)])
      } catch {
        // The browser refused the intro: go straight to the song.
      }
    }
    if (mine === turn && playing) await playSong()
  }

  const schedule = () => {
    const sixteenth = 60 / dj.tempo / 4
    while (nextTime < context.currentTime + LOOKAHEAD_S) {
      playStep(nextTime)
      nextTime += sixteenth
    }
  }

  return {
    playing: () => playing,
    async start(nextDj) {
      dj = nextDj
      if (!context) {
        const AudioContext = window.AudioContext ?? window.webkitAudioContext
        if (!AudioContext) return false
        context = new AudioContext()
        master = context.createGain()
        master.gain.value = MASTER_VOLUME
        analyser = context.createAnalyser()
        analyser.fftSize = 256
        samples = new Uint8Array(analyser.frequencyBinCount)
        musicBus = context.createGain()
        musicBus.connect(master)
        master.connect(analyser).connect(context.destination)
        track = new Audio()
        track.preload = 'none'
        track.addEventListener('ended', () => {
          if (playing) onSongEnd(dj)
        })
        trackGain = context.createGain()
        context.createMediaElementSource(track).connect(trackGain).connect(musicBus)
        announcer = new Audio()
        announcer.preload = 'none'
        voiceGain = context.createGain()
        context.createMediaElementSource(announcer).connect(voiceGain).connect(master)
      }
      await context.resume()
      playing = true
      // Not awaited: the intro takes a few seconds and the song follows it.
      announce()
      return true
    },
    stop() {
      playing = false
      turn += 1
      if (context) silence()
      context?.suspend()
    },
    async setDj(nextDj) {
      const changed = dj?.id !== nextDj.id
      dj = nextDj
      if (playing && changed) announce()
    },
    // Loudness from 0 to 1, with a kick on each beat that decays.
    level() {
      if (!analyser || !playing) return 0
      analyser.getByteFrequencyData(samples)
      let sum = 0
      for (let i = 0; i < 24; i++) sum += samples[i]
      beat *= 0.9
      return Math.min(1, (sum / (24 * 255)) * 0.8 + beat * 0.4)
    },
  }
}
