import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

// The pages load /js/site.js; a build without it would ship dead buttons.
await readFile(resolve(outputRoot, 'js', 'site.js'), 'utf8').catch(() => {
  throw new Error('Publication blocked: the marketing site script is missing')
})

const headers = await readFile(resolve(outputRoot, '_headers'), 'utf8')
if (
  !/Content-Security-Policy: default-src 'none';/.test(headers) ||
  !headers.includes("frame-ancestors 'none'")
) {
  throw new Error('Publication blocked: the marketing site lacks its security headers')
}
