"""Tests for scripts/export_picks.py with a simulated pickem_reveal() response (no network)."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import export_picks  # noqa: E402

PLAYERS = [{"key": f"p{i}#euw", "name": f"P{i}"} for i in range(1, 7)]
DUELS = [{"id": "d1", "a": "p1#euw", "b": "p2#euw", "metric": "lp", "label": "Más LP"}]


def reveal(**bet_overrides) -> dict:
    bet = {
        "label": "Teno",
        "ranking": [p["key"] for p in PLAYERS],
        "last": "p6#euw",
        "duels": {"d1": "p2#euw"},
        "votedAt": "2026-12-10T20:00:00+00:00",
    }
    bet.update(bet_overrides)
    return {"closesAt": "2026-12-11T22:59:59+00:00", "players": PLAYERS, "duels": DUELS, "bets": [bet]}


class ExportPicksTest(unittest.TestCase):
    def run_export(self, payload: dict, key: str = "sb_publishable_test"):
        calls = []

        def fake_fetch(url, headers, body):
            calls.append((url, headers, body))
            return json.dumps(payload).encode("utf-8")

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "data" / "picks.json"
            picks = export_picks.export("https://abc.supabase.co/", key, out, fetch=fake_fetch)
            written = json.loads(out.read_text(encoding="utf-8"))
        return picks, written, calls

    def test_writes_picks_file(self):
        picks, written, calls = self.run_export(reveal())
        self.assertEqual(written, picks)
        self.assertEqual(written["schema"], export_picks.SCHEMA)
        self.assertEqual(written["bets"][0]["label"], "Teno")
        self.assertEqual(len(written["players"]), 6)
        url, headers, body = calls[0]
        self.assertEqual(url, "https://abc.supabase.co/rest/v1/rpc/pickem_reveal")
        self.assertEqual(headers["apikey"], "sb_publishable_test")
        self.assertNotIn("Authorization", headers)
        self.assertEqual(body, b"{}")

    def test_legacy_jwt_key_also_sent_as_bearer(self):
        _, _, calls = self.run_export(reveal(), key="eyJhbGciOi.test.sig")
        self.assertEqual(calls[0][1]["Authorization"], "Bearer eyJhbGciOi.test.sig")

    def test_rejects_incomplete_ranking(self):
        with self.assertRaises(ValueError):
            self.run_export(reveal(ranking=["p1#euw", "p2#euw"]))

    def test_rejects_unknown_last_and_bad_duels(self):
        with self.assertRaises(ValueError):
            self.run_export(reveal(last="nobody#euw"))
        with self.assertRaises(ValueError):
            self.run_export(reveal(duels={}))

    def test_rejects_error_shape(self):
        with self.assertRaises(ValueError):
            export_picks.validate({"message": "pickem_not_closed"})

    def test_main_requires_url_and_key(self):
        self.assertEqual(export_picks.main(["--url", "", "--key", ""]), 2)


if __name__ == "__main__":
    unittest.main()
