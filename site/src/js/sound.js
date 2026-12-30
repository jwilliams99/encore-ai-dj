// The DJs' audio. "Hear" plays the DJ's spoken intro, then their song: at
// their cue if they have one (cues.js), otherwise when the intro ends. "Play
// the song" plays the song alone. Sound starts only when a visitor asks for
// it, and starting another DJ cuts off whatever was playing. A song plays
// once; onSongEnd hears when it finishes, so the page can reset its buttons.
// Intros, their loudness and cues are listed by accent (accents.js), then DJ.

import { DEFAULT_ACCENT } from './accents.js'
import { songGain, voiceGain as voiceGainFor } from './loudness.js'
import { followSpectrum } from './spectrum.js'

const MASTER_VOLUME = 0.22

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
  onSpectrum,
  onSongEnd = () => {},
} = {}) {
  let context = null
  let master = null
  let dj = null
  let accent = DEFAULT_ACCENT
  let track = null
  let trackGain = null
  let voiceGain = null
  let musicBus = null
  let announcer = null
  // Bumped by every announcement and stop, so a stale one never carries on.
  let turn = 0

  let playing = false
  const silence = () => {
    track.pause()
    announcer.pause()
  }
  // The DJ's song from the top.
  const playSong = async () => {
    const url = tracks[dj.id]
    if (!url) return
    if (!track.src.endsWith(url)) track.src = url
    trackGain.gain.value = songGain(loudness.songs[dj.id]) * (trims[dj.id] ?? 1)
    track.currentTime = 0
    try {
      await track.play()
    } catch {
      // The browser refused to play; the visitor can try again.
    }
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
  const announce = async (withIntro, mine) => {
    silence()
    const song = tracks[dj.id]
    if (song && !track.src.endsWith(song)) {
      track.preload = 'auto'
      track.src = song
    }
    const url = withIntro ? intros[accent]?.[dj.id] : null
    if (url) {
      announcer.src = url
      voiceGain.gain.value = voiceGainFor(loudness.intros[accent]?.[dj.id])
      announcer.currentTime = 0
      const finished = spoken()
      try {
        await announcer.play()
        await Promise.race([finished, cueReached(cues[accent]?.[dj.id], mine)])
      } catch {
        // The browser refused the intro: go straight to the song.
      }
    }
    if (mine === turn && playing) await playSong()
  }

  return {
    playing: () => playing,
    // The DJ's intro, in the chosen accent, then their song; or with
    // { intro: false } the song alone.
    async start(nextDj, { intro = true, accent: nextAccent = DEFAULT_ACCENT } = {}) {
      dj = nextDj
      accent = nextAccent
      if (!context) {
        const AudioContext = window.AudioContext ?? window.webkitAudioContext
        if (!AudioContext) return false
        context = new AudioContext()
        master = context.createGain()
        master.gain.value = MASTER_VOLUME
        musicBus = context.createGain()
        musicBus.connect(master)
        master.connect(context.destination)
        track = new Audio()
        track.preload = 'none'
        track.addEventListener('ended', () => {
          if (!playing) return
          playing = false
          onSongEnd(dj)
        })
        trackGain = context.createGain()
        context.createMediaElementSource(track).connect(trackGain).connect(musicBus)
        announcer = new Audio()
        announcer.preload = 'none'
        voiceGain = context.createGain()
        context.createMediaElementSource(announcer).connect(voiceGain).connect(master)
      }
      const mine = ++turn
      await context.resume()
      if (mine !== turn) return
      playing = true
      // Not awaited: the intro takes a few seconds and the song follows it.
      announce(intro, mine)
      if (onSpectrum) followSpectrum(context, master, () => playing && mine === turn, onSpectrum)
      return true
    },
    stop() {
      playing = false
      turn += 1
      if (context) silence()
      context?.suspend()
    },
  }
}
