import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PLAYBACK_EVENTS_PATH,
  VOLUME_TELEMETRY_DEBOUNCE_MS,
  addRequest,
  applyTransportVolume,
  createDebouncedEmitter,
  emitPlaybackEvent,
  normaliseVolumePercent,
  togglePauseResume,
  type RoomApiCall,
  type TransportHandle,
} from './transport.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function recordingHandle(behaviour: 'works' | 'pause-fails' = 'works') {
  const calls: string[] = []
  const volumes: number[] = []
  const handle: TransportHandle = {
    pause: async () => {
      calls.push('pause')
      if (behaviour === 'pause-fails') throw new Error('device gone')
    },
    resume: () => {
      calls.push('resume')
    },
    setVolume: (volume: number) => {
      volumes.push(volume)
    },
    stop: () => {
      calls.push('stop')
    },
  }
  return { handle, calls, volumes }
}

test('the playback-event path and debounce window are canonical named constants', () => {
  assert.equal(PLAYBACK_EVENTS_PATH, '/api/party/playback/events')
  assert.equal(VOLUME_TELEMETRY_DEBOUNCE_MS, 500)
})

test('playback telemetry selects the open room without sending a host key or a bearer', async () => {
  let url = ''
  let method = ''
  let body = ''
  let authorization = ''
  let hostKey = ''
  let contentType = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input)
    method = init?.method ?? ''
    const headers = new Headers(init?.headers as HeadersInit)
    authorization = headers.get('authorization') ?? ''
    hostKey = headers.get('x-host-key') ?? ''
    contentType = headers.get('content-type') ?? ''
    body = String(init?.body)
    return Response.json({}, { status: 201 })
  }) as typeof fetch

  const recorded = await emitPlaybackEvent(
    'host-room',
    { kind: 'pause', trackId: 'sp-red-1', positionMs: 61000, durationMs: 200000 },
    fetcher,
  )
  assert.equal(recorded, true)
  assert.equal(url, PLAYBACK_EVENTS_PATH + '?room=host-room')
  assert.equal(method, 'POST')
  assert.equal(contentType, 'application/json')
  assert.equal(authorization, '')
  assert.equal(hostKey, '')
  // Only what the player knows travels from the client: the server verifies
  // membership and derives the actor, the DJ, its style and the song's source.
  assert.deepEqual(JSON.parse(body), {
    kind: 'pause',
    trackId: 'sp-red-1',
    positionMs: 61000,
    durationMs: 200000,
  })
})

test('guest playback uses the admitted room, not the owner default or a saved invitation', async () => {
  let url = ''
  let hostKey: string | null = 'sentinel'
  let authorization: string | null = 'sentinel'
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input)
    const headers = new Headers(init?.headers as HeadersInit)
    hostKey = headers.get('x-host-key')
    authorization = headers.get('authorization')
    return Response.json({}, { status: 201 })
  }) as typeof fetch

  const recorded = await emitPlaybackEvent(
    'invited&room',
    { kind: 'skip', trackId: 'sp-sun-1' },
    fetcher,
  )
  assert.equal(recorded, true)
  assert.equal(url, PLAYBACK_EVENTS_PATH + '?room=invited%26room')
  assert.equal(authorization, null)
  assert.equal(hostKey, null, 'a joined guest never presents a host key')
})

test('emitPlaybackEvent never throws and reports failures honestly', async () => {
  const serverError = (async () =>
    Response.json({ error: 'boom' }, { status: 500 })) as typeof fetch
  assert.equal(
    await emitPlaybackEvent('room', { kind: 'play', trackId: 't-1' }, serverError),
    false,
  )

  const networkFailure = (async () => {
    throw new Error('offline')
  }) as typeof fetch
  assert.equal(
    await emitPlaybackEvent('room', { kind: 'volume', trackId: 't-1' }, networkFailure),
    false,
  )
})

test('togglePauseResume pauses playing audio and emits the pause event', async () => {
  const { handle, calls } = recordingHandle()
  const emitted: string[] = []
  const paused = await togglePauseResume(handle, false, (kind) => emitted.push(kind))
  assert.equal(paused, true)
  assert.deepEqual(calls, ['pause'])
  assert.deepEqual(emitted, ['pause'])
})

