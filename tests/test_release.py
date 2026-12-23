"""Offline release tests using a disposable checkout and synthetic scripts."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
from io import StringIO
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).absolute().parents[1] / "tools" / "prepare_release.py"
MANIFEST = {
    "manifest_version": 3,
    "version": "0.4.0",
    "name": "Wrong Chat",
    "description": "Example offline fixture.",
    "permissions": ["nativeMessaging", "scripting"],
    "host_permissions": ["https://messages.google.com/*"],
    "background": {"service_worker": "background.js"},
    "content_scripts": [{
        "matches": ["https://messages.google.com/web/*"],
        "js": ["guard.js"], "run_at": "document_start", "all_frames": False, "world": "ISOLATED",
    }],
}


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "temporary checkout"
        self.ext = self.root / "Wrong-Chat"
        self.ext.mkdir(mode=0o700, parents=True)
        self.script = self.root / "tools" / "prepare_release.py"
        self.script.parent.mkdir(mode=0o700)
        shutil.copyfile(SOURCE, self.script)
        spec = importlib.util.spec_from_file_location("release_test_tool", self.script)
        self.tool = importlib.util.module_from_spec(spec)
        with patch.object(sys, "dont_write_bytecode", True):
            spec.loader.exec_module(self.tool)
        self.marker = self.ext / "release.json"
        self.guard = self.ext / "guard.js"
        self.manifest = self.ext / "manifest.json"
        self.write_manifest()
        self.guard.write_bytes("// example · guard\r\n".encode())
        (self.ext / "background.js").write_bytes(b"// example worker\n")
        for path in self.ext.iterdir():
            path.chmod(0o600)

    def write_manifest(self, **changes):
        self.manifest.write_bytes(json.dumps({**MANIFEST, **changes}).encode())

    def invoke(self, *args, ok=True):
        with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
            status = self.tool.main([str(arg) for arg in args])
        self.assertEqual(status, 0 if ok else 1, (args, out.getvalue(), err.getvalue()))

    def test_cli_default_is_read_only_and_location_independent(self):
        def cli(*args):
            return subprocess.run(
                [sys.executable, "-IB", self.script, *args],
                cwd=self.base, capture_output=True, timeout=10, check=False,
            )
        self.assertEqual(cli().returncode, 1)
        self.assertEqual(cli("--check").returncode, 1)
        self.assertEqual(cli("--check", "--write").returncode, 2)
        self.assertEqual(cli("--wr").returncode, 2)
        self.assertFalse(self.marker.exists())
        self.assertEqual(cli("--write", self.ext.relative_to(self.base)).returncode, 0)
        before = self.marker.stat()
        self.assertEqual(cli().returncode, 0)
        self.assertEqual(cli("--check", self.ext).returncode, 0)
        self.assertEqual(self.marker.stat().st_ino, before.st_ino)
        self.assertEqual(self.marker.stat().st_mtime_ns, before.st_mtime_ns)

    def test_marker_hashes_exact_bytes_and_allows_development_rebuild(self):
        self.invoke("--write")
        files = ("manifest.json", "guard.js", "background.js")
        digests = {name: hashlib.sha256((self.ext / name).read_bytes()).hexdigest() for name in files}
        self.assertEqual(json.loads(self.marker.read_bytes()), {"version": "0.4.0", "files": digests})
        self.assertEqual(stat.S_IMODE(self.marker.stat().st_mode), 0o600)
        first = self.marker.read_bytes()
        self.guard.write_bytes(b"// modified guard\n")
        self.invoke(ok=False)
        self.assertEqual(self.marker.read_bytes(), first)
        self.invoke("--write")
        self.assertNotEqual(self.marker.read_bytes(), first)
        self.invoke()
        self.write_manifest(name="Wrong Chat · Demo", version="0.4.1")
        self.invoke(ok=False)
        self.invoke("--write")
        self.assertEqual(json.loads(self.marker.read_bytes())["version"], "0.4.1")
        self.invoke("--check")

    def test_refuses_invalid_versions(self):
        for version in (None, 1.5, True, [], "", "0.0.0", "0.4", "0.4.0.1", "0.04.0",
                        "0.4.-2", "0.4.0-beta", "0.4.65536", "0.4.0\n"):
            with self.subTest(version=version):
                self.write_manifest(version=version)
                self.invoke("--write", ok=False)
                self.assertFalse(self.marker.exists())

    def test_refuses_unknown_fields_or_expanded_permissions(self):
        changes = [
            {"manifest_version": 2}, {"manifest_version": 3.0}, {"name": "Other"},
            {"description": "https://example.invalid/"}, {"key": "placeholder"},
            {"permissions": ["nativeMessaging"]},
            {"permissions": ["nativeMessaging", "scripting", "tabs"]},
            {"permissions": ["scripting", "nativeMessaging"]},
            {"optional_permissions": ["storage"]}, {"optional_host_permissions": []},
            {"host_permissions": ["<all_urls>"]}, {"web_accessible_resources": []},
            {"update_url": "https://example.invalid/"}, {"externally_connectable": {}},
            {"background": {"service_worker": "other.js"}},
            {"background": {"service_worker": "background.js", "type": "module"}},
        ]
        for change in changes:
            with self.subTest(change=change):
                self.write_manifest(**change)
                self.invoke("--write", ok=False)
                self.assertFalse(self.marker.exists())

    def test_refuses_script_scope_changes_and_ambiguous_types(self):
        original = MANIFEST["content_scripts"][0]
        for change in ({"all_frames": True}, {"all_frames": 0}, {"run_at": "document_end"},
                       {"world": "MAIN"}, {"matches": ["https://messages.google.com/*"]},
                       {"js": ["guard.js", "other.js"]}, {"css": ["other.css"]}):
            with self.subTest(change=change):
                self.write_manifest(content_scripts=[{**original, **change}])
                self.invoke("--write", ok=False)
        self.write_manifest(content_scripts=[original, original])
        self.invoke("--write", ok=False)
        self.assertFalse(self.marker.exists())

    def test_rejects_malformed_and_duplicate_manifest_json(self):
        duplicate = b'{"version":"0.4.0",' + self.manifest.read_bytes()[1:]
        for raw in (b"{", b"[]", b"\xff", duplicate, b" " * 20000 + self.manifest.read_bytes()):
            self.manifest.write_bytes(raw)
            self.invoke("--write", ok=False)
        self.assertFalse(self.marker.exists())

    def test_invalid_marker_is_neither_accepted_nor_overwritten(self):
        self.invoke("--write")
        marker = json.loads(self.marker.read_bytes())
        files = marker["files"]
        invalid = [dict(marker, other=False), dict(marker, files=[]), dict(marker, version="bad"),
                   dict(marker, files={**files, "extra.js": "a" * 64}),
                   dict(marker, files={**files, "guard.js": "A" * 64}),
                   dict(marker, files={**files, "guard.js": "a" * 63})]
        duplicate = b'{"version":"0.4.0",' + self.marker.read_bytes()[1:]
        for raw in [b"{", duplicate] + [json.dumps(obj).encode() for obj in invalid]:
            self.marker.write_bytes(raw)
            self.invoke("--check", ok=False)
            self.invoke("--write", ok=False)
            self.assertEqual(self.marker.read_bytes(), raw)

    def test_rejects_extra_missing_and_invalid_files(self):
        extra = self.ext / "other.js"
        extra.write_bytes(b"// extra\n")
        self.invoke("--write", ok=False)
        extra.unlink()
        self.guard.unlink()
        self.invoke("--write", ok=False)
        for raw in (b" ", b"\xff", b"test\0", b"x" * (2 * 1024 * 1024 + 1)):
            self.guard.write_bytes(raw)
            self.guard.chmod(0o600)
            self.invoke("--write", ok=False)
        self.assertFalse(self.marker.exists())

    def test_refuses_linked_sources_markers_and_ancestor_directories(self):
        self.invoke("--write")
        original = self.marker.read_bytes()
        for path in (self.marker, self.manifest, self.guard, self.ext, self.root):
            with self.subTest(path=path):
                moved = path.rename(self.base / "moved")
                path.symlink_to(moved)
                try:
                    self.invoke("--check", self.ext, ok=False)
                    self.invoke("--write", self.ext, ok=False)
                    self.assertEqual(self.marker.read_bytes(), original)
                finally:
                    path.unlink()
                    moved.rename(path)
        os.link(self.marker, self.base / "linked")
        self.invoke("--write", ok=False)
        self.assertEqual(self.marker.read_bytes(), original)

    def test_refuses_unsafe_modes_and_special_files(self):
        for path in (self.ext, self.guard):
            mode = stat.S_IMODE(path.stat().st_mode)
            for flag in (0o002, 0o020):
                path.chmod(mode | flag)
                self.invoke("--write", ok=False)
            path.chmod(mode)
        os.mkfifo(self.marker, mode=0o600)
        self.invoke("--write", ok=False)
        self.assertTrue(self.marker.is_fifo())

    def test_flush_before_replace_and_sync_directory_after(self):
        events = []
        sync, replace = os.fsync, os.replace

        def record_sync(fd):
            events.append("directory" if stat.S_ISDIR(os.fstat(fd).st_mode) else "file")
            sync(fd)

        def record_replace(src, dst, **kwargs):
            self.assertEqual(kwargs["src_dir_fd"], kwargs["dst_dir_fd"])
            self.assertEqual(dst, "release.json")
            events.append("replace")
            replace(src, dst, **kwargs)

        with patch.object(os, "fsync", record_sync), patch.object(os, "replace", record_replace):
            self.invoke("--write")
        self.assertEqual(events, ["file", "replace", "directory"])

    def test_interrupted_write_keeps_previous_marker_and_cleans_temporary(self):
        self.invoke("--write")
        original = self.marker.read_bytes()
        entries = set(self.ext.iterdir())
        self.guard.write_bytes(b"// new guard\n")
        for function in ("fsync", "replace"):
            with patch.object(os, function, side_effect=OSError("mock failure")):
                self.invoke("--write", ok=False)
            self.assertEqual(self.marker.read_bytes(), original)
            self.assertEqual(set(self.ext.iterdir()), entries)

    def test_change_during_write_aborts_publication(self):
        self.invoke("--write")
        original = self.marker.read_bytes()
        entries = set(self.ext.iterdir())
        self.write_manifest(version="0.4.1")
        with patch.object(os, "fsync", side_effect=lambda fd: self.guard.write_bytes(b"// changed\n")):
            self.invoke("--write", ok=False)
        self.assertEqual(self.marker.read_bytes(), original)
        self.assertEqual(set(self.ext.iterdir()), entries)

    def test_replaced_temporary_file_cannot_become_marker(self):
        self.invoke("--write")
        original = self.marker.read_bytes()
        other = self.base / "different"
        other.write_bytes(b"unrelated")

        def replace_candidate(fd):
            temporary, = self.ext.glob(".release-*")
            temporary.unlink()
            temporary.symlink_to(other)

        with patch.object(os, "fsync", side_effect=replace_candidate):
            self.invoke("--write", ok=False)
        self.assertEqual(other.read_bytes(), b"unrelated")
        self.assertFalse(self.marker.is_symlink())
        self.assertEqual(self.marker.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
