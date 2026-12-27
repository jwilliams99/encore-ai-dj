import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DJS } from '../src/js/djs.js'
import { SCENES } from '../src/js/scenes.js'
import { STORY_STEPS, storyStep } from '../src/js/story.js'
import { INVITE_NAME_MAX, VIBES, cleanName, inviteText } from '../src/js/invite.js'

const home = readFileSync(new URL('../src/pages/home.html', import.meta.url), 'utf8')
const layout = readFileSync(new URL('../src/layout.html', import.meta.url), 'utf8')

test('the headline changes scene, with words short enough for the layout', () => {
  assert.ok(SCENES.length >= 4)
  assert.equal(SCENES[0].word, 'room', 'it starts on the static headline')
  for (const scene of SCENES) {
    assert.ok(scene.word.length <= 10, `${scene.word} fits`)
    assert.equal(scene.colours.length, 3)
  }
  // Screen readers get one steady sentence; the changing word is decorative.
  assert.match(home, /<span class="visually-hidden">Every room has a soundtrack\.<\/span>/)
  assert.match(
    home,
    /<span aria-hidden="true"\s*>Every <span class="scene-word" data-scene-word>room<\/span>/,
  )
})

test('the story has one step per hour of the night, in order', () => {
  assert.deepEqual(
    STORY_STEPS.map((step) => step.time),
    ['7 pm', '9 pm', '11 pm', '1 am'],
  )
  for (const [index, step] of STORY_STEPS.entries()) {
    assert.ok(home.includes(`data-story-step="${index}"`), `${step.time} is on the page`)
  }
})

test('scrolling maps to the right story step, clamped at both ends', () => {
  assert.equal(storyStep(-0.5), 0)
  assert.equal(storyStep(0), 0)
  assert.equal(storyStep(0.3), 1)
  assert.equal(storyStep(0.6), 2)
  assert.equal(storyStep(0.99), 3)
  assert.equal(storyStep(1.7), 3)
})

test('invite names are tidied and kept short, with a friendly default', () => {
  assert.equal(cleanName('   '), 'Our night')
  assert.equal(cleanName("  Mia's   30th \n party "), "Mia's 30th party")
  assert.equal(cleanName('x'.repeat(200)).length, INVITE_NAME_MAX)
})

test('the invite text names the night, the DJ and the vibe', () => {
  const text = inviteText({ name: "Mia's 30th", dj: DJS[2], vibe: VIBES[0] })
  assert.ok(text.includes("Mia's 30th"))
  assert.ok(text.includes(DJS[2].name))
  assert.ok(text.includes(VIBES[0].label))
  assert.doesNotMatch(text, /https?:/, 'the invite carries no links')
})

test('the header invites people to make an invite, and nothing links to the app', () => {
  assert.match(layout, /href="\/#invite"/)
  assert.ok(home.includes('id="invite"'))
  assert.doesNotMatch(home + layout, /app\.hitsbyencore\.com/)
})
