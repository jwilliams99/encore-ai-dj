import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  changeSchema,
  changeSchemaWithRevision,
  connectionStatusSchema,
  COVER_INTERVAL_MINUTES_CHOICES,
  DEFAULT_COVER_INTERVAL_MINUTES,
  createDjInputSchema,
  customDjSchema,
  evidenceSchema,
  features,
  listenbrainzConsentSchema,
  listeningResponseSchema,
  partySchema,
  presetDjs,
  previewSchema,
  recommendationSchema,
  resolvedSpotifyTrackSchema,
  resolveTrackInputSchema,
  playSpotifyInputSchema,
  roomSchema,
  roomTrackSchema,
  playlistTrackSchema,
  MAX_TRACK_URI_LENGTH,
  MAX_PREVIEW_URL_LENGTH,
  updateCurrentSchema,
  updateDjInputSchema,
  usernameSchema,
  factKindSchema,
  factSchema,
  modelProposalSchema,
  verificationResultSchema,
  musicalDnaPatternSchema,
  musicalDnaSchema,
  insightRequestSchema,
  djChatActionCardSchema,
  searchGenreFor,
} from './index.ts'

const resolvedTrack = {
  id: 'sp-123',
  provider: 'spotify',
  uri: 'spotify:track:sp-123',
  title: 'Since U Been Gone',
  artist: 'Kelly Clarkson',
  previewUrl: 'https://p.scdn.co/preview',
  durationMs: 188960,
  genre: 'pop rock',
}

test('preview schema accepts both coming_soon stubs only', () => {
  for (const feature of features) {
    assert.deepEqual(previewSchema.parse({ feature, status: 'coming_soon', items: [] }), {
      feature,
      status: 'coming_soon',
      items: [],
    })
  }
  assert.equal(
    previewSchema.safeParse({ feature: 'concerts', status: 'live', items: [] }).success,
    false,
  )
  assert.equal(
    previewSchema.safeParse({ feature: 'tickets', status: 'coming_soon', items: [] }).success,
    false,
  )
})

test('room track schema accepts resolved real tracks and rejects everything else', () => {
  assert.deepEqual(roomTrackSchema.parse(resolvedTrack), resolvedTrack)
  assert.equal(
    roomTrackSchema.safeParse({
      id: 'sp-min',
      provider: 'spotify',
      uri: 'spotify:track:sp-min',
      title: 'Minimal',
      artist: 'Artist',
    }).success,
    true,
  )
  assert.equal(roomTrackSchema.safeParse({ ...resolvedTrack, extra: true }).success, false)
  assert.equal(roomTrackSchema.safeParse({ ...resolvedTrack, provider: 'deezer' }).success, false)
  assert.equal(
    roomTrackSchema.safeParse({ ...resolvedTrack, uri: 'deezer:track:1' }).success,
    false,
  )
  assert.equal(roomTrackSchema.safeParse({ ...resolvedTrack, title: '' }).success, false)
  assert.equal(roomTrackSchema.safeParse({ ...resolvedTrack, id: 'x'.repeat(65) }).success, false)
  // Track URIs must fit room_tracks.uri (varchar 128) or the write fails with a 500.
  const uriAt = (length: number) => 'spotify:track:' + 'a'.repeat(length - 'spotify:track:'.length)
  assert.equal(
    roomTrackSchema.safeParse({ ...resolvedTrack, uri: uriAt(MAX_TRACK_URI_LENGTH) }).success,
    true,
  )
  assert.equal(
    roomTrackSchema.safeParse({ ...resolvedTrack, uri: uriAt(MAX_TRACK_URI_LENGTH + 1) }).success,
    false,
  )
  assert.equal(
    roomTrackSchema.safeParse({ ...resolvedTrack, genre: 'x'.repeat(65) }).success,
    false,
  )
  assert.equal(
    roomTrackSchema.safeParse({ ...resolvedTrack, previewUrl: 'not a url' }).success,
    false,
  )
  assert.equal(roomTrackSchema.safeParse({ ...resolvedTrack, previewUrl: null }).success, true)
})

test('room and resolved tracks accept optional artwork only from Spotify image hosts', () => {
  for (const schema of [roomTrackSchema, resolvedSpotifyTrackSchema]) {
    for (const albumArtUrl of [
      'http://i.scdn.co/image/cover',
      'https://i.scdn.co.example.org/image/cover',
      'https://user@i.scdn.co/image/cover',
      'https://i.scdn.co:8080/image/cover',
      'data:image/png;base64,AAAA',
      'invalid',
    ]) {
      assert.equal(schema.safeParse({ ...resolvedTrack, albumArtUrl }).success, false, albumArtUrl)
    }
    for (const albumArtUrl of [
      null,
      'https://i.scdn.co/image/cover',
      'https://mosaic.spotifycdn.com/cover',
    ]) {
      assert.equal(schema.parse({ ...resolvedTrack, albumArtUrl }).albumArtUrl, albumArtUrl)
    }
  }
})

