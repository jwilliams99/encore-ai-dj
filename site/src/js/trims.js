// Owner adjustments on top of the loudness match (loudness.js): each song's
// gain is multiplied by its trim. A song without one plays as measured.

// "Shatterline" 10% louder (owner direction, 29 December 2026).
const SHATTERLINE_TRIM = 1.1

export const SONG_TRIMS = {
  vex: SHATTERLINE_TRIM,
}
