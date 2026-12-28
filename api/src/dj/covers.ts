import { MAX_TOTAL_ACTIVE_ROOMS, type DjChatActionCard, type RoomTrack } from '@encore/contracts'
import { config } from '../config/index.ts'
import type { DjRepository } from '../repositories/dj-repository.ts'
import type { Blocklist } from './blocklist.ts'
import { InMemoryCoverRepository, type CoverRepository } from '../repositories/cover-repository.ts'

/**
 * DJ cover suggestions. When the DJ queues a song, the scout quietly asks
 * which covers that artist has recorded (steered by the DJ's own style) and
 * keeps only those Spotify confirms: the cover by the queued artist and,
 * when Spotify also has it, the original. Nothing is posted at that point;
 * a found cover rides as a card on a later DJ comment, at most once per the
 * DJ's interval, and never twice in a room.
 *
 * Covers are stored in the database and shared by every room: an artist is
 * asked about once per config dj.coverRecheckMs, not once per room or
 * restart. Which artists each room's DJ queued is kept in memory, bounded;
 * after a restart a room's covers return as its DJ queues those artists again,
 * at no further AI or Spotify cost.
 */

export type CoverIdea = { title: string; originalArtist: string; year?: number }

export type CoverFind = {
  track: RoomTrack
  original?: { title: string; artist: string; year?: number }
}

export type CoverScoutDeps = {
  clock?: () => number
  // Covers `artist` recorded, in the style of `dj` (AI; empty when unavailable).
  ideas: (input: { roomId: string; dj: string; artist: string }) => Promise<CoverIdea[]>
  // The Spotify recording of `title` by `artist`, or null.
  find: (title: string, artist: string) => Promise<RoomTrack | null>
  // Where confirmed covers are kept (the database in the server).
  store?: CoverRepository
  // Minimum gap between AI calls per room, so discovery never starves the
  // DJ's chat replies of their shared per-minute budget (config default).
  gapMs?: number
  wait?: (ms: number) => Promise<void>
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.())

const MAX_ROOMS = MAX_TOTAL_ACTIVE_ROOMS * 2

type RoomState = {
  // Artists (normalised) each DJ queued in this room.
  artists: Map<string, Set<string>>
  lastAskedAt: number
  // Discovery runs one artist at a time per room.
  chain: Promise<void>
}

