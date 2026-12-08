"""Tests for scripts/soloq/score.py: shares, role weights, stability, MVP / ACE and remakes. No network."""
from __future__ import annotations

import copy
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from soloq import derive, score  # noqa: E402
from test_derive import NORMAL, REMAKE, make_match, make_timeline, real  # noqa: E402


def scores(match, timeline=None) -> dict:
    derived = derive.derive_match(match, timeline)
    return derived, {p["participantId"]: p["score"] for p in derived["participants"]}


class ShareTest(unittest.TestCase):
    def test_beaten_share(self):
        self.assertEqual(score.beaten_share(10, [1, 2, 3]), 1.0)
        self.assertEqual(score.beaten_share(1, [1, 2, 3]), 1 / 6)  # one tie counts half
        self.assertIsNone(score.beaten_share(None, [1, 2]))
        self.assertEqual(score.beaten_share(5, [None, 4]), 1.0)  # players without data are left out

    def test_role_weights_add_one(self):
        for role, weights in score.ROLE_WEIGHTS.items():
            self.assertAlmostEqual(sum(weights.values()), 1.0, msg=role)
            self.assertTrue(set(weights) <= set(score.METRICS), role)
        self.assertAlmostEqual(sum(score.DEFAULT_WEIGHTS.values()), 1.0)


class ScoreTest(unittest.TestCase):
    def test_equal_players_score_by_result_only(self):
        _, s = scores(make_match(blue_win=True))
        # Everybody ties everywhere: performance 0.5 -> 10 * 0.85 * 0.5 = 4.25 (half rounds up), +1.5 if won.
        self.assertEqual({s[pid] for pid in range(1, 6)}, {5.8})
        self.assertEqual({s[pid] for pid in range(6, 11)}, {4.3})

    def test_best_at_everything_and_won_gets_ten(self):
        big = {"kills": 20, "deaths": 0, "assists": 10, "totalMinionsKilled": 300, "goldEarned": 20000,
               "totalDamageDealtToChampions": 50000, "totalDamageTaken": 40000, "visionScore": 80,
               "turretTakedowns": 6, "totalHealsOnTeammates": 5000, "timeCCingOthers": 60}
        tiny = {"kills": 0, "deaths": 15, "assists": 0, "totalMinionsKilled": 10, "goldEarned": 3000,
                "totalDamageDealtToChampions": 1000, "totalDamageTaken": 1000, "damageSelfMitigated": 0,
                "visionScore": 1, "turretTakedowns": 0, "damageDealtToBuildings": 0, "timeCCingOthers": 0}
        tl = make_timeline(gold={1: lambda m: 500 + 900 * m, 6: lambda m: 500 + 100 * m})
        derived, s = scores(make_match(overrides={1: big, 6: tiny}), tl)
        self.assertEqual(s[1], 10.0)
        self.assertEqual(s[6], 0.0)
        self.assertEqual(derived["mvp"], 1)

    def test_mvp_best_of_winners_ace_best_of_losers(self):
        over = {3: {"kills": 12, "totalDamageDealtToChampions": 40000}, 9: {"kills": 10, "goldEarned": 15000},
                7: {"kills": 9}}
        derived, s = scores(make_match(blue_win=False, overrides=over), make_timeline())
        winners = {pid: s[pid] for pid in range(6, 11)}
        losers = {pid: s[pid] for pid in range(1, 6)}
        self.assertEqual(derived["mvp"], max(winners, key=lambda p: (winners[p], -p)))
        self.assertEqual(derived["ace"], max(losers, key=lambda p: (losers[p], -p)))
        self.assertEqual(derived["ace"], 3)
        self.assertIn(derived["mvp"], range(6, 11))

    def test_tie_for_mvp_goes_to_lowest_participant(self):
        derived, _ = scores(make_match(blue_win=True))
        self.assertEqual((derived["mvp"], derived["ace"]), (1, 6))

    def test_same_match_same_score(self):
        match, timeline = real(NORMAL, "match_normal", {})
        first = derive.derive_match(match, timeline)
        shuffled = copy.deepcopy(match)
        random.Random(7).shuffle(shuffled["participants"])
        again = derive.derive_match(shuffled, copy.deepcopy(timeline))
        by = lambda d: {p["participantId"]: (p["score"], p["scoreParts"]) for p in d["participants"]}  # noqa: E731
        self.assertEqual(by(first), by(again))
        self.assertEqual((first["mvp"], first["ace"]), (again["mvp"], again["ace"]))

    def test_real_match_scores_in_range_with_mvp_on_winners(self):
        match, timeline = real(NORMAL, "match_normal", {})
        derived, s = scores(match, timeline)
        self.assertTrue(all(0 <= v <= 10 for v in s.values()))
        winners = {p["participantId"] for p in match["participants"] if p["win"]}
        self.assertIn(derived["mvp"], winners)
        self.assertNotIn(derived["ace"], winners)

    def test_lane_metric_left_out_without_timeline(self):
        derived, s = scores(make_match())
        parts = {p["participantId"]: p["scoreParts"] for p in derived["participants"]}
        self.assertNotIn("lane", parts[1])
        self.assertTrue(all(v is not None for v in s.values()))

    def test_remake_short_game_has_no_score(self):
        derived, s = scores(make_match(duration=180))
        self.assertTrue(derived["remake"])
        self.assertEqual(set(s.values()), {None})
        match, timeline = real(REMAKE, "match_remake", {})
        self.assertIsNone(derive.derive_match(match, timeline)["mvp"])

    def test_unknown_role_uses_equal_weights(self):
        self.assertIs(score.weights_for(""), score.DEFAULT_WEIGHTS)
        self.assertIs(score.weights_for("utility"), score.ROLE_WEIGHTS["UTILITY"])


if __name__ == "__main__":
    unittest.main()
