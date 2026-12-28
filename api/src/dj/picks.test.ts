import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RoomTrack } from '@encore/contracts'
import { createDjPicker, djVersion, type PickIdea, type PickRequest } from './picks.ts'
import { normaliseTitle } from './covers.ts'
import { createConversationalDjEngine } from './conversational.ts'
import { resetConfigForTesting, setConfigForTesting } from '../config/index.ts'
import { MemoryLookupCache } from '../cache/lookup-cache.ts'
import { createLogger, createMemorySink } from '../logging/index.ts'

const track = (id: string, title: string, artist: string): RoomTrack => ({
  id,
  provider: 'spotify',
  uri: `spotify:track:${id}`,
  title,
  artist,
})
const spotify = new Map<string, RoomTrack>(
  [
    track('b182', 'All the Small Things', 'blink-182'),
    track('nfg', 'My Friends Over You', 'New Found Glory'),
    track('sum', 'Fat Lip', 'Sum 41'),
    track('toto', 'Africa', 'TOTO'),
    track('sa', 'Lost Cause', 'Stand Atlantic'),
  ].map((entry) => [`${normaliseTitle(entry.title)}|${entry.artist.toLowerCase()}`, entry]),
)
const find = async (title: string, artist: string) =>
  spotify.get(`${normaliseTitle(title)}|${artist.toLowerCase()}`) ?? null

const request = (overrides: Partial<PickRequest> = {}): PickRequest => ({
  roomId: 'r1',
  dj: 'DJ Pop punk',
  excluded: new Set(),
  ...overrides,
})

const popPunk: PickIdea[] = [
  { title: 'All the Small Things', artist: 'blink-182', genre: 'pop punk', reason: 'A classic!' },
  { title: 'Africa', artist: 'TOTO', genre: 'soft rock' },
  { title: 'My Friends Over You', artist: 'New Found Glory', genre: 'pop punk' },
  { title: 'Not A Real Song', artist: 'Sum 41', genre: 'pop punk' },
  { title: 'Fat Lip', artist: 'Sum 41', genre: 'pop punk' },
]

test('the DJ picks only fit-checked songs confirmed on Spotify, one batch for several slots', async () => {
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      return popPunk
    },
    // The fit check rejects TOTO's "Africa" for a pop punk room.
    fits: async ({ ideas }) =>
      ideas.flatMap((idea, index) => (idea.genre === 'pop punk' ? [index] : [])),
    find,
  })
  const picks = [await picker.next(request())]
  assert.equal(asked, 1, 'one AI batch')
  for (let i = 0; i < 2; i++) picks.push(await picker.next(request()))
  assert.deepEqual(
    picks.map((pick) => pick?.track.id),
    ['b182', 'nfg', 'sum'],
    'Africa is off-style and the made-up song is not on Spotify',
  )
  assert.equal(picks[0]?.reason, 'A classic!')
})

