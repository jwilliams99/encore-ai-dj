// "A night in Encore": the scroll story. The phone stays put while the night
// moves from dusk to the small hours; each step shows one part of Encore.
export const STORY_STEPS = [
  { time: '7 pm', title: 'Make a room' },
  { time: '9 pm', title: 'Shape the sound together' },
  { time: '11 pm', title: 'The DJ keeps it flowing' },
  { time: '1 am', title: 'Wind it down' },
]

// Scroll progress through the story (0 to 1) as a step index.
export const storyStep = (progress, steps = STORY_STEPS.length) =>
  Math.min(steps - 1, Math.max(0, Math.floor(progress * steps)))

// Drives the story section: --story (0 to 1) shades the sky, and data-step
// picks the phone screen and the highlighted text. Pinning is CSS (sticky).
export function mountStory(section) {
  const steps = [...section.querySelectorAll('[data-story-step]')]
  let frame = 0
  let current = -1

  const update = () => {
    frame = 0
    const box = section.getBoundingClientRect()
    const travel = box.height - window.innerHeight
    const progress = travel > 0 ? Math.min(1, Math.max(0, -box.top / travel)) : 0
    section.style.setProperty('--story', progress.toFixed(3))
    const step = storyStep(progress)
    if (step === current) return
    current = step
    section.dataset.step = String(step)
    for (const item of steps)
      item.classList.toggle('is-active', Number(item.dataset.storyStep) === step)
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }

  section.classList.add('story-live')
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  update()
}
