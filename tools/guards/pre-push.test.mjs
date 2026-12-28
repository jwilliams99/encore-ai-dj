import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsCheck } from './pre-push.mjs'

const zero = '0'.repeat(40)
const sha = 'a'.repeat(40)
const line = (localRef, localSha, remoteRef) => `${localRef} ${localSha} ${remoteRef} ${zero}`

test('a branch push runs the check', () => {
  assert.equal(needsCheck(line('refs/heads/x', sha, 'refs/heads/x')), true)
})

test('deleting a remote branch or pushing tags skips the check', () => {
  assert.equal(needsCheck(line('(delete)', zero, 'refs/heads/x')), false)
  assert.equal(needsCheck(line('refs/tags/v1', sha, 'refs/tags/v1')), false)
  assert.equal(needsCheck(''), false)
})

test('a branch push alongside a deletion still runs the check', () => {
  const both = [line('(delete)', zero, 'refs/heads/old'), line('refs/heads/x', sha, 'refs/heads/x')]
  assert.equal(needsCheck(both.join('\n')), true)
})
