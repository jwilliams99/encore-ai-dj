// The marketing site's interactions. Everything here is an enhancement: the
// pages read and work without it, and reduced motion keeps things still.
import { AUDIO } from './audio-manifest.js'
import { burst } from './confetti.js'
import { DJS, djById, rotationAfter } from './djs.js'
import { createGlow } from './glow.js'
import { magnetic, reducedMotion, reveal, tilt } from './motion.js'
import { mountInvite } from './invite.js'
import { mountParty } from './party-view.js'
import { SCENES } from './scenes.js'
import { createSound } from './sound.js'
import { LOUDNESS } from './loudness.js'
import { SONG_CUES } from './cues.js'
import { SONG_TRIMS } from './trims.js'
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
// A run: the chosen DJ plays, then each other DJ in turn, then the music stops.
let upNext = []
const startRun = (first) => {
  upNext = rotationAfter(first.id)
}
const sound = createSound({
  tracks: AUDIO.songs,
  intros: AUDIO.intros,
  loudness: LOUDNESS,
  cues: SONG_CUES,
  trims: SONG_TRIMS,
  onSongEnd: () => {
    const next = upNext.shift()
    if (next) choose(next, { rotating: true })
    else sound.stop()
    syncSound()
  },
})

const canvas = document.querySelector('[data-glow]')
const glow = canvas ? createGlow(canvas, { level: () => sound.level(), still }) : null
glow?.setColours(dj.colours)

const card = document.querySelector('[data-party]')
const party = card ? mountParty(card, { dj, still }) : null

// "Turn it up": the DJ announces their song, then it plays. Only ever
// started by a tap.
const soundButtons = [...document.querySelectorAll('[data-sound]')]
const hearButtons = [...document.querySelectorAll('[data-dj-hear]')]
const syncSound = () => {
  const playing = sound.playing()
  root.classList.toggle('is-playing', playing)
  for (const button of soundButtons) {
    button.hidden = false
    button.setAttribute('aria-pressed', String(playing))
    const label = playing ? button.dataset.soundStop : button.dataset.soundStart
    button.querySelector('[data-sound-label]').textContent = label.replace('{dj}', dj.name)
  }
  // The playing DJ's own Hear button becomes their stop button.
  for (const hear of hearButtons) {
    const live = playing && hear.closest('.dj-record').dataset.dj === dj.id
    hear.dataset.hearStart ??= hear.textContent.trim()
    hear.textContent = live ? hear.dataset.hearStop : hear.dataset.hearStart
    hear.setAttribute('aria-pressed', String(live))
  }
}
for (const button of soundButtons) {
  button.addEventListener('click', async () => {
    if (sound.playing()) sound.stop()
    else {
      startRun(dj)
      await sound.start(dj)
    }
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
const records = [...document.querySelectorAll('.dj-record')]
// A visitor's pick while the music plays starts a new run from that DJ; the
// rotation's own hand-overs carry the run on.
const choose = (next, { rotating = false } = {}) => {
  if (!rotating && sound.playing()) startRun(next)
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
      // With the music on, sound.setDj has them announce their song.
      typeOut(record.querySelector('[data-dj-line]'), `“${next.lines[0]}”`)
    }
  }
}
for (const record of records) {
  const id = record.dataset.dj
  record.querySelector('[data-dj-pick]').addEventListener('click', () => choose(djById(id)))
  // "Hear Rusty": picks them and starts a run from them. While Rusty is on,
  // the same button stops the music.
  const hear = record.querySelector('[data-dj-hear]')
  if (hear && AUDIO.intros[id]) {
    hear.hidden = false
    hear.addEventListener('click', async () => {
      const next = djById(id)
      if (sound.playing() && next.id === dj.id) sound.stop()
      else if (sound.playing()) choose(next)
      else {
        choose(next)
        startRun(next)
        await sound.start(next)
      }
      syncSound()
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
