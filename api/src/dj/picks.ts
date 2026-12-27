import { MAX_TOTAL_ACTIVE_ROOMS, type RoomTrack } from '@encore/contracts'
import { creditIncludes, normaliseTitle } from './covers.ts'
import type { LookupCache } from '../cache/lookup-cache.ts'

/**
 * AI DJ picks: the DJ chooses the music. When the queue needs a song, the AI
 * proposes a batch of songs that fit the DJ's style (the room's music
 * classification) and persona, shaped by what the room plays and what the
 * host permits about their taste. Each proposal must exist on Spotify by that
 * exact artist, and a separate fit check rejects anything off-style before it
 * can be queued. One batch fills several queue slots.
 *
 * Batches live in memory per room and DJ, and in the shared cache when one
 * is given, so a restart carries on with the batch instead of asking again.
 * A room can warm its batch ahead of the first pick (on opening, or when its
 * DJ changes), so that pick need not wait on the AI.
 */

export type PickIdea = { title: string; artist: string; genre?: string; reason?: string }

export type DjPick = { track: RoomTrack; reason?: string }

export type PickRequest = {
  roomId: string
  dj: string
  // Song ids that must not be picked: current, queued, played.
  excluded: ReadonlySet<string>
  // False for songs the DJ must never pick (the host's mute list).
  allowed?: (track: RoomTrack) => boolean
}

export type DjPickerDeps = {
  clock?: () => number
  // A batch of songs in the DJ's style and persona (AI; null when unavailable).
  ideas: (input: PickRequest) => Promise<PickIdea[] | null>
  // The ideas that truly fit the DJ's style and persona (AI judge). Returns
  // the indexes of fitting ideas, or null when the check is unavailable.
  fits: (input: { roomId: string; dj: string; ideas: PickIdea[] }) => Promise<number[] | null>
  // The Spotify recording of `title` by `artist`, or null.
  find: (title: string, artist: string) => Promise<RoomTrack | null>
  // Where batches outlive a restart (Redis or memory). Optional.
  cache?: LookupCache
}

const MAX_ROOMS = MAX_TOTAL_ACTIVE_ROOMS * 2
const BATCH_TTL_MS = 30 * 60 * 1000
// After a batch yields nothing, wait before asking the AI again.
const EMPTY_BACKOFF_MS = 60 * 1000

type Batch = { dj: string; ideas: PickIdea[]; at: number }
type RoomState = { batch?: Batch; emptyAt?: number; busy?: Promise<null> }

export function createDjPicker(deps: DjPickerDeps) {
  const clock = deps.clock ?? Date.now
  const rooms = new Map<string, RoomState>()

  const roomState = (roomId: string) => {
    let state = rooms.get(roomId)
    if (!state) {
      if (rooms.size >= MAX_ROOMS) rooms.delete(rooms.keys().next().value as string)
      state = {}
      rooms.set(roomId, state)
    }
    return state
  }

  // Ask for a batch in the DJ's genre and keep only ideas that pass the fit
  // check. A proactive pick knows only the DJ: no chat, taste or history.
  // Songs the room already had are dropped after they resolve (excluded).
  const refill = async (state: RoomState, request: PickRequest) => {
    const ideas = ((await deps.ideas(request)) ?? []).filter(
      (idea) => idea.title.trim() && idea.artist.trim(),
    )
    if (ideas.length === 0) return []
    const fitting = await deps.fits({ roomId: request.roomId, dj: request.dj, ideas })
    // Without a fit check nothing is trusted: the room falls back to its genre.
    if (!fitting) return []
    return ideas.filter((_, index) => fitting.includes(index))
  }

  const cacheKey = (roomId: string) => `encore:v1:dj-batch:${roomId}`
  const isFresh = (batch: Batch | undefined, dj: string, now: number): batch is Batch =>
    !!batch && batch.dj === dj && now - batch.at < BATCH_TTL_MS && batch.ideas.length > 0
  // Save what is left of the batch for the rest of its 30 minutes.
  const save = async (roomId: string, batch: Batch) => {
    if (!deps.cache) return
    const ttlMs = Math.max(1, BATCH_TTL_MS - (clock() - batch.at))
    await deps.cache.set(cacheKey(roomId), batch, ttlMs).catch(() => undefined)
  }
  const load = async (roomId: string): Promise<Batch | undefined> => {
    if (!deps.cache) return undefined
    const stored = await deps.cache.get<Batch | null>(cacheKey(roomId)).catch(() => null)
    const value = stored?.hit ? stored.value : null
    return value && typeof value.dj === 'string' && Array.isArray(value.ideas) ? value : undefined
  }

  // The room's fresh batch for the DJ: from memory, the cache, or the AI.
  const ensureBatch = async (state: RoomState, request: PickRequest): Promise<Batch | null> => {
    const now = clock()
    if (!isFresh(state.batch, request.dj, now)) {
      const stored = await load(request.roomId)
      if (stored) state.batch = stored
    }
    if (isFresh(state.batch, request.dj, now)) return state.batch
    if (state.emptyAt !== undefined && now - state.emptyAt < EMPTY_BACKOFF_MS) return null
    const ideas = await refill(state, request).catch(() => [])
    state.batch = { dj: request.dj, ideas, at: clock() }
    if (ideas.length === 0) {
      state.emptyAt = clock()
      return null
    }
    state.emptyAt = undefined
    await save(request.roomId, state.batch)
    return state.batch
  }

  const take = async (state: RoomState, request: PickRequest): Promise<DjPick | null> => {
    const batch = await ensureBatch(state, request)
    if (!batch) return null
    while (batch.ideas.length > 0) {
      const idea = batch.ideas.shift() as PickIdea
      const track = await deps.find(idea.title, idea.artist).catch(() => null)
      if (
        !track ||
        request.excluded.has(track.id) ||
        (request.allowed && !request.allowed(track)) ||
        normaliseTitle(track.title) !== normaliseTitle(idea.title) ||
        !creditIncludes(track.artist, idea.artist)
      )
        continue
      await save(request.roomId, batch)
      return { track, ...(idea.reason ? { reason: idea.reason } : {}) }
    }
    await save(request.roomId, batch)
    return null
  }

  // One job at a time per room, so a batch is never asked for twice.
  const queue = <T>(state: RoomState, job: () => Promise<T>): Promise<T> => {
    const run = (state.busy ?? Promise.resolve(null)).catch(() => null).then(job)
    state.busy = run.then(
      () => null,
      () => null,
    )
    return run
  }

  /** The DJ's next pick for the room, or null to fall back to the genre. */
  const next = (request: PickRequest): Promise<DjPick | null> => {
    const state = roomState(request.roomId)
    return queue(state, () => take(state, request))
  }

  /**
   * Build the room's batch for `dj` in the background, so the first pick
   * finds it ready. Nothing happens while a fresh batch exists; a failure is
   * quiet and the next pick simply asks again.
   */
  const warm = (input: { roomId: string; dj: string }): void => {
    const state = roomState(input.roomId)
    void queue(state, () =>
      ensureBatch(state, { roomId: input.roomId, dj: input.dj, excluded: new Set() }),
    ).catch(() => undefined)
  }

  /** Forget a room's batch (its DJ or style changed). */
  const reset = (roomId: string) => {
    void deps.cache?.set(cacheKey(roomId), null, 1).catch(() => undefined)
    return rooms.delete(roomId)
  }

  return { next, warm, reset }
}

export type DjPicker = ReturnType<typeof createDjPicker>
