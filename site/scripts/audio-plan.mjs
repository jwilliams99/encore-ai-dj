// What the marketing site's audio was generated from, so it can be made again.
// The owner wrote the song prompts (27 December 2026); each DJ's intro is
// their typed intro, spoken in each accent's voice from the ElevenLabs library. The files
// shipped under site/src/audio were made with Eleven v4 (intros) and Eleven
// Music v2.5 (songs, lyrics written by the model from the prompt).
import { ACCENTS } from '../src/js/accents.js'
import { DJS } from '../src/js/djs.js'

// Each accent's voices, from the ElevenLabs library. Override one with
// ENCORE_VOICE_<ACCENT>_<DJ>, for example ENCORE_VOICE_UK_VEX.
export const VOICE_IDS = {
  // The first voices (27 December 2026).
  us: {
    rusty: 'f5gk6ENs9vgDBvfkTj7e', // J Thomas: warm, raspy and real
    gigi: '3TqYuWIf6SxDVdowChge', // Gia: upbeat host
    vex: 'CrnAdewtA3fMpomW673f', // Leonard: New York accent (owner direction, 29 December 2026)
  },
  // Owner direction, 29 December 2026.
  au: {
    rusty: '7AJyv0vI6pBx5JTb9p6C', // Charlie: upbeat Australian bloke
    gigi: 'sx8pHRzXdQfuUYPGFK7X', // Anna: vibrant young Australian
    vex: 'DwI0NZuZgKu8SNwnpa1x', // Russo: deep, serious Australian
  },
  // Owner's briefs, 29 December 2026: Rusty from Sheffield, Gigi a London
  // breakfast-radio presenter, Vex a natural Liverpool accent.
  uk: {
    rusty: 'G9CHCYoBnKw0HOtpgKf9', // Craig: Sheffield, South Yorkshire
    gigi: 'st7NwhTPEzqo2riw7qWC', // Blondie: London radio host
    vex: 'mNovOP4mNeHAKXtmGMB0', // Scouse Lad: warm, cheeky Liverpool
  },
}

// Delivery directions for the intros (Eleven v4 audio tags). The British
// takes follow the owner's briefs; the others share one set.
const SHARED_TAGS = {
  rusty: { before: '[warm, gravelly] ' },
  gigi: { before: '[excited] ' },
  vex: { before: '[low, intense] ', shout: 'Let’s go!' },
}
export const INTRO_TAGS = {
  // The owner's New York Vex (29 December 2026): aggressive, shouting the end.
  us: {
    ...SHARED_TAGS,
    vex: { before: '[aggressive, fast-talking] ', shout: 'LET’S FUCKING GO!' },
  },
  au: SHARED_TAGS,
  uk: {
    rusty: { before: '[gritty, dry] ', also: { 'This is': '[enthusiastic] This is' } },
    gigi: { before: '[bright, cheeky] ' },
    vex: {
      before: '[relaxed, full of swagger] ',
      also: { '“Shatterline”': '[excited] “Shatterline”' },
      shout: 'Let’s go!',
    },
  },
}

// Three minutes fifteen.
export const SONG_LENGTH_MS = 195_000

