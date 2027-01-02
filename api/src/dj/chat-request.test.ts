import { test } from 'node:test'
import assert from 'node:assert/strict'
import { djChatActionCardSchema, type DjChatMessage } from '@encore/contracts'
import { createConversationalDjEngine } from './conversational.ts'
import { resolveSpotifyTrack } from '../providers/index.ts'
import { resetConfigForTesting, setConfigForTesting } from '../config/index.ts'

const request = (text: string) => ({
  message: {
    id: 'm',
    sender: 'human',
    roomId: 'r',
    senderId: 'guest',
    senderName: 'Guest',
    mentions: [],
    text,
    createdAt: new Date().toISOString(),
  } satisfies DjChatMessage,
  humansPresent: 2,
  djName: 'Steel DJ',
})
test('direct requests use Spotify, respect addressing and limit, and never invoke a model', async (t) => {
  const searches: string[] = []
  let modelCalls = 0
  setConfigForTesting({ tiers: { free: { djInferencePerUserPerMinute: 2 } } })
  t.after(resetConfigForTesting)
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () => {
      modelCalls++
      return new Response(null, { status: 500 })
    },
    resolveTrack: async (title, artist) => {
      const hit = await resolveSpotifyTrack('mock', title, artist, async (url) => {
        searches.push(new URL(String(url)).searchParams.get('q')!)
        return Response.json({
          tracks: {
            items: [
              {
                name: "It's Tricky",
                artists: [{ name: 'Run - D.M.C.' }],
                id: 'tricky',
                uri: 'spotify:track:tricky',
                duration_ms: 182000,
              },
            ],
          },
        })
      })
      return hit ? { ...hit, provider: 'spotify' } : null
    },
  })
  assert.equal(await engine.handleMessage(request('play its tricky by run dmc')), null)
  for (const text of [
    '@Steel DJ play its tricky by run dmc',
    '@Steel DJ, please find “It’s Tricky” by "Run-D.M.C."',
  ]) {
    const reply = await engine.handleMessage(request(text))
    const card = djChatActionCardSchema.parse(reply?.actionCard)
    assert.equal(card.type, 'queue_suggestion')
    assert.equal(card.track.uri, 'spotify:track:tricky')
    assert.ok(reply?.text.includes(card.track.title) && reply.text.includes(card.track.artist))
  }
  const limited = await engine.handleMessage(request('@Steel DJ queue Song by Band'))
  assert.match(limited?.text ?? '', /minute/)
  assert.deepEqual(searches, [
    'track:its tricky artist:run dmc',
    'track:It’s Tricky artist:Run-D.M.C.',
  ])
  assert.equal(modelCalls, 0)
})
test('direct requests clarify missing, unresolved and failed matches without a model', async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: '', model: '' },
    resolveTrack: async (title) => {
      if (title === 'Failure') throw Error('offline')
      return null
    },
  })
  for (const [text, expected] of [
    ['play "Unknown"', /artist/i],
    // Not on Spotify: the DJ says conversationally that it can't find it.
    ['play Missing by Band', /Missing by Band/],
    ['play Failure by Band', /artist/i],
  ] as const) {
    const reply = await engine.handleMessage({ ...request(text), humansPresent: 1 })
    assert.match(reply?.text ?? '', expected)
    assert.equal(reply?.actionCard, undefined)
  }
})
test('later conversational requests exclude catalogue cards, past DJ text and accepted recordings', async () => {
  let body = ''
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'mock', model: 'test' },
    fetcher: async (_, opts) => {
      body = String(opts?.body)
      return new Response(null, { status: 500 })
    },
  })
  const input = request('@Steel DJ something brighter')
  const track = {
    id: 'CANARY',
    provider: 'spotify' as const,
    uri: 'spotify:track:CANARY',
    title: 'CANARY',
    artist: 'CANARY',
  }
  await engine.handleMessage({
    ...input,
    candidates: [track],
    currentTrack: track,
    chatHistory: [
      { ...input.message, id: 'reply', sender: 'dj', text: 'CANARY' },
      { ...input.message, id: 'earlier', text: '@Steel DJ play CANARY by Band' },
    ],
  })
  assert.match(body, /something brighter/)
  assert.doesNotMatch(body, /CANARY/)
})

test("the chat DJ's fallback pick comes only from its own queue, never the room's history", async () => {
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    // The model is unavailable, so the DJ falls back to its own pick.
    fetcher: async () => new Response(null, { status: 500 }),
  })
  const song = (id: string, title: string, artist: string) => ({
    id,
    provider: 'spotify' as const,
    uri: `spotify:track:${id}`,
    title,
    artist,
  })
  // Played earlier in the room under another DJ.
  const otherDj = song('pp-1', 'I Am Nothing Like You', 'Chunk! No, Captain Chunk!')
  const queued = song('mc-1', 'The Sinner', 'Memphis May Fire')
  const ask = (requests: string[]) =>
    engine.handleMessage({
      ...request('@Steel DJ keep it heavy'),
      djStyle: 'Metalcore',
      candidates: [otherDj, queued],
      requests,
    })
  const withQueue = await ask(['mc-1'])
  assert.equal(withQueue?.actionCard?.type, 'queue_suggestion')
  assert.equal(
    withQueue?.actionCard?.type === 'queue_suggestion' ? withQueue.actionCard.track.id : null,
    'mc-1',
  )
  const empty = await ask([])
  assert.equal(empty?.actionCard, undefined, 'nothing of its own to offer: no card')
})

test('the DJ provider sees only eligible context after the newest admission, even for host questions', async () => {
  const captured: string[] = []
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async (_url, init) => {
      captured.push(String(init?.body))
      return new Response(null, { status: 500 })
    },
  })
  const question = request('@Steel DJ what should we listen to?')
  const chatHistory = ['privateBefore', 'uncertainTime', 'sharedAfter'].map((text, i) => ({
    ...question.message,
    id: String(i),
    text,
    createdAt: new Date(100 + i).toISOString(),
  }))
  for (const senderId of ['host', 'guest']) {
    await engine.handleMessage({
      ...question,
      roomOwnerId: 'host',
      message: { ...question.message, senderId },
      chatHistory,
      contextSince: 102,
    })
  }
  assert.equal(captured.length, 2)
  for (const body of captured) {
    assert.doesNotMatch(body, /privateBefore|uncertainTime/)
    assert.match(body, /sharedAfter/)
  }
})
