import { EXTERNAL_SEEK_TOLERANCE_MS } from '@encore/contracts'

// Host telemetry (owner direction, 28 December 2026): controls used outside
// Encore (the Spotify app, media keys, another device) show up only as changes
// in the Spotify player's state. Comparing two snapshots tells them apart from
// what Encore did itself and from time passing.
export type PlayerSnapshot = {
  uri: string
  paused: boolean
  positionMs: number
  durationMs: number
  // When the snapshot was taken (ms, on any steady clock).
  at: number
}

// What Encore itself last asked the player to do: null when nothing pending.
export type ExpectedControl = { paused: boolean | null }

export type ExternalControl =
  | { kind: 'external-pause' | 'external-resume'; positionMs: number }
  | { kind: 'external-seek'; positionMs: number; valueBefore: string; valueAfter: string }
  | { kind: 'external-skip'; positionMs: number; relatedUri: string }

export function externalControl(
  previous: PlayerSnapshot | null,
  next: PlayerSnapshot,
  expected: ExpectedControl,
  toleranceMs: number = EXTERNAL_SEEK_TOLERANCE_MS,
): ExternalControl | null {
  if (!previous) return null
  const elapsed = previous.paused ? 0 : Math.max(0, next.at - previous.at)
  const reached = Math.min(previous.positionMs + elapsed, previous.durationMs)
  if (next.uri !== previous.uri) {
    // Spotify moving on at the end of a song is the normal handover.
    if (reached >= previous.durationMs - toleranceMs) return null
    return { kind: 'external-skip', positionMs: Math.round(reached), relatedUri: next.uri }
  }
  if (next.paused !== previous.paused) {
    if (expected.paused === next.paused) return null
    return {
      kind: next.paused ? 'external-pause' : 'external-resume',
      positionMs: Math.round(next.positionMs),
    }
  }
  if (Math.abs(next.positionMs - reached) >= toleranceMs) {
    return {
      kind: 'external-seek',
      positionMs: Math.round(next.positionMs),
      valueBefore: String(Math.round(reached)),
      valueAfter: String(Math.round(next.positionMs)),
    }
  }
  return null
}
