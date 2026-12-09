"""Tests for scripts/import_picks.py (no network): texts pasted from WhatsApp -> picks.json."""
from __future__ import annotations

import base64
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import import_picks  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CONFIG = json.loads((ROOT / "docs" / "data" / "pickem.json").read_text(encoding="utf-8"))
NAMES = [p["name"] for p in CONFIG["players"]]
KEY = {p["name"]: p["key"] for p in CONFIG["players"]}
T0 = 1765400000  # 2025-12-10, well before the deadline


CAT_IDS = [c["id"] for c in CONFIG["categories"]]
CATS = ("Teno", "Ausini", "Tostini", "Pini", "Hector", "Miguelo", "Tostini", "Hector", "Teno")
SPICY_IDS = [c["id"] for c in CONFIG["spicy"]]
SPICY = ["Hector", "Tostini", "Pini", "Miguelo"][:len(SPICY_IDS)]


def encode(payload: dict, version: int) -> str:
    blob = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode().rstrip("=")
    return f"PICKEM:v{version}:{blob}:FIN"


def line(name="Lucía", ranking=None, last="Pini", cats=CATS, t=T0, **extra) -> str:
    payload = {"v": 2, "n": name, "r": ranking or NAMES, "l": last, "c": list(cats), "t": t, **extra}
    return encode(payload, 2)


def line_v1(name="Lucía", ranking=None, last="Pini", duels=("Teno", "Ausini", "Tostini"), t=T0) -> str:
    return encode({"v": 1, "n": name, "r": ranking or NAMES, "l": last, "d": list(duels), "t": t}, 1)


def message(name="Lucía", **kw) -> str:
    return f"Pickem del reto soloQ: apuesta de {name}\n1. Teno\nÚltimo: Pini\n{line(name, **kw)}"


# Text exactly as #/pickem copied it to the clipboard (Chrome on Windows, 08/12/2026), inside WhatsApp noise.
WEB_SAMPLE = (
    "[08/12/26, 21:55] Lucía: hola! ahí va mi apuesta\n"
    "[08/12/26, 21:55] Lucía: Pickem del reto soloQ: apuesta de Lucía Prueba\r\n1. Tostini\r\n2. Teno\r\n"
    "3. Ausini\r\n4. Miguelo\r\n5. Pini\r\n6. Hector\r\nÚltimo: Pini\r\nMás LP ganados en el reto: Teno\r\n"
    "Más partidas jugadas: Hector\r\nMejor KDA: Miguelo\r\n"
    "PICKEM:v1:eyJ2IjoxLCJuIjoiTHVjw61hIFBydWViYSIsInIiOlsiVG9zdGluaSIsIlRlbm8iLCJBdXNpbmkiLCJNaWd1ZWxvIiwiUGluaSIs"
    "IkhlY3RvciJdLCJsIjoiUGluaSIsImQiOlsiVGVubyIsIkhlY3RvciIsIk1pZ3VlbG8iXSwidCI6MTc5Njc2MzMzMX0:FIN\n"
    "[08/12/26, 21:56] Lucía: suerte 🍀\n"
)


