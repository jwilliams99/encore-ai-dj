// The opening photo rotates through these scenes every 5 seconds (owner
// direction, 29 December 2026), and the end of the opening sentence ("…while
// you’re …") changes with it, one line per scene. The three couples never
// follow each other, including when the loop wraps from the last to the first.
// The photos are AI-generated for this page; the people are not real.
export const SCENE_EVERY_MS = 5000
export const SCENE_LINE_FADE_MS = 300

export const SCENES = [
  {
    image: '/assets/scenes/friends.jpg',
    line: 'hanging out with old friends',
    alt: 'Four friends laughing on a sofa as one chooses music on a phone, Sydney Harbour and the Harbour Bridge behind them',
  },
  {
    image: '/assets/scenes/couple-man-woman.jpg',
    line: 'settling in for a quiet night for two',
    couple: true,
    who: 'man and woman',
    alt: 'A man and a woman on a sofa at dusk, smiling at a phone between them, the Harbour Bridge in the window behind',
  },
  {
    image: '/assets/scenes/dancing.jpg',
    line: 'dancing with friends',
    alt: 'Friends dancing late at night, the Harbour Bridge lit up beyond the open balcony doors',
  },
  {
    image: '/assets/scenes/couple-two-men.jpg',
    line: 'laughing over the next song',
    couple: true,
    who: 'two men',
    alt: 'Two men on a sofa at dusk, laughing as they choose music on a phone, the Sydney skyline in the window behind',
  },
  {
    image: '/assets/scenes/mates.jpg',
    line: 'discovering new music with mates',
    alt: 'Three friends on a sofa leaning over their phones, the Harbour Bridge lit up behind them',
  },
  {
    image: '/assets/scenes/couple-two-women.jpg',
    line: 'curled up with tea and the harbour lights',
    couple: true,
    who: 'two women',
    alt: 'Two women on a window seat at dusk, one resting her head on the other’s shoulder as they share a phone, the Harbour Bridge in the distance',
  },
]

export const nextScene = (index) => (index + 1) % SCENES.length
