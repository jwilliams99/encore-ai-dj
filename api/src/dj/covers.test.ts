import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RoomTrack } from '@encore/contracts'
import { config, resetConfigForTesting, setConfigForTesting } from '../config/index.ts'
import { createConversationalDjEngine, notFoundTemplate } from './conversational.ts'
import {
  coverIntervalFor,
  createCoverScout,
  creditIncludes,
  normaliseTitle,
  type CoverIdea,
  coverCardHook,
} from './covers.ts'
import { makeBlocklist } from './blocklist.ts'
import { InMemoryCoverRepository } from '../repositories/cover-repository.ts'

const track = (id: string, title: string, artist: string): RoomTrack => ({
  id,
  provider: 'spotify',
  uri: `spotify:track:${id}`,
  title,
  artist,
})

// A small Spotify: exact recordings keyed by "title|artist".
const catalogue = new Map<string, RoomTrack>([
  [
    'since u been gone|a day to remember',
    track('adtr-sublg', 'Since U Been Gone', 'A Day to Remember'),
  ],
  ['since u been gone|kelly clarkson', track('kc-sublg', 'Since U Been Gone', 'Kelly Clarkson')],
  [
    'over my head|a day to remember',
    track('adtr-omh', 'Over My Head - Punk Goes Pop', 'A Day to Remember'),
  ],
  ['blank space|punk rock factory', track('prf-blank', 'Blank Space', 'Punk Rock Factory')],
  ['blank space|taylor swift', track('ts-blank', 'Blank Space (Taylor’s Version)', 'Taylor Swift')],
])
const finder = async (title: string, artist: string) =>
  catalogue.get(`${normaliseTitle(title)}|${artist.toLowerCase()}`) ?? null

const ideasFor =
  (ideas: Record<string, CoverIdea[]>, asked: string[] = []) =>
  async ({ artist }: { artist: string }) => {
    asked.push(artist)
    return ideas[artist] ?? []
  }

test('titles and credits compare without remaster, version or featured-artist noise', () => {
  assert.equal(normaliseTitle('Since U Been Gone - Remastered 2015'), 'since u been gone')
  assert.equal(normaliseTitle('Blank Space (Taylor’s Version)'), 'blank space')
  assert.ok(creditIncludes('A Day to Remember, Kelly Clarkson', 'a day to remember'))
  assert.ok(creditIncludes('The Afterhours', 'Afterhours'))
  // A band whose name has "&" in it is still that band.
  assert.ok(creditIncludes('Between You & Me', 'Between You & Me'))
  assert.ok(creditIncludes('Between You & Me, Guest', 'between you & me'))
  assert.ok(creditIncludes('Artist & Guest', 'Artist'))
  assert.ok(!creditIncludes('A Day to Remember', 'Kelly Clarkson'))
})

test('a cover the queued artist recorded is verified on Spotify, with its original when Spotify has it', async () => {
  let now = 0
  const scout = createCoverScout({
    gapMs: 0,
    clock: () => now,
    ideas: ideasFor({
      'A Day to Remember': [
        { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
        // The original is not on this Spotify: shown without "originally by".
        { title: 'Over My Head', originalArtist: 'Unknown Original' },
        // Not on Spotify by the queued artist: never suggested.
        { title: 'Made Up Song', originalArtist: 'Somebody' },
      ],
    }),
    find: finder,
  })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'A Day to Remember' })
  assert.deepEqual(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 30 }), {
    type: 'cover_suggestion',
    track: catalogue.get('since u been gone|a day to remember'),
    original: { title: 'Since U Been Gone', artist: 'Kelly Clarkson', year: 2004 },
  })
  // Not due again until the DJ's interval has passed.
  now += 29 * 60 * 1000
  assert.equal(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 30 }), null)
  now += 60 * 1000
  assert.deepEqual(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 30 }), {
    type: 'cover_suggestion',
    track: catalogue.get('over my head|a day to remember'),
  })
  // Nothing left, and nothing is ever suggested twice in a room.
  now += 60 * 60 * 1000
  assert.equal(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 30 }), null)
})

test('an artist is asked about once for every room and DJ until the recheck interval passes', async () => {
  let now = 0
  const asked: string[] = []
  const scout = createCoverScout({
    ideas: ideasFor({}, asked),
    find: finder,
    gapMs: 0,
    clock: () => now,
  })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'A Day to Remember' })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'a day to remember' })
  await scout.discover({ roomId: 'r1', dj: 'Gigi', artist: 'A Day to Remember' })
  await scout.discover({ roomId: 'r2', dj: 'Punk', artist: 'A Day to Remember' })
  assert.equal(asked.length, 1, 'other rooms and DJs reuse what was learnt')
  now += config().dj.coverRecheckMs
  await scout.discover({ roomId: 'r3', dj: 'Punk', artist: 'A Day to Remember' })
  assert.equal(asked.length, 2, 'asked again once the recheck interval has passed')
})

