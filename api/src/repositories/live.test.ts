import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOFT_DELETE_COLUMNS } from './live.ts'

// Every query on a soft-deleted table must go through live() (or, on purpose,
// withDeleted()), so no query can forget to hide deleted rows. Migrations are
// exempt: they shape the schema and never read live config or app rules.
const sourceRoot = fileURLToPath(new URL('..', import.meta.url))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'migrations' ? [] : sourceFiles(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

test('every query on a soft-deleted table goes through live() or withDeleted()', () => {
  const tables = Object.keys(SOFT_DELETE_COLUMNS).join('|')
  // A table name passed straight to a query builder: db('rooms'), trx('rooms'),
  // this.knex('rooms'), .from('rooms'), .join('rooms', ...).
  const direct = new RegExp(`[\\w$]\\(\\s*['"\`](${tables})['"\`]`, 'g')
  const offences = sourceFiles(sourceRoot)
    .filter((path) => !path.endsWith(join('repositories', 'live.ts')))
    .flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          [...line.matchAll(direct)].map(
            (match) => `${relative(sourceRoot, path)}:${index + 1} ${match[1]}`,
          ),
        ),
    )
  assert.deepEqual(offences, [], 'query soft-deleted tables through live() or withDeleted()')
})
