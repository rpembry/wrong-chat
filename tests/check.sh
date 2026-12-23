#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
node --check Wrong-Chat/guard.js
node --check Wrong-Chat/background.js
node --check tests/reload/check.cjs
python3 -IB tools/prepare_release.py --check
python3 -IB -m unittest discover -s tests -p 'test_*.py'
bash tests/browser/run.sh
bash tests/layout/run.sh
bash tests/reload/run.sh
