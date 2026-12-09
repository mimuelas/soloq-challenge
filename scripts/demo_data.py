#!/usr/bin/env python3
"""
Genera docs/data/demo.json: un reto inventado con el mismo formato que state.json.
La web lo usa con ?demo (por ejemplo https://tu-usuario.github.io/tu-repo/?demo).

Demo v2: also writes docs/data/demo/ with the same layout as docs/data/ (matches/<id>.json for every
demo game, timelines/<id>.json for the latest DEMO_TIMELINES games and the remake, derived/<id>.json
and stats.json computed by scripts/soloq/derive.py). Every name is invented (`Jugador N#DEMO`).
Dates are the real ones of the run; the web shifts demo.json dates on load (shiftDemo in
docs/js/shared.js), so pages that read docs/data/demo/ must apply the same shift.

    python scripts/demo_data.py
"""
from __future__ import annotations

import json
import random
import zlib
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "demo.json"
DEMO_DIR = ROOT / "docs" / "data" / "demo"
DEMO_TIMELINES = 12

sys.path.insert(0, str(ROOT / "scripts"))
from soloq import derive, ingest, store  # noqa: E402

TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"]
DIVS = ["IV", "III", "II", "I"]

# nombre, Riot ID, puntuacion inicial, prob. de ganar, rol, campeones, icono
PLAYERS = [
    ("Kaiser", "Kaiser#DEMO", 1440, 0.56, "MIDDLE", ["Ahri", "Syndra", "Orianna", "Sylas"], 4),
    ("Torpedo", "Torpedo#DEMO", 1615, 0.51, "JUNGLE", ["LeeSin", "Viego", "Vi", "Graves"], 7),
    ("Nebulosa", "Nebulosa#DEMO", 1170, 0.59, "BOTTOM", ["Jinx", "Caitlyn", "Ezreal", "Kaisa"], 12),
    ("Pistacho", "Pistacho#DEMO", 1205, 0.53, "UTILITY", ["Thresh", "Nautilus", "Lulu", "Leona"], 23),
    ("Garbanzo", "Garbanzo#DEMO", 1560, 0.46, "TOP", ["Darius", "Garen", "Ornn", "Sett"], 28),
]
# Rol secundario y sus campeones: a veces juegan fuera de su rol (para las estadisticas por rol).
SECOND = {
    "Kaiser": ("TOP", ["Jayce", "Gragas"]),
    "Torpedo": ("MIDDLE", ["Viktor", "Akali"]),
    "Nebulosa": ("MIDDLE", ["Lux", "Ziggs"]),
    "Pistacho": ("BOTTOM", ["MissFortune", "Ashe"]),
    "Garbanzo": ("JUNGLE", ["Warwick", "Amumu"]),
}
SECOND_SHARE = 0.25
ROLE = {  # kills, muertes, asistencias, cs/min, vision/min, dano/min
    "MIDDLE": (6.5, 4.2, 7, 7.3, 0.7, 820),
    "JUNGLE": (6, 4.8, 8, 5.9, 1.2, 640),
    "BOTTOM": (7.5, 4.3, 6.5, 8.0, 0.6, 880),
    "UTILITY": (2, 5, 14, 1.2, 2.3, 360),
    "TOP": (5, 5, 5, 7.0, 0.6, 700),
}


# Ping kinds of match-v5 and the most a demo player sends of each in a game.
PING_TOPS = (("allInPings", 2), ("assistMePings", 4), ("basicPings", 3), ("commandPings", 12), ("dangerPings", 3),
             ("enemyMissingPings", 5), ("enemyVisionPings", 3), ("getBackPings", 3), ("holdPings", 2),
             ("needVisionPings", 2), ("onMyWayPings", 10), ("pushPings", 2), ("retreatPings", 3),
             ("visionClearedPings", 2))


