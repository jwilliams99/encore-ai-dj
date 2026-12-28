import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

// Local runs go through Docker, and nothing is published beyond this machine:
// the app on 127.0.0.1:3000, PostgreSQL on loopback, Redis not at all.
test('compose publishes the app and the database on loopback only', () => {
  const { services } = parse(readFileSync('compose.yaml', 'utf8'))
  assert.deepEqual(services.encore.ports, ['127.0.0.1:3000:3000'])
  for (const [name, service] of Object.entries(services)) {
    for (const port of service.ports ?? [])
      assert.match(String(port), /^127\.0\.0\.1:/, `${name} publishes ${port} beyond loopback`)
  }
  assert.equal(services.redis?.ports, undefined, 'Redis has no host port')
})
