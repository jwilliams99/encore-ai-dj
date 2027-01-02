'use client'
import { GuestRoom } from './guest-room'
import { guestNameSchema, GUEST_NAME_LENGTH } from '@encore/contracts'
import { IconButton, TrackPanel, TrackRow, icons } from './track-list'
import { useCallback, useEffect, useState, useRef } from 'react'
import {
  albumArtUrlSchema,
  features,
  partySchema,
  previewSchema,
  presetDjs,
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  MAX_CUSTOM_DJ_PROMPT_LENGTH,
  type Feature,
  type Preview,
  type Party,
  type RoomTrack,
  type ResolvedSpotifyTrack,
  type ConnectionStatus,
  type ListeningResponse,
  type Recommendation,
  type UserProfile,
  type CustomDj,
  type CoverIntervalMinutes,
  COVER_INTERVAL_MINUTES_CHOICES,
  DEFAULT_COVER_INTERVAL_MINUTES,
  type MusicalDna,
  type MutedArtist,
  type MutedTrack,
  type LikeSource,
  type PlaybackEventInput,
  type TelemetryOrigin,
  MAX_TELEMETRY_POSITION_MS,
  DJ_VOICE_DUCK_RATIO,
  SPOTIFY_LIMIT_TICK_MS,
} from '@encore/contracts'
import {
  connectSpotifyPlayer,
  initiateTrackPlayback,
  initiatePreviewPlayback,
  SPOTIFY_RECONSENT_PATH,
  DEFAULT_PLAYER_VOLUME,
  type PlaybackResult,
  type SpotifyPlayerHandle,
} from './spotify-player'
import {
  addRequest,
  emitPlaybackEvent,
  roomPath,
  togglePauseResume,
  applyTransportVolume,
  createDebouncedEmitter,
  VOLUME_TELEMETRY_DEBOUNCE_MS,
} from './transport'
import { playDjVoice, stopDjVoice } from './dj-voice'
import {
  DJ_SEARCH_INDICATOR_DELAY_MS,
  DJ_TOP_UP_RETRY_MS,
  djSearchLabel,
  type RotationMemory,
  needsDjTopUp,
  rotation,
} from './continuity'
import { PLAYBACK_POLL_MS, trackObserver, transportLabel } from './completion'
import { externalControl, type PlayerSnapshot } from './external'
import {
  INITIAL_TRANSPORT,
  expectedPaused,
  isCurrent,
  transition,
  transportView,
} from './transport-state'
import { useMachine } from './use-machine'
import {
  NO_ADMISSION,
  admissionView,
  loadAdmission,
  saveAdmission,
  signInRequest,
  transition as admissionTransition,
  type AdmissionEvent,
} from './admission'
import { ChatPane } from './chat-pane'
import { DEFAULT_HERO_TINT, sampleHeroTint } from './tint'
import {
  authMessage,
  connectedMessage,
  inviteToken,
  isListeningView,
  isProfileView,
  canCreateDj,
  djSlotLabel,
  formatDiscoveryPosture,
  resolveNextRoomDj,
  roomDjOptions,
  spotifyLimitMessage,
  listenbrainzMessage,
  nextTrack,
  spotifyTrackUrl,
  dedupeRecentTracks,
  primaryArtist,
} from './logic'
import {
  EMPTY_STATUS,
  STATUS_MESSAGE_MS,
  type StatusBar,
  clearPlaybackStatus,
  showPlaybackStatus,
  tellStatus,
} from './status-bar'

type Tab = 'room' | 'listening' | 'profile' | Feature
type SessionInfo = { authenticated: boolean; user: { id: string; name: string } | null }
const titles = {
  room: 'Listening room',
  listening: 'My music',
  profile: 'My DJs',
  concerts: 'Concerts',
  merch: 'Merch',
}
const invalidInvitation = 'This invitation is invalid or has expired.'
const closedRoom = 'Party closed. The link has expired.'
const unavailableInvitation =
  'Could not open the invited room. Open your invite link again to try again.'
const syncError = 'Could not refresh the room. Retrying…'

async function call<T>(
  path: string,
  target?: string | { invite: string },
  body?: object,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const headers: Record<string, string> = {}
  if (typeof target === 'string') path = roomPath(path, target)
  else if (target) headers.authorization = 'Bearer ' + target.invite
  if (body) headers['content-type'] = 'application/json'
  const res = await fetch('/api/' + path, { method, headers, body: body && JSON.stringify(body) })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      error?: string
      retryAfterMs?: number
    } | null
    throw Object.assign(new Error(data?.error || 'Room or resource unavailable'), {
      status: res.status,
      // Set when Spotify is rate-limiting the app: how long to wait.
      retryAfterMs: data?.retryAfterMs,
    })
  }
  return res.json()
}

