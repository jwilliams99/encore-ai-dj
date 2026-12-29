import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const pages = readdirSync(new URL('../src/pages/', import.meta.url)).map((f) => `pages/${f}`)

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
  for (const dj of DJS) assert.ok(home.includes(`data-dj="${dj.id}"`), `${dj.name} can be picked`)
})

test('play buttons say what they do, and “Stop playing” while they play (owner direction, 29 December 2026)', () => {
  const home = source('pages/home.html')
  const buttons = [
    ...home.matchAll(/<button[^>]*data-play="(intro|song)"[^>]*>[\s\S]*?<\/button>/g),
  ]
  assert.deepEqual([...new Set(buttons.map((m) => m[1]))].sort(), ['intro', 'song'])
  for (const [button] of buttons) {
    assert.match(button, /aria-pressed="false"/)
    assert.match(button, /<span class="when-playing">Stop playing<\/span>/)
  }
})

test('the opening shows the first DJ before any script runs', () => {
  const home = source('pages/home.html')
  const [first] = DJS
  assert.ok(home.includes(`data-dj-name>${first.name}<`))
  assert.ok(home.includes(`data-dj-song>${first.song.title}<`))
  assert.ok(home.includes(`src="${first.portrait}"`))
})

test('the old homepage features are gone (owner approval, 29 December 2026)', () => {
  const home = source('pages/home.html')
  assert.doesNotMatch(home, /data-invite|data-story|data-party|bento|data-scene-word/)
  for (const file of [
    'party.js',
    'party-view.js',
    'glow.js',
    'story.js',
    'invite.js',
    'confetti.js',
    'motion.js',
  ]) {
    assert.ok(!existsSync(new URL(`../src/js/${file}`, import.meta.url)), `${file} is removed`)
  }
})

test('the header and footer link only to the site’s own pages, never the app', () => {
  const layout = source('layout.html')
  for (const page of ['/about/', '/contact/', '/privacy/', '/accessibility/', '/terms/']) {
    assert.ok(layout.includes(`href="${page}"`), `the footer links to ${page}`)
  }
  for (const file of ['layout.html', ...pages]) {
    assert.doesNotMatch(source(file), /app\.hitsbyencore\.com/, `${file} links to the app`)
    assert.doesNotMatch(source(file), /href="#"/, `${file} has a dead link`)
  }
  assert.doesNotMatch(
    layout,
    /Concerts and merch/,
    'the footer line was removed (owner, 29 December 2026)',
  )
})

test('the fonts are the site’s own files, with their licences', () => {
  const css = source('styles.css')
  const fonts = [...css.matchAll(/url\('(\/assets\/fonts\/[^']+\.woff2)'\)/g)].map((m) => m[1])
  assert.deepEqual(fonts.sort(), [
    '/assets/fonts/figtree-italic.woff2',
    '/assets/fonts/figtree.woff2',
    '/assets/fonts/fraunces-italic.woff2',
    '/assets/fonts/fraunces.woff2',
  ])
  const build = readFileSync(new URL('./build.mjs', import.meta.url), 'utf8')
  for (const font of fonts) assert.ok(build.includes(`'${font.slice(1)}'`), `${font} is built`)
  assert.match(build, /figtree\/LICENSE/)
  assert.match(build, /fraunces\/LICENSE/)
})
