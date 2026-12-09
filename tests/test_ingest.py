"""Tests for scripts/soloq (riot, ingest, store) and the collector pass, on real trimmed fixtures.

Fixtures in tests/fixtures/ are real match-v5 responses with PUUIDs replaced by `puuid-<n|r><participantId>`,
third-party Riot IDs replaced by `Player<n>#TEST` and the timeline cut to a few frames. No network.
"""
from __future__ import annotations

import io
import json
import re
import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import update  # noqa: E402
from soloq import ingest, riot, store  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
NORMAL, REMAKE = "EUW1_8070105059", "EUW1_8068968214"
PUUID_RE = re.compile(r"puuid", re.IGNORECASE)


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))


RAW = {
    NORMAL: (fixture("match_normal"), fixture("match_normal_timeline")),
    REMAKE: (fixture("match_remake"), fixture("match_remake_timeline")),
}
# Challenge players present in the fixtures: SportMild (participant 6 of NORMAL), NoahScissors (3 of REMAKE).
PLAYERS = {"sportmild#3294": ("puuid-n6", NORMAL), "noahscissors#6673": ("puuid-r3", REMAKE)}
CONFIG = {
    "name": "Test", "server": "EUW",
    "start": "2026-12-07T17:00:00+01:00", "end": "2027-01-08T23:59:59+01:00",
    "players": [{"name": "Teno", "riotId": "SportMild#3294"}, {"name": "Ausini", "riotId": "Noahscissors#6673"}],
}
NOW = datetime(2026, 12, 9, 12, 0, tzinfo=timezone.utc)


class FakeClient:
    """Answers the Riot URLs the collector uses from the fixtures and counts requests."""

    def __init__(self, fail_key: bool = False):
        self.calls = 0
        self.urls: list[str] = []
        self.fail_key = fail_key

    def get(self, url: str):
        self.calls += 1
        self.urls.append(url)
        if self.fail_key:
            raise riot.KeyProblem("HTTP 403")
        m = re.search(r"/accounts/by-riot-id/([^/]+)/([^/?]+)$", url)
        if m:
            key = f"{m.group(1)}#{m.group(2)}".lower()
            if key not in PLAYERS:
                return None
            return {"puuid": PLAYERS[key][0], "gameName": m.group(1), "tagLine": m.group(2)}
        if "/summoners/by-puuid/" in url:
            return {"profileIconId": 1, "summonerLevel": 100}
        if "/entries/by-puuid/" in url:
            return [{"queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "IV", "leaguePoints": 20,
                     "wins": 10, "losses": 9}]
        m = re.search(r"/matches/by-puuid/([^/]+)/ids", url)
        if m:
            return [mid for puuid, mid in PLAYERS.values() if puuid == m.group(1)]
        m = re.search(r"/matches/([A-Z0-9_]+)(/timeline)?$", url)
        if m:
            raw = RAW.get(m.group(1))
            return None if raw is None else json.loads(json.dumps(raw[1 if m.group(2) else 0]))
        raise AssertionError(f"unexpected URL {url}")


def run_pass(data_dir: Path, previous: dict | None = None, client=None):
    client = client or FakeClient()
    state, changed = update.run(CONFIG, previous or {}, "test-key", NOW, data_dir, client=client,
                                ddragon=lambda fallback: "16.23.1")
    return state, changed, client


