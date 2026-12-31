#!/usr/bin/env bash
# Scan the full Git index, including unchanged examples, without local .env files.
# Run separately from the history scan. A finding or scanner error fails this test.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
snapshot=$(mktemp -d)
trap 'rm -rf -- "$snapshot"' EXIT
git checkout-index --all --prefix="$snapshot/"
docker run --rm --network none -v "$snapshot:/repo:ro" -w /repo \
  zricethezav/gitleaks:v8.30.1 dir --config .gitleaks.toml --redact --no-banner .

# Scan changed files offline. The scanner reports counts on stderr and returns
# a failing status for matches. Keep potentially sensitive JSON off the console.
mkdir "$snapshot/changed"
git diff --cached --name-only --diff-filter=ACMR -z origin/main |
  git checkout-index --stdin -z --prefix="$snapshot/changed/"
docker run --rm --network none -v "$snapshot/changed:/changed:ro" \
  trufflesecurity/trufflehog:3.88.23 filesystem /changed \
  --no-update --no-verification --fail --json >/dev/null
