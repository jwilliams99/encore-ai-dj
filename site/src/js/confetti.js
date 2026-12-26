// A one-off burst of confetti in the DJ's colours, drawn on a full-screen
// canvas that removes itself when the last piece has fallen.

const PIECES = 140
const GRAVITY = 0.32
const DRAG = 0.985

export function burst(origin, colours) {
  const canvas = document.createElement('canvas')
  canvas.className = 'confetti'
  canvas.setAttribute('aria-hidden', 'true')
  document.body.append(canvas)
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = window.innerWidth * ratio
  canvas.height = window.innerHeight * ratio
  const context = canvas.getContext('2d')
  context.scale(ratio, ratio)

  const box = origin.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const pieces = Array.from({ length: PIECES }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9
    const speed = 9 + Math.random() * 11
    return {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 6 + Math.random() * 7,
      spin: Math.random() * Math.PI,
      turn: (Math.random() - 0.5) * 0.3,
      colour: colours[Math.floor(Math.random() * colours.length)],
    }
  })

  const frame = () => {
    context.clearRect(0, 0, window.innerWidth, window.innerHeight)
    let alive = 0
    for (const piece of pieces) {
      piece.vx *= DRAG
      piece.vy = piece.vy * DRAG + GRAVITY
      piece.x += piece.vx
      piece.y += piece.vy
      piece.spin += piece.turn
      if (piece.y > window.innerHeight + 20) continue
      alive += 1
      context.save()
      context.translate(piece.x, piece.y)
      context.rotate(piece.spin)
      context.fillStyle = piece.colour
      context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2)
      context.restore()
    }
    if (alive) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}
