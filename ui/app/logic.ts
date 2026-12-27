import type { ConnectionStatus, PlaylistTrack, RoomTrack, ListeningItem } from '@encore/contracts'
import { MAX_CUSTOM_DJS_PER_ACCOUNT, presetDjs } from '@encore/contracts'

const authMessages: Record<string, string> = {
  denied: 'Spotify sign-in was cancelled.',
  invalid: 'The sign-in request expired. Please try again.',
  failed: 'Spotify sign-in failed. Please try again.',
  'not-allowed': 'Your Spotify account is not on this app’s approved-user list.',
}

const listenbrainzMessages: Record<string, string> = {
  denied: 'ListenBrainz sign-in was cancelled.',
  invalid: 'The ListenBrainz sign-in request expired. Please try again.',
  failed: 'ListenBrainz sign-in failed. Please try again.',
  'not-configured': 'ListenBrainz sign-in is not configured.',
}

export function authMessage(error: string | null): string {
  return (error && authMessages[error]) || ''
}

export function listenbrainzMessage(outcome: string | null): string {
  return (outcome && listenbrainzMessages[outcome]) || ''
}

export function connectedMessage(status: ConnectionStatus): string {
  if (!status.connected) return ''
  return status.shareForAi
    ? 'ListenBrainz connected with AI sharing on.'
    : 'ListenBrainz connected in display-only mode.'
}

export function isListeningView(search: string): boolean {
  return new URLSearchParams(search).get('view') === 'listening'
}

export function isProfileView(search: string): boolean {
  return new URLSearchParams(search).get('view') === 'profile'
}

export function canCreateDj(count: number, maxAllowed = MAX_CUSTOM_DJS_PER_ACCOUNT): boolean {
  return count < maxAllowed
}

export function djSlotLabel(count: number, maxAllowed = MAX_CUSTOM_DJS_PER_ACCOUNT): string {
  if (count >= maxAllowed) {
    return `${count} / ${maxAllowed} DJ slots used (maximum reached)`
  }
  return `${count} / ${maxAllowed} DJ slots used`
}

export function formatDiscoveryPosture(posture: string): string {
  if (!posture) return 'Balanced'
  return posture.charAt(0).toUpperCase() + posture.slice(1).toLowerCase()
}

export function resolveNextRoomDj(
  currentRoomDj: string | undefined,
  selectedPresetDj?: string,
): string {
  if (selectedPresetDj) return selectedPresetDj
  return currentRoomDj ?? presetDjs[0].dj
}

export type RoomDjOption = { name: string; genre: string }

// The DJs a host can put in the room: their custom DJs, then the presets they
// haven't replaced with a custom DJ of the same name. Each shows its genre,
// never its prompt.
export function roomDjOptions(custom: { name: string; style: string }[]): RoomDjOption[] {
  const names = new Set(custom.map((dj) => dj.name))
  return [
    ...custom.map((dj) => ({ name: dj.name, genre: dj.style.trim() })),
    ...presetDjs
      .filter((preset) => !names.has(preset.dj))
      .map((preset) => ({ name: preset.dj, genre: preset.style })),
  ]
}

export function inviteToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('invite')
  return token && /^[\w-]{32}$/.test(token) ? token : null
}

export function recommendationSourceLabel(source: 'model' | 'fallback'): string {
  return source === 'model' ? 'DJ pick' : 'Keeping the vibe going'
}

// Listener-facing: says the pick drew on their shared listening, or nothing.
export function recommendationEvidenceLabel(
  source: 'model' | 'fallback',
  evidenceIds: readonly string[],
): string {
  return source === 'model' && evidenceIds.length > 0 ? 'Based on your shared listening' : ''
}

// "Next" plays the first queued request — there is no fictional auto-rotation.
export function nextTrack(requestTracks: readonly RoomTrack[]): RoomTrack | undefined {
  return requestTracks[0]
}

// MU0c: canonical Spotify attribution link for a room track URI.
export function spotifyTrackUrl(uri: string): string {
  return `https://open.spotify.com/track/${uri.replace(/^spotify:track:/, '')}`
}

// MU0d: a browsed playlist track seeds a room through the same MU0a real-track
// contract as a resolved track; provider stays Spotify and optional metadata
// is omitted rather than fabricated.
export function playlistTrackToRoomTrack(track: PlaylistTrack): RoomTrack {
  return {
    id: track.id,
    provider: 'spotify',
    uri: track.uri,
    title: track.title,
    artist: track.artist,
    previewUrl: track.previewUrl ?? null,
    ...(track.durationMs === undefined ? {} : { durationMs: track.durationMs }),
  }
}

export function playlistSyncMessage(count: number): string {
  if (count === 0) return 'No playlists found on your Spotify account.'
  return `Synced ${count} playlist${count === 1 ? '' : 's'} from Spotify.`
}

export function dedupeRecentTracks(items: readonly ListeningItem[]): ListeningItem[] {
  const seen = new Set<string>()
  const result: ListeningItem[] = []
  for (const item of items) {
    const key = (item.title + '::' + item.artist).toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(item)
    }
  }
  return result
}

/** The first credited artist of a Spotify credit such as "Polaris, Guest". */
export function primaryArtist(credit: string): string {
  return credit.split(',')[0].trim()
}

// Spotify is rate-limiting the app: the status bar counts down to the end,
// "until 27-Dec-2026 07:39: 12h 15m until the rate limit ends", written out
// here so it never depends on the browser's locale data.
export function spotifyLimitMessage(until: number, now = Date.now()): string {
  const end = new Date(until)
  const pad = (n: number) => String(n).padStart(2, '0')
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ]
  const when = `${pad(end.getDate())}-${months[end.getMonth()]}-${end.getFullYear()} ${pad(end.getHours())}:${pad(end.getMinutes())}`
  const left = Math.max(0, until - now)
  const hours = Math.floor(left / 3_600_000)
  const minutes = Math.floor((left % 3_600_000) / 60_000)
  const remaining =
    hours > 0 ? `${hours}h ${minutes}m` : minutes > 0 ? `${minutes}m` : `${Math.ceil(left / 1000)}s`
  return `Spotify is rate limited until ${when}: ${remaining} until the rate limit ends.`
}
