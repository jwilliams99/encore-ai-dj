import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_ADMISSION,
  admissionView,
  loadAdmission,
  saveAdmission,
  transition,
  type AdmissionEvent,
  type AdmissionState,
} from './admission.ts'

// Phase 13 MU3: a guest's admission from an invite link as one explicit
// machine (global rule IMPLICIT_STATE_MACHINES.md). Replaces the two
// sessionStorage keys and the empty-string "invalid" convention in page.tsx.

const T = 'a'.repeat(32)
const OTHER = 'b'.repeat(32)

const states: Record<AdmissionState['phase'], AdmissionState> = {
  none: NO_ADMISSION,
  invited: { phase: 'invited', token: T },
  'signing-in': { phase: 'signing-in', token: T },
  admitted: { phase: 'admitted', roomId: 'room-1' },
  invalid: { phase: 'invalid' },
}

const events: Record<string, AdmissionEvent> = {
  link: { type: 'link', token: OTHER },
  'link (malformed)': { type: 'link', token: null },
  signIn: { type: 'signIn' },
  returned: { type: 'returned', roomId: 'room-2' },
  'returned (refused)': { type: 'returned', roomId: null },
  signInFailed: { type: 'signInFailed' },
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
  none: {
    link: 'invited',
    'link (malformed)': 'invalid',
    signIn: 'invalid-event',
    // Spotify returned the guest in a new tab: the server admitted them.
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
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
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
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
    // Sign-in again after coming back (the earlier attempt was abandoned).
    signIn: 'signing-in',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    // Back without signing in (denied or failed): the invite is kept.
    signInFailed: 'invited',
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
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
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
    signIn: 'invalid-event',
    returned: 'admitted',
    'returned (refused)': 'invalid',
    signInFailed: 'invalid-event',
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

test('a join result for an invite the guest has since replaced is stale', () => {
  const replaced = transition(states.invited, events.link).state
  const late = transition(replaced, { type: 'refused', token: T })
  assert.equal(late.rejected?.reason, 'stale')
  assert.deepEqual(late.state, { phase: 'invited', token: OTHER })
})

test('the view says what the page does: guest or owner, the room to open and the message', () => {
  assert.deepEqual(admissionView(states.none), { guest: false, target: undefined, invalid: false })
  assert.deepEqual(admissionView(states.invited), {
    guest: true,
    target: { invite: T },
    invalid: false,
  })
  assert.deepEqual(admissionView(states['signing-in']), {
    guest: true,
    target: { invite: T },
    invalid: false,
  })
  assert.deepEqual(admissionView(states.admitted), {
    guest: true,
    target: 'room-1',
    invalid: false,
  })
  assert.deepEqual(admissionView(states.invalid), { guest: true, target: undefined, invalid: true })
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
    assert.deepEqual(loadAdmission(storage), state)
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
