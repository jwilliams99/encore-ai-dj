// The page's own words follow the flag too: UK spelling and grammar for the
// Australian and British flags, American for the US flag (owner direction,
// 29 December 2026). Proper names (the Harbour Bridge, Neon Harbour) never
// change.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ACCENTS } from '../src/js/accents.js'
import { SCENES } from '../src/js/scenes.js'
import { US_WORDS, inAccent, pageLang } from '../src/js/spelling.js'

const home = readFileSync(new URL('../src/pages/home.html', import.meta.url), 'utf8')
const UK_WORDS = Object.keys(US_WORDS)

test('American English swaps each UK word; the other accents keep them', () => {
  const text =
    'Hosts can create customised DJs, shared favourites, curled up with tea and the harbour lights'
  assert.equal(
    inAccent(text, 'us'),
    'Hosts can create customized DJs, shared favorites, curled up with tea and the harbor lights',
  )
  for (const accent of ['au', 'uk']) assert.equal(inAccent(text, accent), text)
  assert.equal(
    inAccent('Sydney Harbour Bridge and Neon Harbour', 'us'),
    'Sydney Harbour Bridge and Neon Harbour',
  )
})

test('the page language follows the flag', () => {
  assert.deepEqual(
    ACCENTS.map((a) => pageLang(a.id)),
    ['en-AU', 'en-GB', 'en-US'],
  )
})

test('every UK word on the home page sits in text that switches', () => {
  // Visible text and alt text, without file paths or data values (track slugs).
  const readable = home.replace(/(src|data-[\w-]+)="[^"]*"/g, '')
  const marked = [
    ...readable.matchAll(/<(\w+)[^>]*data-localise[^>]*>([\s\S]*?)<\/\1>/g),
    ...readable.matchAll(
      /data-localise-alt[^>]*alt="([^"]*)"|alt="([^"]*)"[^>]*data-localise-alt/g,
    ),
  ]
    .map((m) => m.slice(1).join(' '))
    .join(' ')
  for (const word of UK_WORDS) {
    const everywhere = readable.split(word).length - 1
    const switching = marked.split(word).length - 1
    assert.equal(switching, everywhere, `every “${word}” switches`)
  }
  assert.ok(marked.length > 0, 'the page marks its switching text')
})

test('the rotating opening lines read naturally in American English', () => {
  for (const scene of SCENES)
    for (const word of UK_WORDS)
      assert.ok(!inAccent(scene.line, 'us').includes(word), `${scene.line} (US)`)
  assert.equal(new Set(SCENES.map((s) => inAccent(s.line, 'us'))).size, SCENES.length)
})
