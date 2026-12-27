// What generate-audio.mjs asks ElevenLabs for. The voice lines are the DJs'
// own lines from the site, so what the visitor hears matches what is typed.
import { DJS } from '../src/js/djs.js'

// The voice the app's DJs use (owner's choice, 26 December 2026). Give a DJ
// their own voice with ENCORE_VOICE_ROXY, ENCORE_VOICE_LUNA or ENCORE_VOICE_FRANKIE.
export const DEFAULT_VOICE_ID = 'dSX8MUEljgxrFygPwhF5'

// Short loops behind "Turn it up": instrumental, so no lyrics need checking.
export const TRACK_LENGTH_MS = 30_000

export const TRACK_PROMPTS = {
  roxy: 'Upbeat indie dance instrumental at 122 BPM. Bright jangly guitars, punchy four-on-the-floor drums, bouncy bass, handclaps. Joyful house-party energy. Loops cleanly.',
  luna: 'Warm downtempo instrumental at 88 BPM. Hazy Rhodes chords, soft vinyl crackle, deep round bass, laid-back brushed drums. Late-night and intimate. Loops cleanly.',
  frankie:
    'Classic disco instrumental at 116 BPM. Lush strings, funky rhythm guitar, octave bass line, open hi-hats, four-on-the-floor kick. Mirror-ball glamour. Loops cleanly.',
}

export const audioPlan = (env = {}) => ({
  voices: DJS.map((dj) => ({
    dj: dj.id,
    voiceId: env[`ENCORE_VOICE_${dj.id.toUpperCase()}`] || DEFAULT_VOICE_ID,
    lines: dj.lines,
  })),
  tracks: DJS.map((dj) => ({ dj: dj.id, prompt: TRACK_PROMPTS[dj.id] })),
})