test('room and change schemas carry resolved tracks and accept any DJ name', () => {
  assert.deepEqual(roomSchema.parse({ dj: 'Rusty' }), { dj: 'Rusty' })
  assert.equal(roomSchema.safeParse({ dj: 'Rusty', current: null }).success, true)
  assert.equal(changeSchema.safeParse({ track: null }).success, false)
  assert.equal(updateCurrentSchema.safeParse({ dj: 'Gigi', current: null }).success, false)
  assert.equal(updateCurrentSchema.safeParse({ dj: 'Gigi', revision: 2 }).success, true)
  assert.deepEqual(roomSchema.parse({ dj: 'Rusty', current: resolvedTrack }), {
    dj: 'Rusty',
    current: resolvedTrack,
  })
  // Issue #138 reconciliation: rooms can be hosted by arbitrary DJ names, not only presets
  assert.equal(roomSchema.safeParse({ dj: 'Steel DJ', current: resolvedTrack }).success, true)
  assert.equal(roomSchema.safeParse({ dj: '', current: resolvedTrack }).success, false)
  assert.equal(
    roomSchema.safeParse({ dj: 'Rusty', current: resolvedTrack, extra: true }).success,
    false,
  )
  // Fictional catalogue IDs are no longer valid room or queue payloads
  assert.equal(roomSchema.safeParse({ dj: 'Rusty', current: 'lights' }).success, false)
  assert.equal(changeSchema.safeParse({ track: resolvedTrack }).success, true)
  assert.equal(changeSchema.safeParse({ track: 'sun' }).success, false)
  assert.equal(
    changeSchemaWithRevision.safeParse({ track: resolvedTrack, revision: 2 }).success,
    true,
  )
  assert.equal(
    changeSchemaWithRevision.safeParse({ track: resolvedTrack, revision: -1 }).success,
    false,
  )
  assert.equal(
    updateCurrentSchema.safeParse({ dj: 'Rusty', current: resolvedTrack, revision: 3 }).success,
    true,
  )
  assert.equal(
    updateCurrentSchema.safeParse({ dj: 'Steel DJ', current: resolvedTrack, revision: 3 }).success,
    true,
  )
  assert.equal(
    updateCurrentSchema.safeParse({ dj: 'Rusty', current: 'sun', revision: 3 }).success,
    false,
  )
  assert.equal(
    updateCurrentSchema.safeParse({ dj: 'Rusty', current: resolvedTrack, revision: -1 }).success,
    false,
  )
})

test('party schema carries resolved track metadata beside queue IDs', () => {
  const party = partySchema.parse({
    id: 'room-abc',
    current: 'sp-123',
    currentTrack: resolvedTrack,
    dj: 'Steel DJ',
    requests: ['sp-456'],
    requestTracks: [{ ...resolvedTrack, id: 'sp-456', uri: 'spotify:track:sp-456' }],
    revision: 2,
  })
  assert.equal(party.id, 'room-abc')
  assert.equal(party.currentTrack?.title, 'Since U Been Gone')
  assert.equal(party.requestTracks.length, 1)
  assert.equal(partySchema.safeParse({ ...party, current: null, currentTrack: null }).success, true)
  assert.equal(partySchema.safeParse({ ...party, current: '' }).success, false)
  assert.equal(
    partySchema.safeParse({
      id: 'room-abc',
      current: 'sp-123',
      currentTrack: null,
      dj: 'Rusty',
      requests: [],
      requestTracks: [],
      revision: 1,
    }).success,
    true,
  )
  assert.equal(
    partySchema.safeParse({ current: 'sp-123', dj: 'Rusty', requests: [], revision: 1 }).success,
    false,
  )
  assert.equal(
    partySchema.safeParse({
      current: 'sp-123',
      currentTrack: null,
      dj: 'Rusty',
      requests: [],
      requestTracks: [],
      revision: 1,
    }).success,
    false,
    'party id is required',
  )
})

test('the default DJs are Rusty (rock), Gigi (pop) and Vex (metalcore), each with a persona prompt', () => {
  assert.deepEqual(
    presetDjs.map((preset) => [preset.dj, preset.style]),
    [
      ['Rusty', 'rock'],
      ['Gigi', 'pop'],
      ['Vex', 'metalcore'],
    ],
  )
  for (const preset of presetDjs) {
    assert.deepEqual(Object.keys(preset).sort(), ['dj', 'prompt', 'reason', 'style'])
    assert.equal(
      searchGenreFor(preset.style),
      preset.style,
      `${preset.dj} searches their own genre`,
    )
    assert.ok(preset.reason.length > 0)
    assert.doesNotMatch(preset.reason, /bpm/i)
    assert.ok(
      createDjInputSchema.safeParse({ name: preset.dj, style: preset.style, prompt: preset.prompt })
        .success,
    )
    assert.match(
      preset.prompt,
      new RegExp(`\\b${preset.dj}\\b`),
      `${preset.dj}'s prompt names them`,
    )
    assert.ok(preset.prompt.length >= 200, `${preset.dj}'s prompt gives a real persona`)
  }
})

test('listening and evidence schemas match provider policy shapes', () => {
  const item = { id: 'lb-1', title: 'Red Lights', artist: 'The Afterhours' }
  assert.equal(
    listeningResponseSchema.parse({ provider: 'listenbrainz', usage: 'ai_eligible', items: [item] })
      .usage,
    'ai_eligible',
  )
  assert.equal(evidenceSchema.parse({ ...item, source: 'listenbrainz' }).source, 'listenbrainz')
  assert.equal(
    evidenceSchema.parse({ ...item, source: 'spotify_playlist' }).source,
    'spotify_playlist',
  )
  assert.equal(evidenceSchema.safeParse({ ...item, source: 'spotify' }).success, false)
  assert.equal(
    listeningResponseSchema.safeParse({ provider: 'spotify', usage: 'ai_eligible', items: [] })
      .success,
    false,
  )
})

