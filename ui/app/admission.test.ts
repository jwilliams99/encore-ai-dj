import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_ADMISSION,
  admissionView,
  loadAdmission,
  saveAdmission,
  signInRequest,
  transition,
  type AdmissionEvent,
  type AdmissionState,
} from './admission.ts'

// Phase 13 MU3: a guest's admission from an invite link as one explicit
// machine (global rule IMPLICIT_STATE_MACHINES.md). Replaces the two
// sessionStorage keys and the empty-string "invalid" convention in page.tsx.

const T = 'a'.repeat(32)
const OTHER = 'b'.repeat(32)

const attempt = 'a348ac27-06eb-4a6b-b209-57195587ac6c'

const states: Record<AdmissionState['phase'], AdmissionState> = {
  joining: { phase: 'joining', token: T, attempt },
  named: { phase: 'named', roomId: 'room-1', guestId: 'guest1' },
  none: NO_ADMISSION,
  invited: { phase: 'invited', token: T },
  'signing-in': { phase: 'signing-in', token: T, attempt: null },
  admitted: { phase: 'admitted', roomId: 'room-1' },
  invalid: { phase: 'invalid' },
  unavailable: { phase: 'unavailable' },
}

const events: Record<string, AdmissionEvent> = {
  link: { type: 'link', token: OTHER },
  'link (malformed)': { type: 'link', token: null },
  signIn: { type: 'signIn' },
  redirect: { type: 'redirect', token: T, attempt },
  returned: { type: 'returned', roomId: 'room-2' },
  'returned (refused)': { type: 'returned', roomId: null },
  signInFailed: { type: 'signInFailed' },
  // Signed in, but the server could not finish admitting the held invite.
  admissionFailed: { type: 'admissionFailed', attempt },
  joined: { type: 'joined', token: T, roomId: 'room-2' },
  'joined (older invite)': { type: 'joined', token: OTHER, roomId: 'room-2' },
  refused: { type: 'refused', token: T },
  'refused (older invite)': { type: 'refused', token: OTHER },
  // The admitted room no longer lets the guest in.
  lost: { type: 'lost', roomId: 'room-1' },
  'lost (another room)': { type: 'lost', roomId: 'room-9' },
  leave: { type: 'leave' },
}

// Every phase × every event: the next phase, or the rejection.
type Outcome = AdmissionState['phase'] | 'invalid-event' | 'stale'
const table: Record<AdmissionState['phase'], Record<string, Outcome>> = {
  joining: guestRow(),
  named: { ...guestRow(), lost: 'invalid', 'lost (another room)': 'stale' },
  none: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'invalid-event',
    redirect: 'invalid-event',
    // Spotify returned the guest in a new tab: the server admitted them.
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
    admissionFailed: 'unavailable',
    joined: 'invalid-event',
    'joined (older invite)': 'invalid-event',
    refused: 'invalid-event',
    'refused (older invite)': 'invalid-event',
    lost: 'invalid-event',
    'lost (another room)': 'invalid-event',
    leave: 'none',
  },
  invited: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'signing-in',
    redirect: 'invalid-event',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
    admissionFailed: 'unavailable',
    joined: 'admitted',
    'joined (older invite)': 'stale',
    refused: 'invalid',
    'refused (older invite)': 'stale',
    lost: 'invalid-event',
    'lost (another room)': 'invalid-event',
    leave: 'none',
  },
  'signing-in': {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'invalid-event',
    redirect: 'signing-in',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    // Back without signing in (denied or failed): the invite is kept.
    signInFailed: 'invited',
    admissionFailed: 'unavailable',
    joined: 'admitted',
    'joined (older invite)': 'stale',
    refused: 'invalid',
    'refused (older invite)': 'stale',
    lost: 'invalid-event',
    'lost (another room)': 'invalid-event',
    leave: 'none',
  },
  admitted: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'invalid-event',
    redirect: 'invalid-event',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
    admissionFailed: 'stale',
    joined: 'invalid-event',
    'joined (older invite)': 'invalid-event',
    refused: 'invalid-event',
    'refused (older invite)': 'invalid-event',
    lost: 'invalid',
    'lost (another room)': 'stale',
    leave: 'none',
  },
  invalid: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'signing-in',
    redirect: 'invalid-event',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
    admissionFailed: 'unavailable',
    joined: 'invalid-event',
    'joined (older invite)': 'invalid-event',
    refused: 'invalid-event',
    'refused (older invite)': 'invalid-event',
    lost: 'invalid-event',
    'lost (another room)': 'invalid-event',
    leave: 'none',
  },
  unavailable: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'invalid-event',
    redirect: 'invalid-event',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
    admissionFailed: 'unavailable',
    joined: 'invalid-event',
    'joined (older invite)': 'invalid-event',
    refused: 'invalid-event',
    'refused (older invite)': 'invalid-event',
    lost: 'invalid-event',
    'lost (another room)': 'invalid-event',
    leave: 'none',
  },
}

