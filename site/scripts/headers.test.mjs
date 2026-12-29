import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'

// Cloudflare Pages applies site/dist/_headers to every response. The marketing
// site is static: its own scripts and styles only, with no inline code or
// third-party resources, so its policy can deny everything it does not use.
const headersFile = () => readFileSync(new URL('../src/_headers', import.meta.url), 'utf8')

const headerFor = (name) => {
  const line = headersFile()
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))
  return line?.slice(name.length + 1).trim()
}

test('every marketing route gets the security headers', () => {
  assert.match(headersFile(), /^\/\*$/m)
})

test('the marketing CSP denies everything the static site does not use', () => {
  const csp = headerFor('Content-Security-Policy')
  assert.ok(csp, 'a Content-Security-Policy is required')
  const directives = Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [name, ...values] = d.split(/\s+/)
        return [name, values.join(' ')]
      }),
  )
  assert.equal(directives['default-src'], "'none'")
  assert.equal(directives['script-src'], "'self'", "only the site's own scripts run")
  assert.equal(directives['style-src'], "'self'")
  assert.equal(directives['img-src'], "'self'")
  assert.equal(directives['font-src'], "'self'", 'the self-hosted fonts may load')
  assert.equal(directives['frame-ancestors'], "'none'")
  assert.equal(directives['base-uri'], "'none'")
  assert.equal(directives['form-action'], "'none'")
  assert.ok('upgrade-insecure-requests' in directives)
  assert.doesNotMatch(csp, /unsafe-|https?:|\*/)
})

test('the marketing site opts out of cross-origin sharing and embedding', () => {
  assert.equal(headerFor('Cross-Origin-Opener-Policy'), 'same-origin')
  assert.equal(headerFor('Cross-Origin-Resource-Policy'), 'same-origin')
  assert.equal(headerFor('X-Frame-Options'), 'DENY')
  assert.match(headersFile(), /^\s*! Access-Control-Allow-Origin$/m)
})

test('hashed scripts, styles, images and audio may be cached for a year; pages are not', () => {
  const blocks = headersFile().split(/\n(?=\/)/)
  for (const route of ['/js/*', '/assets/*', '/audio/*', '/styles.*']) {
    const block = blocks.find((b) => b.startsWith(route + '\n'))
    assert.ok(block, `${route} has its own rule`)
    assert.match(block, /Cache-Control: public, max-age=31536000, immutable/)
  }
  assert.doesNotMatch(
    blocks.find((b) => b.startsWith('/*\n')),
    /Cache-Control/,
    'pages stay fresh',
  )
})
