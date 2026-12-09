"""Download a match and its timeline from match-v5 and trim them to the stored format.

Stored files never carry a PUUID (it changes with every API key): participants are identified by
Riot ID + participantId, and the challenge players also carry their `key` (Riot ID in lowercase).
Every Riot field is optional: missing values are skipped, never assumed.
"""
from __future__ import annotations

from pathlib import Path

from . import store

# Participant fields copied as they come from match-v5 (only when present).
PARTICIPANT_FIELDS = (
    "participantId", "teamId", "championId", "championName", "champLevel", "teamPosition", "individualPosition",
    "win", "kills", "deaths", "assists", "doubleKills", "tripleKills", "quadraKills", "pentaKills",
    "largestMultiKill", "largestKillingSpree", "firstBloodKill", "firstTowerKill",
    "totalMinionsKilled", "neutralMinionsKilled", "goldEarned", "goldSpent",
    "totalDamageDealtToChampions", "physicalDamageDealtToChampions", "magicDamageDealtToChampions",
    "trueDamageDealtToChampions", "totalDamageTaken", "damageSelfMitigated",
    "damageDealtToBuildings", "damageDealtToObjectives",
    "totalHeal", "totalHealsOnTeammates", "totalDamageShieldedOnTeammates", "timeCCingOthers",
    "visionScore", "wardsPlaced", "wardsKilled", "detectorWardsPlaced",
    "turretKills", "turretTakedowns", "inhibitorTakedowns", "dragonKills", "baronKills", "objectivesStolen",
    "totalTimeSpentDead", "longestTimeSpentLiving", "summoner1Id", "summoner2Id", "championTransform",
    "gameEndedInEarlySurrender", "gameEndedInSurrender",
)

# Useful fields of the `challenges` object (undocumented and loosely typed: all optional).
CHALLENGE_FIELDS = (
    "bountyGold", "controlWardsPlaced", "damagePerMinute", "damageTakenOnTeamPercentage", "dragonTakedowns",
    "baronTakedowns", "riftHeraldTakedowns", "effectiveHealAndShielding", "enemyChampionImmobilizations",
    "epicMonsterSteals", "goldPerMinute", "jungleCsBefore10Minutes", "kda", "killParticipation",
    "laneMinionsFirst10Minutes", "maxCsAdvantageOnLaneOpponent", "maxLevelLeadLaneOpponent", "outnumberedKills",
    "perfectGame", "saveAllyFromDeath", "skillshotsDodged", "skillshotsHit", "soloKills",
    "survivedSingleDigitHpCount", "takedowns", "teamDamagePercentage", "turretPlatesTaken",
    "visionScoreAdvantageLaneOpponent", "visionScorePerMinute",
)

# Per-participant values kept in every timeline frame, in this order.
FRAME_FIELDS = ("x", "y", "totalGold", "currentGold", "xp", "level", "minionsKilled", "jungleMinionsKilled",
                "damageToChampions", "damageTaken")

# Timeline events kept, with the fields copied for each (position is flattened to x / y).
EVENT_FIELDS = {
    "CHAMPION_KILL": ("killerId", "victimId", "assistingParticipantIds", "bounty", "shutdownBounty"),
    "CHAMPION_SPECIAL_KILL": ("killerId", "killType", "multiKillLength"),
    "BUILDING_KILL": ("killerId", "teamId", "buildingType", "towerType", "laneType", "assistingParticipantIds",
                      "bounty"),
    "TURRET_PLATE_DESTROYED": ("killerId", "teamId", "laneType"),
    "ELITE_MONSTER_KILL": ("killerId", "killerTeamId", "monsterType", "monsterSubType", "assistingParticipantIds",
                           "bounty"),
    "DRAGON_SOUL_GIVEN": ("teamId", "name"),
    "FEAT_UPDATE": ("teamId", "featType", "featValue"),
    "CHAMPION_TRANSFORM": ("participantId", "transformType"),
    "GAME_END": ("winningTeam",),
}

