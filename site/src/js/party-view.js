// Draws the demo room from party.js into the hero's room card, and lets the
// visitor join in: add a song, vote, react, or pause the demo. The static
// markup stays in place for anyone without JavaScript.
import { createParty } from './party.js'
import { floatReaction } from './motion.js'

const TICK_MS = 1600

const element = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

// Reorders keyed children, animating each from where it was (FLIP).
function renderList(list, items, key, build, still) {
  const before = new Map()
  for (const child of list.children) before.set(child.dataset.key, child.getBoundingClientRect())
  const existing = new Map([...list.children].map((child) => [child.dataset.key, child]))
  const next = items.map((item) => {
    const id = String(key(item))
    const node = build(item, existing.get(id))
    node.dataset.key = id
    if (!existing.has(id)) node.classList.add('is-new')
    return node
  })
  list.replaceChildren(...next)
  if (still) return
  for (const node of next) {
    const old = before.get(node.dataset.key)
    if (!old) continue
    const now = node.getBoundingClientRect()
    const dy = old.top - now.top
    if (!dy) continue
    node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
      duration: 420,
      easing: 'cubic-bezier(.2,.8,.2,1)',
    })
  }
}

export function mountParty(card, { dj, still = false, onSong = () => {} }) {
  const party = createParty({ dj })
  const $ = (name) => card.querySelector(`[data-party-${name}]`)
  const title = $('title')
  const artist = $('artist')
  const art = $('art')
  const progress = $('progress')
  const queue = $('queue')
  const chat = $('chat')
  const guests = $('guests')
  const actions = $('actions')
  const pauseButton = $('pause')
  let timer = null
  let lastSong = null

  const album = (node, hue) => {
    node.classList.add('album', 'album-hue')
    node.style.setProperty('--hue', hue)
  }

  const render = () => {
    const state = party.state()
    if (state.nowPlaying.id !== lastSong) {
      lastSong = state.nowPlaying.id
      title.textContent = state.nowPlaying.title
      artist.textContent = state.nowPlaying.artist
      art.className = ''
      album(art, state.nowPlaying.hue)
      onSong(state.nowPlaying)
    }
    progress.style.setProperty('--progress', state.progress.toFixed(3))

    renderList(
      queue,
      state.queue,
      (song) => song.id,
      (song, node) => {
        const item = node ?? element('li')
        if (!node) {
          const swatch = element('span')
          album(swatch, song.hue)
          const text = element('span', 'song')
          text.append(element('strong', '', song.title), element('small', '', ''))
          const vote = element('button', 'vote')
          vote.type = 'button'
          vote.addEventListener('click', () => {
            party.vote(song.id)
            floatReaction(vote, '💜')
            render()
          })
          item.append(swatch, text, vote)
        }
        item.classList.toggle('is-mine', song.mine)
        item.querySelector('small').textContent = song.by ? `added by ${song.by}` : song.artist
        const vote = item.querySelector('.vote')
        vote.textContent = `▲ ${song.votes}`
        vote.setAttribute('aria-label', `Vote for ${song.title}, ${song.votes} votes`)
        return item
      },
      still,
    )

    renderList(
      chat,
      state.chat,
      (line) => line.id,
      (line, node) => {
        if (node) return node
        const item = element('li', line.dj ? 'is-dj' : line.joined ? 'is-joined' : '')
        item.append(element('strong', '', line.who), element('span', '', ` ${line.text}`))
        return item
      },
      still,
    )

    renderList(
      guests,
      state.guests,
      (guest) => guest.name,
      (guest, node) => {
        if (node) return node
        const item = element('li', 'avatar', guest.name[0])
        item.title = guest.name
        item.style.setProperty('--hue', guest.hue)
        return item
      },
      still,
    )
    guests.setAttribute('aria-label', `${state.guests.length} people in the room`)
  }

  const play = () => {
    if (timer || still) return
    timer = setInterval(() => {
      party.tick()
      render()
    }, TICK_MS)
    pauseButton.setAttribute('aria-pressed', 'false')
    pauseButton.textContent = 'Pause'
    card.classList.remove('is-paused')
  }
  const pause = () => {
    clearInterval(timer)
    timer = null
    pauseButton.setAttribute('aria-pressed', 'true')
    pauseButton.textContent = 'Play'
    card.classList.add('is-paused')
  }

  $('add').addEventListener('click', (event) => {
    const song = party.addSong()
    if (song) floatReaction(event.currentTarget, '🎶')
    render()
  })
  for (const button of card.querySelectorAll('[data-react]')) {
    button.addEventListener('click', () => {
      for (let i = 0; i < 3; i++)
        setTimeout(() => floatReaction(button, button.dataset.react), i * 90)
    })
  }
  pauseButton.addEventListener('click', () => (timer ? pause() : play()))
  if (still) pauseButton.hidden = true

  // The first render replaces the static markup with the live room.
  card.classList.add('is-live')
  actions.hidden = false
  render()
  play()

  // A guest's reaction now and then, so the room feels busy.
  if (!still) {
    setInterval(() => {
      if (timer && !document.hidden)
        floatReaction(art, ['🔥', '💜', '🙌', '🕺'][Math.floor(Math.random() * 4)])
    }, 3800)
  }

  return {
    setDj(next) {
      party.setDj(next)
      render()
    },
  }
}
