import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presetDjs } from '@encore/contracts'
import { resolveDjPersona } from './persona.ts'
import { ensureInitialCustomDj, InMemoryDjRepository } from '../repositories/dj-repository.ts'

const rusty = presetDjs.find((preset) => preset.dj === 'Rusty')!

test('a preset DJ speaks with its own default prompt and genre', () => {
  assert.deepEqual(resolveDjPersona([], 'Rusty'), { djStyle: 'rock', djPrompt: rusty.prompt })
})

test('a custom DJ of the same name overrides the preset; unknown DJs have no persona', () => {
  const custom = [{ id: 'dj-1', name: 'Rusty', style: 'blues rock', prompt: 'Keep it bluesy.' }]
  assert.deepEqual(resolveDjPersona(custom, 'Rusty'), {
    djStyle: 'blues rock',
    djPrompt: 'Keep it bluesy.',
  })
  assert.deepEqual(resolveDjPersona(custom, 'dj-1'), {
    djStyle: 'blues rock',
    djPrompt: 'Keep it bluesy.',
  })
  // An empty custom prompt falls back to the preset's.
  const blank = [{ id: 'dj-2', name: 'Gigi', style: '', prompt: '' }]
  assert.deepEqual(resolveDjPersona(blank, 'Gigi'), {
    djStyle: 'pop',
    djPrompt: presetDjs.find((p) => p.dj === 'Gigi')!.prompt,
  })
  assert.deepEqual(resolveDjPersona([], 'Nobody'), { djStyle: '', djPrompt: null })
})

test('a new account starts with Rusty, Gigi and Vex as editable DJs, prompts included', async () => {
  const repo = new InMemoryDjRepository()
  await ensureInitialCustomDj(repo, 'acc-new')
  await ensureInitialCustomDj(repo, 'acc-new')
  const djs = await repo.listByAccount('acc-new')
  assert.deepEqual(
    djs.map((dj) => [dj.name, dj.style, dj.prompt]),
    presetDjs.map((preset) => [preset.dj, preset.style, preset.prompt]),
  )
})

test('seeding never goes past the account’s DJ allowance', async () => {
  const repo = new InMemoryDjRepository()
  await ensureInitialCustomDj(repo, 'acc-small', 2)
  assert.deepEqual(
    (await repo.listByAccount('acc-small')).map((dj) => dj.name),
    ['Rusty', 'Gigi'],
  )
})
