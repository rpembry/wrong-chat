#!/usr/bin/env python3
"""Check an unpacked Wrong Chat release, or publish its marker after tests pass.

Use --write as the last build step, with the tested extension files already in
place. The manifest supplies the version. A development marker can be rewritten
at the same version, but automatic upgrades require a higher version. The hashes
detect incomplete copies. They do not authenticate the publisher.
"""

import argparse
from contextlib import contextmanager, suppress
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys


DEFAULT_DIR = Path(__file__).absolute().parents[1] / "Wrong-Chat"
MARKER = "release.json"
INPUTS = ("manifest.json", "guard.js", "background.js")
MANIFEST = {
    "manifest_version": 3,
    "permissions": ["nativeMessaging", "scripting"],
    "host_permissions": ["https://messages.google.com/*"],
    "background": {"service_worker": "background.js"},
    "content_scripts": [{
        "matches": ["https://messages.google.com/web/*"],
        "js": ["guard.js"],
        "run_at": "document_start",
        "all_frames": False,
        "world": "ISOLATED",
    }],
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON field.")
    return result


def parse(raw):
    obj = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
    require(isinstance(obj, dict), "Expected a JSON object.")
    version = obj.get("version")
    require(isinstance(version, str) and re.fullmatch(
        r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", version
    ), "Expected a three-part version.")
    require(0 < max(map(int, version.split("."))) <= 65535, "Version out of range.")
    return obj


def manifest_version(raw):
    """Permit only the two scripts and the exact Messages scope used by the guard."""
    obj = parse(raw)
    name = obj.pop("name", None)
    description = obj.pop("description", None)
    version = obj.pop("version")
    require(isinstance(name, str) and re.fullmatch(
        r"Wrong Chat(?: · [\w][\w -]{0,48})?", name
    ), "Unexpected extension name.")
    require(isinstance(description, str) and description.strip() and len(description) <= 132
            and description.isprintable() and "://" not in description, "Invalid description.")
    # Comparing JSON also rejects numeric stand-ins for booleans and vice versa.
    require(json.dumps(obj, sort_keys=True) == json.dumps(MANIFEST, sort_keys=True),
            "Unexpected manifest fields, permissions or script configuration.")
    return version


def validate_marker(raw):
    obj = parse(raw)
    files = obj.get("files")
    require(obj.keys() == {"version", "files"} and isinstance(files, dict)
            and files.keys() == set(INPUTS)
            and all(isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest)
                    for digest in files.values()), "Malformed release marker.")
    return obj


def owned(info):
    return info.st_uid == os.getuid() and not info.st_mode & 0o022


@contextmanager
def extension_dir(path):
    """Walk the Linux path without following links. Pin the final directory by fd."""
    path = path.absolute()
    require(".." not in path.parts and path.parent != path, "Unsafe extension path.")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open(path.anchor, flags)
    try:
        for part in path.parts[1:]:
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        require(owned(os.fstat(fd)), "Unsafe extension directory ownership or mode.")
        yield fd
    finally:
        os.close(fd)


def read_file(directory, name):
    limit = 16384 if name.endswith(".json") else 2 * 1024 * 1024
    info = os.stat(name, dir_fd=directory, follow_symlinks=False)
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and owned(info),
            f"Unsafe file or permissions for {name}.")
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        require(os.path.samestat(info, os.fstat(fd)), f"{name} changed while opening.")
        raw = stream.read(limit + 1)
    require(len(raw) <= limit and b"\0" not in raw and raw.decode("utf-8").strip(),
            f"Invalid or oversized {name}.")
    return raw


def snapshot(directory, temporary=None):
    entries = set(os.listdir(directory))
    if temporary:
        entries.discard(temporary)
    require(entries - {MARKER} == set(INPUTS), "Unexpected or missing extension files.")
    files = {name: read_file(directory, name) for name in INPUTS}
    expected = {
        "version": manifest_version(files["manifest.json"]),
        "files": {name: hashlib.sha256(raw).hexdigest() for name, raw in files.items()},
    }
    existing = validate_marker(read_file(directory, MARKER)) if MARKER in entries else None
    return expected, existing


def publish(directory, expected, existing):
    """Flush the candidate, recheck its inputs, then atomically replace the marker."""
    temporary = ".release-" + secrets.token_hex(12)
    candidate = (json.dumps(expected, indent=2) + "\n").encode()
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    fd = os.open(temporary, flags, 0o600, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(candidate)
            out.flush()
            os.fsync(out.fileno())
        require(snapshot(directory, temporary) == (expected, existing),
                "Extension changed while preparing the release.")
        require(read_file(directory, temporary) == candidate, "Temporary marker changed.")
        os.replace(temporary, MARKER, src_dir_fd=directory, dst_dir_fd=directory)
    except BaseException:
        with suppress(FileNotFoundError):
            os.unlink(temporary, dir_fd=directory)
        raise
    os.fsync(directory)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify the marker without changes (default)")
    mode.add_argument("--write", action="store_true", help="write the marker after testing")
    parser.add_argument("extension_dir", type=Path, nargs="?", default=DEFAULT_DIR,
                        help="unpacked extension directory (default is this checkout's Wrong-Chat)")
    args = parser.parse_args(argv)
    try:
        with extension_dir(args.extension_dir) as directory:
            expected, existing = snapshot(directory)
            if args.write:
                publish(directory, expected, existing)
            else:
                require(existing == expected, "Missing or stale release marker.")
    except (OSError, ValueError, RecursionError) as error:
        print(f"Release check failed. {error}", file=sys.stderr)
        return 1
    print("Wrote" if args.write else "Verified", MARKER, "for", expected["version"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
