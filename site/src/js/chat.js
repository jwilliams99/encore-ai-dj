// The page's two example chats.
// - mountPartyChat: "A DJ that talks". The room's chat plays out once it
//   scrolls into view, voiced by the chosen DJ. Suggested songs can be added
//   with their + button, and the DJ answers, as in the app.
// - mountQuietChat: "Or a quiet night for two". Ella, Kai and Velvet's
//   messages scroll up the photo one at a time, then fade away.
// Both replay from the round button in their bottom-right corner. With
// reduced motion each shows its whole conversation at once.
import {
  ADD_REPLY_MS,
  AFTER_MESSAGE_MS,
  DJ_TYPING_MS,
  GUEST_PAUSE_MS,
  MESSAGE_FADE_MS,
  MESSAGE_FIRST_MS,
  MESSAGE_GAP_MS,
  MESSAGE_LINGER_MS,
  TRACKS,
  addReply,
  partyChat,
} from './conversations.js'

const VISIBLE_SHARE = 0.4
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}
const thumb = (slug) => {
  const img = el('img', 'cover chat-cover')
  img.src = TRACKS[slug].cover
  img.alt = ''
  img.width = 64
  img.height = 64
  return img
}

// Plays `run` once the element is well into view.
const whenSeen = (element, run) =>
  new IntersectionObserver(
    (entries, observer) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        run()
      }
    },
    { threshold: VISIBLE_SHARE },
  ).observe(element)

export function mountPartyChat(root, { currentDj, currentAccent, still }) {
  const log = root.querySelector('[data-chat]')
  const typing = root.querySelector('[data-typing]')
  const replay = root.querySelector('button.replay')
  let run = 0
  // The DJ voicing this run of the conversation, and their accent, kept for
  // the whole run.
  let voice = currentDj()
  let accent = currentAccent()

  function render(message) {
    const item = el('li', 'line')
    if (message.system) {
      item.classList.add('system')
      item.textContent = message.system
    } else if (message.cover) {
      const track = TRACKS[message.cover]
      item.classList.add('cover-pick')
      const text = el('div')
      text.append(
        el('b', '', 'DJ Cover Pick'),
        el('span', '', `“${track.title}”, covered by ${track.artist}`),
        el('small', '', `Original by ${track.original}`),
      )
      item.append(thumb(message.cover), text)
    } else {
      item.classList.add(message.dj ? 'from-dj' : 'from-guest')
      item.append(el('b', '', message.dj ? voice.name : message.who), el('span', '', message.text))
      if (message.songs) {
        const list = el('ul', 'song-list')
        for (const slug of message.songs) {
          const { title, artist } = TRACKS[slug]
          const row = el('li')
          const add = el('button', 'add', '+')
          add.setAttribute('aria-label', `Add “${title}” by ${artist}`)
          add.addEventListener('click', () => added(add, title))
          row.append(thumb(slug), el('span', '', `“${title}” – ${artist}`), add)
          list.append(row)
        }
        item.append(list)
      }
    }
    log.append(item)
    log.scrollTop = log.scrollHeight
  }

  async function play() {
    const mine = ++run
    voice = currentDj()
    accent = currentAccent()
    log.replaceChildren()
    replay.hidden = true
    for (const message of partyChat(voice, accent)) {
      if (still) {
        render(message)
        continue
      }
      const fromDj = message.dj || message.cover
      if (fromDj) {
        typing.hidden = false
        await wait(DJ_TYPING_MS)
      } else await wait(GUEST_PAUSE_MS)
      if (mine !== run) return
      typing.hidden = true
      render(message)
      await wait(AFTER_MESSAGE_MS)
    }
    if (mine === run) replay.hidden = false
  }

  async function added(button, title) {
    button.disabled = true
    button.textContent = '✓'
    render({ system: `You added “${title}” to Coming up` })
    if (!still) {
      typing.hidden = false
      await wait(ADD_REPLY_MS)
      typing.hidden = true
    }
    render({ dj: true, text: addReply(accent, title) })
  }

  replay.addEventListener('click', play)
  whenSeen(log, play)
}

export function mountQuietChat(root, { still }) {
  const list = root.querySelector('[data-bubbles]')
  const bubbles = [...list.children]
  const replay = root.querySelector('button.replay')
  let run = 0

  async function show() {
    const mine = ++run
    replay.hidden = true
    list.classList.remove('gone')
    for (const bubble of bubbles) bubble.classList.remove('shown')
    if (still) {
      for (const bubble of bubbles) bubble.classList.add('shown')
      replay.hidden = false
      return
    }
    for (const [i, bubble] of bubbles.entries()) {
      await wait(i === 0 ? MESSAGE_FIRST_MS : MESSAGE_GAP_MS)
      if (mine !== run) return
      bubble.classList.add('shown')
    }
    await wait(MESSAGE_LINGER_MS)
    if (mine !== run) return
    list.classList.add('gone')
    await wait(MESSAGE_FADE_MS)
    if (mine === run) replay.hidden = false
  }

  replay.addEventListener('click', show)
  whenSeen(root, show)
}
