// Text checks over every tracked file: no unresolved merge conflicts, and no
// machine paths in a public repository.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const CONFLICT = /^(<{7}( |$)|={7}$|>{7}( |$))/
// A real user directory, not a placeholder such as <you> or a system account.
const MACHINE_PATH =
  /(^|[\s"'`(=:])(\/Users\/[A-Za-z0-9._-]+\/|\/home\/(?!node\/|runner\/|<)[a-z0-9._-]+\/|\/private\/tmp\/|[A-Z]:\\Users\\[A-Za-z0-9._-]+\\)/

const linesMatching = (text, pattern) =>
  text.split('\n').flatMap((line, index) => (pattern.test(line) ? [index + 1] : []))

export function conflictMarkers(text) {
  // A lone ======= is a Markdown underline unless real markers surround it.
  const lines = linesMatching(text, CONFLICT)
  const sides = linesMatching(text, /^(<{7}|>{7})( |$)/)
  return sides.length ? lines : []
}

export const machinePaths = (text) => linesMatching(text, MACHINE_PATH)

const BINARY = /\.(png|jpe?g|gif|webp|ico|mp3|wav|woff2?|ttf|otf|pdf|zip|gz|lock)$/i

export function trackedTextFiles() {
  return execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter((path) => path && !BINARY.test(path) && path !== 'package-lock.json')
    .filter((path) => {
      try {
        return !readFileSync(path).includes(0)
      } catch {
        return false // deleted in the working tree
      }
    })
}
