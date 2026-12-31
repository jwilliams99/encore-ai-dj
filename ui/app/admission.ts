// Red-first stub for phase 13 MU3.
export type AdmissionState =
  | { phase: 'none' }
  | { phase: 'invited' | 'signing-in'; token: string }
  | { phase: 'admitted'; roomId: string }
  | { phase: 'invalid' }
export type AdmissionEvent =
  | { type: 'link'; token: string | null }
  | { type: 'signIn' }
  | { type: 'returned'; roomId: string | null }
  | { type: 'signInFailed' }
  | { type: 'joined'; token: string; roomId: string }
  | { type: 'refused'; token: string }
  | { type: 'leave' }
export type AdmissionResult = {
  state: AdmissionState
  rejected?: { reason: 'invalid' | 'stale'; event: AdmissionEvent }
}
export type AdmissionView = {
  guest: boolean
  target: string | { invite: string } | undefined
  invalid: boolean
}
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export const NO_ADMISSION: AdmissionState = { phase: 'none' }
export function transition(state: AdmissionState, _event: AdmissionEvent): AdmissionResult {
  return { state }
}
export function admissionView(_state: AdmissionState): AdmissionView {
  return { guest: false, target: undefined, invalid: false }
}
export function loadAdmission(_storage: StorageLike): AdmissionState {
  return NO_ADMISSION
}
export function saveAdmission(_storage: StorageLike, _state: AdmissionState): void {}
