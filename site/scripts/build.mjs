import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fingerprint } from './fingerprint.mjs'

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repositoryRoot = resolve(siteRoot, '..')
const outputRoot = resolve(siteRoot, 'dist')

const pages = [
  {
    slug: '',
    title: 'Encore — Your music. Your DJ.',
    description: 'Encore brings your music and your people together.',
    source: 'home.html',
  },
  {
    slug: 'about',
    title: 'About Encore',
    description: 'Our point of view on music and connection.',
    source: 'about.html',
  },
  {
    slug: 'terms',
    title: 'Terms of Service — Encore',
    description: 'Draft terms for the Encore marketing website.',
    source: 'terms.html',
  },
  {
    slug: 'privacy',
    title: 'Privacy — Encore',
    description: 'How the Encore marketing website handles information.',
    source: 'privacy.html',
  },
  {
    slug: 'accessibility',
    title: 'Accessibility — Encore',
    description: 'Our approach to an accessible Encore website.',
    source: 'accessibility.html',
  },
  {
    slug: 'contact',
    title: 'Contact — Encore',
    description: 'How to get in touch with Encore.',
    source: 'contact.html',
  },
  // Served for any missing path, with a 404 status. Without it, Pages answers
  // a missing file with the home page, which the edge may then cache under
  // that file's name (see scripts/release.mjs).
  {
    slug: 'not-found',
    title: 'Page not found — Encore',
    description: 'This page has moved or never existed.',
    source: '404.html',
    output: '404.html',
  },
]

const files = [
  ['site/src/styles.css', 'styles.css'],
  // Fraunces and Figtree, self-hosted from the pinned Fontsource packages
  // (SIL Open Font Licence; each licence ships beside its fonts).
  [
    'node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2',
    'assets/fonts/fraunces.woff2',
  ],
  [
    'node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2',
    'assets/fonts/fraunces-italic.woff2',
  ],
  [
    'node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2',
    'assets/fonts/figtree.woff2',
  ],
  [
    'node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-italic.woff2',
    'assets/fonts/figtree-italic.woff2',
  ],
  ['node_modules/@fontsource-variable/fraunces/LICENSE', 'assets/fonts/fraunces-LICENSE.txt'],
  ['node_modules/@fontsource-variable/figtree/LICENSE', 'assets/fonts/figtree-LICENSE.txt'],
  ['brand/variants/colour/encore-horizontal-on-light.svg', 'assets/encore-logo.svg'],
  ['brand/variants/colour/encore-horizontal-on-dark.svg', 'assets/encore-logo-on-dark.svg'],
  ['brand/web/favicon.svg', 'favicon.svg'],
  // Cloudflare Pages applies these security headers to every response.
  ['site/src/_headers', '_headers'],
]

await rm(outputRoot, { recursive: true, force: true })

const layout = await readFile(resolve(siteRoot, 'src/layout.html'), 'utf8')

for (const { slug, title, description, source, output } of pages) {
  const content = await readFile(resolve(siteRoot, 'src/pages', source), 'utf8')
  // The not-found page has no address of its own; it points at the home page.
  const canonicalUrl = `https://hitsbyencore.com/${slug && !output ? `${slug}/` : ''}`
  const html = layout
    .replaceAll('{{TITLE}}', title)
    .replaceAll('{{DESCRIPTION}}', description)
    .replaceAll('{{CANONICAL_URL}}', canonicalUrl)
    .replaceAll('{{PAGE}}', slug || 'home')
    .replaceAll('{{CONTENT}}', content.trim())
  const outputFile = resolve(outputRoot, output ?? join(slug, 'index.html'))
  await mkdir(dirname(outputFile), { recursive: true })
  await writeFile(outputFile, html)
}

// The site's own scripts: plain ES modules, served as they are.
await cp(resolve(siteRoot, 'src/js'), resolve(outputRoot, 'js'), { recursive: true })
// Photos, DJ portraits and album covers.
await cp(resolve(siteRoot, 'src/assets'), resolve(outputRoot, 'assets'), { recursive: true })
// Generated DJ voices and genre tracks (site/scripts/generate-audio.mjs), if any.
if (existsSync(resolve(siteRoot, 'src/audio')))
  await cp(resolve(siteRoot, 'src/audio'), resolve(outputRoot, 'audio'), { recursive: true })

for (const [source, destination] of files) {
  const outputFile = resolve(outputRoot, destination)
  await mkdir(dirname(outputFile), { recursive: true })
  await copyFile(resolve(repositoryRoot, source), outputFile)
}

// Content-hashed names for scripts, styles, images and audio (see
// fingerprint.mjs), so a fresh page never runs with another build's files.
const built = new Map()
for (const entry of await readdir(outputRoot, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const full = resolve(entry.parentPath, entry.name)
  built.set(
    '/' +
      full
        .slice(outputRoot.length + 1)
        .split('\\')
        .join('/'),
    await readFile(full),
  )
}
const { files: hashed } = fingerprint(built)
await rm(outputRoot, { recursive: true, force: true })
for (const [path, content] of hashed) {
  const outputFile = resolve(outputRoot, '.' + path)
  await mkdir(dirname(outputFile), { recursive: true })
  await writeFile(outputFile, content)
}
