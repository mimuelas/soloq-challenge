"""Tests for scripts/soloq/clips.py (no network): Google Form CSV -> clips.json."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from soloq import clips  # noqa: E402

PLAYERS = [{"key": "sportmild#3294", "name": "Teno"}, {"key": "bodyunity#5693", "name": "Pini"},
           {"key": "colorgina#1270", "name": "Tostini"}]
HEAD = "Marca temporal,Enlace del clip,¿Quién sale en el clip?,Título o frase de beef,¿Quién lo sube?\n"


class PlatformTest(unittest.TestCase):
    def test_known_platforms(self):
        for url, want in [
            ("https://www.youtube.com/watch?v=abc", "youtube"), ("https://youtu.be/abc", "youtube"),
            ("https://medal.tv/games/league-of-legends/clips/xyz/abc", "medal"),
            ("https://clips.twitch.tv/Slug", "twitch"), ("https://www.twitch.tv/teno/clip/Slug", "twitch"),
            ("https://www.tiktok.com/@a/video/123", "tiktok"), ("https://streamable.com/abc", "streamable"),
        ]:
            self.assertEqual(clips.platform_of(url), want, url)

    def test_rejects_other_links(self):
        for url in ["https://evil.example/x", "javascript:alert(1)", "ftp://youtube.com/x", "youtube.com/watch?v=a",
                    "https://youtube.com.evil.example/x", "", None]:
            self.assertIsNone(clips.platform_of(url), url)


class ParseTest(unittest.TestCase):
    def test_rows_to_clips_newest_first(self):
        text = HEAD + (
            '09/12/2026 17:05:00,https://youtu.be/abc,"Teno, Tostini",Mira esto,Pini\n'
            '10/12/2026 9:00:00,https://medal.tv/clip/1/x,Pini,,Hector\n')
        got, warnings = clips.parse_csv(text, PLAYERS)
        self.assertEqual(warnings, [])
        self.assertEqual([c["platform"] for c in got], ["medal", "youtube"])
        self.assertEqual(got[1]["players"], ["sportmild#3294", "colorgina#1270"])
        self.assertEqual(got[1]["title"], "Mira esto")
        self.assertEqual(got[1]["by"], "Pini")
        self.assertEqual(got[1]["at"], "2026-12-09T16:05:00Z")  # winter: Spain is UTC+1

    def test_summer_time(self):
        self.assertEqual(clips.parse_time("01/07/2026 12:00:00"), "2026-07-01T10:00:00Z")
        self.assertIsNone(clips.parse_time("ayer"))

    def test_drops_bad_links_hidden_rows_and_repeats(self):
        text = "Marca temporal,Enlace del clip,¿Quién sale?,Título,¿Quién lo sube?,Oculto\n" + (
            "09/12/2026 17:05:00,https://evil.example/x,Teno,,Pini,\n"
            "09/12/2026 17:06:00,https://youtu.be/a,Teno,,Pini,x\n"
            "09/12/2026 17:07:00,https://youtu.be/b,Desconocido,,Pini,\n"
            "09/12/2026 17:08:00,https://youtu.be/b,Teno,,Pini,\n"
            ",,,,,\n")
        got, warnings = clips.parse_csv(text, PLAYERS)
        self.assertEqual([c["url"] for c in got], ["https://youtu.be/b"])
        self.assertEqual(got[0]["players"], [])  # unknown name dropped, the first copy wins
        self.assertEqual(len(warnings), 1)

    def test_long_text_is_cut(self):
        got, _ = clips.parse_csv(HEAD + f'09/12/2026 17:05:00,https://youtu.be/a,Teno,{"x" * 300},{"y" * 90}\n', PLAYERS)
        self.assertEqual(len(got[0]["title"]), clips.MAX_TITLE)
        self.assertEqual(len(got[0]["by"]), clips.MAX_BY)

    def test_no_link_column(self):
        self.assertEqual(clips.parse_csv("a,b\n1,2\n", PLAYERS)[0], [])


class RunTest(unittest.TestCase):
    def test_writes_only_when_it_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = {"clipsCsv": "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv"}
            fetch = lambda url: HEAD + "09/12/2026 17:05:00,https://youtu.be/abc,Teno,Hola,Pini\n"
            first = clips.run(cfg, PLAYERS, Path(tmp), fetch)
            self.assertEqual((first["files"], first["clips"]), (1, 1))
            self.assertEqual(json.loads((Path(tmp) / "clips.json").read_text(encoding="utf-8"))["clips"][0]["title"], "Hola")
            self.assertEqual(clips.run(cfg, PLAYERS, Path(tmp), fetch)["files"], 0)

    def test_without_config_or_with_a_foreign_url(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(clips.run({}, PLAYERS, Path(tmp))["clips"], None)
            res = clips.run({"clipsCsv": "https://evil.example/x.csv"}, PLAYERS, Path(tmp), lambda u: "")
            self.assertEqual(res["files"], 0)
            self.assertTrue(res["warnings"])


if __name__ == "__main__":
    unittest.main()
