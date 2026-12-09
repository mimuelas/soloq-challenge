"""Tests for scripts/soloq/derive.py: real fixtures (trimmed through ingest) and hand-made matches. No network."""
from __future__ import annotations

import json
import re
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from soloq import derive, ingest, store  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
NORMAL, REMAKE = "EUW1_8070105059", "EUW1_8068968214"
ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
FIELDS = list(ingest.FRAME_FIELDS)


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))


def real(match_id: str, name: str, keys: dict):
    """Stored (trimmed) match and timeline of a fixture, challenge players marked by PUUID."""
    match = ingest.trim_match(fixture(name), keys, set(keys.values()))
    return match, ingest.trim_timeline(fixture(f"{name}_timeline"), match_id)


def make_match(match_id="EUW1_100", duration=1800, blue_win=True, start=1796650000000, overrides=None,
               keys=None):
    """Ten players, blue 1-5 and red 6-10 in role order. `overrides` = {participantId: {field: value}}."""
    parts = []
    for pid in range(1, 11):
        blue = pid <= 5
        part = {"riotId": f"P{pid}#T", "participantId": pid, "teamId": 100 if blue else 200,
                "teamPosition": ROLES[(pid - 1) % 5], "championName": f"Champ{pid}", "win": blue == blue_win,
                "kills": 2, "deaths": 2, "assists": 2, "totalMinionsKilled": 150, "neutralMinionsKilled": 0,
                "goldEarned": 10000, "totalDamageDealtToChampions": 15000, "totalDamageTaken": 15000,
                "damageSelfMitigated": 5000, "visionScore": 20, "turretTakedowns": 1, "damageDealtToBuildings": 2000,
                "totalHealsOnTeammates": 0, "totalDamageShieldedOnTeammates": 0, "timeCCingOthers": 10,
                "items": [0] * 7}
        if keys and pid in keys:
            part["key"] = keys[pid]
        part.update((overrides or {}).get(pid, {}))
        parts.append(part)
    return {"schema": store.MATCH_SCHEMA, "id": match_id, "queueId": 420, "start": start,
            "end": start + duration * 1000, "duration": duration, "remake": False,
            "teams": [{"teamId": 100, "win": blue_win}, {"teamId": 200, "win": not blue_win}],
            "participants": parts}


def make_timeline(match_id="EUW1_100", minutes=20, gold=None, cs=None, xp=None, pos=None, events=None):
    """One frame per minute. gold/cs/xp/pos: {participantId: fn(minute) -> value}; default the same for all."""
    frames = []
    for m in range(minutes + 1):
        row = []
        for pid in range(1, 11):
            x, y = (pos or {}).get(pid, lambda _m: (7000, 7000))(m)
            values = {"x": x, "y": y, "totalGold": (gold or {}).get(pid, lambda mm: 500 + 400 * mm)(m),
                      "currentGold": 0, "xp": (xp or {}).get(pid, lambda mm: 300 * mm)(m), "level": 1,
                      "minionsKilled": (cs or {}).get(pid, lambda mm: 8 * mm)(m), "jungleMinionsKilled": 0,
                      "damageToChampions": 0, "damageTaken": 0}
            row.append([values[f] for f in FIELDS])
        frames.append(row)
    return {"schema": store.TIMELINE_SCHEMA, "id": match_id, "frameInterval": 60000,
            "participantIds": list(range(1, 11)), "frameFields": FIELDS,
            "frameTimes": [m * 60_000 + 12 * m for m in range(minutes + 1)], "frames": frames,
            "events": events or [], "items": [], "skills": {}}


def by_pid(derived: dict) -> dict:
    return {p["participantId"]: p for p in derived["participants"]}