test('songs already played, queued or muted are never picked again', async () => {
  const picker = createDjPicker({
    ideas: async () => popPunk,
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  const pick = await picker.next(
    request({
      excluded: new Set(['b182', 'nfg']),
    }),
  )
  assert.equal(pick?.track.id, 'toto', 'blink-182 is excluded and NFG was already played')
})

test('without a fit check nothing is trusted, and an empty batch backs off', async () => {
  let now = 0
  let asked = 0
  const picker = createDjPicker({
    clock: () => now,
    ideas: async () => {
      asked++
      return popPunk
    },
    fits: async () => null,
    find,
  })
  assert.equal(await picker.next(request()), null, 'falls back to the genre search')
  assert.equal(await picker.next(request()), null)
  assert.equal(asked, 1, 'no second AI call within the back-off')
  now += 61_000
  await picker.next(request())
  assert.equal(asked, 2)
})

test('a new DJ gets its own batch; failing AI or Spotify falls back quietly', async () => {
  const djs: string[] = []
  const picker = createDjPicker({
    ideas: async ({ dj }) => {
      djs.push(dj)
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  await picker.next(request())
  await picker.next(request({ dj: 'DJ Blast Beats' }))
  assert.deepEqual(djs, ['DJ Pop punk', 'DJ Blast Beats'])

  const broken = createDjPicker({
    ideas: async () => {
      throw new Error('model down')
    },
    fits: async () => [0],
    find,
  })
  assert.equal(await broken.next(request()), null)
  const offline = createDjPicker({
    ideas: async () => popPunk,
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find: async () => {
      throw new Error('spotify down')
    },
  })
  assert.equal(await offline.next(request()), null)
})

test('the AI is told the room classification is binding, and the fit check is strict', async (t) => {
  t.after(resetConfigForTesting)
  const bodies: Array<{ messages: Array<{ content: string }> }> = []
  const replies = [
    {
      picks: popPunk.map(({ title, artist, genre, reason }) => ({ title, artist, genre, reason })),
    },
    { fits: [0, 2, 99, -1] },
  ]
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      const content = JSON.stringify(replies[bodies.length - 1])
      return Response.json({ choices: [{ message: { content } }] })
    }) as typeof fetch,
  })
  const ideas = await engine.pickIdeas({
    roomId: 'r1',
    roomOwnerId: 'owner',
    djName: 'DJ Pop punk',
    djStyle: 'Pop punk',
    djPrompt: 'You are DJ Detention, a pop-punk specialist.',
  })
  assert.equal(ideas?.length, 5)
  const fits = await engine.pickFits({ djStyle: 'Pop punk', ideas: ideas ?? [] })
  assert.deepEqual(fits, [0, 2], 'out-of-range indexes are ignored')

  const [pickSystem, pickUser] = bodies[0].messages.map((message) => message.content)
  assert.match(pickSystem, /"picks"/)
  assert.match(pickUser, /The room's music classification is \\"Pop punk\\"/)
  assert.match(pickUser, /Never choose a song outside that classification/)
  assert.match(pickUser, /DJ Detention/)
  // A proactive pick knows only the DJ: no taste, history or current song.
  assert.doesNotMatch(pickUser, /listenerTaste|recentlyPlayed|nowPlaying/)
  const fitUser = bodies[1].messages[1].content
  assert.match(fitUser, /When unsure, exclude it/)
  assert.match(fitUser, /Africa/)

  const offline = createConversationalDjEngine({ openRouter: { apiKey: '', model: '' } })
  assert.equal(
    await offline.pickIdeas({
      roomId: 'r1',
      roomOwnerId: 'owner',
      djName: 'x',
    }),
    null,
  )
  assert.equal(await offline.pickFits({ ideas: [] }), null)
})

test("the DJ skips ideas on the host's mute list and moves to the next", async () => {
  const picker = createDjPicker({
    ideas: async () => popPunk,
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  const pick = await picker.next(
    request({ allowed: (t) => t.artist !== 'blink-182' && t.id !== 'toto' }),
  )
  assert.equal(pick?.track.id, 'nfg')
})

test('warming builds the batch ahead of the first pick, and only once while it is fresh', async () => {
  let asked = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      await gate
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  picker.warm({ roomId: 'r1', dj: 'DJ Pop punk' })
  picker.warm({ roomId: 'r1', dj: 'DJ Pop punk' })
  release()
  const pick = await picker.next(request())
  assert.equal(pick?.track.id, 'b182', 'the first pick comes from the warmed batch')
  assert.equal(asked, 1, 'warming twice and picking asks the AI once')
  // A warm for another DJ builds that DJ's batch.
  picker.warm({ roomId: 'r1', dj: 'DJ Other' })
  await picker.next(request({ dj: 'DJ Other' }))
  assert.equal(asked, 2)
})

test('a warm that fails is quiet and the next pick still asks', async () => {
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      if (asked === 1) throw new Error('AI down')
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    clock: (() => {
      let now = 0
      return () => (now += 120_000)
    })(),
  })
  picker.warm({ roomId: 'r1', dj: 'DJ Pop punk' })
  assert.equal((await picker.next(request()))?.track.id, 'b182')
  assert.equal(asked, 2)
})

test('batches are kept in the shared cache, so a restarted server picks up where it left off', async () => {
  const cache = new MemoryLookupCache()
  let asked = 0
  const deps = {
    ideas: async () => {
      asked++
      return popPunk
    },
    fits: async ({ ideas }: { ideas: PickIdea[] }) => ideas.map((_, index) => index),
    find,
    cache,
  }
  const before = createDjPicker(deps)
  assert.equal((await before.next(request()))?.track.id, 'b182')
  // A new picker (a restart) with the same cache continues the batch.
  const after = createDjPicker(deps)
  assert.equal(
    (await after.next(request()))?.track.id,
    'toto',
    'the next idea, not the first again',
  )
  assert.equal(asked, 1, 'the restart does not ask the AI again')
  // Another DJ in the same room has its own cached batch.
  await after.next(request({ dj: 'DJ Other' }))
  assert.equal(asked, 2)
})

test("switching DJ and back finds each DJ's batch in the cache, without asking the AI again", async () => {
  const cache = new MemoryLookupCache()
  const asked: string[] = []
  const deps = {
    ideas: async (input: { dj: string }) => (asked.push(input.dj), popPunk),
    fits: async ({ ideas }: { ideas: PickIdea[] }) => ideas.map((_, index) => index),
    find,
    cache,
  }
  const picker = createDjPicker(deps)
  assert.equal((await picker.next(request({ dj: 'DJ A' })))?.track.id, 'b182')
  assert.equal((await picker.next(request({ dj: 'DJ B' })))?.track.id, 'b182')
  // Back to A: its batch continues from the cache.
  assert.equal((await picker.next(request({ dj: 'DJ A' })))?.track.id, 'toto')
  // A restarted server finds B's batch too.
  assert.equal((await createDjPicker(deps).next(request({ dj: 'DJ B' })))?.track.id, 'toto')
  assert.deepEqual(asked, ['DJ A', 'DJ B'])
})

test('reset forgets the cached batch too', async () => {
  const cache = new MemoryLookupCache()
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    cache,
  })
  await picker.next(request())
  await picker.reset('r1')
  assert.equal((await picker.next(request()))?.track.id, 'b182')
  assert.equal(asked, 2)
})

