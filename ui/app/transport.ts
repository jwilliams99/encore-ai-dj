import type { Party, PlaybackEventInput, RoomTrack, TelemetryOrigin } from '@encore/contracts'

// MU0c: room-player transport manipulation and its actor-attributed telemetry.
// The MU0e input contract is strict — only the kind and the track reference
// travel from the client; the acting account and the actor class (host, guest)
// are derived server-side from the session and the room role (threat model 5).
export const PLAYBACK_EVENTS_PATH = '/api/party/playback/events'
// One canonical debounce window so a volume slider drag records a single
// manipulation event instead of a burst.
export const VOLUME_TELEMETRY_DEBOUNCE_MS = 500

export function roomPath(path: string, roomId: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}room=${encodeURIComponent(roomId)}`
}

export type RoomApiCall = <T>(path: string, roomId: string, body?: object) => Promise<T>
export type QueueTarget = Pick<Party, 'id' | 'dj' | 'revision'>

// djPick: the DJ's suggestion, queued as nobody's request (host only).
// origin: where in the app the song was added from (telemetry only).
export async function addRequest(
  call: RoomApiCall,
  room: QueueTarget,
  track: RoomTrack,
  options: { djPick?: boolean; origin?: TelemetryOrigin } = {},
) {
  const add = (revision: number) =>
    call<Party>('party/requests', room.id, {
      track,
      revision,
      ...(options.djPick ? { djPick: true } : {}),
      ...(options.origin ? { origin: options.origin } : {}),
    })
  try {
    return await add(room.revision)
  } catch (err) {
    if ((err as { status?: number }).status !== 409) throw err
    // An append can follow another listener's change, but never a DJ switch.
    const latest = await call<Party>('party', room.id)
    if (latest.id !== room.id || latest.dj !== room.dj || latest.revision <= room.revision)
      throw err
    return add(latest.revision)
  }
}

// The controls an active playback session exposes: the Web Playback SDK device
// (host) or the verified preview element (guest and fallback tiers). Playback
// without a device exposes none and must not pretend to be controllable.
export type TransportHandle = {
  pause?: () => Promise<void> | void
  resume?: () => Promise<void> | void
  setVolume?: (volume: number) => Promise<void> | void
  stop?: () => void
}

// Fire-and-forget telemetry: a failed emission must never break playback, so
// failures are reported, not thrown. The browser sends only what the player
// knows (positions, volume, controls used outside Encore); the server adds the
// DJ, style and the song's source.
export async function emitPlaybackEvent(
  roomId: string,
  event: PlaybackEventInput,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(roomPath(PLAYBACK_EVENTS_PATH, roomId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    })
    return response.ok
  } catch {
    return false
  }
}

// Toggles between pause and resume. Returns the next paused state, or null when
// the session is not controllable — controllability requires both controls, so
// a partial handle is never treated as controllable.
// A failed control call keeps the prior state and records nothing: a
// manipulation that did not happen is never reported.
export async function togglePauseResume(
  handle: TransportHandle | null,
  paused: boolean,
  emit: (kind: 'pause' | 'resume') => void,
): Promise<boolean | null> {
  if (!handle?.pause || !handle?.resume) return null
  if (paused) {
    try {
      await handle.resume()
    } catch {
      return true
    }
    emit('resume')
    return false
  }
  try {
    await handle.pause()
  } catch {
    return false
  }
  emit('pause')
  return true
}

export function normaliseVolumePercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.min(100, Math.max(0, Math.round(percent)))
}

// Applies the clamped percent to the active playback session as a 0–1 fraction.
export async function applyTransportVolume(
  handle: TransportHandle | null,
  percent: number,
): Promise<boolean> {
  if (!handle?.setVolume) return false
  try {
    await handle.setVolume(normaliseVolumePercent(percent) / 100)
    return true
  } catch {
    return false
  }
}

// Coalesces a burst of schedule() calls into a single deferred emission.
export function createDebouncedEmitter(
  emit: () => void,
  waitMs: number = VOLUME_TELEMETRY_DEBOUNCE_MS,
): { schedule: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    schedule() {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        emit()
      }, waitMs)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
