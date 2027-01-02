"""Exercise the two brand CLIs in disposable copies, without rendering assets."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BRAND = Path(__file__).resolve().parents[1]


class BrandXmlTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name) / "brand"
        shutil.copytree(BRAND, self.root)

    def run_script(self, name):
        # No renderer can run, even if a broken generator accepts the input.
        return subprocess.run(
            [sys.executable, self.root / "scripts" / name],
            env={**os.environ, "PATH": ""},
            check=False,
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_generator_refuses_a_document_type_before_writing(self):
        master = self.root / "master" / "encore-symbol.svg"
        master.write_bytes(b"<!DOCTYPE svg>\n" + master.read_bytes())
        output = self.root / "variants" / "black" / "encore-symbol.svg"
        output.write_text("unchanged", encoding="utf-8")
        result = self.run_script("generate-assets.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(output.read_text(encoding="utf-8"), "unchanged")

    def test_verifier_checks_both_formats_and_accepts_the_originals(self):
        original = self.run_script("verify-assets.py")
        self.assertEqual(original.returncode, 0, original.stderr)
        for suffix, tag in (("xml", "resources"), ("svg", "svg")):
            with self.subTest(suffix=suffix):
                sample = self.root / f"example.{suffix}"
                sample.write_text(f"<!DOCTYPE {tag}><{tag}/>", encoding="utf-8")
                try:
                    self.assertNotEqual(
                        self.run_script("verify-assets.py").returncode, 0
                    )
                finally:
                    sample.unlink()


if __name__ == "__main__":
    unittest.main()