test('rooms discovering the same artist together share one AI request', async () => {
  const asked: string[] = []
  const scout = createCoverScout({ ideas: ideasFor({}, asked), find: finder, gapMs: 0 })
  await Promise.all([
    scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'Polaris' }),
    scout.discover({ roomId: 'r2', dj: 'Punk', artist: 'Polaris' }),
  ])
  assert.deepEqual(asked, ['Polaris'])
})

test('stored covers survive a restart and cost no further AI or Spotify calls', async () => {
  const store = new InMemoryCoverRepository()
  const asked: string[] = []
  let searches = 0
  const counting = async (title: string, artist: string) => {
    searches += 1
    return finder(title, artist)
  }
  const ideas = ideasFor(
    {
      'A Day to Remember': [
        { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
      ],
    },
    asked,
  )
  const before = createCoverScout({ ideas, find: counting, store, gapMs: 0 })
  await before.discover({ roomId: 'r1', dj: 'Punk', artist: 'A Day to Remember' })
  const afterFirst = { asked: asked.length, searches }
  // A new scout over the same store: as after a server restart.
  const after = createCoverScout({ ideas, find: counting, store, gapMs: 0 })
  await after.discover({ roomId: 'r2', dj: 'Punk', artist: 'A Day to Remember' })
  assert.deepEqual({ asked: asked.length, searches }, afterFirst)
  const card = await after.pick({ roomId: 'r2', dj: 'Punk', intervalMinutes: 15 })
  assert.equal(card?.type === 'cover_suggestion' && card.track.id, 'adtr-sublg')
  // Shown once in r2, never again there, even after another restart.
  const again = createCoverScout({ ideas, find: counting, store, gapMs: 0 })
  await again.discover({ roomId: 'r2', dj: 'Punk', artist: 'A Day to Remember' })
  assert.equal(await again.pick({ roomId: 'r2', dj: 'Punk', intervalMinutes: 15 }), null)
})

test("off, excluded, the wrong DJ or an artist's own song never produce a card", async () => {
  const scout = createCoverScout({
    gapMs: 0,
    ideas: ideasFor({
      'Punk Rock Factory': [{ title: 'Blank Space', originalArtist: 'Taylor Swift', year: 2014 }],
      'Kelly Clarkson': [{ title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson' }],
    }),
    find: finder,
  })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'Kelly Clarkson' })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'Punk Rock Factory' })
  assert.equal(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 0 }), null)
  assert.equal(await scout.pick({ roomId: 'r1', dj: 'Gigi', intervalMinutes: 15 }), null)
  assert.equal(
    await scout.pick({
      roomId: 'r1',
      dj: 'Punk',
      intervalMinutes: 15,
      exclude: new Set(['prf-blank']),
    }),
    null,
  )
  const card = await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 15 })
  assert.equal(card?.type === 'cover_suggestion' && card.track.id, 'prf-blank')
  assert.deepEqual(card?.type === 'cover_suggestion' && card.original, {
    title: 'Blank Space',
    artist: 'Taylor Swift',
    year: 2014,
  })
})

test('failing ideas or searches leave the room without covers rather than failing', async () => {
  const scout = createCoverScout({
    gapMs: 0,
    ideas: async () => {
      throw new Error('model down')
    },
    find: finder,
  })
  await scout.discover({ roomId: 'r1', dj: 'Punk', artist: 'A Day to Remember' })
  assert.equal(await scout.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 15 }), null)
  const broken = createCoverScout({
    gapMs: 0,
    ideas: ideasFor({
      'A Day to Remember': [{ title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson' }],
    }),
    find: async () => {
      throw new Error('spotify down')
    },
  })
  await broken.discover({ roomId: 'r1', dj: 'Punk', artist: 'A Day to Remember' })
  assert.equal(await broken.pick({ roomId: 'r1', dj: 'Punk', intervalMinutes: 15 }), null)
})

