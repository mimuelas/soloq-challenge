"""Tests for scripts/pickem_codes.py, writing only to a temporary folder."""
from __future__ import annotations

import hashlib
import re
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import pickem_codes  # noqa: E402


class PickemCodesTest(unittest.TestCase):
    def test_labels(self):
        labels = pickem_codes.labels()
        self.assertEqual(len(labels), 12)
        self.assertEqual(labels[:6], ["Teno", "Pini", "Hector", "Ausini", "Miguelo", "Tostini"])
        self.assertEqual(labels[6:], [f"Invitado {i}" for i in range(1, 7)])

    def test_code_format(self):
        code = pickem_codes.new_code()
        self.assertRegex(code, r"^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$")

    def test_normalize_and_hash(self):
        self.assertEqual(pickem_codes.normalize(" ab cd-2345 "), "ABCD2345")
        expected = hashlib.sha256(b"salt" + b"ABCD2345").hexdigest()
        self.assertEqual(pickem_codes.code_hash("salt", "abcd-2345"), expected)

    def test_writes_files_without_codes_in_sql(self):
        with tempfile.TemporaryDirectory() as tmp:
            codes_file, sql_file = Path(tmp) / "codes.txt", Path(tmp) / "voters.sql"
            self.assertEqual(pickem_codes.main(["--codes", str(codes_file), "--sql", str(sql_file)]), 0)
            lines = codes_file.read_text(encoding="utf-8").splitlines()
            sql = sql_file.read_text(encoding="utf-8")
            # refuses to overwrite without --force
            self.assertEqual(pickem_codes.main(["--codes", str(codes_file), "--sql", str(sql_file)]), 2)
        self.assertEqual(len(lines), 12)
        pairs = [line.split("\t") for line in lines]
        codes = [code for _, code in pairs]
        self.assertEqual(len(set(codes)), 12)
        for code in codes:
            self.assertNotIn(code, sql)
            self.assertNotIn(pickem_codes.normalize(code), sql)
        rows = re.findall(r"\('([^']+)', '([0-9a-f]{32})', '([0-9a-f]{64})'\)", sql)
        self.assertEqual(len(rows), 12)
        by_label = dict(pairs)
        for label, salt, digest in rows:
            self.assertEqual(digest, pickem_codes.code_hash(salt, by_label[label]))
        self.assertIn("on conflict (label) do update", sql)

    def test_refuses_paths_inside_repo(self):
        inside = pickem_codes.ROOT / "codes-should-not-exist.txt"
        with tempfile.TemporaryDirectory() as tmp:
            rc = pickem_codes.main(["--codes", str(inside), "--sql", str(Path(tmp) / "v.sql")])
        self.assertEqual(rc, 2)
        self.assertFalse(inside.exists())


if __name__ == "__main__":
    unittest.main()
