"""«Jugando ahora»: which challenge players are in a game right now (spectator-v5).

One request per player and pass: /lol/spectator/v5/active-games/by-summoner/{puuid}. A 404 means
the player is not in a game. The PUUID only lives in memory (the map update.py builds this pass);
what is stored is the player key, the champion id, the queue and two times:

    {"key": "name#tag", "championId": 103, "queueId": 420, "soloQ": true,
     "gameStart": "2026-12-08T22:10:05Z" | null, "gameLength": 812, "seenAt": "2026-12-08T22:23:40Z"}

gameStart is null while the game is still loading (Riot sends 0); gameLength is the game time in
seconds Riot reported at seenAt (negative while loading). The web shows «visto hace X min» from
seenAt: the pass runs every 20 min, so it never pretends to be live.

Set SOLOQ_LIVE=off to skip it. API errors never stop the pass: a player that fails is logged and
left out, and a 401/403 (the key has no access to spectator) stops the remaining live requests
without marking the key as broken.
"""
from __future__ import annotations

import os
from datetime import datetime, timezone

from .riot import KeyProblem, log

SOLO_QUEUE = 420
SPECTATOR = "https://{platform}.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/{puuid}"


def enabled() -> bool:
    return os.environ.get("SOLOQ_LIVE", "").strip().lower() not in ("off", "0", "false", "no")


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _int(value, default=None):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def summarize_game(game: dict, puuid: str, key: str, now: datetime):
    """One live entry from a spectator-v5 game, or None if the player is not among its participants."""
    part = next((p for p in (game or {}).get("participants") or [] if p.get("puuid") == puuid), None)
    if part is None:
        return None
    queue = _int(game.get("gameQueueConfigId"), 0)
    start_ms = _int(game.get("gameStartTime"), 0) or 0
    return {
        "key": key,
        "championId": _int(part.get("championId"), 0),
        "queueId": queue,
        "soloQ": queue == SOLO_QUEUE,
        "gameStart": _iso(datetime.fromtimestamp(start_ms / 1000, timezone.utc)) if start_ms > 0 else None,
        "gameLength": _int(game.get("gameLength"), 0),
        "seenAt": _iso(now),
    }


def fetch(client, platform: str, puuids: dict, now: datetime) -> list:
    """Live entries for the players in `puuids` (PUUID -> key), in that order. Never raises."""
    live = []
    for puuid, key in puuids.items():
        try:
            game = client.get(SPECTATOR.format(platform=platform, puuid=puuid))
            entry = summarize_game(game, puuid, key, now) if game is not None else None
        except KeyProblem as e:
            log(f"Live: spectator-v5 refused the key ({e}); skipped this pass")
            break
        except Exception as e:  # noqa: BLE001 - one player failing (or a malformed answer) must not stop the pass
            log(f"Live: {key} failed ({e})")
            continue
        if entry:
            live.append(entry)
    return live
