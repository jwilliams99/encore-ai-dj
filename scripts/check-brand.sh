#!/bin/sh
set -eu
black --check --workers 2 brand/scripts
isort --check-only --profile black brand/scripts
ruff check --no-cache brand/scripts
mypy --cache-dir=node_modules/.cache/mypy brand/scripts
python brand/scripts/test_xml.py
python brand/scripts/verify-assets.py
