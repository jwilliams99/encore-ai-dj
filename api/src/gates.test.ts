import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

test('CI and quality gate configurations exist with documented thresholds', () => {
  const root = resolve(import.meta.dirname, '../..')

  // ESLint config exists
  assert.equal(existsSync(resolve(root, 'eslint.config.js')), true, 'eslint.config.js must exist')

  // jscpd config exists and has threshold <= 5.0
  assert.equal(existsSync(resolve(root, '.jscpd.json')), true, '.jscpd.json must exist')
  const jscpd = JSON.parse(readFileSync(resolve(root, '.jscpd.json'), 'utf8'))
  assert.equal(typeof jscpd.threshold, 'number')
  assert.ok(jscpd.threshold <= 5.0, 'jscpd threshold must be <= 5.0%')

  // package.json defines lint, scan:secrets, scan:duplication and wires them into check
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  assert.ok(pkg.scripts.lint, 'package.json must define lint script')
  assert.ok(pkg.scripts['scan:secrets'], 'package.json must define scan:secrets script')
  assert.ok(pkg.scripts['scan:duplication'], 'package.json must define scan:duplication script')
  const full = pkg.scripts.check.split(' && ')
  const local = pkg.scripts['check:local'].split(' && ')
  assert.equal(full[0], 'npm run check:local', 'npm run check must start with the local gates')
  assert.ok(local.includes('npm run lint'), 'the local gates must run lint')
  assert.ok(local.includes('npm run scan:secrets'), 'the local gates must scan for secrets')
  assert.ok(full.includes('npm run scan:duplication'), 'npm run check must run scan:duplication')

  // CI workflow runs lint, scan:duplication, scan:secrets
  assert.equal(existsSync(resolve(root, '.github/workflows/ci.yml')), true, 'ci.yml must exist')
  const ciWorkflow = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8')
  assert.ok(ciWorkflow.includes('npm run check'), 'ci.yml must execute npm run check')
  assert.ok(
    ciWorkflow.includes('scan:secrets') || ciWorkflow.includes('gitleaks'),
    'ci.yml must run secrets scanning',
  )
})
