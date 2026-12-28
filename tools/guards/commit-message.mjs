#!/usr/bin/env node
// Commit messages: a conventional `type(scope): description` subject and a
// NO-TICKET trailer until a tracker exists. Used by the commit-msg hook in
// .githooks (install with `npm run hooks:install`).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const TYPES = 'feat|fix|chore|docs|refactor|test|perf|build|ci|style|revert'
const SUBJECT = new RegExp(`^(${TYPES})(\\([a-z0-9/._,-]+\\))?!?: \\S`)
const GENERATED = /^(Merge |Revert "|fixup! |squash! |amend! )/

export function commitMessageProblems(message) {
  const lines = message.split('\n').filter((line) => !line.startsWith('#'))
  const subject = lines[0] ?? ''
  if (GENERATED.test(subject)) return []
  const problems = []
  if (!SUBJECT.test(subject)) problems.push('subject')
  if (!lines.some((line) => line.trim() === 'NO-TICKET')) problems.push('no-ticket')
  return problems
}

const EXPLAIN = {
  subject:
    'The subject must be `type(scope): description`, with type one of ' +
    TYPES.replaceAll('|', ', ') +
    '.',
  'no-ticket': 'Add a `NO-TICKET` trailer line (no tracker exists yet).',
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = commitMessageProblems(readFileSync(process.argv[2], 'utf8'))
  for (const problem of problems) console.error(`commit-msg: ${EXPLAIN[problem]}`)
  process.exit(problems.length ? 1 : 0)
}
