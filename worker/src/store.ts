import { fileURLToPath } from 'node:url'
export const migrations = {
  directory: fileURLToPath(new URL('./migrations', import.meta.url)),
  extension: 'ts',
}
export function grantRunner() {}
export function submit() {
  return false
}
export function stop() {}
export function exitAccount() {}
export function current() {
  return null
}
export function openQueue() {
  return { claim: async () => null }
}