test('trace logs show how long a batch took, what the fit check kept and why ideas were passed over', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const picker = createDjPicker({
    ideas: async () => popPunk,
    // The fit check rejects TOTO's "Africa".
    fits: async ({ ideas }) =>
      ideas.flatMap((idea, index) => (idea.genre === 'pop punk' ? [index] : [])),
    find,
    logger,
  })
  // blink-182 was already played; the made-up song is not on Spotify.
  const pick = await picker.next(request({ excluded: new Set(['b182']) }))
  assert.equal(pick?.track.id, 'nfg')
  const records = sink.lines.map((line) => JSON.parse(line))
  assert.ok(records.every((record) => record.level === 'trace'))
  const byMsg = (msg: string) => records.filter((record) => record.msg === msg)
  const built = byMsg('dj_batch_built')[0]
  assert.equal(built.room_id, 'r1')
  assert.equal(built.dj, 'DJ Pop punk')
  assert.equal(built.ideas, 5)
  assert.equal(built.fitting, 4)
  assert.equal(typeof built.ideas_ms, 'number')
  assert.equal(typeof built.fit_ms, 'number')
  assert.deepEqual(
    byMsg('dj_batch_idea_skipped').map((record) => [record.title, record.artist, record.reason]),
    [['All the Small Things', 'blink-182', 'excluded']],
  )
  const picked = byMsg('dj_batch_pick')[0]
  assert.equal(picked.track_id, 'nfg')
  assert.equal(picked.ideas_left, 2)
  assert.equal(picked.source, 'ai')
  // The next pick skips the song Spotify does not have.
  await picker.next(request({ excluded: new Set(['b182', 'nfg']) }))
  assert.ok(
    byMsgAfter(sink, 'dj_batch_idea_skipped').some(
      (record) => record.title === 'Not A Real Song' && record.reason === 'not_on_spotify',
    ),
  )
})

test('trace logs say where a batch came from and when a warm or the AI gives nothing', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const cache = new MemoryLookupCache()
  const deps = {
    ideas: async () => popPunk,
    fits: async ({ ideas }: { ideas: PickIdea[] }) => ideas.map((_, index) => index),
    find,
    cache,
    logger,
  }
  await createDjPicker(deps).next(request())
  sink.clear()
  await createDjPicker(deps).next(request())
  const msgs = sink.lines.map((line) => JSON.parse(line).msg)
  assert.ok(msgs.includes('dj_batch_from_cache'), 'a restarted picker says it used the cache')
  sink.clear()
  const empty = createDjPicker({ ideas: async () => [], fits: async () => [], find, logger })
  empty.warm({ roomId: 'r2', dj: 'DJ Pop punk' })
  await empty.next(request({ roomId: 'r2' }))
  const records = sink.lines.map((line) => JSON.parse(line))
  assert.ok(records.some((record) => record.msg === 'dj_batch_warm_started'))
  assert.ok(records.some((record) => record.msg === 'dj_batch_empty' && record.ideas === 0))
  assert.ok(records.some((record) => record.msg === 'dj_batch_backoff'))
})

