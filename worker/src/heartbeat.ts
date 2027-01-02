import { readFileSync } from 'node:fs'
import { heartbeat, heartbeatFresh } from './config.ts'
try {
  if (!heartbeatFresh(Number(readFileSync(heartbeat, 'utf8')), Date.now())) process.exitCode = 1
} catch {
  process.exitCode = 1
}
