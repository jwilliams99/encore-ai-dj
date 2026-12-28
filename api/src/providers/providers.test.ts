import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { json } from '../test-utils.ts'
import { SpotifyRateLimitError, resetSpotifyRateLimitForTesting } from './rate-limit.ts'
import { MemoryLookupCache } from '../cache/lookup-cache.ts'
import { createLogger, createMemorySink } from '../logging/index.ts'

// A faked 429 pauses Spotify calls app-wide; never let it reach the next test.
afterEach(resetSpotifyRateLimitForTesting)
import { MAX_SYNCED_PLAYLISTS, MAX_TRACKS_PER_PLAYLIST } from '@encore/contracts'
import {
  chooseVersion,
  isPlayableRoomTrack,
  listenbrainzRecent,
  providerPolicy,
  resolveSpotifyTrack,
  spotifyPlaylists,
  SpotifyInsufficientScopeError,
  spotifyRecent,
} from './index.ts'

test('provider policy keeps display, AI and playable boundaries separate', () => {
  // Spotify listening data stays display-only and non-AI-eligible
  assert.equal(providerPolicy.spotify.usage, 'display_only')
  assert.equal(providerPolicy.spotify.aiEligible, false)
  assert.equal(providerPolicy.spotify.playable, false)
  assert.equal(providerPolicy.listenbrainz.usage, 'ai_eligible')
  assert.equal(providerPolicy.listenbrainz.aiEligible, true)
  assert.equal(providerPolicy.listenbrainz.playable, false)
  // Resolved real Spotify tracks are the only playable audio source
  assert.equal(providerPolicy.spotifyPlayback.usage, 'playable_audio')
  assert.equal(providerPolicy.spotifyPlayback.aiEligible, false)
  assert.equal(providerPolicy.spotifyPlayback.playable, true)
  assert.equal(isPlayableRoomTrack({ provider: 'spotify' }), true)
  assert.equal(isPlayableRoomTrack({ provider: 'deezer' }), false)
  assert.equal(isPlayableRoomTrack({ provider: 'catalogue' }), false)
  // MU2b: playlist-derived sources become aiEligible within narrow scope; every other Spotify surface stays display-only
  assert.equal(providerPolicy.spotifyPlaylistDerived.usage, 'ai_eligible')
  assert.equal(providerPolicy.spotifyPlaylistDerived.aiEligible, true)
  assert.equal(providerPolicy.spotifyPlaylistDerived.playable, false)
})

test('spotifyRecent maps, trims and deduplicates recent tracks', async () => {
  let requested = ''
  let authorization = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requested = String(input)
    authorization = new Headers(init?.headers).get('authorization') ?? ''
    return json({
      items: [
        {
          played_at: '2026-03-15T10:00:00.000Z',
          track: {
            id: 't1',
            name: '  Song One  ',
            artists: [{ name: 'Artist A' }, { name: 'Artist B' }],
          },
        },
        {
          played_at: '2026-03-15T10:00:00.000Z',
          track: { id: 't1', name: 'Song One', artists: [{ name: 'Artist A' }] },
        },
        {
          played_at: '2026-03-15T09:00:00.000Z',
          track: { id: 't1', name: 'Song One', artists: [{ name: 'Artist A' }] },
        },
        {
          played_at: '2026-03-15T08:00:00.000Z',
          track: { id: 't2', name: 'Song Two', artists: [{ name: 'Artist C' }] },
        },
      ],
    })
  }) as typeof fetch
  const items = await spotifyRecent('spotify-token', fetcher)
  assert.equal(requested, 'https://api.spotify.com/v1/me/player/recently-played?limit=20')
  assert.equal(authorization, 'Bearer spotify-token')
  assert.deepEqual(items, [
    { id: 't1', title: 'Song One', artist: 'Artist A', playedAt: '2026-03-15T10:00:00.000Z' },
    { id: 't1', title: 'Song One', artist: 'Artist A', playedAt: '2026-03-15T09:00:00.000Z' },
    { id: 't2', title: 'Song Two', artist: 'Artist C', playedAt: '2026-03-15T08:00:00.000Z' },
  ])
})

