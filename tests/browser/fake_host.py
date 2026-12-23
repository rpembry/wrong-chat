#!/usr/bin/python3 -IB
"""One-shot native host for the offline Chromium test only. No model or network."""

import json
import os
from pathlib import Path
import struct
import sys
import time


def record(tag):
    with open("/tmp/qa-events", "a", encoding="ascii") as f:
        f.write(tag + "\n")


def main():
    if os.environ.get("HOME") != "/tmp" or not Path("/qa.cjs").is_file():
        return 2
    record("launch")
    plan = json.loads(Path("/tmp/qa-plan").read_text(encoding="utf8"))
    if len(sys.argv) < 2 or sys.argv[1] != plan["origin"]:
        record("unexpected-origin")
        return 3
    size = struct.unpack("=I", sys.stdin.buffer.read(4))[0]
    if not 0 < size <= 8192:
        record("bad-frame")
        return 4
    request = json.loads(sys.stdin.buffer.read(size).decode("utf8"))
    # Only synthetic values supplied by the test harness can match. Never log text.
    if request != plan["expect"]:
        record("unexpected-request")
        return 5
    record("request-" + plan["label"])
    time.sleep(plan["delay"] / 1000)
    mode = plan["mode"]
    if mode == "crash":
        return 6
    if mode == "bad-json":
        payload = b"this is not JSON"
    else:
        payload = json.dumps({"verdict": mode}).encode("utf8")
    try:
        sys.stdout.buffer.write(struct.pack("=I", len(payload)) + payload)
        sys.stdout.buffer.flush()
    except BrokenPipeError:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
