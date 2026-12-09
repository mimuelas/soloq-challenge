"""Tests for scripts/soloq/live.py («Jugando ahora», spectator-v5) and its place in the collector pass. No network."""
from __future__ import annotations

import io
import json
import os
import re
import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import update  # noqa: E402
from soloq import live, riot  # noqa: E402
from test_ingest import CONFIG, NOW, PLAYERS, FakeClient  # noqa: E402

PUUID_RE = re.compile(r"puuid", re.IGNORECASE)
START_MS = int(datetime(2026, 12, 9, 11, 45, tzinfo=timezone.utc).timestamp() * 1000)


def game(puuid: str, queue: int = 420, champion: int = 103, start_ms: int = START_MS, length: int = 900) -> dict:
    """Shape of a real spectator-v5 answer (fields seen on 08/12/2026), trimmed."""
    others = [{"puuid": f"other-{i}", "championId": 1, "teamId": 200, "riotId": f"P{i}#TEST", "bot": False}
              for i in range(9)]
    return {
        "gameId": 1, "mapId": 11, "gameMode": "CLASSIC", "gameType": "MATCHED", "platformId": "EUW1",
        "gameQueueConfigId": queue, "gameStartTime": start_ms, "gameLength": length,
        "bannedChampions": [], "observers": {"encryptionKey": "x"},
        "participants": [{"puuid": puuid, "championId": champion, "teamId": 100, "riotId": "Me#EUW",
                          "spell1Id": 4, "spell2Id": 14, "bot": False}] + others,
    }


class ScriptedClient:
    """Answers spectator URLs from a {puuid: answer} map; an Exception answer is raised."""

    def __init__(self, answers: dict):
        self.answers = answers
        self.urls: list[str] = []

    def get(self, url: str):
        self.urls.append(url)
        puuid = url.rsplit("/", 1)[-1]
        answer = self.answers.get(puuid)
        if isinstance(answer, Exception):
            raise answer
        return answer


def http_error(code: int, headers=None):
    return urllib.error.HTTPError("u", code, "e", headers or {}, None)


def riot_client(responses):
    """A real RiotClient whose transport returns `responses` in order (no sleeping)."""
    def opener(req, timeout):
        item = responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return io.BytesIO(json.dumps(item).encode())
    return riot.RiotClient("k", min_interval=0, opener=opener, sleep=lambda s: None)


class SummarizeGameTest(unittest.TestCase):
    def test_solo_queue_game(self):
        entry = live.summarize_game(game("pu-1"), "pu-1", "a#1", NOW)
        self.assertEqual(entry, {
            "key": "a#1", "championId": 103, "queueId": 420, "soloQ": True,
            "gameStart": "2026-12-09T11:45:00Z", "gameLength": 900, "seenAt": "2026-12-09T12:00:00Z",
            "gameId": "1",
        })

    def test_flex_game_is_not_solo_queue(self):
        entry = live.summarize_game(game("pu-1", queue=440), "pu-1", "a#1", NOW)
        self.assertEqual(entry["queueId"], 440)
        self.assertFalse(entry["soloQ"])

    def test_loading_game_has_no_start(self):
        entry = live.summarize_game(game("pu-1", start_ms=0, length=-109), "pu-1", "a#1", NOW)
        self.assertIsNone(entry["gameStart"])
        self.assertEqual(entry["gameLength"], -109)

    def test_player_not_in_game_is_none(self):
        self.assertIsNone(live.summarize_game(game("pu-1"), "pu-2", "a#1", NOW))

    def test_missing_fields_are_optional(self):
        entry = live.summarize_game({"participants": [{"puuid": "pu-1"}]}, "pu-1", "a#1", NOW)
        self.assertEqual((entry["championId"], entry["queueId"], entry["soloQ"], entry["gameStart"]),
                         (0, 0, False, None))

    def test_no_puuid_in_entry(self):
        entry = live.summarize_game(game("pu-1"), "pu-1", "a#1", NOW)
        self.assertIsNone(PUUID_RE.search(json.dumps(entry)))
        self.assertNotIn("pu-1", json.dumps(entry))


