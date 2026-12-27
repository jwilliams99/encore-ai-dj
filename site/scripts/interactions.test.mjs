import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'
import { SONGS, createParty } from '../src/js/party.js'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const pages = readdirSync(new URL('../src/pages/', import.meta.url)).map((f) => `pages/${f}`)

// A seeded random source, so the room's run of events is repeatable.
const seeded =
  (seed = 1) =>
  () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }

test('every page loads the site script as a module, from the site itself', () => {
  assert.match(source('layout.html'), /<script type="module" src="\/js\/site\.js"><\/script>/)
})

test('no page has inline scripts, event handlers or style attributes (the CSP blocks them)', () => {
  for (const file of ['layout.html', ...pages]) {
    const html = source(file)
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${file}: inline script`)
    assert.doesNotMatch(html, /\son[a-z]+=/i, `${file}: inline event handler`)
    assert.doesNotMatch(html, /\sstyle=/i, `${file}: style attribute`)
  }
})

test('the DJ picker shows one DJ per genre: rock, pop and metalcore', () => {
  assert.deepEqual(
    DJS.map((dj) => [dj.name, dj.style]),
    [
      ['Rusty Cole', 'rock'],
      ['Gigi Bloom', 'pop'],
      ['Vex Mercer', 'metalcore'],
    ],
  )
  const home = source('pages/home.html')
  for (const dj of DJS) {
    assert.ok(home.includes(`data-dj="${dj.id}"`), `${dj.name} has a record`)
    assert.ok(home.includes(`data-invite-dj="${dj.id}"`), `${dj.name} is on the invite`)
  }
  assert.doesNotMatch(home, /Roxy|Luna|Frankie/, 'the old DJs are gone')
})

test('each DJ’s Hear button can also stop them, with a label for each', () => {
  const home = source('pages/home.html')
  for (const dj of DJS) {
    const first = dj.name.split(' ')[0]
    const button = home.match(new RegExp(`<button[^>]*data-dj-hear[^>]*>\\s*🔊 Hear ${first}\\s*<`))
    assert.ok(button, `${dj.name} has a Hear button`)
    assert.match(
      button[0],
      new RegExp(`data-hear-stop="⏹ Stop ${first}"`),
      `${dj.name} can be stopped`,
    )
  }
})

test('the demo room plays a full run of events and keeps its lists short', () => {
  const party = createParty({ random: seeded(7) })
  for (let i = 0; i < 500; i++) party.tick()
  const state = party.state()
  assert.ok(state.queue.length > 0 && state.queue.length <= 3)
  assert.ok(state.chat.length > 0 && state.chat.length <= 3)
  const votes = state.queue.map((song) => song.votes)
  assert.deepEqual(
    votes,
    [...votes].sort((a, b) => b - a),
    'the most-voted song is next',
  )
  const titles = [state.nowPlaying.title, ...state.queue.map((song) => song.title)]
  assert.equal(new Set(titles).size, titles.length, 'no song is queued twice')
})

test('a visitor can add a song, and it stays in the queue', () => {
  const party = createParty({ random: seeded(3) })
  const mine = party.addSong()
  assert.equal(mine.mine, true)
  for (let i = 0; i < 4; i++) party.addSong()
  assert.ok(party.state().queue.length <= 3)
  assert.ok(party.state().queue.some((song) => song.mine))
})

test('when a song ends, the top of the queue plays and the DJ introduces it', () => {
  const party = createParty({ random: seeded(5) })
  const next = party.state().queue[0]
  party.finishSong()
  const state = party.state()
  assert.equal(state.nowPlaying.title, next.title)
  assert.equal(state.progress, 0)
  assert.ok(state.chat.at(-1).dj, 'the DJ speaks')
  assert.ok(state.chat.at(-1).text.includes(next.title))
})

test('changing DJ makes the new DJ say hello', () => {
  const party = createParty({ random: seeded(9) })
  party.setDj(DJS[1])
  const last = party.state().chat.at(-1)
  assert.equal(last.who, DJS[1].name)
  assert.ok(DJS[1].lines.includes(last.text))
})

test('the demo songs are made up, with no catalogue or Spotify data', () => {
  assert.ok(SONGS.length >= 12)
  for (const song of SONGS) {
    assert.deepEqual(Object.keys(song).sort(), ['artist', 'hue', 'title'])
  }
})
