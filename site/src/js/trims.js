// Owner adjustments on top of the loudness match (loudness.js): each song's
// gain is multiplied by its trim. A song without one plays as measured.

// "Shatterline" 10% louder, then another 10% (owner direction, 29 December
// 2026): 1.1 × 1.1.
const SHATTERLINE_TRIM = 1.21

export const SONG_TRIMS = {
  vex: SHATTERLINE_TRIM,
}