function Future({ feature }: { feature: Feature }) {
  const [preview, set] = useState<Preview | null>(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    call<Preview>(feature)
      .then((data) => {
        if (live) set(previewSchema.parse(data))
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [feature])
  return (
    <section className="future">
      <span className="eyebrow">
        {failed
          ? 'Preview unavailable'
          : preview?.status === 'coming_soon'
            ? 'Coming soon'
            : 'Loading…'}
      </span>
      <h1>{titles[feature]}</h1>
      <p>
        {feature === 'concerts'
          ? 'Find gigs you and your friends want to see together.'
          : 'Discover merchandise from the artists in your rotation.'}
      </p>
    </section>
  )
}

// Recent playback observations for diagnosing auto-advance in a real browser:
// in the console, run copy(JSON.stringify(window.__encorePlaybackTrace)).
// Holds track URIs, positions and decisions only; no tokens or account data.
const PLAYBACK_TRACE_LIMIT = 400
function tracePlayback(entry: object) {
  const holder = window as unknown as { __encorePlaybackTrace?: object[] }
  const trace = (holder.__encorePlaybackTrace ??= [])
  trace.push(entry)
  if (trace.length > PLAYBACK_TRACE_LIMIT) trace.splice(0, trace.length - PLAYBACK_TRACE_LIMIT)
}

export default function Home() {
  const [session, setSession] = useState<'loading' | 'signed-out' | 'signed-in'>('loading')
  const [user, setUser] = useState<SessionInfo['user']>(null)
  const [tab, setTab] = useState<Tab>('room')
  const [guest, setGuest] = useState(false)
  const [party, update] = useState<Party>()
  const [roomError, setRoomError] = useState('')
  const roomId = party?.id
  const partyRef = useRef<Party | undefined>(undefined)
  partyRef.current = party
  // Phase 13 MU1: the transport's phase, the song it applies to and the
  // counters that make late results stale, in one machine (transport-state.ts).
  const transport = useMachine(transition, INITIAL_TRANSPORT, (rejected) =>
    tracePlayback({ transport: rejected.reason, event: rejected.event.type }),
  )
  // The guest's admission from an invite link (phase 13 MU3). It is restored
  // from this tab's storage on mount, and every change is saved there at once.
  const [restoredAdmission] = useState(() =>
    typeof window === 'undefined' ? NO_ADMISSION : loadAdmission(sessionStorage),
  )
  const admission = useMachine(admissionTransition, restoredAdmission, (rejected) =>
    tracePlayback({ admission: rejected.reason, event: rejected.event.type }),
  )
  const admit = (event: AdmissionEvent) => {
    const result = admission.dispatch(event)
    if (!result.rejected) saveAdmission(sessionStorage, result.state)
    return result
  }
  const leaveInvitation = () => admit({ type: 'leave' })
  const [joinError, setJoinError] = useState('')
  const joinGuest = async (form: HTMLFormElement) => {
    const state = admission.current.current
    if (state.phase !== 'invited') return
    const name = guestNameSchema.safeParse(new FormData(form).get('name'))
    if (!name.success) {
      setJoinError('Use a name with letters or numbers. Leave out roles like host or DJ.')
      form.querySelector('input')?.focus()
      return
    }
    const attempt = crypto.randomUUID()
    if (admit({ type: 'joinGuest', attempt }).rejected) return
    setJoinError('')
    try {
      const result = await call<{ guestId: string; roomId: string }>('guest/join', undefined, {
        name: name.data,
        invite: state.token,
      })
      admit({ type: 'guestJoined', attempt, ...result })
    } catch (err) {
      const { status, message } = err as Error & { status?: number }
      const refused = status === 403
      if (!admit({ type: 'guestFailed', attempt, refused }).rejected && !refused)
        setJoinError(
          status === 400 || status === 429 ? message : 'Could not join. Please try again.',
        )
    }
  }
  const {
    playing,
    paused,
    controllable: transportReady,
    choosing: openerBusy,
  } = transportView(transport.state)
  // The status bar: every message shows for at most five seconds.
  const [status, setStatus] = useState<StatusBar>(EMPTY_STATUS)
  const message = status.text
  const tell = useCallback(
    (next: string | ((text: string) => string)) => setStatus((s) => tellStatus(s, next)),
    [],
  )
  // Playback messages ("Starting playback…") use the status bar too, so they
  // never change the height of the now-playing card.
  const setPlaybackStatus = useCallback(
    (text: string) =>
      setStatus((s) => (text ? showPlaybackStatus(s, text) : clearPlaybackStatus(s))),
    [],
  )
  useEffect(() => {
    if (!status.text) return
    const timer = setTimeout(
      () => setStatus((s) => (s.seq === status.seq ? { text: '', seq: s.seq } : s)),
      STATUS_MESSAGE_MS,
    )
    return () => clearTimeout(timer)
  }, [status.seq, status.text])
  // When Spotify is rate-limiting the app, the status bar counts down to the
  // end (updated every 5 seconds) whenever no other message is showing.
  const [spotifyLimitUntil, setSpotifyLimitUntil] = useState(0)
  const [clockNow, setClockNow] = useState(() => Date.now())
  const noteSpotifyLimit = useCallback((retryAfterMs: number) => {
    const until = Date.now() + retryAfterMs
    setClockNow(Date.now())
    setSpotifyLimitUntil((current) => Math.max(current, until))
  }, [])
  useEffect(() => {
    if (!spotifyLimitUntil) return
    const tick = setInterval(() => {
      const now = Date.now()
      setClockNow(now)
      if (now >= spotifyLimitUntil) setSpotifyLimitUntil(0)
    }, SPOTIFY_LIMIT_TICK_MS)
    return () => clearInterval(tick)
  }, [spotifyLimitUntil])
  const statusText =
    message ||
    (spotifyLimitUntil > clockNow ? spotifyLimitMessage(spotifyLimitUntil, clockNow) : '')
  const [invitation, setInvitation] = useState<{ url: string; expiresAt: number }>()
  const [busy, wait] = useState(false)
  // The DJ's latest suggestion and when it arrived, shown in the chat.
  const [recommendation, setRecommendation] = useState<Recommendation & { at: string }>()
  const [recommendBusy, setRecommendBusy] = useState(false)
  const [connection, setConnection] = useState<ConnectionStatus>()
  const [heroTint, setHeroTint] = useState(DEFAULT_HERO_TINT)
  const [topUpAttempt, setTopUpAttempt] = useState(0)
  // The host's private mute list: songs and artists the DJ never picks.
  const [mutedSongs, setMutedSongs] = useState<MutedTrack[]>([])
  const [mutedArtists, setMutedArtists] = useState<MutedArtist[]>([])
  // The songs this account has liked: their thumbs show filled.
  const [likedIds, setLikedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [mobilePane, setMobilePane] = useState<'chat' | 'queue'>('chat')
  const [accountOpen, setAccountOpen] = useState(false)
  const [spotifyRecent, setSpotifyRecent] = useState<ListeningResponse | null>(null)
  const [spotifyError, setSpotifyError] = useState('')
  const [listenbrainzRecent, setListenbrainzRecent] = useState<ListeningResponse | null>(null)
  const [listenbrainzError, setListenbrainzError] = useState('')
  const [shareForAi, setShareForAi] = useState(false)
  const [listenMessage, setListenMessage] = useState('')
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null)
  const [sdkArt, setSdkArt] = useState<{ uri: string; url: string }>()
  const [failedArt, setFailedArt] = useState<string>()
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [musicalDna, setMusicalDna] = useState<MusicalDna | null>(null)
  const [dnaStatus, setDnaStatus] = useState<
    'idle' | 'loading' | 'ready' | 'consent_required' | 'unavailable' | 'error'
  >('idle')
  const [dnaError, setDnaError] = useState('')
  const [expandedPattern, setExpandedPattern] = useState<number | null>(null)
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const voiceEnabledRef = useRef(voiceEnabled)
  voiceEnabledRef.current = voiceEnabled
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [customDjs, setCustomDjs] = useState<CustomDj[]>([])
  const [djsLoading, setDjsLoading] = useState(false)
  const [djsError, setDjsError] = useState('')
  const [djMessage, setDjMessage] = useState('')
  const [newDjName, setNewDjName] = useState('')
  const [newDjStyle, setNewDjStyle] = useState('Alternative')
  const [newDjPrompt, setNewDjPrompt] = useState('')
  const [creatingDj, setCreatingDj] = useState(false)
  const [editingDjId, setEditingDjId] = useState<string | null>(null)
  const [editDjName, setEditDjName] = useState('')
  const [editDjPrompt, setEditDjPrompt] = useState('')
  const [editDjStyle, setEditDjStyle] = useState('')
  const [updatingDj, setUpdatingDj] = useState(false)
  const trackPlaybackStop = useRef<(() => void) | null>(null)
  // MU0c: transport state for the active playback session (the host's SDK
  // device or a verified preview element). Playback without a device carries
  // no controls and the UI never pretends otherwise.
  const playbackRef = useRef<PlaybackResult | null>(null)
  const lastPlayedTrackId = useRef<string | null>(null)
  const [volume, setVolume] = useState(() => Math.round(DEFAULT_PLAYER_VOLUME * 100))
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  // When the current song started on this device, to estimate when it ends.
  const trackStartedAt = useRef(0)
  const playerHandleRef = useRef<SpotifyPlayerHandle | null>(null)
  // MU0b: the host's in-browser Web Playback SDK device, when one is connected.
  const spotifyDeviceId = useRef<string | null>(null)
  const [needsReconsent, setNeedsReconsent] = useState(false)
  // Volume drags are coalesced into one telemetry event per manipulation,
  // with the level before the drag and after it.
  const volumeBefore = useRef<number | null>(null)
  const volumeTelemetry = useRef(
    createDebouncedEmitter(() => {
      const room = partyRef.current
      const trackId = lastPlayedTrackId.current
      const before = volumeBefore.current
      volumeBefore.current = null
      if (!room || !trackId) return
      void emitPlaybackEvent(room.id, {
        kind: 'volume',
        trackId,
        origin: 'player',
        ...(before === null ? {} : { valueBefore: String(before) }),
        valueAfter: String(volumeRef.current),
      })
    }, VOLUME_TELEMETRY_DEBOUNCE_MS),
  ).current
  // Host telemetry: the UI reports what only the player knows (positions,
  // volume, controls used outside Encore); the acting account, actor class,
  // DJ, style and the song's source are derived server-side.
  type PlayerReport = Omit<PlaybackEventInput, 'kind' | 'trackId'>
  function emitManipulation(
    kind: PlaybackEventInput['kind'],
    trackId?: string | null,
    report: PlayerReport = {},
  ) {
    const room = partyRef.current
    const target = trackId ?? lastPlayedTrackId.current ?? room?.currentTrack?.id ?? null
    if (!room || (!target && kind !== 'voice-toggle')) return
    void emitPlaybackEvent(room.id, { kind, trackId: target, ...report })
  }
  const telemetryMs = (ms: number) =>
    Math.max(0, Math.min(MAX_TELEMETRY_POSITION_MS, Math.round(ms)))
  // Where the playing song is: the Spotify player's own state, otherwise an
  // estimate from when the song started on this device.
  async function playerPosition(): Promise<PlayerReport> {
    if (!playbackRef.current) return {}
    const state = (await playerHandleRef.current?.getCurrentState?.().catch(() => null)) as
      | { position?: unknown; duration?: unknown }
      | null
      | undefined
    if (state && typeof state.position === 'number') {
      return {
        positionMs: telemetryMs(state.position),
        ...(typeof state.duration === 'number' ? { durationMs: telemetryMs(state.duration) } : {}),
      }
    }
    const duration = partyRef.current?.currentTrack?.durationMs
    return {
      positionMs: telemetryMs(performance.now() - trackStartedAt.current),
      ...(duration ? { durationMs: telemetryMs(duration) } : {}),
    }
  }
  const [rotationStatus, setRotationStatus] = useState('')
  // True while the DJ is searching for a song to top up the queue (host only).
  const [djSearching, setDjSearching] = useState(false)
  // The SDK can report playing before the HTTP play request resolves.
  const initialState = useRef<unknown>(null)
  const sdkState = useRef<((value: unknown) => void) | null>(null)
  const preparing = useRef<Promise<void> | null>(null)
  const cursors = useRef(new Map<string, RotationMemory>())
  const activeDj = resolveNextRoomDj(party?.dj)
  const personalDj = customDjs.find((d) => d.name === activeDj)
  const preferenceKey = JSON.stringify([user?.id, personalDj?.id ?? activeDj])
  const style = personalDj?.style || presetDjs.find((d) => d.dj === activeDj)?.style || 'dance'
  const currentTrack = party?.currentTrack ?? null
  const requestTracks = party?.requestTracks ?? []
  const requesters = new Map(party?.guestRequests?.map(({ trackId, name }) => [trackId, name]))
  const next = nextTrack(requestTracks)
  const playerTrack = currentTrack ?? (guest ? null : next)

  // A late response must not reopen a closed room or replace a newer revision.
  function applyRoom(room: Party) {
    const current = partyRef.current
    if (!current || current.id !== room.id || current.revision > room.revision) return false
    if (current.dj !== room.dj || current.current !== room.current) {
      setRecommendation(undefined)
    }
    partyRef.current = room
    update(room)
    return true
  }

  useEffect(() => {
    sessionStorage.removeItem('encore-room-keys')
    if (new URLSearchParams(location.hash.slice(1)).has('invite')) {
      // An invalid invite is still an explicit request to join, not an owner open.
      admit({ type: 'link', token: inviteToken(location.hash) })
      history.replaceState(history.state, '', location.pathname + location.search)
    }
    // Back from Spotify sign-in: the server says which room the invite it held
    // admitted the guest to, or that it refused it, even in a new tab.
    const returned = new URLSearchParams(location.search)
    const joinedRoom = returned.get('joined')
    const failedAdmission = returned.get('invite') === 'failed'
    if (joinedRoom || failedAdmission || returned.get('invite') === 'invalid') {
      admit(
        failedAdmission
          ? {
              type: 'admissionFailed',
              attempt: new URLSearchParams(location.hash.slice(1)).get('attempt'),
            }
          : { type: 'returned', roomId: joinedRoom || null },
      )
      returned.delete('joined')
      returned.delete('invite')
      const query = returned.toString()
      history.replaceState(history.state, '', location.pathname + (query ? '?' + query : ''))
    } else if (admission.current.current.phase === 'signing-in') {
      // Denial, a reload or Back without completing the provider round trip.
      admit({ type: 'signInFailed' })
    }
    function restoreFromHistory(event: PageTransitionEvent) {
      if (event.persisted && admission.current.current.phase === 'signing-in')
        admit({ type: 'signInFailed' })
    }
    function reopenInvitation() {
      // Reopening the link at / changes only the fragment. Run the normal
      // initialisation so it consumes the invitation and rechecks the session.
      if (new URLSearchParams(location.hash.slice(1)).has('invite')) location.reload()
    }
    window.addEventListener('pageshow', restoreFromHistory)
    window.addEventListener('hashchange', reopenInvitation)
    if (isListeningView(location.search)) setTab('listening')
    if (isProfileView(location.search)) setTab('profile')
    const error = authMessage(new URLSearchParams(location.search).get('auth'))
    if (error) tell(error)
    if (admission.current.current.phase === 'named') setSession('signed-out')
    else
      call<SessionInfo>('auth/session')
        .then((info) => {
          if (!info.authenticated || !info.user) {
            setSession('signed-out')
            return
          }
          setUser(info.user)
          setSession('signed-in')
          call<{ djs: CustomDj[] }>('djs')
            .then((res) => setCustomDjs(res.djs))
            .catch(() => {})
        })
        .catch(() => {
          setSession('signed-out')
          tell('Could not check your sign-in. Reload to retry.')
        })
    return () => {
      window.removeEventListener('pageshow', restoreFromHistory)
      window.removeEventListener('hashchange', reopenInvitation)
      trackPlaybackStop.current?.()
    }
  }, [])

  useEffect(() => {
    if (session !== 'signed-in') return
    const view = admissionView(admission.current.current)
    const { guest: invited, target } = view
    setGuest(invited)
    if (view.notice) {
      setRoomError(view.notice === 'invalid' ? invalidInvitation : unavailableInvitation)
      return
    }
    let active = true
    call<Party>('party', target, undefined, invited ? 'GET' : 'PUT')
      .then((data) => {
        if (!active) return
        const room = partySchema.parse(data)
        // After admission the session and live membership suffice, including on
        // reload. A result for an invite the guest has since replaced is stale.
        if (
          typeof target === 'object' &&
          admit({ type: 'joined', token: target.invite, roomId: room.id }).rejected
        )
          return
        partyRef.current = room
        update(room)
      })
      .catch((err) => {
        if (!active) return
        if (err.status === 401) {
          setSession('signed-out')
          tell('Your session has expired. Sign in again.')
        } else if (invited && (err.status === 403 || err.status === 404)) {
          const refused = admit(
            typeof target === 'object'
              ? { type: 'refused', token: target.invite }
              : { type: 'lost', roomId: target ?? '' },
          )
          if (!refused.rejected) setRoomError(invalidInvitation)
        } else {
          setRoomError('Could not open the listening room.')
        }
      })
    return () => {
      active = false
    }
  }, [session])

  useEffect(() => {
    if (!roomId) return
    let active = true
    async function sync() {
      try {
        const room = await call<Party>('party', roomId)
        if (!active) return
        applyRoom(room)
        tell((message) => (message === syncError ? '' : message))
      } catch (err) {
        if (!active || partyRef.current?.id !== roomId) return
        const { status } = err as { status?: number }
        if (status === 401 || status === 403 || status === 404) {
          // A guest who lost access (revoked, replaced or closed) stays refused
          // on reload: the admission records it. A rejected loss (the guest has
          // since moved on) changes nothing here.
          if (status !== 401 && guest && roomId && admit({ type: 'lost', roomId }).rejected) return
          clearRoom()
          if (status === 401) {
            setSession('signed-out')
            tell('Your session has expired. Sign in again.')
          } else {
            setRoomError(guest ? invalidInvitation : closedRoom)
          }
        } else tell(syncError)
      }
    }
    const timer = setInterval(sync, 2500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [roomId, guest])

  // MU0b: host-side Web Playback SDK device lifecycle. Audio plays on the host's
  // browser; guests never instantiate a device. The device is disposed on room exit,
  // sign-out and tab teardown.
  useEffect(() => {
    if (session !== 'signed-in' || !roomId || guest) return
    let handle: SpotifyPlayerHandle | null = null
    let cancelled = false
    void connectSpotifyPlayer({
      onStateChange: (state) => {
        if (cancelled) return
        if (sdkState.current) sdkState.current(state)
        else initialState.current = state
      },
    }).then((connected) => {
      if (cancelled) {
        connected?.disconnect()
        return
      }
      handle = connected
      playerHandleRef.current = connected
      spotifyDeviceId.current = connected?.deviceId ?? null
    })
    return () => {
      cancelled = true
      handle?.disconnect()
      playerHandleRef.current = null
      spotifyDeviceId.current = null
    }
  }, [session, roomId, guest])

  // MU0c: guests play preview clips on their own device; when the host moves
  // the room on, the guest's local session is stale and must stop honestly.
  const currentTrackId = currentTrack?.id ?? null
  useEffect(() => {
    if (!guest || !playing || !currentTrackId) return
    if (lastPlayedTrackId.current !== currentTrackId) {
      stopPlayback()
      setPlaybackStatus('')
    }
  }, [currentTrackId, playing, guest])

  useEffect(() => {
    if (session !== 'signed-in' || tab !== 'listening') return
    let active = true
    const outcome = new URLSearchParams(location.search).get('listenbrainz')
    setSpotifyError('')
    setListenbrainzError('')
    setListenMessage(listenbrainzMessage(outcome))
    call<ListeningResponse>('listening/spotify')
      .then((data) => {
        if (active) setSpotifyRecent(data)
      })
      .catch(() => {
        if (active) setSpotifyError('Spotify recent plays are unavailable.')
      })
    call<ConnectionStatus>('listening/connection')
      .then((status) => {
        if (!active) return
        setConnection(status)
        if (outcome === 'connected') setListenMessage(connectedMessage(status))
        if (!status.connected) {
          setListenbrainzRecent(null)
          return
        }
        setShareForAi(status.shareForAi)
        call<ListeningResponse>('listening/listenbrainz')
          .then((data) => {
            if (active) setListenbrainzRecent(data)
          })
          .catch(() => {
            if (active) setListenbrainzError('ListenBrainz recent listens are unavailable.')
          })
      })
      .catch(() => {
        if (active) setListenbrainzError('Could not check the ListenBrainz connection.')
      })
    return () => {
      active = false
    }
  }, [session, tab])

  // Phase 8 MU2: private Musical DNA is fetched only when ListenBrainz is
  // connected with AI sharing on.
  useEffect(() => {
    if (session !== 'signed-in' || tab !== 'listening') return
    if (!connection) {
      setDnaStatus('loading')
      return
    }
    if (!connection.connected || !connection.shareForAi) {
      setMusicalDna(null)
      setDnaStatus('consent_required')
      setDnaError('')
      setExpandedPattern(null)
      return
    }
    let active = true
    setDnaStatus('loading')
    setDnaError('')
    call<{ status: string; dna: MusicalDna | null }>('insights', undefined, { kind: 'dna' })
      .then((data) => {
        if (!active) return
        if (data.status === 'ready' && data.dna) {
          setMusicalDna(data.dna)
          setDnaStatus('ready')
          return
        }
        setMusicalDna(null)
        if (data.status === 'consent_required') setDnaStatus('consent_required')
        else if (data.status === 'unavailable') setDnaStatus('unavailable')
        else setDnaStatus('error')
      })
      .catch(() => {
        if (!active) return
        setMusicalDna(null)
        setDnaStatus('error')
        setDnaError('Musical DNA is unavailable right now.')
      })
    return () => {
      active = false
    }
  }, [session, tab, connection?.connected, connection?.shareForAi])

  // The host's DJ menu on the room page lists their custom DJs.
  useEffect(() => {
    if (session !== 'signed-in' || tab !== 'room' || guest) return
    let active = true
    call<{ djs: CustomDj[] }>('djs')
      .then((res) => {
        if (active) setCustomDjs(res.djs)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [session, tab, guest])

  useEffect(() => {
    if (session !== 'signed-in' || tab !== 'profile') return
    let active = true
    setProfileLoading(true)
    setDjsLoading(true)
    setProfileError('')
    setDjsError('')
    call<{ profile: UserProfile }>('profile')
      .then((res) => {
        if (active) setProfile(res.profile)
      })
      .catch(() => {
        if (active) setProfileError('Could not load your musical profile.')
      })
      .finally(() => {
        if (active) setProfileLoading(false)
      })

    call<{ djs: CustomDj[] }>('djs')
      .then((res) => {
        if (active) setCustomDjs(res.djs)
      })
      .catch(() => {
        if (active) setDjsError('Could not load your custom DJs.')
      })
      .finally(() => {
        if (active) setDjsLoading(false)
      })

    return () => {
      active = false
    }
  }, [session, tab])

  useEffect(() => {
    if (session === 'signed-in' && tab === 'listening') void loadMuted()
  }, [session, tab])

  useEffect(() => {
    if (session !== 'signed-in') return
    let live = true
    call<{ trackIds: string[] }>('library/likes')
      .then(({ trackIds }) => live && setLikedIds(new Set(trackIds)))
      .catch(() => {
        // Thumbs start as outlines; a click still records the like.
      })
    return () => {
      live = false
    }
  }, [session])

  // Keep the DJ's songs queued: whenever the host has the room open (playing,
  // paused, stopped or just reloaded), add one DJ pick at a time until the
  // queue holds the server's queueDepth. Each pick changes the room revision,
  // which runs this effect again for the next; a failed pick is retried after
  // DJ_TOP_UP_RETRY_MS. The server queues people's requests ahead of DJ picks.
  // Topping up never starts playback.
  // While a search runs, a "looking for more music" row ends the queue. It
  // stays between back-to-back picks and goes when the queue is full or a
  // search comes back empty (the retry brings it back).
  useEffect(() => {
    if (!party || !needsDjTopUp(party, guest)) {
      setDjSearching(false)
      return
    }
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const room = party
    setRotationStatus('')
    const showSearching = setTimeout(() => {
      if (!cancelled) setDjSearching(true)
    }, DJ_SEARCH_INDICATOR_DELAY_MS)
    const active = () =>
      !cancelled && partyRef.current?.revision === room.revision && partyRef.current.id === room.id
    const retryLater = (waitMs = DJ_TOP_UP_RETRY_MS) => {
      retry = setTimeout(() => setTopUpAttempt((n) => n + 1), Math.max(DJ_TOP_UP_RETRY_MS, waitMs))
    }
    const prepare = async () => {
      const pick = rotation(style, cursors.current.get(preferenceKey))
      const { track } = await call<{ track: RoomTrack | null }>('party/rotation', room.id, pick)
      if (!active()) return
      if (track && track.id !== room.current && !room.requests.includes(track.id)) {
        const queued = await call<Party>('party/requests', room.id, {
          track,
          revision: room.revision,
          djPick: true,
          origin: 'dj-pick',
        })
        if (active() && applyRoom(queued)) cursors.current.set(preferenceKey, pick)
        return
      }
      if (active()) {
        clearTimeout(showSearching)
        setDjSearching(false)
        setRotationStatus(
          'No matching DJ pick was available. Ask the DJ in chat to keep music playing.',
        )
        retryLater()
      }
    }
    preparing.current = prepare().catch((err: { retryAfterMs?: number }) => {
      if (!active()) return
      clearTimeout(showSearching)
      setDjSearching(false)
      // Spotify is rate-limiting the app: wait as long as it asks.
      if (err.retryAfterMs) {
        noteSpotifyLimit(err.retryAfterMs)
        retryLater(err.retryAfterMs)
        return
      }
      setRotationStatus('Could not prepare the next song. Check the queue.')
      retryLater()
    })
    return () => {
      cancelled = true
      clearTimeout(showSearching)
      if (retry) clearTimeout(retry)
    }
  }, [guest, roomId, party?.revision, style, preferenceKey, topUpAttempt])

  // Song packages: ask the server to prepare the next songs (and a due DJ
  // announcement with its voice) ahead of time. The server only generates
  // within a minute of the next song, so asking early costs nothing.
  const prepareSongs = (room: Party) => {
    const duration = room.currentTrack?.durationMs ?? 0
    const elapsed = performance.now() - trackStartedAt.current
    void call('party/dj/prepare', room.id, {
      startsInMs: Math.max(0, Math.round(duration - elapsed)),
      // With DJ voice off, comments are still prepared for chat but never voiced.
      voice: voiceEnabledRef.current,
    }).catch(() => {})
  }
  // About 45 seconds before the current song ends (at once for short songs):
  // one timer per song, never reset by queue changes.
  useEffect(() => {
    if (guest || !partyRef.current || !playing) return
    const duration = partyRef.current.currentTrack?.durationMs ?? 0
    const remaining = duration - (performance.now() - trackStartedAt.current)
    const timer = setTimeout(
      () => partyRef.current && prepareSongs(partyRef.current),
      Math.max(250, remaining - 45000),
    )
    return () => clearTimeout(timer)
  }, [guest, party?.id, party?.current, playing])
  // Shortly after the queue or the DJ voice switch changes, so the package
  // follows the song that is now next.
  useEffect(() => {
    if (guest || !partyRef.current || !playing) return
    const timer = setTimeout(() => partyRef.current && prepareSongs(partyRef.current), 1000)
    return () => clearTimeout(timer)
  }, [guest, party?.id, party?.revision, playing, voiceEnabled])

  async function advance(session: PlaybackResult, trackId: string, alreadyPlayingUri?: string) {
    const generation = transport.current.current.generation
    const dj = partyRef.current?.dj
    const active = () =>
      playbackRef.current === session &&
      roomId === partyRef.current?.id &&
      isCurrent(transport.current.current, generation)
    if (!roomId || !active()) return
    if (guest) {
      stopPlayback()
      setPlaybackStatus('Preview finished.')
      return
    }
    try {
      await preparing.current
      if (!active()) return
      const room = await call<Party>('party', roomId)
      if (!active()) return
      const next = alreadyPlayingUri
        ? room.requestTracks.find((track) => track.uri === alreadyPlayingUri)
        : nextTrack(room.requestTracks)
      if (
        room.id !== roomId ||
        room.dj !== dj ||
        room.current !== trackId ||
        !next ||
        (!alreadyPlayingUri && next.id !== room.requests[0])
      ) {
        // The song ended with nothing left in Coming up.
        if (!next && room.id === roomId && room.current === trackId)
          emitManipulation('queue-empty', trackId, { origin: 'player' })
        stopPlayback()
        setPlaybackStatus('Playback finished. Check the queue.')
        return
      }
      const updated = await call<Party>('party/current', roomId, {
        dj: room.dj,
        current: next,
        revision: room.revision,
      })
      if (!active()) return
      if (updated.current !== next.id || !updated.currentTrack)
        throw new Error('Unexpected current track')
      if (!applyRoom(updated)) return
      if (alreadyPlayingUri) {
        const handover = transport.dispatch({
          type: 'handover',
          trackId: updated.currentTrack.id,
          playing: session.playing,
          controllable: controllable(session),
        })
        if (!handover.rejected) applyPlaybackResult(session, updated.currentTrack)
      } else await playTrack(updated.currentTrack, false)
    } catch {
      if (active()) {
        stopPlayback()
        setPlaybackStatus('Could not advance. Check the room and press Play.')
      }
    }
  }

  function stopPlayback() {
    transport.dispatch({ type: 'stop' })
    initialState.current = null
    sdkState.current = null
    preparing.current = null
    trackPlaybackStop.current?.()
    trackPlaybackStop.current = null
    playbackRef.current = null
    lastPlayedTrackId.current = null
    volumeTelemetry.cancel()
    setNeedsReconsent(false)
  }

  // A session exposes pause, resume and volume, or it can't be controlled.
  const controllable = (result: PlaybackResult) =>
    !!(result.pause && result.resume && result.setVolume)

  // Tells the transport a requested start has its session; stale if the
  // listener stopped or started something else meanwhile.
  function startSession(request: number, track: RoomTrack, result: PlaybackResult) {
    return transport.dispatch({
      type: 'started',
      request,
      trackId: track.id,
      playing: result.playing,
      controllable: controllable(result),
    })
  }

  // Wires the transport state for an active playback session. Only sessions
  // exposing pause/resume/setVolume are controllable.
  function applyPlaybackResult(result: PlaybackResult, track: RoomTrack) {
    const trackId = track.id
    playbackRef.current = result
    let completed = false
    const finish = (alreadyPlayingUri?: string) => {
      if (completed || playbackRef.current !== result) return
      completed = true
      // The song played to its end.
      emitManipulation('complete', trackId, {
        origin: 'player',
        ...(track.durationMs ? { durationMs: telemetryMs(track.durationMs) } : {}),
      })
      void advance(result, trackId, alreadyPlayingUri)
    }
    result.onEnded?.(() => finish())
    if (result.mode === 'spotify-sdk' && result.playing && !guest) {
      // Completion and handover live in trackObserver (completion.ts), under
      // test; this page only wires it up and shows live artwork.
      const observe = trackObserver(track.uri, {
        queued: () => partyRef.current?.requestTracks.map((t) => t.uri) ?? [],
        finish,
        trace: (entry) => tracePlayback({ track: track.uri, ...entry }),
      })
      // The last state seen, to spot controls used outside Encore.
      let lastSnapshot: PlayerSnapshot | null = null
      const checkState = (state: unknown, via: 'event' | 'poll' = 'event') => {
        const s = state as {
          paused?: unknown
          position?: unknown
          duration?: unknown
          track_window?: {
            current_track?: { uri?: string; album?: { images?: Array<{ url?: string }> } }
          }
        } | null
        const currentUri = s?.track_window?.current_track?.uri
        if (
          currentUri &&
          typeof s?.paused === 'boolean' &&
          typeof s.position === 'number' &&
          typeof s.duration === 'number'
        ) {
          const snapshot: PlayerSnapshot = {
            uri: currentUri,
            paused: s.paused,
            positionMs: s.position,
            durationMs: s.duration,
            at: performance.now(),
          }
          const control = externalControl(lastSnapshot, snapshot, {
            paused: expectedPaused(transport.current.current),
          })
          if (control) {
            const { kind, positionMs } = control
            emitManipulation(kind, trackId, {
              origin: 'spotify-app',
              positionMs: telemetryMs(positionMs),
              durationMs: telemetryMs(snapshot.durationMs),
              ...(control.kind === 'external-seek'
                ? { valueBefore: control.valueBefore, valueAfter: control.valueAfter }
                : {}),
              ...(control.kind === 'external-skip' ? { relatedTrackId: control.relatedUri } : {}),
            })
          }
          transport.dispatch({ type: 'reported', paused: snapshot.paused })
          lastSnapshot = snapshot
        }
        const art = s?.track_window?.current_track?.album?.images?.[0]?.url
        if (
          currentUri &&
          currentUri === partyRef.current?.currentTrack?.uri &&
          art &&
          albumArtUrlSchema.safeParse(art).success
        ) {
          setSdkArt((previous) =>
            previous?.uri === currentUri && previous.url === art
              ? previous
              : { uri: currentUri, url: art },
          )
        }
        observe(state, via)
      }
      sdkState.current = checkState
      if (initialState.current) checkState(initialState.current)
      initialState.current = null

      const timer = setInterval(() => {
        // A handover keeps the device but installs a new observer for the next track.
        if (sdkState.current !== checkState) {
          clearInterval(timer)
          return
        }
        void playerHandleRef.current
          ?.getCurrentState?.()
          .then((s) => {
            if (sdkState.current === checkState) checkState(s, 'poll')
          })
          .catch(() => {})
      }, PLAYBACK_POLL_MS)
    }
    lastPlayedTrackId.current = trackId
    trackStartedAt.current = performance.now()
    trackPlaybackStop.current = result.stop ?? null
    setPlaybackStatus(result.label)
    setNeedsReconsent(result.needsReconsent === true)
  }

  // Host playback tiers: Spotify Web Playback first, then the verified preview
  // clip, then an honest unavailable label. 'play' telemetry fires only for an
  // explicit user action — room transitions record their own server-side events.
  async function playTrack(track: RoomTrack, emitPlay = true) {
    stopPlayback()
    setPlaybackStatus('Starting playback…')
    const request = transport.dispatch({ type: 'start', trackId: track.id }).state.request
    try {
      const result = await initiateTrackPlayback({
        uri: track.uri,
        previewUrl: track.previewUrl,
        deviceId: spotifyDeviceId.current,
      })
      if (startSession(request, track, result).rejected) {
        if (!playbackRef.current || result.mode === 'audio-preview') result.stop?.()
        return
      }
      applyPlaybackResult(result, track)
      if (result.playing && emitPlay) emitManipulation('play', track.id)
    } catch {
      transport.dispatch({ type: 'failed', request })
      setPlaybackStatus('')
      tell('Audio could not start.')
    }
  }

  // Guest tier (MU0c): a verified Audio Preview Clip on the guest's own device,
  // degrading to an honest unavailable label. Guests never touch the SDK or the
  // host play endpoint.
  async function playGuestPreview(track: RoomTrack) {
    stopPlayback()
    setPlaybackStatus('Starting playback…')
    const request = transport.dispatch({ type: 'start', trackId: track.id }).state.request
    const result = await initiatePreviewPlayback(track.previewUrl)
    // The host moved the room on while the preview loaded.
    const moved = partyRef.current?.current !== track.id
    if (moved) transport.dispatch({ type: 'failed', request })
    if (moved || startSession(request, track, result).rejected) {
      result.stop?.()
      return
    }
    applyPlaybackResult(result, track)
    if (result.playing) emitManipulation('play', track.id)
  }

  async function togglePlayPause() {
    if (!currentTrack) {
      if (playerTrack) await change(playerTrack, true, 'player')
      else await startWithDjPick()
      return
    }
    // A transport action silences the DJ's voice as well.
    stopDjVoice()
    if (!playing) {
      if (guest) await playGuestPreview(currentTrack)
      else await playTrack(currentTrack)
      return
    }
    const position = await playerPosition()
    const { request } = transport.dispatch({ type: 'toggle' }).state
    const nextPaused = await togglePauseResume(
      playbackRef.current,
      transportView(transport.current.current).paused,
      (kind) => emitManipulation(kind, undefined, { ...position, origin: 'player' }),
    )
    transport.dispatch({ type: 'toggled', request, paused: nextPaused })
    if (nextPaused === null) tell('This playback session cannot be controlled.')
  }

  function stopTransport() {
    // Where the song was stopped is read first; the event follows the stop.
    const trackId = lastPlayedTrackId.current
    const position = playing && trackId ? playerPosition() : null
    // A transport action silences the DJ's voice as well.
    stopDjVoice()
    stopPlayback()
    setPlaybackStatus('')
    if (trackId && position)
      void position.then((report) =>
        emitManipulation('stop', trackId, { ...report, origin: 'player' }),
      )
  }

  // The DJ's prepared voice clip plays over the music, which is lowered while
  // the DJ talks and restored afterwards. Host only, and only with voice on.
  function speakAnnouncement(announcementId: string) {
    if (guest || !voiceEnabledRef.current || !roomId) return
    const src = roomPath(
      `/api/party/dj/announcements/${encodeURIComponent(announcementId)}/audio`,
      roomId,
    )
    void playDjVoice(src, {
      duck: (lowered) => {
        const level = volumeRef.current
        // The Spotify device persists across songs; the announcement can land
        // while one song's session hands over to the next.
        void applyTransportVolume(
          playerHandleRef.current ?? playbackRef.current,
          lowered ? Math.round(level * DJ_VOICE_DUCK_RATIO) : level,
        )
      },
    })
  }

  function onVolumeChange(percent: number) {
    if (volumeBefore.current === null) volumeBefore.current = volumeRef.current
    setVolume(percent)
    void applyTransportVolume(playbackRef.current, percent).then((applied) => {
      if (applied) volumeTelemetry.schedule()
    })
  }

  // Guest skip is honest and local-only: only the host can move the room on.
  function skipLocalPlayback() {
    const trackId = lastPlayedTrackId.current
    const position = playerPosition()
    // A transport action silences the DJ's voice as well.
    stopDjVoice()
    void position.then((report) =>
      emitManipulation('skip', trackId, { ...report, origin: 'player' }),
    )
    stopPlayback()
    setPlaybackStatus('')
    tell('Skipped on your device. Only the host can change the room track.')
  }

  // Next, opening songs and confirmed recommendations share the same revision check.
  async function setCurrent(
    room: Party,
    track: RoomTrack,
    skipped: { report: Promise<PlayerReport>; origin?: TelemetryOrigin } = {
      report: Promise.resolve({}),
    },
  ) {
    const updated = await call<Party>('party/current', room.id, {
      current: track,
      dj: room.dj,
      revision: room.revision,
    })
    if (updated.current !== track.id || !updated.currentTrack || !applyRoom(updated))
      throw new Error('Room changed')
    const replaced = room.current
    if (replaced && replaced !== track.id)
      void skipped.report.then((report) =>
        emitManipulation('skip', replaced, {
          ...report,
          relatedTrackId: track.id,
          ...(skipped.origin ? { origin: skipped.origin } : {}),
        }),
      )
    return updated.currentTrack
  }

  async function change(track: RoomTrack, start = playing, origin?: TelemetryOrigin) {
    if (guest || !party || partyRef.current?.id !== party.id) return false
    // Where the replaced song had got to, read before it stops.
    const report = playing ? playerPosition() : Promise.resolve({})
    const generation = transport.dispatch({ type: 'supersede' }).state.generation
    try {
      const accepted = await setCurrent(party, track, { report, origin })
      if (!isCurrent(transport.current.current, generation)) return false
      if (start) await playTrack(accepted, false)
      else {
        stopPlayback()
        setPlaybackStatus('')
      }
      return true
    } catch {
      if (isCurrent(transport.current.current, generation)) tell('Could not update this party.')
      return false
    }
  }

  async function resolveTrack(title: string, artist: string): Promise<RoomTrack | null> {
    let data: { track: ResolvedSpotifyTrack | null }
    try {
      data = await call('spotify/resolve', undefined, { title, artist })
    } catch (error) {
      if (error instanceof TypeError)
        tell('Network error while looking up the track. Please try again.')
      else if (error instanceof Error && error.message === 'Spotify access unavailable')
        tell('Spotify access unavailable. Reconnect Spotify and try again.')
      else tell('Spotify lookup failed. Please try again.')
      return null
    }
    if (!data.track) {
      tell('Could not confirm a Spotify recording. Check the title, artist and version.')
      return null
    }
    return { ...data.track, provider: 'spotify' }
  }

  useEffect(() => {
    if (!invitation) return
    const timer = setTimeout(() => setInvitation(undefined), invitation.expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [invitation])

  async function invite() {
    if (!roomId || guest) return
    wait(true)
    try {
      // Issuing another invitation revokes the previous one, so reuse a live link.
      let link = invitation
      if (!link || link.expiresAt <= Date.now()) {
        const { token, expiresAt } = await call<{ token: string; expiresAt: number }>(
          'party/invitations',
          roomId,
          {},
        )
        if (partyRef.current?.id !== roomId) return
        link = { url: location.origin + '/#invite=' + token, expiresAt }
        setInvitation(link)
      }
      // The link shows in the status bar, the one place messages appear.
      const warning =
        'Anyone with this link can join until ' +
        new Date(link.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
        ' or until you revoke it.'
      try {
        await navigator.clipboard.writeText(link.url)
        tell(`Invite link copied: ${link.url} ${warning}`)
      } catch {
        tell(`Copy this invite link: ${link.url} ${warning}`)
      }
    } catch {
      tell('Could not create an invitation. Please try again.')
    } finally {
      wait(false)
    }
  }

  function clearRoom() {
    transport.dispatch({ type: 'supersede' })
    stopPlayback()
    setPlaybackStatus('')
    partyRef.current = undefined
    update(undefined)
    setInvitation(undefined)
    setRecommendation(undefined)
    setSdkArt(undefined)
    setFailedArt(undefined)
    tell('')
  }

  async function close() {
    if (!roomId || guest) return
    wait(true)
    try {
      await call('party', roomId, undefined, 'DELETE')
      clearRoom()
      setRoomError(closedRoom)
    } catch {
      tell('Could not close the party.')
    } finally {
      wait(false)
    }
  }

  async function removeQueuedTrack(trackId: string) {
    if (!party) return
    try {
      const updated = await call<Party>(
        `party/requests/${encodeURIComponent(trackId)}`,
        party.id,
        { revision: party.revision },
        'DELETE',
      )
      if (applyRoom(updated)) tell('Removed track from queue.')
    } catch (err: unknown) {
      tell((err as Error).message || 'Could not remove track from queue.')
    }
  }

  // Muting adds to the host's private list; the server removes the DJ's
  // queued picks it covers (people's requests stay) and the DJ never picks
  // them again. The DJ then tops the queue back up.
  async function mute(path: string, body: object, done: string): Promise<boolean> {
    try {
      await call(path, undefined, body)
      tell(done)
      const room = partyRef.current
      if (room) applyRoom(await call<Party>('party', room.id))
      return true
    } catch (err: unknown) {
      tell((err as Error).message || 'Could not update your mute list.')
      return false
    }
  }
  const muteSong = (track: RoomTrack, origin: TelemetryOrigin) =>
    mute(
      'library/muted',
      {
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        ...(track.albumArtUrl ? { albumArtUrl: track.albumArtUrl } : {}),
        ...(partyRef.current ? { roomId: partyRef.current.id } : {}),
        origin,
      },
      `Muted ${track.title}. The DJ won't pick it again.`,
    )
  // Mute on the now-playing card: mute the song playing, then move on to the
  // next song in Coming up (or stop, with nothing queued).
  async function muteCurrent() {
    const track = partyRef.current?.currentTrack
    if (!track || guest) return
    if (!(await muteSong(track, 'player'))) return
    const upNext = nextTrack(partyRef.current?.requestTracks ?? [])
    if (upNext) await change(upNext, playing, 'player')
    else stopTransport()
    // Moving on shows "Starting playback…"; say what was muted once more, so
    // the confirmation is the message left showing.
    tell(`Muted ${track.title}. The DJ won't pick it again.`)
  }
  const muteArtist = (track: RoomTrack, origin: TelemetryOrigin) =>
    mute(
      'library/muted-artists',
      {
        artist: primaryArtist(track.artist),
        ...(track.albumArtUrl ? { albumArtUrl: track.albumArtUrl } : {}),
        ...(partyRef.current ? { roomId: partyRef.current.id } : {}),
        origin,
      },
      `Muted ${primaryArtist(track.artist)}. The DJ won't pick their songs again.`,
    )
  // A thumbs up on the playing song or a queued one. The thumb fills straight
  // away; the server records the like with everything known about the song.
  async function toggleLike(track: RoomTrack, source: LikeSource) {
    const room = partyRef.current
    if (!room) return
    const liked = !likedIds.has(track.id)
    const flip = (on: boolean) =>
      setLikedIds((ids) => {
        const next = new Set(ids)
        if (on) next.add(track.id)
        else next.delete(track.id)
        return next
      })
    flip(liked)
    try {
      await call('party/likes', room.id, { trackId: track.id, liked, source })
    } catch (err: unknown) {
      flip(!liked)
      tell((err as Error).message || 'Could not save your like.')
    }
  }
  async function loadMuted() {
    try {
      const [songs, artists] = await Promise.all([
        call<{ muted: MutedTrack[] }>('library/muted'),
        call<{ artists: MutedArtist[] }>('library/muted-artists'),
      ])
      setMutedSongs(songs.muted)
      setMutedArtists(artists.artists)
    } catch {
      tell('Could not load your mute list.')
    }
  }
  async function unmute(path: string, done: string) {
    try {
      const room = partyRef.current
      const where = `origin=my-music${room ? `&room=${encodeURIComponent(room.id)}` : ''}`
      await call(`${path}?${where}`, undefined, undefined, 'DELETE')
      tell(done)
      await loadMuted()
    } catch (err: unknown) {
      tell((err as Error).message || 'Could not update your mute list.')
    }
  }

  async function handleReorder(fromIndex: number, toIndex: number) {
    if (!party || guest) return
    const fromTrack = party.requestTracks[fromIndex]
    if (!fromTrack) return

    // Optimistic local update for instant UI response
    const nextTracks = [...party.requestTracks]
    const [moved] = nextTracks.splice(fromIndex, 1)
    nextTracks.splice(toIndex, 0, moved)
    const optimistic = {
      ...party,
      requestTracks: nextTracks,
      requests: nextTracks.map((t) => t.id),
    }
    update(optimistic)
    partyRef.current = optimistic

    const targetTrack = party.requestTracks[toIndex]
    const beforeTrackId =
      toIndex >= fromIndex
        ? (party.requestTracks[toIndex + 1]?.id ?? null)
        : (targetTrack?.id ?? null)
    try {
      const updated = await call<Party>(
        `party/requests/${encodeURIComponent(fromTrack.id)}/move`,
        party.id,
        { beforeTrackId, revision: party.revision },
        'POST',
      )
      if (applyRoom(updated)) tell(`Moved ${fromTrack.title}.`)
    } catch (err: unknown) {
      applyRoom(party)
      tell((err as Error).message || 'Could not reorder queue.')
    }
  }

  // With nothing on deck, Play asks the DJ to choose the opener, in its style.
  async function startWithDjPick() {
    if (!party || guest) return
    if (transport.dispatch({ type: 'choose' }).rejected) return
    const room = party
    let started = false
    tell('Your DJ is choosing the first song…')
    try {
      const pick = rotation(style, cursors.current.get(preferenceKey))
      const { track } = await call<{ track: RoomTrack | null }>('party/rotation', room.id, pick)
      if (partyRef.current?.id !== room.id) return
      if (!track) {
        tell('Your DJ could not find a song right now. Try again, or ask the DJ in chat.')
        return
      }
      cursors.current.set(preferenceKey, pick)
      started = await change(track, true, 'dj-pick')
      if (started) tell('')
    } catch {
      tell('Your DJ could not start the party. Please try again.')
    } finally {
      // A started song has already moved the transport on from choosing.
      if (!started) transport.dispatch({ type: 'opener-ended' })
    }
  }

  function isTrackQueued(item: { id: string; title: string; artist: string }): boolean {
    if (!party) return false
    if (party.requests.includes(item.id)) return true
    return party.requestTracks.some(
      (t) =>
        t.id === item.id ||
        (t.title.toLowerCase() === item.title.toLowerCase() &&
          t.artist.toLowerCase() === item.artist.toLowerCase()),
    )
  }

  async function queueRecentTrack(item: { title: string; artist: string; id: string }) {
    if (!party) return
    setQueueBusyId(item.id)
    try {
      const track = await resolveTrack(item.title, item.artist)
      if (!track || partyRef.current?.id !== party.id) return
      const updated = await addRequest(call, party, track, { origin: 'recent-tracks' })
      if (applyRoom(updated)) tell(`Queued ${track.title} by ${track.artist}.`)
    } catch (err: unknown) {
      tell((err as Error).message || 'Could not queue track. Check your invitation.')
    } finally {
      setQueueBusyId(null)
    }
  }

  async function unqueueRecentTrack(item: { title: string; artist: string; id: string }) {
    if (!roomId) return
    setQueueBusyId(item.id)
    try {
      const matched = party?.requestTracks.find(
        (t) =>
          t.id === item.id ||
          (t.title.toLowerCase() === item.title.toLowerCase() &&
            t.artist.toLowerCase() === item.artist.toLowerCase()),
      )
      await removeQueuedTrack(matched?.id ?? item.id)
    } finally {
      setQueueBusyId(null)
    }
  }

  async function requestSuggestion() {
    if (!party || guest) return
    setRecommendBusy(true)
    setRecommendation(undefined)
    try {
      const rec = await call<Recommendation>('party/recommendation', party.id, {})
      if (partyRef.current?.id !== party.id || partyRef.current.dj !== rec.dj) return
      setRecommendation({ ...rec, at: new Date().toISOString() })
    } catch (err: unknown) {
      const { retryAfterMs, message } = err as Error & { retryAfterMs?: number }
      if (retryAfterMs) noteSpotifyLimit(retryAfterMs)
      else tell(message || 'The DJ could not propose a next track.')
    } finally {
      setRecommendBusy(false)
    }
  }

  // The suggestion's + adds it to the end of Coming up, as a DJ pick,
  // without interrupting the current song. Says whether it was added.
  async function queueSuggestion(rec: Recommendation): Promise<boolean> {
    const room = partyRef.current
    if (!room || guest || !rec.track || room.dj !== rec.dj) return false
    try {
      const updated = await addRequest(call, room, rec.track, {
        djPick: true,
        origin: 'suggestion',
      })
      if (!applyRoom(updated)) return false
      tell(`${rec.dj} added ${rec.track.title} to Coming up.`)
      return true
    } catch (err: unknown) {
      tell((err as Error).message || 'Could not queue the suggestion.')
      return false
    }
  }

  async function refreshListenbrainz() {
    try {
      setListenbrainzError('')
      setListenbrainzRecent(await call<ListeningResponse>('listening/listenbrainz'))
    } catch {
      setListenbrainzError('ListenBrainz recent listens are unavailable.')
    }
  }

  async function toggleListenbrainzConsent() {
    if (!connection) return
    try {
      const status = await call<ConnectionStatus>('listening/listenbrainz', undefined, {
        shareForAi: !connection.shareForAi,
      })
      setConnection(status)
      setShareForAi(status.shareForAi)
      setListenMessage(
        status.shareForAi
          ? 'ListenBrainz connected with AI sharing on.'
          : 'ListenBrainz connected in display-only mode.',
      )
      if (!status.shareForAi) {
        setMusicalDna(null)
        setDnaStatus('consent_required')
        setExpandedPattern(null)
      }
      await refreshListenbrainz()
    } catch {
      setListenMessage('Could not update ListenBrainz sharing.')
    }
  }

  async function disconnectListenbrainz() {
    try {
      const status = await call<ConnectionStatus>(
        'listening/listenbrainz',
        undefined,
        undefined,
        'DELETE',
      )
      setConnection(status)
      setListenbrainzRecent(null)
      setListenbrainzError('')
      setMusicalDna(null)
      setDnaStatus('consent_required')
      setExpandedPattern(null)
      setListenMessage('ListenBrainz disconnected.')
    } catch {
      setListenMessage('Could not disconnect ListenBrainz.')
    }
  }

  function dnaTrackLabel(trackId: string): string {
    const fromListens = listenbrainzRecent?.items.find((item) => item.id === trackId)
    if (fromListens) return `${fromListens.title} · ${fromListens.artist}`
    return trackId
  }

  async function createDj() {
    if (!newDjName.trim()) {
      setDjMessage('Please provide a DJ name.')
      return
    }
    if (newDjPrompt.length > MAX_CUSTOM_DJ_PROMPT_LENGTH) {
      setDjMessage(`DJ prompt must be ${MAX_CUSTOM_DJ_PROMPT_LENGTH} characters or less.`)
      return
    }
    setCreatingDj(true)
    setDjMessage('')
    try {
      const created = await call<CustomDj>(
        'djs',
        undefined,
        {
          name: newDjName.trim(),
          style: newDjStyle.trim() || 'Alternative',
          prompt: newDjPrompt.trim() || undefined,
        },
        'POST',
      )
      setCustomDjs((prev) => [...prev, created])
      setNewDjName('')
      setNewDjPrompt('')
      setDjMessage(`Created DJ ${created.name}.`)
    } catch (err: unknown) {
      setDjMessage((err as Error).message || 'Could not create DJ.')
    } finally {
      setCreatingDj(false)
    }
  }

  // How often at most this DJ adds a cover suggestion to its chat comments.
  async function setCoverInterval(id: string, coverIntervalMinutes: CoverIntervalMinutes) {
    setDjMessage('')
    try {
      const updated = await call<CustomDj>('djs/' + id, undefined, { coverIntervalMinutes }, 'PUT')
      setCustomDjs((prev) => prev.map((d) => (d.id === id ? updated : d)))
      setDjMessage(
        coverIntervalMinutes === 0
          ? `${updated.name} won’t suggest covers.`
          : `${updated.name} suggests a cover at most every ${coverIntervalMinutes} minutes.`,
      )
    } catch (err: unknown) {
      setDjMessage((err as Error).message || 'Could not save the cover setting.')
    }
  }
  async function updateDj(id: string) {
    if (!editDjName.trim()) {
      setDjMessage('Please provide a DJ name.')
      return
    }
    if (editDjPrompt.length > MAX_CUSTOM_DJ_PROMPT_LENGTH) {
      setDjMessage(`DJ prompt must be ${MAX_CUSTOM_DJ_PROMPT_LENGTH} characters or less.`)
      return
    }
    setUpdatingDj(true)
    setDjMessage('')
    try {
      const updated = await call<CustomDj>(
        'djs/' + id,
        undefined,
        {
          name: editDjName.trim(),
          style: editDjStyle.trim() || undefined,
          prompt: editDjPrompt.trim() || undefined,
        },
        'PUT',
      )
      setCustomDjs((prev) => prev.map((d) => (d.id === id ? updated : d)))
      setEditingDjId(null)
      setDjMessage(`Updated DJ ${updated.name}.`)
    } catch (err: unknown) {
      setDjMessage((err as Error).message || 'Could not update DJ.')
    } finally {
      setUpdatingDj(false)
    }
  }

  async function deleteDj(id: string) {
    try {
      await call('djs/' + id, undefined, undefined, 'DELETE')
      setCustomDjs((prev) => prev.filter((d) => d.id !== id))
      if (editingDjId === id) setEditingDjId(null)
      setDjMessage('DJ deleted.')
    } catch (err: unknown) {
      setDjMessage((err as Error).message || 'Could not delete DJ.')
    }
  }

  async function selectRoomDj(name: string) {
    if (!party || guest) return
    // A transport action silences the DJ's voice as well.
    stopDjVoice()
    try {
      const updated = await call<Party>('party/current', party.id, {
        dj: name,
        revision: party.revision,
      })
      if (applyRoom(updated)) tell(`Room DJ set to ${name}.`)
    } catch {
      tell('Could not update room DJ.')
    }
    setTab('room')
  }

  const tintSource =
    playerTrack?.albumArtUrl ?? (sdkArt && sdkArt.uri === playerTrack?.uri ? sdkArt.url : null)
  useEffect(() => {
    if (!tintSource || tintSource === failedArt) {
      setHeroTint(DEFAULT_HERO_TINT)
      return
    }
    let live = true
    void sampleHeroTint(tintSource).then((tint) => {
      if (live) setHeroTint(tint ?? DEFAULT_HERO_TINT)
    })
    return () => {
      live = false
    }
  }, [tintSource, failedArt])

  // With an invite (or a malformed one), sign-in posts it in a background
  // request, so the token never appears in a URL and the server can admit the
  // guest, or say the invite is invalid, even in a new tab. The page then
  // navigates to Spotify itself: a form post redirected to another origin is
  // blocked by the content security policy's form-action 'self'.
  async function signInWithInvite() {
    const request = signInRequest(admission.current.current)
    if (!request || admit({ type: 'signIn' }).rejected) return
    const { invite } = request
    try {
      const response = await fetch('/api/auth/spotify/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ invite }),
      })
      const { url, attempt } = (await response.json()) as { url?: unknown; attempt?: unknown }
      if (!response.ok || typeof url !== 'string' || typeof attempt !== 'string' || !attempt)
        throw new Error('Invalid sign-in response')
      if (admit({ type: 'redirect', token: invite || null, attempt }).rejected) return
      location.assign(url)
    } catch {
      if (!admit({ type: 'signInFailed' }).rejected)
        tell('Could not start Spotify sign-in. Please try again.')
    }
  }

  async function signOut() {
    transport.dispatch({ type: 'supersede' })
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('Sign-out failed')
      clearRoom()
      leaveInvitation()
      setSession('signed-out')
      setUser(null)
      setConnection(undefined)
      setSpotifyRecent(null)
      setListenbrainzRecent(null)
      setMusicalDna(null)
      setDnaStatus('idle')
      setDnaError('')
      setExpandedPattern(null)
      setProfile(null)
      setCustomDjs([])
      setDjMessage('')
      setEditingDjId(null)
      tell('Signed out of Encore.')
    } catch {
      tell('Could not sign out. Please try again.')
    }
  }

  const activeAlbumArt =
    playerTrack?.albumArtUrl ?? (sdkArt && sdkArt.uri === playerTrack?.uri ? sdkArt.url : null)
  const openOwnRoom =
    roomError === invalidInvitation ||
    roomError === closedRoom ||
    roomError === unavailableInvitation

  const entry = admission.state
  if (session === 'signed-out' && entry.phase === 'named')
    return (
      <GuestRoom
        key={entry.guestId}
        guestId={entry.guestId}
        roomId={entry.roomId}
        onEnd={(left) => {
          if (
            admission.current.current.phase !== 'named' ||
            admission.current.current.guestId !== entry.guestId
          )
            return
          if (left) leaveInvitation()
          else admit({ type: 'lost', roomId: entry.roomId })
        }}
      />
    )
  const invited =
    session === 'signed-out' &&
    (entry.phase === 'invited' ||
      entry.phase === 'joining' ||
      (entry.phase === 'signing-in' && !!entry.token))
  const joining = entry.phase === 'joining' || entry.phase === 'signing-in'
  if (session !== 'signed-in')
    return (
      <main className="welcome">
        <header>
          <a className="brand" href="/">
            <img src="/brand/encore-horizontal.svg" alt="encore" width={124} height={34} />
          </a>
          {!invited && (
            <span className="welcome-label">Already have a room link? Open it to join.</span>
          )}
        </header>
        <section className="welcome-panel">
          <div className="welcome-copy">
            {invited ? (
              <>
                <h1>
                  Join the <em>party</em>
                </h1>
                <p>Chat with friends and ask the DJ for a song. No Spotify account needed.</p>
                <form
                  className="guest-join"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void joinGuest(event.currentTarget)
                  }}
                >
                  <label htmlFor="guest-name">Display name</label>
                  <input
                    name="name"
                    id="guest-name"
                    autoComplete="nickname"
                    maxLength={GUEST_NAME_LENGTH}
                    required
                    spellCheck={false}
                    aria-invalid={!!joinError}
                    aria-describedby="guest-privacy guest-error"
                    disabled={joining}
                    onChange={() => setJoinError('')}
                  />
                  <small id="guest-privacy">
                    Everyone in the room can see your name. Encore keeps the chat and the AI DJ may
                    process your messages.
                  </small>
                  <div id="guest-error" role="alert">
                    {joinError}
                  </div>
                  <button className="signin" disabled={joining}>
                    {entry.phase === 'joining' ? 'Joining…' : 'Join as guest'}
                  </button>
                </form>
              </>
            ) : (
              <>
                <span className="eyebrow">Listening rooms with an AI DJ</span>
                <h1>
                  Your music.
                  <br />
                  <em>Your DJ.</em>
                </h1>
                <p>
                  Start a room, invite your friends and listen together. Your DJ picks the songs,
                  takes requests in the chat and keeps the night going.
                </p>
              </>
            )}
            {session === 'signed-out' && entry.phase === 'invalid' && (
              <p role="status" className="auth-message">
                <span>{invalidInvitation}</span> Ask the host for a new link.
              </p>
            )}
            {message && (
              <p role="status" className="auth-message">
                {message}
              </p>
            )}
            {session === 'loading' ? (
              <span className="signin-wait">Checking your sign-in…</span>
            ) : (
              <div className="signin-actions">
                {invited || signInRequest(admission.state) ? (
                  <button
                    type="button"
                    className={invited ? 'guest-spotify' : 'signin'}
                    onClick={signInWithInvite}
                    disabled={joining}
                  >
                    Continue with Spotify
                  </button>
                ) : (
                  <a className="signin" href="/api/auth/spotify/start">
                    Continue with Spotify
                  </a>
                )}
              </div>
            )}
            {!invited && (
              <small>
                Hosts sign in with Spotify. Friends with a room link can join the chat and request
                songs without an account.
              </small>
            )}
          </div>
          <div className="welcome-art" aria-hidden="true">
            <div className="welcome-record">
              <img src="/brand/encore-symbol-amber.svg" alt="" />
            </div>
            <div className="welcome-card">
              <i />
              <span>
                <small>Now playing in your room</small>
                <strong>Your DJ’s first pick</strong>
              </span>
            </div>
            <div className="welcome-bubble">
              <b>Your DJ</b>
              Doors are open. What are we in the mood for?
            </div>
          </div>
        </section>
      </main>
    )

  return (
    <main>
      <header>
        <a className="brand" href="/">
          <img src="/brand/encore-horizontal.svg" alt="encore" width={117} height={32} />
        </a>
        <nav aria-label="Main">
          {(['room', 'listening', 'profile', ...features] as const).map((key) => (
            <button
              key={key}
              className={key === 'concerts' || key === 'merch' ? 'soon' : undefined}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => setTab(key)}
            >
              {titles[key]}
            </button>
          ))}
        </nav>
        <div className="account-actions">
          {guest ? (
            <a href="/" className="pill" onClick={leaveInvitation}>
              Leave party
            </a>
          ) : (
            <button className="pill" disabled={!party || busy} onClick={invite}>
              {invitation ? 'Copy invite' : 'Invite friends'}
            </button>
          )}
          <div className="account-menu">
            <button
              className="avatar"
              aria-label={`Account menu for ${user?.name ?? 'your account'}`}
              title={user?.name}
              aria-expanded={accountOpen}
              onClick={() => setAccountOpen((open) => !open)}
            >
              {(user?.name ?? '?').trim().charAt(0).toUpperCase()}
            </button>
            {accountOpen && (
              <div className="account-popover">
                <span title="Encore account">{user?.name}</span>
                <button
                  onClick={() => {
                    setAccountOpen(false)
                    void signOut()
                  }}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div role="status" className="message">
        {statusText}
      </div>
      {tab === 'profile' ? (
        <section className="profile-page">
          <div className="profile-head">
            <span className="eyebrow">Your taste and your DJs</span>
            <h1>My DJs</h1>
            <p>
              Give each DJ a style and a personality, then pick one to host your room. You can have
              up to {MAX_CUSTOM_DJS_PER_ACCOUNT} DJs.
            </p>
          </div>
          {djMessage && (
            <p role="status" className="listen-message">
              {djMessage}
            </p>
          )}
          <div className="profile-grid">
            <article className="listen-card profile-card">
              <h3>Taste fingerprint</h3>
              {profileLoading ? (
                <p>Loading musical profile…</p>
              ) : profileError ? (
                <p role="status">{profileError}</p>
              ) : profile ? (
                <div className="fingerprint-details">
                  <p>
                    <strong>Discovery posture:</strong>{' '}
                    <span className="badge">
                      {formatDiscoveryPosture(profile.discoveryPosture)}
                    </span>
                  </p>
                  {profile.tempoPreference && (
                    <p>
                      <strong>Tempo preference:</strong> {profile.tempoPreference}
                    </p>
                  )}
                  {profile.energyPreference && (
                    <p>
                      <strong>Energy preference:</strong> {profile.energyPreference}
                    </p>
                  )}
                  <div>
                    <strong>Top genre affinities:</strong>
                    {profile.topGenres && profile.topGenres.length > 0 ? (
                      <div className="genre-tags">
                        {profile.topGenres.map((genre) => (
                          <span key={genre} className="genre-tag">
                            {genre}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="subtle">
                        No genre history yet. Play tracks or connect data to build your fingerprint.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p>No profile available yet.</p>
              )}
            </article>

            <article className="listen-card djs-card">
              <div className="djs-header">
                <h3>Custom DJs</h3>
                <span className="slot-indicator">{djSlotLabel(customDjs.length)}</span>
              </div>
              <small>
                Maximum {MAX_CUSTOM_DJS_PER_ACCOUNT} active DJs per account. Personality prompts
                influence curation and commentary while adhering to genre continuity.
              </small>

              {djsLoading ? (
                <p>Loading custom DJs…</p>
              ) : djsError ? (
                <p role="status">{djsError}</p>
              ) : (
                <div className="dj-list">
                  {customDjs.length === 0 ? (
                    <p className="subtle">No custom DJs yet. Create one below!</p>
                  ) : (
                    customDjs.map((dj) => (
                      <div key={dj.id} className="dj-item">
                        {editingDjId === dj.id ? (
                          <div className="dj-edit-form">
                            <label>
                              DJ Name
                              <input
                                aria-label="Edit DJ Name"
                                value={editDjName}
                                onChange={(e) => setEditDjName(e.target.value)}
                                maxLength={64}
                              />
                            </label>
                            <label>
                              Style
                              <input
                                aria-label="Edit DJ Style"
                                value={editDjStyle}
                                onChange={(e) => setEditDjStyle(e.target.value)}
                                maxLength={64}
                              />
                            </label>
                            <label>
                              Persona Instructions ({editDjPrompt.length}/
                              {MAX_CUSTOM_DJ_PROMPT_LENGTH})
                              <textarea
                                aria-label="Edit DJ Prompt"
                                value={editDjPrompt}
                                onChange={(e) => setEditDjPrompt(e.target.value)}
                                maxLength={MAX_CUSTOM_DJ_PROMPT_LENGTH}
                                rows={2}
                              />
                            </label>
                            <div className="dj-item-actions">
                              <button
                                className="play"
                                disabled={updatingDj}
                                onClick={() => updateDj(dj.id)}
                              >
                                Save
                              </button>
                              <button className="pill" onClick={() => setEditingDjId(null)}>
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="dj-item-info">
                              <h4>{dj.name}</h4>
                              <span className="dj-style-tag">{dj.style}</span>
                              {dj.prompt && <pre className="dj-prompt-preview">{dj.prompt}</pre>}
                              <label className="dj-cover-setting">
                                Cover suggestions
                                <select
                                  aria-label={`Cover suggestions for ${dj.name}`}
                                  value={dj.coverIntervalMinutes ?? DEFAULT_COVER_INTERVAL_MINUTES}
                                  onChange={(e) =>
                                    void setCoverInterval(
                                      dj.id,
                                      Number(e.target.value) as CoverIntervalMinutes,
                                    )
                                  }
                                >
                                  {COVER_INTERVAL_MINUTES_CHOICES.map((minutes) => (
                                    <option key={minutes} value={minutes}>
                                      {minutes === 0 ? 'Off' : `At most every ${minutes} min`}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <div className="dj-item-actions">
                              <button
                                className="next"
                                disabled={!party || guest}
                                onClick={() => selectRoomDj(dj.name)}
                              >
                                Host room
                              </button>
                              <button
                                className="pill"
                                onClick={() => {
                                  setEditingDjId(dj.id)
                                  setEditDjName(dj.name)
                                  setEditDjStyle(dj.style)
                                  setEditDjPrompt(dj.prompt ?? '')
                                }}
                              >
                                Rename / Edit
                              </button>
                              <button className="pill" onClick={() => deleteDj(dj.id)}>
                                Delete
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {canCreateDj(customDjs.length) ? (
                <div className="dj-create-box">
                  <h4>Create custom DJ</h4>
                  <div className="dj-create-form">
                    <label>
                      DJ Name
                      <input
                        placeholder="e.g. Metalhead, DJ Nova"
                        value={newDjName}
                        onChange={(e) => setNewDjName(e.target.value)}
                        maxLength={64}
                      />
                    </label>
                    <label>
                      Style
                      <input
                        placeholder="e.g. Heavy Metal, Synthwave"
                        value={newDjStyle}
                        onChange={(e) => setNewDjStyle(e.target.value)}
                        maxLength={64}
                      />
                    </label>
                    <label>
                      Persona instructions / prompt ({newDjPrompt.length}/
                      {MAX_CUSTOM_DJ_PROMPT_LENGTH})
                      <textarea
                        placeholder="e.g. Announce each song with aggressive energy and interesting metal facts."
                        value={newDjPrompt}
                        onChange={(e) => setNewDjPrompt(e.target.value)}
                        maxLength={MAX_CUSTOM_DJ_PROMPT_LENGTH}
                        rows={2}
                      />
                    </label>
                    <button
                      className="play"
                      disabled={creatingDj || !newDjName.trim()}
                      onClick={createDj}
                    >
                      {creatingDj ? 'Creating…' : 'Create DJ'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="quota-reached">
                  Maximum of {MAX_CUSTOM_DJS_PER_ACCOUNT} custom DJs reached. Delete a DJ to free up
                  a slot.
                </p>
              )}
            </article>
          </div>
        </section>
      ) : tab === 'listening' ? (
        <section className="listening">
          <div className="listening-head">
            <span className="eyebrow">Your listening</span>
            <h1>My music</h1>
            <p>
              Spotify recent plays are for your eyes only and are never sent to a model.
              ListenBrainz listens can be shared as evidence only when you opt in.
            </p>
          </div>
          <div className="listen-grid">
            <TrackPanel
              className="recent-pane"
              title="Spotify · Recent tracks"
              count={
                spotifyRecent?.items.length
                  ? `${dedupeRecentTracks(spotifyRecent.items).length} songs`
                  : undefined
              }
              note="Requires Spotify sign-in. Spotify content is never sent to the model or marked AI-eligible."
            >
              {spotifyError ? (
                <p role="status">{spotifyError}</p>
              ) : !spotifyRecent ? (
                <p>Loading recent plays…</p>
              ) : !spotifyRecent.items.length ? (
                <p>No recent plays found.</p>
              ) : (
                dedupeRecentTracks(spotifyRecent.items).map((item) => {
                  const queued = isTrackQueued(item)
                  return (
                    <TrackRow
                      key={item.id}
                      title={item.title}
                      subtitle={item.artist}
                      artUrl={item.albumArtUrl}
                      actions={
                        <div className="track-actions">
                          {/* One button: adds the song, or takes it out once queued. */}
                          <IconButton
                            className={queued ? 'queued' : undefined}
                            label={
                              queued
                                ? `Remove ${item.title} from the queue`
                                : `Add ${item.title} to the queue`
                            }
                            tip={queued ? 'Remove from queue' : 'Add to queue'}
                            disabled={!party || queueBusyId === item.id}
                            onClick={() =>
                              void (queued ? unqueueRecentTrack(item) : queueRecentTrack(item))
                            }
                          >
                            {queued ? icons.removeFromQueue : icons.addToQueue}
                          </IconButton>
                        </div>
                      }
                    />
                  )
                })
              )}
            </TrackPanel>
            <article className="listen-card">
              <h3>ListenBrainz · AI evidence</h3>
              <small>
                ListenBrainz listens are published under CC0. Only recent listens you choose to
                share are used as evidence for DJ recommendations.
              </small>
              {connection?.connected ? (
                <>
                  <p className="connection-line">
                    Connected as <strong>{connection.username}</strong> · AI sharing{' '}
                    {connection.shareForAi ? 'on' : 'off'}
                  </p>
                  <div className="listen-actions">
                    <button className="next" onClick={() => refreshListenbrainz()}>
                      Refresh
                    </button>
                    <button className="next" onClick={() => toggleListenbrainzConsent()}>
                      {connection.shareForAi ? 'Disable AI sharing' : 'Enable AI sharing'}
                    </button>
                    <button className="pill" onClick={disconnectListenbrainz}>
                      Disconnect
                    </button>
                  </div>
                  {listenbrainzError ? (
                    <p role="status">{listenbrainzError}</p>
                  ) : listenbrainzRecent ? (
                    listenbrainzRecent.items.length ? (
                      <ul className="listen-list">
                        {listenbrainzRecent.items.map((item) => (
                          <li key={item.id}>
                            <span>{item.title}</span>
                            <small>{item.artist}</small>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No recent listens found.</p>
                    )
                  ) : (
                    <p>Loading recent listens…</p>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Sign in with MetaBrainz to map your ListenBrainz identity. Only your username
                    and the recent listens you choose to share are used.
                  </p>
                  <label className="listen-check">
                    <input
                      type="checkbox"
                      checked={shareForAi}
                      onChange={(e) => setShareForAi(e.target.checked)}
                    />
                    Share my recent listens as evidence for DJ recommendations
                  </label>
                  <a
                    className="play"
                    href={'/api/auth/musicbrainz/start?share=' + (shareForAi ? '1' : '0')}
                  >
                    Connect with MetaBrainz
                  </a>
                </>
              )}
              {listenMessage && (
                <p role="status" className="listen-message">
                  {listenMessage}
                </p>
              )}
            </article>
            <TrackPanel
              className="muted-card"
              title="Muted"
              count={
                mutedSongs.length + mutedArtists.length
                  ? `${mutedSongs.length + mutedArtists.length} muted`
                  : undefined
              }
              note="Your DJ never picks these. Only you can see this list."
            >
              {mutedSongs.length === 0 && mutedArtists.length === 0 ? (
                <p>
                  Nothing muted. Use the mute buttons on a song in Coming up to keep it, or its
                  artist, out of the DJ's picks.
                </p>
              ) : (
                <>
                  {mutedArtists.map((artist) => (
                    <TrackRow
                      key={`artist-${artist.artistKey}`}
                      title={artist.artistName}
                      subtitle="Artist"
                      artUrl={artist.albumArtUrl}
                      actions={
                        <div className="track-actions">
                          <IconButton
                            label={`Unmute ${artist.artistName}`}
                            tip="Unmute"
                            onClick={() =>
                              void unmute(
                                `library/muted-artists/${encodeURIComponent(artist.artistKey)}`,
                                `Unmuted ${artist.artistName}.`,
                              )
                            }
                          >
                            {icons.unmuteArtist}
                          </IconButton>
                        </div>
                      }
                    />
                  ))}
                  {mutedSongs.map((song) => (
                    <TrackRow
                      key={`song-${song.trackId}`}
                      title={song.title}
                      subtitle={`Song · ${song.artist}`}
                      artUrl={song.albumArtUrl}
                      actions={
                        <div className="track-actions">
                          <IconButton
                            label={`Unmute ${song.title}`}
                            tip="Unmute"
                            onClick={() =>
                              void unmute(
                                `library/muted/${encodeURIComponent(song.trackId)}`,
                                `Unmuted ${song.title}.`,
                              )
                            }
                          >
                            {icons.unmuteSong}
                          </IconButton>
                        </div>
                      }
                    />
                  ))}
                </>
              )}
            </TrackPanel>
          </div>
          <article className="listen-card musical-dna-card">
            <h3>Musical DNA</h3>
            <small>
              Deterministic patterns from permitted ListenBrainz listens and your in-app play
              history. Nothing speculative is shown.
            </small>
            {!connection || dnaStatus === 'loading' ? (
              <p>Calculating your Musical DNA…</p>
            ) : dnaStatus === 'consent_required' ||
              !connection.connected ||
              !connection.shareForAi ? (
              <p role="status">
                Connect ListenBrainz and enable AI sharing to generate your Musical DNA.
              </p>
            ) : dnaError ? (
              <p role="status">{dnaError}</p>
            ) : dnaStatus === 'unavailable' ? (
              <p role="status">Musical DNA is unavailable right now.</p>
            ) : musicalDna ? (
              <>
                <p className="dna-summary">
                  {musicalDna.totalTracks} track{musicalDna.totalTracks === 1 ? '' : 's'} ·{' '}
                  {musicalDna.uniqueArtists} artist{musicalDna.uniqueArtists === 1 ? '' : 's'}
                </p>
                <p className="dna-posture">
                  <strong>Discovery posture:</strong>{' '}
                  <span className="badge">
                    {formatDiscoveryPosture(musicalDna.discoveryPosture)}
                  </span>
                </p>
                {musicalDna.totalTracks < 2 ? (
                  <p role="status">Listen to more tracks to unlock musical patterns.</p>
                ) : (
                  <>
                    <div>
                      <strong>Top genres</strong>
                      {musicalDna.topGenres.length > 0 ? (
                        <div className="dna-genre-pills" aria-label="Top genres">
                          {musicalDna.topGenres.map((entry) => (
                            <span key={entry.genre} className="dna-genre-pill">
                              {entry.genre} ({entry.count})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="subtle">No genre labels in this sample yet.</p>
                      )}
                    </div>
                    <div className="dna-patterns">
                      <strong>Verified patterns</strong>
                      {musicalDna.patterns.length > 0 ? (
                        musicalDna.patterns.map((pattern, index) => (
                          <div key={`${pattern.kind}-${index}`} className="dna-pattern-card">
                            <p className="dna-pattern-kind">{pattern.kind.replace(/_/g, ' ')}</p>
                            <p className="dna-pattern-description">{pattern.description}</p>
                            <button
                              type="button"
                              className="pill dna-why"
                              aria-expanded={expandedPattern === index}
                              onClick={() =>
                                setExpandedPattern((current) => (current === index ? null : index))
                              }
                            >
                              Why?
                            </button>
                            {expandedPattern === index && (
                              <ul className="dna-contributing-tracks">
                                {pattern.contributingTrackIds.map((trackId) => (
                                  <li key={trackId}>{dnaTrackLabel(trackId)}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))
                      ) : (
                        <p className="subtle">No repeated patterns in this sample yet.</p>
                      )}
                    </div>
                  </>
                )}
              </>
            ) : (
              <p role="status">Musical DNA is unavailable right now.</p>
            )}
          </article>
        </section>
      ) : tab !== 'room' ? (
        <Future key={tab} feature={tab} />
      ) : roomError ? (
        <section className="hero">
          <div className="now">
            <h1>Listening room</h1>
            <p role="alert">{roomError}</p>
            <button
              className="play"
              onClick={() => {
                if (openOwnRoom) leaveInvitation()
                location.assign('/')
              }}
            >
              {openOwnRoom ? 'Open my room' : 'Retry'}
            </button>
          </div>
        </section>
      ) : !party ? (
        <p role="status">Opening listening room…</p>
      ) : (
        <div className="room" data-pane={mobilePane}>
          <div className="room-main">
            <section className="hero" style={{ background: heroTint }}>
              {!guest && (
                <button
                  type="button"
                  className="pill voice-toggle"
                  aria-pressed={voiceEnabled}
                  onClick={() => {
                    const nextVoice = !voiceEnabled
                    setVoiceEnabled(nextVoice)
                    emitManipulation('voice-toggle', undefined, {
                      origin: 'player',
                      valueBefore: voiceEnabled ? 'on' : 'off',
                      valueAfter: nextVoice ? 'on' : 'off',
                    })
                    if (!nextVoice) {
                      // Silence the DJ immediately and bring the music back up.
                      stopDjVoice()
                    }
                  }}
                >
                  DJ voice: {voiceEnabled ? 'On' : 'Off'}
                </button>
              )}
              <div className="art large" aria-hidden="true">
                {activeAlbumArt && activeAlbumArt !== failedArt ? (
                  <img
                    key={activeAlbumArt}
                    src={activeAlbumArt}
                    alt=""
                    className="album-art"
                    onError={() => setFailedArt(activeAlbumArt)}
                  />
                ) : (
                  <>
                    <div />
                    <i />
                    <small>{playerTrack ? 'SPOTIFY' : 'ENCORE'}</small>
                  </>
                )}
              </div>
              <div className="now">
                <span className="eyebrow">
                  <i className={playing ? 'live' : ''} />{' '}
                  {guest
                    ? 'Host selection'
                    : currentTrack
                      ? transportLabel(currentTrack.id, lastPlayedTrackId.current, playing, paused)
                      : next
                        ? 'First in queue'
                        : 'Listening room'}
                </span>
                {/* The room's DJ and genre; the host switches DJ from here. */}
                <div className="dj-chip">
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path
                      d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zm16 0h-3v6h2a1 1 0 0 0 1-1z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                  </svg>
                  {guest ? (
                    <span>
                      <b>{party.dj}</b>
                      {party.djGenre ? ` · ${party.djGenre}` : ''}
                    </span>
                  ) : (
                    <label>
                      <span className="sr-only">Room DJ</span>
                      <select
                        aria-label="Room DJ"
                        value={party.dj}
                        onChange={(e) => void selectRoomDj(e.target.value)}
                      >
                        {(roomDjOptions(customDjs).some((dj) => dj.name === party.dj)
                          ? []
                          : [{ name: party.dj, genre: party.djGenre ?? '' }]
                        )
                          .concat(roomDjOptions(customDjs))
                          .map((dj) => (
                            <option key={dj.name} value={dj.name}>
                              {dj.genre ? `${dj.name} · ${dj.genre}` : dj.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
                <h1>{playerTrack?.title ?? 'No song yet'}</h1>
                {playerTrack ? (
                  <>
                    <h2>{playerTrack.artist}</h2>
                    <p className="spotify-resolved-badge">
                      <a
                        href={spotifyTrackUrl(playerTrack.uri)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Resolved on Spotify ↗
                      </a>
                    </p>
                  </>
                ) : (
                  <p>
                    {guest
                      ? 'Waiting for the host to start the music. Join the chat in the meantime.'
                      : 'Press Play and your DJ will choose the first song.'}
                  </p>
                )}
                <div className="controls">
                  <button
                    className="play"
                    disabled={
                      (!playerTrack && (guest || openerBusy)) || (playing && !transportReady)
                    }
                    onClick={togglePlayPause}
                  >
                    {openerBusy
                      ? 'Choosing…'
                      : !playing
                        ? '▶  Play'
                        : paused
                          ? '▶  Resume'
                          : 'Ⅱ  Pause'}
                  </button>
                  {playing && (
                    <button className="pill" onClick={stopTransport}>
                      ■ Stop
                    </button>
                  )}
                  {!guest && (
                    <button
                      className="next"
                      disabled={!next}
                      onClick={() => next && change(next, playing, 'player')}
                    >
                      Next ↠
                    </button>
                  )}
                  {!guest && (
                    <button
                      className="next"
                      disabled={!currentTrack}
                      title="Mute this song: the DJ won't pick it again"
                      onClick={() => void muteCurrent()}
                    >
                      Mute
                    </button>
                  )}
                  {guest && (
                    <button className="next" disabled={!playing} onClick={skipLocalPlayback}>
                      Skip
                    </button>
                  )}
                  <IconButton
                    className="like"
                    label={playerTrack ? `Like ${playerTrack.title}` : 'Like'}
                    tip={playerTrack && likedIds.has(playerTrack.id) ? 'Liked' : 'Like'}
                    pressed={!!playerTrack && likedIds.has(playerTrack.id)}
                    disabled={!playerTrack}
                    onClick={() => playerTrack && void toggleLike(playerTrack, 'player')}
                  >
                    {icons.like}
                  </IconButton>
                  <label className="volume">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                      <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
                      <path
                        d="M15.5 8.5a5 5 0 0 1 0 7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="sr-only">Volume</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={volume}
                      aria-label="Player volume"
                      disabled={!playing || !transportReady}
                      onChange={(e) => onVolumeChange(Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="controls-notes">
                  {needsReconsent && (
                    <a className="reconsent" href={SPOTIFY_RECONSENT_PATH}>
                      Update Spotify permissions <span aria-hidden="true">↗</span>
                    </a>
                  )}
                  {guest && (
                    <small>Previews play on your device · the host controls the room queue.</small>
                  )}
                </div>
              </div>
            </section>
            <div className="room-tabs" role="tablist" aria-label="Room sections">
              <button
                role="tab"
                aria-selected={mobilePane === 'chat'}
                onClick={() => setMobilePane('chat')}
              >
                Room chat
              </button>
              <button
                role="tab"
                aria-selected={mobilePane === 'queue'}
                onClick={() => setMobilePane('queue')}
              >
                Coming up · {requestTracks.length}
              </button>
            </div>
            <TrackPanel
              className="queue"
              title="Coming up"
              count={
                <>
                  {requestTracks.length} {requestTracks.length === 1 ? 'song' : 'songs'}
                  {!guest && requestTracks.length > 1 ? ' · drag to reorder' : ''}
                </>
              }
              status={
                !guest &&
                playing &&
                !requestTracks.length &&
                rotationStatus && <p role="status">{rotationStatus}</p>
              }
            >
              {requestTracks.map((track, i) => (
                <TrackRow
                  key={track.id}
                  className={draggedIndex === i ? 'dragging' : undefined}
                  title={track.title}
                  subtitle={
                    requesters.has(track.id)
                      ? track.artist + ' · Requested by ' + requesters.get(track.id)
                      : track.artist
                  }
                  artUrl={track.albumArtUrl}
                  draggable={!guest}
                  onDragStart={(e) => {
                    if (guest) return
                    e.dataTransfer.setData('text/plain', String(i))
                    setDraggedIndex(i)
                  }}
                  onDragOver={(e) => {
                    if (guest) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                  }}
                  onDrop={(e) => {
                    if (guest) return
                    e.preventDefault()
                    const fromIdx = Number(e.dataTransfer.getData('text/plain'))
                    if (!Number.isNaN(fromIdx) && fromIdx !== i) {
                      void handleReorder(fromIdx, i)
                    }
                    setDraggedIndex(null)
                  }}
                  onDragEnd={() => setDraggedIndex(null)}
                  // Clicking a queued song (its cover included) plays it straight away.
                  onClick={() => !guest && change(track, true, 'queue')}
                  lead={
                    !guest && (
                      <i
                        className="drag-handle"
                        aria-hidden="true"
                        title="Drag to reorder"
                        onClick={(e) => e.stopPropagation()}
                      >
                        ⋮⋮
                      </i>
                    )
                  }
                  meta={track.genre && <small className="style">{track.genre}</small>}
                  actions={
                    guest ? (
                      <div className="track-actions">
                        <IconButton
                          className="like"
                          label={`Like ${track.title}`}
                          tip={likedIds.has(track.id) ? 'Liked' : 'Like'}
                          pressed={likedIds.has(track.id)}
                          onClick={() => void toggleLike(track, 'queue')}
                        >
                          {icons.like}
                        </IconButton>
                        <b>Requested</b>
                      </div>
                    ) : (
                      <div className="track-actions">
                        <IconButton
                          label={`Mute ${track.title}`}
                          tip="Mute song"
                          onClick={() => void muteSong(track, 'queue')}
                        >
                          {icons.muteSong}
                        </IconButton>
                        <IconButton
                          label={`Mute ${primaryArtist(track.artist)}`}
                          tip="Mute artist"
                          onClick={() => void muteArtist(track, 'queue')}
                        >
                          {icons.muteArtist}
                        </IconButton>
                        <IconButton
                          label="Remove"
                          tip="Remove"
                          onClick={() => void removeQueuedTrack(track.id)}
                        >
                          {icons.remove}
                        </IconButton>
                        <IconButton
                          className="like"
                          label={`Like ${track.title}`}
                          tip={likedIds.has(track.id) ? 'Liked' : 'Like'}
                          pressed={likedIds.has(track.id)}
                          onClick={() => void toggleLike(track, 'queue')}
                        >
                          {icons.like}
                        </IconButton>
                        <IconButton
                          className="play-icon"
                          label="Play now"
                          tip="Play now"
                          onClick={() => void change(track, true, 'queue')}
                        >
                          {icons.play}
                        </IconButton>
                      </div>
                    )
                  }
                />
              ))}
              {!guest && djSearching && (
                <div className="track dj-searching" role="status">
                  <i className="track-art searching-art" aria-hidden="true">
                    <em />
                    <em />
                    <em />
                  </i>
                  <span>
                    <span className="searching-label">
                      {djSearchLabel(party.dj, party)}
                      <span className="searching-dots" aria-hidden="true">
                        <i>.</i>
                        <i>.</i>
                        <i>.</i>
                      </span>
                    </span>
                    {party.djGenre ? <small>{party.djGenre}</small> : null}
                  </span>
                </div>
              )}
            </TrackPanel>
          </div>
          <ChatPane
            key={`${party.id}:${activeDj}`}
            room={party}
            callApi={call}
            onPartyUpdated={applyRoom}
            onStatus={tell}
            onSpotifyLimited={noteSpotifyLimit}
            onAnnouncement={guest ? undefined : speakAnnouncement}
            isHost={!guest}
            toolbarEnd={
              guest ? undefined : (
                <button
                  type="button"
                  className="suggest-next"
                  disabled={recommendBusy}
                  onClick={() => requestSuggestion()}
                >
                  {recommendBusy ? 'Requesting…' : 'Request suggestion'}
                </button>
              )
            }
            suggestion={
              guest || !recommendation
                ? undefined
                : {
                    dj: recommendation.dj,
                    reason: recommendation.reason,
                    track: recommendation.track,
                    at: recommendation.at,
                  }
            }
            onQueueSuggestion={
              guest || !recommendation?.track ? undefined : () => queueSuggestion(recommendation)
            }
          />
          {!guest && (
            <div className="end-party">
              <small>Ending the party clears the room, its queue and chat for everyone.</small>
              <button disabled={busy} onClick={close}>
                End party
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  )
}
