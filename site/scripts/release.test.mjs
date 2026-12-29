// Publishing in two steps, so a page never asks for a file the live site
// can't serve (owner direction, 29 December 2026). #365 went live with its
// pages a moment before its files; the old site answered the new file names
// with its home page, and the edge kept that for a year.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  checkServed,
  expectedType,
  fingerprintedFiles,
  stageFilesFirst,
  until,
  withPreviousFiles,
} from './release.mjs'

const site = async (files) => {
  const root = await mkdtemp(join(tmpdir(), 'release-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}
const read = (root, path) => readFile(join(root, path), 'utf8').catch(() => null)

const previous = {
  'index.html': 'old page',
  'about/index.html': 'old about',
  'styles.aaaaaaaaaa.css': 'old css',
  'js/site.bbbbbbbbbb.js': 'old js',
  'favicon.svg': 'icon',
}
const next = {
  'index.html': 'new page',
  'about/index.html': 'new about',
  '404.html': 'not found',
  'styles.cccccccccc.css': 'new css',
  'js/site.dddddddddd.js': 'new js',
  'audio/intros/uk/vex.eeeeeeeeee.mp3': 'new audio',
  'favicon.svg': 'icon',
}

test('fingerprinted files are the ones with a content hash in their name', async () => {
  assert.deepEqual((await fingerprintedFiles(await site(next))).sort(), [
    'audio/intros/uk/vex.eeeeeeeeee.mp3',
    'js/site.dddddddddd.js',
    'styles.cccccccccc.css',
  ])
})

test('step one keeps the live pages and adds the new files beside the old ones', async () => {
  const out = await mkdtemp(join(tmpdir(), 'release-out-'))
  await stageFilesFirst({ previous: await site(previous), next: await site(next), out })
  assert.equal(await read(out, 'index.html'), 'old page', 'visitors still get the live pages')
  assert.equal(await read(out, 'about/index.html'), 'old about')
  assert.equal(await read(out, 'styles.aaaaaaaaaa.css'), 'old css', 'which still load')
  assert.equal(await read(out, 'styles.cccccccccc.css'), 'new css', 'and the new files are ready')
  assert.equal(await read(out, 'audio/intros/uk/vex.eeeeeeeeee.mp3'), 'new audio')
  assert.equal(
    await read(out, '404.html'),
    'not found',
    'missing files are never answered with a page',
  )
})

test('step two serves the new pages and keeps the old files for pages already open', async () => {
  const out = await mkdtemp(join(tmpdir(), 'release-out-'))
  await withPreviousFiles({ previous: await site(previous), next: await site(next), out })
  assert.equal(await read(out, 'index.html'), 'new page')
  assert.equal(await read(out, 'styles.cccccccccc.css'), 'new css')
  assert.equal(await read(out, 'js/site.bbbbbbbbbb.js'), 'old js')
})

test('each kind of file has the content type the browser will insist on', () => {
  assert.equal(expectedType('styles.cccccccccc.css'), 'text/css')
  assert.equal(expectedType('js/site.dddddddddd.js'), 'javascript')
  assert.equal(expectedType('assets/flags/us.52f326e574.svg'), 'image/svg+xml')
  assert.equal(expectedType('assets/djs/vex.1234567890.jpg'), 'image/jpeg')
  assert.equal(expectedType('audio/songs/vex.1234567890.mp3'), 'audio/mpeg')
  assert.equal(expectedType('assets/fonts/figtree.1234567890.woff2'), 'font/woff2')
})

const fakeFetch = (served) => async (url) => {
  const { pathname, search } = new URL(url)
  const hit = served[pathname]
  fakeFetch.seen.push(search)
  return { status: hit ? 200 : 404, headers: new Map([['content-type', hit ?? 'text/html']]) }
}
fakeFetch.seen = []

test('a file answered with a page, or missing, is reported', async () => {
  const fetch = fakeFetch({
    '/styles.cccccccccc.css': 'text/css; charset=utf-8',
    '/js/site.dddddddddd.js': 'text/html; charset=utf-8',
  })
  const problems = await checkServed({
    base: 'https://hitsbyencore.com',
    files: ['styles.cccccccccc.css', 'js/site.dddddddddd.js', 'audio/intros/uk/vex.eeeeeeeeee.mp3'],
    fetch,
  })
  assert.deepEqual(
    problems.map((p) => p.file),
    ['js/site.dddddddddd.js', 'audio/intros/uk/vex.eeeeeeeeee.mp3'],
  )
})

test('probing before the switch uses its own cache key, so it can’t store a bad answer', async () => {
  fakeFetch.seen = []
  await checkServed({
    base: 'https://hitsbyencore.com',
    files: ['styles.cccccccccc.css'],
    probe: 'run-42',
    fetch: fakeFetch({}),
  })
  assert.deepEqual(fakeFetch.seen, ['?release-probe=run-42'])
})

// Review of #366 (H1): the edge caches the probe's address too, so a probe
// that arrives before step one would poison its own key for every retry.
test('each wait attempt probes a fresh address, so an early miss can’t stick', async () => {
  const dist = await site({ 'styles.cccccccccc.css': 'new css' })
  const seen = []
  let calls = 0
  const fetch = async (url) => {
    seen.push(new URL(url).search)
    calls += 1
    const ready = calls > 1
    return { status: 200, headers: new Map([['content-type', ready ? 'text/css' : 'text/html']]) }
  }
  await until({
    dist,
    base: 'https://hitsbyencore.com',
    probe: 'run-42',
    attempts: 3,
    fetch,
    sleep: async () => {},
  })
  assert.equal(seen.length, 2, 'it stops once the file is served')
  assert.notEqual(seen[0], seen[1], 'every attempt has its own cache key')
})
