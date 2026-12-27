// The marketing site's interactions. Everything here is an enhancement: the
// pages read and work without it, and reduced motion keeps things still.
import { AUDIO } from './audio-manifest.js'
import { burst } from './confetti.js'
import { DJS, djById } from './djs.js'
import { createGlow } from './glow.js'
import { magnetic, reducedMotion, reveal, tilt } from './motion.js'
import { mountInvite } from './invite.js'
import { mountParty } from './party-view.js'
import { SCENES } from './scenes.js'
import { createSound } from './sound.js'
import { mountStory } from './story.js'

const TYPE_MS = 22
const SCENE_HOLD_MS = 2600
const SCENE_TYPE_MS = 70
const still = reducedMotion()
const root = document.documentElement
root.classList.add('js')

let dj = DJS[0]
// Once a visitor picks a DJ, the headline's scenes stop recolouring the glow.
let pickedDj = false
const sound = createSound({ tracks: AUDIO.tracks })

const canvas = document.querySelector('[data-glow]')
const glow = canvas ? createGlow(canvas, { level: () => sound.level(), still }) : null
glow?.setColours(dj.colours)

const card = document.querySelector('[data-party]')
const party = card ? mountParty(card, { dj, still }) : null

// "Turn it up": the synthesised beat, only ever started by a tap.
const soundButtons = [...document.querySelectorAll('[data-sound]')]
const syncSound = () => {
  const playing = sound.playing()
  root.classList.toggle('is-playing', playing)
  for (const button of soundButtons) {
    button.hidden = false
    button.setAttribute('aria-pressed', String(playing))
    const label = playing ? button.dataset.soundStop : button.dataset.soundStart
    button.querySelector('[data-sound-label]').textContent = label.replace('{dj}', dj.name)
  }
}
for (const button of soundButtons) {
  button.addEventListener('click', async () => {
    if (sound.playing()) sound.stop()
    else await sound.start(dj)
    syncSound()
  })
}
syncSound()

// Types a DJ's line out, a letter at a time.
let typing = 0
const typeOut = (node, text) => {
  clearInterval(typing)
  if (still) {
    node.textContent = text
    return
  }
  let shown = 0
  node.textContent = ''
  typing = setInterval(() => {
    shown += 1
    node.textContent = text.slice(0, shown)
    if (shown >= text.length) clearInterval(typing)
  }, TYPE_MS)
}

let invite = null
// The line each DJ's card is showing, so "Hear" plays the same words.
const shownLine = {}
const records = [...document.querySelectorAll('.dj-record')]
const choose = (next) => {
  dj = next
  pickedDj = true
  invite?.setDj(next)
  root.dataset.dj = next.id
  glow?.setColours(next.colours)
  sound.setDj(next)
  party?.setDj(next)
  syncSound()
  for (const record of records) {
    const chosen = record.dataset.dj === next.id
    record.classList.toggle('is-chosen', chosen)
    record.querySelector('[data-dj-pick]').setAttribute('aria-pressed', String(chosen))
    if (chosen) {
      const index = Math.floor(Math.random() * next.lines.length)
      shownLine[next.id] = index
      typeOut(record.querySelector('[data-dj-line]'), `“${next.lines[index]}”`)
      // With the music on, the DJ says it out loud too.
      if (sound.playing()) sound.say(AUDIO.voices[next.id]?.[index])
    }
  }
}
for (const record of records) {
  const id = record.dataset.dj
  record.querySelector('[data-dj-pick]').addEventListener('click', () => choose(djById(id)))
  // "Hear Roxy": only once their voice lines have been generated.
  const hear = record.querySelector('[data-dj-hear]')
  if (hear && AUDIO.voices[id]?.some(Boolean)) {
    hear.hidden = false
    hear.addEventListener('click', () => {
      const lines = AUDIO.voices[id]
      sound.say(lines[shownLine[id] ?? 0] ?? lines.find(Boolean))
    })
  }
}
root.dataset.dj = dj.id
records.find((record) => record.dataset.dj === dj.id)?.classList.add('is-chosen')

// "Every ___ has a soundtrack": the word is typed out, held, then swapped.
const sceneWord = document.querySelector('[data-scene-word]')
if (sceneWord && !still) {
  let scene = 0
  const typeWord = (word, done) => {
    let shown = sceneWord.textContent.length
    const erase = setInterval(() => {
      shown -= 1
      sceneWord.textContent = sceneWord.textContent.slice(0, shown)
      if (shown > 0) return
      clearInterval(erase)
      let typed = 0
      const write = setInterval(() => {
        typed += 1
        sceneWord.textContent = word.slice(0, typed)
        if (typed >= word.length) {
          clearInterval(write)
          done()
        }
      }, SCENE_TYPE_MS)
    }, SCENE_TYPE_MS / 2)
  }
  const nextScene = () => {
    if (document.hidden) return setTimeout(nextScene, SCENE_HOLD_MS)
    scene = (scene + 1) % SCENES.length
    if (!pickedDj) glow?.setColours(SCENES[scene].colours)
    typeWord(SCENES[scene].word, () => setTimeout(nextScene, SCENE_HOLD_MS))
  }
  setTimeout(nextScene, SCENE_HOLD_MS)
}

// The scroll story pins on larger screens; phones and reduced motion read it
// as a plain list.
const story = document.querySelector('[data-story]')
if (story && !still && window.matchMedia('(min-width: 701px)').matches) mountStory(story)

// The finale: the invite maker, a record drop and a burst of confetti.
const finale = document.querySelector('[data-invite]')
if (finale) {
  const celebrate = (origin, chosen = dj) => {
    if (!still) burst(origin, chosen.colours)
  }
  invite = mountInvite(finale, { initialDj: dj, onDownload: celebrate })
  if (!still) {
    const record = finale.querySelector('.finale-record')
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        finale.classList.add('is-dropped')
        setTimeout(() => celebrate(record), 650)
        observer.disconnect()
      },
      { threshold: 0.45 },
    )
    observer.observe(finale)
  }
}

// The header frosts over once the page has scrolled.
const header = document.querySelector('.site-header')
const frost = () => header?.classList.toggle('is-frosted', window.scrollY > 24)
window.addEventListener('scroll', frost, { passive: true })
frost()

magnetic('.button, .chip')
tilt('.bento-tile, .dj-record')
reveal('.bento-tile, .dj-record, .finale-copy')
