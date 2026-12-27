// The music behind "Turn it up". Each DJ plays their generated genre track
// when site/src/audio has one, and otherwise a short loop synthesised in the
// browser with their own tempo, bass line and chord. Sound starts only when
// a visitor asks for it. level() feeds the glow and the page's pulse, and
// say() plays a DJ voice line over the music, which dips while they talk.

const LOOKAHEAD_S = 0.12
const SCHEDULE_EVERY_MS = 25
const MASTER_VOLUME = 0.22
const TRACK_VOLUME = 0.8
const DUCKED = 0.35

const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12)

export function createSound({ tracks = {} } = {}) {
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
  let musicBus = null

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
  // The DJ's track if one was generated, otherwise the synthesised loop.
  const play = async () => {
    clearInterval(timer)
    timer = null
    const url = tracks[dj.id]
    if (url) {
      if (!track.src.endsWith(url)) track.src = url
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
        track.loop = true
        track.preload = 'none'
        trackGain = context.createGain()
        trackGain.gain.value = TRACK_VOLUME
        context.createMediaElementSource(track).connect(trackGain).connect(musicBus)
      }
      await context.resume()
      playing = true
      await play()
      return true
    },
    stop() {
      playing = false
      clearInterval(timer)
      timer = null
      track?.pause()
      context?.suspend()
    },
    async setDj(nextDj) {
      const changed = dj?.id !== nextDj.id
      dj = nextDj
      if (playing && changed) await play()
    },
    // A DJ voice line over the music; resolves when they finish talking.
    async say(url) {
      if (!url) return
      const voice = new Audio(url)
      if (context && playing) {
        musicBus.gain.setTargetAtTime(DUCKED, context.currentTime, 0.08)
        voice.addEventListener('ended', () =>
          musicBus.gain.setTargetAtTime(1, context.currentTime, 0.25),
        )
      }
      try {
        await voice.play()
      } catch {
        // The browser refused to play: leave the music as it was.
        musicBus?.gain.setTargetAtTime(1, context.currentTime, 0.25)
      }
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