test('listenbrainz consent schema enforces a strict boolean', () => {
  assert.deepEqual(listenbrainzConsentSchema.parse({ shareForAi: true }), { shareForAi: true })
  assert.equal(listenbrainzConsentSchema.safeParse({ shareForAi: 'yes' }).success, false)
  assert.equal(
    listenbrainzConsentSchema.safeParse({ shareForAi: true, username: 'x' }).success,
    false,
  )
  assert.equal(listenbrainzConsentSchema.safeParse({}).success, false)
})

test('username schema enforces bounded safe characters', () => {
  assert.equal(usernameSchema.safeParse('listener_1').success, true)
  assert.equal(usernameSchema.safeParse('alice-listen.1').success, true)
  assert.equal(usernameSchema.safeParse('').success, false)
  assert.equal(usernameSchema.safeParse('x'.repeat(65)).success, false)
  assert.equal(usernameSchema.safeParse('bad/user').success, false)
  assert.equal(usernameSchema.safeParse('bad user').success, false)
  assert.equal(usernameSchema.safeParse('bad\u0000user').success, false)
})

test('connection status and recommendation schemas validate shapes', () => {
  assert.deepEqual(
    connectionStatusSchema.parse({
      connected: false,
      provider: null,
      username: null,
      shareForAi: false,
    }),
    { connected: false, provider: null, username: null, shareForAi: false },
  )
  assert.equal(
    recommendationSchema.safeParse({
      trackId: 'sun',
      dj: 'Rusty',
      reason: 'Grounded in a shared recent listen.',
      evidenceIds: ['lb-1'],
      source: 'model',
      revision: 3,
    }).success,
    true,
  )
  assert.equal(
    recommendationSchema.safeParse({
      trackId: 'since-u-been-gone',
      title: 'Since U Been Gone',
      artist: 'Kelly Clarkson',
      spotifyUri: 'spotify:track:sp-123',
      previewUrl: 'https://p.scdn.co/preview',
      dj: 'Custom Metalhead',
      reason: 'Shares upbeat tempo and power.',
      evidenceIds: ['lb-1'],
      source: 'model',
      revision: 4,
      track: resolvedTrack,
    }).success,
    true,
  )
  assert.equal(
    resolvedSpotifyTrackSchema.safeParse({
      id: 'sp-123',
      uri: 'spotify:track:sp-123',
      title: 'Since U Been Gone',
      artist: 'Kelly Clarkson',
      previewUrl: 'https://p.scdn.co/preview',
      durationMs: 188960,
    }).success,
    true,
  )
  assert.equal(
    resolveTrackInputSchema.safeParse({
      title: 'Since U Been Gone',
      artist: 'Kelly Clarkson',
    }).success,
    true,
  )
  assert.equal(
    resolveTrackInputSchema.safeParse({
      title: '',
      artist: 'Kelly Clarkson',
    }).success,
    false,
  )
  assert.equal(
    playSpotifyInputSchema.safeParse({
      uri: 'spotify:track:sp-123456789012345678',
      deviceId: 'dev-1',
    }).success,
    true,
  )
  assert.equal(
    playSpotifyInputSchema.safeParse({
      uri: 'invalid-uri-scheme',
    }).success,
    false,
  )
  assert.equal(
    recommendationSchema.safeParse({
      trackId: 'sun',
      dj: 'Rusty',
      reason: 'x',
      evidenceIds: [],
      source: 'other',
      revision: -1,
    }).success,
    false,
  )
})

test('centralized domain and protocol constants are exported and match invariants', async () => {
  const shared = await import('./index.ts')
  assert.equal(shared.MAX_CUSTOM_DJS_PER_ACCOUNT, 20)
  assert.equal(shared.MAX_CUSTOM_DJ_PROMPT_LENGTH, 4000)
  assert.equal(shared.MAX_DJ_REASON_LENGTH, 500)
  assert.equal(shared.MAX_HTTP_BODY_BYTES, 16384)
  assert.equal(shared.INVITATION_TTL_MS, 4 * 60 * 60 * 1000)
  assert.equal(shared.PENDING_RECOMMENDATION_TTL_MS, 4 * 60 * 60 * 1000)
  assert.equal(shared.MAX_PENDING_OAUTH_STATES, 1000)
  assert.equal(shared.MAX_ACTIVE_ROOMS_PER_OWNER, 2)
  assert.equal(shared.MAX_TOTAL_ACTIVE_ROOMS, 100)
  assert.equal(shared.MAX_PROVIDER_RECENT_ITEMS, 20)
  assert.equal(shared.PROVIDER_TIMEOUT_MS, 10000)
  assert.equal(shared.OPENROUTER_TIMEOUT_MS, 15000)
  assert.equal(shared.PLAYER_TOKEN_RATE_LIMIT_PER_MINUTE, 12)
  assert.match(shared.GENRE_CONTINUITY_PROMPT, /genre and musical continuity/i)
})