function byMsgAfter(sink: { lines: string[] }, msg: string) {
  return sink.lines.map((line) => JSON.parse(line)).filter((record) => record.msg === msg)
}

// Eight resolvable ideas in two batches of four.
const firstFour: PickIdea[] = [
  { title: 'All the Small Things', artist: 'blink-182' },
  { title: 'My Friends Over You', artist: 'New Found Glory' },
  { title: 'Fat Lip', artist: 'Sum 41' },
  { title: 'Lost Cause', artist: 'Stand Atlantic' },
]
const nextFour: PickIdea[] = [
  // A repeat of an idea still waiting in the batch is dropped.
  { title: 'Lost Cause', artist: 'Stand Atlantic' },
  { title: 'Africa', artist: 'TOTO' },
]

test('when the batch runs low it tops up in the background, and picks never wait for it', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  let asked = 0
  let release: () => void = () => {}
  const second = new Promise<void>((resolve) => (release = resolve))
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      if (asked === 1) return firstFour
      await second
      return nextFour
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    logger,
  })
  assert.equal((await picker.next(request()))?.track.id, 'b182')
  assert.equal(asked, 1, 'three ideas left: no top-up yet')
  assert.equal((await picker.next(request()))?.track.id, 'nfg')
  assert.equal(asked, 2, 'two ideas left: the top-up starts')
  // The top-up is still waiting on the AI, yet the next pick is immediate.
  assert.equal((await picker.next(request()))?.track.id, 'sum')
  release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal((await picker.next(request()))?.track.id, 'sa')
  assert.equal((await picker.next(request()))?.track.id, 'toto', 'the topped-up idea follows')
  const msgs = sink.lines.map((line) => JSON.parse(line))
  const started = msgs.find((record) => record.msg === 'dj_batch_top_up_started')
  assert.equal(started?.ideas_left, 2)
  const done = msgs.find((record) => record.msg === 'dj_batch_topped_up')
  assert.equal(done?.added, 1, 'the repeat of Lost Cause was dropped')
})

