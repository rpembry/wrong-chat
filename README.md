# Wrong Chat

You paste something into Google Messages for web and press Enter before you notice whose name is at the top. Wrong Chat tries to catch that moment. It leaves the draft in the editor so you can check the text and the recipient.

**Version 0.4.1 is an experimental Chrome extension.** It checks ordinary text in existing conversations. It has no phone component. Messages sent on a phone or through another app bypass it.

## What happens when you send

| Situation | Behavior |
| --- | --- |
| Ordinary text, known recipient, supported layout | Enter or the visible Send button works normally. |
| Paste, drop, restored text, changed conversation or questionable greeting | Check the draft and recipient. Review leaves the text in place. Send again deliberately. |
| A direct draft appears to talk about its recipient in the third person | Check who will read it. This rule works even with AI off. |
| Explicit secret marker | Remove the flagged text. There is no review override. |
| Optional local check still running | The attempt stops immediately. A later answer never sends the draft. |
| Model warns or fails | Review the recipient and the draft before trying again. |
| Messages build or controls no longer match | Recognized send attempts stop. There is no override for an unknown layout. |

The shield sits in the top toolbar. Select it for details, especially in a narrow window. Review is valid for up to 15 seconds for the same draft and conversation. Editing, switching chats or losing window focus invalidates it. The extension never clicks Send, replays a key or releases a queued message.

## Try the rules

