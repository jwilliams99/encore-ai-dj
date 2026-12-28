import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conflictMarkers, machinePaths, trackedTextFiles } from './repo-text.mjs'
import { readFileSync } from 'node:fs'

test('conflict markers are found at the start of a line, and only there', () => {
  const merged = 'a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\nb\n'
  assert.deepEqual(conflictMarkers(merged), [2, 4, 6])
  assert.deepEqual(conflictMarkers('a heading\n=======\nunderline is not one\n'), [])
  assert.deepEqual(conflictMarkers('const s = "<<<<<<< not at the start"\n'), [])
})

test('machine paths are found, placeholders are not', () => {
  const pathOf = (...parts) => parts.join('/')
  assert.deepEqual(machinePaths(`see ${pathOf('', 'Users', 'someone', 'repo')}\n`), [1])
  assert.deepEqual(machinePaths(`x\n${pathOf('', 'home', 'someone', 'app')}\n`), [2])
  assert.deepEqual(machinePaths(`${pathOf('', 'private', 'tmp', 'claude-1', 'x')}\n`), [1])
  assert.deepEqual(machinePaths('C:\\Users\\someone\\repo\n'), [1])
  // Placeholders and generic system paths are fine.
  assert.deepEqual(
    machinePaths(`${pathOf('', 'Users', '<you>', 'repo')} and ${pathOf('', 'home', 'node')}\n`),
    [],
  )
})

test('no tracked file has a conflict marker or a machine path', () => {
  const found = []
  for (const path of trackedTextFiles()) {
    const text = readFileSync(path, 'utf8')
    for (const line of conflictMarkers(text)) found.push(`${path}:${line} conflict marker`)
    for (const line of machinePaths(text)) found.push(`${path}:${line} machine path`)
  }
  assert.deepEqual(found, [])
})