test('a pick whose requester has given up takes nothing from the batch', async () => {
  let release: () => void = () => {}
  const slow = new Promise<void>((resolve) => (release = resolve))
  const picker = createDjPicker({
    ideas: async () => {
      await slow
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  // Two requests time out while the AI is still thinking.
  const first = new AbortController()
  const second = new AbortController()
  const abandoned = [
    picker.next(request({ signal: first.signal })),
    picker.next(request({ signal: second.signal })),
  ]
  first.abort()
  second.abort()
  release()
  assert.deepEqual(await Promise.all(abandoned), [null, null])
  // The batch's first songs are still there for the next real pick.
  assert.equal((await picker.next(request()))?.track.id, 'b182')
})

test('a batch that runs dry during a top-up waits for it instead of asking the AI again', async () => {
  let asked = 0
  let release: () => void = () => {}
  const second = new Promise<void>((resolve) => (release = resolve))
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      if (asked === 1) return firstFour.slice(0, 2)
      await second
      return [
        { title: 'Africa', artist: 'TOTO' },
        { title: 'Fat Lip', artist: 'Sum 41' },
        { title: 'Lost Cause', artist: 'Stand Atlantic' },
        { title: 'Not A Real Song', artist: 'Sum 41' },
      ]
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  assert.equal((await picker.next(request()))?.track.id, 'b182')
  assert.equal((await picker.next(request()))?.track.id, 'nfg')
  const waiting = picker.next(request())
  release()
  assert.equal((await waiting)?.track.id, 'toto')
  assert.equal(asked, 2, 'one top-up, not a second AI call')
})

test("a new DJ's first batch is seeded ahead of any room, and its first room starts from it", async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const cache = new MemoryLookupCache()
  const asked: { roomId?: string; ownerId?: string; dj: string }[] = []
  let release: () => void = () => {}
  const reseedGate = new Promise<void>((resolve) => (release = resolve))
  const picker = createDjPicker({
    ideas: async (input) => {
      asked.push({ roomId: input.roomId, ownerId: input.ownerId, dj: input.dj })
      if (asked.length > 1) await reseedGate
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    cache,
    logger,
  })
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.deepEqual(asked, [{ roomId: undefined, ownerId: 'owner-1', dj: 'DJ Pop punk' }])
  // Seeding again while the seed is fresh asks nothing.
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.equal(asked.length, 1)
  // The room's first pick starts from the seed at once (the reseed is still
  // waiting on the AI), and the next room for this DJ gets a fresh seed.
  const pick = await picker.next(request({ ownerId: 'owner-1' }))
  assert.equal(pick?.track.id, 'b182')
  assert.equal(asked.length, 2, 'taking the seed starts a fresh one in the background')
  assert.equal(asked[1].ownerId, 'owner-1')
  release()
  const msgs = sink.lines.map((line) => JSON.parse(line).msg)
  assert.ok(msgs.includes('dj_seed_built'))
  assert.ok(msgs.includes('dj_batch_from_seed'))
  // Another account's room has no seed for its DJ of the same name.
  await picker.next(request({ roomId: 'r9', ownerId: 'owner-2' }))
  assert.equal(asked.at(-1)?.ownerId, 'owner-2')
})

test("forgetting a DJ's seed (its style or prompt changed) means the next seed is built afresh", async () => {
  const cache = new MemoryLookupCache()
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    cache,
  })
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  await picker.forget({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.equal(asked, 2)
})

test("a DJ's seed lasts dj.seedTtlMs, then the next seed is built afresh", async (t) => {
  setConfigForTesting({ dj: { seedTtlMs: 1000 } })
  t.after(resetConfigForTesting)
  let now = 0
  const cache = new MemoryLookupCache({ clock: () => now })
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    cache,
    clock: () => now,
  })
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  now = 999
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.equal(asked, 1, 'still fresh just inside the setting')
  now = 1000
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.equal(asked, 2, 'expired at the setting: built again')
})

test('an idea the room already has is skipped by title and artist, without a Spotify lookup', async () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const looked: string[] = []
  const picker = createDjPicker({
    ideas: async () => popPunk,
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find: async (title, artist) => (looked.push(title), find(title, artist)),
    logger,
  })
  const pick = await picker.next(
    request({
      // Played or queued already, written as the room's records have them.
      inRoom: [
        { title: 'All the Small Things', artist: 'blink-182' },
        { title: 'Africa', artist: 'Toto' },
      ],
    }),
  )
  assert.equal(pick?.track.id, 'nfg')
  assert.deepEqual(looked, ['My Friends Over You'], 'no lookup for songs the room has')
  const skipped = sink.lines
    .map((line) => JSON.parse(line))
    .filter((record) => record.msg === 'dj_batch_idea_skipped')
  assert.deepEqual(
    skipped.map((record) => [record.title, record.reason]),
    [
      ['All the Small Things', 'in_room'],
      ['Africa', 'in_room'],
    ],
  )
})

test('a batch is kept for dj.batchTtlMs (14 days by default), not 30 minutes', async (t) => {
  t.after(resetConfigForTesting)
  let now = 0
  let asked = 0
  const options = {
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }: { ideas: PickIdea[] }) => ideas.map((_, index) => index),
    find,
    clock: () => now,
  }
  const picker = createDjPicker({ ...options, cache: new MemoryLookupCache({ clock: () => now }) })
  await picker.next(request())
  now = 31 * 60 * 1000
  await picker.next(request())
  assert.equal(asked, 1, 'still the same batch after 31 minutes')

  setConfigForTesting({ dj: { batchTtlMs: 1000 } })
  now = 0
  asked = 0
  const short = createDjPicker({ ...options, cache: new MemoryLookupCache({ clock: () => now }) })
  await short.next(request())
  now = 999
  await short.next(request())
  assert.equal(asked, 1)
  now = 1000
  await short.next(request())
  assert.equal(asked, 2, 'expired at the setting')
})

