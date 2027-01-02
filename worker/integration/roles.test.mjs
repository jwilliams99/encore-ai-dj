import { env as environment } from 'node:process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'

// Run sequentially after the host tests. This creates and tears down its own Compose project.
test('the actual fixture operator cannot manage roles, databases or unrelated objects', (t) => {
  const project = 'mi-test-' + randomUUID()
  const fresh = () => randomBytes(24).toString('hex')
  const env = {
    ...environment,
    WORKER_ADMIN_PASSWORD: fresh(),
    WORKER_OPERATOR_PASSWORD: fresh(),
    WORKER_PASSWORD: fresh(),
  }
  function compose(...args) {
    return execFileSync(
      'docker',
      [
        'compose',
        '--env-file',
        'worker/.env.example',
        '-f',
        'compose.worker.yaml',
        '-p',
        project,
        ...args,
      ],
      { env, encoding: 'utf8', stdio: 'pipe' },
    ).trim()
  }
  t.after(() => compose('down', '--volumes', '--rmi', 'local'))
  compose('up', '-d', '--wait', 'worker-db')
  const query = (user, sql) =>
    compose(
      'exec',
      '-T',
      'worker-db',
      'psql',
      '-XqAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      user,
      '-d',
      'mi_fixture',
      '-c',
      sql,
    )
  const operator = (sql) => query('mi_operator', sql)
  assert.equal(
    operator(
      'select rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls from pg_roles where rolname = current_user',
    ),
    'f|f|f|f|f|f',
  )
  query('mi_bootstrap', 'create table unrelated (id integer)')
  operator('create table fixture_test (id integer)')
  for (const sql of [
    'create role forbidden',
    'create database forbidden',
    'set role mi_bootstrap',
    'select * from unrelated',
    'create schema forbidden',
  ]) {
    assert.throws(() => operator(sql), /permission denied|must be able to SET ROLE/i)
  }
  assert.equal(operator("select has_database_privilege(current_user, 'postgres', 'connect')"), 'f')
  compose('build', 'setup')
  const run = (command) =>
    compose('run', '--rm', '--no-deps', 'setup', 'node', 'worker/src/operator.ts', command)
  run('init')
  assert.equal(JSON.parse(run('status')).enabled, false)
  run('resume')
  run('demo')
  run('pause')
  assert.equal(JSON.parse(run('status')).enabled, false)
  query('mi_bootstrap', 'alter role mi_operator createdb')
  assert.throws(() => run('status'), /Operation refused/)
})
