// The page's own words follow the accent flag (owner direction, 29 December
// 2026). It is written in Australian English, which shares UK spelling and
// grammar, so the Australian and British flags show it as written and the US
// flag swaps each word or phrase below for its American one. Matching is
// case-sensitive, so proper names (the Harbour Bridge, Neon Harbour) stay.
// The DJs' own lines are written per accent in djs.js and conversations.js.
export const US_WORDS = {
  customised: 'customized',
  favourites: 'favorites',
  harbour: 'harbor',
  towards: 'toward',
  mates: 'friends',
  'a flat above': 'an apartment above',
  'Fancy another dance?': 'Want another dance?',
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const US_PATTERN = new RegExp(`\\b(${Object.keys(US_WORDS).map(escape).join('|')})(?=\\W|$)`, 'g')

export const inAccent = (text, accent) =>
  accent === 'us' ? text.replace(US_PATTERN, (word) => US_WORDS[word]) : text

const LANGS = { au: 'en-AU', uk: 'en-GB', us: 'en-US' }
export const pageLang = (accent) => LANGS[accent] ?? LANGS.au