def rank_of(score: int) -> dict:
    score = max(0, score)
    return {"tier": TIERS[min(6, score // 400)], "division": DIVS[(score % 400) // 100], "lp": score % 100}


def ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def ddragon_version() -> str:
    try:
        with urllib.request.urlopen("https://ddragon.leagueoflegends.com/api/versions.json", timeout=10) as r:
            return json.load(r)[0]
    except Exception:  # noqa: BLE001
        return "16.23.1"


# ---------- demo v2: full matches, timelines and stats ----------

LANES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]
OTHER_CHAMPS = {
    "TOP": ["Malphite", "Fiora", "Camille", "Renekton", "Shen", "Aatrox", "Mordekaiser", "Teemo"],
    "JUNGLE": ["Hecarim", "Kayn", "Ekko", "Diana", "Nocturne", "Warwick", "Elise", "Shaco"],
    "MIDDLE": ["Zed", "Yasuo", "Lux", "Veigar", "Annie", "Katarina", "Talon", "Malzahar"],
    "BOTTOM": ["Ashe", "Vayne", "Tristana", "Draven", "Lucian", "Samira", "Varus", "Sivir"],
    "UTILITY": ["Morgana", "Janna", "Soraka", "Blitzcrank", "Pyke", "Rakan", "Brand", "Bard"],
}
# Where each lane stands between minutes 2 and 14 (blue side; red is mirrored by the diagonal).
LANE_SPOT = {"TOP": (1800, 11800), "JUNGLE": (3900, 7600), "MIDDLE": (6700, 6900), "BOTTOM": (11700, 1900),
             "UTILITY": (11300, 2300)}
SPELLS = {"TOP": 12, "JUNGLE": 11, "MIDDLE": 14, "BOTTOM": 7, "UTILITY": 14}
ITEMS = [3031, 3071, 3078, 3089, 3153, 3157, 3742, 3065, 6672, 6653, 3110, 4005, 3190, 3107, 6692, 3036]
BOOTS = [3006, 3009, 3020, 3047, 3111, 3158]
MONSTER_SPOT = {"DRAGON": (9850, 4400), "BARON_NASHOR": (5000, 10400), "RIFTHERALD": (5000, 10400),
                "HORDE": (5000, 10400)}
DRAGONS = ["FIRE_DRAGON", "EARTH_DRAGON", "AIR_DRAGON", "WATER_DRAGON", "HEXTECH_DRAGON", "CHEMTECH_DRAGON"]


def spot_for(role: str, team: int, r: random.Random, late: bool):
    if late:
        x, y = r.gauss(7400, 2600), r.gauss(7400, 2600)
    else:
        x, y = LANE_SPOT[role]
        if team == 200:
            x, y = 14700 - y, 14700 - x  # mirror over the anti-diagonal: red side of the same lane
        x, y = x + r.gauss(0, 500), y + r.gauss(0, 500)
    return int(min(14700, max(100, x))), int(min(14700, max(100, y)))


def other_line(role: str, win: bool, minutes: float, r: random.Random) -> dict:
    k0, d0, a0, cs0, v0, dmg0 = ROLE[role]
    boost = 1.2 if win else 0.85
    return {"kills": max(0, round(r.gauss(k0 * boost * 0.8, 2))), "deaths": max(0, round(r.gauss(d0 / boost, 1.6))),
            "cs": max(0, round(r.gauss(cs0, 0.8) * minutes)), "vision": max(0, round(r.gauss(v0, 0.25) * minutes)),
            "damage": max(0, round(r.gauss(dmg0, 110) * minutes)), "gold": round(r.gauss(400, 35) * minutes)}


def demo_match(match_id: str, end_ms: int, duration: int, entries: list, r: random.Random, with_timeline: bool):
    """Stored match (and timeline) for one demo game. `entries` = [(key, riotId, summary)] of the challenge
    players in it; their summary (k/d/a, cs, gold, damage, champion, role, team, win) is kept as is."""
    minutes = duration / 60
    remake = any(s.get("remake") for _, _, s in entries)
    first = entries[0][2]
    blue_win = first["win"] if first["team"] == 100 else not first["win"]
    slots = {}  # participantId -> dict
    for key, riot_id, s in entries:
        base = 1 if s["team"] == 100 else 6
        role = s["position"] if s["position"] in LANES else "MIDDLE"
        pid = base + LANES.index(role)
        if pid in slots:  # two challenge players in the same role and team: move one to a free role
            pid = next(base + i for i in range(5) if base + i not in slots)
            s["position"] = LANES[pid - base]
        slots[pid] = {"key": key, "riotId": riot_id, "s": s}
    taken = {x["s"]["champion"] for x in slots.values()}
    stamp = int(match_id.split("_")[1])
    parts = []
    for pid in range(1, 11):
        team = 100 if pid <= 5 else 200
        role = LANES[(pid - 1) % 5]
        win = (team == 100) == blue_win and not remake
        if pid in slots:
            s = slots[pid]["s"]
            line = {"kills": s["kills"], "deaths": s["deaths"], "assists": s["assists"], "cs": s["cs"],
                    "vision": s["vision"], "damage": s["damage"], "gold": s["gold"]}
            champ = s["champion"]
        else:
            line = other_line(role, win, minutes, r) if not remake else {
                "kills": 0, "deaths": 0, "cs": r.randint(0, 12), "vision": 0, "damage": r.randint(0, 300), "gold": 600}
            champ = r.choice([c for c in OTHER_CHAMPS[role] if c not in taken])
            taken.add(champ)
        parts.append({"pid": pid, "team": team, "role": role, "win": win, "line": line, "champ": champ,
                      "slot": slots.get(pid)})
    by_pid = {p["pid"]: p for p in parts}
    fixed = set(slots)

    # Kill events: challenge players keep their exact kills, deaths and assists.
    events = []
    t_lo, t_hi = 90_000, max(91_000, duration * 1000 - 20_000)

    def add_kill(killer, victim):
        events.append({"killer": killer, "victim": victim, "assist": set(), "t": r.randint(t_lo, t_hi)})

    if not remake:
        for p in parts:
            enemies = [q["pid"] for q in parts if q["team"] != p["team"] and q["pid"] not in fixed]
            if p["pid"] in fixed:
                for _ in range(p["line"]["kills"]):
                    add_kill(p["pid"], r.choice(enemies))
                for _ in range(p["line"]["deaths"]):
                    add_kill(r.choice(enemies), p["pid"])
            else:
                for _ in range(p["line"]["kills"]):
                    add_kill(p["pid"], r.choice(enemies))
        for p in parts:
            mates = [q["pid"] for q in parts if q["team"] == p["team"] and q["pid"] != p["pid"]]
            if p["pid"] in fixed:
                need = p["line"]["assists"]
                pool = [e for e in events if e["killer"] in mates]
                free_mates = [m for m in mates if m not in fixed]
                enemies = [q["pid"] for q in parts if q["team"] != p["team"] and q["pid"] not in fixed]
                while len(pool) < need:
                    add_kill(r.choice(free_mates), r.choice(enemies))
                    pool.append(events[-1])
                for e in r.sample(pool, need):
                    e["assist"].add(p["pid"])
            else:
                for e in events:
                    if e["killer"] in mates and r.random() < 0.45:
                        e["assist"].add(p["pid"])
        events.sort(key=lambda e: e["t"])
    for p in parts:  # totals of the other players follow the events
        if p["pid"] not in fixed:
            p["line"]["kills"] = sum(1 for e in events if e["killer"] == p["pid"])
            p["line"]["deaths"] = sum(1 for e in events if e["victim"] == p["pid"])
            p["line"]["assists"] = sum(1 for e in events if p["pid"] in e["assist"])

    # Epic monsters and towers.
    monsters = []
    if not remake:
        win_team, lose_team = (100, 200) if blue_win else (200, 100)
        for i in range(r.randint(2, 5)):
            team = win_team if r.random() < 0.65 else lose_team
            t = 300_000 + i * 330_000 + r.randint(0, 60_000)
            if t < duration * 1000:
                monsters.append(("DRAGON", DRAGONS[r.randrange(6)], team, t))
        for i in range(r.randint(3, 6)):
            monsters.append(("HORDE", None, win_team if r.random() < 0.6 else lose_team, 330_000 + i * 20_000))
        if duration > 16 * 60:
            monsters.append(("RIFTHERALD", None, win_team if r.random() < 0.6 else lose_team, 900_000))
        if duration > 26 * 60:
            monsters.append(("BARON_NASHOR", None, win_team, 1_500_000 + r.randint(0, 120_000)))
        towers = {win_team: r.randint(7, 11), lose_team: r.randint(1, 5)}
    else:
        towers = {100: 0, 200: 0}

    out_parts = []
    for p in parts:
        line, role, team = p["line"], p["role"], p["team"]
        mates_kills = sum(by_pid[q]["line"]["kills"] for q in by_pid if by_pid[q]["team"] == team)
        jungle = role == "JUNGLE"
        epic = sum(1 for kind, _, tm, _ in monsters if tm == team)
        part = {"riotId": p["slot"]["riotId"] if p["slot"] else f"Jugador {stamp % 997 + p['pid']}#DEMO",
                "participantId": p["pid"], "teamId": team, "championName": p["champ"],
                "champLevel": max(1, min(18, round(minutes / 1.9) + r.randint(-1, 2))) if not remake else 2,
                "teamPosition": role, "individualPosition": role, "win": p["win"],
                "kills": line["kills"], "deaths": line["deaths"], "assists": line["assists"],
                "doubleKills": 1 if line["kills"] >= 4 else 0, "tripleKills": 1 if line["kills"] >= 9 else 0,
                "quadraKills": 0, "pentaKills": 0,
                "largestMultiKill": 2 if line["kills"] >= 4 else min(1, line["kills"]),
                "largestKillingSpree": min(line["kills"], r.randint(0, 6)), "firstBloodKill": False,
                "totalMinionsKilled": round(line["cs"] * (0.15 if jungle else 1)),
                "neutralMinionsKilled": round(line["cs"] * 0.85) if jungle else r.randint(0, 8),
                "goldEarned": line["gold"], "goldSpent": max(0, line["gold"] - r.randint(100, 900)),
                "totalDamageDealtToChampions": line["damage"],
                "totalDamageTaken": round(line["damage"] * r.uniform(0.8, 1.6)),
                "damageSelfMitigated": round(line["damage"] * r.uniform(0.3, 1.4)),
                "damageDealtToBuildings": r.randint(0, 6000) if not remake else 0,
                "damageDealtToObjectives": r.randint(0, 20000) if not remake else 0,
                "totalHealsOnTeammates": r.randint(1500, 9000) if role == "UTILITY" and not remake else 0,
                "totalDamageShieldedOnTeammates": r.randint(0, 6000) if role == "UTILITY" and not remake else 0,
                "timeCCingOthers": r.randint(5, 45) if not remake else 0,
                "visionScore": line["vision"], "wardsPlaced": round(line["vision"] * 0.45),
                "wardsKilled": round(line["vision"] * 0.12), "detectorWardsPlaced": round(line["vision"] * 0.08),
                "turretKills": 0, "turretTakedowns": min(towers[team], r.randint(0, 4)),
                "inhibitorTakedowns": 0, "dragonKills": 0, "baronKills": 0, "objectivesStolen": 0,
                "totalTimeSpentDead": line["deaths"] * r.randint(15, 40), "summoner1Id": 4,
                "summoner2Id": SPELLS[role], "gameEndedInEarlySurrender": remake, "gameEndedInSurrender": False,
                "items": [r.choice(ITEMS) for _ in range(5)] + [r.choice(BOOTS), 3340],
                "challenges": {"kda": round((line["kills"] + line["assists"]) / max(1, line["deaths"]), 3),
                               "killParticipation": round((line["kills"] + line["assists"]) / mates_kills, 3)
                               if mates_kills else 0,
                               "soloKills": r.randint(0, max(0, line["kills"] // 3)),
                               "turretPlatesTaken": r.randint(0, 4) if role != "JUNGLE" and not remake else 0,
                               "skillshotsHit": r.randint(5, 120), "skillshotsDodged": r.randint(2, 40),
                               "controlWardsPlaced": round(line["vision"] * 0.08),
                               "dragonTakedowns": epic}}
        # Pings from their own seed so adding them leaves every other demo number as it was.
        pr = random.Random(f"{match_id}-pings-{p['pid']}")
        mood = 3 if p["slot"] and p["slot"]["key"].startswith(("garbanzo", "kaiser")) else 1
        part["pings"] = {kind: pr.randint(0, top * mood) for kind, top in PING_TOPS}  # stored shape (see ingest)
        if p["slot"]:
            part["key"] = p["slot"]["key"]
            s = p["slot"]["s"]
            part["largestMultiKill"] = s.get("multikill", part["largestMultiKill"])
            part["pentaKills"] = s.get("pentas", 0)
            if part["largestMultiKill"] >= 3:
                part["tripleKills"] = max(1, part["tripleKills"])
        out_parts.append(part)

    start_ms = end_ms - duration * 1000
    teams = []
    for team in (100, 200):
        kills = sum(1 for e in events if by_pid[e["killer"]]["team"] == team)
        objectives = {"champion": {"first": False, "kills": kills},
                      "tower": {"first": False, "kills": towers[team]}}
        for kind, name in (("DRAGON", "dragon"), ("BARON_NASHOR", "baron"), ("RIFTHERALD", "riftHerald"),
                           ("HORDE", "horde")):
            objectives[name] = {"first": False, "kills": sum(1 for k, _, tm, _ in monsters if k == kind and tm == team)}
        teams.append({"teamId": team, "win": (team == 100) == blue_win and not remake,
                      "bans": [{"championId": -1, "pickTurn": i + 1} for i in range(5)], "objectives": objectives})
    match = {"schema": store.MATCH_SCHEMA, "id": match_id, "queueId": 420, "mapId": 11, "gameVersion": "16.23.1",
             "start": start_ms, "end": end_ms, "duration": duration,
             "result": "GameComplete", "remake": remake, "teams": teams, "participants": out_parts}
    if not with_timeline:
        return match, None

    # Timeline: one frame per minute, gold / cs / xp growing to the final values, lane positions early.
    total_minutes = int(minutes)
    frame_times = [m * 60_000 + 11 * m for m in range(total_minutes + 1)] + [duration * 1000]
    rows = []
    for t in frame_times:
        m = t / 60_000
        frac = min(1.0, m / minutes) if minutes else 1.0
        row = []
        for part, p in zip(out_parts, parts):
            x, y = spot_for(p["role"], p["team"], r, late=m > 14) if m >= 1 else (
                (500, 500) if p["team"] == 100 else (14200, 14200))
            gold = round(500 + (part["goldEarned"] - 500) * frac ** 1.15 * r.uniform(0.95, 1.05))
            xp = round(18_000 * frac ** 1.1 * (part["champLevel"] / 18) * r.uniform(0.95, 1.05))
            lane_cs = round(part["totalMinionsKilled"] * frac * r.uniform(0.9, 1.1))
            jungle_cs = round(part["neutralMinionsKilled"] * frac * r.uniform(0.9, 1.1))
            row.append([x, y, gold, r.randint(0, 900), xp, max(1, round(part["champLevel"] * frac)), lane_cs,
                        jungle_cs, round(part["totalDamageDealtToChampions"] * frac),
                        round(part["totalDamageTaken"] * frac)])
        rows.append(row)
    tl_events = []
    for e in events:
        victim = by_pid[e["victim"]]
        x, y = spot_for(victim["role"], victim["team"], r, late=e["t"] > 14 * 60_000)
        ev = {"t": e["t"], "type": "CHAMPION_KILL", "killerId": e["killer"], "victimId": e["victim"]}
        if e["assist"]:
            ev["assistingParticipantIds"] = sorted(e["assist"])
        ev.update({"bounty": 300, "shutdownBounty": 0, "x": x, "y": y})
        tl_events.append(ev)
    for kind, sub, team, t in monsters:
        if t >= duration * 1000:
            continue
        jungler = 2 if team == 100 else 7
        mates = [pid for pid in range(1, 11) if (pid <= 5) == (team == 100) and pid != jungler]
        x, y = MONSTER_SPOT[kind]
        ev = {"t": t, "type": "ELITE_MONSTER_KILL", "killerId": jungler, "killerTeamId": team, "monsterType": kind}
        if sub:
            ev["monsterSubType"] = sub
        ev.update({"assistingParticipantIds": sorted(r.sample(mates, r.randint(0, 3))), "x": x, "y": y})
        tl_events.append(ev)
    tl_events.append({"t": duration * 1000, "type": "GAME_END", "winningTeam": 100 if blue_win else 200})
    tl_events.sort(key=lambda e: e["t"])
    timeline = {"schema": store.TIMELINE_SCHEMA, "id": match_id, "frameInterval": 60000,
                "participantIds": list(range(1, 11)), "frameFields": list(ingest.FRAME_FIELDS),
                "frameTimes": frame_times, "frames": rows, "events": tl_events,
                "items": [[0, pid, "buy", 1055] for pid in range(1, 11)],
                "skills": {str(pid): "QWEQQRQWQWRWWEEREE"[:max(1, out_parts[pid - 1]["champLevel"])]
                           for pid in range(1, 11)}}
    return match, timeline


def write_demo_v2(state: dict) -> dict:
    """docs/data/demo/: matches, timelines, derived and stats.json for the demo state."""
    for sub in ("matches", "timelines", "derived"):
        for old in (DEMO_DIR / sub).glob("*.json"):
            old.unlink()
    games = {}
    for p in state["players"]:
        for m in p["matches"]:
            games.setdefault(m["id"], []).append((p["key"], p["riotId"], m))
    order = sorted(games, key=lambda mid: (games[mid][0][2]["end"], mid))
    with_tl = set(order[-DEMO_TIMELINES:]) | {mid for mid in order if any(s["remake"] for _, _, s in games[mid])}
    for mid in order:
        entries = games[mid]
        s = entries[0][2]
        match, timeline = demo_match(mid, s["end"], s["duration"], entries, random.Random(mid), mid in with_tl)
        store.write_json(store.match_path(DEMO_DIR, mid), match)
        if timeline:
            store.write_json(store.timeline_path(DEMO_DIR, mid), timeline)
    return derive.run(DEMO_DIR, state)


LIVE_SOLO, LIVE_FLEX = "7412999001", "7412999002"


def demo_live(seen: datetime) -> list:
    """«Jugando ahora» at the last pass: Kaiser in soloQ with Ahri, Garbanzo in flex with Darius."""
    def entry(key, champion_id, queue, minutes, game_id):
        return {"key": key, "championId": champion_id, "queueId": queue, "soloQ": queue == 420,
                "gameStart": iso(seen - timedelta(minutes=minutes, seconds=150)), "gameLength": minutes * 60,
                "seenAt": iso(seen), "gameId": game_id}
    return [entry("kaiser#demo", 103, 420, 14, LIVE_SOLO), entry("garbanzo#demo", 122, 440, 22, LIVE_FLEX)]


# Invented players of the two live demo games: (riotId, team, champion, spells, skin, soloQ rank or None,
# wins, losses, flags, level, mastery points with this champion (None = never played), its place in their
# mastery list, recent results newest first ("W"/"L"), recent champion share, usual role, days since last game).
LIVE_PEOPLE = {
    LIVE_SOLO: [
        ("Croqueta Feroz#DEMO", 100, 122, (4, 12), 0, ("PLATINUM", "II", 61), 132, 118, {}, 211, 310000, 1, "WLWWLWLWWL", 0.8, "TOP", 0),
        ("Bocadillo#DEMO", 100, 64, (11, 4), 0, ("EMERALD", "IV", 12), 88, 71, {"hotStreak": True}, 176, 95000, 2, "WWWWWLWLLW", 0.3, "JUNGLE", 0),
        ("kaiser#demo", 100, 103, (4, 14), 0, None, 0, 0, {}, 0, 142000, 1, "", 0, "MIDDLE", 0),
        ("Pan Con Tomate#DEMO", 100, 222, (7, 4), 0, ("PLATINUM", "III", 34), 59, 62, {}, 98, 21000, 4, "LLLLWWLWLW", 0.2, "BOTTOM", 0),
        ("Gazpacho#DEMO", 100, 412, (4, 3), 0, ("PLATINUM", "I", 77), 140, 129, {"veteran": True}, 302, 188000, 1, "WWWWWLWLLW", 0.5, "UTILITY", 0),
        ("Fabada Asturiana#DEMO", 200, 86, (12, 4), 0, ("GOLD", "I", 88), 201, 204, {"veteran": True}, 388, 64000, 3, "LWLWWLWLWL", 0.2, "TOP", 0),
        ("Churro Veloz#DEMO", 200, 254, (11, 4), 0, ("EMERALD", "II", 45), 33, 13, {}, 41, 52000, 1, "WWWLWWWWLW", 0.6, "JUNGLE", 0),
        ("Pulpo a Feira#DEMO", 200, 157, (4, 14), 0, ("PLATINUM", "I", 20), 77, 80, {}, 154, 600, 40, "WLLWLWWLWL", 0.0, "TOP", 0),
        ("Salmorejo#DEMO", 200, 51, (7, 4), 0, ("PLATINUM", "IV", 5), 41, 37, {"freshBlood": True}, 120, 231000, 1, "WLWLWWLWWL", 0.6, "BOTTOM", 0),
        ("Paella Mixta#DEMO", 200, 117, (4, 3), 0, None, 0, 0, {}, 260, 44000, 2, "LWLWLLWW", 0.4, "UTILITY", 21),
    ],
    LIVE_FLEX: [
        ("garbanzo#demo", 100, 122, (4, 12), 0, None, 0, 0, {}, 0, 80000, 1, "", 0, "TOP", 0),
        ("Tortilla Sin Cebolla#DEMO", 100, 59, (11, 4), 0, ("GOLD", "III", 40), 50, 48, {}, 90, 30000, 2, "", 0, "JUNGLE", 0),
        ("Tortilla Con Cebolla#DEMO", 100, 99, (4, 14), 0, ("GOLD", "II", 12), 61, 60, {}, 101, 12000, 5, "", 0, "MIDDLE", 0),
        ("Calamares#DEMO", 100, 21, (7, 4), 0, ("SILVER", "I", 66), 80, 71, {}, 87, 40000, 1, "", 0, "BOTTOM", 0),
        ("Callos#DEMO", 100, 25, (4, 3), 0, ("GOLD", "IV", 3), 33, 35, {}, 66, 9000, 3, "", 0, "UTILITY", 0),
        ("Torrezno#DEMO", 200, 266, (4, 12), 0, ("GOLD", "I", 70), 120, 101, {}, 230, 55000, 1, "", 0, "TOP", 0),
        ("Morcilla#DEMO", 200, 120, (11, 4), 0, ("GOLD", "II", 51), 70, 66, {}, 140, 70000, 1, "", 0, "JUNGLE", 0),
        ("Cachopo#DEMO", 200, 7, (4, 14), 0, ("PLATINUM", "IV", 0), 40, 31, {}, 99, 20000, 2, "", 0, "MIDDLE", 0),
        ("Migas#DEMO", 200, 222, (7, 4), 0, ("GOLD", "III", 22), 55, 58, {}, 77, 18000, 3, "", 0, "BOTTOM", 0),
        ("Pisto#DEMO", 200, 89, (4, 3), 0, ("SILVER", "II", 80), 35, 40, {}, 50, 7000, 4, "", 0, "UTILITY", 0),
    ],
}
KEYSTONES = {122: (8010, 8000, 8400), 64: (8010, 8000, 8100), 103: (8112, 8100, 8200), 222: (8008, 8000, 8100),
             412: (8439, 8400, 8300), 86: (8010, 8000, 8400), 254: (8010, 8000, 8100), 157: (8008, 8000, 8400),
             51: (8021, 8000, 8100), 117: (8214, 8200, 8300)}
ROLE_CHAMPS = {"TOP": [122, 86, 266], "JUNGLE": [64, 254, 120], "MIDDLE": [103, 157, 7], "BOTTOM": [222, 51, 21],
               "UTILITY": [412, 117, 89]}


class DemoRiot:
    """Answers the live analysis requests for the invented players (fake PUUIDs, never written)."""

    def __init__(self, people: dict, now: datetime):
        self.calls = 0
        self.people = people  # puuid -> row
        self.now = now
        self.matches: dict = {}
        self.duo = ("Bocadillo#DEMO", "Gazpacho#DEMO")

    def _ids(self, puuid):
        return [f"EUW1_{7413000000 + zlib.crc32(puuid.encode()) % 100000 * 10 + i}" for i in range(len(self.people[puuid][12]))]

    def get(self, url: str):
        self.calls += 1
        puuid = url.split("/by-puuid/")[1].split("/")[0].split("?")[0] if "/by-puuid/" in url else None
        if "/entries/by-puuid/" in url:
            row = self.people[puuid]
            out = []
            if row[5]:
                tier, div, lp = row[5]
                out.append({"queueType": "RANKED_SOLO_5x5", "tier": tier, "rank": div, "leaguePoints": lp,
                            "wins": row[6], "losses": row[7], "veteran": False, "inactive": False, "freshBlood": False,
                            "hotStreak": False, **row[8]})
            else:
                out.append({"queueType": "RANKED_FLEX_SR", "tier": "GOLD", "rank": "II", "leaguePoints": 30,
                            "wins": 20, "losses": 15})
            return out
        if "/champion-masteries/by-puuid/" in url:
            row = self.people[puuid]
            champ, points, place = row[2], row[10], row[11]
            # 60 real champion ids, enough for any place in LIVE_PEOPLE
            pool = [c for c in range(1, 160) if c != champ and c not in (47, 46, 49, 65, 66, 70, 71, 73, 87, 88, 93,
                                                                       94, 95, 97, 100, 108, 109, 116, 118, 124, 125,
                                                                       128, 129, 130, 132, 135, 137, 138, 139, 140,
                                                                       142, 144, 146, 148, 149, 151, 152, 153, 155,
                                                                       156, 158, 159)][:60]
            place = min(place, len(pool))
            low = points if points is not None else 900
            # the champions above this one (more points, falling but always positive), then a long tail below
            above = [{"championId": c, "championLevel": max(1, 30 - i), "championPoints": int(low + 600000 * 0.8 ** i),
                      "lastPlayTime": 1} for i, c in enumerate(pool[:max(0, place - 1)])]
            tail = [{"championId": c, "championLevel": 1, "championPoints": max(1, low // (i + 2)), "lastPlayTime": 1}
                    for i, c in enumerate(pool[max(0, place - 1):])]
            if points is None:
                return above + tail
            cur = {"championId": champ, "championLevel": max(1, min(60, points // 12000)), "championPoints": points,
                   "lastPlayTime": int((self.now - timedelta(days=2 + place)).timestamp() * 1000),
                   "milestoneGrades": ["A", "S-", "B+", "A+"][: 1 + place % 4]}
            return above + [cur] + tail
        if "/ids?" in url:
            return self._ids(puuid)
        mid = url.rsplit("/", 1)[1]
        for pu, row in self.people.items():
            ids = self._ids(pu)
            if mid in ids:
                i = ids.index(mid)
                return self._match(mid, pu, row, i)
        return None

    def _match(self, mid, puuid, row, i):
        results, share, role, gap = row[12], row[13], row[14], row[15]
        win = results[i] == "W"
        champ = row[2] if (i * 37 % 10) / 10 < share else ROLE_CHAMPS[role][(i + 1) % 3]
        end = self.now - timedelta(days=gap, hours=3 + i * 7)
        parts = [{"puuid": puuid, "riotIdGameName": row[0].split("#")[0], "riotIdTagline": "DEMO", "teamId": 100,
                  "championId": champ, "championName": "", "teamPosition": role, "win": win,
                  "kills": 3 + (i * 5 % 9) + (4 if win else 0), "deaths": 2 + (i * 3 % 6) + (0 if win else 3),
                  "assists": 4 + (i * 7 % 11), "totalMinionsKilled": 150 + i * 9, "neutralMinionsKilled": 8,
                  "summonerLevel": row[9], "gameEndedInEarlySurrender": False}]
        if row[0] in self.duo and i in (0, 2, 3):
            other = self.duo[1] if row[0] == self.duo[0] else self.duo[0]
            opu = next(p for p, r in self.people.items() if r[0] == other)
            parts.append({**parts[0], "puuid": opu, "riotIdGameName": other.split("#")[0],
                          "teamPosition": self.people[opu][14], "summonerLevel": self.people[opu][9]})
        return {"metadata": {"matchId": mid}, "info": {"gameDuration": 1500 + i * 60, "queueId": 420,
                "gameEndTimestamp": int(end.timestamp() * 1000), "participants": parts}}


def write_demo_live(state: dict, seen: datetime) -> None:
    """docs/data/demo/live/<gameId>.json for the two live demo games, through the real analysis code
    (scripts/soloq/live_analysis.py) with invented answers: the soloQ game complete, the flex one halfway."""
    from soloq import live_analysis

    live_dir = DEMO_DIR / "live"
    for old in live_dir.glob("*.json"):
        old.unlink()
    # one of Kaiser's past rivals sits in this game (the «ya jugó con…» tag)
    rival = None
    for path in sorted((DEMO_DIR / "matches").glob("*.json"), reverse=True):
        m = json.loads(path.read_text(encoding="utf-8"))
        me = next((x for x in m["participants"] if x.get("key") == "kaiser#demo"), None)
        if me and not m.get("remake"):
            rival = next(x["riotId"] for x in m["participants"] if not x.get("key") and x["teamId"] != me["teamId"])
            break
    games, puuids, people = {}, {}, {}
    entries = {e["gameId"]: e for e in state["live"]}
    for gid, rows in LIVE_PEOPLE.items():
        e = entries[gid]
        parts = []
        for n, row in enumerate(rows):
            if rival and row[0] == "Fabada Asturiana#DEMO":
                row = (rival,) + row[1:]
            key = row[0] if row[0].endswith("#demo") else None
            riot_id = next((p["riotId"] for p in state["players"] if p["key"] == key), row[0])
            puuid = f"demo-{gid}-{n}"
            people[puuid] = row
            if key:
                puuids[puuid] = key
            ks = KEYSTONES.get(row[2], (8010, 8000, 8400))
            parts.append({"puuid": puuid, "riotId": riot_id, "teamId": row[1], "championId": row[2],
                          "spell1Id": row[3][0], "spell2Id": row[3][1], "lastSelectedSkinIndex": row[4],
                          "profileIconId": 20 + n, "bot": False,
                          "perks": {"perkIds": [ks[0]], "perkStyle": ks[1], "perkSubStyle": ks[2]}})
        start = datetime.fromisoformat(e["gameStart"].replace("Z", "+00:00"))
        games[gid] = {"gameId": int(gid), "mapId": 11, "gameMode": "CLASSIC", "gameType": "MATCHED",
                      "platformId": "EUW1", "gameQueueConfigId": e["queueId"],
                      "gameStartTime": int(start.timestamp() * 1000), "gameLength": e["gameLength"],
                      "bannedChampions": [{"championId": c, "teamId": 100 if i < 5 else 200, "pickTurn": i + 1}
                                          for i, c in enumerate((238, 555, 1, 84, 875, 360, 902, 91, 497, 950))],
                      "participants": parts}
    client = DemoRiot(people, seen)
    routes = ("euw1", "europe", "europe")
    tags = lambda version: {}  # noqa: E731 - roles from spells and the stored demo games
    solo = {LIVE_SOLO: games[LIVE_SOLO]}
    live_analysis.run(client, routes, DEMO_DIR, solo, puuids, state["players"], seen, 500, tags_loader=tags)
    live_analysis.run(client, routes, DEMO_DIR, games, puuids, state["players"], seen, 19, tags_loader=tags)


def demo_live_only() -> None:
    """Rewrites only the live demo files (and the gameIds in demo.json) without touching the rest."""
    state = json.loads(OUT.read_text(encoding="utf-8"))
    seen = datetime.fromisoformat(state["live"][0]["seenAt"].replace("Z", "+00:00"))
    state["live"] = demo_live(seen)
    write_demo_live(state, seen)
    OUT.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Demo live: {', '.join(e['gameId'] for e in state['live'])}")


def main() -> None:
    rnd = random.Random(42)
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    start = (now - timedelta(days=12)).replace(hour=0, minute=0)
    end = start + timedelta(days=45)
    today = (now - start).days

    # Sesiones: (dia, jugadores, mismo equipo?)
    sessions = []
    busy = {i: set() for i in range(len(PLAYERS))}
    for day, who, games in [(2, (0, 3), 3), (8, (0, 3), 4), (5, (1, 2), 3)]:
        sessions.append((day, who, games, True))
        for w in who:
            busy[w].add(day)
    sessions.append((10, (1, 4), 1, False))  # Torpedo contra Garbanzo
    busy[1].add(10); busy[4].add(10)
    sessions.append((7, (0, 3), 2, False))  # Kaiser contra Pistacho (cara a cara)
    busy[0].add(7); busy[3].add(7)
    sessions.append((9, (2,), 6, True))  # Nebulosa: el dia con mas partidas
    busy[2].add(9)
    for i in range(len(PLAYERS)):
        for day in range(today + 1):
            if day in busy[i] or rnd.random() > 0.62:
                continue
            sessions.append((day, (i,), rnd.randint(1, 5), True))

    events = []  # (fin, jugadores, resultados, duracion)
    for day, who, games, same_team in sessions:
        hour = rnd.uniform(16.5, 21.5) if day < today else rnd.uniform(max(8, now.hour - 6), max(8.5, now.hour - 1.5))
        t = start + timedelta(days=day, hours=hour)
        for _ in range(games):
            dur = rnd.randint(21 * 60, 38 * 60)
            t += timedelta(seconds=dur)
            if t >= now - timedelta(minutes=10):
                break
            skill = sum(PLAYERS[w][3] for w in who) / len(who)
            win = rnd.random() < skill
            results = [win] * len(who) if same_team else [win, not win]
            events.append((t, who, results, dur, same_team))
            t += timedelta(minutes=rnd.randint(4, 12))
    events.sort(key=lambda e: e[0])

    # Un remake para Garbanzo
    remake_at = start + timedelta(days=6, hours=20)
    events.append((remake_at, (4,), [False], 205, True))
    events.sort(key=lambda e: e[0])

    out_players = []
    per_player = {i: [] for i in range(len(PLAYERS))}
    for n, (t, who, results, dur, same_team) in enumerate(events):
        match_id = f"EUW1_{7412000000 + n * 37}"
        for slot, (w, win) in enumerate(zip(who, results)):
            per_player[w].append((t, match_id, win, dur, 100 if (same_team or slot == 0) else 200, dur < 300))

    penta_done = False
    for i, (name, riot_id, score, _skill, role, champs, icon) in enumerate(PLAYERS):
        k0, d0, a0, cs0, v0, dmg0 = ROLE[role]
        wins, losses = rnd.randint(30, 60), rnd.randint(30, 60)
        history = [{"t": iso(start - timedelta(hours=7)), **rank_of(score), "wins": wins, "losses": losses}]
        matches = []
        for t, match_id, win, dur, team, remake in per_player[i]:
            minutes = dur / 60
            if remake:
                matches.append({"id": match_id, "end": ms(t), "duration": dur, "champion": champs[0], "position": role,
                                "win": False, "remake": True, "kills": 0, "deaths": 0, "assists": 0, "cs": 9,
                                "vision": 0, "damage": 310, "gold": 1100, "multikill": 0, "pentas": 0, "team": team})
                continue
            boost = 1.25 if win else 0.8
            kills = max(0, round(rnd.gauss(k0 * boost, 2.5)))
            deaths = max(0, round(rnd.gauss(d0 / boost, 1.8)))
            assists = max(0, round(rnd.gauss(a0 * boost, 3)))
            multikill = 1 if kills else 0
            if kills >= 4: multikill = 2
            if kills >= 8 and rnd.random() < 0.4: multikill = 3
            if kills >= 11 and rnd.random() < 0.3: multikill = 4
            pentas = 0
            if not penta_done and name == "Nebulosa" and win and kills >= 9:
                multikill, pentas, penta_done = 5, 1, True
            champ = champs[0] if rnd.random() < 0.45 else rnd.choice(champs)
            position = role
            if rnd.random() < SECOND_SHARE:
                position, extra = SECOND[name]
                champ = rnd.choice(extra)
            matches.append({
                "id": match_id, "end": ms(t), "duration": dur, "champion": champ, "position": position,
                "win": win, "remake": False, "kills": kills, "deaths": deaths, "assists": assists,
                "cs": max(0, round(rnd.gauss(cs0, 0.8) * minutes)),
                "vision": max(0, round(rnd.gauss(v0, 0.25) * minutes)),
                "damage": max(0, round(rnd.gauss(dmg0, 120) * minutes)),
                "gold": round(rnd.gauss(410, 40) * minutes),
                "multikill": multikill, "pentas": pentas, "team": team,
            })
            score = max(0, score + (rnd.randint(19, 27) if win else -rnd.randint(17, 24)))
            if win: wins += 1
            else: losses += 1
            seen = t + timedelta(minutes=rnd.randint(3, 19))
            if seen < now:
                history.append({"t": iso(seen), **rank_of(score), "wins": wins, "losses": losses})
        rank = {**rank_of(score), "wins": wins, "losses": losses, "hotStreak": False}
        matches.sort(key=lambda m: m["end"], reverse=True)
        out_players.append({
            "key": riot_id.lower(), "name": name, "riotId": riot_id, "profileIconId": icon,
            "level": rnd.randint(90, 420), "rank": rank, "startRank": None,
            "history": history, "matches": matches, "error": None,
        })

    state = {
        "meta": {"status": "ok", "message": "", "ddragonVersion": ddragon_version(), "demo": True,
                 "updatedAt": iso(now - timedelta(minutes=7)), "checkedAt": iso(now - timedelta(minutes=7))},
        "challenge": {"name": "SoloQ Challenge", "server": "EUW", "start": iso(start), "end": iso(end)},
        "players": out_players,
        "live": demo_live(now - timedelta(minutes=7)),
    }
    v2 = write_demo_v2(state)  # may move a summary's position when two players share a role
    write_demo_live(state, now - timedelta(minutes=7))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    total = sum(len(p["matches"]) for p in out_players)
    print(f"Demo escrita en {OUT.relative_to(ROOT)}: {len(out_players)} jugadores, {total} partidas")
    print(f"Demo v2 en {DEMO_DIR.relative_to(ROOT)}: {v2['matches']} partidas derivadas, "
          f"stats.json {v2['statsBytes'] / 1024:.1f} KB, {v2['failed']} con error")


if __name__ == "__main__":
    if "--live-only" in sys.argv:
        demo_live_only()
    else:
        main()
