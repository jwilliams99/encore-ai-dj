import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApi } from './api.ts'
import { InMemoryMutedTrackRepository } from './repositories/library-telemetry-repository.ts'
import { InMemoryRoomRepository } from './repositories/room-repository.ts'
import { InMemoryQueueRepository } from './repositories/queue-repository.ts'
import type { Auth } from './auth.ts'

function mockHostAuth(user = { id: 'host-1', name: 'Host User' }): Auth {
  return {
    handle: async () => null,
    current: async () => user,
    accessToken: async () => 'test-access-token',
  }
}

// Resolved real-track fixtures (MU0a): rooms carry playable Spotify tracks.
const realTrack = {
  id: 'sp-red-1',
  provider: 'spotify',
  uri: 'spotify:track:spred1',
  title: 'Red Lights',
  artist: 'The Afterhours',
  previewUrl: null,
  durationMs: 210000,
  genre: 'indie dance',
}

const sunTrack = {
  ...realTrack,
  id: 'sp-sun-1',
  uri: 'spotify:track:spsun1',
  title: 'Sun Room',
  artist: 'Mira Lane',
  genre: 'disco',
}

const metalTrack = {
  ...realTrack,
  id: 'sp-metal-1',
  uri: 'spotify:track:spmetal1',
  title: 'Run to the Hills',
  artist: 'Iron Maiden',
  genre: 'heavy metal',
}

test('DJ recommendation strictly excludes active muted tracks', async () => {
  const roomRepo = new InMemoryRoomRepository()
  const queueRepo = new InMemoryQueueRepository(roomRepo)
  const mutedTrackRepo = new InMemoryMutedTrackRepository()
  // Request suggestion searches the room DJ's genre; both hits get muted.
  const searchHit = (track: typeof sunTrack) => ({
    id: track.id,
    name: track.title,
    uri: `spotify:track:${track.id}`,
    artists: [{ name: track.artist }],
    duration_ms: 200000,
  })
  const fetcher = (async () =>
    Response.json({
      tracks: { items: [searchHit(sunTrack), searchHit(metalTrack)] },
    })) as unknown as typeof fetch

  const api = createApi(mockHostAuth(), { roomRepo, queueRepo, mutedTrackRepo, fetcher })
  const createRes = await api(
    new Request('http://localhost/api/party', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ dj: 'Rusty', current: realTrack }),
    }),
  )
  assert.equal(createRes.status, 201)
  const { host } = await createRes.json()
  const recommend = async () =>
    api(
      new Request('http://localhost/api/party/recommendation', {
        method: 'POST',
        headers: {
          'x-host-key': host,
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
    )

  for (const track of [sunTrack, metalTrack]) {
    await mutedTrackRepo.muteTrack({
      accountId: 'host-1',
      trackId: track.id,
      title: track.title,
      artist: track.artist,
    })
  }
  // Everything the search found is muted: no suggestion, never a muted song.
  const none = await recommend()
  assert.equal(none.status, 200)
  assert.equal((await none.json()).track, undefined)

  await mutedTrackRepo.unmuteTrack('host-1', 'sp-sun-1')
  const again = await recommend()
  assert.equal(again.status, 200)
  assert.equal((await again.json()).trackId, 'sp-sun-1')
})