class TrimMatchTest(unittest.TestCase):
    def setUp(self):
        self.trimmed = ingest.trim_match(RAW[NORMAL][0], {"puuid-n6": "sportmild#3294"}, {"sportmild#3294"})

    def test_header(self):
        t = self.trimmed
        self.assertEqual(t["schema"], store.MATCH_SCHEMA)
        self.assertEqual(t["id"], NORMAL)
        self.assertEqual(t["queueId"], 420)
        self.assertEqual(t["duration"], 1623)
        self.assertEqual(t["end"], 1796752789505)
        self.assertFalse(t["remake"])

    def test_ten_players_two_teams_with_bans_and_objectives(self):
        t = self.trimmed
        self.assertEqual(len(t["participants"]), 10)
        self.assertEqual({team["teamId"] for team in t["teams"]}, {100, 200})
        for team in t["teams"]:
            self.assertEqual(len(team["bans"]), 5)
            self.assertIn("baron", team["objectives"])
            self.assertIn("tower", team["objectives"])

    def test_challenge_player_marked_by_key(self):
        marked = [p for p in self.trimmed["participants"] if "key" in p]
        self.assertEqual(len(marked), 1)
        p = marked[0]
        self.assertEqual((p["key"], p["riotId"], p["participantId"]), ("sportmild#3294", "SportMild#3294", 6))
        self.assertEqual(p["championName"], "Aurora")
        self.assertEqual(len(p["items"]), 7)
        self.assertEqual(len(p["perks"]["styles"]), 2)
        self.assertIn("summoner1Id", p)
        self.assertIn("killParticipation", p["challenges"])

    def test_pings_by_kind(self):
        p = next(p for p in self.trimmed["participants"] if p.get("key"))
        self.assertEqual(p["pings"]["enemyMissingPings"], 1)
        self.assertEqual(p["pings"]["onMyWayPings"], 19)
        self.assertEqual(len(p["pings"]), 14)
        self.assertTrue(all(p.get("pings") for p in self.trimmed["participants"]))
        self.assertNotIn("enemyMissingPings", p)

    def test_unknown_ping_kind_kept_and_no_pings_left_out(self):
        raw = {"metadata": {"matchId": "EUW1_1"}, "info": {"participants": [
            {"participantId": 1, "newKindPings": 4, "flagPings": True}, {"participantId": 2}]}}
        parts = ingest.trim_match(raw, {}, set())["participants"]
        self.assertEqual(parts[0]["pings"], {"newKindPings": 4})
        self.assertNotIn("pings", parts[1])

    def test_key_by_riot_id_when_puuid_unknown(self):
        trimmed = ingest.trim_match(RAW[NORMAL][0], {}, {"sportmild#3294"})
        self.assertEqual([p["participantId"] for p in trimmed["participants"] if p.get("key")], [6])

    def test_no_puuid_anywhere(self):
        self.assertIsNone(PUUID_RE.search(json.dumps(self.trimmed)))

    def test_missing_fields_are_optional(self):
        raw = {"metadata": {"matchId": "EUW1_1"}, "info": {"participants": [{"participantId": 1}], "teams": [{}]}}
        trimmed = ingest.trim_match(raw, {}, set())
        self.assertEqual(trimmed["participants"][0]["items"], [0] * 7)
        self.assertEqual(trimmed["duration"], 0)

    def test_remake_flag(self):
        self.assertTrue(ingest.trim_match(RAW[REMAKE][0], {}, set())["remake"])


class TrimTimelineTest(unittest.TestCase):
    def setUp(self):
        self.raw = RAW[NORMAL][1]
        self.trimmed = ingest.trim_timeline(self.raw, NORMAL)

    def test_frames_one_row_per_participant(self):
        t = self.trimmed
        self.assertEqual(t["schema"], store.TIMELINE_SCHEMA)
        self.assertEqual(t["frameInterval"], 60000)
        self.assertEqual(t["participantIds"], list(range(1, 11)))
        self.assertEqual(len(t["frames"]), len(self.raw["info"]["frames"]))
        self.assertEqual(len(t["frameTimes"]), len(t["frames"]))
        row = t["frames"][3][0]
        pf = self.raw["info"]["frames"][3]["participantFrames"]["1"]
        self.assertEqual(len(row), len(t["frameFields"]))
        values = dict(zip(t["frameFields"], row))
        self.assertEqual((values["x"], values["y"]), (pf["position"]["x"], pf["position"]["y"]))
        self.assertEqual(values["totalGold"], pf["totalGold"])
        self.assertEqual(values["minionsKilled"], pf["minionsKilled"])

    def test_events_with_position(self):
        events = self.trimmed["events"]
        kinds = {e["type"] for e in events}
        for kind in ("CHAMPION_KILL", "TURRET_PLATE_DESTROYED", "ELITE_MONSTER_KILL", "BUILDING_KILL", "GAME_END"):
            self.assertIn(kind, kinds)
        for e in events:
            if e["type"] in ("CHAMPION_KILL", "ELITE_MONSTER_KILL", "BUILDING_KILL", "TURRET_PLATE_DESTROYED"):
                self.assertIn("x", e)
                self.assertIn("y", e)
        kill = next(e for e in events if e["type"] == "CHAMPION_KILL")
        self.assertIn("killerId", kill)
        self.assertIn("victimId", kill)
        self.assertNotIn("victimDamageReceived", kill)
        self.assertNotIn("WARD_PLACED", kinds)

    def test_items_and_skills(self):
        items = self.trimmed["items"]
        buys = [i for i in items if i[2] == "buy"]
        raw_buys = sum(e["type"] == "ITEM_PURCHASED" for f in self.raw["info"]["frames"] for e in f["events"])
        self.assertEqual(len(buys), raw_buys)
        self.assertTrue(any(i[2] == "undo" and len(i) == 5 for i in items))
        self.assertTrue(any(i[2] == "sell" for i in items))
        self.assertTrue(set("".join(self.trimmed["skills"].values())) <= set("QWER"))
        self.assertTrue(self.trimmed["skills"]["6"])

    def test_no_puuid(self):
        self.assertIsNone(PUUID_RE.search(json.dumps(self.trimmed)))


