import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

test('Dependabot checks the npm workspace and brand Python pins every day', () => {
  const config = parse(readFileSync('.github/dependabot.yml', 'utf8'))
  assert.equal(config.version, 2)
  for (const [ecosystem, directory] of [
    ['npm', '/'],
    ['pip', '/brand'],
  ]) {
    const job = config.updates.find(
      (entry) => entry['package-ecosystem'] === ecosystem && entry.directory === directory,
    )
    assert.ok(job, `Missing ${ecosystem} updates in ${directory}`)
    assert.equal(job.schedule.interval, 'cron')
    assert.equal(job.cooldown?.['default-days'], 7, `${ecosystem} version release cooldown`)
    assert.match(job.schedule.cronjob, /^0 (?:[0-9]|1[0-9]|2[0-3]) \* \* \*$/)
    assert.ok((job['open-pull-requests-limit'] ?? 5) > 0)
  }
})
