import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
const read = (name) => readFileSync(name, 'utf8')

test('the simulator has no API, provider credentials, network egress or listening port', () => {
  const config = parse(read('compose.worker.yaml'))
  const runner = config.services.worker
  assert.equal(config.networks.default.internal, true)
  assert.equal(runner.ports, undefined)
  assert.equal(runner.expose, undefined)
  assert.equal(runner.volumes, undefined)
  assert.equal(runner.read_only, true)
  assert.equal(runner.user, 'node')
  assert.deepEqual(runner.cap_drop, ['ALL'])
  assert.match(JSON.stringify(runner.healthcheck), /heartbeat/)
  assert.deepEqual(Object.keys(runner.environment).sort(), ['WORKER_PASSWORD', 'WORKER_POLL_MS'])
  assert.equal(runner.env_file, undefined)
  assert.ok(!read('compose.yaml').includes('worker'))
  assert.doesNotMatch(read('Dockerfile.worker'), /COPY (api|ui|\. )|EXPOSE/)
  assert.match(read('Dockerfile.worker'), /USER node/)
  assert.match(read('package.json'), /worker\/\*\.test\.mjs/)
})

test('worker settings reject placeholders, impossible timings and production endpoints', async () => {
  const { config, heartbeatFresh } = await import('./src/config.ts')
  for (const password of ['', 'changeme', 'replace_me', 'passwordpasswordpasswordpassword']) {
    assert.throws(() => config({ WORKER_PASSWORD: password }))
  }
  const options = { WORKER_PASSWORD: globalThis.crypto.randomUUID(), POSTGRES_HOST: 'forbidden' }
  for (const poll of ['0', '-1', 'bad', '100000'])
    assert.throws(() => config({ ...options, WORKER_POLL_MS: poll }))
  const { worker, fingerprint, connection } = config(options)
  assert.equal(connection.host, 'worker-db')
  assert.equal(connection.user, 'mi_runner')
  assert.equal(fingerprint.processor, 'simulated')
  assert.equal(heartbeatFresh(100, 100 + worker.healthMs - 1), true)
  assert.equal(heartbeatFresh(100, 100 + worker.healthMs), false)
  assert.equal(heartbeatFresh(200, 100), false)
})

test('a database bootstrap on a non-executable mount loads SQL without executing a host script', () => {
  const { services } = parse(read('compose.worker.yaml'))
  const mounts = services['worker-db'].volumes.filter((v) =>
    v.includes('/docker-entrypoint-initdb.d/'),
  )
  assert.equal(mounts.length, 1)
  const [source, destination, mode] = mounts[0].split(':')
  assert.match(destination, /\.sql$/)
  assert.equal(mode, 'ro')
  const sql = read(source)
  assert.match(sql, /CREATE ROLE mi_runner LOGIN NOSUPERUSER/)
  assert.match(sql, /\\getenv secret WORKER_PASSWORD/)
})

test('the production stage ships the runtime and locked worker dependencies without npm tooling', () => {
  const runtime = read('Dockerfile.worker')
    .split(/^FROM /m)
    .at(-1)
  assert.doesNotMatch(runtime, /npm ci|npm cache|node_modules\/npm/)
  assert.match(runtime, /COPY --from=build \/usr\/local\/bin\/node /)
  assert.match(runtime, /COPY --from=build \/app\/node_modules /)
  assert.match(runtime, /apk [^\n]*upgrade/)
})

test('only PostgreSQL receives the bootstrap secret and routine setup uses a distinct login', async () => {
  const { services } = parse(read('compose.worker.yaml'))
  assert.equal(services['worker-db'].environment.POSTGRES_USER, 'mi_bootstrap')
  assert.deepEqual(Object.keys(services.setup.environment), ['WORKER_OPERATOR_PASSWORD'])
  assert.doesNotMatch(JSON.stringify(services.setup), /WORKER_ADMIN_PASSWORD/)
  const { config } = await import('./src/config.ts')
  const env = { WORKER_ADMIN_PASSWORD: globalThis.crypto.randomUUID() }
  assert.throws(() => config(env, true))
  env.WORKER_OPERATOR_PASSWORD = globalThis.crypto.randomUUID()
  const { connection } = config(env, true)
  assert.equal(connection.user, 'mi_operator')
  assert.ok(connection.password === env.WORKER_OPERATOR_PASSWORD)
})

test('the full check runs the real PostgreSQL privilege test as a required sequential step', () => {
  const { scripts } = JSON.parse(read('package.json'))
  const steps = scripts.check.split(' && ')
  const host = steps.indexOf('npm test')
  assert.ok(host >= 0)
  assert.equal(steps[host + 1], 'npm run test:worker:roles')
  assert.equal(scripts['test:worker:roles'], 'node --test worker/integration/roles.test.mjs')
})
