#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
node --check Wrong-Chat/guard.js
node --check Wrong-Chat/background.js
python3 -IB -m unittest discover -s tests -p 'test_*.py'
bash tests/browser/run.sh
bash tests/layout/run.sh
