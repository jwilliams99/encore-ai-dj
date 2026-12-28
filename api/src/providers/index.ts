import type { LookupCache } from '../cache/lookup-cache.ts'
import type { Logger } from '../logging/index.ts'
import { SpotifyRateLimitError, spotifyFetch } from './rate-limit.ts'
import { z } from 'zod'
import {
  MAX_LISTENING_TEXT_LENGTH,
  MAX_PREVIEW_URL_LENGTH,
  MAX_TRACK_TEXT_LENGTH,
  MAX_TRACK_URI_LENGTH,
  MAX_PROVIDER_RECENT_ITEMS,
  MAX_SYNCED_PLAYLISTS,
  MAX_TRACKS_PER_PLAYLIST,
  albumArtUrlSchema,
  listeningItemSchema,
  type ListeningItem,
} from '@encore/contracts'
import { config } from '../config/index.ts'

// Policy boundaries: display data, AI-eligible data and playable audio are separate.
export type ProviderPolicy = {
  usage: 'display_only' | 'ai_eligible' | 'playable_audio'
  aiEligible: boolean
  playable: boolean
}
export const providerPolicy = {
  spotify: { usage: 'display_only', aiEligible: false, playable: false },
  spotifyPlayback: { usage: 'playable_audio', aiEligible: false, playable: true },
  spotifyPlaylistDerived: { usage: 'ai_eligible', aiEligible: true, playable: false },
  listenbrainz: { usage: 'ai_eligible', aiEligible: true, playable: false },
} as const satisfies Record<string, ProviderPolicy>

// Rooms carry resolved Spotify tracks only; playback policy gates queue entry.
export function isPlayableRoomTrack(track: { provider: string }): boolean {
  return track.provider === 'spotify' && providerPolicy.spotifyPlayback.playable
}

// Read per call so tests and deployments see the configured values.
const providerTimeoutMs = () => config().providers.timeoutMs
const isSeedableUri = (uri: string) =>
  uri.length <= MAX_TRACK_URI_LENGTH && /^spotify:track:[A-Za-z0-9_-]+$/.test(uri)
const spotifyApi = () => config().providers.spotifyApiBase
const listenBrainzApi = () => config().providers.listenBrainzApiBase
const maxItems = MAX_PROVIDER_RECENT_ITEMS
const maxSyncedPlaylists = MAX_SYNCED_PLAYLISTS
const maxTracksPerPlaylist = MAX_TRACKS_PER_PLAYLIST

const spotifyRecentSchema = z.object({
  items: z.array(
    z.object({
      played_at: z.string().min(1),
      track: z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        artists: z.array(z.object({ name: z.string().min(1) })).min(1),
        album: z.object({ images: z.array(z.object({ url: z.string() })) }).optional(),
      }),
    }),
  ),
})

// Only a cover the shared schema accepts (https, no credentials); otherwise none.
const recentArt = (url: string | undefined) =>
  url && albumArtUrlSchema.safeParse(url).success ? { albumArtUrl: url } : {}

function toPlayedAtIso(value: number | string): string | undefined {
  const date =
    typeof value === 'number' ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString()
}