test('spotifyRecent returns empty list and throws on provider failures or malformed data', async () => {
  const empty = (async () => json({ items: [] })) as typeof fetch
  assert.deepEqual(await spotifyRecent('token', empty), [])
  for (const status of [401, 403, 500]) {
    const failing = (async () => json({ error: 'provider' }, status)) as typeof fetch
    await assert.rejects(() => spotifyRecent('token', failing))
  }
  // A 429 is Spotify's rate limit, reported as such.
  const limited = (async () => json({ error: 'provider' }, 429)) as typeof fetch
  await assert.rejects(() => spotifyRecent('token', limited), SpotifyRateLimitError)
  resetSpotifyRateLimitForTesting()
  const malformed = (async () => json({ items: [{ track: { id: 'x' } }] })) as typeof fetch
  await assert.rejects(() => spotifyRecent('token', malformed))
  const timeout = (async () => {
    throw new DOMException('timed out', 'TimeoutError')
  }) as typeof fetch
  await assert.rejects(() => spotifyRecent('token', timeout))
})

test('listenbrainzRecent maps listen metadata with bounded opaque evidence IDs', async () => {
  let requested = ''
  const fetcher = (async (input: RequestInfo | URL) => {
    requested = String(input)
    return json({
      payload: {
        listens: [
          {
            listened_at: 1710500400,
            track_metadata: { track_name: 'Red Lights', artist_name: 'The Afterhours' },
          },
          {
            listened_at: 1710500400,
            track_metadata: { track_name: 'red lights', artist_name: 'the afterhours' },
          },
          {
            listened_at: '2026-03-15T11:00:00.000Z',
            track_metadata: { track_name: 'Low Orbit', artist_name: 'Astral Club' },
          },
          { listened_at: 1710504000, track_metadata: { track_name: 'Missing Artist' } },
        ],
      },
    })
  }) as typeof fetch
  const items = await listenbrainzRecent('test user', fetcher)
  assert.equal(requested, 'https://api.listenbrainz.org/1/user/test%20user/listens?count=20')
  assert.deepEqual(items, [
    {
      id: 'lb-1',
      title: 'Red Lights',
      artist: 'The Afterhours',
      playedAt: '2024-03-15T11:00:00.000Z',
    },
    {
      id: 'lb-2',
      title: 'Low Orbit',
      artist: 'Astral Club',
      playedAt: '2026-03-15T11:00:00.000Z',
    },
  ])
})

test('listenbrainzRecent handles empty and failed responses', async () => {
  const empty = (async () => json({ payload: { listens: [] } })) as typeof fetch
  assert.deepEqual(await listenbrainzRecent('listener', empty), [])
  for (const status of [404, 500, 503]) {
    const failing = (async () => json({ error: 'provider' }, status)) as typeof fetch
    await assert.rejects(() => listenbrainzRecent('listener', failing))
  }
  const malformed = (async () => json({ payload: {} })) as typeof fetch
  await assert.rejects(() => listenbrainzRecent('listener', malformed))
  const timeout = (async () => {
    throw new DOMException('timed out', 'TimeoutError')
  }) as typeof fetch
  await assert.rejects(() => listenbrainzRecent('listener', timeout))
})

test('resolveSpotifyTrack resolves track and artist to Spotify URI and preview URL', async () => {
  let requested = ''
  let authorization = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requested = String(input)
    authorization = new Headers(init?.headers).get('authorization') ?? ''
    return json({
      tracks: {
        items: [
          {
            id: 'sp-track-123',
            uri: 'spotify:track:sp-track-123',
            name: 'Since U Been Gone',
            artists: [{ name: 'Kelly Clarkson' }],
            preview_url: 'https://p.scdn.co/mp3-preview/test',
            duration_ms: 188960,
          },
        ],
      },
    })
  }) as typeof fetch

  const resolved = await resolveSpotifyTrack(
    'mock-token',
    'Since U Been Gone',
    'Kelly Clarkson',
    fetcher,
  )
  assert.ok(resolved)
  assert.equal(resolved.id, 'sp-track-123')
  assert.equal(resolved.uri, 'spotify:track:sp-track-123')
  assert.equal(resolved.title, 'Since U Been Gone')
  assert.equal(resolved.artist, 'Kelly Clarkson')
  assert.equal(resolved.previewUrl, 'https://p.scdn.co/mp3-preview/test')
  assert.equal(resolved.durationMs, 188960)
  assert.equal(authorization, 'Bearer mock-token')
  assert.match(requested, /api\.spotify\.com\/v1\/search/)
})

