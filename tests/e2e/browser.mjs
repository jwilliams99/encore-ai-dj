// Launches the first Playwright browser available: bundled Chromium, installed
// Chrome, bundled Firefox, then any cached Firefox build.
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const { chromium, firefox } = await import('playwright')

export async function launchBrowser() {
  for (const [type, options] of [[chromium], [chromium, { channel: 'chrome' }], [firefox]]) {
    try {
      return await type.launch(options)
    } catch {
      // try the next available browser
    }
  }
  const cacheRoots = [
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
  ]
  for (const root of cacheRoots) {
    if (!existsSync(root)) continue
    const dirs = readdirSync(root)
      .filter((name) => name.startsWith('firefox-'))
      .sort()
      .reverse()
    for (const dir of dirs) {
      for (const executablePath of [
        join(root, dir, 'firefox', 'Nightly.app', 'Contents', 'MacOS', 'firefox'),
        join(root, dir, 'firefox', 'firefox'),
      ]) {
        if (!existsSync(executablePath)) continue
        try {
          return await firefox.launch({ executablePath })
        } catch {
          // try the next cached browser
        }
      }
    }
  }
  throw new Error('No Playwright browser available. Run npx playwright install chromium')
}
