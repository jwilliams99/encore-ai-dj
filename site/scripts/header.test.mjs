// The header (logo, accent flags and menu) stays at the top of the screen
// while the page scrolls underneath it (owner direction, 29 December 2026).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return styles.match(new RegExp(`(?:^|\\n)${escaped}\\s*{([^}]*)}`))?.[1] ?? ''
}

test('the header stays at the top while the page scrolls', () => {
  assert.match(rule('.site-header'), /position:\s*sticky/)
  assert.match(rule('.site-header'), /top:\s*0/)
  assert.match(
    rule('.site-header'),
    /background:/,
    'other pages: the header has its own background',
  )
})

test('on the home page it stays over the opening photo, on a bar the cream text reads on', () => {
  const home = rule('.page-home .site-header')
  assert.match(home, /position:\s*fixed/)
  assert.match(home, /background:/)
  assert.match(home, /backdrop-filter:/)
})

test('links within the page stop below the header, not behind it', () => {
  assert.match(rule('html'), /scroll-padding-top:\s*var\(--header-height\)/)
  assert.match(styles, /--header-height:/)
})