# Item events go to a compact list: [time ms, participantId, action, itemId]; undo rows are
# [time ms, participantId, "undo", beforeId, afterId].
ITEM_ACTIONS = {"ITEM_PURCHASED": "buy", "ITEM_SOLD": "sell", "ITEM_UNDO": "undo"}
SKILL_LETTERS = {1: "Q", 2: "W", 3: "E", 4: "R"}


def riot_id(part: dict) -> str:
    name = str(part.get("riotIdGameName") or part.get("summonerName") or "").strip()
    tag = str(part.get("riotIdTagline") or "").strip()
    return f"{name}#{tag}" if tag else name


def player_key(part: dict, puuids: dict, keys: set):
    """Challenge key of a participant: by PUUID (this run only), else by Riot ID."""
    key = puuids.get(part.get("puuid"))
    if key:
        return key
    rid = riot_id(part).lower()
    return rid if rid in keys else None


def duration_seconds(info: dict) -> int:
    duration = int(info.get("gameDuration") or 0)
    return duration // 1000 if duration > 100_000 else duration  # very old games came in ms


def trim_perks(perks: dict):
    if not isinstance(perks, dict):
        return None
    styles = [s for s in perks.get("styles") or [] if isinstance(s, dict)]
    out = {"styles": [s.get("style") for s in styles],
           "selections": [[sel.get("perk") for sel in s.get("selections") or []] for s in styles]}
    if isinstance(perks.get("statPerks"), dict):
        out["statPerks"] = perks["statPerks"]
    return out


def trim_participant(part: dict, puuids: dict, keys: set) -> dict:
    out = {"riotId": riot_id(part)}
    key = player_key(part, puuids, keys)
    if key:
        out["key"] = key
    for field in PARTICIPANT_FIELDS:
        if field in part and part[field] is not None:
            out[field] = part[field]
    out["items"] = [part.get(f"item{i}", 0) for i in range(7)]
    perks = trim_perks(part.get("perks"))
    if perks:
        out["perks"] = perks
    # Pings by kind (allInPings, enemyMissingPings —the "?"—, retreatPings…): every *Pings counter Riot sends,
    # so a new kind is kept without a code change. Older stored matches simply have no "pings".
    pings = {k: v for k, v in part.items() if k.endswith("Pings") and isinstance(v, int) and not isinstance(v, bool)}
    if pings:
        out["pings"] = dict(sorted(pings.items()))
    challenges = part.get("challenges")
    if isinstance(challenges, dict):
        kept = {k: challenges[k] for k in CHALLENGE_FIELDS if isinstance(challenges.get(k), (int, float))}
        if kept:
            out["challenges"] = kept
    return out


def trim_team(team: dict) -> dict:
    out = {"teamId": team.get("teamId"), "win": bool(team.get("win"))}
    out["bans"] = [{"championId": b.get("championId"), "pickTurn": b.get("pickTurn")}
                   for b in team.get("bans") or [] if isinstance(b, dict)]
    objectives = team.get("objectives")
    if isinstance(objectives, dict):
        out["objectives"] = {name: {"first": bool(o.get("first")), "kills": o.get("kills", 0)}
                             for name, o in objectives.items() if isinstance(o, dict)}
    if isinstance(team.get("feats"), dict):
        out["feats"] = team["feats"]
    return out


def trim_match(raw: dict, puuids: dict, keys: set) -> dict:
    """Stored match file from a raw match-v5 match."""
    info = raw.get("info") or {}
    participants = [p for p in info.get("participants") or [] if isinstance(p, dict)]
    duration = duration_seconds(info)
    start = info.get("gameStartTimestamp") or info.get("gameCreation") or 0
    end = info.get("gameEndTimestamp") or (start + duration * 1000)
    return {
        "schema": store.MATCH_SCHEMA,
        "id": raw.get("metadata", {}).get("matchId") or f"{info.get('platformId')}_{info.get('gameId')}",
        "queueId": info.get("queueId"),
        "mapId": info.get("mapId"),
        "gameVersion": info.get("gameVersion"),
        "start": int(start),
        "end": int(end),
        "duration": duration,
        "result": info.get("endOfGameResult"),
        "remake": any(p.get("gameEndedInEarlySurrender") for p in participants),
        "teams": [trim_team(t) for t in info.get("teams") or [] if isinstance(t, dict)],
        "participants": [trim_participant(p, puuids, keys) for p in participants],
    }


