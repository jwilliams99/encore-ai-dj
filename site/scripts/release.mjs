// Publishes the marketing site in two steps, so a page never asks for a file
// the live site can't serve (owner direction, 29 December 2026).
//
// Why: #365 went live with its pages a moment before its files. A request for
// a new file name reached the old site, which answered with its home page;
// the edge then kept that answer for a year (the files are cached as
// immutable, see src/_headers), and the live page lost its styles and script.
//
// How:
//   stage   the live (previous) site plus the new fingerprinted files. Pages
//           are unchanged, so nothing asks for the new files yet.
//   wait    until hitsbyencore.com serves every new file correctly. The probe
//           adds a query string, so it never touches the real cache key; each
//           attempt uses a fresh one, since the edge caches probe answers too.
//   final   the new site plus the previous fingerprinted files, so pages that
//           are already open keep loading theirs.
//   verify  every file, as visitors will fetch it; fails the job if any is
//           wrong.
//
// Usage: node scripts/release.mjs stage|final <previous> <next> <out>
//        node scripts/release.mjs wait|verify <dist> <base-url> [probe]
import { cp, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// fingerprint.mjs adds a 10-character content hash before the extension.
const FINGERPRINTED = /\.[0-9a-f]{10}\.[a-z0-9]+$/
const NOT_FOUND_PAGE = '404.html'
const WAIT_TIMEOUT_MS = 5 * 60 * 1000
const VERIFY_ATTEMPTS = 3
const RETRY_EVERY_MS = 10 * 1000

const TYPES = {
  css: 'text/css',
  js: 'javascript',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  png: 'image/png',
  mp3: 'audio/mpeg',
  woff2: 'font/woff2',
}
export const expectedType = (file) => TYPES[file.split('.').pop()] ?? ''

async function allFiles(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries.filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)))
}

export const fingerprintedFiles = async (root) =>
  (await allFiles(root)).filter((file) => FINGERPRINTED.test(file))

const copyFiles = async (from, to, files) => {
  for (const file of files) await cp(join(from, file), join(to, file), { force: false })
}

// Step one: the live site, with the new files ready beside it.
export async function stageFilesFirst({ previous, next, out }) {
  await cp(previous, out, { recursive: true })
  await copyFiles(next, out, [...(await fingerprintedFiles(next)), NOT_FOUND_PAGE])
}

// Step two: the new site, keeping the old files for pages already open.
export async function withPreviousFiles({ previous, next, out }) {
  await cp(next, out, { recursive: true })
  await copyFiles(previous, out, await fingerprintedFiles(previous))
}

// Fetches each file from `base`; reports any missing or of the wrong type.
export async function checkServed({ base, files, probe, fetch = globalThis.fetch }) {
  const problems = []
  for (const file of files) {
    const url = new URL(file, `${base}/`)
    if (probe) url.searchParams.set('release-probe', probe)
    const response = await fetch(url, { cache: 'no-store' })
    const type = response.headers.get('content-type') ?? ''
    if (response.status !== 200 || !type.includes(expectedType(file)))
      problems.push({ file, status: response.status, type })
  }
  return problems
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function until({ dist, base, probe, attempts, fetch, sleep: pause = sleep }) {
  const files = await fingerprintedFiles(dist)
  let problems = []
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // A fresh probe address each attempt: the edge caches the probe's address
    // too, so an attempt that arrives too early must not decide the next.
    const attemptProbe = probe && `${probe}-${attempt}`
    problems = await checkServed({ base, files, probe: attemptProbe, fetch })
    if (problems.length === 0) {
      console.log(`All ${files.length} files are served correctly from ${base}.`)
      return
    }
    console.log(`Attempt ${attempt}: ${problems.length} of ${files.length} not served yet.`)
    if (attempt < attempts) await pause(RETRY_EVERY_MS)
  }
  for (const p of problems) console.error(`::error::${p.file}: ${p.status} ${p.type}`)
  throw new Error(`${problems.length} files are not served correctly from ${base}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'stage' || command === 'final') {
    const [previous, next, out] = args
    await (command === 'stage' ? stageFilesFirst : withPreviousFiles)({ previous, next, out })
  } else if (command === 'wait') {
    const [dist, base, probe] = args
    await until({ dist, base, probe, attempts: WAIT_TIMEOUT_MS / RETRY_EVERY_MS })
  } else if (command === 'verify') {
    const [dist, base] = args
    await until({ dist, base, attempts: VERIFY_ATTEMPTS })
  } else {
    throw new Error(
      'Usage: release.mjs stage|final <previous> <next> <out> | wait|verify <dist> <base> [probe]',
    )
  }
}
