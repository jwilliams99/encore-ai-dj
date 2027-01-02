import { z } from 'zod'
import { settings, version } from './council.ts'
const secret = z
  .string()
  .min(32)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((p) => new Set(p).size >= 10 && !/password|changeme|placeholder|replace.me/i.test(p))
const poll = z.coerce.number().int().min(100).max(5000)
const healthMs = 45_000
export const heartbeat = '/tmp/mi-heartbeat'
export const heartbeatFresh = (at: number, now: number) => now >= at && now - at < healthMs
export function config(env = process.env, operator = false) {
  const password = secret.parse(operator ? env.WORKER_OPERATOR_PASSWORD : env.WORKER_PASSWORD)
  return {
    worker: { pollMs: poll.parse(env.WORKER_POLL_MS ?? 1000), healthMs },
    fingerprint: { processor: 'simulated', version, ...settings },
    connection: {
      host: 'worker-db',
      database: 'mi_fixture',
      user: operator ? 'mi_operator' : 'mi_runner',
      password,
    },
  }
}
