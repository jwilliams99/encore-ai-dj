import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// User-generated data, telemetry and chat logs are only ever soft-deleted
// (owner direction, 28 December 2026). A hard delete is allowed only where
// listed here, with the reason.
const ALLOWED_HARD_DELETES: Record<string, { count: number; reason: string }> = {
  'repositories/guest-session-repository.ts': {
    count: 2,
    reason: 'Leave and expiry remove guest credentials. Accounts and sign-in events remain.',
  },
  'repositories/session-repository.ts': {
    count: 2,
    reason:
      'sessions are credentials, not data: sign-out and expiry remove them (sign-ins are kept as telemetry)',
  },
  'repositories/queue-repository.ts': {
    count: 1,
    reason: 'a played or removed queue entry moves into queue_item_history in the same transaction',
  },
}

const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'migrations' ? [] : sourceFiles(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

// A query-builder delete takes no arguments (`.delete()`, `.del()`); a Map or
// Set delete always takes a key.
const HARD_DELETE = /\.(delete|del)\(\s*\)/g

test('hard deletes happen only where they are allowed', () => {
  const found: Record<string, number> = {}
  for (const path of sourceFiles(sourceRoot)) {
    const count = readFileSync(path, 'utf8').match(HARD_DELETE)?.length ?? 0
    if (count) found[relative(sourceRoot, path)] = count
  }
  const allowed = Object.fromEntries(
    Object.entries(ALLOWED_HARD_DELETES).map(([path, { count }]) => [path, count]),
  )
  assert.deepEqual(found, allowed, 'use softDelete() from live.ts, or record an allowed case')
})