test('resolveSpotifyTrack returns null when no tracks match or provider fails', async () => {
  const empty = (async () => json({ tracks: { items: [] } })) as typeof fetch
  const notFound = await resolveSpotifyTrack('token', 'Unknown Nonexistent Song', 'Nobody', empty)
  assert.equal(notFound, null)

  const failing = (async () => json({ error: 'failed' }, 500)) as typeof fetch
  const failed = await resolveSpotifyTrack('token', 'Song', 'Artist', failing)
  assert.equal(failed, null)
})

test('resolveSpotifyTrack rejects non-matching tracks and returns null instead of wrong track', async () => {
  const fetcher = (async () =>
    json({
      tracks: {
        items: [
          {
            id: 'wrong-track-1',
            uri: 'spotify:track:wrong-track-1',
            name: 'Completely Different Song',
            artists: [{ name: 'Unrelated Artist' }],
            preview_url: null,
            duration_ms: 200000,
          },
        ],
      },
    })) as typeof fetch

  const resolved = await resolveSpotifyTrack(
    'mock-token',
    'Since U Been Gone',
    'Kelly Clarkson',
    fetcher,
  )
  assert.equal(
    resolved,
    null,
    'must not return unrelated track when neither title nor artist matches',
  )
})

test('resolveSpotifyTrack falls back to broader search when field search returns 0 items', async () => {
  const requests: string[] = []
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('track%3A')) {
      return json({ tracks: { items: [] } })
    }
    return json({
      tracks: {
        items: [
          {
            id: 'sp-track-fallback',
            uri: 'spotify:track:sp-track-fallback',
            name: 'Good Luck, Babe!',
            artists: [{ name: 'Chappell Roan' }],
            preview_url: 'https://p.scdn.co/mp3-preview/fallback',
            duration_ms: 218000,
          },
        ],
      },
    })
  }) as typeof fetch

  const resolved = await resolveSpotifyTrack(
    'mock-token',
    'Good Luck, Babe!',
    'Chappell Roan',
    fetcher,
  )

  assert.ok(resolved)
  assert.equal(resolved.id, 'sp-track-fallback')
  assert.equal(resolved.title, 'Good Luck, Babe!')
  assert.equal(resolved.artist, 'Chappell Roan')
  assert.equal(requests.length, 2)
  assert.match(requests[0], /q=track%3A/)
  assert.equal(requests[1].includes('track%3A'), false)
})

// MU0d: playlist fetching is display-and-seed data only. Tracks keep their
// Spotify attribution; local files and null entries never become seedable.
test('spotifyPlaylists fetches bounded playlists and track snapshots with attribution', async () => {
  const urls: string[] = []
  let authorization = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    urls.push(url)
    authorization = new Headers(init?.headers).get('authorization') ?? ''
    if (url.startsWith('https://api.spotify.com/v1/me/playlists')) {
      return json({
        items: [
          { id: 'pl-night', name: '  Late Night Drive  ' },
          { id: 'pl-night', name: 'Duplicate Night' },
          { id: 'pl-morning', name: 'Morning Commute' },
        ],
      })
    }
    if (url.includes('/v1/playlists/pl-night/tracks')) {
      return json({
        items: [
          {
            track: {
              id: 'sp-low-1',
              uri: 'spotify:track:sp-low-1',
              name: ' Low Orbit ',
              artists: [{ name: 'Astral Club' }],
              preview_url: 'https://p.scdn.co/mp3-preview/low',
              duration_ms: 190000,
            },
          },
          { track: null },
          {
            track: {
              id: 'local-1',
              uri: 'spotify:local:local-1',
              name: 'Local File',
              artists: [{ name: 'Nobody' }],
              duration_ms: 1000,
            },
          },
        ],
      })
    }
    if (url.includes('/v1/playlists/pl-morning/tracks')) return json({ items: [] })
    throw new Error('unexpected playlist fetch ' + url)
  }) as typeof fetch

  const playlists = await spotifyPlaylists('playlist-token', fetcher)
  assert.equal(authorization, 'Bearer playlist-token')
  assert.match(urls[0], /^https:\/\/api\.spotify\.com\/v1\/me\/playlists\?limit=20/)
  assert.match(urls[1], /limit=100/)
  assert.equal(playlists.length, 2, 'duplicate playlists are fetched once')
  assert.equal(playlists[0].providerPlaylistId, 'pl-night')
  assert.equal(playlists[0].name, 'Late Night Drive')
  assert.deepEqual(
    playlists[0].tracks,
    [
      {
        providerTrackId: 'sp-low-1',
        uri: 'spotify:track:sp-low-1',
        title: 'Low Orbit',
        artist: 'Astral Club',
        previewUrl: 'https://p.scdn.co/mp3-preview/low',
        durationMs: 190000,
      },
    ],
    'null and non-Spotify (local) tracks are skipped',
  )
  assert.equal(playlists[1].providerPlaylistId, 'pl-morning')
  assert.deepEqual(playlists[1].tracks, [])
})

