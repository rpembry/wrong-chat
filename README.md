# Wrong Chat

You paste something into Google Messages for web and press Enter before you notice whose name is at the top. Wrong Chat tries to catch that moment. It leaves the draft in the editor so you can check the text and the recipient.

**Version 0.3.0 is an experimental Chrome extension.** It checks ordinary text in existing conversations. It has no phone component. Messages sent on a phone or through another app bypass it.

## What happens when you send

| Situation | Behavior |
| --- | --- |
| Ordinary text, known recipient, supported layout | Enter or the visible Send button works normally. |
| Paste, drop, restored text, changed conversation or questionable greeting | Check the draft and recipient. Review leaves the text in place. Send again deliberately. |
| Explicit secret marker | Remove the flagged text. There is no review override. |
| Optional group check still running | The attempt stops immediately. A later answer never sends the draft. |
| Model warns or fails | Review the group and the draft before trying again. |
| Messages build or controls no longer match | Recognized send attempts stop. There is no override for an unknown layout. |

The shield sits in the top toolbar. Select it for details, especially in a narrow window. Review is valid for up to 15 seconds for the same draft and conversation. Editing, switching chats or losing window focus invalidates it. The extension never clicks Send, replays a key or releases a queued message.

## Try the rules

1. Clone this repository into a directory you control. In Chrome, open `chrome://extensions/`, enable Developer mode and choose **Load unpacked**. Select only [Wrong-Chat](Wrong-Chat/).
2. Save any work in your paired Messages tab, then reload that tab. Open an existing conversation with the conversation list visible. Look for **Wrong Chat · Text checks on**. If the shield is missing, assume nothing is protected.
3. Leave **Local AI off** to use rules alone. The extension requests `nativeMessaging` for the optional helper. No helper is needed for the rules. Use the [offline tests](#verification) for send experiments. Never test with a real password or a private message.

The extension compares the selected conversation link, URL, visible name, heading and composer. It checks a specific English Messages build in [guard.js](Wrong-Chat/guard.js). A different rollout or locale can trigger **Check unavailable**. Before updating the build marker, check the actual controls and run the regression tests. A matching marker by itself cannot prove compatibility.

## Optional local group check on Linux

The model looks for a private aside addressed to one person in a group. Direct chats use rules alone. This check requires Google Chrome with its default Linux configuration path, Python 3.10+ at `/usr/bin/python3` and a local Ollama installation listening on `127.0.0.1:11434`. The helper checks the exact local Q4_K_M [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) model, including its digest in [host.py](Wrong-Chat-Local/host.py). An absent or different model reports unavailable. The helper does not pull models.

From the repository root, inspect the script and check the ID. Compare the printed ID with Chrome’s entry for **Wrong Chat** before registration.

```sh
python3 -ISB Wrong-Chat-Local/register.py --check
python3 -ISB Wrong-Chat-Local/register.py --register
```

The [registration tool](Wrong-Chat-Local/register.py) writes a per-user [native messaging manifest](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) for one extension ID. It refuses unexpected extension files, unsafe write permissions and unrelated registrations. Use an owner-controlled checkout with the executable bit preserved on `host.py`. Chrome starts the helper on demand. Select **Local AI off** in the toolbar to enable checks for the current tab until reload.

After 140 ms without an edit, the extension can start a check of eligible group prose. It accepts at most 320 UTF-16 units and 768 UTF-8 bytes, with at least three words of two letters or more. Recognized pastes, restorations, rule warnings and many links or identifiers bypass the model. The native helper checks the input again. A pending check can cost a second press. A cold model can take seconds. If a draft changes, an earlier answer cannot clear it.

### Removal

Turn off local AI. Before moving or deleting the checkout, remove its registration if you created one.

```sh
python3 -ISB Wrong-Chat-Local/register.py --unregister
```

Disable or remove Wrong Chat in Chrome and reload the Messages tab once your draft is safe.

## Privacy and limits

- The content script runs in the top-level `https://messages.google.com/web/*` document. It reads the active text and conversation identity in memory. It does not read clipboard history, capture screenshots, collect transcripts, save drafts or send telemetry. Messages itself can access the draft.
- With AI enabled, the helper gets the eligible text and a literal group marker. No contact names or phone numbers are added. A draft can itself contain sensitive information. The helper uses loopback HTTP with no cloud fallback. Review the local model service’s own logging and access settings.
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

The 0.3.0 test run covered 230 browser cases, 144 toolbar states and 21 Python checks. The 72 review flows required a fresh click to increment the counter exactly once. These tests exercise the extension and synthetic controls. They cannot verify delivery to a phone.

For a bug report, use a made-up example and include the browser version, extension version, shield status and input method. Keep real drafts, recipients, screenshots, pairing codes and credentials out of public issues.
