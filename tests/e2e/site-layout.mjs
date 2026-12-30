// Marketing-site layout checks in a real browser (DESIGN.md): nothing on the
// home page is wider than the screen from 320 px to 1440 px, at standard and
// 200% text size; on desktop the headline is two lines in a box with even
// padding that keeps its height whichever scene line shows; and both chats
// replay from a round button at their bottom-right corner.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCENES } from '../../site/src/js/scenes.js'
import { launchBrowser } from './browser.mjs'
import { checkSpectrum } from './site-spectrum.mjs'

const dist = fileURLToPath(new URL('../../site/dist/', import.meta.url))
const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
}

const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname))
  const file = join(dist, path.endsWith('/') ? join(path, 'index.html') : path)
  if (!file.startsWith(dist)) return response.writeHead(403).end()
  try {
    const body = await readFile(file)
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await launchBrowser()
const WIDTHS = [320, 375, 390, 768, 1024, 1440]
const DESKTOP = 861
const failures = []

async function measure(width, textSize) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(origin + '/', { waitUntil: 'load' })
  if (textSize !== 16) await page.addStyleTag({ content: `html { font-size: ${textSize}px }` })
  const result = await page.evaluate(
    (lines) => {
      const wide = [...document.querySelectorAll('body *')]
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return (
            box.width > 0 &&
            box.right > innerWidth + 1 &&
            getComputedStyle(element).position !== 'fixed'
          )
        })
        .map((element) => element.id || element.className || element.tagName)
        .slice(0, 5)
      const box = document.querySelector('.hero-copy')
      const halves = [...box.querySelectorAll('h1 span')].map((span) =>
        span.getBoundingClientRect(),
      )
      const text = [...halves, box.querySelector('p').getBoundingClientRect()]
      const outer = box.getBoundingClientRect()
      const left = Math.min(...text.map((r) => r.left)) - outer.left
      const right = outer.right - Math.max(...text.map((r) => r.right))
      const line = box.querySelector('[data-scene-line]')
      const heights = new Set(
        lines.map((words) => {
          line.textContent = words
          return Math.round(box.getBoundingClientRect().height)
        }),
      )
      return {
        scroll: document.documentElement.scrollWidth,
        inner: innerWidth,
        wide,
        headlineLines: new Set(halves.map((r) => Math.round(r.top))).size,
        padding: [Math.round(left), Math.round(right)],
        heights: heights.size,
      }
    },
    SCENES.map((scene) => scene.line),
  )
  await page.close()
  return result
}

// With reduced motion both chats show in full at once, with their replay button.
async function replays(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(origin + '/', { waitUntil: 'load' })
  for (const selector of ['#talk', '#quiet']) {
    await page.locator(selector).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
  }
  const result = await page.evaluate(() =>
    [...document.querySelectorAll('button.replay')].map((button) => {
      const frame = button.closest('[data-replay-frame]').getBoundingClientRect()
      const box = button.getBoundingClientRect()
      return {
        visible: box.width > 0 && !button.hidden,
        round: getComputedStyle(button).borderRadius === '50%' || box.width === box.height,
        right: Math.round(frame.right - box.right),
        bottom: Math.round(frame.bottom - box.bottom),
        corner: Math.round(Math.max(frame.width, frame.height) * 0.15),
      }
    }),
  )
  await page.close()
  return result
}

try {
  await checkSpectrum(browser, origin)
  for (const width of WIDTHS) {
    for (const textSize of [16, 32]) {
      const { scroll, inner, wide, headlineLines, padding, heights } = await measure(
        width,
        textSize,
      )
      const where = `${width} px, ${textSize} px text`
      if (scroll > inner)
        failures.push(`${where}: page is ${scroll - inner} px too wide (${wide.join(', ')})`)
      if (textSize !== 16) continue
      if (heights !== 1)
        failures.push(`${where}: the headline box changes height with the scene line`)
      if (width < DESKTOP) continue
      if (headlineLines !== 2) failures.push(`${where}: headline is ${headlineLines} lines`)
      if (Math.abs(padding[0] - padding[1]) > 1)
        failures.push(`${where}: headline box padding ${padding.join(' vs ')}`)
    }
    for (const [i, r] of (await replays(width)).entries()) {
      const where = `${width} px, replay ${i + 1}`
      if (!r.visible) failures.push(`${where}: not shown`)
      else if (!r.round) failures.push(`${where}: not round`)
      else if (r.right < 0 || r.bottom < 0 || r.right > r.corner || r.bottom > r.corner)
        failures.push(`${where}: not in the bottom-right corner (${r.right}, ${r.bottom})`)
    }
  }
} finally {
  await browser.close()
  server.close()
}

assert.deepEqual(failures, [], 'marketing-site layout')
console.log(`site layout: ${WIDTHS.length} widths at 16 px and 32 px text pass`)
