// The make-believe Encore room in the hero: guests arrive, add and vote for
// songs, chat, and the DJ keeps things moving. Pure state with no DOM, so it
// can be tested; party-view.js draws it.
import { DJS } from './djs.js'

// Made-up songs and artists: no real catalogue or Spotify data.
export const SONGS = [
  { title: 'Golden Hour', artist: 'The Velvet Hours', hue: 28 },
  { title: 'Next to You', artist: 'Paper Lanterns', hue: 160 },
  { title: 'City Drift', artist: 'Neon Harbour', hue: 262 },
  { title: 'Slow Motion Summer', artist: 'Kite Club', hue: 45 },
  { title: 'Midnight Laundromat', artist: 'Soft Static', hue: 200 },
  { title: 'Disco Biscuit', artist: 'Mirror Ball Society', hue: 330 },
  { title: 'Paper Planes at Dawn', artist: 'Low Tide', hue: 15 },
  { title: 'Rooftop Radio', artist: 'The Satellites', hue: 290 },
  { title: 'Peach Fizz', artist: 'Honey Arcade', hue: 20 },
  { title: 'Northern Lights', artist: 'Glasshouse', hue: 175 },
  { title: 'Late Bus Home', artist: 'Quiet Carriage', hue: 230 },
  { title: 'Dance Like Nobody', artist: 'Kite Club', hue: 350 },
  { title: 'Sunday Static', artist: 'Soft Static', hue: 120 },
  { title: 'Velvet Rope', artist: 'Mirror Ball Society', hue: 305 },
]

export const GUESTS = [
  { name: 'Mia', hue: 20 },
  { name: 'Theo', hue: 200 },
  { name: 'Priya', hue: 290 },
  { name: 'Sam', hue: 150 },
  { name: 'Jordan', hue: 45 },
  { name: 'Ari', hue: 330 },
  { name: 'Kai', hue: 250 },
]

const CHATTER = [
  'this one!! 🔥',
  'who added this, I love you',
  'turn it up 🔊',
  'ok this is a vibe',
  'saving this to my playlist',
  'my song is next 👀',
  'dancing in the kitchen rn',
  'can we play it again?',
  '💜💜💜',
  'perfect timing',
]

export function createParty({ random = Math.random, dj = DJS[0], maxQueue = 3, maxChat = 3 } = {}) {
  let id = 0
  let current = dj
  const pick = (list) => list[Math.floor(random() * list.length)]
  const song = (fields) => ({ id: ++id, votes: 1, mine: false, ...fields })
  const state = {
    nowPlaying: song(SONGS[0]),
    queue: SONGS.slice(1, 3).map((s, i) => song({ ...s, votes: 3 - i, by: GUESTS[i].name })),
    chat: [],
    guests: GUESTS.slice(0, 4),
    progress: 0.2,
  }

  const playing = () => new Set([state.nowPlaying.title, ...state.queue.map((s) => s.title)])
  const freshSong = () => {
    const taken = playing()
    const options = SONGS.filter((s) => !taken.has(s.title))
    return options.length ? pick(options) : null
  }
  const sortQueue = () => {
    // Stable: equal votes keep their order, so a newcomer joins the back.
    state.queue = state.queue
      .map((s, i) => [s, i])
      .sort((a, b) => b[0].votes - a[0].votes || a[1] - b[1])
      .map(([s]) => s)
  }
  const trimQueue = () => {
    while (state.queue.length > maxQueue) {
      // The visitor's own songs are kept; the least-loved other song goes.
      const index = state.queue.findLastIndex((s) => !s.mine)
      state.queue.splice(index === -1 ? state.queue.length - 1 : index, 1)
    }
  }
  const say = (who, text, extra = {}) => {
    state.chat.push({ id: ++id, who, text, ...extra })
    while (state.chat.length > maxChat) state.chat.shift()
  }

  const events = {
    vote() {
      const target = pick(state.queue)
      if (!target) return
      target.votes += 1
      sortQueue()
    },
    request() {
      const next = freshSong()
      if (!next) return
      state.queue.push(song({ ...next, by: pick(state.guests).name }))
      sortQueue()
      trimQueue()
    },
    chat() {
      say(pick(state.guests).name, pick(CHATTER))
    },
    arrive() {
      const waiting = GUESTS.filter((g) => !state.guests.includes(g))
      if (!waiting.length) return
      const guest = pick(waiting)
      state.guests = [...state.guests, guest]
      say(guest.name, 'just joined 👋', { joined: true })
    },
  }
  const weights = [
    ['vote', 4],
    ['request', 2],
    ['chat', 3],
    ['arrive', 1],
  ]
  const total = weights.reduce((sum, [, w]) => sum + w, 0)

  const party = {
    state: () => state,
    dj: () => current,
    // One beat of party life: the song moves on and something happens.
    tick() {
      state.progress += 0.06
      if (state.progress >= 1) return party.finishSong()
      let roll = random() * total
      for (const [name, weight] of weights) {
        roll -= weight
        if (roll < 0) return events[name]()
      }
    },
    finishSong() {
      if (!state.queue.length) events.request()
      const [next, ...rest] = state.queue
      state.nowPlaying = next
      state.queue = rest
      state.progress = 0
      events.request()
      say(current.name, `Up next: ${next.title}${next.by ? `, requested by ${next.by}` : ''}.`, {
        dj: true,
      })
    },
    // The visitor's own request, with their vote (null once every song is in play).
    addSong() {
      const next = freshSong()
      if (!next) return null
      const mine = song({ ...next, mine: true, by: 'you' })
      state.queue.push(mine)
      sortQueue()
      trimQueue()
      return mine
    },
    vote(songId) {
      const target = state.queue.find((s) => s.id === songId)
      if (!target) return
      target.votes += 1
      sortQueue()
    },
    setDj(next) {
      current = next
      say(next.name, pick(next.lines), { dj: true })
    },
  }
  return party
}
