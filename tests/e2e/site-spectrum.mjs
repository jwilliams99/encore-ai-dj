import assert from 'node:assert/strict'

// Keep decoding, mixing and the audio clock real. Mute only the test browser's
// final output so the checks can also inject calibration tones silently.
export async function checkSpectrum(browser, origin) {
  const page = await browser.newPage({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (target, ...args) {
      if (target !== this.context.destination) return connect.call(this, target, ...args)
      window.master = this
      const mute = this.context.createGain()
      mute.gain.value = 0
      connect.call(mute, target)
      return connect.call(this, mute)
    }
    window.media = []
    window.Audio = class extends Audio {
      constructor() {
        super()
        window.media.push(this)
      }
    }
    window.heights = () =>
      [...document.querySelectorAll('.eq i')].map((bar) => bar.getBoundingClientRect().height)
  })
  await page.goto(origin + '/#djs')
  const idle = await page.evaluate(() => heights())
  assert.equal(idle.length, 7)
  const pick = (id) => page.locator('button[data-dj="' + id + '"]').click()
  const moving = async (id, kind) => {
    await page.waitForFunction(
      ([id, kind]) => {
        const active = media.some(
          (el) =>
            el.src.includes('/' + kind + '/') &&
            el.src.includes('/' + id + '.') &&
            !el.paused &&
            el.currentTime > 0.2,
        )
        return active && new Set(heights()).size > 2
      },
      [id, kind],
      { timeout: 15000 },
    )
    console.log(id, kind, await page.evaluate(() => heights().map(Math.round)))
  }
  for (const id of ['rusty', 'gigi', 'vex']) {
    await pick(id)
    await moving(id, 'intros')
    if (id !== 'vex') await page.locator('[data-play="song"]').click()
    await moving(id, 'songs')
    if (id === 'vex') {
      assert.ok(await page.evaluate(() => media.every((el) => !el.paused)), 'Vex overlaps his song')
      await page.waitForFunction(() => media.some((el) => el.ended))
    }
  }

  // Feed one frequency at a time through the same master as the music.
  await page.evaluate(() => {
    for (const el of media) el.pause()
    window.tone = master.context.createOscillator()
    tone.connect(master)
    tone.start()
  })
  for (const [band, hz] of [65, 170, 350, 750, 1500, 3200, 8000].entries()) {
    const peak = await page.evaluate(async (hz) => {
      tone.frequency.value = hz
      await new Promise((resolve) => setTimeout(resolve, 300))
      const bars = heights()
      return bars.indexOf(Math.max(...bars))
    }, hz)
    assert.equal(peak, band, hz + ' Hz')
  }
  await page.evaluate(() => {
    master.gain.value = 0
  })
  await page.waitForFunction(() => new Set(heights()).size === 1, null, { timeout: 1500 })
  await page.evaluate(() => tone.stop())
  await pick('vex')
  await page.waitForTimeout(150)
  assert.deepEqual(await page.evaluate(() => heights()), idle, 'stop clears the display')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await pick('rusty')
  await page.waitForFunction(() => media.some((el) => el.currentTime > 0.3))
  assert.deepEqual(await page.evaluate(() => heights()), idle, 'reduced motion stays still')
  await page.close()
}
