// The marketing site's DJs: one per genre, each with an ElevenLabs voice, a
// spoken intro and an original song generated for them (see
// site/scripts/audio-plan.mjs). They are made for this page and are not the
// app's presets. The colours theme the DJ section (styles.css, html[data-dj]).
export const DJS = [
  {
    id: 'rusty',
    name: 'Rusty Cole',
    style: 'rock',
    genre: 'Rock',
    tagline: 'Guitars loud, windows down.',
    said: 'If it hasn’t got a guitar solo, it can wait.',
    colours: ['#ff6b35', '#f7c548', '#3d5a80'],
    portrait: '/assets/djs/rusty.jpg',
    song: { title: 'Gasoline Hearts', cover: '/assets/covers/gasoline-hearts.jpg' },
    intro:
      'Evening, night owls. Rusty Cole here, and it’s time to turn this thing up. Brand new one for you: guitars loud, windows down. This is “Gasoline Hearts”.',
  },
  {
    id: 'gigi',
    name: 'Gigi Bloom',
    style: 'pop',
    genre: 'Pop',
    tagline: 'Pure sunshine, all night long.',
    said: 'Phones away, besties on the dance floor. Now.',
    colours: ['#ff5fa2', '#ffd166', '#7b5cff'],
    portrait: '/assets/djs/gigi.jpg',
    song: { title: 'Lights Out, Hearts On', cover: '/assets/covers/lights-out-hearts-on.jpg' },
    intro:
      'Hi hi! Gigi Bloom with you, and this one is pure sunshine. Grab your besties and get on the dance floor. This is “Lights Out, Hearts On”!',
  },
  {
    id: 'vex',
    name: 'Vex Mercer',
    style: 'metalcore',
    genre: 'Metalcore',
    tagline: 'Heavy riffs, huge choruses.',
    said: 'This is Vex Mercer. Clear some space. Find your people.',
    colours: ['#e63946', '#a8b2c1', '#2b2d42'],
    portrait: '/assets/djs/vex.jpg',
    song: { title: 'Shatterline', cover: '/assets/covers/shatterline.jpg' },
    intro:
      'This is Vex Mercer. Clear some space. Find your people. When this one drops, you’ll know. “Shatterline”. Let’s go!',
  },
]

export const djById = (id) => DJS.find((dj) => dj.id === id) ?? DJS[0]

// The opening card moves to the next DJ every 3 seconds (owner direction,
// 29 December 2026), wrapping round.
export const DJ_ROTATE_EVERY_MS = 3000
export const nextDj = (id) => DJS[(DJS.findIndex((dj) => dj.id === id) + 1) % DJS.length]
