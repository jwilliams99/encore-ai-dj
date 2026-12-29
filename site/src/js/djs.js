// The marketing site's DJs: one per genre, each with an ElevenLabs voice, a
// spoken intro and an original song generated for them (see
// site/scripts/audio-plan.mjs). They are made for this page and are not the
// app's presets. The colours theme the DJ section (styles.css, html[data-dj]).
// Each DJ's quote and intro are written for every accent (accents.js), in its
// local language: UK grammar for Australian and British, American for US.
export const DJS = [
  {
    id: 'rusty',
    name: 'Rusty Cole',
    style: 'rock',
    genre: 'Rock',
    tagline: 'Guitars loud, windows down.',
    said: {
      au: 'If it hasn’t got a guitar solo, it can wait.',
      uk: 'If it hasn’t got a guitar solo, it can wait.',
      us: 'If it doesn’t have a guitar solo, it can wait.',
    },
    colours: ['#ff6b35', '#f7c548', '#3d5a80'],
    portrait: '/assets/djs/rusty.jpg',
    song: { title: 'Gasoline Hearts', cover: '/assets/covers/gasoline-hearts.jpg' },
    intro: {
      au: 'G’day, night owls. Rusty Cole here. First heard this one on the way to the servo. Sat in the bloody car till it finished. Go on, turn it up, you know you want to. This is “Gasoline Hearts”!',
      uk: 'Evening, night owls. Rusty Cole here. Apologies to the neighbours in advance: guitars loud, windows down. This is “Gasoline Hearts”.',
      us: 'Rusty Cole here. Another rainy night in Seattle. Good excuse to stay in and piss off the neighbors. This is “Gasoline Hearts”.',
    },
  },
  {
    id: 'gigi',
    name: 'Gigi Bloom',
    style: 'pop',
    genre: 'Pop',
    tagline: 'Pure sunshine, all night long.',
    said: {
      au: 'Phones away, besties on the d-floor. Now.',
      uk: 'Phones away, mates on the dance floor. Now.',
      us: 'Phones away, besties on the dance floor. Now.',
    },
    colours: ['#ff5fa2', '#ffd166', '#7b5cff'],
    portrait: '/assets/djs/gigi.jpg',
    song: { title: 'Lights Out, Hearts On', cover: '/assets/covers/lights-out-hearts-on.jpg' },
    intro: {
      au: 'Hey hey! Gigi Bloom here, and this one’s an absolute ripper. Grab your besties and get amongst it on the dance floor. This is “Lights Out, Hearts On”!',
      uk: 'Alright, my lovelies! Gigi Bloom with you, and this one’s an absolute banger. Grab your mates and get on that dance floor, yeah? This is “Lights Out, Hearts On”!',
      us: 'Oh my God, like, stop everything. This is literally my favorite song right now. Gigi Bloom here, so grab your besties and get on the dance floor. This is “Lights Out, Hearts On”!',
    },
  },
  {
    id: 'vex',
    name: 'Vex Mercer',
    style: 'metalcore',
    genre: 'Metalcore',
    tagline: 'Heavy riffs, huge choruses.',
    said: {
      au: 'Clear some space. Find your crew.',
      uk: 'Clear a bit of space. Grab your mates.',
      us: 'Clear some space. Find your people.',
    },
    colours: ['#e63946', '#a8b2c1', '#2b2d42'],
    portrait: '/assets/djs/vex.jpg',
    song: { title: 'Shatterline', cover: '/assets/covers/shatterline.jpg' },
    intro: {
      au: 'This is Vex Mercer. Clear some space. Find your crew. When this one drops, you’ll know about it. “Shatterline”. Let’s go!',
      uk: 'Vex Mercer here. Right, put your pint down, lad. You’re gonna want to belt this one out. Trust me, you’ll know when it drops. “Shatterline”. Let’s go!',
      us: 'Yo, it’s Vex Mercer. You wanted something heavier? Yeah, I got you. When this one drops, you’ll know. “Shatterline”. LET’S FUCKING GO!',
    },
  },
]

export const djById = (id) => DJS.find((dj) => dj.id === id) ?? DJS[0]

// The opening card moves to the next DJ every 3 seconds (owner direction,
// 29 December 2026), wrapping round.
export const DJ_ROTATE_EVERY_MS = 3000
export const nextDj = (id) => DJS[(DJS.findIndex((dj) => dj.id === id) + 1) % DJS.length]