test("the interval is the custom DJ's own setting, otherwise the configured default", async () => {
  setConfigForTesting({ dj: { coverIntervalMinutes: 60 } })
  const repo = {
    listByAccount: async () => [
      {
        id: 'a',
        accountId: 'o',
        name: 'Punk',
        prompt: null,
        style: 'Punk',
        coverIntervalMinutes: 15 as const,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'b',
        accountId: 'o',
        name: 'Chill',
        prompt: null,
        style: 'Chill',
        coverIntervalMinutes: 0 as const,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'c',
        accountId: 'o',
        name: 'Unset',
        prompt: null,
        style: 'Pop',
        coverIntervalMinutes: null,
        createdAt: '',
        updatedAt: '',
      },
    ],
  }
  assert.equal(await coverIntervalFor(repo, 'o', 'Punk'), 15)
  assert.equal(await coverIntervalFor(repo, 'o', 'Chill'), 0)
  assert.equal(await coverIntervalFor(repo, 'o', 'Unset'), 60)
  assert.equal(await coverIntervalFor(repo, 'o', 'Gigi'), 60, 'built-in DJs use the default')
})

test("the DJ engine asks for covers by the artist in the DJ's style and keeps only well-formed ideas", async (t) => {
  t.after(resetConfigForTesting)
  const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = []
  let reply: unknown = {
    covers: [
      { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
      { title: 'Over My Head', originalArtist: 'Somebody', year: 'unknown' },
      { title: '', originalArtist: 'Nobody' },
    ],
  }
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
    },
  })
  const input = {
    roomId: 'r1',
    roomOwnerId: 'owner',
    djName: 'Punk',
    djStyle: 'Pop punk',
    djPrompt: 'Loud and fast.',
    artist: 'A Day to Remember',
  }
  // A malformed list is dropped whole rather than half-trusted.
  assert.deepEqual(await engine.coverIdeas(input), [])
  reply = {
    covers: [
      { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
      { title: 'Over My Head', originalArtist: 'Somebody', year: 'unknown' },
    ],
  }
  assert.deepEqual(await engine.coverIdeas(input), [
    { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
    { title: 'Over My Head', originalArtist: 'Somebody' },
  ])
  const [system, user] = bodies[1].messages
  assert.match(system.content, /"covers"/)
  assert.doesNotMatch(system.content, /"adaptation"/)
  assert.match(user.content, /A Day to Remember/)
  assert.match(user.content, /Pop punk/)
  assert.match(user.content, /Loud and fast\./)

  const offline = createConversationalDjEngine({ openRouter: { apiKey: '', model: 'mock' } })
  assert.deepEqual(await offline.coverIdeas(input), [])
  setConfigForTesting({ tiers: { free: { djInferencePerUserPerMinute: 1 } } })
  let budgetedCalls = 0
  const budgeted = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () => {
      budgetedCalls++
      return new Response(null, { status: 500 })
    },
  })
  assert.deepEqual(await budgeted.coverIdeas(input), [])
  assert.deepEqual(await budgeted.coverIdeas(input), [])
  assert.equal(budgetedCalls, 1, 'no model call once the DJ budget is spent')
})

test('discovery spaces AI calls a minute apart per room so chat replies keep their budget', async () => {
  let now = 0
  const waits: number[] = []
  const asked: string[] = []
  const scout = createCoverScout({
    clock: () => now,
    wait: async (ms) => {
      waits.push(ms)
      now += ms
    },
    ideas: ideasFor({}, asked),
    find: finder,
  })
  const queued = ['Band A', 'Band B', 'Band C'].map((artist) =>
    scout.discover({ roomId: 'r1', dj: 'Punk', artist }),
  )
  await scout.discover({ roomId: 'r2', dj: 'Punk', artist: 'Band D' })
  await Promise.all(queued)
  assert.deepEqual(asked, ['Band A', 'Band D', 'Band B', 'Band C'])
  assert.deepEqual(waits, [60000, 60000], 'the second and third artists in r1 wait their turn')
})

const chat = (text: string) => ({
  message: {
    id: 'm1',
    roomId: 'r1',
    sender: 'human' as const,
    senderId: 'guest',
    senderName: 'Guest',
    text,
    mentions: [],
    createdAt: new Date(0).toISOString(),
  },
  djName: 'DJ Blast Beats',
  djStyle: 'Metal',
  humansPresent: 1,
  roomOwnerId: 'owner',
})

// A model that answers chat with `chatReply`, cover lists with `covers` and
// "can't find it" lines with `notFound`.
const modelFetcher = (chatReply: unknown, covers: unknown, notFound: unknown = chatReply) =>
  (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }
    const [system, user] = body.messages.map((message) => message.content)
    const content = user.includes('"miss"')
      ? notFound
      : system.includes('"covers"')
        ? covers
        : chatReply
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
  }) as typeof fetch

