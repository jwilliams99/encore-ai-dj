import { INVITATION_TOKEN_PATTERN } from '@encore/contracts'

// A guest's admission to a room from an invite link, as one explicit machine
// (phase 13 MU3, global rule IMPLICIT_STATE_MACHINES.md).
//
// none        no invite: the signed-in account opens its own room
// invited     an invite link was opened; the token is kept for joining
// signing-in  the guest left for Spotify with the invite (the server holds
//             it too, so a return in a new tab still admits them)
// admitted    joined: the room id and the session are enough, also on reload
// invalid     the invite was malformed, expired, revoked or replaced
// unavailable signed in, but the server could not finish admitting the invite
//             it held, and this tab has no invite to retry with
//
// The state lives in this tab's sessionStorage under one key, read and written
// only here. Join results carry the invite they were for, so a result for an
// invite the guest has since replaced is rejected as stale.

export type AdmissionState =
  | { phase: 'none' }
  | { phase: 'invited' | 'signing-in'; token: string }
  | { phase: 'admitted'; roomId: string }
  | { phase: 'invalid' }
  | { phase: 'unavailable' }
export type AdmissionEvent =
  // An invite link was opened; null when its token is malformed.
  | { type: 'link'; token: string | null }
  // The guest leaves for Spotify sign-in with the invite.
  | { type: 'signIn' }
  // Back from sign-in: the room the server admitted the guest to, or null
  // when it refused the invite.
  | { type: 'returned'; roomId: string | null }
  // Back from Spotify without signing in (denied or failed).
  | { type: 'signInFailed' }
  // Signed in, but the server could not finish admitting the invite it held.
  | { type: 'admissionFailed' }
  // Joining with the invite succeeded or was refused.
  | { type: 'joined'; token: string; roomId: string }
  | { type: 'refused'; token: string }
  // The admitted room no longer lets the guest in.
  | { type: 'lost'; roomId: string }
  // The guest leaves the room, the room closes, or they sign out.
  | { type: 'leave' }
export type AdmissionResult = {
  state: AdmissionState
  rejected?: { reason: 'invalid' | 'stale'; event: AdmissionEvent }
}
// What the page does with the admission.
export type AdmissionView = {
  guest: boolean
  // The room to open: by invite, by room id, or none (the account's own).
  target: string | { invite: string } | undefined
  // The message to show instead of opening a room.
  notice: 'invalid' | 'unavailable' | null
}
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const NO_ADMISSION: AdmissionState = { phase: 'none' }
const INVALID: AdmissionState = { phase: 'invalid' }
const UNAVAILABLE: AdmissionState = { phase: 'unavailable' }
const STORAGE_KEY = 'encore-admission'
// The two keys used before phase 13 MU3, read once so an open tab keeps its
// invite or room across the upgrade, and cleared on the next save.
const LEGACY_INVITE = 'encore-invite'
const LEGACY_ROOM = 'encore-guest-room'
const TOKEN = INVITATION_TOKEN_PATTERN

export function transition(state: AdmissionState, event: AdmissionEvent): AdmissionResult {
  const reject = (reason: 'invalid' | 'stale'): AdmissionResult => ({
    state,
    rejected: { reason, event },
  })
  switch (event.type) {
    case 'link':
      return { state: event.token ? { phase: 'invited', token: event.token } : INVALID }
    case 'leave':
      return { state: NO_ADMISSION }
    // The server is the authority on the sign-in return, from any phase:
    // a new tab starts with none.
    case 'returned':
      return { state: event.roomId ? { phase: 'admitted', roomId: event.roomId } : INVALID }
    // Also from signing-in: the guest came back without finishing and tries again.
    case 'signIn':
      return state.phase === 'invited' || state.phase === 'signing-in'
        ? { state: { phase: 'signing-in', token: state.token } }
        : reject('invalid')
    case 'signInFailed':
      return state.phase === 'signing-in'
        ? { state: { phase: 'invited', token: state.token } }
        : reject('invalid')
    // A tab that kept the invite joins with it now the guest is signed in; a
    // new tab can only say so (never the account's own room instead).
    case 'admissionFailed':
      return {
        state:
          state.phase === 'invited' || state.phase === 'signing-in'
            ? { phase: 'invited', token: state.token }
            : UNAVAILABLE,
      }
    case 'joined':
    case 'refused':
      if (state.phase !== 'invited' && state.phase !== 'signing-in') return reject('invalid')
      if (event.token !== state.token) return reject('stale')
      return {
        state: event.type === 'joined' ? { phase: 'admitted', roomId: event.roomId } : INVALID,
      }
    case 'lost':
      if (state.phase !== 'admitted') return reject('invalid')
      return event.roomId === state.roomId ? { state: INVALID } : reject('stale')
  }
}

export function admissionView(state: AdmissionState): AdmissionView {
  switch (state.phase) {
    case 'none':
      return { guest: false, target: undefined, notice: null }
    case 'invited':
    case 'signing-in':
      return { guest: true, target: { invite: state.token }, notice: null }
    case 'admitted':
      return { guest: true, target: state.roomId, notice: null }
    case 'invalid':
    case 'unavailable':
      return { guest: true, target: undefined, notice: state.phase }
  }
}

// What a signed-out guest's sign-in sends: the held invite (empty when it was
// malformed, so a new tab is still told it is invalid), or null for an
// ordinary sign-in. An admitted guest keeps the room id; membership is
// checked again when the room opens.
export function signInRequest(state: AdmissionState): { invite: string } | null {
  switch (state.phase) {
    case 'invited':
    case 'signing-in':
      return { invite: state.token }
    case 'invalid':
      return { invite: '' }
    case 'none':
    case 'admitted':
    case 'unavailable':
      return null
  }
}

function parse(raw: string | null): AdmissionState {
  if (!raw) return NO_ADMISSION
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return NO_ADMISSION
  }
  if (!value || typeof value !== 'object') return NO_ADMISSION
  const { phase, token, roomId } = value as Record<string, unknown>
  if ((phase === 'invited' || phase === 'signing-in') && typeof token === 'string')
    return TOKEN.test(token) ? { phase, token } : NO_ADMISSION
  if (phase === 'admitted' && typeof roomId === 'string' && roomId) return { phase, roomId }
  if (phase === 'invalid') return INVALID
  if (phase === 'unavailable') return UNAVAILABLE
  return NO_ADMISSION
}

function legacy(storage: StorageLike): AdmissionState {
  const invite = storage.getItem(LEGACY_INVITE)
  if (invite === '') return INVALID
  if (invite !== null) return TOKEN.test(invite) ? { phase: 'invited', token: invite } : INVALID
  const roomId = storage.getItem(LEGACY_ROOM)
  return roomId ? { phase: 'admitted', roomId } : NO_ADMISSION
}

export function loadAdmission(storage: StorageLike): AdmissionState {
  const raw = storage.getItem(STORAGE_KEY)
  return raw === null ? legacy(storage) : parse(raw)
}

export function saveAdmission(storage: StorageLike, state: AdmissionState): void {
  storage.removeItem(LEGACY_INVITE)
  storage.removeItem(LEGACY_ROOM)
  if (state.phase === 'none') storage.removeItem(STORAGE_KEY)
  else storage.setItem(STORAGE_KEY, JSON.stringify(state))
}