class StoreTest(unittest.TestCase):
    def test_write_and_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = store.match_path(Path(tmp), NORMAL)
            store.write_json(path, {"schema": 3, "id": NORMAL})
            self.assertEqual(store.file_schema(path), 3)
            self.assertTrue(store.is_current(path, 3))
            self.assertFalse(store.is_current(path, 4))

    def test_missing_or_broken_file_is_pending(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            self.assertEqual(store.pending(data, NORMAL), (True, True))
            path = store.match_path(data, NORMAL)
            path.parent.mkdir(parents=True)
            path.write_text('{"schema":1,"id":"EUW1_', encoding="utf-8")
            self.assertIsNone(store.file_schema(path))

    def test_rejects_bad_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                store.write_json(Path(tmp) / "x.json", {"schema": 1, "id": "../evil"})


class RiotClientTest(unittest.TestCase):
    def _client(self, responses):
        sleeps = []

        def opener(req, timeout):
            item = responses.pop(0)
            if isinstance(item, Exception):
                raise item
            return io.BytesIO(json.dumps(item).encode())

        return riot.RiotClient("k", min_interval=0, opener=opener, sleep=sleeps.append), sleeps

    def test_retries_after_429_with_retry_after(self):
        err = urllib.error.HTTPError("u", 429, "rate", {"Retry-After": "7"}, None)
        client, sleeps = self._client([err, {"ok": 1}])
        self.assertEqual(client.get("https://x/u"), {"ok": 1})
        self.assertEqual(client.calls, 2)
        self.assertIn(8, sleeps)

    def test_404_is_none_and_403_is_key_problem(self):
        client, _ = self._client([urllib.error.HTTPError("u", 404, "nf", {}, None)])
        self.assertIsNone(client.get("https://x/u"))
        client, _ = self._client([urllib.error.HTTPError("u", 403, "forbidden", {}, None)])
        with self.assertRaises(riot.KeyProblem):
            client.get("https://x/u")

    def test_gives_up_after_retries(self):
        client, _ = self._client([urllib.error.HTTPError("u", 500, "e", {}, None)] * riot.MAX_RETRIES)
        with self.assertRaises(RuntimeError):
            client.get("https://x/u")


class CollectorPassTest(unittest.TestCase):
    def test_first_pass_writes_files_and_marks_players(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            state, changed, client = run_pass(data)
            self.assertTrue(changed)
            for mid in (NORMAL, REMAKE):
                self.assertEqual(store.pending(data, mid), (False, False))
            match = json.loads(store.match_path(data, NORMAL).read_text(encoding="utf-8"))
            self.assertEqual([p["key"] for p in match["participants"] if "key" in p], ["sportmild#3294"])
            remake = json.loads(store.match_path(data, REMAKE).read_text(encoding="utf-8"))
            self.assertEqual([p["key"] for p in remake["participants"] if "key" in p], ["noahscissors#6673"])
            self.assertEqual(state["meta"]["matchFiles"]["stored"], 2)
            self.assertEqual(state["meta"]["matchFiles"]["pending"], 0)
            # The match summary was already downloaded: only the timeline is a new request.
            self.assertEqual(sum(u.endswith(f"/matches/{NORMAL}") for u in client.urls), 1)
            for path in data.rglob("*.json"):
                self.assertIsNone(PUUID_RE.search(path.read_text(encoding="utf-8")), path)

    def test_files_are_immutable_and_old_schema_is_rebuilt(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            state, _, _ = run_pass(data)
            _, changed, client = run_pass(data, previous=state)
            self.assertFalse(changed)
            self.assertFalse(any("/timeline" in u for u in client.urls))
            path = store.timeline_path(data, NORMAL)
            path.write_text('{"schema":0,"id":"%s"}\n' % NORMAL, encoding="utf-8")
            _, changed, client = run_pass(data, previous=state)
            self.assertTrue(changed)
            self.assertEqual([u for u in client.urls if "/timeline" in u][0].split("/")[-2], NORMAL)
            self.assertEqual(store.file_schema(path), store.TIMELINE_SCHEMA)

    def test_quota_per_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            result = ingest.ingest(FakeClient(), "europe", data, [NORMAL, REMAKE], {}, set(), {}, 1)
            self.assertEqual((result["written"], result["pending"], result["files"]), (1, 1, 2))
            self.assertEqual(store.pending(data, NORMAL), (False, False))
            self.assertEqual(store.pending(data, REMAKE), (True, True))

    def test_key_error_stops_and_keeps_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, _, _ = run_pass(Path(tmp), client=FakeClient(fail_key=True))
            self.assertEqual(state["meta"]["status"], "key_error")
            self.assertFalse(list(Path(tmp).rglob("*.json")))


def check_shape(test: unittest.TestCase, value, shape: dict, path: str = "state"):
    kind = {dict: "object", list: "array", str: "string", bool: "boolean", type(None): "null"}.get(
        type(value), "number")
    test.assertIn(kind, shape["types"], f"{path}: {kind} not in {shape['types']}")
    if isinstance(value, dict):
        for field, sub in shape.get("fields", {}).items():
            test.assertIn(field, value, f"{path}.{field} missing")
            check_shape(test, value[field], sub, f"{path}.{field}")
    if isinstance(value, list) and "items" in shape:
        for i, item in enumerate(value):
            check_shape(test, item, shape["items"], f"{path}[{i}]")


class StateCompatibilityTest(unittest.TestCase):
    """state.json only gains fields: everything the pre-u4 file had keeps its name and type."""

    SHAPE = fixture("state_shape_old")

    def test_new_state_keeps_old_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, _, _ = run_pass(Path(tmp))
            check_shape(self, json.loads(json.dumps(state)), self.SHAPE)

    def test_new_state_from_old_previous_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, _, _ = run_pass(Path(tmp))
            first["meta"].pop("matchFiles")  # a state written by the old collector
            state, _, _ = run_pass(Path(tmp), previous=first)
            check_shape(self, json.loads(json.dumps(state)), self.SHAPE)
            self.assertEqual(len(state["players"][0]["matches"]), 1)

    def test_fields_read_by_old_web(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, _, _ = run_pass(Path(tmp))
        for field in ("status", "message", "ddragonVersion", "updatedAt"):
            self.assertIn(field, state["meta"])
        for field in ("start", "end", "server", "name"):
            self.assertIn(field, state["challenge"])
        player = state["players"][0]
        for field in ("key", "name", "riotId", "profileIconId", "rank", "startRank", "history", "unrankedAt",
                      "matches", "error"):
            self.assertIn(field, player)
        game = player["matches"][0]
        for field in ("id", "end", "win", "remake", "team", "champion", "kills", "deaths", "assists", "cs",
                      "vision", "damage", "multikill", "position", "duration", "gold", "pentas"):
            self.assertIn(field, game)

    def test_repo_state_json_keeps_old_shape(self):
        repo_state = Path(__file__).resolve().parent.parent / "docs" / "data" / "state.json"
        check_shape(self, json.loads(repo_state.read_text(encoding="utf-8")), self.SHAPE)


if __name__ == "__main__":
    unittest.main()