test('spotifyPlaylists bounds playlists and tracks to the shared limits', async () => {
  const playlistItems = Array.from({ length: MAX_SYNCED_PLAYLISTS + 5 }, (_, i) => ({
    id: 'pl-' + i,
    name: 'Playlist ' + i,
  }))
  const trackItems = Array.from({ length: MAX_TRACKS_PER_PLAYLIST + 5 }, (_, i) => ({
    track: {
      id: 't-' + i,
      uri: 'spotify:track:t-' + i,
      name: 'Track ' + i,
      artists: [{ name: 'Artist ' + i }],
      preview_url: null,
      duration_ms: 1000 + i,
    },
  }))
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('https://api.spotify.com/v1/me/playlists'))
      return json({ items: playlistItems })
    return json({ items: trackItems })
  }) as typeof fetch

  const playlists = await spotifyPlaylists('token', fetcher)
  assert.equal(playlists.length, MAX_SYNCED_PLAYLISTS)
  assert.equal(playlists[0].tracks.length, MAX_TRACKS_PER_PLAYLIST)
})

test('spotifyPlaylists discriminates insufficient scope and fails honestly upstream', async () => {
  // A scope refusal on either fetch surfaces as the re-consent error class so
  // the API can point pre-expansion sessions at the MU0b re-consent path.
  const scoped = (async () =>
    json({ error: { message: 'Insufficient client scope' } }, 403)) as typeof fetch
  await assert.rejects(() => spotifyPlaylists('token', scoped), SpotifyInsufficientScopeError)

  const tracksScoped = (async (input: RequestInfo | URL) => {
    if (String(input).startsWith('https://api.spotify.com/v1/me/playlists'))
      return json({ items: [{ id: 'pl-1', name: 'One' }] })
    return json({ error: { message: 'Insufficient client scope' } }, 403)
  }) as typeof fetch
  await assert.rejects(() => spotifyPlaylists('token', tracksScoped), SpotifyInsufficientScopeError)

  for (const status of [401, 500]) {
    const failing = (async () => json({ error: 'provider' }, status)) as typeof fetch
    await assert.rejects(
      () => spotifyPlaylists('token', failing),
      /Spotify playlists request failed/,
    )
  }
  const limited = (async () => json({ error: 'provider' }, 429)) as typeof fetch
  await assert.rejects(() => spotifyPlaylists('token', limited), SpotifyRateLimitError)
  resetSpotifyRateLimitForTesting()
  const malformed = (async () => json({ items: [{ name: 'Missing ID' }] })) as typeof fetch
  await assert.rejects(() => spotifyPlaylists('token', malformed))
  const timeout = (async () => {
    throw new DOMException('timed out', 'TimeoutError')
  }) as typeof fetch
  await assert.rejects(() => spotifyPlaylists('token', timeout))
})

const recording = (name: string, artist: string, id = 'song') => ({
  name,
  artists: [{ name: artist }],
  id,
  uri: 'spotify:track:' + id,
  duration_ms: 123000,
})
const lookup = (title: string, artist: string, ...items: ReturnType<typeof recording>[]) =>
  resolveSpotifyTrack('token', title, artist, async () => json({ tracks: { items } }))

test('Spotify artwork ignores malformed images without losing a playable recording', async () => {
  const cover = 'https://i.scdn.co/image/cover'
  const images: unknown[] = [{ url: 'https://outside.example/image' }, { url: null }, {}]
  const track = { ...recording('Song', 'Band'), album: { images } }
  assert.equal((await lookup('Song', 'Band', track))?.albumArtUrl, null)
  images.push({ url: cover })
  assert.equal((await lookup('Song', 'Band', track))?.albumArtUrl, cover)
})