// MU0b surfaces: the player-token exchange response and the discriminated
// playback failure contract (issue #120) are bounded shared schemas.
test('player token response schema is strict and data-minimal', async () => {
  const shared = await import('./index.ts')
  assert.deepEqual(shared.playerTokenResponseSchema.parse({ token: 'at-1' }), { token: 'at-1' })
  assert.equal(shared.playerTokenResponseSchema.safeParse({ token: '' }).success, false)
  assert.equal(shared.playerTokenResponseSchema.safeParse({}).success, false)
  assert.equal(
    shared.playerTokenResponseSchema.safeParse({ token: 'x'.repeat(4096) }).success,
    true,
  )
  assert.equal(
    shared.playerTokenResponseSchema.safeParse({ token: 'x'.repeat(4097) }).success,
    false,
  )
  assert.equal(
    shared.playerTokenResponseSchema.safeParse({ token: 'at-1', refreshToken: 'rt-1' }).success,
    false,
    'refresh tokens and any extra fields must never leave the server',
  )
})

test('playback failure contract discriminates upstream Spotify failures', async () => {
  const shared = await import('./index.ts')
  assert.deepEqual(
    [...shared.PLAYBACK_FAILURE_REASONS],
    [
      'no_active_device',
      'rate_limited',
      'insufficient_scope',
      'premium_required',
      'upstream_error',
    ],
    'issue #120 requires every upstream failure class to be distinguishable',
  )
  const failure = { played: false, reason: 'rate_limited', error: 'Spotify is rate-limiting' }
  assert.deepEqual(shared.playFailureResponseSchema.parse(failure), failure)
  assert.equal(
    shared.playFailureResponseSchema.safeParse({ played: false, reason: 'premium', error: 'x' })
      .success,
    false,
  )
  assert.equal(
    shared.playFailureResponseSchema.safeParse({ played: true, reason: 'rate_limited', error: 'x' })
      .success,
    false,
  )
  assert.equal(
    shared.playFailureResponseSchema.safeParse({ played: false, reason: 'rate_limited', error: '' })
      .success,
    false,
  )
  assert.equal(
    shared.playFailureResponseSchema.safeParse({
      played: false,
      reason: 'rate_limited',
      error: 'x'.repeat(201),
    }).success,
    false,
  )
  assert.equal(
    shared.playFailureResponseSchema.safeParse({ ...failure, extra: true }).success,
    false,
  )
})

test('custom DJ schemas enforce bounded prompt up to MAX_CUSTOM_DJ_PROMPT_LENGTH', () => {
  const valid4000 = 'p'.repeat(4000)
  const invalid4001 = 'p'.repeat(4001)

  assert.equal(createDjInputSchema.safeParse({ name: 'DJ 4K', prompt: valid4000 }).success, true)
  assert.equal(createDjInputSchema.safeParse({ name: 'DJ 4K', prompt: invalid4001 }).success, false)

  assert.equal(updateDjInputSchema.safeParse({ prompt: valid4000 }).success, true)
  assert.equal(updateDjInputSchema.safeParse({ prompt: invalid4001 }).success, false)

  assert.equal(
    customDjSchema.safeParse({
      id: 'dj-1',
      accountId: 'acc-1',
      name: 'DJ 4K',
      prompt: valid4000,
      style: 'Rock',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    }).success,
    true,
  )
  assert.equal(
    customDjSchema.safeParse({
      id: 'dj-1',
      accountId: 'acc-1',
      name: 'DJ 4K',
      prompt: invalid4001,
      style: 'Rock',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    }).success,
    false,
  )
})

