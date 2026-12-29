// The DJs' lines follow the accent flag: local language for each accent, UK
// grammar and spelling for the Australian and British flags, American for
// the US flag (owner direction, 29 December 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ACCENTS, DEFAULT_ACCENT } from '../src/js/accents.js'
import { addReply, partyChat } from '../src/js/conversations.js'
import { DJS } from '../src/js/djs.js'

const home = readFileSync(new URL('../src/pages/home.html', import.meta.url), 'utf8')
const UK_SPELLING = /\b(colour|favourite|neighbour|apologi[sz]e|organis|realis|mum)\w*/i
const US_SPELLING = /\b(color|favorite|neighbor|organiz|realiz|mom)\w*/i

const djLines = (dj, accent) => [
  dj.intro[accent],
  dj.said[accent],
  ...partyChat(dj, accent)
    .filter((m) => m.dj)
    .map((m) => m.text),
  addReply(accent, 'Open Windows'),
]

test('every DJ has an intro and a quote for every accent', () => {
  for (const dj of DJS)
    for (const { id } of ACCENTS) {
      assert.ok(dj.intro[id]?.includes(dj.name), `${dj.name} (${id}) says their name`)
      assert.ok(dj.intro[id].includes(dj.song.title), `${dj.name} (${id}) names their song`)
      assert.ok(dj.said[id], `${dj.name} (${id}) has a quote`)
    }
})

test('Vex still shouts “Let’s go!” in every accent, so his song lands under it', () => {
  const vex = DJS.find((dj) => dj.id === 'vex')
  for (const { id } of ACCENTS) assert.match(vex.intro[id], /Let’s (fucking )?go!$/i, id)
})

test('the lines are tailored to each accent', () => {
  for (const dj of DJS) {
    assert.notEqual(dj.intro.au, dj.intro.uk, `${dj.name}: Australian and British intros differ`)
  }
  const chat = (accent) =>
    partyChat(DJS[0], accent)
      .map((m) => m.text)
      .join(' ')
  assert.notEqual(chat('au'), chat('uk'))
  assert.notEqual(chat('uk'), chat('us'))
  assert.notEqual(addReply('uk', 'X'), addReply('us', 'X'))
})

test('the US flag uses American grammar; the others use UK grammar', () => {
  const rusty = DJS.find((dj) => dj.id === 'rusty')
  assert.match(rusty.said.us, /doesn’t have/)
  for (const accent of ['au', 'uk']) assert.match(rusty.said[accent], /hasn’t got/)
  for (const dj of DJS) {
    for (const line of djLines(dj, 'us')) assert.doesNotMatch(line, UK_SPELLING, `US: ${line}`)
    for (const accent of ['au', 'uk'])
      for (const line of djLines(dj, accent))
        assert.doesNotMatch(line, US_SPELLING, `${accent}: ${line}`)
  }
})

test('the chat and the add reply name their song or track in every accent', () => {
  for (const dj of DJS)
    for (const { id } of ACCENTS) {
      assert.ok(partyChat(dj, id)[0].text.includes(dj.song.title), `${dj.name} (${id})`)
      assert.ok(addReply(id, 'Open Windows').includes('“Open Windows”'), id)
    }
})

test('without JavaScript the page shows the default accent’s lines', () => {
  const [first] = DJS
  assert.ok(home.includes(`data-dj-said>${first.said[DEFAULT_ACCENT]}<`))
  assert.ok(home.includes(partyChat(first, DEFAULT_ACCENT)[0].text))
})

// "No worries" answers a request, so Rusty says it as if answering one
// (owner direction, 29 December 2026).
test('the Australian Rusty answers a request with “No worries, mate”', () => {
  const rusty = DJS.find((dj) => dj.id === 'rusty')
  assert.match(
    rusty.intro.au,
    /Something to get everyone on their feet\? No worries, mate\. Leave it with me\./,
  )
  for (const accent of ['uk', 'us']) assert.doesNotMatch(rusty.intro[accent], /No worries/)
})

// A pint is the British touch, from the Scouse DJ (owner direction,
// 29 December 2026).
test('the British Vex tells you to put your pint down', () => {
  const vex = DJS.find((dj) => dj.id === 'vex')
  assert.match(
    vex.intro.uk,
    /Right, put your pint down, lad\. You’re gonna want to belt this one out\./,
  )
  for (const accent of ['au', 'us']) assert.doesNotMatch(vex.intro[accent], /pint/)
})

// The American touch, from the pop DJ (owner direction, 29 December 2026).
test('the American Gigi stops everything for her favorite song', () => {
  const gigi = DJS.find((dj) => dj.id === 'gigi')
  assert.match(
    gigi.intro.us,
    /^Oh my God, like, stop everything\. This is literally my favorite song right now\./,
  )
  for (const accent of ['au', 'uk']) assert.doesNotMatch(gigi.intro[accent], /Oh my God/)
})

// The owner's American lines for Rusty (Seattle) and Vex (New York), 29
// December 2026, in American spelling.
test('the American Rusty and Vex speak the owner’s lines', () => {
  const [rusty, , vex] = DJS
  assert.equal(
    rusty.intro.us,
    'Rusty Cole here. Another rainy night in Seattle. Good excuse to stay in and piss off the neighbors. This is “Gasoline Hearts”.',
  )
  assert.equal(
    vex.intro.us,
    'Yo, it’s Vex Mercer. You wanted something heavier? Yeah, I got you. When this one drops, you’ll know. “Shatterline”. LET’S FUCKING GO!',
  )
})