def frame_row(pf: dict) -> list:
    pos = pf.get("position") or {}
    dmg = pf.get("damageStats") or {}
    return [pos.get("x"), pos.get("y"), pf.get("totalGold"), pf.get("currentGold"), pf.get("xp"), pf.get("level"),
            pf.get("minionsKilled"), pf.get("jungleMinionsKilled"),
            dmg.get("totalDamageDoneToChampions"), dmg.get("totalDamageTaken")]


def trim_event(event: dict):
    fields = EVENT_FIELDS.get(event.get("type"))
    if fields is None:
        return None
    out = {"t": event.get("timestamp"), "type": event["type"]}
    for field in fields:
        value = event.get(field)
        if value is None or value == []:
            continue
        out[field] = value
    pos = event.get("position")
    if isinstance(pos, dict):
        out["x"], out["y"] = pos.get("x"), pos.get("y")
    return out


def trim_timeline(raw: dict, match_id: str) -> dict:
    """Stored timeline file: one row per participant per frame plus the kept events."""
    info = raw.get("info") or {}
    ids = sorted(int(p["participantId"]) for p in info.get("participants") or []
                 if isinstance(p, dict) and p.get("participantId") is not None) or list(range(1, 11))
    times, rows, events, items = [], [], [], []
    skills = {str(pid): "" for pid in ids}
    for frame in info.get("frames") or []:
        pfs = frame.get("participantFrames") or {}
        times.append(frame.get("timestamp"))
        rows.append([frame_row(pfs.get(str(pid)) or {}) for pid in ids])
        for event in frame.get("events") or []:
            kind = event.get("type")
            if kind in ITEM_ACTIONS:
                row = [event.get("timestamp"), event.get("participantId"), ITEM_ACTIONS[kind]]
                row += [event.get("beforeId"), event.get("afterId")] if kind == "ITEM_UNDO" else [event.get("itemId")]
                items.append(row)
            elif kind == "SKILL_LEVEL_UP":
                pid = str(event.get("participantId"))
                letter = SKILL_LETTERS.get(event.get("skillSlot"))
                if letter and pid in skills:
                    skills[pid] += letter
            else:
                kept = trim_event(event)
                if kept:
                    events.append(kept)
    return {
        "schema": store.TIMELINE_SCHEMA,
        "id": match_id,
        "frameInterval": info.get("frameInterval"),
        "participantIds": ids,
        "frameFields": list(FRAME_FIELDS),
        "frameTimes": times,
        "frames": rows,
        "events": events,
        "items": items,
        "skills": skills,
    }


def ingest(client, match_route: str, data_dir: Path, match_ids, puuids: dict, keys: set,
           cache: dict, quota: int) -> dict:
    """Write missing or old-schema match / timeline files, at most `quota` matches per call.

    `match_ids` goes newest first; `cache` holds raw matches already downloaded in this run.
    Returns counters: matches completed, matches that failed, files written, matches still pending.
    """
    base = f"https://{match_route}.api.riotgames.com/lol/match/v5/matches"
    todo = [(mid, *store.pending(data_dir, mid)) for mid in match_ids]
    todo = [t for t in todo if t[1] or t[2]]
    written, failed, files = 0, 0, 0
    for match_id, need_match, need_timeline in todo[:quota]:
        if need_match:
            raw = cache.get(match_id) or client.get(f"{base}/{match_id}")
            if raw is None:
                failed += 1
                continue
            cache[match_id] = raw
            store.write_json(store.match_path(data_dir, match_id), trim_match(raw, puuids, keys))
            files += 1
        if need_timeline:
            raw_tl = client.get(f"{base}/{match_id}/timeline")
            if raw_tl is None:
                failed += 1
                continue
            store.write_json(store.timeline_path(data_dir, match_id), trim_timeline(raw_tl, match_id))
            files += 1
        written += 1
    return {"written": written, "failed": failed, "files": files, "pending": len(todo) - written}