class ExtractTest(unittest.TestCase):
    def test_text_generated_by_the_page(self):
        bets, warnings, errors = import_picks.parse_texts([WEB_SAMPLE], CONFIG)
        self.assertEqual((warnings, errors), ([], []))
        self.assertEqual(bets, [{
            "label": "Lucía Prueba",
            "ranking": [KEY[n] for n in ("Tostini", "Teno", "Ausini", "Miguelo", "Pini", "Hector")],
            "version": 1,
            "ranking": [KEY[n] for n in ("Tostini", "Teno", "Ausini", "Miguelo", "Pini", "Hector")],
            "last": KEY["Pini"],
            "votedAt": "2026-12-08T20:55:31Z",
        }])

    def test_v2_bet_without_spicy_part_still_valid(self):
        bets, _, errors = import_picks.parse_texts([line()], CONFIG)
        self.assertEqual(errors, [])
        self.assertNotIn("spicy", bets[0])

    def test_spicy_part(self):
        x = {"s": SPICY, "j": "kda", "w": "PLATINUM", "o": "Tostini"}
        bets, _, errors = import_picks.parse_texts([line(f="te saco 2000 LP", x=x)], CONFIG)
        self.assertEqual(errors, [])
        bet = bets[0]
        self.assertEqual(bet["spicy"], {c: KEY[n] for c, n in zip(SPICY_IDS, SPICY)})
        self.assertEqual((bet["joker"], bet["tier"], bet["quoteTo"]), ("kda", "PLATINUM", KEY["Tostini"]))

    def test_spicy_target_dropped_without_quote(self):
        x = {"s": SPICY, "j": SPICY_IDS[0], "w": "GOLD", "o": "Tostini"}
        bets, _, errors = import_picks.parse_texts([line(x=x)], CONFIG)
        self.assertEqual(errors, [])
        self.assertNotIn("quoteTo", bets[0])

    def test_spicy_errors(self):
        bad = [
            {"s": SPICY[:-1], "j": "kda", "w": "GOLD"},
            {"s": SPICY, "j": "nope", "w": "GOLD"},
            {"s": SPICY, "j": "kda", "w": "IRON"},
            {"s": ["Nadie"] + SPICY[1:], "j": "kda", "w": "GOLD"},
            {"s": SPICY, "j": "kda", "w": "GOLD", "o": "Nadie"},
            "x",
        ]
        for x in bad:
            _, _, errors = import_picks.parse_texts([line(f="hola", x=x)], CONFIG)
            self.assertEqual(len(errors), 1, x)

    def test_picks_carry_spicy_config(self):
        self.assertEqual(import_picks.build_picks(CONFIG, [])["spicy"], CONFIG["spicy"])

    def test_v1_bet_keeps_order_and_last_and_is_replaced_by_a_newer_v2(self):
        bets, warnings, errors = import_picks.parse_texts([line_v1("Dani", last="Teno"), line("Dani", t=T0 + 60)], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(len(bets), 1)
        self.assertEqual(bets[0]["version"], 2)
        self.assertEqual(bets[0]["last"], KEY["Pini"])
        self.assertIn("more than one bet", warnings[0])

    def test_v1_duels_are_not_checked(self):
        bets, _, errors = import_picks.parse_texts([line_v1("Dani", duels=("Pablo",))], CONFIG)
        self.assertEqual(errors, [])
        self.assertNotIn("categories", bets[0])

    def test_quote_is_cleaned_and_cut(self):
        bets, _, errors = import_picks.parse_texts([line("Pini", f="  Tosta último\n y le saco " + "x" * 100)], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(len(bets[0]["quote"]), import_picks.MAX_QUOTE)
        self.assertTrue(bets[0]["quote"].startswith("Tosta último y le saco xx"))
        bets, _, _ = import_picks.parse_texts([line("Pini", f="   ")], CONFIG)
        self.assertNotIn("quote", bets[0])

    def test_finds_lines_inside_whatsapp_noise(self):
        chat = (
            "[10/12/26, 21:03] Lucía: buenas, ahí va\n"
            f"[10/12/26, 21:03] Lucía: {message('Lucía')}\n"
            "[10/12/26, 21:04] Lucía: 😂 a ver si acierto algo\n"
            f"[11/12/26, 09:12] Dani: {message('Dani', last='Teno')}\n"
        )
        bets, warnings, errors = import_picks.parse_texts([chat], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(warnings, [])
        self.assertEqual([b["label"] for b in bets], ["Lucía", "Dani"])
        self.assertEqual(bets[0]["ranking"], [KEY[n] for n in NAMES])
        self.assertEqual(bets[0]["last"], KEY["Pini"])
        self.assertEqual(bets[1]["last"], KEY["Teno"])
        self.assertEqual(bets[0]["categories"], {cid: KEY[n] for cid, n in zip(CAT_IDS, CATS)})
        self.assertEqual(bets[0]["version"], 2)
        self.assertEqual(bets[0]["votedAt"], "2025-12-10T20:53:20Z")

    def test_survives_breaks_and_spaces_inside_the_code(self):
        raw = line("Dani")
        cut = raw[:30] + "\n" + raw[30:60] + "  " + raw[60:]
        bets, _, errors = import_picks.parse_texts([f"mira:\n{cut}\nok"], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(bets[0]["label"], "Dani")

    def test_line_without_end_marker(self):
        raw = line("Dani")[: -len(":FIN")]
        bets, _, errors = import_picks.parse_texts([raw + " gracias"], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(len(bets), 1)


class ValidationTest(unittest.TestCase):
    def check_invalid(self, text, needle):
        bets, _, errors = import_picks.parse_texts([text], CONFIG)
        self.assertEqual(bets, [])
        self.assertEqual(len(errors), 1, errors)
        self.assertIn(needle, errors[0])

    def test_repeated_player(self):
        self.check_invalid(line(ranking=["Teno", "Teno", "Hector", "Ausini", "Miguelo", "Tostini"]), "exactly once")

    def test_wrong_name_case(self):
        self.check_invalid(line(ranking=["teno"] + NAMES[1:]), "exactly once")

    def test_unknown_last(self):
        self.check_invalid(line(last="Pablo"), "last place")

    def test_unknown_player_in_a_category(self):
        self.check_invalid(line(cats=("Pablo",) + CATS[1:]), "in the category lp")

    def test_missing_category(self):
        self.check_invalid(line(cats=CATS[:3]), "one pick per category")

    def test_cut_text(self):
        self.check_invalid(line()[:40] + ":FIN", "unreadable")

    def test_unknown_version(self):
        self.check_invalid(line().replace("PICKEM:v2:", "PICKEM:v9:"), "unsupported version")

    def test_wrong_types_are_invalid_not_a_crash(self):
        self.check_invalid(line(last=["Teno"]), "last place")
        self.check_invalid(line(cats=(["Teno"],) + CATS[1:]), "in the category lp")
        self.check_invalid(line(ranking=[1, 2, 3, 4, 5, 6]), "exactly once")

    def test_space_after_prefix_without_end_marker(self):
        raw = line("Dani")[: -len(":FIN")].replace("PICKEM:v2:", "PICKEM:v2: ")
        bets, _, errors = import_picks.parse_texts([raw], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(len(bets), 1)

    def test_no_lines(self):
        _, _, errors = import_picks.parse_texts(["hola, mañana te lo mando"], CONFIG)
        self.assertEqual(errors, ["no PICKEM line found"])

    def test_invalid_mixed_with_valid(self):
        bets, _, errors = import_picks.parse_texts([message("Dani") + "\n" + line("Mal", last="Nadie")], CONFIG)
        self.assertEqual([b["label"] for b in bets], ["Dani"])
        self.assertEqual(len(errors), 1)


class DuplicatesTest(unittest.TestCase):
    def test_latest_wins_with_warning(self):
        texts = [line("Teno", last="Pini", t=T0 + 50), line(" teno ", last="Hector", t=T0 + 10),
                 line("TENO", last="Miguelo", t=T0 + 100)]
        bets, warnings, errors = import_picks.parse_texts(["\n".join(texts)], CONFIG)
        self.assertEqual(errors, [])
        self.assertEqual(len(bets), 1)
        self.assertEqual(bets[0]["last"], KEY["Miguelo"])
        self.assertEqual(bets[0]["label"], "TENO")
        self.assertEqual(len(warnings), 2)

    def test_same_time_later_in_input_wins(self):
        bets, _, _ = import_picks.parse_texts([line("Dani", last="Pini"), line("Dani", last="Teno")], CONFIG)
        self.assertEqual(bets[0]["last"], KEY["Teno"])

    def test_late_bet_skipped_unless_allowed(self):
        late = int(datetime(2026, 12, 14, 9, 0, tzinfo=timezone.utc).timestamp())
        bets, warnings, _ = import_picks.parse_texts([line("Dani", t=late)], CONFIG)
        self.assertEqual(bets, [])
        self.assertIn("after the deadline", warnings[0])
        bets, _, _ = import_picks.parse_texts([line("Dani", t=late)], CONFIG, allow_late=True)
        self.assertEqual(len(bets), 1)


class MainTest(unittest.TestCase):
    AFTER = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)

    def run_main(self, text, *flags, now=AFTER):
        tmp = Path(self.tmp.name)
        src = tmp / "chat.txt"
        src.write_text(text, encoding="utf-8")
        err, out = io.StringIO(), io.StringIO()
        with redirect_stderr(err), redirect_stdout(out):
            code = import_picks.main([str(src), "--config", str(self.config), "--out", str(self.out), *flags], now=now)
        return code, out.getvalue(), err.getvalue()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.config = Path(self.tmp.name) / "pickem.json"
        self.config.write_text(json.dumps(CONFIG, ensure_ascii=False), encoding="utf-8")
        self.out = Path(self.tmp.name) / "picks.json"

    def tearDown(self):
        self.tmp.cleanup()

    def test_writes_picks_and_marks_revealed(self):
        code, out, _ = self.run_main(message("Lucía") + "\n" + message("Dani"))
        self.assertEqual(code, 0, out)
        picks = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(set(picks), {"schema", "closesAt", "players", "categories", "spicy", "bets"})
        self.assertEqual(picks["players"], CONFIG["players"])
        self.assertEqual(picks["categories"], CONFIG["categories"])
        self.assertEqual([b["label"] for b in picks["bets"]], ["Lucía", "Dani"])
        self.assertTrue(json.loads(self.config.read_text(encoding="utf-8"))["revealed"])

    def test_invalid_blocks_writing_unless_skipped(self):
        text = message("Dani") + "\n" + line("Mal", last="Nadie")
        code, _, err = self.run_main(text)
        self.assertEqual(code, 1)
        self.assertIn("invalid #2", err)
        self.assertFalse(self.out.exists())
        code, _, _ = self.run_main(text, "--skip-invalid")
        self.assertEqual(code, 0)
        self.assertEqual(len(json.loads(self.out.read_text(encoding="utf-8"))["bets"]), 1)

    def test_refuses_before_the_deadline(self):
        before = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
        code, _, err = self.run_main(message("Dani"), now=before)
        self.assertEqual(code, 1)
        self.assertIn("still open", err)
        self.assertFalse(self.out.exists())
        self.assertFalse(json.loads(self.config.read_text(encoding="utf-8")).get("revealed"))
        code, _, _ = self.run_main(message("Dani"), "--before-close", now=before)
        self.assertEqual(code, 0)

    def test_incremental_import_before_close(self):
        before = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
        code, _, _ = self.run_main(message("Lucía") + "\n" + message("Dani"), "--before-close", now=before)
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(self.config.read_text(encoding="utf-8"))["revealed"])
        # Second batch: a new voter, Dani changes the bet, and Lucía's text pasted again.
        code, out, err = self.run_main(
            "\n".join([message("Lucía"), message("Dani", last="Teno", t=T0 + 60), message("Pepe")]),
            "--before-close", now=before)
        self.assertEqual(code, 0, err)
        self.assertIn("2 bet(s) already", out)
        bets = json.loads(self.out.read_text(encoding="utf-8"))["bets"]
        self.assertEqual(sorted(b["label"] for b in bets), ["Dani", "Lucía", "Pepe"])
        self.assertEqual(next(b for b in bets if b["label"] == "Dani")["last"], KEY["Teno"])
        self.assertEqual(err.count("more than one bet"), 1, err)  # Dani only: Lucía's repeat is silent

    def test_older_text_does_not_replace_imported_bet(self):
        self.run_main(message("Dani", last="Teno", t=T0 + 60))
        code, _, err = self.run_main(message("Dani", last="Pini", t=T0))
        self.assertEqual(code, 0)
        self.assertIn("more than one bet", err)
        bets = json.loads(self.out.read_text(encoding="utf-8"))["bets"]
        self.assertEqual([b["last"] for b in bets], [KEY["Teno"]])

    def test_fresh_ignores_existing(self):
        self.run_main(message("Dani"))
        self.run_main(message("Lucía"), "--fresh")
        bets = json.loads(self.out.read_text(encoding="utf-8"))["bets"]
        self.assertEqual([b["label"] for b in bets], ["Lucía"])


if __name__ == "__main__":
    unittest.main()