// Vex's shipped song is a supplied track, "Shatterline" (a newer version of
// "Still Here", supplied 29 December 2026), not one made from the prompt below,
// so regenerating songs with --force replaces it.
export const SONG_PROMPTS = {
  rusty: `Create an original, anthemic modern rock track at 128 BPM. The subject is two former bandmates who haven’t spoken in years, sharing an overnight drive to the city where they played their first gig. The windows are down, the road is empty, and the city lights grow closer as their awkward silence gives way to old jokes and an unspoken decision to try again. “Gasoline hearts” is their metaphor for the restless spark that keeps pulling them towards music and each other.

Open with a lone, gritty guitar riff, close and exposed. Bring in punchy bass and driving live drums for a tight first verse, leaving space for a raspy male lead vocal to tell the story. Build through a rising pre-chorus into a huge, melodic sing-along chorus with crunchy twin guitars and layered backing vocals. The second verse should feel more open and hopeful. After the second chorus, give a soaring guitar solo room to climb, then pull back briefly before a final double chorus. End on a ringing chord that fades like the last stretch of road before dawn.

Keep the lyrics vivid and conversational: cold air through the windows, dashboard light, familiar turns and distant city lights. Let the emotional shift come through the details rather than explaining it outright. Aim for grit in the verses and release in the chorus. Production should be crisp, loud and radio-ready, while preserving the force of a real band playing together.`,
  gigi: `Create an original, euphoric dance-pop track at 118 BPM. The subject is a group of longtime friends reunited for one night before one of them moves away. They arrive with plenty to catch up on, but once the lights go down, they put their phones away and dance together until sunrise. The song should feel joyful in the moment, with just enough bittersweet feeling to make that final chorus mean more.

Start with a filtered, plucky synth hook that gradually comes into focus over finger snaps. Bring in a four-on-the-floor kick, buoyant bass and a confident female lead vocal for a breathy, conversational verse. Let the pre-chorus climb with widening synths and stacked harmonies, then open into a massive, instantly memorable chorus. Keep the groove playful and light on its feet.

In the second verse, add small details that make the night feel lived-in: a friend pulling another onto the dance floor, missed conversations, the first hint of morning outside. Strip the bridge back to handclaps and close harmonies, as if the whole group is singing together. Build into a key change for the final chorus, with fuller drums, brighter synths and celebratory vocal layers. End with the hook lingering as the night gives way to dawn.

Keep the lyrics warm, specific and easy to sing along with. “Lights out, hearts on” should capture the choice to be fully present with these friends for one last night. Aim for polished, modern, chart-ready production with a human sense of connection at its centre.`,
  vex: `Create an original, heavy modern metalcore track at 140 BPM. The subject is a musician returning to the rehearsal room after an injury brought their band’s tour to an abrupt end. For months, they’ve avoided the place where they once felt most alive. Their bandmates have kept a space for them, but walking back through the door is a choice they have to make themselves. “Shatterline” is the point where their old life broke—and the line they step across to begin again.

Open with a cold atmospheric synth swell and distant guitar feedback. Let it snap into a crushing, down-tuned seven-string riff with tight double-kick drums and a punchy bass that follows every hit. The screamed verses should feel tense and close, grounded in concrete details: an untouched case, a silent rehearsal room, the first count-in. Lift into a huge clean-sung chorus that feels determined rather than suddenly healed, with wide guitars and harmonies behind the lead.

Make the second verse more forceful as the narrator starts playing with the band again. After the second chorus, drop into a half-time breakdown with a stark, chugging rhythm and brief gaps of silence between hits. Let the final chorus rise out of that weight: soaring clean vocals, harsh backing shouts and the full band driving together. End on one decisive, tightly synchronised hit that cuts to silence.

Keep the lyrics honest about the difficult return. The victory is showing up and playing the next note, scars and all. Give the track massive, polished, punchy production while keeping the riffs precise and the emotional shift believable.`,
}

// The intro as spoken: typographic quotes become plain ones, with the tags added.
const plain = (text) => text.replace(/[“”]/g, '"').replace(/’/g, "'")
const spoken = (dj, accent) => {
  const tags = INTRO_TAGS[accent][dj.id] ?? {}
  let text = dj.intro[accent]
  for (const [words, tagged] of Object.entries(tags.also ?? {})) text = text.replace(words, tagged)
  if (tags.shout) text = text.replace(tags.shout, `[shouting] ${tags.shout}`)
  return `${tags.before ?? ''}${plain(text)}`
}

export const audioPlan = (env = {}) => ({
  intros: ACCENTS.flatMap(({ id: accent }) =>
    DJS.map((dj) => ({
      accent,
      dj: dj.id,
      file: `intros/${accent}/${dj.id}.mp3`,
      voiceId:
        env[`ENCORE_VOICE_${accent.toUpperCase()}_${dj.id.toUpperCase()}`] ||
        VOICE_IDS[accent][dj.id],
      text: dj.intro[accent],
      spoken: spoken(dj, accent),
    })),
  ),
  songs: DJS.map((dj) => ({ dj: dj.id, title: dj.song.title, prompt: SONG_PROMPTS[dj.id] })),
})
