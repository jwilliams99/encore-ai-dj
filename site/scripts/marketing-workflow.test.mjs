import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'
import YAML from 'yaml'

const workflow = YAML.parse(
  readFileSync(new URL('../../.github/workflows/marketing-pages.yml', import.meta.url), 'utf8'),
)

test('marketing PR preview keeps build code away from Cloudflare credentials', () => {
  assert.ok(workflow.on.pull_request?.paths?.includes('site/**'))
  assert.equal(workflow.on.pull_request_target, undefined)

  const build = workflow.jobs['build-preview']
  const publish = workflow.jobs['publish-preview']
  assert.ok(build, 'a site-changing PR needs an unprivileged build job')
  assert.ok(publish, 'the checked site output needs a separate publish job')
  assert.match(build.if, /pull_request\.number == 301/)
  assert.match(build.if, /head\.repo\.full_name == github\.repository/)
  assert.equal(build.environment, undefined)
  assert.doesNotMatch(JSON.stringify(build), /secrets\.|CLOUDFLARE_API_TOKEN/)
  assert.ok(build.steps.some((step) => step.with?.ref?.includes('pull_request.head.sha')))
  assert.ok(build.steps.some((step) => step.uses?.startsWith('actions/upload-artifact@')))

  assert.equal(publish.needs, 'build-preview')
  assert.equal(publish.environment, 'marketing-pages-preview')
  assert.ok(publish.steps.some((step) => step.with?.ref?.includes('pull_request.base.sha')))
  assert.ok(publish.steps.some((step) => step.uses?.startsWith('actions/download-artifact@')))
  assert.ok(publish.steps.every((step) => !step.run?.includes('npm ')))
  assert.ok(
    publish.steps.some(
      (step) =>
        step.uses?.startsWith('cloudflare/wrangler-action@') &&
        step.with?.command?.includes('--branch=pr-${{ github.event.pull_request.number }}'),
    ),
  )
})

test('production publishing remains restricted to main', () => {
  const production = workflow.jobs.publish
  assert.match(production.if, /refs\/heads\/main/)
  assert.equal(production.environment, 'marketing-pages')
  assert.ok(
    production.steps.some(
      (step) =>
        step.uses?.startsWith('cloudflare/wrangler-action@') &&
        step.with?.command?.endsWith('--branch=main'),
    ),
  )
})
