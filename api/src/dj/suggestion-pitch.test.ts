import test from 'node:test'
import assert from 'node:assert/strict'
import type { RoomTrack } from '@encore/contracts'
import { setConfigForTesting } from '../config/index.ts'
import { createConversationalDjEngine, suggestionPitchTemplate } from './conversational.ts'

const song: RoomTrack = {
  id: 'mc-1',
  provider: 'spotify',
  uri: 'spotify:track:mc-1',
  title: 'Masochist',
  artist: 'Polaris',
}

const input = {
  roomId: 'r1',
  roomOwnerId: 'owner',
  djName: 'Vex',
  djStyle: 'metalcore',
  djPrompt: 'Intense and precise.',
  track: song,
}

test('the suggestion pitch is a short in-character line about only the suggested song', async () => {
  const bodies: { messages: { role: string; content: string }[] }[] = []
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      const reply = 'Polaris build tension like nobody else. This one lifts the whole room.'
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply }) } }] })
    },
  })
  assert.equal(
    await engine.suggestionPitch(input),
    'Polaris build tension like nobody else. This one lifts the whole room.',
  )
  assert.equal(bodies.length, 1)
  const payload = JSON.parse(bodies[0].messages[1].content)
  assert.match(JSON.stringify(payload.userContext), /Intense and precise\./, 'in the DJ persona')
  assert.deepEqual(payload.suggestion, { title: 'Masochist', artist: 'Polaris' })
  assert.match(payload.task, /why/i)
  assert.match(payload.task, /two sentences/i)
  assert.match(payload.task, /do not invent/i)
  for (const key of ['nowPlaying', 'upNext', 'history', 'taste', 'messages'])
    assert.equal(key in payload, false, `a pitch must not carry ${key}`)
})

test('the suggestion pitch falls back to a plain line when the AI is unavailable, fails or is over budget', async () => {
  const plain = suggestionPitchTemplate(song)
  assert.match(plain, /Masochist/)
  assert.match(plain, /Polaris/)
  const offline = createConversationalDjEngine({ openRouter: { apiKey: '', model: 'mock' } })
  assert.equal(await offline.suggestionPitch(input), plain)
  const failing = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () => new Response('nope', { status: 500 }),
  })
  assert.equal(await failing.suggestionPitch(input), plain)
  setConfigForTesting({ tiers: { free: { djInferencePerUserPerMinute: 1 } } })
  let calls = 0
  const budgeted = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () => {
      calls++
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ reply: 'Fits the room.' }) } }],
      })
    },
  })
  assert.equal(await budgeted.suggestionPitch(input), 'Fits the room.')
  assert.equal(await budgeted.suggestionPitch(input), plain)
  assert.equal(calls, 1)
})
