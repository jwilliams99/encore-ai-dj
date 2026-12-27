import { readFile, readdir } from 'node:fs/promises'
import { dirname, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isFingerprinted } from './fingerprint.mjs'

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputRoot = resolve(siteRoot, 'dist')
const routes = ['', 'about', 'terms', 'privacy', 'accessibility', 'contact']

for (const route of routes) {
  const html = await readFile(resolve(outputRoot, route, 'index.html'), 'utf8')
  const canonicalUrl = `https://hitsbyencore.com/${route ? `${route}/` : ''}`
  if (html.includes('app.hitsbyencore.com')) {
    throw new Error(`Publication blocked: the marketing page /${route}/ links to the app`)
  }
  if (!html.includes(`<link rel="canonical" href="${canonicalUrl}" />`)) {
    throw new Error(`Publication blocked: the marketing page /${route}/ lacks its canonical URL`)
  }
}

// Every page loads the site script by its content-hashed name; a build without
// it would ship dead buttons.
const home = await readFile(resolve(outputRoot, 'index.html'), 'utf8')
if (!/<script type="module" src="\/js\/site\.[0-9a-f]{10}\.js"><\/script>/.test(home)) {
  throw new Error('Publication blocked: the marketing site script is missing or not fingerprinted')
}

// Every file a page, stylesheet or script refers to must be in the build, and
// every script, style, image and audio file must carry its content hash.
const built = (await readdir(outputRoot, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map(
    (entry) =>
      '/' + relative(outputRoot, resolve(entry.parentPath, entry.name)).split(sep).join('/'),
  )
const present = new Set(built)
for (const path of built) {
  if (/^\/(js|assets|audio)\//.test(path) || path.startsWith('/styles.')) {
    if (!isFingerprinted(path)) {
      throw new Error(
        `Publication blocked: ${path} has no content hash, so browsers could keep a stale copy`,
      )
    }
  }
  if (!/\.(html|css|js)$/.test(path)) continue
  const text = await readFile(resolve(outputRoot, '.' + path), 'utf8')
  const references = [
    ...[...text.matchAll(/(?:src|href)="(\/[^"#?]*\.[a-z0-9]+)"/g)].map((m) => m[1]),
    ...[...text.matchAll(/url\('(\/[^']+)'\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/'(\/(?:audio|assets)\/[^']+)'/g)].map((m) => m[1]),
    ...[...text.matchAll(/from '(\.\/[^']+)'/g)].map((m) =>
      posix.resolve(posix.dirname(path), m[1]),
    ),
  ]
  for (const reference of references) {
    if (!present.has(reference)) {
      throw new Error(
        `Publication blocked: ${path} refers to ${reference}, which is not in the build`,
      )
    }
  }
}

const headers = await readFile(resolve(outputRoot, '_headers'), 'utf8')
if (
  !/Content-Security-Policy: default-src 'none';/.test(headers) ||
  !headers.includes("frame-ancestors 'none'")
) {
  throw new Error('Publication blocked: the marketing site lacks its security headers')
}
