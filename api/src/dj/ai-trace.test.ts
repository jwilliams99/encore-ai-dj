import test from 'node:test'
import assert from 'node:assert/strict'
import type { RoomTrack } from '@encore/contracts'
import { resetConfigForTesting, setConfigForTesting } from '../config/index.ts'
import { createLogger, createMemorySink } from '../logging/index.ts'
import { createConversationalDjEngine } from './conversational.ts'

const song: RoomTrack = {
  id: 'mc-1',
  provider: 'spotify',
  uri: 'spotify:track:mc-1',
  title: 'Masochist',
  artist: 'Polaris',
}
const who = { roomId: 'r1', roomOwnerId: 'owner', djName: 'Vex', djStyle: 'metalcore' }

const tracing = () => {
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const calls = () =>
    sink.lines.map((line) => JSON.parse(line)).filter((record) => record.msg === 'dj_ai_call')
  return { logger, calls }
}

test('each DJ AI call is traced with what it was for, how long it took and how it ended', async () => {
  const { logger, calls } = tracing()
  let answer: Response = Response.json({
    choices: [{ message: { content: JSON.stringify({ picks: [] }) } }],
  })
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () => answer,
    logger,
  })
  await engine.pickIdeas({ ...who })
  answer = new Response('busy', { status: 503 })
  await engine.pickFits({ ...who, ideas: [{ title: 'Masochist', artist: 'Polaris' }] })
  await engine.suggestionPitch({ ...who, track: song })
  const traced = calls().map((record) => [record.call, record.outcome, record.status])
  assert.deepEqual(traced, [
    ['pick_ideas', 'ok', 200],
    ['pick_fits', 'http_error', 503],
    ['suggestion_pitch', 'http_error', 503],
  ])
  for (const record of calls()) {
    assert.equal(record.level, 'trace')
    assert.equal(typeof record.ms, 'number')
    assert.equal(record.model, 'mock')
  }
})

test('a DJ AI call refused by the budget or never configured is traced too', async (t) => {
  setConfigForTesting({ tiers: { free: { djInferencePerUserPerMinute: 1 } } })
  t.after(resetConfigForTesting)
  const { logger, calls } = tracing()
  const engine = createConversationalDjEngine({
    openRouter: { apiKey: 'test', model: 'mock' },
    fetcher: async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify({ reply: 'Yes.' }) } }] }),
    logger,
  })
  await engine.suggestionPitch({ ...who, track: song })
  await engine.pickIdeas({ ...who })
  const offline = createConversationalDjEngine({ openRouter: { apiKey: '', model: '' }, logger })
  await offline.pickIdeas({ ...who })
  assert.deepEqual(
    calls().map((record) => [record.call, record.outcome]),
    [
      ['suggestion_pitch', 'ok'],
      ['pick_ideas', 'over_budget'],
      ['pick_ideas', 'not_configured'],
    ],
  )
})