1. Clone this repository into a directory you control. In Chrome, open `chrome://extensions/`, enable Developer mode and choose **Load unpacked**. Select only [Wrong-Chat](Wrong-Chat/).
2. Save any work in your paired Messages tab, then reload that tab. Open an existing conversation with the conversation list visible. Look for **Wrong Chat 0.4.1 · Text checks on** (open the shield at narrow widths). If the shield is missing, assume nothing is protected.
3. Leave **Local AI off** to use rules alone. The extension requests `nativeMessaging` for the optional helper. No helper is needed for the rules. Use the [offline tests](#verification) for send experiments. Never test with a real password or a private message.

The extension compares the selected conversation link, URL, visible name, heading and composer. It checks a specific English Messages build in [guard.js](Wrong-Chat/guard.js). A different rollout or locale can trigger **Check unavailable**. Before updating the build marker, check the actual controls and run the regression tests. A matching marker by itself cannot prove compatibility.

## Updating an unpacked copy

Keep Developer mode on and keep the same installation directory. If upgrading from 0.2.0 or 0.3.0, save any drafts first, leave one paired conversation open with an empty editor, then click **Reload** once on Wrong Chat in `chrome://extensions/`. Chrome may request permission to communicate with native applications and access Messages. The new worker uses `scripting` and access to `https://messages.google.com/*` to check the existing conversation and arrange a safe refresh. The extension has no access to other sites.

For later releases a **local deployment** triggers the update. There is no downloader, remote update service or check against GitHub. A ready conversation checks for a new [release marker](Wrong-Chat/release.json) about every ten seconds when idle. Background tabs can take longer. Update checks run independently of Enter and Send. The worker requires a higher three-part version, matching SHA-256 digests for both scripts and the manifest, and the same manifest settings apart from the version.

The extension waits for one supported Messages tab, an empty editor, disabled Send and at least two seconds of quiet. An active editor, visible dialog, detected attachment, pending review or active analysis can delay it. It checks again after [reloading itself](https://developer.chrome.com/docs/extensions/reference/api/runtime#method-reload) before refreshing that same document. It never opens a new conversation. A short-lived handoff in the extension’s own IndexedDB holds only browser tab and document IDs, versions and a 30-second expiry. The new worker reads and deletes it. The conversation URL is compared in memory.

Check the version under the shield after the refresh. A version appears in the ready message only after the page script and worker agree. Local AI returns to **off**. If Chrome blocks the update, the site changed or the versions disagree, save your draft first. Check the extension version and permissions, then refresh the tab manually when safe. Treat a missing or stale shield as unverified.

### Preparing an update

Work in a separate staging checkout. Increase the version in the manifest and keep the installation directory owner-controlled. From the staging root, with the [browser test prerequisites](tests/browser/README.md) available, run

```sh
python3 -IB tools/prepare_release.py --write
bash tests/check.sh
```

Once the tests pass, deploy those exact two scripts and the manifest to the existing unpacked directory. Publish the marker **last**. For example, with `INSTALL` set to the absolute path of that directory, run

```sh
set -eu
: "${INSTALL:?Set INSTALL to the existing Wrong-Chat directory}"
for file in guard.js background.js manifest.json
do
    install -m 600 "Wrong-Chat/$file" "$INSTALL/$file"
    cmp "Wrong-Chat/$file" "$INSTALL/$file"
done
python3 -IB tools/prepare_release.py --write "$INSTALL"
python3 -IB tools/prepare_release.py --check "$INSTALL"
```

The marker detects incomplete copies. Anyone who can modify the extension can also replace its marker. Only install trusted builds. The marker controls automatic reloads and cannot prevent Chrome from reading changed files on a browser restart. Changes to permissions or manifest settings require manual review.

## Optional local AI on Linux

In a direct chat with Tess, “Tess is running late” triggers a review. “Tess, is that you?” passes. This is about who the sentence addresses. The rule treats compliments and complaints alike. It checks common English verb patterns and whole names, including many contractions. It can miss nicknames, quoted names or unusual wording and can mistake another person with the same name for the recipient.

With local AI enabled, the model looks for private asides in group chats and considers ambiguous references to the recipient in direct chats. The guard replaces matching first or full names with “Alex” in the model input. It skips a conflicting use of that placeholder, obvious direct address and messages without a name match. It never adds the header or history. The model may still see other names or personal details in the draft. When the rules already require a review, the model cannot clear it.

The button shows **Local AI on** when idle, **AI on · Rules only** when a draft is ineligible, and **AI checked** on a clear model answer. A pending check, warning or failure replaces the ready status. The source build defaults to off at each reload. An owner who wants it on at startup can explicitly set `LOCAL_AI_DEFAULT` in a private build with a registered helper. Rebuild the marker after changing the source. The toolbar can pause it for that document.

The model check requires Google Chrome with its default Linux configuration path, Python 3.10+ at `/usr/bin/python3` and a local Ollama installation listening on `127.0.0.1:11434`. The helper checks the exact local Q4_K_M [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) model, including its digest in [host.py](Wrong-Chat-Local/host.py). An absent or different model reports unavailable. The helper does not pull models.

From the repository root, inspect the script and check the ID. Compare the printed ID with Chrome’s entry for **Wrong Chat** before registration.

```sh
python3 -ISB Wrong-Chat-Local/register.py --check
python3 -ISB Wrong-Chat-Local/register.py --register
```

The [registration tool](Wrong-Chat-Local/register.py) writes a per-user [native messaging manifest](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) for one extension ID. It refuses unexpected extension files, unsafe write permissions and unrelated registrations. Use an owner-controlled checkout with the executable bit preserved on `host.py`. Chrome starts the helper on demand. Select **Local AI off** in the toolbar to enable checks for the current tab until reload.

After 140 ms without an edit, the extension can start a check of eligible typed prose. It accepts at most 320 UTF-16 units and 768 UTF-8 bytes, with at least three words of two letters or more. Recognized pastes, restorations, rule warnings and many links or identifiers bypass the model. The native helper checks the input again. A pending check can cost a second press. A cold model can take seconds. If a draft changes, an earlier answer cannot clear it.

### Removal

Turn off local AI. Before moving or deleting the checkout, remove its registration if you created one.

```sh
python3 -ISB Wrong-Chat-Local/register.py --unregister
```

Disable or remove Wrong Chat in Chrome and reload the Messages tab once your draft is safe.

## Privacy and limits

- The content script runs in the top-level `https://messages.google.com/web/*` document. It reads the active text and conversation identity in memory. It does not read clipboard history, capture screenshots, collect transcripts, save drafts or send telemetry. Messages itself can access the draft.
- With AI enabled, the helper gets the eligible text and a fixed group or direct marker. No contact names or phone numbers are added. A draft can itself contain sensitive information. The helper uses loopback HTTP with no cloud fallback. Review the local model service’s own logging and access settings.
- The page can observe the shield’s state. Some browser edits, including dictation or replacements, can look like typing. Secret detection and group recognition are imperfect. A harmless paste can trigger a review. A plausible wrong recipient can pass.
- New chats, attachments, voice messages, scheduled sends and alternate controls are outside verified coverage. Changes to the site can bypass browser event listeners. This tool cannot guarantee that a message will be stopped.

## Verification

The tests use invented conversations and in-memory counters. The [browser suite](tests/browser/README.md) covers both textarea and rich-text editors, including a hidden Send button, a changed build, stale approval, timeouts and late answers. The [layout suite](tests/layout/README.md) checks light and dark themes, compact widths and explicit review. The Python tests substitute model responses and a disposable home directory.

```sh
# Python checks only, no account or model required
python3 -IB -m unittest discover -s tests

# On Linux, follow tests/browser/README.md to set PLAYWRIGHT_ROOT and CHROMIUM_ROOT
bash tests/check.sh
```

The 0.4.1 test run covered 296 browser cases, 144 toolbar states and 37 Python checks. The [reload test](tests/reload/README.md) also installs a synthetic patch in an isolated browser, verifies one refresh and tests both old and new blocking rules. The 72 review flows required a fresh click to increment the counter exactly once. These tests exercise the extension and synthetic controls. They cannot verify delivery to a phone.

For a bug report, use a made-up example and include the browser version, extension version, shield status and input method. Keep real drafts, recipients, screenshots, pairing codes and credentials out of public issues.
