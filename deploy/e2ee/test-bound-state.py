"""Regression tests for repeatability and restoration of the disposable pilot registration."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest

prepare = runpy.run_path(str(Path(__file__).with_name("prepare-bound-state.py")))["prepare"]


class RegistrationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        prepare(self.root)
        self.token = self.root / "bound/as-token"
        self.record = self.root / "bound/application-service.json"

    def test_existing_registration_is_reused_without_rotation(self):
        first = self.token.read_bytes(), self.record.read_bytes()
        prepare(self.root)
        self.assertEqual(first, (self.token.read_bytes(), self.record.read_bytes()))

    def test_partial_restore_fails_without_rewriting(self):
        self.token.write_text("a" * 64)
        original = self.record.read_bytes()
        with self.assertRaisesRegex(SystemExit, "same backup"):
            prepare(self.root)
        self.assertEqual("a" * 64, self.token.read_text())
        self.assertEqual(original, self.record.read_bytes())

        self.token.unlink()
        with self.assertRaisesRegex(SystemExit, "same backup"):
            prepare(self.root)
        self.assertFalse(self.token.exists())
        self.assertEqual(original, self.record.read_bytes())

    def test_unexpected_record_is_not_used(self):
        raw = json.loads(self.record.read_text())
        for fields in ({"url": "https://example.invalid"}, {"rate_limited": False},
                       {"namespaces": {}}, {"hs_token": raw["as_token"]},
                       {"hs_token": ""}, {"as_token": None}):
            with self.subTest(field=next(iter(fields))):
                self.record.write_text(json.dumps({**raw, **fields}))
                with self.assertRaisesRegex(SystemExit, "same backup"):
                    prepare(self.root)

    def test_unreadable_json_and_overlong_files_do_not_leak_into_error(self):
        for contents in ("bad private JSON", "x" * 8193, "[]"):
            self.record.write_text(contents)
            with self.assertRaises(SystemExit) as caught:
                prepare(self.root)
            self.assertNotIn(contents, str(caught.exception))

    def test_world_readable_existing_file_is_rejected(self):
        self.token.chmod(0o644)
        with self.assertRaisesRegex(SystemExit, "permissions"):
            prepare(self.root)


if __name__ == "__main__":
    unittest.main()
