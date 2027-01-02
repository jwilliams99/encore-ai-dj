import knex from 'knex'
import { writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { config, heartbeat } from './config.ts'
import { openQueue } from './queue.ts'

async function serve() {
  const { connection, worker } = config()
  const db = knex({
    client: 'pg',
    connection,
    pool: { min: 0, max: 4 },
    acquireConnectionTimeout: 5000,
  })
  const queue = openQueue(db)
  const controller = new AbortController()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => controller.abort())
  try {
    while (!controller.signal.aborted) {
      try {
        const claim = await queue.claim()
        if (claim) {
          try {
            await queue.run(claim)
          } catch {
            await queue.retry(claim)
            throw Error('job failed')
          }
        }
        await writeFile(heartbeat, String(Date.now()), { mode: 0o600 })
      } catch {
        console.error('Worker poll failed. Retrying after the polling interval.')
      }
      await sleep(worker.pollMs, undefined, { signal: controller.signal }).catch(() => {})
    }
  } finally {
    await db.destroy()
  }
}
serve().catch(() => {
  console.error('Cannot start the synthetic worker. Check settings and database access.')
  process.exitCode = 1
})
