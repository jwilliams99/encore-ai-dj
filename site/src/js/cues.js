// When each DJ's song starts, in seconds into their intro. A DJ without a cue
// has their song start when the intro ends. Times measured from the audio
// files with ffmpeg (owner direction, 29 December 2026).

// Vex's "LET'S GO!" fades out 8.6 s into the intro (the Australian take,
// 29 December 2026), and the blast beats come
// in 1.02 s into the song. The blast beats should land 0.3 s after the shout,
// so the song starts under it.
const VEX_SHOUT_ENDS_S = 8.6
const VEX_BLAST_BEATS_S = 1.02
const AFTER_SHOUT_S = 0.3

export const SONG_CUES = {
  vex: VEX_SHOUT_ENDS_S + AFTER_SHOUT_S - VEX_BLAST_BEATS_S,
}
