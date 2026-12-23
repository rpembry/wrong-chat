#!/usr/bin/env bash
set -euo pipefail

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$here/../.." && pwd)
extension="$repo/Wrong-Chat"
modules=${PLAYWRIGHT_ROOT:?Set PLAYWRIGHT_ROOT to the directory containing playwright and playwright-core}
chrome=${CHROMIUM_ROOT:?Set CHROMIUM_ROOT to the directory containing the full Chromium chrome executable}
for executable in node bwrap; do
  if ! command -v "$executable" >/dev/null; then
    echo "Missing $executable" >&2
    exit 1
  fi
done
for package in playwright playwright-core; do
  if [[ ! -d "$modules/$package" ]]; then
    echo "Set PLAYWRIGHT_ROOT to the node_modules directory containing playwright and playwright-core." >&2
    exit 1
  fi
done
if [[ ! -x "$chrome/chrome" ]]; then
  echo "Set CHROMIUM_ROOT to the directory containing the full Chromium executable named chrome." >&2
  exit 1
fi

# Mount only the dependencies, unpacked extension and fixture. All browser writes
# land in a private tmpfs. Keep the network, profile and desktop disconnected.
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
  --setenv HOME /tmp --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv TMPDIR /tmp \
  --setenv XDG_CACHE_HOME /tmp/cache --setenv XDG_CONFIG_HOME /tmp/config \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --proc /proc --dev /dev --tmpfs /dev/shm --tmpfs /tmp --chdir /tmp \
  --ro-bind "$(command -v node)" /node \
  --ro-bind "$modules/playwright" /node_modules/playwright \
  --ro-bind "$modules/playwright-core" /node_modules/playwright-core \
  --ro-bind "$chrome" /browser --ro-bind "$extension" /Wrong-Chat \
  --ro-bind "$here/layout.html" /layout.html --ro-bind "$here/check.cjs" /check.cjs \
  -- /node /check.cjs