// MU0d surfaces: Spotify playlist browse and seeding contracts are bounded,
// strict and display-only; synced playlist content never becomes AI-eligible
// evidence in this merge unit (Decision B ingestion lands in MU2b).
test('playlist contracts are bounded, strict and display-only', async () => {
  const shared = await import('./index.ts')
  assert.equal(shared.MAX_SYNCED_PLAYLISTS, 20)
  assert.equal(shared.MAX_TRACKS_PER_PLAYLIST, 100)
  assert.equal(shared.PLAYLIST_RETENTION_MS, 30 * 24 * 60 * 60 * 1000)

  const track = {
    id: 'sp-low-1',
    uri: 'spotify:track:sp-low-1',
    title: 'Low Orbit',
    artist: 'Astral Club',
    previewUrl: null,
    durationMs: 190000,
  }
  assert.deepEqual(shared.playlistTrackSchema.parse(track), track)
  assert.equal(
    shared.playlistTrackSchema.safeParse({ ...track, uri: 'spotify:local:x' }).success,
    false,
  )
  assert.equal(shared.playlistTrackSchema.safeParse({ ...track, title: '' }).success, false)
  assert.equal(shared.playlistTrackSchema.safeParse({ ...track, extra: true }).success, false)

  const playlist = {
    id: 'row-1',
    provider: 'spotify',
    providerPlaylistId: 'pl-night',
    name: 'Late Night Drive',
    tracks: [track],
    syncedAt: '2026-12-20T00:00:00.000Z',
  }
  assert.deepEqual(shared.playlistSchema.parse(playlist), playlist)
  assert.equal(shared.playlistSchema.safeParse({ ...playlist, provider: 'deezer' }).success, false)
  assert.equal(shared.playlistSchema.safeParse({ ...playlist, extra: true }).success, false)

  const response = { provider: 'spotify', usage: 'display_only', playlists: [playlist] }
  assert.deepEqual(shared.playlistsResponseSchema.parse(response), response)
  // Playlists are display-and-seed only in MU0d: usage can never be ai_eligible.
  assert.equal(
    shared.playlistsResponseSchema.safeParse({ ...response, usage: 'ai_eligible' }).success,
    false,
  )
  assert.equal(
    shared.playlistsResponseSchema.safeParse({ ...response, extra: true }).success,
    false,
  )

  // Bounded limits: more playlists or tracks than the shared constants allow
  // never parse, so oversized provider payloads cannot enter the contract.
  const manyPlaylists = Array.from({ length: shared.MAX_SYNCED_PLAYLISTS + 1 }, (_, i) => ({
    ...playlist,
    id: 'row-' + i,
    providerPlaylistId: 'pl-' + i,
  }))
  assert.equal(
    shared.playlistsResponseSchema.safeParse({ ...response, playlists: manyPlaylists }).success,
    false,
  )
  const manyTracks = Array.from({ length: shared.MAX_TRACKS_PER_PLAYLIST + 1 }, (_, i) => ({
    ...track,
    id: 't-' + i,
    uri: 'spotify:track:t-' + i,
  }))
  assert.equal(shared.playlistSchema.safeParse({ ...playlist, tracks: manyTracks }).success, false)

  assert.deepEqual(shared.playlistSyncResponseSchema.parse({ synced: 2 }), { synced: 2 })
  assert.equal(shared.playlistSyncResponseSchema.safeParse({ synced: -1 }).success, false)
  assert.deepEqual(shared.playlistDeleteResponseSchema.parse({ deleted: 1 }), { deleted: 1 })
  assert.equal(shared.playlistDeleteResponseSchema.safeParse({ deleted: -1 }).success, false)

  // MU2b: playlist preference evidence bounds constants
  assert.equal(shared.MAX_PLAYLIST_EVIDENCE_SIGNALS, 10)
  assert.equal(shared.MAX_PLAYLIST_GENRE_SIGNALS, 5)
})

// MU1 surfaces: the WebSocket party chat transport contracts — a bounded
// message with human and DJ senders, room binding and parsed mentions, the
// server→client frame envelope and the client→server send frame.
test('dj chat message schema binds room, sender class and bounded text and mentions', async () => {
  const shared = await import('./index.ts')
  const message = {
    id: 'msg-1',
    roomId: 'room-1',
    sender: 'human',
    senderId: 'acc-host',
    senderName: 'Host',
    text: 'Hey @Rusty play something loud',
    mentions: ['Rusty'],
    createdAt: '2026-12-20T00:00:00.000Z',
  }
  assert.deepEqual(shared.djChatMessageSchema.parse(message), message)
  // DJ senders carry the room's DJ identity; both sender classes share the shape.
  assert.equal(
    shared.djChatMessageSchema.parse({
      ...message,
      sender: 'dj',
      senderId: 'Rusty',
      senderName: 'Rusty',
    }).sender,
    'dj',
  )
  assert.equal(
    shared.djChatMessageSchema.safeParse({ ...message, sender: 'system' }).success,
    false,
  )
  assert.equal(shared.djChatMessageSchema.safeParse({ ...message, extra: true }).success, false)
  assert.equal(shared.djChatMessageSchema.safeParse({ ...message, text: '' }).success, false)
  assert.equal(
    shared.djChatMessageSchema.safeParse({
      ...message,
      text: 'x'.repeat(shared.MAX_CHAT_MESSAGE_LENGTH),
    }).success,
    true,
  )
  assert.equal(
    shared.djChatMessageSchema.safeParse({
      ...message,
      text: 'x'.repeat(shared.MAX_CHAT_MESSAGE_LENGTH + 1),
    }).success,
    false,
  )
  assert.equal(shared.djChatMessageSchema.safeParse({ ...message, roomId: '' }).success, false)
  assert.equal(
    shared.djChatMessageSchema.safeParse({
      ...message,
      mentions: Array.from({ length: shared.MAX_CHAT_MENTIONS + 1 }, (_, i) => `name${i}`),
    }).success,
    false,
  )
})

