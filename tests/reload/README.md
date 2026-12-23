# Offline extension reload test

Follow the [Linux browser test setup](../browser/README.md) to set `PLAYWRIGHT_ROOT` and `CHROMIUM_ROOT`. From the repository root run

```sh
bash tests/reload/run.sh
```

Allow about two minutes. The test uses the extension’s normal poll and idle intervals. Bubblewrap isolates full Chromium from the network and desktop. Developer Mode is enabled only in the disposable profile. The extension source is mounted read-only and copied into temporary storage.

The test stages the next patch version with one additional synthetic rule. It checks that an incomplete copy, an incorrect file digest, changed permissions, an unsent draft, a second conversation and a focused editor each defer the update. When the sole conversation is empty and idle, the extension must reload itself and refresh the original tab exactly once. The guard and worker must agree on the new version. Both the added rule and an existing rule must block Enter and Send.

All pages use local fixtures. Unexpected sends, extra tabs, a native helper invocation or a repeat refresh fail the run. A passing result covers this simulated update in Chromium. It does not establish compatibility with a live messaging account or a specific browser policy.
