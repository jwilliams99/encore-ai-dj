// The flags at the top of the home page choose the DJs' accent: Australian,
// British, then American (owner direction, 29 December 2026).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { ACCENTS, DEFAULT_ACCENT, accentById } from '../src/js/accents.js'
import { SONG_CUES } from '../src/js/cues.js'

const src = (path) => new URL(`../src${path}`, import.meta.url)
const layout = readFileSync(src('/layout.html'), 'utf8')
const styles = readFileSync(src('/styles.css'), 'utf8')

test('three accents, Australian first and by default', () => {
  assert.deepEqual(
    ACCENTS.map((a) => [a.id, a.name]),
    [
      ['au', 'Australian'],
      ['uk', 'British'],
      ['us', 'American'],
    ],
  )
  assert.equal(DEFAULT_ACCENT, 'au')
  assert.equal(accentById('uk').name, 'British')
  assert.equal(accentById('nope').id, DEFAULT_ACCENT)
  for (const accent of ACCENTS) assert.ok(existsSync(src(accent.flag)), `${accent.flag} exists`)
})

test('the header has a flag button for each accent, in order, the default one pressed', () => {
  const buttons = [...layout.matchAll(/<button[^>]*data-accent="(\w+)"[^>]*>/g)]
  assert.deepEqual(
    buttons.map((m) => m[1]),
    ACCENTS.map((a) => a.id),
  )
  for (const [tag, id] of buttons.map((m) => [m[0], m[1]]))
    assert.match(tag, new RegExp(`aria-pressed="${id === DEFAULT_ACCENT}"`), `${id} pressed state`)
  for (const accent of ACCENTS) {
    assert.ok(layout.includes(`src="${accent.flag}"`), `${accent.id} shows its flag`)
    assert.ok(layout.includes(`${accent.name} accent`), `${accent.id} is named for screen readers`)
  }
  assert.match(layout, /role="group" aria-label="DJ accent"/)
})

test('the flags show only on the home page, and only with JavaScript', () => {
  assert.match(styles, /\.accents\s*{[^}]*display:\s*none/)
  assert.match(styles, /\.js \.page-home \.accents\s*{[^}]*display:\s*flex/)
})

test('Vex’s song comes in under his shout in every accent', () => {
  for (const accent of ACCENTS)
    assert.equal(typeof SONG_CUES[accent.id]?.vex, 'number', `${accent.id} has a cue`)
})