test('dj chat frame envelopes discriminate message, presence and error frames', async () => {
  const shared = await import('./index.ts')
  const message = {
    id: 'msg-1',
    roomId: 'room-1',
    sender: 'human',
    senderId: 'acc-host',
    senderName: 'Host',
    text: 'hello',
    mentions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
  }
  assert.deepEqual(shared.djChatResponseSchema.parse({ type: 'message', message }), {
    type: 'message',
    message,
  })
  assert.deepEqual(
    shared.djChatResponseSchema.parse({ type: 'presence', roomId: 'room-1', humans: 2 }),
    {
      type: 'presence',
      roomId: 'room-1',
      humans: 2,
    },
  )
  assert.equal(
    shared.djChatResponseSchema.safeParse({ type: 'presence', roomId: 'room-1', humans: -1 })
      .success,
    false,
  )
  assert.deepEqual(
    shared.djChatResponseSchema.parse({
      type: 'error',
      code: 'rate_limited',
      message: 'Slow down',
    }),
    { type: 'error', code: 'rate_limited', message: 'Slow down' },
  )
  assert.equal(
    shared.djChatResponseSchema.safeParse({ type: 'error', code: 'unknown_code', message: 'x' })
      .success,
    false,
  )
  assert.equal(shared.djChatResponseSchema.safeParse({ type: 'message' }).success, false)
  assert.equal(shared.djChatResponseSchema.safeParse({ type: 'unknown' }).success, false)
  // The client→server envelope is a single bounded send frame; sender identity
  // and room binding are server-derived, never client-asserted.
  assert.deepEqual(shared.djChatRequestSchema.parse({ type: 'send', text: ' hi ' }), {
    type: 'send',
    text: 'hi',
  })
  assert.equal(shared.djChatRequestSchema.safeParse({ type: 'send', text: '' }).success, false)
  assert.equal(
    shared.djChatRequestSchema.safeParse({
      type: 'send',
      text: 'x'.repeat(shared.MAX_CHAT_MESSAGE_LENGTH + 1),
    }).success,
    false,
  )
  assert.equal(
    shared.djChatRequestSchema.safeParse({ type: 'send', text: 'hi', sender: 'dj' }).success,
    false,
  )
  assert.equal(shared.djChatRequestSchema.safeParse({ type: 'presence', humans: 1 }).success, false)
})

test('canonical mention parser dedupes, caps and bounds @tokens', async () => {
  const shared = await import('./index.ts')
  assert.deepEqual(shared.parseChatMentions('Hey @Rusty play @Gigi after @Rusty'), [
    'Rusty',
    'Gigi',
  ])
  assert.deepEqual(shared.parseChatMentions('@Rusty at the start'), ['Rusty'])
  assert.deepEqual(shared.parseChatMentions('no mentions here'), [])
  assert.deepEqual(shared.parseChatMentions('@ alone is not a mention'), [])
  // Email addresses are not mentions: the @ must not follow a word character.
  assert.deepEqual(shared.parseChatMentions('mail bob@example.com'), [])
  // Tokens stop at the first character outside the bounded mention alphabet.
  assert.deepEqual(shared.parseChatMentions('@Rusty! @Steel-DJ_2?'), ['Rusty', 'Steel-DJ_2'])
  // Unicode DJ names stay mentionable (arbitrary renaming is a Phase 4 contract).
  assert.deepEqual(shared.parseChatMentions('ola @Ünïcode'), ['Ünïcode'])
  const capped = shared.parseChatMentions(
    Array.from({ length: shared.MAX_CHAT_MENTIONS + 5 }, (_, i) => `@name${i}`).join(' '),
  )
  assert.equal(capped.length, shared.MAX_CHAT_MENTIONS)
})

test('chat transport constants are canonical and aligned with the frame cap', async () => {
  const shared = await import('./index.ts')
  assert.equal(shared.MAX_CHAT_MESSAGE_LENGTH, 2048)
  assert.equal(shared.MAX_CHAT_MENTIONS, 10)
  assert.equal(shared.CHAT_RATE_LIMIT_PER_MINUTE, 30)
  assert.equal(shared.PRESENCE_SETTLE_GRACE_MS, 5000)
  // Worst-case UTF-8 text (4 bytes per character) plus envelope overhead must
  // stay inside the MAX_HTTP_BODY_BYTES frame cap the transport enforces.
  assert.ok(shared.MAX_CHAT_MESSAGE_LENGTH * 4 < shared.MAX_HTTP_BODY_BYTES)
})

test('chat persistence and retention constants are canonical (MU1b)', async () => {
  const shared = await import('./index.ts')
  assert.equal(typeof shared.CHAT_MESSAGE_RETENTION_MS, 'number')
  assert.ok(shared.CHAT_MESSAGE_RETENTION_MS > 0)
  assert.equal(typeof shared.MAX_CHAT_MESSAGES_PER_ROOM, 'number')
  assert.ok(shared.MAX_CHAT_MESSAGES_PER_ROOM > 0)
  assert.equal(typeof shared.MAX_CHAT_MESSAGES_PER_PAGE, 'number')
  assert.ok(shared.MAX_CHAT_MESSAGES_PER_PAGE > 0)
})

test('operator prompt, action card and addressing policy contracts are canonical (MU2)', async () => {
  const shared = await import('./index.ts')
  assert.equal(shared.MAX_OPERATOR_PROMPT_LENGTH, 4000)
  assert.equal(shared.DJ_INFERENCE_RATE_LIMIT_PER_USER_PER_MINUTE, 5)
  assert.equal(shared.DJ_INFERENCE_RATE_LIMIT_PER_ROOM_PER_MINUTE, 10)

  const card = {
    type: 'queue_suggestion' as const,
    track: {
      id: 'sp-1',
      provider: 'spotify' as const,
      uri: 'spotify:track:sp-1',
      title: 'Around the World',
      artist: 'Daft Punk',
    },
    reason: 'Audience recommendation',
  }
  assert.deepEqual(shared.djChatActionCardSchema.parse(card), card)

  const messageWithCard = {
    id: 'msg-card',
    roomId: 'room-1',
    sender: 'dj' as const,
    senderId: 'Rusty',
    senderName: 'Rusty',
    text: 'Here is Daft Punk!',
    mentions: [],
    actionCard: card,
    createdAt: '2026-12-20T00:00:00.000Z',
  }
  assert.deepEqual(shared.djChatMessageSchema.parse(messageWithCard), messageWithCard)

  // Addressing policy tests
  assert.equal(shared.isDjAddressed({ text: 'hi', djName: 'Rusty', humansPresent: 1 }), true)
  assert.equal(shared.isDjAddressed({ text: 'hi', djName: 'Rusty', humansPresent: 2 }), false)
  assert.equal(shared.isDjAddressed({ text: 'hi @Rusty', djName: 'Rusty', humansPresent: 2 }), true)
  assert.equal(
    shared.isDjAddressed({ text: 'hi @Steel DJ', djName: 'Steel DJ', humansPresent: 2 }),
    true,
  )
})

