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
