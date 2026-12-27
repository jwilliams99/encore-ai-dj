// "Make your invite": a visitor names their night, picks a DJ and a vibe, and
// gets an invite card drawn in the browser to download or share. Nothing is
// sent anywhere and the invite carries no links.
import { DJS, djById } from './djs.js'

export const INVITE_NAME_MAX = 40
const DEFAULT_NAME = 'Our night'

export const VIBES = [
  { id: 'kitchen', label: 'Kitchen disco', emoji: '🪩' },
  { id: 'rooftop', label: 'Rooftop sunset', emoji: '🌇' },
  { id: 'road', label: 'Road trip', emoji: '🚗' },
  { id: 'cosy', label: 'Cosy night in', emoji: '🕯️' },
  { id: 'party', label: 'House party', emoji: '🎉' },
]

export const vibeById = (id) => VIBES.find((vibe) => vibe.id === id) ?? VIBES[0]

export const cleanName = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, INVITE_NAME_MAX) || DEFAULT_NAME

export const inviteText = ({ name, dj, vibe }) =>
  `You're invited to ${cleanName(name)}. ${vibe.emoji} ${vibe.label}, with ${dj.name} on the decks. Bring your requests. Made with Encore.`

// Wraps text onto lines no wider than maxWidth.
function wrap(context, text, maxWidth) {
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (context.measureText(next).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

// Draws the invite at 1080 by 1350 (a portrait social post).
export function drawInvite(canvas, { name, dj, vibe }) {
  const width = 1080
  const height = 1350
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const [a, b, c] = dj.colours

  const sky = context.createLinearGradient(0, 0, width, height)
  sky.addColorStop(0, '#1c1029')
  sky.addColorStop(1, '#2b1a3d')
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  for (const [x, y, r, colour] of [
    [200, 260, 520, a],
    [900, 420, 460, c],
    [560, 1150, 560, b],
  ]) {
    const glow = context.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, `${colour}bb`)
    glow.addColorStop(1, `${colour}00`)
    context.fillStyle = glow
    context.fillRect(0, 0, width, height)
  }

  // A record with the DJ's label.
  context.save()
  context.translate(width / 2, 430)
  context.fillStyle = '#111'
  context.beginPath()
  context.arc(0, 0, 230, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = '#ffffff14'
  context.lineWidth = 2
  for (let r = 110; r < 225; r += 9) {
    context.beginPath()
    context.arc(0, 0, r, 0, Math.PI * 2)
    context.stroke()
  }
  const label = context.createConicGradient(0, 0, 0)
  label.addColorStop(0, a)
  label.addColorStop(0.5, b)
  label.addColorStop(1, a)
  context.fillStyle = label
  context.beginPath()
  context.arc(0, 0, 82, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#1c1029'
  context.beginPath()
  context.arc(0, 0, 9, 0, Math.PI * 2)
  context.fill()
  context.restore()

  context.textAlign = 'center'
  context.fillStyle = '#fff8ee'
  context.font = '700 34px Figtree, Arial, sans-serif'
  context.fillText("YOU'RE INVITED", width / 2, 760)
  context.font = '800 96px Fraunces, Georgia, serif'
  const lines = wrap(context, cleanName(name), width - 160).slice(0, 2)
  lines.forEach((line, i) => context.fillText(line, width / 2, 880 + i * 104))
  const after = 880 + lines.length * 104
  context.font = '600 44px Figtree, Arial, sans-serif'
  context.fillStyle = b
  context.fillText(`${vibe.emoji}  ${vibe.label}`, width / 2, after + 40)
  context.fillStyle = '#fff8eecc'
  context.font = '500 38px Figtree, Arial, sans-serif'
  context.fillText(`${dj.name} on the decks · bring your requests`, width / 2, after + 110)
  context.font = '800 40px Figtree, Arial, sans-serif'
  context.fillStyle = '#fff8ee99'
  context.fillText('encore', width / 2, height - 70)
}

// Wires the invite form in the finale: live preview, download and share.
export function mountInvite(section, { onDownload = () => {}, initialDj = DJS[0] } = {}) {
  const nameInput = section.querySelector('[data-invite-name]')
  const preview = {
    name: section.querySelector('[data-invite-preview-name]'),
    vibe: section.querySelector('[data-invite-preview-vibe]'),
    dj: section.querySelector('[data-invite-preview-dj]'),
  }
  const card = section.querySelector('[data-invite-card]')
  const status = section.querySelector('[data-invite-status]')
  let dj = initialDj
  let vibe = VIBES[0]

  const state = () => ({ name: nameInput.value, dj, vibe })
  const render = () => {
    preview.name.textContent = cleanName(nameInput.value)
    preview.vibe.textContent = `${vibe.emoji} ${vibe.label}`
    preview.dj.textContent = `${dj.name} on the decks`
    card.dataset.dj = dj.id
    for (const chip of section.querySelectorAll('[data-invite-dj]'))
      chip.setAttribute('aria-pressed', String(chip.dataset.inviteDj === dj.id))
    for (const chip of section.querySelectorAll('[data-invite-vibe]'))
      chip.setAttribute('aria-pressed', String(chip.dataset.inviteVibe === vibe.id))
  }

  nameInput.maxLength = INVITE_NAME_MAX
  nameInput.addEventListener('input', render)
  for (const chip of section.querySelectorAll('[data-invite-dj]')) {
    chip.addEventListener('click', () => {
      dj = djById(chip.dataset.inviteDj)
      render()
    })
  }
  for (const chip of section.querySelectorAll('[data-invite-vibe]')) {
    chip.addEventListener('click', () => {
      vibe = vibeById(chip.dataset.inviteVibe)
      render()
    })
  }
  // The form never submits: there is nowhere to send it.
  section.querySelector('form')?.addEventListener('submit', (event) => event.preventDefault())

  const toBlob = () =>
    new Promise((resolve) => {
      const canvas = document.createElement('canvas')
      drawInvite(canvas, state())
      canvas.toBlob(resolve, 'image/png')
    })
  const fileName = () =>
    `${
      cleanName(nameInput.value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'encore'
    }-invite.png`

  section.querySelector('[data-invite-download]').addEventListener('click', async (event) => {
    // currentTarget is cleared once the handler awaits, so keep the button.
    const button = event.currentTarget
    const blob = await toBlob()
    if (!blob) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = fileName()
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    status.textContent = 'Invite downloaded. Send it to your people.'
    onDownload(button, dj)
  })

  const share = section.querySelector('[data-invite-share]')
  if (navigator.canShare) {
    share.hidden = false
    share.addEventListener('click', async () => {
      const blob = await toBlob()
      const file = blob && new File([blob], fileName(), { type: 'image/png' })
      const data = { text: inviteText(state()), ...(file ? { files: [file] } : {}) }
      if (!navigator.canShare(data)) delete data.files
      try {
        await navigator.share(data)
        onDownload(share, dj)
      } catch {
        // The visitor closed the share sheet.
      }
    })
  }

  for (const hidden of section.querySelectorAll('[data-invite-controls]')) hidden.hidden = false
  render()
  return {
    setDj(next) {
      dj = next
      render()
    },
  }
}