test('Phase 8 MU1 fact, proposal, and verification schemas validate correctly', () => {
  // factKindSchema
  assert.equal(factKindSchema.parse('artist_credit_match'), 'artist_credit_match')
  assert.equal(factKindSchema.parse('genre_bridge'), 'genre_bridge')
  assert.equal(factKindSchema.parse('artist_track_count'), 'artist_track_count')
  assert.equal(factKindSchema.parse('tempo_delta'), 'tempo_delta')
  assert.equal(factKindSchema.safeParse('invalid_kind').success, false)

  // factSchema
  const validFact = {
    id: 'f1',
    kind: 'artist_credit_match' as const,
    candidateTrackId: 'sp-1',
    evidenceId: 'lb-1',
    artist: 'The Afterhours',
    trackTitle: 'Red Lights',
    summary: 'Shares artist credit "The Afterhours" with recent listen "Red Lights".',
  }
  assert.deepEqual(factSchema.parse(validFact), validFact)
  assert.equal(factSchema.safeParse({ ...validFact, extraField: 'bad' }).success, false)
  assert.equal(factSchema.safeParse({ id: '', kind: 'artist_credit_match' }).success, false)

  // modelProposalSchema
  const validProposal = {
    candidateId: 'sp-1',
    factIds: ['f1', 'f2'],
    kind: 'artist_credit_match' as const,
    reason: 'Shared artist with recent listening history.',
  }
  assert.deepEqual(modelProposalSchema.parse(validProposal), validProposal)
  assert.equal(modelProposalSchema.safeParse({ ...validProposal, extra: true }).success, false)
  // Default factIds to empty array when omitted
  assert.deepEqual(modelProposalSchema.parse({ candidateId: 'sp-1' }), {
    candidateId: 'sp-1',
    factIds: [],
  })

  // verificationResultSchema
  const validResult = {
    verified: true,
    facts: [validFact],
    reason: 'Shares artist credit "The Afterhours" with recent listen "Red Lights".',
  }
  assert.deepEqual(verificationResultSchema.parse(validResult), validResult)

  const rejectedResult = {
    verified: false,
    facts: [],
    rejectionReason: 'Unknown fact ID cited',
  }
  assert.deepEqual(verificationResultSchema.parse(rejectedResult), rejectedResult)
  assert.equal(verificationResultSchema.safeParse({ ...validResult, extra: true }).success, false)
})

// Phase 8 MU2: Musical DNA private insight contracts.
test('Phase 8 MU2 Musical DNA schemas validate pattern, summary and insight request shapes', () => {
  const pattern = {
    kind: 'repeated_artist' as const,
    description: 'Artist "The Afterhours" appears across 2 tracks in this sample.',
    contributingTrackIds: ['lb-1', 'sp-night-1'],
    count: 2,
  }
  assert.deepEqual(musicalDnaPatternSchema.parse(pattern), pattern)
  assert.equal(musicalDnaPatternSchema.safeParse({ ...pattern, kind: 'unknown' }).success, false)
  assert.equal(
    musicalDnaPatternSchema.safeParse({ ...pattern, description: 'x'.repeat(301) }).success,
    false,
  )
  assert.equal(musicalDnaPatternSchema.safeParse({ ...pattern, count: 0 }).success, false)
  assert.equal(
    musicalDnaPatternSchema.safeParse({ ...pattern, contributingTrackIds: ['x'.repeat(65)] })
      .success,
    false,
  )

  for (const kind of ['repeated_artist', 'genre_breadth', 'style_evolution'] as const) {
    assert.equal(musicalDnaPatternSchema.safeParse({ ...pattern, kind }).success, true)
  }

  const dna = {
    totalTracks: 3,
    uniqueArtists: 2,
    discoveryPosture: 'balanced' as const,
    topGenres: [
      { genre: 'indie dance', count: 2 },
      { genre: 'house', count: 1 },
    ],
    patterns: [pattern],
  }
  assert.deepEqual(musicalDnaSchema.parse(dna), dna)
  assert.equal(musicalDnaSchema.safeParse({ ...dna, totalTracks: -1 }).success, false)
  assert.equal(musicalDnaSchema.safeParse({ ...dna, uniqueArtists: -1 }).success, false)
  assert.equal(musicalDnaSchema.safeParse({ ...dna, discoveryPosture: 'unknown' }).success, false)
  assert.equal(
    musicalDnaSchema.safeParse({
      ...dna,
      topGenres: [{ genre: 'x'.repeat(61), count: 1 }],
    }).success,
    false,
  )
  assert.equal(
    musicalDnaSchema.safeParse({
      ...dna,
      topGenres: [{ genre: 'indie dance', count: 0 }],
    }).success,
    false,
  )

  const emptyDna = {
    totalTracks: 0,
    uniqueArtists: 0,
    discoveryPosture: 'balanced' as const,
    topGenres: [],
    patterns: [],
  }
  assert.deepEqual(musicalDnaSchema.parse(emptyDna), emptyDna)

  assert.deepEqual(insightRequestSchema.parse({ kind: 'dna' }), { kind: 'dna' })
  assert.equal(insightRequestSchema.safeParse({ kind: 'dna', extra: true }).success, false)
  assert.equal(insightRequestSchema.safeParse({}).success, false)
  assert.equal(insightRequestSchema.safeParse({ kind: 'DNA' }).success, false)
})