class RealFixturesTest(unittest.TestCase):
    def test_normal_match_lane_opponents_by_role(self):
        match, timeline = real(NORMAL, "match_normal", {"puuid-n6": "sportmild#3294"})
        d = by_pid(derive.derive_match(match, timeline))
        self.assertEqual((d[6]["opponentId"], d[6]["opponentBy"]), (1, "role"))  # SportMild TOP vs Gragas TOP
        self.assertEqual(d[1]["opponentId"], 6)
        self.assertEqual({p["opponentBy"] for p in d.values()}, {"role"})

    def test_normal_match_frames_only_where_they_exist(self):
        # The fixture timeline keeps frames 0-5, 9, 12 and 27 min: no frame within 30 s of 10:00 or 15:00.
        match, timeline = real(NORMAL, "match_normal", {})
        d = by_pid(derive.derive_match(match, timeline))
        self.assertIsNone(d[6]["at10"])
        self.assertIsNone(d[6]["at15"])
        self.assertIsNone(d[6]["teamGold15"])
        self.assertIsNotNone(d[6]["maxCsLead"])

    def test_normal_match_shares_and_kill_positions(self):
        match, timeline = real(NORMAL, "match_normal", {})
        d = by_pid(derive.derive_match(match, timeline))
        parts = {p["participantId"]: p for p in match["participants"]}
        red_kills = sum(parts[i]["kills"] for i in range(6, 11))
        self.assertAlmostEqual(d[6]["kp"], round((9 + 7) / red_kills, 3))
        self.assertAlmostEqual(sum(d[i]["damageShare"] for i in range(6, 11)), 1.0, places=2)
        kills_in_events = sum(1 for e in timeline["events"] if e["type"] == "CHAMPION_KILL" and e.get("killerId") == 6)
        self.assertEqual(len(d[6]["kills"]), kills_in_events)
        for x, y, t in d[6]["kills"] + d[6]["deaths"]:
            self.assertTrue(0 <= x <= 15000 and 0 <= y <= 15000 and 0 <= t <= match["duration"])

    def test_remake_has_no_score(self):
        match, timeline = real(REMAKE, "match_remake", {"puuid-r3": "noahscissors#6673"})
        derived = derive.derive_match(match, timeline)
        self.assertTrue(derived["remake"])
        self.assertIsNone(derived["mvp"])
        self.assertIsNone(derived["ace"])
        self.assertTrue(all(p["score"] is None for p in derived["participants"]))

    def test_no_puuid_in_output(self):
        match, timeline = real(NORMAL, "match_normal", {"puuid-n6": "sportmild#3294"})
        derived = derive.derive_match(match, timeline)
        stats = derive.build_stats([(match, derived)], [("sportmild#3294", "Teno")])
        self.assertIsNone(re.search("puuid", json.dumps([derived, stats]), re.IGNORECASE))


