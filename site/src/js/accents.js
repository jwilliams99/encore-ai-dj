// The DJs' accents. The flags at the top of the home page choose one, and
// every DJ then speaks in it (owner direction, 29 December 2026). Each accent
// has its own recorded intros (audio-manifest.js), voices (audio-plan.mjs),
// loudness (loudness.js) and Vex cue (cues.js). The choice isn't remembered
// between visits: the site stores nothing.
export const ACCENTS = [
  { id: 'au', name: 'Australian', flag: '/assets/flags/au.svg' },
  { id: 'uk', name: 'British', flag: '/assets/flags/uk.svg' },
  { id: 'us', name: 'American', flag: '/assets/flags/us.svg' },
]

// Australian, matching the page's Sydney setting.
export const DEFAULT_ACCENT = 'au'

export const accentById = (id) =>
  ACCENTS.find((accent) => accent.id === id) ?? accentById(DEFAULT_ACCENT)