test('asking the DJ about an artist’s covers lists the ones Spotify confirms, with a cover card', async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: modelFetcher(
      { reply: 'Let me dig!', adaptation: { type: 'cover_lookup', artist: 'A Day to Remember' } },
      {
        covers: [
          { title: 'Since U Been Gone', originalArtist: 'Kelly Clarkson', year: 2004 },
          { title: 'Made Up Song', originalArtist: 'Somebody' },
        ],
      },
    ),
    resolveTrack: finder,
  })
  const reply = await engine.handleMessage(chat('has a day to remember recorded any covers?'))
  assert.equal(
    reply?.text,
    'Covers by A Day to Remember I can find on Spotify: “Since U Been Gone” (originally by Kelly Clarkson, 2004). Here’s “Since U Been Gone” if you want it in the queue.',
  )
  assert.deepEqual(reply?.actionCard, {
    type: 'cover_suggestion',
    track: catalogue.get('since u been gone|a day to remember'),
    original: { title: 'Since U Been Gone', artist: 'Kelly Clarkson', year: 2004 },
  })
})

test('a cover question with nothing confirmed gets an in-character reply, never a guess', async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: modelFetcher(
      { reply: 'Hmm!', adaptation: { type: 'cover_lookup', artist: 'Slipknot' } },
      { covers: [{ title: 'Imaginary Cover', originalArtist: 'Someone Else' }] },
      { reply: 'Crates are bare for Slipknot covers tonight! Got one in mind?' },
    ),
    resolveTrack: finder,
  })
  const reply = await engine.handleMessage(chat('have slipknot recored ay covers?'))
  assert.equal(reply?.text, 'Crates are bare for Slipknot covers tonight! Got one in mind?')
  assert.equal(reply?.actionCard, undefined)
})

test('a not-found reply that claims something is playing falls back to a conversational line', async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: modelFetcher(
      { reply: 'Hmm!', adaptation: { type: 'cover_lookup', artist: 'Slipknot' } },
      { covers: [] },
      { reply: 'Now playing Duality instead!' },
    ),
    resolveTrack: finder,
  })
  const reply = await engine.handleMessage(chat('any slipknot covers?'))
  assert.equal(reply?.text, notFoundTemplate({ kind: 'covers', artist: 'Slipknot' }, 'm1'))
})

test('not-found lines vary, name the artist and never claim playback', () => {
  const lines = new Set<string>()
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    const covers = notFoundTemplate({ kind: 'covers', artist: 'Slipknot' }, seed)
    const song = notFoundTemplate({ kind: 'song', title: 'Duality', artist: 'Slipknot' }, seed)
    assert.match(covers, /Slipknot/)
    assert.match(song, /Duality by Slipknot/)
    assert.doesNotMatch(covers + song, /playing|queued/i)
    lines.add(covers)
  }
  assert.ok(lines.size > 1, 'the DJ does not repeat one stock line')
})

test('a suggested song Spotify can’t confirm is never claimed; the DJ says it can’t find it', async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: modelFetcher(
      {
        reply: 'Playing Nowhere Song now!',
        adaptation: { type: 'queue_suggestion', title: 'Nowhere Song', artist: 'Slipknot' },
      },
      { covers: [] },
      { reply: 'Can’t track down Nowhere Song by Slipknot right now. Another title?' },
    ),
    resolveTrack: async () => null,
  })
  const reply = await engine.handleMessage(chat('anything like slipknot?'))
  assert.equal(reply?.text, 'Can’t track down Nowhere Song by Slipknot right now. Another title?')
  assert.equal(reply?.actionCard, undefined)
})

test("a due cover card never offers a song on the host's mute list", async () => {
  const cover: RoomTrack = {
    id: 'cv-1',
    provider: 'spotify',
    uri: 'spotify:track:cv-1',
    title: 'Since U Been Gone',
    artist: 'A Day To Remember',
  }
  const hook = (blocked: boolean) =>
    coverCardHook({
      scout: { discover: async () => {}, pick: () => ({ dj: 'Rusty', track: cover }) } as never,
      roomRepo: { findById: async () => ({ ownerId: 'owner', currentTrack: null }) },
      queueRepo: { getRequests: async () => [] },
      djRepo: { listByAccount: async () => [] },
      blocklistFor: async (ownerId) => {
        assert.equal(ownerId, 'owner', "the room owner's list applies")
        return makeBlocklist([], blocked ? ['A Day To Remember'] : [])
      },
    })
  assert.equal(
    ((await hook(false)({ roomId: 'r', dj: 'Rusty' })) as { track?: RoomTrack } | null)?.track?.id,
    'cv-1',
  )
  assert.equal(await hook(true)({ roomId: 'r', dj: 'Rusty' }), null)
})