test('opener accepts punctuation variants and Unicode without changing recording identity', async () => {
  const tricky = recording("It's Tricky", 'Run - D.M.C.')
  assert.equal((await lookup('its tricky', 'run dmc', tricky))?.uri, tricky.uri)
  assert.equal(
    (await lookup('dont stop believin', 'journey', recording('Don’t Stop Believin’', 'Journey')))
      ?.id,
    'song',
  )
  assert.equal((await lookup('Cafe\u0301', 'ＡＢ', recording('Café', 'AB')))?.id, 'song')
})
test('opener rejects partial titles, covers, incorrect artist and wrong URI', async () => {
  const original = recording('Song', 'Band')
  for (const candidate of [
    recording('Other', 'Band'),
    recording('Song', 'Cover'),
    recording('Song', 'Bandits'),
    recording('Song Live', 'Band'),
    recording('Song (Explicit)', 'Band'),
    { ...original, uri: 'spotify:track:other' },
  ]) {
    assert.equal(await lookup('Song', 'Band', candidate), null, candidate.name)
  }
  // Two versions of the same song: one is chosen (Spotify's first, all else equal).
  assert.equal(
    (await lookup('Song', 'Band', original, recording('Song', 'Band', 'alternate')))?.id,
    'song',
  )
  assert.equal(
    (await lookup('Song', 'Band', recording('Song - 2011 Remaster', 'Band', 'remaster'), original))
      ?.id,
    'song',
  )
  assert.equal((await lookup('Song', 'Band', recording('Song (feat. Guest)', 'Band')))?.id, 'song')
})
test('opener retries a nonempty search with only unrelated hits', async () => {
  let calls = 0
  const track = await resolveSpotifyTrack('token', 'Song', 'Band', async () =>
    json({ tracks: { items: [recording(++calls === 1 ? 'Different' : 'Song', 'Band')] } }),
  )
  assert.equal(track?.title, 'Song')
})

test('opener treats reissues sharing an ISRC as one recording and chooses the explicit edit', async () => {
  const first = {
    ...recording("It's Tricky", 'Run - D.M.C.'),
    external_ids: { isrc: 'USABC1234567' },
    explicit: false,
  }
  const second = { ...first, id: 'reissue', uri: 'spotify:track:reissue' }
  assert.equal((await lookup('its tricky', 'run dmc', first, second))?.id, 'song')
  assert.equal(
    (await lookup('its tricky', 'run dmc', first, { ...second, explicit: true } as typeof second))
      ?.id,
    'reissue',
  )
})

test('resolveSpotifyTrack resolves multi-edition recordings to one version, never rejecting them', async () => {
  const clean = {
    ...recording('Doomswitch', 'Make Them Suffer', 'clean-id'),
    external_ids: { isrc: 'AUNCC2200059' },
    explicit: false,
  }
  const explicit = {
    ...recording('Doomswitch', 'Make Them Suffer', 'explicit-id'),
    external_ids: { isrc: 'AUNCC2200059' },
    explicit: true,
  }
  const res = await resolveSpotifyTrack('token', 'Doomswitch', 'Make Them Suffer', async () =>
    json({ tracks: { items: [clean, explicit] } }),
  )
  assert.equal(res?.id, 'explicit-id')
})

// The songs as Spotify returned them for "Dumpweed" by blink-182 (27 Dec
// 2026): explicit and clean album editions with different ISRCs, a live take
// and compilations. Every order must give the same album edition.
const edition = (id: string, name: string, albumType: string, explicit: boolean, isrc: string) => ({
  ...recording(name, 'blink-182', id),
  explicit,
  external_ids: { isrc },
  album: { album_type: albumType, images: [] },
})
const dumpweed = [
  edition('album-explicit', 'Dumpweed', 'album', true, 'USMC19959117'),
  edition('live', 'Dumpweed - Live/1999', 'album', true, 'USMC10001264'),
  edition('album-clean', 'Dumpweed', 'album', false, 'USMC19959787'),
  edition('compilation', 'Dumpweed', 'compilation', true, 'USMC19959117'),
  edition('single', 'Dumpweed', 'single', true, 'USMC19959117'),
]

test('several versions of a song: one is always chosen, the explicit album edition first', async () => {
  const orders = [
    dumpweed,
    [...dumpweed].reverse(),
    [dumpweed[3], dumpweed[2], dumpweed[4], dumpweed[0]],
  ]
  for (const items of orders) {
    assert.equal((await lookup('Dumpweed', 'blink-182', ...items))?.id, 'album-explicit')
  }
  // Without the album edition: the single, then the compilation.
  assert.equal((await lookup('Dumpweed', 'blink-182', dumpweed[3], dumpweed[4]))?.id, 'single')
  assert.equal((await lookup('Dumpweed', 'blink-182', dumpweed[2], dumpweed[3]))?.id, 'album-clean')
})