class FetchTest(unittest.TestCase):
    PUUIDS = {"pu-a": "a#1", "pu-b": "b#2", "pu-c": "c#3"}

    def test_404_means_not_playing(self):
        client = riot_client([http_error(404), http_error(404), http_error(404)])
        self.assertEqual(live.fetch(client, "euw1", self.PUUIDS, NOW), [])
        self.assertEqual(client.calls, 3)

    def test_solo_and_flex_players(self):
        client = ScriptedClient({"pu-a": game("pu-a"), "pu-b": None, "pu-c": game("pu-c", queue=440, champion=7)})
        out = live.fetch(client, "euw1", self.PUUIDS, NOW)
        self.assertEqual([(e["key"], e["soloQ"], e["championId"]) for e in out], [("a#1", True, 103), ("c#3", False, 7)])
        self.assertTrue(all("/lol/spectator/v5/active-games/by-summoner/" in u for u in client.urls))
        self.assertTrue(client.urls[0].startswith("https://euw1.api.riotgames.com/"))

    def test_server_error_skips_only_that_player(self):
        client = riot_client([http_error(500)] * riot.MAX_RETRIES + [game("pu-b"), http_error(404)])
        out = live.fetch(client, "euw1", self.PUUIDS, NOW)
        self.assertEqual([e["key"] for e in out], ["b#2"])

    def test_rate_limit_is_retried(self):
        client = riot_client([http_error(429, {"Retry-After": "1"}), game("pu-a"), http_error(404), http_error(404)])
        out = live.fetch(client, "euw1", self.PUUIDS, NOW)
        self.assertEqual([e["key"] for e in out], ["a#1"])
        self.assertEqual(client.calls, 4)

    def test_rate_limit_exhausted_does_not_raise(self):
        client = riot_client([http_error(429)] * riot.MAX_RETRIES + [http_error(404), http_error(404)])
        self.assertEqual(live.fetch(client, "euw1", self.PUUIDS, NOW), [])

    def test_malformed_answer_skips_only_that_player(self):
        client = ScriptedClient({"pu-a": {"participants": ["oops"]}, "pu-b": game("pu-b")})
        self.assertEqual([e["key"] for e in live.fetch(client, "euw1", self.PUUIDS, NOW)], ["b#2"])

    def test_forbidden_stops_live_without_raising(self):
        client = ScriptedClient({"pu-a": riot.KeyProblem("HTTP 403"), "pu-b": game("pu-b")})
        self.assertEqual(live.fetch(client, "euw1", self.PUUIDS, NOW), [])
        self.assertEqual(len(client.urls), 1)

    def test_switch(self):
        with mock.patch.dict(os.environ, {"SOLOQ_LIVE": "off"}):
            self.assertFalse(live.enabled())
        with mock.patch.dict(os.environ, {"SOLOQ_LIVE": ""}):
            self.assertTrue(live.enabled())


class LiveClient(FakeClient):
    """The collector fixtures plus spectator answers by PUUID (missing = 404)."""

    def __init__(self, games: dict, **kw):
        super().__init__(**kw)
        self.games = games

    def get(self, url: str):
        m = re.search(r"/active-games/by-summoner/([^/?]+)$", url)
        if m:
            self.calls += 1
            self.urls.append(url)
            answer = self.games.get(m.group(1))
            if isinstance(answer, Exception):
                raise answer
            return answer
        return super().get(url)


class CollectorLiveTest(unittest.TestCase):
    def _run(self, client, now=NOW, previous=None):
        with tempfile.TemporaryDirectory() as tmp:
            return update.run(CONFIG, previous or {}, "test-key", now, Path(tmp), client=client,
                              ddragon=lambda fallback: "16.23.1")

    def test_state_lists_players_in_game(self):
        teno = PLAYERS["sportmild#3294"][0]
        state, changed = self._run(LiveClient({teno: game(teno)}))
        self.assertEqual([(e["key"], e["soloQ"]) for e in state["live"]], [("sportmild#3294", True)])
        self.assertTrue(changed)
        self.assertIsNone(PUUID_RE.search(json.dumps(state)))
        self.assertEqual(state["meta"]["status"], "ok")

    def test_nobody_playing_is_empty_list(self):
        state, _ = self._run(LiveClient({}))
        self.assertEqual(state["live"], [])

    def test_spectator_forbidden_keeps_status_ok(self):
        teno = PLAYERS["sportmild#3294"][0]
        state, _ = self._run(LiveClient({teno: riot.KeyProblem("HTTP 403")}))
        self.assertEqual(state["live"], [])
        self.assertEqual(state["meta"]["status"], "ok")

    def test_no_spectator_requests_outside_the_challenge(self):
        client = LiveClient({})
        state, _ = self._run(client, now=datetime(2027, 2, 1, tzinfo=timezone.utc))
        self.assertFalse(any("/spectator/" in u for u in client.urls))
        self.assertEqual(state["live"], [])

    def test_switched_off(self):
        client = LiveClient({})
        with mock.patch.dict(os.environ, {"SOLOQ_LIVE": "off"}):
            state, _ = self._run(client)
        self.assertFalse(any("/spectator/" in u for u in client.urls))
        self.assertEqual(state["live"], [])

    def test_no_key_still_writes_empty_live(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, _ = update.run(CONFIG, {}, "", NOW, Path(tmp), ddragon=lambda fallback: "16.23.1")
        self.assertEqual(state["live"], [])

    def test_seen_again_changes_the_digest(self):
        teno = PLAYERS["sportmild#3294"][0]
        first, _ = self._run(LiveClient({teno: game(teno)}))
        later = datetime(2026, 12, 9, 12, 20, tzinfo=timezone.utc)
        second, changed = self._run(LiveClient({teno: game(teno)}), now=later, previous=first)
        self.assertTrue(changed)
        self.assertEqual(second["live"][0]["seenAt"], "2026-12-09T12:20:00Z")


if __name__ == "__main__":
    unittest.main()