test('togglePauseResume resumes paused audio and emits the resume event', async () => {
  const { handle, calls } = recordingHandle()
  const emitted: string[] = []
  const paused = await togglePauseResume(handle, true, (kind) => emitted.push(kind))
  assert.equal(paused, false)
  assert.deepEqual(calls, ['resume'])
  assert.deepEqual(emitted, ['resume'])
})

test('togglePauseResume returns null without emitting when playback is not controllable', async () => {
  const emitted: string[] = []
  // Playback without a device carries no controls.
  assert.equal(await togglePauseResume(null, false, (kind) => emitted.push(kind)), null)
  assert.equal(await togglePauseResume({}, false, (kind) => emitted.push(kind)), null)
  assert.equal(
    await togglePauseResume({ resume: () => {} }, true, (kind) => emitted.push(kind)),
    null,
  )
  assert.deepEqual(emitted, [])
})

test('togglePauseResume keeps the prior state and stays silent when the control fails', async () => {
  const { handle } = recordingHandle('pause-fails')
  const emitted: string[] = []
  assert.equal(await togglePauseResume(handle, false, (kind) => emitted.push(kind)), false)
  assert.deepEqual(emitted, [], 'a failed manipulation is never recorded as telemetry')
})

test('normaliseVolumePercent clamps to the 0–100 range', () => {
  assert.equal(normaliseVolumePercent(-5), 0)
  assert.equal(normaliseVolumePercent(0), 0)
  assert.equal(normaliseVolumePercent(42), 42)
  assert.equal(normaliseVolumePercent(100), 100)
  assert.equal(normaliseVolumePercent(150), 100)
  assert.equal(normaliseVolumePercent(Number.NaN), 0)
})

test('applyTransportVolume scales the clamped percent to a player fraction', async () => {
  const { handle, volumes } = recordingHandle()
  assert.equal(await applyTransportVolume(handle, 40), true)
  assert.deepEqual(volumes, [0.4])
  assert.equal(await applyTransportVolume(handle, 150), true)
  assert.deepEqual(volumes, [0.4, 1])
  assert.equal(await applyTransportVolume(null, 40), false)
  assert.equal(await applyTransportVolume({}, 40), false)
  assert.deepEqual(volumes, [0.4, 1], 'an uncontrollable session never receives volume changes')
})

test('createDebouncedEmitter coalesces bursts into one emission and cancels cleanly', async () => {
  let count = 0
  const emitter = createDebouncedEmitter(() => {
    count++
  }, 20)
  emitter.schedule()
  emitter.schedule()
  emitter.schedule()
  assert.equal(count, 0, 'nothing emits inside the debounce window')
  await sleep(60)
  assert.equal(count, 1)
  emitter.schedule()
  await sleep(60)
  assert.equal(count, 2)
  emitter.schedule()
  emitter.cancel()
  await sleep(60)
  assert.equal(count, 2, 'a cancelled schedule never emits')
})

test('addRequest can queue a DJ pick, keeping the flag on a revision retry', async () => {
  const track = {
    id: 'sp-1',
    provider: 'spotify' as const,
    uri: 'spotify:track:sp1',
    title: 'Two Past Midnight',
    artist: 'The Afterhours',
  }
  const room = { id: 'room-1', dj: 'Steel DJ', revision: 3 }
  const posts: object[] = []
  const call = (async (path: string, _roomId: string, body?: object) => {
    if (path === 'party') return { ...room, revision: 4 }
    posts.push(body ?? {})
    if (posts.length === 1) throw Object.assign(new Error('conflict'), { status: 409 })
    return { ...room, revision: 5 }
  }) as RoomApiCall
  await addRequest(call, room, track, { djPick: true })
  assert.deepEqual(posts, [
    { track, revision: 3, djPick: true },
    { track, revision: 4, djPick: true },
  ])
})

test('addRequest sends no DJ pick flag for ordinary requests', async () => {
  const track = {
    id: 'sp-2',
    provider: 'spotify' as const,
    uri: 'spotify:track:sp2',
    title: 'Sun Room',
    artist: 'Mira Lane',
  }
  const posts: object[] = []
  const call = (async (_path: string, _roomId: string, body?: object) => {
    posts.push(body ?? {})
    return { id: 'room-1', dj: 'Rusty', revision: 2 }
  }) as RoomApiCall
  await addRequest(call, { id: 'room-1', dj: 'Rusty', revision: 1 }, track)
  assert.deepEqual(posts, [{ track, revision: 1 }])
})
