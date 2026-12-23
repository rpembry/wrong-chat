#!/usr/bin/python3 -ISB
"""Local group and direct-recipient advisory. Only the extension knows whether a draft was pasted."""
import http.client
import json
import os
import re
import signal
import struct
import sys
import unicodedata

MODEL = "qwen3-vl:2b-instruct"
DIGEST = "afc393e3572c07db0bc84aa460d928a16c75f3fbb9ca9e0dccc4fbd2dafb573e"
FRAME = struct.Struct("=I")
UNAVAILABLE = "unavailable"
TIME_LIMIT = 3.5
SENSITIVE = re.compile(
    r"\b(?:password|passwd|passphrase|passcode|pin|otp|credential|recovery|"
    r"private[ _-]?key|api[ _-]?key|(?:access[ _-]?)?token|bearer|authorization|"
    r"security[ _-]?code|verification[ _-]?code|one[ -]?time[ -]?code)\b"
    r"|\b(?:secret|key|code)\s*(?:[:=]|\bis\b)\s*\S"
    r"|\b(?:sk-|gh[pousr]_|AKIA|ASIA|xox[baprs]-|glpat-)[a-z0-9_-]{6,}"
    r"|-----BEGIN|://|www\.|@|\d{4}|(?:\d[ .()-]*){7}|[a-z0-9_+/=-]{24,}",
    re.IGNORECASE,
)


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def decode(raw):
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)


def prose(obj):
    if not isinstance(obj, dict) or obj.keys() != {"kind", "recipient", "text"}:
        return False
    if obj["kind"] not in ("group", "direct") or obj["recipient"] != obj["kind"]:
        return False
    text = obj["text"]
    if not isinstance(text, str) or not 1 <= len(text) <= 320 or len(text.encode()) > 768:
        return False
    if obj["kind"] == "direct" and not re.search(r"\bAlex\b", text):
        return False
    clean = unicodedata.normalize("NFKC", text)
    if any(unicodedata.category(c) in ("Cf", "Cc") and c not in "\n\r\t" for c in clean):
        return False
    if SENSITIVE.search(clean) or len(re.findall(r"[^\W\d_]{2,}", clean)) < 3:
        return False
    # Skip mixed opaque fragments even when embedded in ordinary prose.
    for word in clean.split():
        if len(word) >= 8 and any(c.isdigit() for c in word) and any(c.isalpha() for c in word):
            return False
    return True


def ollama(path, payload=None):
    conn = http.client.HTTPConnection("127.0.0.1", 11434, timeout=TIME_LIMIT)
    try:
        body = json.dumps(payload, ensure_ascii=False).encode() if payload else None
        conn.request("POST" if body else "GET", path, body, {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError
        limit = 262144 if path == "/api/tags" else 8192
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError
        return decode(data)
    finally:
        conn.close()


def verified():
    matches = [m for m in ollama("/api/tags")["models"] if m.get("name") == MODEL]
    if len(matches) != 1:
        return False
    m = matches[0]
    return (m.get("model") == MODEL and m.get("digest") == DIGEST
            and not any(k.startswith("remote") for k in m)
            and m["details"].get("format") == "gguf"
            and m["details"].get("family") == "qwen3vl"
            and m["details"].get("quantization_level") == "Q4_K_M")


def classify(obj):
    if not prose(obj) or not verified():
        return UNAVAILABLE
    with open(os.path.join(os.path.dirname(os.path.realpath(__file__)), "prompt.json"), "rb") as f:
        system = decode(f.read(4096))[obj["kind"]]
    if not isinstance(system, str) or not system.strip():
        return UNAVAILABLE
    text = json.dumps({"text": obj["text"]}, ensure_ascii=False, separators=(",", ":"))
    result = ollama("/api/chat", {
        "model": MODEL, "stream": False, "think": False,
        "format": {"type": "integer", "enum": [0, 1]},
        "options": {"temperature": 0, "num_ctx": 1024, "num_predict": 2, "seed": 7, "top_k": 1},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": text}]
    })
    message = result["message"]
    if (result.get("model") != MODEL or result.get("done") is not True
            or result.get("done_reason") != "stop" or "error" in result
            or message.get("role") != "assistant" or message.get("tool_calls")
            or message.get("thinking")):
        return UNAVAILABLE
    return {"0": "clear", "1": "warn"}.get(message.get("content"), UNAVAILABLE)


def timeout(*_):
    raise TimeoutError


def reply(out, verdict):
    payload = json.dumps({"verdict": verdict}, separators=(",", ":")).encode()
    out.write(FRAME.pack(len(payload)) + payload)
    out.flush()


def answer(src, size):
    # Bound the entire transaction, including both HTTP calls and slow reads.
    signal.setitimer(signal.ITIMER_REAL, TIME_LIMIT)
    try:
        raw = src.read(size)
        if len(raw) != size:
            return UNAVAILABLE
        return classify(decode(raw))
    except Exception:
        return UNAVAILABLE
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)


def serve(src, out):
    while header := src.read(FRAME.size):
        if len(header) != FRAME.size or not 0 < (size := FRAME.unpack(header)[0]) <= 4096:
            reply(out, UNAVAILABLE)
            return
        reply(out, answer(src, size))


if __name__ == "__main__":
    if len(sys.argv) < 2 or not re.fullmatch(r"chrome-extension://[a-p]{32}/", sys.argv[1]):
        sys.exit(1)
    signal.signal(signal.SIGALRM, timeout)
    try:
        serve(sys.stdin.buffer, sys.stdout.buffer)
    except (OSError, ValueError):
        sys.exit(1)
