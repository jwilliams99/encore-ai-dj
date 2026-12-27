import { createHash } from 'node:crypto'
import { posix } from 'node:path'

// Content-hashed names for the site's scripts, styles, images and audio, so a
// page can only ever load the files from its own build. Cloudflare lets
// browsers keep static files for hours, while pages are always fetched fresh:
// without hashes a fresh page could run with yesterday's scripts. Each file
// is renamed name.<hash>.ext and every reference to it (page src and href,
// CSS url(), quoted absolute paths in scripts, relative imports between
// scripts) is rewritten. Hashes cover the rewritten text, so a change to a
// file renames it and everything that imports it.

const HASH_LENGTH = 10
const FINGERPRINTED_ROOTS = ['/js/', '/assets/', '/audio/']
const FINGERPRINTED_FILES = ['/styles.css']
const TEXT = /\.(html|css|js|svg)$/
const REWRITTEN = /\.(html|css|js)$/
const HASHED_NAME = new RegExp(`\\.[0-9a-f]{${HASH_LENGTH}}\\.[a-z0-9]+$`)

const shouldFingerprint = (path) =>
  FINGERPRINTED_FILES.includes(path) || FINGERPRINTED_ROOTS.some((root) => path.startsWith(root))

export const isFingerprinted = (path) => HASHED_NAME.test(path)

const hashedName = (path, content) => {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, HASH_LENGTH)
  const ext = posix.extname(path)
  return `${path.slice(0, -ext.length)}.${hash}${ext}`
}

// Relative module imports: `from './x.js'`, `import './x.js'` and `import('./x.js')`.
const IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}\/[^'"]+)\2/g

// The site paths a text file refers to, as absolute paths.
const referencesOf = (path, text, known) => {
  const found = new Set()
  if (path.endsWith('.js')) {
    for (const match of text.matchAll(IMPORT)) {
      const target = posix.resolve(posix.dirname(path), match[3])
      if (!known.has(target))
        throw new Error(`${path} imports ${match[3]}, which is not in the site`)
      found.add(target)
    }
  }
  for (const candidate of known) {
    if (candidate !== path && text.includes(candidate)) found.add(candidate)
  }
  return found
}

const rewrite = (path, text, renamed) => {
  let out = text
  if (path.endsWith('.js')) {
    out = out.replace(IMPORT, (all, lead, quote, spec) => {
      const target = renamed.get(posix.resolve(posix.dirname(path), spec))
      if (!target) return all
      const relative = posix.relative(posix.dirname(path), target)
      return `${lead}${quote}${relative.startsWith('.') ? relative : `./${relative}`}${quote}`
    })
  }
  // Longest paths first, so /js/party-view.js is not caught by a shorter path.
  const olds = [...renamed.keys()].sort((a, b) => b.length - a.length)
  for (const old of olds) {
    out = out.replace(
      new RegExp(`(["'(])${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(["')])`, 'g'),
      `$1${renamed.get(old)}$2`,
    )
  }
  return out
}

/**
 * files: Map of site path ('/js/site.js') to its content (string or Buffer).
 * Returns the renamed site and the map of old paths to new ones.
 */
export function fingerprint(files) {
  const targets = new Set([...files.keys()].filter(shouldFingerprint))
  const textOf = (path) => String(files.get(path))
  const deps = new Map()
  for (const path of files.keys()) {
    deps.set(path, REWRITTEN.test(path) ? referencesOf(path, textOf(path), targets) : new Set())
  }

  const renamed = new Map()
  const out = new Map()
  const done = new Set()
  const visit = (path, trail = []) => {
    if (done.has(path)) return
    if (trail.includes(path)) throw new Error(`Circular reference: ${[...trail, path].join(' → ')}`)
    for (const dep of deps.get(path)) visit(dep, [...trail, path])
    let content = files.get(path)
    if (REWRITTEN.test(path) && TEXT.test(path)) content = rewrite(path, textOf(path), renamed)
    const name = targets.has(path) ? hashedName(path, content) : path
    if (name !== path) renamed.set(path, name)
    out.set(name, content)
    done.add(path)
  }
  for (const path of [...files.keys()].sort()) visit(path)
  return { files: out, renamed }
}
