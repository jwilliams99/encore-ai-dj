import { createHash } from 'node:crypto'
import { MAX_TOTAL_ACTIVE_ROOMS, type RoomTrack } from '@encore/contracts'
import { creditIncludes, normaliseTitle } from './covers.ts'
import { config } from '../config/index.ts'
import type { LookupCache } from '../cache/lookup-cache.ts'
import type { Logger } from '../logging/index.ts'

/**
 * AI DJ picks: the DJ chooses the music. When the queue needs a song, the AI
 * proposes a batch of songs that fit the DJ's style (the room's music
 * classification) and persona, shaped by what the room plays and what the
 * host permits about their taste. Each proposal must exist on Spotify by that
 * exact artist, and a separate fit check rejects anything off-style before it
 * can be queued. One batch fills several queue slots.
 *
 * Batches live in memory per room and DJ, and in the shared cache when one
 * is given (dj.batchTtlMs, 14 days by default), so a restart or a return
 * visit carries on with the batch instead of asking again. A room can warm
 * its batch ahead of the first pick (on opening, or when its DJ changes).
 * A pick that can't wait never sits behind the AI: while a batch is being
 * built it returns at once, and the room falls back to its genre.
 */

export type PickIdea = { title: string; artist: string; genre?: string; reason?: string }

export type DjPick = { track: RoomTrack; reason?: string }

// What the AI is asked for: a room's batch, or (no room yet) a DJ's seed.
export type IdeasRequest = { roomId?: string; ownerId?: string; dj: string }

export type PickRequest = {
  roomId: string
  dj: string
  // The room owner, whose seeded batch for this DJ the room can start from.
  ownerId?: string
  // Song ids that must not be picked: current, queued, played.
  excluded: ReadonlySet<string>
  // The same songs by title and artist, so an idea the room already has is
  // skipped before it costs a Spotify lookup.
  inRoom?: ReadonlyArray<{ title: string; artist: string }>
  // False: never wait for a batch the AI is still building; return null at
  // once (starting the batch if none is on its way). Default true.
  wait?: boolean
  // False for songs the DJ must never pick (the host's mute list).
  allowed?: (track: RoomTrack) => boolean
  // Aborted when the requester has stopped waiting (it timed out): the pick
  // then takes nothing, leaving the batch for the next pick.
  signal?: AbortSignal
  // The DJ's current version (filled in by the picker from deps.version).
  version?: string
}

const DJ_VERSION_LENGTH = 16
/**
 * A short fingerprint of a DJ's style and prompt. Batches carry it, so a DJ
 * whose style or prompt changes no longer matches its old batches, in memory
 * or in the cache, and gets a new one.
 */
export function djVersion(style?: string, prompt?: string): string {
  return createHash('sha256')
    .update(`${style ?? ''}\n${prompt ?? ''}`)
    .digest('hex')
    .slice(0, DJ_VERSION_LENGTH)
}

export type DjPickerDeps = {
  clock?: () => number
  // A batch of songs in the DJ's style and persona (AI; null when unavailable).
  ideas: (input: IdeasRequest) => Promise<PickIdea[] | null>
  // The ideas that truly fit the DJ's style and persona (AI judge). Returns
  // the indexes of fitting ideas, or null when the check is unavailable.
  fits: (input: IdeasRequest & { ideas: PickIdea[] }) => Promise<number[] | null>
  // The Spotify recording of `title` by `artist`, or null.
  find: (title: string, artist: string) => Promise<RoomTrack | null>
  // Where batches outlive a restart (Redis or memory). Optional.
  cache?: LookupCache
  // Trace-level detail on every batch and pick (written when LOG_LEVEL=trace).
  logger?: Logger
  // The DJ's current version (djVersion of its style and prompt). Without it
  // every batch counts as current.
  version?: (input: IdeasRequest) => Promise<string>
}

