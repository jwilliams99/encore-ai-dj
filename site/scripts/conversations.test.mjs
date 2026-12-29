import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import {
  MESSAGE_GAP_MS,
  MESSAGE_LINGER_MS,
  QUIET_CHAT,
  TRACKS,
  partyChat,
} from '../src/js/conversations.js'
import { DJS } from '../src/js/djs.js'

const home = () => readFileSync(new URL('../src/pages/home.html', import.meta.url), 'utf8')
const asset = (path) => new URL(`../src${path}`, import.meta.url)

test('the quiet night for two plays the owner’s conversation, in order', () => {
  assert.deepEqual(
    QUIET_CHAT.map((m) => [m.who, m.text]),
    [
      ['Ella', 'Play “Say It Twice”. It was playing the night we met. 🥹'],
      ['Velvet', 'It’s up next. I’ll let the music do the talking. 💜'],
      ['Kai', 'You remember what was playing?'],
      ['Ella', 'I remember everything about that night.'],
      ['Kai', 'Even my terrible dancing? 😂'],
      ['Ella', 'Especially your terrible dancing.'],
      ['Kai', 'Fancy another dance?'],
      ['Ella', 'Always. ❤️'],
      ['Velvet', 'One more time, just for you two. 🎶'],
    ],
  )
  assert.deepEqual(
    QUIET_CHAT.filter((m) => m.dj).map((m) => m.who),
    ['Velvet', 'Velvet'],
    'only Velvet speaks as the DJ',
  )
})

test('a message every 1.5 seconds, fading 5 seconds after the last (owner direction, 29 December 2026)', () => {
  assert.equal(MESSAGE_GAP_MS, 1500)
  assert.equal(MESSAGE_LINGER_MS, 5000)
})

test('the page shows the quiet conversation without JavaScript too', () => {
  const html = home()
  for (const message of QUIET_CHAT) {
    assert.ok(html.includes(`<b>${message.who}</b><span>${message.text}</span>`), message.text)
  }
})

test('every track has one cover, used wherever the track appears', () => {
  for (const [slug, track] of Object.entries(TRACKS)) {
    assert.ok(existsSync(asset(track.cover)), `${slug} has its cover in the site`)
  }
  const html = home()
  const covers = [...html.matchAll(/<img[^>]*data-track="([^"]+)"[^>]*>/g)]
  assert.ok(covers.length >= 6, 'the room and the queue show covers')
  for (const [tag, slug] of covers) {
    assert.ok(TRACKS[slug], `${slug} is a known track`)
    assert.match(tag, new RegExp(`src="${TRACKS[slug].cover}"`), `${slug} uses its own cover`)
  }
  for (const dj of DJS) {
    assert.ok(existsSync(asset(dj.song.cover)), `${dj.name}’s song has a cover`)
    assert.ok(existsSync(asset(dj.portrait)), `${dj.name} has a portrait`)
  }
})

test('the party chat only suggests known tracks, with their own covers', () => {
  for (const dj of DJS) {
    const script = partyChat(dj, 'au')
    const slugs = script.flatMap((m) => [...(m.songs ?? []), ...(m.cover ? [m.cover] : [])])
    assert.ok(slugs.length >= 3)
    for (const slug of slugs) assert.ok(TRACKS[slug], `${slug} is a known track`)
    assert.ok(script[0].text.includes(dj.song.title), 'the DJ names their song first')
  }
})

test('both chats replay from the same round button, at the bottom right', () => {
  const html = home()
  const replays = [...html.matchAll(/<button[^>]*class="replay"[^>]*>/g)].map((m) => m[0])
  assert.equal(replays.length, 2, 'one for the party chat, one for the quiet night')
  for (const tag of replays) assert.match(tag, /aria-label="Play the conversation again"/)
})
