"""Unit tests for the collector entry point (scripts/update.py)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import update  # noqa: E402


def make_match(puuid: str = "p1", **overrides) -> dict:
    participant = {
        "puuid": puuid,
        "championName": "Ahri",
        "teamPosition": "MIDDLE",
        "win": True,
        "gameEndedInEarlySurrender": False,
        "kills": 7,
        "deaths": 2,
        "assists": 9,
        "totalMinionsKilled": 180,
        "neutralMinionsKilled": 12,
        "visionScore": 21,
        "totalDamageDealtToChampions": 23456,
        "goldEarned": 12345,
        "largestMultiKill": 2,
        "pentaKills": 0,
        "teamId": 100,
    }
    participant.update(overrides)
    return {
        "metadata": {"matchId": "EUW1_1"},
        "info": {
            "gameDuration": 1800,
            "gameEndTimestamp": 1_800_000_000_000,
            "participants": [participant, {"puuid": "other", "teamId": 200}],
        },
    }


class ParseRankTest(unittest.TestCase):
    def test_spanish_tier_with_roman_division(self):
        self.assertEqual(update.parse_rank("ORO IV 20"), {"tier": "GOLD", "division": "IV", "lp": 20})

    def test_english_tier_with_numeric_division_and_lp_suffix(self):
        self.assertEqual(update.parse_rank("Gold 4 20 LP"), {"tier": "GOLD", "division": "IV", "lp": 20})

    def test_master_has_no_division(self):
        self.assertEqual(update.parse_rank("Master 150"), {"tier": "MASTER", "division": "I", "lp": 150})

    def test_empty_is_none(self):
        self.assertIsNone(update.parse_rank(""))
        self.assertIsNone(update.parse_rank(None))

    def test_unknown_tier_raises(self):
        with self.assertRaises(ValueError):
            update.parse_rank("Madera II 10")

    def test_missing_division_raises(self):
        with self.assertRaises(ValueError):
            update.parse_rank("Plata")


class CleanTextTest(unittest.TestCase):
    def test_strips_invisible_direction_marks(self):
        self.assertEqual(update.clean_text("⁦SportMild#3294⁩ "), "SportMild#3294")


class SummarizeMatchTest(unittest.TestCase):
    def test_summary_fields(self):
        summary = update.summarize_match(make_match(), "p1")
        self.assertEqual(summary["id"], "EUW1_1")
        self.assertEqual(summary["end"], 1_800_000_000_000)
        self.assertEqual(summary["duration"], 1800)
        self.assertEqual(summary["champion"], "Ahri")
        self.assertEqual(summary["position"], "MIDDLE")
        self.assertTrue(summary["win"])
        self.assertFalse(summary["remake"])
        self.assertEqual((summary["kills"], summary["deaths"], summary["assists"]), (7, 2, 9))
        self.assertEqual(summary["cs"], 192)
        self.assertEqual(summary["team"], 100)

    def test_unknown_player_is_none(self):
        self.assertIsNone(update.summarize_match(make_match(), "nobody"))

    def test_duration_in_milliseconds_is_converted(self):
        match = make_match()
        match["info"]["gameDuration"] = 1_800_000
        self.assertEqual(update.summarize_match(match, "p1")["duration"], 1800)


class ChallengeMatchIdsTest(unittest.TestCase):
    def test_newest_first_without_repeats(self):
        players = [
            {"matches": [{"id": "EUW1_1", "end": 100}, {"id": "EUW1_3", "end": 300}]},
            {"matches": [{"id": "EUW1_3", "end": 300}, {"id": "EUW1_2", "end": 200}]},
        ]
        self.assertEqual(update.challenge_match_ids(players), ["EUW1_3", "EUW1_2", "EUW1_1"])


class BuildPlayersTest(unittest.TestCase):
    def test_keeps_previous_data_by_key(self):
        config = {"players": [{"name": "Teno", "riotId": "⁦SportMild#3294⁩"}]}
        previous = {"players": [{"key": "sportmild#3294", "matches": [{"id": "EUW1_1"}], "level": 30}]}
        [player] = update.build_players(config, previous)
        self.assertEqual(player["key"], "sportmild#3294")
        self.assertEqual(player["matches"], [{"id": "EUW1_1"}])
        self.assertEqual(player["level"], 30)
        self.assertIsNone(player["error"])


class ClientReexportTest(unittest.TestCase):
    def test_update_still_exposes_the_client(self):
        from soloq import riot
        self.assertIs(update.RiotClient, riot.RiotClient)
        self.assertIs(update.KeyProblem, riot.KeyProblem)


if __name__ == "__main__":
    unittest.main()