class LaneTest(unittest.TestCase):
    def test_diff_at_10_and_15_against_lane_opponent(self):
        match = make_match()
        timeline = make_timeline(gold={1: lambda m: 500 + 450 * m}, cs={1: lambda m: 9 * m},
                                 xp={1: lambda m: 320 * m})
        d = by_pid(derive.derive_match(match, timeline))
        self.assertEqual(d[1]["opponentId"], 6)
        self.assertEqual(d[1]["at10"], {"gold": 500, "cs": 10, "xp": 200})
        self.assertEqual(d[1]["at15"], {"gold": 750, "cs": 15, "xp": 300})
        self.assertEqual(d[6]["at10"], {"gold": -500, "cs": -10, "xp": -200})
        self.assertEqual(d[1]["csAt10"], 90)
        self.assertEqual(d[1]["maxCsLead"], 20)  # 9 vs 8 per minute over 20 minutes
        self.assertEqual(d[6]["maxCsLead"], 0)

    def test_opponent_by_position_when_role_is_missing(self):
        # Mid and bot of both teams come without teamPosition: paired by where they stood at minutes 5-10.
        over = {3: {"teamPosition": ""}, 4: {"teamPosition": ""}, 8: {"teamPosition": ""}, 9: {"teamPosition": ""}}
        spots = {3: (7000, 7000), 8: (7600, 7500), 4: (12000, 2000), 9: (12500, 2600)}
        timeline = make_timeline(pos={pid: (lambda _m, s=s: s) for pid, s in spots.items()})
        d = by_pid(derive.derive_match(make_match(overrides=over), timeline))
        self.assertEqual((d[3]["opponentId"], d[3]["opponentBy"]), (8, "position"))
        self.assertEqual((d[4]["opponentId"], d[4]["opponentBy"]), (9, "position"))
        self.assertEqual((d[1]["opponentId"], d[1]["opponentBy"]), (6, "role"))

    def test_no_timeline_keeps_role_opponents_and_no_diffs(self):
        d = by_pid(derive.derive_match(make_match(), None))
        self.assertEqual(d[2]["opponentId"], 7)
        self.assertIsNone(d[2]["at10"])
        self.assertIsNone(d[2]["deathsBefore10"])
        self.assertIsNone(d[2]["objectives"])

    def test_deaths_before_10_and_objectives(self):
        events = [
            {"t": 200_000, "type": "CHAMPION_KILL", "killerId": 6, "victimId": 1, "x": 1000, "y": 12000},
            {"t": 599_000, "type": "CHAMPION_KILL", "killerId": 7, "victimId": 1, "x": 1500, "y": 11000},
            {"t": 700_000, "type": "CHAMPION_KILL", "killerId": 1, "victimId": 6, "assistingParticipantIds": [2],
             "x": 2000, "y": 12500},
            {"t": 800_000, "type": "ELITE_MONSTER_KILL", "killerId": 2, "killerTeamId": 100, "monsterType": "DRAGON",
             "assistingParticipantIds": [4, 5], "x": 9800, "y": 4400},
            {"t": 900_000, "type": "ELITE_MONSTER_KILL", "killerId": 7, "killerTeamId": 200,
             "monsterType": "RIFTHERALD", "x": 5000, "y": 10400},
        ]
        derived = derive.derive_match(make_match(), make_timeline(events=events))
        d = by_pid(derived)
        self.assertEqual(d[1]["deathsBefore10"], 2)
        self.assertEqual(d[1]["deaths"], [[1000, 12000, 200], [1500, 11000, 599]])
        self.assertEqual(d[1]["kills"], [[2000, 12500, 700]])
        self.assertEqual(d[2]["objectives"], {"dragon": 1})
        self.assertEqual(d[2]["objectiveShare"], 1.0)
        self.assertEqual(d[1]["objectives"], {})
        self.assertEqual(d[1]["objectiveShare"], 0.0)
        self.assertEqual(derived["monsters"], {"100": {"dragon": 1}, "200": {"herald": 1}})

    def test_team_gold_at_15(self):
        timeline = make_timeline(gold={pid: (lambda m: 500 + 500 * m) for pid in range(6, 11)})
        d = by_pid(derive.derive_match(make_match(blue_win=True), timeline))
        self.assertEqual(d[1]["teamGold15"], -7500)  # red 100 gold/min more per player, 5 players, 15 min
        self.assertEqual(d[6]["teamGold15"], 7500)


class TimeTest(unittest.TestCase):
    def test_spain_time_winter_and_summer(self):
        self.assertEqual(derive.spain_time(1796682600000), datetime(2026, 12, 7, 23, 30))  # 22:30 UTC, CET
        self.assertEqual(derive.spain_time(1784370600000), datetime(2026, 7, 18, 12, 30))  # 10:30 UTC, CEST

    def test_dst_change_day(self):
        # 29/03/2026: clocks go forward at 01:00 UTC.
        self.assertEqual(derive.spain_time(1774745940000).hour, 1)   # 00:59 UTC -> 01:59 CET
        self.assertEqual(derive.spain_time(1774746000000).hour, 3)   # 01:00 UTC -> 03:00 CEST


