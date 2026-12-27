import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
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
]

const files = [
  ['site/src/styles.css', 'styles.css'],
  ['site/src/assets/hero-friends.png', 'assets/hero-friends.png'],
  ['site/src/assets/grain.svg', 'assets/grain.svg'],
  ['brand/variants/colour/encore-horizontal-on-light.svg', 'assets/encore-logo.svg'],
  ['brand/variants/colour/encore-horizontal-on-dark.svg', 'assets/encore-logo-on-dark.svg'],
  ['brand/web/favicon.svg', 'favicon.svg'],
  // Cloudflare Pages applies these security headers to every response.
  ['site/src/_headers', '_headers'],
]

await rm(outputRoot, { recursive: true, force: true })

const layout = await readFile(resolve(siteRoot, 'src/layout.html'), 'utf8')

for (const { slug, title, description, source } of pages) {
  const content = await readFile(resolve(siteRoot, 'src/pages', source), 'utf8')
  const canonicalUrl = `https://hitsbyencore.com/${slug ? `${slug}/` : ''}`
  const html = layout
    .replaceAll('{{TITLE}}', title)
    .replaceAll('{{DESCRIPTION}}', description)
    .replaceAll('{{CANONICAL_URL}}', canonicalUrl)
    .replaceAll('{{CONTENT}}', content.trim())
  const outputFile = resolve(outputRoot, slug, 'index.html')
  await mkdir(dirname(outputFile), { recursive: true })
  await writeFile(outputFile, html)
}

// The site's own scripts: plain ES modules, served as they are.
await cp(resolve(siteRoot, 'src/js'), resolve(outputRoot, 'js'), { recursive: true })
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