test("a pick that can't wait returns at once while the batch is being built, then uses it", async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => {
      asked++
      await gate
      return popPunk
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  picker.warm({ roomId: 'r1', dj: 'DJ Pop punk' })
  const started = Date.now()
  assert.equal(await picker.next(request({ wait: false })), null)
  assert.equal(await picker.next(request({ wait: false })), null)
  assert.ok(Date.now() - started < 100, 'neither pick waited for the AI')
  assert.equal(asked, 1, 'one batch is built, not one per pick')
  release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal((await picker.next(request({ wait: false })))?.track.id, 'b182')
  assert.equal(asked, 1)
})

test("a pick that can't wait and finds no batch starts one in the background", async () => {
  let asked = 0
  const picker = createDjPicker({
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  assert.equal(await picker.next(request({ wait: false })), null)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(asked, 1)
  assert.equal((await picker.next(request({ wait: false })))?.track.id, 'b182')
})

test("editing a DJ's style or prompt retires every room's batch for it, even after a restart", async () => {
  const cache = new MemoryLookupCache()
  let version = djVersion('Pop punk', 'You are DJ Detention.')
  let asked = 0
  const options = {
    ideas: async () => (asked++, popPunk),
    fits: async ({ ideas }: { ideas: PickIdea[] }) => ideas.map((_, index) => index),
    find,
    cache,
    version: async () => version,
  }
  const picker = createDjPicker(options)
  await picker.next(request())
  assert.equal(asked, 1)
  // Same DJ, same style: a restarted server carries on from the cache.
  await createDjPicker(options).next(request())
  assert.equal(asked, 1)
  // The DJ's style changes: old batches no longer fit, here or after a restart.
  version = djVersion('Norwegian black metal', 'You are DJ Detention.')
  await picker.next(request())
  assert.equal(asked, 2, 'the edited DJ gets a new batch')
  version = djVersion('Norwegian black metal', 'Cold and grim.')
  await createDjPicker(options).next(request())
  assert.equal(asked, 3, 'a new prompt retires the cached batch too')
  assert.notEqual(djVersion('a', 'b'), djVersion('a', 'c'))
  assert.equal(djVersion('a', 'b'), djVersion('a', 'b'))
})

test("a slow batch for the room's previous DJ never replaces the new DJ's batch", async () => {
  let releaseOld: () => void = () => {}
  const oldGate = new Promise<void>((resolve) => (releaseOld = resolve))
  const asked: string[] = []
  const picker = createDjPicker({
    ideas: async ({ dj }) => {
      asked.push(dj)
      if (dj === 'DJ Old') await oldGate
      return dj === 'DJ Old'
        ? [{ title: 'Africa', artist: 'TOTO' }]
        : [{ title: 'Fat Lip', artist: 'Sum 41' }]
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
  })
  picker.warm({ roomId: 'r1', dj: 'DJ Old' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  // The DJ changes while the old batch is still being built.
  picker.warm({ roomId: 'r1', dj: 'DJ New' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(asked, ['DJ Old', 'DJ New'], "the new DJ's batch starts at once")
  releaseOld()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const pick = await picker.next(request({ dj: 'DJ New', wait: false }))
  assert.equal(pick?.track.id, 'sum')
})

test('editing a DJ while its seed is being built discards that seed for a new one (#321)', async () => {
  const cache = new MemoryLookupCache()
  let style = 'old'
  let releaseOld: () => void = () => {}
  const oldGate = new Promise<void>((resolve) => (releaseOld = resolve))
  const asked: string[] = []
  const picker = createDjPicker({
    ideas: async () => {
      const asking = style
      asked.push(asking)
      if (asking === 'old') await oldGate
      return asking === 'old'
        ? [{ title: 'Africa', artist: 'TOTO' }]
        : [{ title: 'Fat Lip', artist: 'Sum 41' }]
    },
    fits: async ({ ideas }) => ideas.map((_, index) => index),
    find,
    cache,
  })
  const oldSeed = picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  // The DJ is edited while its old-style seed is still on its way.
  style = 'new'
  await picker.forget({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  await picker.seed({ ownerId: 'owner-1', dj: 'DJ Pop punk' })
  assert.deepEqual(asked, ['old', 'new'], 'the edit starts a new seed instead of reusing the old')
  releaseOld()
  await oldSeed
  const pick = await picker.next(request({ ownerId: 'owner-1' }))
  assert.equal(pick?.track.id, 'sum', 'the room starts from the new-style seed')
})
