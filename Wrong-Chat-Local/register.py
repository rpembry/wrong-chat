#!/usr/bin/python3 -ISB
"""Create a per-user Chrome native messaging registration only on explicit --register."""

import hashlib
import json
import os
from pathlib import Path
import stat
import sys

source = Path(__file__).absolute()
local = source.parent
if (
    source.is_symlink()
    or local.is_symlink()
    or (local.parent / "Wrong-Chat").is_symlink()
):
    raise SystemExit("Refusing symlink.")
local = local.resolve()
ext = (local.parent / "Wrong-Chat").resolve()
name = "io.github.rpembry.wrong_chat"
parent = Path.home() / ".config" / "google-chrome" / "NativeMessagingHosts"
target = parent / (name + ".json")
digest = hashlib.sha256(os.fsencode(ext)).hexdigest()[:32]
extension_id = "".join("abcdefghijklmnop"[int(c, 16)] for c in digest)
document = {
    "name": name,
    "description": "Local group checks for Wrong Chat",
    "path": str(local / "host.py"),
    "type": "stdio",
    "allowed_origins": ["chrome-extension://" + extension_id + "/"],
}
args = sys.argv[1:]
if args not in ([], ["--check"], ["--register"], ["--unregister"]):
    raise SystemExit("Use --check, --register or --unregister.")
print("Google Chrome on Linux · Wrong Chat extension ID", extension_id)
if any(d.is_symlink() for d in (target, parent, parent.parent, parent.parent.parent)):
    raise SystemExit("Refusing symlink.")


def ours():
    return target.is_file() and json.loads(target.read_text()) == document


if args == ["--unregister"]:
    if not ours():
        raise SystemExit("No matching registration. Nothing changed.")
    target.unlink()
    print("Removed only this host registration.")
    raise SystemExit(0)
if args == ["--register"]:
    for base in (ext, local):
        for obj in [base, *base.iterdir()]:
            st = obj.lstat()
            if (
                stat.S_ISLNK(st.st_mode)
                or st.st_uid != os.getuid()
                or st.st_mode & 0o022
            ):
                raise SystemExit("Check ownership and permissions on " + str(obj))
    if set(f.name for f in ext.iterdir()) != {
        "manifest.json",
        "release.json",
        "guard.js",
        "background.js",
    }:
        raise SystemExit("Unexpected extension directory.")
    info = json.loads((ext / "manifest.json").read_text())
    if (
        info.get("version") != json.loads((ext / "release.json").read_text()).get("version")
        or "key" in info
        or info.get("permissions") != ["nativeMessaging", "scripting"]
        or info.get("host_permissions") != ["https://messages.google.com/*"]
    ):
        raise SystemExit("Unexpected extension manifest.")
    if (
        not os.access(local / "host.py", os.X_OK)
        or not (local / "prompt.json").is_file()
    ):
        raise SystemExit("Missing prompt or non-executable helper.")
    if not parent.parent.is_dir():
        raise SystemExit("Google Chrome config folder absent.")
    parent.mkdir(mode=0o700, exist_ok=True)
    if not target.exists():
        fd = os.open(
            target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600
        )
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(document, indent=2) + "\n")
    if not ours():
        raise SystemExit(
            "Another configuration already exists. It has not been replaced."
        )
print("Registered for this folder." if ours() else "Not registered for this folder.")
