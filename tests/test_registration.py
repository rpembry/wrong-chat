"""Run the Linux registration tool against temporary files and a disposable HOME."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
from io import StringIO
import json
import os
from pathlib import Path
import runpy
import shutil
import stat
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
NAME = "io.github.rpembry.wrong_chat"


class RegistrationTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.home = self.base / "home"
        self.chrome = self.home / ".config" / "google-chrome"
        self.chrome.mkdir(parents=True, mode=0o700)
        self.hosts = self.chrome / "NativeMessagingHosts"
        self.target = self.hosts / (NAME + ".json")
        self.project = self.base / "checkout with spaces"
        self.project.mkdir(mode=0o700)
        self.ext = self.project / "Wrong-Chat"
        self.local = self.project / "Wrong-Chat-Local"
        self.script = self.local / "register.py"
        for folder, names in (
            (self.ext, ("manifest.json", "background.js", "guard.js", "release.json")),
            (self.local, ("host.py", "prompt.json", "register.py")),
        ):
            folder.mkdir(mode=0o700)
            for name in names:
                dest = folder / name
                shutil.copyfile(ROOT / folder.name / name, dest)
                dest.chmod(0o700 if name.endswith(".py") else 0o600)

    def invoke(self, *args, ok=True):
        env = {"HOME": str(self.home), "XDG_CONFIG_HOME": str(self.home / ".config")}
        with patch.dict(os.environ, env, clear=True), \
                patch.object(sys, "argv", [str(self.script), *args]), \
                patch("socket.socket") as socket, \
                redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
            self.assertEqual(Path.home(), self.home)
            code = 0
            try:
                runpy.run_path(str(self.script), run_name="__main__")
            except SystemExit as exit_status:
                code = exit_status.code
            socket.assert_not_called()
        self.assertEqual(code in (0, None), ok, (args, code, out.getvalue(), err.getvalue()))
        return out.getvalue()

    def test_check_is_read_only_and_invalid_actions_refused(self):
        self.assertEqual(self.invoke(), self.invoke("--check"))
        self.invoke("--register", "--check", ok=False)
        self.invoke("--unknown", ok=False)
        self.invoke("--unregister", ok=False)
        self.assertFalse(self.hosts.exists())

    def test_one_origin_registration_and_removal(self):
        before = self.invoke("--check")
        self.invoke("--register")
        self.assertEqual([self.target], list(self.hosts.iterdir()))
        self.assertEqual(stat.S_IMODE(self.hosts.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o600)
        raw_id = hashlib.sha256(os.fsencode(self.ext)).digest()[:16].hex()
        extension_id = raw_id.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))
        self.assertIn(extension_id, before)
        self.assertEqual(json.loads(self.target.read_bytes()), {
            "name": NAME, "description": "Local group checks for Wrong Chat",
            "path": str(self.local / "host.py"), "type": "stdio",
            "allowed_origins": ["chrome-extension://" + extension_id + "/"],
        })
        self.assertIn(NAME, (self.ext / "background.js").read_text(encoding="utf-8"))
        self.assertNotEqual(before, self.invoke("--check"))
        sibling = self.hosts / "another.json"
        sibling.write_bytes(b"{}")
        original = self.target.stat()
        self.invoke("--register")
        self.assertEqual(original.st_ino, self.target.stat().st_ino)
        self.assertEqual(original.st_mtime_ns, self.target.stat().st_mtime_ns)
        self.invoke("--unregister")
        self.assertFalse(self.target.exists())
        self.assertEqual(sibling.read_bytes(), b"{}")
        self.assertEqual(before, self.invoke("--check"))

    def test_existing_registration_is_never_overwritten_or_removed(self):
        self.invoke("--register")
        document = json.loads(self.target.read_bytes())
        document["allowed_origins"].append("chrome-extension://" + "b" * 32 + "/")
        existing = json.dumps(document).encode()
        self.target.write_bytes(existing)
        for option in ("--register", "--unregister"):
            self.invoke(option, ok=False)
            self.assertEqual(self.target.read_bytes(), existing)

    def test_no_browser_configuration_created(self):
        self.chrome.rmdir()
        self.invoke("--register", ok=False)
        self.assertFalse(self.chrome.exists())

    def test_manifest_must_match(self):
        manifest = self.ext / "manifest.json"
        original = json.loads(manifest.read_bytes())
        for change in ({"key": "placeholder"}, {"version": "0.0.0"},
                       {"permissions": ["nativeMessaging", "tabs"]}, {"permissions": []},
                       {"host_permissions": ["<all_urls>"]}):
            with self.subTest(change=change):
                manifest.write_bytes(json.dumps({**original, **change}).encode())
                self.invoke("--register", ok=False)
                self.assertFalse(self.target.exists())

    def test_unexpected_extension_file(self):
        (self.ext / "extra.js").write_bytes(b"")
        self.invoke("--register", ok=False)
        self.assertFalse(self.target.exists())

    def test_missing_prompt_or_non_executable_host(self):
        host = self.local / "host.py"
        host.chmod(0o600)
        self.invoke("--register", ok=False)
        host.chmod(0o700)
        (self.local / "prompt.json").unlink()
        self.invoke("--register", ok=False)
        self.assertFalse(self.target.exists())

    def test_group_or_world_writable_source_refused(self):
        for path in (self.ext, self.local, self.ext / "guard.js", self.local / "host.py"):
            original = stat.S_IMODE(path.stat().st_mode)
            for flag in (0o002, 0o020):
                with self.subTest(path=path, flag=flag):
                    path.chmod(original | flag)
                    self.invoke("--register", ok=False)
                    self.assertFalse(self.target.exists())
            path.chmod(original)

    def test_symlinked_source_refused(self):
        for path in (self.script, self.ext, self.local, self.local / "host.py", self.ext / "guard.js"):
            with self.subTest(path=path):
                moved = path.rename(self.base / "elsewhere")
                path.symlink_to(moved)
                try:
                    self.invoke("--register", ok=False)
                    self.assertFalse(self.target.exists())
                finally:
                    path.unlink()
                    moved.rename(path)

    def test_symlinked_registration_path_refused(self):
        self.invoke("--register")
        original = self.target.read_bytes()
        for path in (self.home / ".config", self.chrome, self.hosts, self.target):
            with self.subTest(path=path):
                moved = path.rename(self.base / "elsewhere")
                path.symlink_to(moved)
                try:
                    self.invoke("--unregister", ok=False)
                    self.assertTrue(path.is_symlink())
                    self.assertEqual(self.target.read_bytes(), original)
                    self.invoke("--register", ok=False)
                    self.assertEqual(self.target.read_bytes(), original)
                finally:
                    path.unlink()
                    moved.rename(path)


if __name__ == "__main__":
    unittest.main()
