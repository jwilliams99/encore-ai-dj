// The marketing site's DJs: one per genre, each with an ElevenLabs voice, a
// spoken intro and an original song generated for them (see
// site/scripts/audio-plan.mjs). The colours, tempo, bass line and chord drive
// the page's theme and the synthesised beat used before a song loads.
export const DJS = [
  {
    id: 'rusty',
    name: 'Rusty Cole',
    style: 'rock',
    tagline: 'Guitars loud, windows down.',
    colours: ['#ff6b35', '#f7c548', '#3d5a80'],
    tempo: 128,
    // Bass line as semitones above A1, one per eighth note.
    bass: [0, 0, 0, 0, 5, 5, 7, 7],
    chord: [52, 59, 64, 71],
    song: { title: 'Gasoline Hearts' },
    intro:
      'Evening, night owls. Rusty Cole here, and it’s time to turn this thing up. Brand new one for you: guitars loud, windows down. This is “Gasoline Hearts”.',
    lines: [
      'Evening, night owls. Rusty Cole here, and it’s time to turn this thing up.',
      'If it hasn’t got a guitar solo, it can wait.',
      'Windows down for this one. Trust me.',
    ],
  },
  {
    id: 'gigi',
    name: 'Gigi Bloom',
    style: 'pop',
    tagline: 'Pure sunshine, all night long.',
    colours: ['#ff5fa2', '#ffd166', '#7b5cff'],
    tempo: 118,
    bass: [0, 12, 0, 12, 5, 17, 7, 19],
    chord: [60, 64, 67, 71],
    song: { title: 'Lights Out, Hearts On' },
    intro:
      'Hi hi! Gigi Bloom with you, and this one is pure sunshine. Grab your besties and get on the dance floor. This is “Lights Out, Hearts On”!',
    lines: [
      'Hi hi! Gigi Bloom with you, and this one is pure sunshine.',
      'Phones away, besties on the dance floor. Now.',
      'Key change incoming. You know what to do.',
    ],
  },
  {
    id: 'vex',
    name: 'Vex Mercer',
    style: 'metalcore',
    tagline: 'Heavy riffs, huge choruses.',
    colours: ['#e63946', '#a8b2c1', '#2b2d42'],
    tempo: 140,
    bass: [0, 0, 0, 1, 0, 0, 3, 0],
    chord: [40, 47, 52, 55],
    song: { title: 'Shatterline' },
    intro:
      'This is Vex Mercer. Clear some space. Find your people. When this one drops, you’ll know. “Shatterline”. Let’s go!',
    lines: [
      'This is Vex Mercer. Clear some space. Find your people.',
      'When this one drops, you’ll know.',
      'Breakdown in three, two…',
    ],
  },
]

export const djById = (id) => DJS.find((dj) => dj.id === id) ?? DJS[0]

// The DJs who follow the chosen one in a run, each once, wrapping round.
export const rotationAfter = (id) => {
  const at = DJS.findIndex((dj) => dj.id === id)
  return [...DJS.slice(at + 1), ...DJS.slice(0, at)]
}
export const DJ_ROTATE_EVERY_MS = 0
