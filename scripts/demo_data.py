#!/usr/bin/env python3
"""
Genera docs/data/demo.json: un reto inventado con el mismo formato que state.json.
La web lo usa con ?demo (por ejemplo https://tu-usuario.github.io/tu-repo/?demo).

    python scripts/demo_data.py
"""
from __future__ import annotations

import json
import random
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "demo.json"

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
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    total = sum(len(p["matches"]) for p in out_players)
    print(f"Demo escrita en {OUT.relative_to(ROOT)}: {len(out_players)} jugadores, {total} partidas")


if __name__ == "__main__":
    main()
