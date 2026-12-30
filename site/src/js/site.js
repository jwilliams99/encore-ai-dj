// The marketing site's interactions. Everything here is an enhancement: the
// pages read and work without it, and reduced motion keeps things still.
import { DEFAULT_ACCENT, accentById } from './accents.js'
import { AUDIO } from './audio-manifest.js'
import { mountPartyChat, mountQuietChat } from './chat.js'
import { SONG_CUES } from './cues.js'
import { DJS, DJ_ROTATE_EVERY_MS, djById, nextDj } from './djs.js'
import { LOUDNESS } from './loudness.js'
import { pickAction } from './picker.js'
import { SCENES, SCENE_EVERY_MS, SCENE_LINE_FADE_MS, nextScene } from './scenes.js'
import { createSound } from './sound.js'
import { inAccent, pageLang } from './spelling.js'
import { SONG_TRIMS } from './trims.js'

const DJ_SWAP_MS = 350
const root = document.documentElement
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
root.classList.add('js')
const all = (selector) => document.querySelectorAll(selector)

let dj = DJS[0]
// The DJs' accent, chosen with the flags at the top of the page.
let accent = DEFAULT_ACCENT
// The play button that is playing, if any.
let playing = null

const bars = all('.eq i')
const drawSpectrum = (levels) => {
  bars.forEach((bar, i) => {
    bar.style.height = `${15 + (85 * levels[i]) / 255}%`
  })
}
const reset = () => {
  for (const button of all('[data-play]')) button.setAttribute('aria-pressed', 'false')
  for (const bar of bars) bar.style.height = ''
  playing = null
}
const sound = createSound({
  tracks: AUDIO.songs,
  intros: AUDIO.intros,
  loudness: LOUDNESS,
  cues: SONG_CUES,
  trims: SONG_TRIMS,
  onSpectrum: still || !bars.length ? undefined : drawSpectrum,
  // The song finished: buttons go back from "Stop playing".
  onSongEnd: reset,
})
const stop = () => {
  sound.stop()
  reset()
}

// Shows the DJ everywhere the page names them, with their lines in the chosen
// accent.
function showDj() {
  root.dataset.dj = dj.id
  const text = {
    name: dj.name,
    first: dj.name.split(' ')[0],
    genre: dj.genre,
    tagline: dj.tagline,
    said: dj.said[accent],
    song: dj.song.title,
  }
  for (const [key, value] of Object.entries(text))
    for (const node of all(`[data-dj-${key}]`)) node.textContent = value
  for (const img of all('[data-dj-cover]')) img.src = dj.song.cover
  for (const img of all('[data-dj-portrait]')) {
    img.src = dj.portrait
    img.alt = `Illustrated portrait of ${dj.name}, an AI DJ made for this page`
  }
  for (const button of all('button[data-dj]'))
    button.setAttribute('aria-pressed', String(button.dataset.dj === dj.id))
}

// Choosing another DJ stops whatever was playing.
function choose(next) {
  if (playing) stop()
  dj = next
  showDj()
}

// The page's own words in the chosen accent's spelling (spelling.js). Each
// marked text and alt text keeps its original, Australian, wording to start from.
const original = new WeakMap()
const fromOriginal = (node, current) => {
  if (!original.has(node)) original.set(node, current)
  return inAccent(original.get(node), accent)
}
function localisePage() {
  root.lang = pageLang(accent)
  for (const marked of all('[data-localise]')) {
    const walker = document.createTreeWalker(marked, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      node.nodeValue = fromOriginal(node, node.nodeValue)
    }
  }
  for (const img of all('[data-localise-alt]')) img.alt = fromOriginal(img, img.alt)
}

// The flags choose the DJs' accent and the page's spelling. Changing it stops
// whatever is playing, as choosing another DJ does. The party chat picks up
// the new accent when it next plays.
for (const button of all('button[data-accent]'))
  button.addEventListener('click', () => {
    if (playing) stop()
    accent = accentById(button.dataset.accent).id
    for (const flag of all('button[data-accent]'))
      flag.setAttribute('aria-pressed', String(flag.dataset.accent === accent))
    showDj()
    localisePage()
    showSceneLine()
  })