const MAX_ROOMS = MAX_TOTAL_ACTIVE_ROOMS * 2
// How long a room's batch is kept: config dj.batchTtlMs.
const batchTtlMs = () => config().dj.batchTtlMs
// After a batch yields nothing, wait before asking the AI again.
const EMPTY_BACKOFF_MS = 60 * 1000
// With this few ideas left, the next batch is fetched in the background, so
// a pick never has to wait on the AI.
const TOP_UP_AT = 2

type Batch = { dj: string; version?: string; ideas: PickIdea[]; at: number }
type RoomState = {
  batch?: Batch
  emptyAt?: number
  busy?: Promise<null>
  // The background top-up in flight, if any, and the batch it is for.
  topUp?: { key: string; job: Promise<void> }
  // The batch the AI is building for this room, if any, and which DJ version.
  building?: { key: string; job: Promise<Batch | null> }
  // The DJ version the room last asked for: a build for any other DJ (or an
  // older version) is cached but never becomes the room's batch.
  wanted?: string
  // Cache keys this room saved, so reset clears them all.
  cachedKeys?: Set<string>
}

export function createDjPicker(deps: DjPickerDeps) {
  const clock = deps.clock ?? Date.now
  const trace = (
    msg: string,
    request: { roomId?: string; ownerId?: string; dj: string },
    fields = {},
  ) =>
    deps.logger?.trace(msg, {
      ...(request.roomId ? { room_id: request.roomId } : { owner_id: request.ownerId }),
      dj: request.dj,
      ...fields,
    })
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
  const refill = async (request: IdeasRequest) => {
    const started = clock()
    const asking: IdeasRequest = {
      ...(request.roomId ? { roomId: request.roomId } : {}),
      ...(request.ownerId ? { ownerId: request.ownerId } : {}),
      dj: request.dj,
    }
    const ideas = ((await deps.ideas(asking)) ?? []).filter(
      (idea) => idea.title.trim() && idea.artist.trim(),
    )
    const ideasMs = clock() - started
    if (ideas.length === 0) {
      trace('dj_batch_empty', request, { reason: 'no_ideas', ideas: 0, ideas_ms: ideasMs })
      return []
    }
    const fitStarted = clock()
    const fitting = await deps.fits({ ...asking, ideas })
    const fitMs = clock() - fitStarted
    // Without a fit check nothing is trusted: the room falls back to its genre.
    if (!fitting) {
      trace('dj_batch_empty', request, {
        reason: 'no_fit_check',
        ideas: ideas.length,
        ideas_ms: ideasMs,
        fit_ms: fitMs,
      })
      return []
    }
    const kept = ideas.filter((_, index) => fitting.includes(index))
    trace(kept.length ? 'dj_batch_built' : 'dj_batch_empty', request, {
      ...(kept.length ? {} : { reason: 'none_fit' }),
      ideas: ideas.length,
      fitting: kept.length,
      ideas_ms: ideasMs,
      fit_ms: fitMs,
      rejected: ideas
        .filter((_, index) => !fitting.includes(index))
        .map((idea) => `${idea.title} – ${idea.artist}`),
    })
    return kept
  }

  // One cached batch per room, DJ and DJ version: switching DJ and back finds
  // each ready, and an edited DJ never finds its old batch.
  const versionKey = (dj: string, version = '') => `${encodeURIComponent(dj)}:${version}`
  const cacheKey = (roomId: string, dj: string, version?: string) =>
    `encore:v3:dj-batch:${roomId}:${versionKey(dj, version)}`
  const isFresh = (
    batch: Batch | undefined,
    request: { dj: string; version?: string },
    now: number,
  ): batch is Batch =>
    !!batch &&
    batch.dj === request.dj &&
    (batch.version ?? '') === (request.version ?? '') &&
    now - batch.at < batchTtlMs() &&
    batch.ideas.length > 0
  // Save what is left of the batch for the rest of its lifetime.
  const save = async (roomId: string, batch: Batch) => {
    if (!deps.cache) return
    const state = roomState(roomId)
    const key = cacheKey(roomId, batch.dj, batch.version)
    ;(state.cachedKeys ??= new Set()).add(key)
    const ttlMs = Math.max(1, batchTtlMs() - (clock() - batch.at))
    await deps.cache.set(key, batch, ttlMs).catch(() => undefined)
  }
  const load = async (request: PickRequest): Promise<Batch | undefined> => {
    if (!deps.cache) return undefined
    const stored = await deps.cache
      .get<Batch | null>(cacheKey(request.roomId, request.dj, request.version))
      .catch(() => null)
    const value = stored?.hit ? stored.value : null
    return value && typeof value.dj === 'string' && Array.isArray(value.ideas) ? value : undefined
  }

  // Seeds: a DJ's first batch, built before any room uses it (on creating or
  // editing the DJ) and kept per account and DJ until a room takes it.
  const seedKey = (ownerId: string, dj: string) =>
    `encore:v1:dj-seed:${encodeURIComponent(ownerId)}:${encodeURIComponent(dj)}`
  const loadSeed = async (ownerId: string, dj: string): Promise<PickIdea[] | undefined> => {
    if (!deps.cache) return undefined
    const stored = await deps.cache.get<PickIdea[] | null>(seedKey(ownerId, dj)).catch(() => null)
    const value = stored?.hit ? stored.value : null
    return Array.isArray(value) && value.length > 0 ? value : undefined
  }
  const takeSeed = async (ownerId: string, dj: string) => {
    const ideas = await loadSeed(ownerId, dj)
    if (ideas) await deps.cache?.set(seedKey(ownerId, dj), null, 1).catch(() => undefined)
    return ideas
  }
  const seeding = new Map<string, Promise<void>>()
  // Bumped by forget: a seed build started before the DJ's edit stores nothing.
  const seedGenerations = new Map<string, number>()
  /**
   * Build the DJ's seed in the background when none is stored. Without a
   * cache there is nowhere to keep one, so it does nothing.
   */
  const seed = (input: { ownerId: string; dj: string }): Promise<void> => {
    const cache = deps.cache
    if (!cache) return Promise.resolve()
    const key = seedKey(input.ownerId, input.dj)
    const running = seeding.get(key)
    if (running) return running
    const generation = seedGenerations.get(key) ?? 0
    const job = (async () => {
      if (await loadSeed(input.ownerId, input.dj)) return
      const ideas = await refill(input).catch(() => [] as PickIdea[])
      // The DJ was edited while this seed was built: it is the old style.
      if ((seedGenerations.get(key) ?? 0) !== generation) {
        trace('dj_seed_discarded', input)
        return
      }
      if (ideas.length === 0) {
        trace('dj_seed_empty', input)
        return
      }
      // How long a seed waits for its first room: config dj.seedTtlMs.
      await cache.set(key, ideas, config().dj.seedTtlMs).catch(() => undefined)
      trace('dj_seed_built', input, { ideas: ideas.length })
    })().finally(() => {
      if (seeding.get(key) === job) seeding.delete(key)
    })
    seeding.set(key, job)
    return job
  }
  /** Drop a DJ's seed (its style or prompt changed, or it was renamed). */
  const forget = async (input: { ownerId: string; dj: string }): Promise<void> => {
    const key = seedKey(input.ownerId, input.dj)
    // A seed still being built is the old style: let the next seed start afresh.
    seedGenerations.set(key, (seedGenerations.get(key) ?? 0) + 1)
    seeding.delete(key)
    await deps.cache?.set(key, null, 1).catch(() => undefined)
  }

  // Ask the AI for the room's batch, once at a time per room. It runs
  // outside the room's pick queue, so picks that can't wait never sit behind it.
  const build = (state: RoomState, request: PickRequest): Promise<Batch | null> => {
    const key = versionKey(request.dj, request.version)
    if (state.building?.key === key) return state.building.job
    const job = refill(request)
      .catch((err: unknown) => {
        trace('dj_batch_empty', request, {
          reason: 'error',
          error: (err as Error)?.message ?? String(err),
        })
        return [] as PickIdea[]
      })
      .then(async (ideas) => {
        const batch: Batch = { dj: request.dj, version: request.version, ideas, at: clock() }
        // The room moved on to another DJ meanwhile: keep this batch for a
        // switch back, but never let it replace the current DJ's.
        const current = state.wanted === key
        if (ideas.length === 0) {
          if (current) state.emptyAt = clock()
          return null
        }
        if (current) {
          state.batch = batch
          state.emptyAt = undefined
        }
        await save(request.roomId, batch)
        return current ? batch : null
      })
      .finally(() => {
        if (state.building?.job === job) state.building = undefined
      })
    state.building = { key, job }
    return job
  }

  // The room's fresh batch for the DJ: from memory, the cache, its seed, or
  // the AI. With wait false, a batch still to come from the AI gives null now.
  const ensureBatch = async (state: RoomState, request: PickRequest): Promise<Batch | null> => {
    const wait = request.wait !== false
    const now = clock()
    const key = versionKey(request.dj, request.version)
    state.wanted = key
    if (!isFresh(state.batch, request, now)) {
      const stored = await load(request)
      if (stored) {
        state.batch = stored
        if (isFresh(stored, request, now))
          trace('dj_batch_from_cache', request, {
            ideas_left: stored.ideas.length,
            age_ms: now - stored.at,
          })
      }
    }
    if (isFresh(state.batch, request, now)) return state.batch
    // Run dry while a top-up or build for this DJ is on its way: wait for it
    // (or, when the pick can't wait, give up now), not a second AI call.
    const coming = [state.topUp, state.building].find((job) => job?.key === key)?.job
    if (coming) {
      if (!wait) {
        trace('dj_batch_not_ready', request)
        return null
      }
      await coming
      if (isFresh(state.batch, request, clock())) return state.batch
    }
    if (state.emptyAt !== undefined && now - state.emptyAt < EMPTY_BACKOFF_MS) {
      trace('dj_batch_backoff', request, { retry_in_ms: EMPTY_BACKOFF_MS - (now - state.emptyAt) })
      return null
    }
    // A room's first batch for this DJ starts from its seed, if one waits.
    if (request.ownerId) {
      const seeded = await takeSeed(request.ownerId, request.dj)
      if (seeded) {
        state.batch = { dj: request.dj, version: request.version, ideas: seeded, at: clock() }
        state.emptyAt = undefined
        await save(request.roomId, state.batch)
        trace('dj_batch_from_seed', request, { ideas_left: seeded.length })
        void seed({ ownerId: request.ownerId, dj: request.dj })
        return state.batch
      }
    }
    const building = build(state, request)
    if (!wait) {
      trace('dj_batch_not_ready', request)
      return null
    }
    return building
  }

  const sameSong = (song: { title: string; artist: string }, idea: PickIdea) =>
    normaliseTitle(song.title) === normaliseTitle(idea.title) &&
    creditIncludes(song.artist, idea.artist)
  const ideaKey = (idea: PickIdea) => `${normaliseTitle(idea.title)}|${idea.artist.toLowerCase()}`
  // Fetch the next ideas in the background and add them to the end of the
  // batch, skipping any already waiting. One top-up per room at a time.
  const startTopUp = (state: RoomState, request: PickRequest, ideasLeft: number) => {
    if (state.topUp) return
    const { roomId, dj } = request
    const key = versionKey(dj, request.version)
    trace('dj_batch_top_up_started', request, { ideas_left: ideasLeft })
    const job = refill({ roomId, ownerId: request.ownerId, dj })
      .catch((err: unknown) => {
        trace('dj_batch_empty', request, {
          reason: 'error',
          error: (err as Error)?.message ?? String(err),
        })
        return [] as PickIdea[]
      })
      .then(async (ideas) => {
        const batch = state.batch
        if (!batch || versionKey(batch.dj, batch.version) !== key) return
        const waiting = new Set(batch.ideas.map(ideaKey))
        const added = ideas.filter((idea) => !waiting.has(ideaKey(idea)))
        if (added.length === 0) return
        batch.ideas.push(...added)
        batch.at = clock()
        await save(roomId, batch)
        trace('dj_batch_topped_up', request, {
          added: added.length,
          ideas_left: batch.ideas.length,
        })
      })
      .finally(() => {
        if (state.topUp?.job === job) state.topUp = undefined
      })
    state.topUp = { key, job }
  }

  const take = async (state: RoomState, request: PickRequest): Promise<DjPick | null> => {
    const batch = await ensureBatch(state, request)
    if (!batch) return null
    while (batch.ideas.length > 0) {
      // Nobody is waiting for this pick any more: leave the batch alone.
      if (request.signal?.aborted) {
        trace('dj_batch_pick_abandoned', request, { ideas_left: batch.ideas.length })
        return null
      }
      const idea = batch.ideas.shift() as PickIdea
      // Already played or queued here: skip it without asking Spotify.
      if (request.inRoom?.some((song) => sameSong(song, idea))) {
        trace('dj_batch_idea_skipped', request, {
          title: idea.title,
          artist: idea.artist,
          reason: 'in_room',
        })
        continue
      }
      let lookupFailed = false
      const track = await deps.find(idea.title, idea.artist).catch(() => {
        lookupFailed = true
        return null
      })
      // Gave up during the lookup: put the idea back for the next pick.
      if (request.signal?.aborted) {
        batch.ideas.unshift(idea)
        trace('dj_batch_pick_abandoned', request, { ideas_left: batch.ideas.length })
        return null
      }
      if (!track) {
        trace('dj_batch_idea_skipped', request, {
          title: idea.title,
          artist: idea.artist,
          reason: lookupFailed ? 'lookup_failed' : 'not_on_spotify',
        })
        continue
      }
      const skipped = request.excluded.has(track.id)
        ? 'excluded'
        : request.allowed && !request.allowed(track)
          ? 'muted'
          : normaliseTitle(track.title) !== normaliseTitle(idea.title)
            ? 'title_mismatch'
            : !creditIncludes(track.artist, idea.artist)
              ? 'artist_mismatch'
              : null
      if (skipped) {
        trace('dj_batch_idea_skipped', request, {
          title: idea.title,
          artist: idea.artist,
          reason: skipped,
          found_title: track.title,
          found_artist: track.artist,
        })
        continue
      }
      await save(request.roomId, batch)
      trace('dj_batch_pick', request, {
        source: 'ai',
        track_id: track.id,
        title: track.title,
        artist: track.artist,
        ideas_left: batch.ideas.length,
      })
      if (batch.ideas.length <= TOP_UP_AT) startTopUp(state, request, batch.ideas.length)
      return { track, ...(idea.reason ? { reason: idea.reason } : {}) }
    }
    await save(request.roomId, batch)
    trace('dj_batch_exhausted', request)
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
  // The DJ's current version, or '' without deps.version (or on failure).
  const withVersion = async <T extends IdeasRequest>(request: T) => ({
    ...request,
    version: deps.version ? await deps.version(request).catch(() => '') : '',
  })

  const next = (request: PickRequest): Promise<DjPick | null> => {
    const state = roomState(request.roomId)
    return queue(state, async () => take(state, await withVersion(request)))
  }

  /**
   * Build the room's batch for `dj` in the background, so the first pick
   * finds it ready. Nothing happens while a fresh batch exists; a failure is
   * quiet and the next pick simply asks again.
   */
  const warm = (input: { roomId: string; dj: string; ownerId?: string }): void => {
    const state = roomState(input.roomId)
    trace('dj_batch_warm_started', input)
    // Starts the build without holding the room's pick queue while it runs.
    void queue(state, async () =>
      ensureBatch(state, await withVersion({ ...input, excluded: new Set(), wait: false })),
    ).catch(() => undefined)
  }

  /** Forget a room's batch (its DJ or style changed). */
  const reset = (roomId: string) => {
    for (const key of rooms.get(roomId)?.cachedKeys ?? [])
      void deps.cache?.set(key, null, 1).catch(() => undefined)
    return rooms.delete(roomId)
  }

  return { next, warm, reset, seed, forget }
}

export type DjPicker = ReturnType<typeof createDjPicker>
