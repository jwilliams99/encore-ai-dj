// When each DJ's song starts, in seconds into their intro. A DJ without a cue
// has their song start when the intro ends. Times measured from the audio
// files with ffmpeg (owner direction, 29 December 2026).

// Vex's song starts under his shouted "Let's go!", so its blast beats (1.02 s
// into the song) land 0.3 s after the shout fades. Each accent's take fades at
// its own moment (measured 29 December 2026); re-measure if a take changes.
const VEX_BLAST_BEATS_S = 1.02
const AFTER_SHOUT_S = 0.3
const VEX_SHOUT_ENDS_S = { us: 8.65, au: 8.55, uk: 9.05 }
const vexCue = (shoutEnds) => shoutEnds + AFTER_SHOUT_S - VEX_BLAST_BEATS_S

export const SONG_CUES = {
  us: { vex: vexCue(VEX_SHOUT_ENDS_S.us) },
  au: { vex: vexCue(VEX_SHOUT_ENDS_S.au) },
  uk: { vex: vexCue(VEX_SHOUT_ENDS_S.uk) },
}
