import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { KNOWN_PLAN_VIOLATIONS, lintPlan } from './plans.mjs'

const approved = 'Approved by: Jason Williams\nApproved date: 2026-12-28 Australia/Sydney\n'
const pending = 'Approved by: _pending_\nApproved date: _pending_\n'
const step = (status, evidence = '_pending_') =>
  `- Step: P1.1\n  Status: ${status}\n  Implementation action: do it\n  Verification action: test it\n  Evidence: ${evidence}\n`
const codes = (path, text) => lintPlan(path, text).map((problem) => problem.code)

test('a plan must record who approved it and when', () => {
  assert.deepEqual(codes('docs/ai-planning/p.md', '# Plan\n'), ['missing-approval'])
  assert.deepEqual(codes('docs/ai-planning/p.md', pending + step('📝 Pending Approval')), [])
  // The table form used by older plans counts too.
  const table = '| Approved by | Jason Williams |\n| Approved date | 20 December 2026 |\n'
  assert.deepEqual(codes('docs/ai-planning/p.md', table), [])
})

test('no step may start or finish before the plan is approved', () => {
  assert.deepEqual(codes('docs/ai-planning/p.md', pending + step('⏳ In Progress')), [
    'work-before-approval',
  ])
  assert.deepEqual(codes('docs/ai-planning/p.md', pending + step('✅ Complete', 'PR #1')), [
    'work-before-approval',
  ])
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + step('⏳ In Progress')), [])
})

test('a complete step needs evidence, and every step needs its fields', () => {
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + step('✅ Complete')), [
    'complete-without-evidence',
  ])
  assert.deepEqual(
    codes('docs/ai-planning/p.md', approved + step('✅ Complete', 'PR #9 merged')),
    [],
  )
  const partial = '- Step: P1.2\n  Status: 📝 Pending Approval\n  Implementation action: x\n'
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + partial), [
    'step-missing-field',
    'step-missing-field',
  ])
})

test('step fields may be written as their own bullets', () => {
  const bullets =
    '- Step: P1.3\n- Status: 🔵 Not Started\n- Implementation action: x\n- Verification action: y\n- Evidence: _pending_\n'
  assert.deepEqual(codes('docs/ai-planning/p.md', pending + bullets), [])
})

test('statuses come from the agreed set', () => {
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + step('👍 Done')), ['unknown-status'])
})

test('every status in the global planning rule is accepted', () => {
  // PLANNING.md: phase statuses, then step statuses.
  const valid = [
    '🔵 Not Started',
    '🟡 In Progress',
    '🟢 Complete',
    '🔴 Failed',
    '🟣 Other: waiting on a vendor',
    '✅ Complete',
    '❌ Failed',
    '⏳ In Progress',
    '⛔ Blocked',
    '⏸️ On Hold',
    '🔎 Under Review',
    '🧪 Testing',
    '📝 Pending Approval',
    '🟪 Other: split into two steps',
  ]
  for (const status of valid)
    assert.deepEqual(codes('docs/ai-planning/p.md', approved + step(status, 'PR #4')), [], status)
})

test('an Other status must say why', () => {
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + step('🟪 Other')), [
    'other-without-explanation',
  ])
  assert.deepEqual(codes('docs/ai-planning/p.md', approved + step('🟣 Other')), [
    'other-without-explanation',
  ])
  // A separator alone is not a reason.
  for (const status of ['🟪 Other:', '🟪 Other -', '🟪 Other.', '🟪 Other ✅'])
    assert.deepEqual(
      codes('docs/ai-planning/p.md', approved + step(status)),
      ['other-without-explanation'],
      status,
    )
  // A reason with or without a separator is accepted.
  for (const status of ['🟪 Other: split into two', '🟪 Other — vendor delay', '🟣 Other waiting'])
    assert.deepEqual(codes('docs/ai-planning/p.md', approved + step(status)), [], status)
})

test('starting, testing, reviewing or failing a step before approval is work before approval', () => {
  for (const status of [
    '🟡 In Progress',
    '🔎 Under Review',
    '🧪 Testing',
    '❌ Failed',
    '🔴 Failed',
  ])
    assert.deepEqual(
      codes('docs/ai-planning/p.md', pending + step(status)),
      ['work-before-approval'],
      status,
    )
})

test('archived plans are finished and approved; finished plans are archived', () => {
  const archived = 'docs/ai-planning/complete/p.md'
  assert.deepEqual(codes(archived, approved + step('✅ Complete', 'PR #2')), [])
  assert.deepEqual(codes(archived, approved + step('📝 Pending Approval')), ['archived-unfinished'])
  assert.deepEqual(codes(archived, pending + step('⏸️ On Hold')), ['archived-unapproved'])
  assert.deepEqual(
    codes(
      'docs/ai-planning/p.md',
      `Completed: 2026-12-28\n${approved}${step('✅ Complete', 'PR #3')}`,
    ),
    ['finished-not-archived'],
  )
})

test('every tracked plan passes, apart from recorded known violations', () => {
  const plans = execFileSync(
    'git',
    ['ls-files', 'docs/ai-planning/*.md', 'docs/ai-planning/**/*.md'],
    {
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(Boolean)
  assert.ok(plans.length > 0, 'found the plans')
  const found = []
  for (const path of [...new Set(plans)]) {
    for (const problem of lintPlan(path, readFileSync(path, 'utf8'))) {
      const known = KNOWN_PLAN_VIOLATIONS[path]?.includes(problem.code)
      if (!known) found.push(`${path}: ${problem.code} — ${problem.detail}`)
    }
  }
  assert.deepEqual(found, [])
})