/** Lower-case, without bracketed or dashed suffixes ("- Remastered", "(Live)") or punctuation. */
export function normaliseTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function normaliseArtist(artist: string): string {
  return artist
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** True when Spotify's credit (possibly "A, B") includes `artist`. */
export function creditIncludes(credit: string, artist: string): boolean {
  const wanted = normaliseArtist(artist)
  if (!wanted) return false
  // Each credited name whole, then split at "&": a band name can contain
  // "&" ("Between You & Me") as well as join two artists ("Artist & Guest").
  return credit
    .split(/,|\bfeat\.?|\bft\.?/i)
    .some(
      (name) =>
        normaliseArtist(name) === wanted ||
        name.split('&').some((part) => normaliseArtist(part) === wanted),
    )
}

const sameSong = (found: RoomTrack, title: string, artist: string) =>
  normaliseTitle(found.title) === normaliseTitle(title) && creditIncludes(found.artist, artist)

/**
 * Confirms on Spotify that `artist` recorded `idea`, a song first released by
 * someone else, with the original when Spotify also has it.
 */
export async function verifyCover(
  find: CoverScoutDeps['find'],
  artist: string,
  idea: CoverIdea,
): Promise<Omit<CoverFind, 'dj'> | null> {
  // A cover is a song by someone else: the artist's own songs never count.
  if (!idea.title.trim() || creditIncludes(idea.originalArtist, artist)) return null
  const track = await find(idea.title, artist)
  if (!track || !sameSong(track, idea.title, artist)) return null
  const original = await find(idea.title, idea.originalArtist).catch(() => null)
  const verified = original && sameSong(original, idea.title, idea.originalArtist)
  return {
    track,
    ...(verified
      ? {
          original: {
            title: idea.title.trim(),
            artist: idea.originalArtist.trim(),
            ...(idea.year ? { year: idea.year } : {}),
          },
        }
      : {}),
  }
}

export function createCoverScout(deps: CoverScoutDeps) {
  const clock = deps.clock ?? Date.now
  const wait = deps.wait ?? sleep
  const store = deps.store ?? new InMemoryCoverRepository()
  const rooms = new Map<string, RoomState>()
  // Artists being asked about now, so rooms discovering together ask once.
  const inFlight = new Map<string, Promise<void>>()

  const roomState = (roomId: string) => {
    let state = rooms.get(roomId)
    if (!state) {
      if (rooms.size >= MAX_ROOMS) rooms.delete(rooms.keys().next().value as string)
      state = { artists: new Map(), lastAskedAt: -Infinity, chain: Promise.resolve() }
      rooms.set(roomId, state)
    }
    return state
  }

  // Asks about `artist` and stores what Spotify confirms, unless it was asked
  // about recently. Returns once the covers (if any) are stored.
  const learn = (state: RoomState, input: { roomId: string; dj: string; artist: string }) => {
    const key = normaliseArtist(input.artist)
    const running = inFlight.get(key)
    if (running) return running
    const { coverRecheckMs, coverDiscoveryGapMs, coverMaxIdeasPerArtist } = config().dj
    const task = (async () => {
      const checkedAt = await store.artistCheckedAt(key)
      if (checkedAt !== null && clock() - checkedAt < coverRecheckMs) return
      const waitMs = state.lastAskedAt + (deps.gapMs ?? coverDiscoveryGapMs) - clock()
      if (waitMs > 0) await wait(waitMs)
      state.lastAskedAt = clock()
      const ideas = (await deps.ideas(input)).slice(0, coverMaxIdeasPerArtist)
      const found: CoverFind[] = []
      for (const idea of ideas) {
        const find = await verifyCover(deps.find, input.artist, idea).catch(() => null)
        if (find && !found.some((entry) => entry.track.id === find.track.id)) found.push(find)
      }
      await store.saveArtist(key, input.artist.trim(), clock(), found)
    })()
      .catch(() => {
        // Best effort: unrecorded, so a later queue of the artist tries again.
      })
      .finally(() => inFlight.delete(key))
    inFlight.set(key, task)
    return task
  }

  /**
   * The DJ queued a song by `artist`: remember it for this room and, unless
   * the artist was asked about recently, look for covers it recorded.
   * Returns when discovery for this artist ends.
   */
  const discover = (input: { roomId: string; dj: string; artist: string }): Promise<void> => {
    const key = normaliseArtist(input.artist)
    const state = roomState(input.roomId)
    if (!key) return state.chain
    const artists = state.artists.get(input.dj) ?? new Set<string>()
    if (artists.has(key)) return state.chain
    const tracked = [...state.artists.values()].reduce((sum, set) => sum + set.size, 0)
    if (tracked >= config().dj.coverMaxArtistsPerRoom) return state.chain
    artists.add(key)
    state.artists.set(input.dj, artists)
    state.chain = state.chain.then(() => learn(state, input))
    return state.chain
  }

  /**
   * A cover card for the DJ's next comment, or null when none is due (the
   * DJ's interval, 0 for off) or ready. Each cover is suggested once per room.
   */
  const pick = async (input: {
    roomId: string
    dj: string
    intervalMinutes: number
    exclude?: ReadonlySet<string>
  }): Promise<DjChatActionCard | null> => {
    if (input.intervalMinutes <= 0) return null
    const artists = rooms.get(input.roomId)?.artists.get(input.dj)
    if (!artists?.size) return null
    const now = clock()
    const lastShownAt = await store.lastShownAt(input.roomId)
    if (lastShownAt !== null && now - lastShownAt < input.intervalMinutes * 60 * 1000) return null
    const cover = (await store.unshownCovers(input.roomId, [...artists])).find(
      (entry) => !input.exclude?.has(entry.track.id),
    )
    if (!cover) return null
    await store.markShown(input.roomId, cover.id, now)
    return {
      type: 'cover_suggestion',
      track: cover.track,
      ...(cover.original ? { original: cover.original } : {}),
    }
  }

  return { discover, pick }
}

export type CoverScout = ReturnType<typeof createCoverScout>

/**
 * The room owner's cover interval for `dj` in minutes: the custom DJ's own
 * setting, otherwise the configured default (built-in DJs always use it).
 */
export async function coverIntervalFor(
  djRepo: Pick<DjRepository, 'listByAccount'>,
  ownerId: string,
  dj: string,
): Promise<number> {
  const fallback = config().dj.coverIntervalMinutes
  try {
    const custom = (await djRepo.listByAccount(ownerId)).find((entry) => entry.name === dj)
    return custom?.coverIntervalMinutes ?? fallback
  } catch {
    return fallback
  }
}

/**
 * The packager's cover hook: a due cover card for the room's DJ, excluding
 * the song starting and songs already queued.
 */
export function coverCardHook(deps: {
  scout: CoverScout
  roomRepo: {
    findById(id: string): Promise<{ ownerId: string; currentTrack?: string | null } | null>
  }
  queueRepo: { getRequests(roomId: string, dj: string): Promise<string[]> }
  djRepo: Pick<DjRepository, 'listByAccount'>
  // The room owner's mute list: a cover on it is never offered.
  blocklistFor?: (ownerId: string) => Promise<Pick<Blocklist, 'blocks'>>
}) {
  return async ({ roomId, dj }: { roomId: string; dj: string }) => {
    const room = await deps.roomRepo.findById(roomId)
    if (!room) return null
    const intervalMinutes = await coverIntervalFor(deps.djRepo, room.ownerId, dj)
    if (intervalMinutes <= 0) return null
    const exclude = new Set(await deps.queueRepo.getRequests(roomId, dj))
    if (room.currentTrack) exclude.add(room.currentTrack)
    const card = await deps.scout.pick({ roomId, dj, intervalMinutes, exclude })
    if (
      card &&
      'track' in card &&
      deps.blocklistFor &&
      (await deps.blocklistFor(room.ownerId)).blocks(card.track)
    )
      return null
    return card
  }
}