test('every phase against every event gives the expected next phase or rejection', () => {
  for (const [phase, row] of Object.entries(table)) {
    for (const [name, expected] of Object.entries(row)) {
      const state = states[phase as AdmissionState['phase']]
      const event = events[name]
      const result = transition(state, event)
      const label = `${phase} × ${name}`
      if (expected === 'invalid-event' || expected === 'stale') {
        const reason = expected === 'stale' ? 'stale' : 'invalid'
        assert.deepEqual(result.rejected, { reason, event }, label)
        assert.equal(result.state, state, `${label}: a rejected event leaves the state unchanged`)
        continue
      }
      assert.equal(result.rejected, undefined, label)
      assert.equal(result.state.phase, expected, label)
    }
  }
})

test('the states carry the invite or the room they belong to', () => {
  assert.deepEqual(transition(states.none, events.link).state, { phase: 'invited', token: OTHER })
  assert.deepEqual(transition(states.invited, events.signIn).state, {
    phase: 'signing-in',
    token: T,
    attempt: null,
  })
  assert.deepEqual(transition(states['signing-in'], events.signInFailed).state, {
    phase: 'invited',
    token: T,
  })
  assert.deepEqual(transition(states.invited, events.joined).state, {
    phase: 'admitted',
    roomId: 'room-2',
  })
  assert.deepEqual(transition(states.none, events.returned).state, {
    phase: 'admitted',
    roomId: 'room-2',
  })
})

test('only a matching failed callback can retry the invitation after navigation', () => {
  const redirected = transition(states['signing-in'], events.redirect).state
  const storage = memoryStorage()
  saveAdmission(storage, redirected)
  const saved = loadAdmission(storage)
  assert.deepEqual(transition(saved, events.admissionFailed).state, states.invited)
  for (const other of [null, 'different']) {
    assert.deepEqual(
      transition(saved, { type: 'admissionFailed', attempt: other }).state,
      states.unavailable,
    )
  }
  assert.equal(transition(saved, events.signIn).rejected?.reason, 'invalid')
  assert.equal(transition(saved, events.redirect).rejected?.reason, 'stale')
  assert.equal(
    transition(states['signing-in'], { type: 'redirect', token: OTHER, attempt }).rejected?.reason,
    'stale',
  )
})

test('a malformed invitation also prevents overlapping starts and recovers after failure', () => {
  const starting = transition(states.invalid, events.signIn).state
  assert.equal(starting.phase, 'signing-in')
  assert.equal(transition(starting, events.signIn).rejected?.reason, 'invalid')
  assert.deepEqual(transition(starting, events.signInFailed).state, states.invalid)
  assert.deepEqual(transition(starting, events.admissionFailed).state, states.unavailable)
})

test('a join result for an invite the guest has since replaced is stale', () => {
  const replaced = transition(states.invited, events.link).state
  const late = transition(replaced, { type: 'refused', token: T })
  assert.equal(late.rejected?.reason, 'stale')
  assert.deepEqual(late.state, { phase: 'invited', token: OTHER })
})

test('the view says what the page does: guest or owner, the room to open and the message', () => {
  const view = (guest: boolean, target: unknown, notice: string | null) => ({
    guest,
    target,
    notice,
  })
  assert.deepEqual(admissionView(states.none), view(false, undefined, null))
  assert.deepEqual(admissionView(states.invited), view(true, { invite: T }, null))
  assert.deepEqual(admissionView(states['signing-in']), view(true, { invite: T }, null))
  assert.deepEqual(admissionView(states.admitted), view(true, 'room-1', null))
  assert.deepEqual(admissionView(states.invalid), view(true, undefined, 'invalid'))
  // No room to open and never the account's own: the guest opens the invite again.
  assert.deepEqual(admissionView(states.unavailable), view(true, undefined, 'unavailable'))
})