export async function spotifyRecent(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<ListeningItem[]> {
  const response = await spotifyFetch(
    `${spotifyApi()}/v1/me/player/recently-played?limit=20`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(providerTimeoutMs()),
    },
    fetcher,
  )
  if (!response.ok) throw new Error('Spotify listening request failed')
  const parsed = spotifyRecentSchema.parse(await response.json())
  // Dedupe by track + play time so repeat plays at distinct timestamps survive.
  const seen = new Set<string>()
  const items: ListeningItem[] = []
  for (const entry of parsed.items) {
    const playedAt = toPlayedAtIso(entry.played_at)
    if (!playedAt) continue
    const dedupeKey = `${entry.track.id}\u0000${playedAt}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    items.push(
      listeningItemSchema.parse({
        id: entry.track.id,
        title: entry.track.name.trim().slice(0, MAX_LISTENING_TEXT_LENGTH),
        artist: entry.track.artists[0].name.trim().slice(0, MAX_LISTENING_TEXT_LENGTH),
        playedAt,
        // The cover comes with the play: no extra Spotify call.
        ...recentArt(entry.track.album?.images[0]?.url),
      }),
    )
    if (items.length >= maxItems) break
  }
  return items
}

export type ResolvedSpotifyTrack = {
  id: string
  uri: string
  title: string
  artist: string
  previewUrl: string | null
  durationMs: number
  albumArtUrl?: string | null
}

const spotifySearchSchema = z.object({
  tracks: z.object({
    items: z.array(
      z.object({
        external_ids: z.object({ isrc: z.string().optional() }).optional(),
        explicit: z.boolean().optional(),
        id: z.string().min(1),
        uri: z.string().min(1),
        name: z.string().min(1),
        artists: z.array(z.object({ name: z.string().min(1) })).min(1),
        album: z
          .object({
            images: z.array(z.object({ url: albumArtUrlSchema }).nullable().catch(null)),
            album_type: z.string().optional().catch(undefined),
          })
          .nullish()
          .catch(null),
        preview_url: z.string().nullable().optional(),
        duration_ms: z.number().nonnegative(),
      }),
    ),
  }),
})

// A Spotify search Spotify refused, with its status and short reason for the logs.
export class SpotifySearchError extends Error {
  readonly status: number
  readonly detail: string
  constructor(status: number, detail: string) {
    super('Genre search unavailable')
    this.name = 'SpotifySearchError'
    this.status = status
    this.detail = detail
  }
}

async function spotifyErrorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown } }
    const message = body?.error?.message
    return typeof message === 'string' ? message.slice(0, 200) : ''
  } catch {
    return ''
  }
}

type SearchTrack = z.infer<typeof spotifySearchSchema>['tracks']['items'][number]

const albumArt = (track: SearchTrack) => track.album?.images.find(Boolean)?.url ?? null

const recordingKey = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’‘ʼ.]/gu, '')
    .replace(/[\p{P}\p{Z}\s]+/gu, ' ')
    .trim()

// Prefer the exact edition. Only an unrequested feature credit may be
// omitted. Live, remaster, clean and other edition labels remain significant.
function recordingScore(track: SearchTrack, title: string, artist: string) {
  if (track.uri !== 'spotify:track:' + track.id || !title || !artist) return 0
  const credits = track.artists.map((a) => recordingKey(a.name))
  if (credits[0] !== artist && credits.join(' feat ') !== artist) return 0
  if (recordingKey(track.name) === title) return 2
  const base = track.name.replace(/\s*[([]feat(?:uring)?\.?\s+[^)\]]+[)\]]\s*$/iu, '')
  return recordingKey(base) === title ? 1 : 0
}

// Album editions over singles over compilations (unknown types last).
const ALBUM_TYPE_PREFERENCE = ['album', 'single', 'compilation']

/**
 * The one place a version is chosen when Spotify has several of the same
 * song (explicit and clean, reissues, compilations). It always returns one:
 * the album edition first, then a single, then a compilation; explicit (as
 * released) over clean; then Spotify's own order. Every lookup goes through
 * here, so the + button, the DJ's picks and its running orders agree.
 */
export function chooseVersion<T extends Pick<SearchTrack, 'explicit' | 'album'>>(
  versions: readonly T[],
): T {
  const rank = (track: T) => {
    const type = ALBUM_TYPE_PREFERENCE.indexOf(track.album?.album_type ?? '')
    return (type === -1 ? ALBUM_TYPE_PREFERENCE.length : type) * 2 + (track.explicit ? 0 : 1)
  }
  return versions.reduce((best, track) => (rank(track) < rank(best) ? track : best))
}

// The Spotify recording of `title` by `artist`, or null when Spotify has no
// such song. When it has several versions, chooseVersion picks one. With a
// cache, a definite answer (found or not found) is remembered; failed
// requests and rate limits never are. With a logger, each answer is traced.
export async function resolveSpotifyTrack(
  accessToken: string,
  title: string,
  artist: string,
  fetcher: typeof fetch = fetch,
  options: { cache?: LookupCache; logger?: Logger } = {},
): Promise<ResolvedSpotifyTrack | null> {
  // v2: one answer per song (v1 kept separate strict and lenient answers,
  // and strict remembered songs with several versions as missing).
  const key = `encore:v2:track:${recordingKey(title)}|${recordingKey(artist)}`
  if (options.cache) {
    const cached = await options.cache.get<ResolvedSpotifyTrack | null>(key)
    if (cached.hit) {
      // A Spotify call saved: the trace shows how often the cache answers.
      options.logger?.trace('spotify_track_cached', {
        title,
        artist,
        found: cached.value !== null,
        ...(cached.value ? { track_id: cached.value.id } : {}),
      })
      return cached.value
    }
  }
  const { track, definitive } = await lookupSpotifyTrack(
    accessToken,
    title,
    artist,
    fetcher,
    options,
  )
  if (options.cache && definitive) {
    const { trackTtlMs, notFoundTtlMs } = config().cache
    await options.cache.set(key, track, track ? trackTtlMs : notFoundTtlMs)
  }
  return track
}

async function lookupSpotifyTrack(
  accessToken: string,
  title: string,
  artist: string,
  fetcher: typeof fetch,
  options: { logger?: Logger },
): Promise<{ track: ResolvedSpotifyTrack | null; definitive: boolean }> {
  const trace = (msg: string, fields = {}) =>
    options.logger?.trace(msg, { title, artist, ...fields })
  const notFound = { track: null, definitive: true }
  const failed = { track: null, definitive: false }
  const search = async (q: string) => {
    const query = encodeURIComponent(q)
    const response = await spotifyFetch(
      `${spotifyApi()}/v1/search?q=${query}&type=track&limit=${config().providers.trackSearchLimit}`,
      {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(providerTimeoutMs()),
      },
      fetcher,
    )
    if (!response.ok) {
      const errorBody = await response.text().catch(() => '')
      console.error(
        'Spotify track resolve failed:',
        response.status,
        response.statusText,
        errorBody,
      )
      return null
    }
    return spotifySearchSchema.parse(await response.json())
  }

  try {
    const titleKey = recordingKey(title)
    const artistKey = recordingKey(artist)
    let item: SearchTrack | undefined
    for (const q of [`track:${title} artist:${artist}`, `${title} ${artist}`]) {
      const data = await search(q)
      if (!data) return failed
      // Every version that is this song by this artist, at the best score.
      let best = 0
      let versions: SearchTrack[] = []
      for (const track of data.tracks.items) {
        const score = recordingScore(track, titleKey, artistKey)
        if (score > best) {
          best = score
          versions = [track]
        } else if (score && score === best && !versions.some((v) => v.id === track.id)) {
          versions.push(track)
        }
      }
      if (versions.length > 0) {
        item = chooseVersion(versions)
        trace('spotify_track_resolved', {
          track_id: item.id,
          versions: versions.length,
          album_type: item.album?.album_type ?? null,
          explicit: item.explicit ?? null,
          query: q === `${title} ${artist}` ? 'loose' : 'fielded',
        })
        break
      }
    }
    if (!item) {
      trace('spotify_track_not_found')
      return notFound
    }

    return {
      definitive: true,
      track: {
        id: item.id,
        uri: item.uri,
        title: item.name.trim().slice(0, MAX_LISTENING_TEXT_LENGTH),
        artist: item.artists[0].name.trim().slice(0, MAX_LISTENING_TEXT_LENGTH),
        previewUrl: item.preview_url ?? null,
        durationMs: item.duration_ms,
        albumArtUrl: albumArt(item),
      },
    }
  } catch (err) {
    // A rate limit is not "no such song": callers say Spotify is busy.
    if (err instanceof SpotifyRateLimitError) throw err
    console.error('Spotify track resolve error:', err)
    return failed
  }
}

// MU0d: playlist sync is display-and-seed data under providerPolicy.spotify
// (display_only). Spotify 403s are discriminated so the UI can route the
// account through the MU0b re-consent path instead of showing a generic error.
export class SpotifyInsufficientScopeError extends Error {
  constructor() {
    super('Insufficient Spotify scope')
    this.name = 'SpotifyInsufficientScopeError'
  }
}

export type SyncedPlaylistTrack = {
  providerTrackId: string
  uri: string
  title: string
  artist: string
  previewUrl: string | null
  durationMs: number
}

export type SyncedPlaylist = {
  providerPlaylistId: string
  name: string
  tracks: SyncedPlaylistTrack[]
}

const spotifyPlaylistsPageSchema = z.object({
  items: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })),
})

const spotifyPlaylistTracksSchema = z.object({
  items: z.array(
    z.object({
      track: z
        .object({
          id: z.string().min(1),
          uri: z.string().min(1),
          name: z.string().min(1),
          artists: z.array(z.object({ name: z.string().min(1) })).min(1),
          preview_url: z.string().nullable().optional(),
          duration_ms: z.number().nonnegative(),
        })
        .nullable()
        .optional(),
    }),
  ),
})

export async function spotifyPlaylists(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<SyncedPlaylist[]> {
  const headers = { authorization: `Bearer ${accessToken}` }
  const guard = (response: Response) => {
    if (response.status === 403) throw new SpotifyInsufficientScopeError()
    if (!response.ok) throw new Error('Spotify playlists request failed')
  }
  const playlistsResponse = await spotifyFetch(
    `${spotifyApi()}/v1/me/playlists?limit=${maxSyncedPlaylists}`,
    { headers, signal: AbortSignal.timeout(providerTimeoutMs()) },
    fetcher,
  )
  guard(playlistsResponse)
  const page = spotifyPlaylistsPageSchema.parse(await playlistsResponse.json())
  const fields = encodeURIComponent(
    'items(track(id,uri,name,artists(name),preview_url,duration_ms))',
  )
  const seen = new Set<string>()
  const playlists: SyncedPlaylist[] = []
  for (const item of page.items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const tracksResponse = await spotifyFetch(
      `${spotifyApi()}/v1/playlists/${encodeURIComponent(item.id)}/tracks?limit=${maxTracksPerPlaylist}&fields=${fields}`,
      { headers, signal: AbortSignal.timeout(providerTimeoutMs()) },
      fetcher,
    )
    guard(tracksResponse)
    const tracksPage = spotifyPlaylistTracksSchema.parse(await tracksResponse.json())
    const tracks: SyncedPlaylistTrack[] = []
    for (const entry of tracksPage.items) {
      const track = entry.track
      // Local files and unavailable entries carry no spotify:track URI and are
      // never seedable through the MU0a real-track contract.
      if (!track || !isSeedableUri(track.uri)) continue
      const previewUrl = track.preview_url ?? null
      tracks.push({
        providerTrackId: track.id,
        uri: track.uri,
        title: track.name.trim().slice(0, MAX_TRACK_TEXT_LENGTH),
        artist: track.artists[0].name.trim().slice(0, MAX_TRACK_TEXT_LENGTH),
        // An over-long preview link is dropped rather than truncated.
        previewUrl: previewUrl && previewUrl.length <= MAX_PREVIEW_URL_LENGTH ? previewUrl : null,
        durationMs: Math.round(track.duration_ms),
      })
      if (tracks.length >= maxTracksPerPlaylist) break
    }
    playlists.push({
      providerPlaylistId: item.id,
      name: item.name.trim().slice(0, MAX_TRACK_TEXT_LENGTH),
      tracks,
    })
    if (playlists.length >= maxSyncedPlaylists) break
  }
  return playlists
}

const listenbrainzRecentSchema = z.object({
  payload: z.object({
    listens: z.array(
      z.object({
        listened_at: z.union([z.number(), z.string()]),
        track_metadata: z.object({
          track_name: z.string().optional(),
          artist_name: z.string().optional(),
        }),
      }),
    ),
  }),
})

// ListenBrainz publishes listens under CC0. Recording rights and playback remain separate.
export async function listenbrainzRecent(
  username: string,
  fetcher: typeof fetch = fetch,
): Promise<ListeningItem[]> {
  const response = await fetcher(
    `${listenBrainzApi()}/1/user/${encodeURIComponent(username)}/listens?count=${maxItems}`,
    { signal: AbortSignal.timeout(providerTimeoutMs()) },
  )
  if (!response.ok) throw new Error('ListenBrainz request failed')
  const parsed = listenbrainzRecentSchema.parse(await response.json())
  // Dedupe by title/artist + play time so repeat listens survive as distinct plays.
  const seen = new Set<string>()
  const items: ListeningItem[] = []
  for (const listen of parsed.payload.listens) {
    const title = listen.track_metadata.track_name?.trim()
    const artist = listen.track_metadata.artist_name?.trim()
    const playedAt = toPlayedAtIso(listen.listened_at)
    if (!title || !artist || !playedAt) continue
    const key = `${artist}\u0000${title}\u0000${playedAt}`.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    items.push(
      listeningItemSchema.parse({
        id: `lb-${items.length + 1}`,
        title: title.slice(0, MAX_LISTENING_TEXT_LENGTH),
        artist: artist.slice(0, MAX_LISTENING_TEXT_LENGTH),
        playedAt,
      }),
    )
    if (items.length >= maxItems) break
  }
  return items
}

// Spotify reads the market from the signed-in listener's account.
const GENRE_SEARCH_MARKET = 'from_token'
const ANY_LETTER = /\p{L}/gu
const LATIN_LETTER = /\p{Script=Latin}/u

// True when every letter is Latin script (accents included), so the genre
// fallback never offers a song whose title or artist the room can't read.
export function writtenInLatinScript(text: string): boolean {
  return (text.match(ANY_LETTER) ?? []).every((letter) => LATIN_LETTER.test(letter))
}

// Resolve an independently selected genre for playback only. Exclude muted
// and current IDs locally so the catalogue receives no room or account data.
export async function searchRotation(
  accessToken: string,
  genre: string,
  offset: number,
  excluded: Set<string>,
  fetcher: typeof fetch,
  // False for songs the DJ must never pick (the host's mute list).
  allowed: (track: { id: string; artist: string }) => boolean = () => true,
  cache?: LookupCache,
) {
  // One search returns a page of 20 songs in the genre, cached for a few
  // hours, so later top-ups pick from it without asking Spotify again. What
  // the room has played, queued or muted is filtered afterwards, never cached.
  const key = `encore:v2:genre:${genre.toLowerCase()}:${offset}`
  const cached = cache ? await cache.get<SearchTrack[]>(key) : { hit: false as const }
  let items: SearchTrack[]
  if (cached.hit) items = cached.value
  else {
    const params = new URLSearchParams({
      q: 'genre:"' + genre + '"',
      type: 'track',
      // The listener's own catalogue, not every market in the world.
      market: GENRE_SEARCH_MARKET,
      limit: String(config().providers.genrePageSize),
      offset: String(offset),
    })
    const response = await spotifyFetch(
      `${spotifyApi()}/v1/search?` + params,
      {
        headers: { authorization: 'Bearer ' + accessToken },
        signal: AbortSignal.timeout(providerTimeoutMs()),
      },
      fetcher,
    )
    if (!response.ok)
      throw new SpotifySearchError(response.status, await spotifyErrorDetail(response))
    items = spotifySearchSchema.parse(await response.json()).tracks.items
    await cache?.set(key, items, config().cache.genreTtlMs)
  }
  const hit = items.find(
    (item) =>
      item.uri === 'spotify:track:' + item.id &&
      !excluded.has(item.id) &&
      writtenInLatinScript(item.name) &&
      item.artists.every((artist) => writtenInLatinScript(artist.name)) &&
      allowed({ id: item.id, artist: item.artists.map((artist) => artist.name).join(', ') }),
  )
  if (!hit) return null
  return {
    id: hit.id,
    uri: hit.uri,
    provider: 'spotify',
    title: hit.name,
    artist: hit.artists[0].name,
    previewUrl: hit.preview_url ?? null,
    durationMs: hit.duration_ms,
    albumArtUrl: albumArt(hit),
  }
}
