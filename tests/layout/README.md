# Offline badge layout tests

Run from the repository root on Linux with Bash, Node.js, Bubblewrap, unprivileged user namespaces and the Chromium runtime libraries. Reuse the [browser test setup](../browser/README.md) or install Playwright and full Chromium separately.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" playwright
"$deps/node_modules/.bin/playwright" install chromium
export PLAYWRIGHT_ROOT="$deps/node_modules"
export CHROMIUM_ROOT=$(dirname "$(node -p 'require(process.env.PLAYWRIGHT_ROOT + "/playwright").chromium.executablePath()')")
bash tests/layout/run.sh
```

For existing installations, set `PLAYWRIGHT_ROOT` to the directory containing `playwright` and `playwright-core`, and `CHROMIUM_ROOT` to the directory containing the full `chrome` executable. Run only the last command.

The runner loads `Wrong-Chat/` into an isolated headless Chromium profile. Playwright supplies a fictional conversation at the matching URL. Bubblewrap disconnects the network and desktop. The fixture uses the extension’s release marker, keeps AI off and counts send actions in memory.

Nine viewport sizes, two header layouts, two themes and two recipient lengths produce 72 layouts. Each checks the ready and warning badges against visible messages, the composer, heading and controls. A wrong greeting must survive Enter, a mouse click and explicit approval without sending. A fresh click must then trigger exactly one mock send.

Success prints 144 badge states and 72 review flows. Failure exits nonzero. The suite saves no images or reports and cannot certify the live service’s layout.
