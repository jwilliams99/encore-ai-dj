// Encore's preset DJs, as the marketing site presents them. Names and styles
// match the app's presets; the colours, tempo and lines are the site's own.
export const DJS = [
  {
    id: 'roxy',
    name: 'Roxy',
    style: 'indie dance',
    tagline: 'Bright, bouncy and up for it.',
    colours: ['#ff7a59', '#ffb547', '#6a4bd6'],
    tempo: 122,
    // Bass line as semitones above A1, one per eighth note.
    bass: [0, 0, 12, 0, 7, 0, 10, 12],
    chord: [57, 61, 64, 68],
    lines: [
      "Right, shoes on. I'm starting us somewhere bright and bouncy.",
      'Hands up if you came here to dance. Good. Me too.',
      "This next one's a sing-along whether you like it or not.",
    ],
  },
  {
    id: 'luna',
    name: 'Luna',
    style: 'downtempo',
    tagline: 'Lights low, something warm and hazy.',
    colours: ['#6a4bd6', '#9fe3c1', '#264a47'],
    tempo: 88,
    bass: [0, 0, 0, 3, 5, 5, 3, 0],
    chord: [57, 60, 64, 67],
    lines: [
      "Let's take it slow. Something warm to ease us in.",
      'Top up your drinks. We have all night.',
      'Close your eyes for this one. Trust me.',
    ],
  },
  {
    id: 'frankie',
    name: 'Frankie',
    style: 'disco',
    tagline: 'Glitter out, four on the floor.',
    colours: ['#e8a598', '#ffd4b7', '#d9673f'],
    tempo: 116,
    bass: [0, 12, 0, 12, 5, 17, 7, 19],
    chord: [60, 64, 67, 71],
    lines: [
      "Glitter's out, groove's on. Four on the floor all night.",
      "Somebody find the mirror ball. We're going in.",
      'This one has strings. You know what to do.',
    ],
  },
]

export const djById = (id) => DJS.find((dj) => dj.id === id) ?? DJS[0]
