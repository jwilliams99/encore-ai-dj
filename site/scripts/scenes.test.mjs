import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { SCENES, SCENE_EVERY_MS, nextScene } from '../src/js/scenes.js'
import { DJ_ROTATE_EVERY_MS } from '../src/js/djs.js'

const home = () => readFileSync(new URL('../src/pages/home.html', import.meta.url), 'utf8')
const asset = (path) => new URL(`../src${path}`, import.meta.url)

test('the opening photo shows friends, parties and couples, each with its own line', () => {
  assert.ok(SCENES.length >= 6)
  const lines = SCENES.map((scene) => scene.line)
  assert.equal(new Set(lines).size, lines.length, 'no line repeats as the photos rotate')
  assert.equal(new Set(SCENES.map((scene) => scene.image)).size, SCENES.length)
  for (const scene of SCENES) {
    assert.ok(scene.line && scene.alt, `${scene.image} has a line and alt text`)
    assert.ok(existsSync(asset(scene.image)), `${scene.image} is in the site`)
  }
  const couples = SCENES.filter((scene) => scene.couple).map((scene) => scene.who)
  assert.deepEqual(
    [...couples].sort(),
    ['man and woman', 'two men', 'two women'],
    'opposite-sex and same-sex couples (owner direction, 29 December 2026)',
  )
})

test('two couple photos never follow each other, even when the loop wraps', () => {
  for (const [i, scene] of SCENES.entries()) {
    const next = SCENES[nextScene(i)]
    assert.ok(!(scene.couple && next.couple), `${scene.image} is followed by ${next.image}`)
  }
  assert.equal(nextScene(SCENES.length - 1), 0)
})

test('the photos change every 5 seconds and the DJ card every 3 (owner direction, 29 December 2026)', () => {
  assert.equal(SCENE_EVERY_MS, 5000)
  assert.equal(DJ_ROTATE_EVERY_MS, 3000)
})

test('the page lists the scenes in order, opening on the first one and its line', () => {
  const html = home()
  const images = [...html.matchAll(/<img[^>]*data-scene[^>]*>/g)].map((m) => m[0])
  assert.deepEqual(
    images.map((tag) => tag.match(/src="([^"]+)"/)[1]),
    SCENES.map((scene) => scene.image),
  )
  assert.match(images[0], /class="on"/)
  for (const tag of images.slice(1)) assert.match(tag, /aria-hidden="true"/)
  assert.ok(html.includes(`data-scene-line>${SCENES[0].line}</`), 'the first line is in the page')
  assert.ok(html.replace(/\s+/g, ' ').includes('then keeps the music going, while you’re'))
})