// DJ cover suggestions: a verified cover card, and the retired connection insight.
test('cover suggestion cards and cover intervals validate; connection insights are gone', () => {
  const track = {
    id: 'sp-adtr-1',
    provider: 'spotify',
    uri: 'spotify:track:spadtr1',
    title: 'Since U Been Gone',
    artist: 'A Day to Remember',
  }
  const card = {
    type: 'cover_suggestion',
    track,
    original: { title: 'Since U Been Gone', artist: 'Kelly Clarkson', year: 2004 },
  }
  assert.deepEqual(djChatActionCardSchema.parse(card), card)
  assert.deepEqual(djChatActionCardSchema.parse({ type: 'cover_suggestion', track }), {
    type: 'cover_suggestion',
    track,
  })
  assert.equal(djChatActionCardSchema.safeParse({ ...card, extra: true }).success, false)
  assert.equal(
    djChatActionCardSchema.safeParse({ ...card, original: { ...card.original, year: 20 } }).success,
    false,
  )
  for (const minutes of COVER_INTERVAL_MINUTES_CHOICES) {
    assert.equal(updateDjInputSchema.safeParse({ coverIntervalMinutes: minutes }).success, true)
  }
  assert.equal(updateDjInputSchema.safeParse({ coverIntervalMinutes: null }).success, true)
  assert.equal(updateDjInputSchema.safeParse({ coverIntervalMinutes: 20 }).success, false)
  assert.ok(COVER_INTERVAL_MINUTES_CHOICES.includes(DEFAULT_COVER_INTERVAL_MINUTES))
  assert.deepEqual(insightRequestSchema.parse({ kind: 'dna' }), { kind: 'dna' })
  assert.equal(
    insightRequestSchema.safeParse({ kind: 'connection', currentTrackId: 'sp-red-1' }).success,
    false,
  )
})

test('model proposals require complete recording details or a single unambiguous ID', () => {
  const trackId = 'x'.repeat(64)
  assert.equal(modelProposalSchema.safeParse({ trackId }).success, true)
  assert.equal(modelProposalSchema.safeParse({ trackId: trackId + 'x' }).success, false)
  assert.equal(modelProposalSchema.safeParse({ title: 'Song', artist: 'Artist' }).success, true)
  for (const value of [
    {},
    { trackId, title: 'Song' },
    { candidateId: trackId, artist: 'Artist' },
    { trackId, candidateId: 'other' },
  ]) {
    assert.equal(modelProposalSchema.safeParse(value).success, false, JSON.stringify(value))
  }
})

test('playlist track URIs and preview links are bounded by their storage columns', () => {
  const track = {
    id: 'sp-1',
    uri: 'spotify:track:abc',
    title: 'Song',
    artist: 'Artist',
    previewUrl: 'https://p.scdn.co/mp3-preview/abc',
  }
  assert.equal(playlistTrackSchema.safeParse(track).success, true)
  assert.equal(
    playlistTrackSchema.safeParse({
      ...track,
      uri: 'spotify:track:' + 'a'.repeat(MAX_TRACK_URI_LENGTH),
    }).success,
    false,
  )
  const longPreview = 'https://p.scdn.co/' + 'a'.repeat(MAX_PREVIEW_URL_LENGTH)
  assert.equal(playlistTrackSchema.safeParse({ ...track, previewUrl: longPreview }).success, false)
})

test("a DJ's style maps to its most specific search genre, or none", () => {
  assert.equal(searchGenreFor('Metalcore'), 'metalcore')
  assert.equal(searchGenreFor('Pop punk'), 'pop punk')
  assert.equal(searchGenreFor('Electronic / Pop'), 'electronic')
  assert.equal(searchGenreFor('indie dance'), 'dance')
  assert.equal(searchGenreFor('Gregorian chant'), null)
  // Metal's own styles search themselves, never plain metal (which Spotify
  // fills with nu metal).
  assert.equal(searchGenreFor('Norwegian black metal'), 'black metal')
  assert.equal(searchGenreFor('Doom metal'), 'doom metal')
  assert.equal(searchGenreFor('Power metal'), 'power metal')
  assert.equal(searchGenreFor('Symphonic metal'), 'symphonic metal')
  assert.equal(searchGenreFor('Progressive metal'), 'progressive metal')
  assert.equal(searchGenreFor('Classic heavy metal'), 'heavy metal')
  assert.equal(searchGenreFor('Nu metal'), 'nu metal')
  assert.equal(searchGenreFor('Deathcore'), 'deathcore')
})
