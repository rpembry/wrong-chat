#!/usr/bin/env bash
set -euo pipefail

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
extension=$(CDPATH= cd -- "$here/../../Wrong-Chat" && pwd -P)
modules=${PLAYWRIGHT_ROOT:?Set PLAYWRIGHT_ROOT to the directory containing playwright and playwright-core}
chrome=${CHROMIUM_ROOT:?Set CHROMIUM_ROOT to the directory containing the full Chromium chrome executable}
for tool in bwrap node; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
for file in "$modules/playwright/package.json" "$modules/playwright-core/package.json" \
            "$chrome/chrome" "$extension/manifest.json" "$here/../browser/live-shape.html"; do
  test -r "$file" || { echo "Missing $file" >&2; exit 1; }
done

# Browser profile, fake native host and simulated extension update live only in tmpfs.
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
  --setenv HOME /tmp --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv TMPDIR /tmp \
  --setenv XDG_CACHE_HOME /tmp/cache --setenv XDG_CONFIG_HOME /tmp/config \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --proc /proc --dev /dev --tmpfs /dev/shm --tmpfs /tmp --chdir /tmp \
  --ro-bind "$(command -v node)" /node \
  --ro-bind "$modules/playwright" /node_modules/playwright \
  --ro-bind "$modules/playwright-core" /node_modules/playwright-core \
  --ro-bind "$chrome" /browser --ro-bind "$extension" /source \
  --ro-bind "$here/../browser/live-shape.html" /fixture.html \
  --ro-bind "$here/check.cjs" /check.cjs -- /node /check.cjs