test('signing in carries the held invite, and only while one is held', () => {
  assert.deepEqual(signInRequest(states.invited), { invite: T })
  assert.deepEqual(signInRequest(states['signing-in']), { invite: T })
  // A malformed invite is still posted, so a new tab is told it is invalid.
  assert.deepEqual(signInRequest(states.invalid), { invite: '' })
  // An admitted guest whose session ended signs in normally and keeps the
  // room: membership is checked again when the room opens.
  assert.equal(signInRequest(states.admitted), null)
  assert.equal(signInRequest(states.none), null)
  assert.equal(signInRequest(states.unavailable), null)
})

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

test('the admission survives a reload through one storage key', () => {
  const storage = memoryStorage()
  for (const state of Object.values(states)) {
    saveAdmission(storage, state)
    assert.deepEqual(loadAdmission(storage), state.phase === 'joining' ? states.invited : state)
  }
  saveAdmission(storage, NO_ADMISSION)
  assert.equal(storage.items.size, 0, 'no admission leaves nothing stored')
})

test('a damaged or tampered stored admission reads as none', () => {
  const storage = memoryStorage()
  for (const raw of [
    'not json',
    '{"phase":"invited","token":"short"}',
    '{"phase":"admitted"}',
    '{"phase":"owner"}',
    'null',
  ]) {
    storage.items.clear()
    storage.items.set('encore-admission', raw)
    assert.deepEqual(loadAdmission(storage), NO_ADMISSION, raw)
  }
})

test('a tab from before this change keeps its invite or room', () => {
  const invited = memoryStorage()
  invited.items.set('encore-invite', T)
  assert.deepEqual(loadAdmission(invited), { phase: 'invited', token: T })
  const refused = memoryStorage()
  refused.items.set('encore-invite', '')
  assert.deepEqual(loadAdmission(refused), { phase: 'invalid' })
  const joined = memoryStorage()
  joined.items.set('encore-guest-room', 'room-1')
  assert.deepEqual(loadAdmission(joined), { phase: 'admitted', roomId: 'room-1' })
  // Saving moves it to the one key and clears the old ones.
  saveAdmission(joined, loadAdmission(joined))
  assert.deepEqual([...joined.items.keys()], ['encore-admission'])
})

function guestRow(): Record<string, Outcome> {
  return Object.fromEntries(
    Object.keys(events).map((key) => [
      key,
      (
        {
          link: 'invited',
          'link (malformed)': 'invalid',
          leave: 'none',
          admissionFailed: 'stale',
          returned: 'stale',
          'returned (refused)': 'stale',
        } as Record<string, Outcome>
      )[key] ?? 'invalid-event',
    ]),
  )
}
test('only the current guest attempt can open a room and a reload keeps no invite after joining', () => {
  const result = { type: 'guestJoined', attempt, roomId: 'room-1', guestId: 'guest1' } as const
  for (const state of Object.values(states)) {
    const start = transition(state, { type: 'joinGuest', attempt })
    assert.equal(start.state.phase, state.phase === 'invited' ? 'joining' : state.phase)
    assert.equal(
      transition(state, result).state.phase,
      state.phase === 'joining' ? 'named' : state.phase,
    )
    const failed = transition(state, { type: 'guestFailed', attempt, refused: false })
    assert.equal(failed.state.phase, state.phase === 'joining' ? 'invited' : state.phase)
  }
  const stale = transition(states.joining, { ...result, attempt: 'old' })
  assert.equal(stale.rejected?.reason, 'stale')
  const store = memoryStorage()
  saveAdmission(store, states.joining)
  assert.deepEqual(loadAdmission(store), states.invited)
  saveAdmission(store, transition(states.joining, result).state)
  assert.deepEqual(loadAdmission(store), states.named)
  assert.equal(
    transition(states.joining, { type: 'guestFailed', attempt, refused: true }).state.phase,
    'invalid',
  )
})
