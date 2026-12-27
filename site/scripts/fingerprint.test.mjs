import assert from 'node:assert/strict'
import test from 'node:test'
import { fingerprint, isFingerprinted } from './fingerprint.mjs'

const site = () =>
  new Map([
    [
      '/index.html',
      '<link href="/styles.css" /><script type="module" src="/js/site.js"></script><img src="/assets/hero.png" />',
    ],
    ['/styles.css', "body { background: url('/assets/grain.svg') }"],
    [
      '/js/site.js',
      "import { DJS } from './djs.js'\nimport { AUDIO } from './audio-manifest.js'\n",
    ],
    ['/js/djs.js', 'export const DJS = ["rusty"]\n'],
    ['/js/audio-manifest.js', "export const AUDIO = { rusty: '/audio/songs/rusty.mp3' }\n"],
    ['/assets/hero.png', Buffer.from([1, 2, 3])],
    ['/assets/grain.svg', '<svg/>'],
    ['/audio/songs/rusty.mp3', Buffer.from([9, 9, 9])],
    ['/favicon.svg', '<svg/>'],
    ['/_headers', '/*\n'],
  ])

const nameOf = (renamed, path) => renamed.get(path)

test('scripts, styles, images and audio get content-hashed names; pages, favicon and headers keep theirs', () => {
  const { files, renamed } = fingerprint(site())
  for (const path of [
    '/styles.css',
    '/js/site.js',
    '/js/djs.js',
    '/js/audio-manifest.js',
    '/assets/hero.png',
    '/assets/grain.svg',
    '/audio/songs/rusty.mp3',
  ]) {
    const hashed = nameOf(renamed, path)
    assert.ok(hashed, `${path} is renamed`)
    assert.ok(isFingerprinted(hashed), `${hashed} carries a hash`)
    assert.ok(files.has(hashed) && !files.has(path), `${path} is served only by its hashed name`)
  }
  for (const path of ['/index.html', '/favicon.svg', '/_headers'])
    assert.ok(files.has(path), `${path} keeps its name`)
})

test('every reference follows the rename: HTML, CSS urls, absolute strings and relative imports', () => {
  const { files, renamed } = fingerprint(site())
  const text = (path) => String(files.get(renamed.get(path) ?? path))
  const html = text('/index.html')
  for (const path of ['/styles.css', '/js/site.js', '/assets/hero.png']) {
    assert.ok(html.includes(`"${renamed.get(path)}"`), `the page points at ${path}'s new name`)
  }
  assert.ok(text('/styles.css').includes(`url('${renamed.get('/assets/grain.svg')}')`))
  assert.ok(text('/js/audio-manifest.js').includes(`'${renamed.get('/audio/songs/rusty.mp3')}'`))
  const entry = text('/js/site.js')
  const base = (path) => renamed.get(path).replace('/js/', './')
  assert.ok(entry.includes(`from '${base('/js/djs.js')}'`))
  assert.ok(entry.includes(`from '${base('/js/audio-manifest.js')}'`))
})

test('names are stable for the same content and change, with every importer, when a file changes', () => {
  const first = fingerprint(site()).renamed
  assert.deepEqual(fingerprint(site()).renamed, first, 'the same build gives the same names')
  const changed = site()
  changed.set('/audio/songs/rusty.mp3', Buffer.from([7, 7, 7]))
  const second = fingerprint(changed).renamed
  for (const path of ['/audio/songs/rusty.mp3', '/js/audio-manifest.js', '/js/site.js']) {
    assert.notEqual(second.get(path), first.get(path), `${path} gets a new name`)
  }
  for (const path of ['/js/djs.js', '/styles.css', '/assets/hero.png']) {
    assert.equal(second.get(path), first.get(path), `${path} is unchanged`)
  }
})

test('an import of a file that is not there stops the build', () => {
  const broken = site()
  broken.set('/js/site.js', "import { X } from './missing.js'\n")
  assert.throws(() => fingerprint(broken), /missing\.js/)
})
