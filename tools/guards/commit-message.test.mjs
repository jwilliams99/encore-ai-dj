import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commitMessageProblems } from './commit-message.mjs'

const body = '\n\n- factual bullet\n\nNO-TICKET\n\nCo-Authored-By: Someone <x@example.com>\n'

test('a conventional subject and a NO-TICKET trailer pass', () => {
  assert.deepEqual(commitMessageProblems(`feat(ui): louder DJ voice${body}`), [])
  assert.deepEqual(commitMessageProblems(`fix(api,shared): soft deletes${body}`), [])
  assert.deepEqual(commitMessageProblems(`chore: tidy${body}`), [])
})

test('a subject that is not type(scope): description fails', () => {
  assert.deepEqual(commitMessageProblems(`Louder DJ voice${body}`), ['subject'])
  assert.deepEqual(commitMessageProblems(`feature(ui): louder${body}`), ['subject'])
})

test('a missing NO-TICKET trailer fails', () => {
  assert.deepEqual(commitMessageProblems('feat(ui): louder\n\n- bullet\n'), ['no-ticket'])
})

test('merges, reverts and fixups made by git are left alone', () => {
  assert.deepEqual(commitMessageProblems("Merge branch 'main' into x\n"), [])
  assert.deepEqual(commitMessageProblems('Merge pull request #1 from a/b\n'), [])
  assert.deepEqual(commitMessageProblems('fixup! feat(ui): louder\n'), [])
})

test('comment lines git strips are ignored', () => {
  assert.deepEqual(
    commitMessageProblems(`feat(ui): louder${body}# Please enter the commit message\n`),
    [],
  )
})
