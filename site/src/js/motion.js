// Small physical touches: reactions that float up, buttons that lean towards
// the pointer, and cards that tilt under it. Pointer effects are for mice and
// trackpads only; reduced motion turns them all off.

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches

export function floatReaction(origin, emoji) {
  if (reducedMotion()) return
  const box = origin.getBoundingClientRect()
  const bubble = document.createElement('span')
  bubble.className = 'float-reaction'
  bubble.textContent = emoji
  bubble.setAttribute('aria-hidden', 'true')
  bubble.style.setProperty('--x', `${box.left + box.width / 2}px`)
  bubble.style.setProperty('--y', `${box.top}px`)
  bubble.style.setProperty('--drift', `${Math.round(Math.random() * 80 - 40)}px`)
  bubble.style.setProperty('--spin', `${Math.round(Math.random() * 40 - 20)}deg`)
  bubble.addEventListener('animationend', () => bubble.remove())
  document.body.append(bubble)
}

export function magnetic(selector, pull = 0.25, reach = 90) {
  if (reducedMotion() || !finePointer()) return
  for (const button of document.querySelectorAll(selector)) {
    button.classList.add('is-magnetic')
    button.addEventListener('pointermove', (event) => {
      const box = button.getBoundingClientRect()
      const dx = event.clientX - (box.left + box.width / 2)
      const dy = event.clientY - (box.top + box.height / 2)
      if (Math.hypot(dx, dy) > reach + box.width / 2) return
      button.style.setProperty('--mx', `${dx * pull}px`)
      button.style.setProperty('--my', `${dy * pull}px`)
    })
    button.addEventListener('pointerleave', () => {
      button.style.setProperty('--mx', '0px')
      button.style.setProperty('--my', '0px')
    })
  }
}

export function tilt(selector, maxDegrees = 8) {
  if (reducedMotion() || !finePointer()) return
  for (const card of document.querySelectorAll(selector)) {
    card.classList.add('is-tilting')
    card.addEventListener('pointermove', (event) => {
      const box = card.getBoundingClientRect()
      const x = (event.clientX - box.left) / box.width - 0.5
      const y = (event.clientY - box.top) / box.height - 0.5
      card.style.setProperty('--ry', `${(x * maxDegrees).toFixed(2)}deg`)
      card.style.setProperty('--rx', `${(-y * maxDegrees).toFixed(2)}deg`)
      card.style.setProperty('--shine-x', `${((x + 0.5) * 100).toFixed(1)}%`)
      card.style.setProperty('--shine-y', `${((y + 0.5) * 100).toFixed(1)}%`)
    })
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--rx', '0deg')
      card.style.setProperty('--ry', '0deg')
    })
  }
}

// Elements fade and rise into view the first time they scroll on screen.
export function reveal(selector) {
  const items = document.querySelectorAll(selector)
  if (reducedMotion()) return
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.add('is-revealed')
        observer.unobserve(entry.target)
      }
    },
    { threshold: 0.2 },
  )
  for (const item of items) {
    item.classList.add('will-reveal')
    observer.observe(item)
  }
}
