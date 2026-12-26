// The marketing site's interactions. Everything here is an enhancement: the
// pages read and work without it, and reduced motion keeps things still.
import { DJS, djById } from './djs.js'
import { createGlow } from './glow.js'
import { magnetic, reducedMotion, reveal, tilt } from './motion.js'
import { mountParty } from './party-view.js'
import { createSound } from './sound.js'

const TYPE_MS = 22
const still = reducedMotion()
const root = document.documentElement
root.classList.add('js')

let dj = DJS[0]
const sound = createSound()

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

const records = [...document.querySelectorAll('.dj-record')]
const choose = (next) => {
  dj = next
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
      const line = next.lines[Math.floor(Math.random() * next.lines.length)]
      typeOut(record.querySelector('[data-dj-line]'), `“${line}”`)
    }
  }
}
for (const record of records) {
  record
    .querySelector('[data-dj-pick]')
    .addEventListener('click', () => choose(djById(record.dataset.dj)))
}
root.dataset.dj = dj.id
records.find((record) => record.dataset.dj === dj.id)?.classList.add('is-chosen')

magnetic('.button, .chip')
tilt('.feature, .dj-record')
reveal('.feature, .steps > div, .dj-record')
