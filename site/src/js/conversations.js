// The page's example conversations. Every song, band and person is invented
// for this page; no catalogue or Spotify data is used. Each track has one
// cover, used wherever the track appears.
export const TRACKS = {
  'neon-postcards': {
    title: 'Neon Postcards',
    artist: 'Static Bloom',
    cover: '/assets/covers/neon-postcards.jpg',
  },
  'open-windows': {
    title: 'Open Windows',
    artist: 'Paper Comets',
    cover: '/assets/covers/open-windows.jpg',
  },
  'highway-choir': {
    title: 'Highway Choir',
    artist: 'The Late Arrivals',
    cover: '/assets/covers/highway-choir.jpg',
  },
  'say-it-twice': {
    title: 'Say It Twice',
    artist: 'Juno Vale',
    cover: '/assets/covers/say-it-twice.jpg',
  },
  'say-it-twice-neon-harbour': {
    title: 'Say It Twice',
    artist: 'Neon Harbour',
    original: 'Juno Vale',
    cover: '/assets/covers/say-it-twice-neon-harbour.jpg',
  },
}

// "A DJ that talks": the room's chat at Friday at Sam's, voiced by whichever
// DJ is chosen, in the chosen accent's local language. The + buttons on
// suggested songs work, as in the app.
const DJ_SAYS = {
  au: {
    chorus: 'Too easy. Three for the chorus crowd:',
    thanks: 'Good onya, Theo. It plays right after Mia’s request.',
    added: 'Beauty',
  },
  uk: {
    chorus: 'Easy peasy. Three for the chorus crowd:',
    thanks: 'Nice one, Theo. It’s on right after Mia’s request.',
    added: 'Lovely',
  },
  us: {
    chorus: 'Easy. Three for the sing-along crowd:',
    thanks: 'Great call, Theo. It plays right after Mia’s request.',
    added: 'Nice',
  },
}
const says = (accent) => DJ_SAYS[accent] ?? DJ_SAYS.au

export const partyChat = (dj, accent) => [
  { dj: true, text: `That was “${dj.song.title}”. Mia’s request is up next.` },
  { who: 'Mia', text: 'Can we get something everyone can sing along to?' },
  {
    dj: true,
    text: says(accent).chorus,
    songs: ['open-windows', 'highway-choir', 'say-it-twice'],
  },
  { who: 'Theo', text: 'Open Windows!! 🙌' },
  { system: 'Theo added “Open Windows” to Coming up' },
  { dj: true, text: says(accent).thanks },
  { cover: 'say-it-twice-neon-harbour' },
  { who: 'Priya', text: 'this DJ is better than my brother 😂' },
]

// The DJ's answer when a visitor adds a suggested song.
export const addReply = (accent, title) =>
  `${says(accent).added}. Requests go first, so “${title}” won’t be long.`

// "Or a quiet night for two": Ella, Kai and Velvet, the soul DJ they made
// (owner's script, 29 December 2026). Also written into home.html, so the
// conversation shows without JavaScript.
export const QUIET_CHAT = [
  { who: 'Ella', text: 'Play “Say It Twice”. It was playing the night we met. 🥹' },
  { who: 'Velvet', dj: true, text: 'It’s up next. I’ll let the music do the talking. 💜' },
  { who: 'Kai', text: 'You remember what was playing?' },
  { who: 'Ella', text: 'I remember everything about that night.' },
  { who: 'Kai', text: 'Even my terrible dancing? 😂' },
  { who: 'Ella', text: 'Especially your terrible dancing.' },
  { who: 'Kai', text: 'Fancy another dance?' },
  { who: 'Ella', text: 'Always. ❤️' },
  { who: 'Velvet', dj: true, text: 'One more time, just for you two. 🎶' },
]

// The quiet conversation: a message every 1.5 seconds, fading away 5 seconds
// after the last (owner direction, 29 December 2026).
export const MESSAGE_FIRST_MS = 500
export const MESSAGE_GAP_MS = 1500
export const MESSAGE_LINGER_MS = 5000
export const MESSAGE_FADE_MS = 900

// The party chat: the DJ "types" before speaking; guests answer a little faster.
export const DJ_TYPING_MS = 1100
export const GUEST_PAUSE_MS = 700
export const AFTER_MESSAGE_MS = 900
export const ADD_REPLY_MS = 900
