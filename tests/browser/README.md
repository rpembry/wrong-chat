# Offline browser tests

Run these tests from the repository root on Linux. Install Bash, Bubblewrap, Node.js and Python 3 through your distribution. The launcher expects the executables under `/usr/bin` and needs unprivileged user namespaces.

Use a separate directory for Playwright and its [full Chromium browser](https://playwright.dev/docs/chrome-extensions). If those dependencies are already installed, set the two environment variables to their existing directories and skip installation.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" playwright
"$deps/node_modules/.bin/playwright" install chromium
export PLAYWRIGHT_ROOT="$deps/node_modules"
export CHROMIUM_ROOT=$(dirname "$(node -p 'require(process.env.PLAYWRIGHT_ROOT + "/playwright").chromium.executablePath()')")
bash tests/browser/run.sh
```

The launcher runs four suites against `Wrong-Chat/` and prints a JSON result for each. A failure stops the run with a nonzero exit code. For one suite, pass a fixture and a mode, such as `bash tests/browser/run.sh live-shape.html ai`.

Both HTML fixtures use fictional conversations and count send attempts in memory. One uses a text area and the other uses an editable element with a hidden duplicate Send button. The tests substitute the extension’s expected release marker and exercise missing, changed and conflicting markers.

Bubblewrap isolates each run from the network and the desktop session. Chromium uses its sandbox and a temporary profile. The default suite expects zero native requests. The AI suite uses a fake [native messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) to test consent, delays, stale replies and failures. No account or model is required. Passing these tests does not establish compatibility with the current service or measure model accuracy.
