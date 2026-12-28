#!/usr/bin/env node
// Decides whether a push needs `npm run check`. Git passes one line per ref on
// stdin: `<local ref> <local sha> <remote ref> <remote sha>`. Only branch
// updates carry code to verify; deleting a remote branch or pushing a tag
// does not.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DELETED = /^0+$/
// Anything else, a crash included, means run the check: the gate fails closed.
export const SKIP_EXIT_CODE = 78

export function needsCheck(stdin) {
  return stdin
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .some(
      ([, localSha, remoteRef]) => remoteRef?.startsWith('refs/heads/') && !DELETED.test(localSha),
    )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(needsCheck(readFileSync(0, 'utf8')) ? 0 : SKIP_EXIT_CODE)
}