// The opening card moves to the next DJ every 3 seconds while it is on screen.
// It pauses while the pointer or keyboard focus is on it, waits while anything
// plays, stops for good once a visitor picks a DJ, and never runs with
// reduced motion.
const rotation = (() => {
  const card = document.querySelector('[data-rotator]')
  let timer = null
  let held = false
  let onScreen = true
  let done = still || !card
  const idle = () => !done && !held && onScreen && !playing && !document.hidden
  const schedule = () => {
    clearTimeout(timer)
    if (!done) timer = setTimeout(tick, DJ_ROTATE_EVERY_MS)
  }
  const tick = () => {
    if (!idle()) return schedule()
    card.classList.add('swap-out')
    setTimeout(() => {
      card.classList.remove('swap-out')
      if (!idle()) return schedule()
      choose(nextDj(dj.id))
      card.classList.add('swap-in')
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove('swap-in')))
      schedule()
    }, DJ_SWAP_MS)
  }
  if (!done) {
    const hold = () => (held = true)
    const release = () => {
      held = false
      schedule()
    }
    card.addEventListener('pointerenter', hold)
    card.addEventListener('pointerleave', release)
    card.addEventListener('focusin', hold)
    card.addEventListener('focusout', release)
    new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting)).observe(card)
    schedule()
  }
  return {
    stopForGood() {
      done = true
      clearTimeout(timer)
    },
  }
})()

// Tapping a DJ's name shows them and plays their intro, then their song,
// through the DJ card's "Hear" button (picker.js).
const hearPicked = document.querySelector('#djs [data-play="intro"]')
for (const button of all('button[data-dj]'))
  button.addEventListener('click', () => {
    const action = pickAction({ picked: button.dataset.dj, hearing: playing ? dj.id : null })
    rotation.stopForGood()
    choose(djById(button.dataset.dj))
    if (action === 'hear') hearPicked?.click()
  })

// "Hear" plays the DJ's intro and then their song; "Play the song" the song
// alone. A playing button reads "Stop playing" and stops it.
for (const button of all('[data-play]'))
  button.addEventListener('click', async () => {
    if (playing === button) return stop()
    stop()
    playing = button
    button.setAttribute('aria-pressed', 'true')
    const started = await sound.start(dj, { intro: button.dataset.play === 'intro', accent })
    if (started === false) reset()
  })

// The opening sentence keeps room for its longest scene line, so the headline
// box never changes height as the lines rotate. Measured again whenever the
// sentence's width changes (resizing, text size, fonts arriving).
const reserveSceneLineRoom = (line) => {
  const sentence = line.closest('p')
  let width = 0
  const measure = () => {
    const shown = line.textContent
    sentence.style.minHeight = ''
    const tallest = Math.max(
      ...SCENES.map((scene) => {
        line.textContent = inAccent(scene.line, accent)
        return sentence.getBoundingClientRect().height
      }),
    )
    line.textContent = shown
    sentence.style.minHeight = `${tallest}px`
  }
  new ResizeObserver(() => {
    if (sentence.clientWidth === width) return
    width = sentence.clientWidth
    measure()
  }).observe(sentence)
  // On phones the width stays put when the web fonts arrive, so measure again.
  document.fonts?.ready.then(measure)
}

// The opening photo crossfades to the next scene every 5 seconds, and the end
// of the opening sentence changes with it.
const sceneLine = document.querySelector('[data-scene-line]')
let shownScene = 0
const showSceneLine = () => {
  if (sceneLine) sceneLine.textContent = inAccent(SCENES[shownScene].line, accent)
}
;(() => {
  const slides = [...all('[data-scene]')]
  const line = sceneLine
  if (line) reserveSceneLineRoom(line)
  if (still || slides.length < 2 || !line) return
  let shown = 0
  setInterval(() => {
    if (document.hidden) return
    const next = nextScene(shown)
    slides[next].classList.add('on')
    slides[next].removeAttribute('aria-hidden')
    slides[shown].classList.remove('on')
    slides[shown].setAttribute('aria-hidden', 'true')
    shown = next
    shownScene = next
    line.classList.add('swap')
    setTimeout(() => {
      showSceneLine()
      line.classList.remove('swap')
    }, SCENE_LINE_FADE_MS)
  }, SCENE_EVERY_MS)
})()

const talkRoot = document.querySelector('[data-talk-chat]')
if (talkRoot) mountPartyChat(talkRoot, { currentDj: () => dj, currentAccent: () => accent, still })
const quietRoot = document.querySelector('[data-quiet-chat]')
if (quietRoot) mountQuietChat(quietRoot, { still })

choose(dj)
