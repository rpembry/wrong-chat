#!/usr/bin/env bash
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
extension=$(CDPATH= cd -- "$here/../../Wrong-Chat" && pwd -P)
pw=${PLAYWRIGHT_ROOT:?Set PLAYWRIGHT_ROOT to the directory containing playwright and playwright-core}
chrome=${CHROMIUM_ROOT:?Set CHROMIUM_ROOT to the directory containing the Chromium chrome executable}
for path in "$pw/playwright/package.json" "$pw/playwright-core/package.json" \
            "$extension/manifest.json" "$extension/background.js" "$extension/guard.js"; do
  if [[ ! -f "$path" ]]; then printf 'Missing file %s\n' "$path" >&2; exit 1; fi
done
for tool in /usr/bin/bwrap /usr/bin/node /usr/bin/python3 "$chrome/chrome"; do
  if [[ ! -x "$tool" ]]; then printf 'Missing executable %s\n' "$tool" >&2; exit 1; fi
done
if (( $# > 2 )); then echo "Usage: bash run.sh [fixture.html|live-shape.html] [default|ai]" >&2; exit 64; fi
case "${1:-fixture.html}" in fixture.html|live-shape.html) ;; *) exit 64;; esac
case "${2:-default}" in default|ai) ;; *) exit 64;; esac

run_suite() {
  local fixture=$1 suite=$2
  printf 'Testing %s (%s)\n' "$fixture" "$suite" >&2
  # Linux only. Fail closed if bubblewrap or Chromium's sandbox is unavailable.
  # No inherited home, bus, network, clipboard, user display, browser or profile.
  /usr/bin/bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --setenv HOME /tmp --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \
    --setenv TMPDIR /tmp --setenv XDG_CACHE_HOME /tmp/cache --setenv XDG_CONFIG_HOME /tmp/config \
    --ro-bind /usr /usr --ro-bind /etc/fonts /etc/fonts --symlink usr/bin /bin \
    --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind /etc/passwd /etc/passwd \
    --ro-bind /etc/group /etc/group --ro-bind /etc/nsswitch.conf /etc/nsswitch.conf \
    --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev \
    --tmpfs /dev/shm --tmpfs /tmp --chdir /tmp \
    --ro-bind "$pw/playwright" /node_modules/playwright \
    --ro-bind "$pw/playwright-core" /node_modules/playwright-core \
    --ro-bind "$chrome" /browser \
    --ro-bind "$extension" /extension \
    --ro-bind "$here/$fixture" /fixture.html \
    --ro-bind "$here/fake_host.py" /fake_host.py \
    --ro-bind "$here/ai.cjs" /ai.cjs \
    --ro-bind "$here/qa.cjs" /qa.cjs -- /usr/bin/node /qa.cjs "$suite"
}

if (( $# )); then
  run_suite "$1" "${2:-default}"
else
  for shape in fixture.html live-shape.html; do
    run_suite "$shape" default
    run_suite "$shape" ai
  done
fi