class StatsTest(unittest.TestCase):
    PLAYERS = [("a#1", "Ana"), ("b#2", "Bea")]

    def entries(self):
        """Three games: Ana (pid 1, blue top) and Bea (pid 6, red top) face each other in the first one;
        Ana wins a comeback in the second; the third is a remake."""
        out = []
        tl_behind = make_timeline(gold={pid: (lambda m: 500 + 500 * m) for pid in range(6, 11)})
        m1 = make_match("EUW1_1", blue_win=True, keys={1: "a#1", 6: "b#2"}, start=1796650000000,
                        overrides={1: {"kills": 8, "deaths": 1}})
        m2 = make_match("EUW1_2", blue_win=True, keys={1: "a#1"}, start=1796660000000)
        m3 = make_match("EUW1_3", duration=200, blue_win=False, keys={1: "a#1"}, start=1796670000000)
        m3["remake"] = True
        for m, tl in ((m1, make_timeline("EUW1_1", gold={1: lambda mm: 500 + 450 * mm})), (m2, tl_behind),
                      (m3, None)):
            out.append((m, derive.derive_match(m, tl)))
        return out

    def test_rows_newest_first_with_challenge_players(self):
        stats = derive.build_stats(self.entries(), self.PLAYERS)
        self.assertEqual([r["id"] for r in stats["rows"]], ["EUW1_3", "EUW1_2", "EUW1_1"])
        first = stats["rows"][2]
        self.assertEqual([p["key"] for p in first["players"]], ["a#1", "b#2"])
        self.assertEqual(first["players"][0]["k"], 8)
        self.assertTrue(stats["rows"][0]["remake"])
        self.assertIsNone(stats["rows"][0]["players"][0]["score"])

    def test_rows_carry_what_the_history_list_shows(self):
        stats = derive.build_stats(self.entries(), self.PLAYERS)
        row = stats["rows"][2]
        self.assertEqual(set(row["kills"]), {"100", "200"})
        me = row["players"][0]
        for field in ("items", "vs", "kp", "share", "gd15", "vision", "multi", "solo", "fb"):
            self.assertIn(field, me)
        self.assertIsInstance(me["items"], list)

    def test_pings_only_over_games_that_carry_them(self):
        entries = self.entries()
        # The newest real game (EUW1_2) has pings for Ana; EUW1_1 was stored before pings were kept.
        m2 = entries[1][0]
        m2["participants"][0]["pings"] = {"enemyMissingPings": 7, "retreatPings": 2, "onMyWayPings": 1}
        stats = derive.build_stats(entries, self.PLAYERS)
        ana = stats["players"]["a#1"]["global"]
        self.assertEqual((ana["pingGames"], ana["pings"]), (1, 10.0))
        self.assertEqual(ana["pingKinds"]["enemyMissingPings"], 7)
        bea = stats["players"]["b#2"]["global"]
        self.assertEqual((bea["pingGames"], bea["pings"], bea["pingKinds"]), (0, None, None))
        row2 = next(r for r in stats["rows"] if r["id"] == "EUW1_2")["players"][0]
        self.assertEqual((row2["pings"], row2["q"]), (10, 7))
        row1 = next(r for r in stats["rows"] if r["id"] == "EUW1_1")["players"][0]
        self.assertEqual((row1["pings"], row1["q"]), (None, None))
        self.assertEqual(stats["pingsSince"], m2["start"])

    def test_pings_from_a_real_match(self):
        match, timeline = real(NORMAL, "match_normal", {"puuid-n6": "sportmild#3294"})
        stats = derive.build_stats([(match, derive.derive_match(match, timeline))], [("sportmild#3294", "Teno")])
        me = stats["rows"][0]["players"][0]
        self.assertEqual((me["pings"], me["q"]), (42, 1))

    def test_remake_left_out_of_aggregates(self):
        stats = derive.build_stats(self.entries(), self.PLAYERS)
        ana = stats["players"]["a#1"]["global"]
        self.assertEqual((ana["games"], ana["wins"], ana["losses"]), (2, 2, 0))
        self.assertEqual(ana["goldDiff10"], -250.0)  # +500 in game 1, -1000 in game 2
        self.assertEqual(ana["comebacks"], 1)
        self.assertEqual(stats["players"]["a#1"]["trends"]["comebacks"], ["EUW1_2"])
        self.assertEqual(stats["players"]["b#2"]["trends"]["bySide"], {"red": [1, 0]})

    def test_head_to_head_on_the_same_lane(self):
        h2h = derive.build_stats(self.entries(), self.PLAYERS)["headToHead"]
        self.assertEqual(len(h2h), 1)
        rec = h2h[0]
        self.assertEqual((rec["a"], rec["b"]), ("a#1", "b#2"))
        self.assertEqual(rec["vs"], {"games": 1, "aWins": 1, "bWins": 0})
        self.assertEqual(rec["lane"], {"games": 1, "aGoldDiff15": 750.0, "aWins": 1})

    def test_heatmap_cells(self):
        self.assertEqual(derive.heatmap([[100, 100, 1], [400, 450, 2], [14900, 600, 3], [None, 5, 4]]),
                         [[0, 0, 2], [29, 1, 1]])

    def test_after_loss_needs_a_close_previous_game(self):
        g = lambda i, start, win: {"id": f"E_{i}", "start": start, "end": start + 1_800_000, "win": win,  # noqa: E731
                                   "team": 100, "duration": 1800, "teamGold15": None}
        hour = 3_600_000
        t = derive.trends([g(1, 0, False), g(2, 2_000_000, True), g(3, 2_000_000 + 10 * hour, True)])
        self.assertEqual(t["afterLoss"], [1, 1])
        self.assertEqual(t["afterWin"], [0, 0])