test('a song with versions is found, not remembered as missing, and the choice is traced', async () => {
  const cache = new MemoryLookupCache()
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  let searches = 0
  const fetcher = (async () => (searches++, json({ tracks: { items: dumpweed } }))) as typeof fetch
  const first = await resolveSpotifyTrack('token', 'Dumpweed', 'blink-182', fetcher, {
    cache,
    logger,
  })
  const again = await resolveSpotifyTrack('token', 'Dumpweed', 'blink-182', fetcher, {
    cache,
    logger,
  })
  assert.equal(first?.id, 'album-explicit')
  assert.equal(again?.id, 'album-explicit')
  assert.equal(searches, 1, 'the second lookup is served from the cache')
  const chosen = sink.lines
    .map((line) => JSON.parse(line))
    .find((r) => r.msg === 'spotify_track_resolved')
  assert.equal(chosen?.versions, 4)
  assert.equal(chosen?.track_id, 'album-explicit')
  // A song Spotify doesn't have is traced too.
  await resolveSpotifyTrack(
    'token',
    'Mental Misery',
    'Cadaver',
    async () => json({ tracks: { items: [] } }),
    {
      logger,
    },
  )
  const missing = sink.lines
    .map((line) => JSON.parse(line))
    .find((r) => r.msg === 'spotify_track_not_found')
  assert.equal(missing?.title, 'Mental Misery')
})

test('a named-song search asks for providers.trackSearchLimit results, so every version is seen', async () => {
  const urls: string[] = []
  await resolveSpotifyTrack('token', 'Dumpweed', 'blink-182', (async (url: RequestInfo | URL) => {
    urls.push(String(url))
    return json({ tracks: { items: dumpweed } })
  }) as typeof fetch)
  assert.equal(new URL(urls[0]).searchParams.get('limit'), '10')
})

test('a cache hit is traced, so the log shows the Spotify calls the cache saved', async () => {
  const cache = new MemoryLookupCache()
  const sink = createMemorySink()
  const logger = createLogger({ service: 'encore-api', env: 'test', sink, level: 'trace' })
  const fetcher = (async () => json({ tracks: { items: dumpweed } })) as typeof fetch
  await resolveSpotifyTrack('token', 'Dumpweed', 'blink-182', fetcher, { cache, logger })
  await resolveSpotifyTrack('token', 'Dumpweed', 'blink-182', fetcher, { cache, logger })
  const hits = sink.lines
    .map((line) => JSON.parse(line))
    .filter((record) => record.msg === 'spotify_track_cached')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].found, true)
})

test('chooseVersion ranks a missing or unexpected album type after every known type', () => {
  const version = (id: string, albumType: string | undefined, explicit: boolean) => ({
    id,
    explicit,
    album: albumType === undefined ? undefined : { album_type: albumType, images: [] },
  })
  // A known type wins over an unknown one, even when the unknown is explicit.
  assert.equal(
    chooseVersion([version('odd', 'appears_on', true), version('single', 'single', false)]).id,
    'single',
  )
  assert.equal(
    chooseVersion([version('none', undefined, true), version('comp', 'compilation', false)]).id,
    'comp',
  )
  // Among unknown types: explicit first, then Spotify's order.
  assert.equal(
    chooseVersion([version('a', undefined, false), version('b', 'appears_on', true)]).id,
    'b',
  )
  assert.equal(
    chooseVersion([version('a', undefined, true), version('b', undefined, true)]).id,
    'a',
  )
})

test('an album with no album_type, or one that is not text, ranks as unknown', async () => {
  // Album present but no album_type: after the known types.
  assert.equal(
    chooseVersion([
      { id: 'bare', explicit: true, album: { images: [] } },
      { id: 'comp', explicit: false, album: { album_type: 'compilation', images: [] } },
    ]).id,
    'comp',
  )
  // A non-text album_type from Spotify is read as missing, not as an error.
  const odd = {
    ...recording('Song', 'Band', 'odd'),
    explicit: true,
    album: { album_type: 42, images: [] },
  }
  const single = {
    ...recording('Song', 'Band', 'single'),
    explicit: false,
    album: { album_type: 'single', images: [] },
  }
  assert.equal((await lookup('Song', 'Band', odd as never, single as never))?.id, 'single')
})
