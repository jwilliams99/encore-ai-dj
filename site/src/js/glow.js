// Soft blobs of the DJ's colours drifting behind the hero. They breathe
// slowly on their own and swell with the music when it is on.

const BLOBS = 3

const hexToRgb = (hex) => {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function createGlow(canvas, { level = () => 0, still = false } = {}) {
  const context = canvas.getContext('2d')
  if (!context) return { setColours() {}, stop() {} }
  let colours = []
  let target = []
  let frame = 0
  let visible = true
  let width = 0
  let height = 0

  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
  }

  const draw = (time) => {
    const loud = level()
    document.documentElement.style.setProperty('--beat', loud.toFixed(3))
    // Ease towards the new DJ's colours rather than jumping.
    colours = colours.map((c, i) => c.map((v, j) => v + (target[i][j] - v) * 0.04))
    context.clearRect(0, 0, width, height)
    context.globalCompositeOperation = 'lighter'
    for (let i = 0; i < BLOBS; i++) {
      const t = time / 1000
      const x = width * (0.5 + 0.32 * Math.sin(t * 0.21 + i * 2.1))
      const y = height * (0.5 + 0.28 * Math.cos(t * 0.17 + i * 1.7))
      const breathe = 0.92 + 0.08 * Math.sin(t * 0.8 + i)
      const radius = Math.max(width, height) * 0.42 * breathe * (1 + loud * 0.35)
      const [r, g, b] = colours[i]
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
      gradient.addColorStop(0, `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${0.42 + loud * 0.3})`)
      gradient.addColorStop(1, `rgba(${r | 0}, ${g | 0}, ${b | 0}, 0)`)
      context.fillStyle = gradient
      context.fillRect(0, 0, width, height)
    }
  }

  const loop = (time) => {
    draw(time)
    frame = visible && !still ? requestAnimationFrame(loop) : 0
  }
  const resume = () => {
    if (!frame && visible && !still) frame = requestAnimationFrame(loop)
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && !document.hidden
    resume()
  })
  observer.observe(canvas)
  document.addEventListener('visibilitychange', () => {
    visible = !document.hidden
    resume()
  })
  window.addEventListener('resize', () => {
    resize()
    if (still) draw(0)
  })
  resize()

  return {
    setColours(hexes) {
      target = hexes.slice(0, BLOBS).map(hexToRgb)
      if (!colours.length) colours = target.map((c) => [...c])
      if (still) {
        colours = target.map((c) => [...c])
        draw(0)
      } else resume()
    },
    stop() {
      cancelAnimationFrame(frame)
      observer.disconnect()
    },
  }
}