class RunTest(unittest.TestCase):
    def test_writes_derived_and_stats_and_never_touches_matches(self):
        state = {"players": [{"key": "sportmild#3294", "name": "Teno"}],
                 "challenge": {"start": "2026-12-07T16:00:00Z", "end": "2027-01-08T22:59:59Z"}}
        match, timeline = real(NORMAL, "match_normal", {"puuid-n6": "sportmild#3294"})
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            store.write_json(store.match_path(data, NORMAL), match)
            store.write_json(store.timeline_path(data, NORMAL), timeline)
            before = store.match_path(data, NORMAL).read_bytes()
            first = derive.run(data, state)
            self.assertEqual((first["matches"], first["failed"], first["files"]), (1, 0, 2))
            self.assertTrue(derive.derived_path(data, NORMAL).exists())
            self.assertEqual(store.match_path(data, NORMAL).read_bytes(), before)
            stats = json.loads((data / "stats.json").read_text(encoding="utf-8"))
            self.assertEqual(stats["players"]["sportmild#3294"]["global"]["games"], 1)
            again = derive.run(data, state)
            self.assertEqual(again["files"], 0)  # same input, byte-identical output

    def test_matches_outside_the_challenge_are_left_out(self):
        state = {"players": [], "challenge": {"start": "2027-01-01T00:00:00Z", "end": "2027-01-08T22:59:59Z"}}
        match, timeline = real(NORMAL, "match_normal", {})
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            store.write_json(store.match_path(data, NORMAL), match)
            self.assertEqual(derive.run(data, state)["matches"], 0)

    def test_collector_pass_runs_derive_without_key(self):
        import update  # noqa: PLC0415
        match, timeline = real(NORMAL, "match_normal", {"puuid-n6": "sportmild#3294"})
        config = {"name": "T", "server": "EUW", "start": "2026-12-07T17:00:00+01:00",
                  "end": "2027-01-08T23:59:59+01:00", "players": [{"name": "Teno", "riotId": "SportMild#3294"}]}
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            store.write_json(store.match_path(data, NORMAL), match)
            store.write_json(store.timeline_path(data, NORMAL), timeline)
            _, changed = update.run(config, {}, "", datetime(2026, 12, 9), data, ddragon=lambda fallback: "x")
            self.assertTrue(changed)
            stats = json.loads((data / "stats.json").read_text(encoding="utf-8"))
            self.assertEqual(stats["rows"][0]["players"][0]["key"], "sportmild#3294")

    def test_nothing_stored_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(derive.run(Path(tmp), {})["files"], 0)
            self.assertFalse(list(Path(tmp).iterdir()))


if __name__ == "__main__":
    unittest.main()
