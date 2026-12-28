import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { needsCheck, SKIP_EXIT_CODE } from './pre-push.mjs'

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

test('the hook skips only on the explicit skip code, so a crash still runs the check', () => {
  const hook = readFileSync('.githooks/pre-push', 'utf8')
  assert.match(hook, new RegExp(`-eq ${SKIP_EXIT_CODE}\\b`))
  assert.notEqual(SKIP_EXIT_CODE, 1, 'a Node crash exits 1, which must not mean skip')
})
