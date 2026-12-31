import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'

// Never inherit a hook's Git directory or temporary index in the disposable repo.
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'encore-scanners-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')))
  const options = { cwd, env: { ...clean, PATH: cwd + ':' + clean.PATH }, encoding: 'utf8' }
  const git = (...args) => execFileSync('git', args, options)
  git('init', '--quiet')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  const base = git('commit-tree', git('write-tree').trim(), '-m', 'empty base').trim()
  git('update-ref', 'HEAD', base)
  git('update-ref', 'refs/remotes/origin/main', base)
  mkdirSync(join(cwd, 'scripts'))
  for (const file of ['package.json', 'scripts/test-tracked-secrets.sh', '.gitleaks.toml']) {
    copyFileSync(file, join(cwd, file))
  }
  const sample = join(cwd, 'example file')
  writeFileSync(sample, 'staged')
  git('add', '--', 'example file', '.gitleaks.toml')
  writeFileSync(sample, 'unstaged')
  writeFileSync(join(cwd, '.env'), 'private')
  // Emulate the external executables only. Check the actual files offered for scanning.
  writeFileSync(join(cwd, 'gitleaks'), '#!/bin/sh\nexit 42\n', { mode: 0o755 })
  writeFileSync(
    join(cwd, 'docker'),
    `#!/bin/sh
set -eu
while [ "$1" != "-v" ]; do shift; done
dir=\${2%%:*}
test "$(cat "$dir/example file")" = staged
test ! -e "$dir/.env"
case "$*" in
  *gitleaks*) exit "$LEAKS" ;;
  *trufflehog*) exit "$TRUFFLE" ;;
  *) exit 99 ;;
esac
`,
    { mode: 0o755 },
  )
  return (leaks, truffle) =>
    spawnSync('npm', ['run', 'scan:secrets'], {
      ...options,
      env: { ...options.env, LEAKS: String(leaks), TRUFFLE: String(truffle) },
    })
}

test('the secret check propagates scanner failures and sends only indexed content', (t) => {
  const scan = fixture(t)
  for (const [leaks, truffle] of [
    [42, 0],
    [0, 183],
    [0, 0],
  ]) {
    const result = scan(leaks, truffle)
    assert.equal(result.status, leaks || truffle, result.stderr)
  }
})

test('commits and the full check both require the same scanner and brand checks', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  const hook = readFileSync('.githooks/pre-commit', 'utf8')
  assert.match(hook, /^exec npm run check:local$/m)
  assert.match(scripts.check, /^npm run check:local && /)
  for (const step of ['scan:secrets', 'format:check', 'lint', 'typecheck', 'check:brand']) {
    assert.ok(scripts['check:local'].split(' && ').includes('npm run ' + step), step)
  }
})
