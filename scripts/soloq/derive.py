"""Compute what Riot does not give, from the stored files only (no network).

Per match it writes docs/data/derived/<matchId>.json (lane opponent, diffs at 10 / 15 min, shares,
per-minute rates, objective participation, kill and death positions, team gold at 15, game score,
MVP / ACE). The ingested files under matches/ and timelines/ are never modified. Over every derived
match it writes docs/data/stats.json: aggregates per challenge player (global, per champion, per
role), kill / death heatmaps, challenge trends, head to head and one compact row per match.

Everything is a pure function of the stored files, so re-running gives byte-identical output and
only changed files are written. Run it alone with `python scripts/derive.py`.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from . import score as scoring
from . import store

# Bump when the derived format or any computation changes: every derived file is rewritten.
DERIVED_VERSION = 1
STATS_VERSION = 1
SOLO_QUEUE = 420
LANE_ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
# A game shorter than this (or flagged by Riot as early surrender) is a remake: no score, no aggregates.
REMAKE_SECONDS = 300
# Team gold lead at 15 min that counts as "ahead" for comebacks (won while behind) and throws.
AHEAD_GOLD = 1000
# Frame tolerance: the frame used for "minute N" is the one within 30 s of N:00.
FRAME_TOLERANCE_MS = 30_000
# Heatmap cell size in map units (the Rift is ~15000 x 15000, so 30 x 30 cells).
MAP_CELL = 500
# A game starting within this time of the previous game's end counts as "right after" it (tilt).
SESSION_GAP_MS = 2 * 3600 * 1000
DURATION_BUCKETS = ((25, "<25"), (30, "25-30"), (35, "30-35"), (None, "35+"))
MONSTERS = {"DRAGON": "dragon", "BARON_NASHOR": "baron", "RIFTHERALD": "herald", "HORDE": "grubs",
            "ATAKHAN": "atakhan"}


def derived_path(data_dir: Path, match_id: str) -> Path:
    return data_dir / "derived" / f"{match_id}.json"


def num(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def rnd(value, digits=2):
    return None if value is None else round(value + 0.0, digits)


# ---------- time in Spain (stdlib only: zoneinfo has no tz database on Windows) ----------

def _last_sunday(year: int, month: int) -> date:
    day = (date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1))
    return day - timedelta(days=(day.weekday() + 1) % 7)


def spain_time(ms: int) -> datetime:
    """Naive local time in Spain (CET, CEST between the last Sundays of March and October at 01:00 UTC)."""
    utc = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
    start = datetime.combine(_last_sunday(utc.year, 3), datetime.min.time(), timezone.utc) + timedelta(hours=1)
    end = datetime.combine(_last_sunday(utc.year, 10), datetime.min.time(), timezone.utc) + timedelta(hours=1)
    offset = 2 if start <= utc < end else 1
    return (utc + timedelta(hours=offset)).replace(tzinfo=None)


# ---------- timeline helpers ----------

class Frames:
    """Per-participant frame values of a stored timeline, looked up by minute."""

    def __init__(self, timeline):
        self.ok = bool(timeline) and bool(timeline.get("frames"))
        if not self.ok:
            return
        self.fields = {name: i for i, name in enumerate(timeline.get("frameFields") or [])}
        self.ids = list(timeline.get("participantIds") or [])
        self.times = list(timeline.get("frameTimes") or [])
        # A null frame or participant row reads as an empty row (all values missing).
        self.rows = [[r if isinstance(r, list) else [] for r in f] if isinstance(f, list) else []
                     for f in timeline.get("frames") or []]

    def value(self, row: list, field: str):
        i = self.fields.get(field)
        return num(row[i]) if i is not None and isinstance(row, list) and i < len(row) else None

    def at(self, minute: int):
        """{participantId: row} of the frame within 30 s of minute:00, or None."""
        if not self.ok:
            return None
        target = minute * 60_000
        for t, frame in zip(self.times, self.rows):
            if t is not None and abs(t - target) <= FRAME_TOLERANCE_MS:
                return dict(zip(self.ids, frame))
        return None

    def cs(self, row: list):
        a, b = self.value(row, "minionsKilled"), self.value(row, "jungleMinionsKilled")
        return None if a is None and b is None else (a or 0) + (b or 0)

    def all(self):
        for t, frame in zip(self.times, self.rows):
            yield t, dict(zip(self.ids, frame))


def lane_opponents(match: dict, frames: Frames) -> dict:
    """participantId -> (opponent participantId, "role" | "position").

    Same teamPosition on the other team when each team has exactly one player in that role;
    the rest are paired by the closest average position between minutes 5 and 10 (closest pair
    first). Without a timeline the rest stay without an opponent.
    """
    parts = [p for p in match.get("participants") or [] if p.get("participantId") is not None]
    teams = sorted({p.get("teamId") for p in parts if p.get("teamId") is not None})
    out = {}
    if len(teams) != 2:
        return out
    by_team = {t: [p for p in parts if p.get("teamId") == t] for t in teams}
    for role in LANE_ROLES:
        a = [p for p in by_team[teams[0]] if p.get("teamPosition") == role]
        b = [p for p in by_team[teams[1]] if p.get("teamPosition") == role]
        if len(a) == 1 and len(b) == 1:
            out[a[0]["participantId"]] = (b[0]["participantId"], "role")
            out[b[0]["participantId"]] = (a[0]["participantId"], "role")
    left = {t: [p["participantId"] for p in by_team[t] if p["participantId"] not in out] for t in teams}
    if not left[teams[0]] or not left[teams[1]] or not frames.ok:
        return out
    sums = {}
    for t, row in frames.all():
        if t is None or not (4.5 * 60_000 <= t <= 10.5 * 60_000):
            continue
        for pid, values in row.items():
            x, y = frames.value(values, "x"), frames.value(values, "y")
            if x is not None and y is not None:
                sx, sy, n = sums.get(pid, (0.0, 0.0, 0))
                sums[pid] = (sx + x, sy + y, n + 1)
    avg = {pid: (sx / n, sy / n) for pid, (sx, sy, n) in sums.items() if n}
    pairs = []
    for a in left[teams[0]]:
        for b in left[teams[1]]:
            if a in avg and b in avg:
                d = (avg[a][0] - avg[b][0]) ** 2 + (avg[a][1] - avg[b][1]) ** 2
                pairs.append((d, a, b))
    used = set()
    for _, a, b in sorted(pairs):
        if a in used or b in used:
            continue
        used.update((a, b))
        out[a], out[b] = (b, "position"), (a, "position")
    return out


def lane_diff(frames: Frames, minute: int, pid: int, opp):
    row = frames.at(minute)
    if row is None or opp is None or pid not in row or opp not in row:
        return None
    me, them = row[pid], row[opp]
    out = {}
    for name, fn in (("gold", lambda r: frames.value(r, "totalGold")), ("cs", frames.cs),
                     ("xp", lambda r: frames.value(r, "xp"))):
        a, b = fn(me), fn(them)
        out[name] = None if a is None or b is None else int(a - b)
    return out


# ---------- per match ----------

def is_remake(match: dict) -> bool:
    return bool(match.get("remake")) or (num(match.get("duration")) or 0) < REMAKE_SECONDS


def derive_match(match: dict, timeline) -> dict:
    """Derived block of one stored match (timeline may be None)."""
    frames = Frames(timeline)
    parts = [p for p in match.get("participants") or [] if p.get("participantId") is not None]
    minutes = (num(match.get("duration")) or 0) / 60
    team_of = {p["participantId"]: p.get("teamId") for p in parts}
    team_sum = {}
    for p in parts:
        t = team_sum.setdefault(p.get("teamId"), {"kills": 0, "damage": 0, "taken": 0})
        t["kills"] += num(p.get("kills")) or 0
        t["damage"] += num(p.get("totalDamageDealtToChampions")) or 0
        t["taken"] += num(p.get("totalDamageTaken")) or 0
    opponents = lane_opponents(match, frames)
    events = (timeline or {}).get("events") or []

    kills = {p["participantId"]: [] for p in parts}
    deaths = {p["participantId"]: [] for p in parts}
    monsters = {}  # teamId -> {kind: count}
    took = {p["participantId"]: {} for p in parts}  # pid -> {kind: participations}
    for e in events:
        kind = e.get("type")
        spot = [e.get("x"), e.get("y"), int((num(e.get("t")) or 0) // 1000)]
        if kind == "CHAMPION_KILL":
            if e.get("killerId") in kills:
                kills[e["killerId"]].append(spot)
            if e.get("victimId") in deaths:
                deaths[e["victimId"]].append(spot)
        elif kind == "ELITE_MONSTER_KILL":
            name = MONSTERS.get(e.get("monsterType"))
            team = e.get("killerTeamId") or team_of.get(e.get("killerId"))
            if not name or team is None:
                continue
            monsters.setdefault(team, {}).setdefault(name, 0)
            monsters[team][name] += 1
            for pid in {e.get("killerId"), *(e.get("assistingParticipantIds") or [])}:
                if pid in took and team_of.get(pid) == team:
                    took[pid][name] = took[pid].get(name, 0) + 1

    row15 = frames.at(15)
    team_gold15 = None
    if row15 is not None:
        team_gold15 = {}
        for pid, values in row15.items():
            g = frames.value(values, "totalGold")
            if pid in team_of and g is not None:
                team_gold15[team_of[pid]] = team_gold15.get(team_of[pid], 0) + g

    out_parts = []
    for p in parts:
        pid, team = p["participantId"], p.get("teamId")
        opp, how = opponents.get(pid, (None, None))
        t = team_sum.get(team) or {}
        k, a = num(p.get("kills")) or 0, num(p.get("assists")) or 0
        row10 = frames.at(10)
        cs10 = frames.cs(row10[pid]) if row10 and pid in row10 else None
        max_lead = None
        if frames.ok and opp is not None:
            for _, row in frames.all():
                if pid in row and opp in row:
                    mine, theirs = frames.cs(row[pid]), frames.cs(row[opp])
                    if mine is not None and theirs is not None:
                        max_lead = mine - theirs if max_lead is None else max(max_lead, mine - theirs)
        epic_team = sum((monsters.get(team) or {}).values())
        epic_mine = sum(took[pid].values())
        gold15 = None
        if team_gold15 and len(team_gold15) == 2 and team in team_gold15:
            other = next(v for tm, v in team_gold15.items() if tm != team)
            gold15 = int(team_gold15[team] - other)
        out_parts.append({
            "participantId": pid,
            "opponentId": opp,
            "opponentBy": how,
            "at10": lane_diff(frames, 10, pid, opp),
            "at15": lane_diff(frames, 15, pid, opp),
            "csAt10": None if cs10 is None else int(cs10),
            "maxCsLead": None if max_lead is None else int(max_lead),
            "deathsBefore10": sum(1 for s in deaths[pid] if s[2] < 600) if frames.ok else None,
            "kp": rnd((k + a) / t["kills"] if t.get("kills") else 0.0, 3),
            "damageShare": rnd((num(p.get("totalDamageDealtToChampions")) or 0) / t["damage"]
                               if t.get("damage") else 0.0, 3),
            "damageTakenShare": rnd((num(p.get("totalDamageTaken")) or 0) / t["taken"]
                                    if t.get("taken") else 0.0, 3),
            "dpm": rnd((num(p.get("totalDamageDealtToChampions")) or 0) / minutes if minutes else None, 1),
            "gpm": rnd((num(p.get("goldEarned")) or 0) / minutes if minutes else None, 1),
            "cspm": rnd(((num(p.get("totalMinionsKilled")) or 0) + (num(p.get("neutralMinionsKilled")) or 0))
                        / minutes if minutes else None, 2),
            "vpm": rnd((num(p.get("visionScore")) or 0) / minutes if minutes else None, 2),
            "objectives": took[pid] if frames.ok else None,
            "objectiveShare": (rnd(epic_mine / epic_team, 3) if epic_team else None) if frames.ok else None,
            "teamGold15": gold15,
            "kills": kills[pid],
            "deaths": deaths[pid],
        })
    derived = {
        "derivedVersion": DERIVED_VERSION,
        "id": match.get("id"),
        "matchSchema": match.get("schema"),
        "timeline": frames.ok,
        "remake": is_remake(match),
        "monsters": {str(tm): v for tm, v in sorted(monsters.items())},
        "participants": out_parts,
    }
    result = scoring.score_match(match, derived)
    for d in out_parts:
        s = result["players"].get(d["participantId"]) or {}
        d["score"] = s.get("score")
        d["scoreParts"] = s.get("parts")
    derived["scoreVersion"] = scoring.SCORE_VERSION
    derived["mvp"], derived["ace"] = result["mvp"], result["ace"]
    return derived


# ---------- per player game ----------

def player_game(match: dict, part: dict, der: dict, derived: dict) -> dict:
    """Flat record of one challenge player in one match: what the aggregates and rows read."""
    ch = part.get("challenges") or {}
    cs = (num(part.get("totalMinionsKilled")) or 0) + (num(part.get("neutralMinionsKilled")) or 0)
    lane15 = (der.get("at15") or {}).get("gold")
    pid = part.get("participantId")
    mvp, ace = derived.get("mvp"), derived.get("ace")
    return {
        "id": match.get("id"), "start": match.get("start"), "end": match.get("end"),
        "duration": num(match.get("duration")) or 0, "remake": is_remake(match),
        "pid": pid, "team": part.get("teamId"), "win": bool(part.get("win")),
        "champion": part.get("championName") or "", "role": part.get("teamPosition") or "",
        "kills": num(part.get("kills")) or 0, "deaths": num(part.get("deaths")) or 0,
        "assists": num(part.get("assists")) or 0, "cs": cs, "gold": num(part.get("goldEarned")) or 0,
        "damage": num(part.get("totalDamageDealtToChampions")) or 0,
        "goldSpent": num(part.get("goldSpent")), "vision": num(part.get("visionScore")) or 0,
        "wardsPlaced": num(part.get("wardsPlaced")), "wardsKilled": num(part.get("wardsKilled")),
        "controlWards": num(ch.get("controlWardsPlaced", part.get("detectorWardsPlaced"))),
        "soloKills": num(ch.get("soloKills")), "firstBlood": bool(part.get("firstBloodKill")),
        "doubles": num(part.get("doubleKills")) or 0, "triples": num(part.get("tripleKills")) or 0,
        "quadras": num(part.get("quadraKills")) or 0, "pentas": num(part.get("pentaKills")) or 0,
        "largestSpree": num(part.get("largestKillingSpree")) or 0,
        "cc": num(part.get("timeCCingOthers")),
        "healShield": scoring._heal_shield(part, der),
        "timeDead": num(part.get("totalTimeSpentDead")),
        "plates": num(ch.get("turretPlatesTaken")),
        "buildingDamage": num(part.get("damageDealtToBuildings")),
        "objectiveDamage": num(part.get("damageDealtToObjectives")),
        "towers": num(part.get("turretTakedowns")),
        "skillshotsHit": num(ch.get("skillshotsHit")), "skillshotsDodged": num(ch.get("skillshotsDodged")),
        "kp": der.get("kp"), "damageShare": der.get("damageShare"), "damageTakenShare": der.get("damageTakenShare"),
        "goldDiff10": (der.get("at10") or {}).get("gold"), "goldDiff15": lane15,
        "csDiff10": (der.get("at10") or {}).get("cs"), "csDiff15": (der.get("at15") or {}).get("cs"),
        "xpDiff10": (der.get("at10") or {}).get("xp"), "xpDiff15": (der.get("at15") or {}).get("xp"),
        "csAt10": der.get("csAt10"), "maxCsLead": der.get("maxCsLead"), "deathsBefore10": der.get("deathsBefore10"),
        "objectives": der.get("objectives"), "objectiveShare": der.get("objectiveShare"),
        "teamObjectives": (derived.get("monsters") or {}).get(str(part.get("teamId"))) or {},
        "teamGold15": der.get("teamGold15"),
        "score": der.get("score"), "mvp": pid is not None and pid == mvp, "ace": pid is not None and pid == ace,
        "opponentId": der.get("opponentId"),
        "killSpots": der.get("kills") or [], "deathSpots": der.get("deaths") or [],
        "pings": part.get("pings") if isinstance(part.get("pings"), dict) else None,
    }


def _avg(games, field, digits=2):
    vals = [g[field] for g in games if g.get(field) is not None]
    return rnd(sum(vals) / len(vals), digits) if vals else None


def _total(games, field):
    vals = [g[field] for g in games if g.get(field) is not None]
    return int(sum(vals)) if vals else None


def ping_stats(games: list) -> dict:
    """Pings per game, total and by kind, over the games that carry them (matches stored before pings
    were kept have none): pingGames says how many games the averages cover."""
    with_pings = [g["pings"] for g in games if g.get("pings") is not None]
    n = len(with_pings)
    if not n:
        return {"pingGames": 0, "pings": None, "pingKinds": None}
    kinds = sorted({k for p in with_pings for k in p})
    return {
        "pingGames": n,
        "pings": rnd(sum(sum(p.values()) for p in with_pings) / n, 1),
        "pingKinds": {k: rnd(sum(p.get(k, 0) for p in with_pings) / n, 2) for k in kinds},
    }


def aggregate(games: list) -> dict:
    """Every catalogue statistic over a list of player games (remakes already left out)."""
    n = len(games)
    wins = sum(1 for g in games if g["win"])
    minutes = sum(g["duration"] for g in games) / 60
    per_min = (lambda f: rnd(sum(g[f] for g in games) / minutes, 2) if minutes else None)
    k, d, a = (sum(g[f] for g in games) for f in ("kills", "deaths", "assists"))
    lane15 = [g["goldDiff15"] for g in games if g.get("goldDiff15") is not None]
    obj_team, obj_mine = {}, {}
    for g in games:
        if g.get("objectives") is None:
            continue
        for kind, count in (g.get("teamObjectives") or {}).items():
            obj_team[kind] = obj_team.get(kind, 0) + count
        for kind, count in g["objectives"].items():
            obj_mine[kind] = obj_mine.get(kind, 0) + count
    # Share of the team's epic monsters (dragon, baron, herald, grubs, atakhan) the player took part in.
    obj_shares = {kind: rnd(obj_mine.get(kind, 0) / total, 3) for kind, total in sorted(obj_team.items()) if total}
    out = {
        "games": n, "wins": wins, "losses": n - wins, "wr": rnd(wins / n, 3) if n else None,
        "kills": rnd(k / n, 2) if n else None, "deaths": rnd(d / n, 2) if n else None,
        "assists": rnd(a / n, 2) if n else None, "kda": rnd((k + a) / max(1, d), 2) if n else None,
        "kp": _avg(games, "kp", 3), "damageShare": _avg(games, "damageShare", 3),
        "damageTakenShare": _avg(games, "damageTakenShare", 3),
        "dpm": per_min("damage"), "gpm": per_min("gold"), "cspm": per_min("cs"), "vpm": per_min("vision"),
        "soloKills": _total(games, "soloKills"), "firstBloods": sum(1 for g in games if g["firstBlood"]),
        "doubles": _total(games, "doubles"), "triples": _total(games, "triples"),
        "quadras": _total(games, "quadras"), "pentas": _total(games, "pentas"),
        "largestSpree": max((g["largestSpree"] for g in games), default=None),
        "cc": _avg(games, "cc", 1), "healShield": _avg(games, "healShield", 0), "timeDead": _avg(games, "timeDead", 0),
        "goldDiff10": _avg(games, "goldDiff10", 0), "goldDiff15": _avg(games, "goldDiff15", 0),
        "csDiff10": _avg(games, "csDiff10", 1), "csDiff15": _avg(games, "csDiff15", 1),
        "xpDiff10": _avg(games, "xpDiff10", 0), "xpDiff15": _avg(games, "xpDiff15", 0),
        "csAt10": _avg(games, "csAt10", 1), "maxCsLead": _avg(games, "maxCsLead", 1),
        "plates": _avg(games, "plates", 2), "deathsBefore10": _avg(games, "deathsBefore10", 2),
        "laneAhead15": rnd(sum(1 for v in lane15 if v > 0) / len(lane15), 3) if lane15 else None,
        "goldSpent": _avg(games, "goldSpent", 0), "wardsPlaced": _avg(games, "wardsPlaced", 1),
        "wardsKilled": _avg(games, "wardsKilled", 1), "controlWards": _avg(games, "controlWards", 1),
        "objectiveShare": _avg(games, "objectiveShare", 3), "objectives": obj_shares or None,
        "buildingDamage": _avg(games, "buildingDamage", 0), "objectiveDamage": _avg(games, "objectiveDamage", 0),
        "towers": _avg(games, "towers", 2),
        "skillshotsHit": _avg(games, "skillshotsHit", 1), "skillshotsDodged": _avg(games, "skillshotsDodged", 1),
        "score": _avg(games, "score", 1), "mvp": sum(1 for g in games if g["mvp"]),
        "ace": sum(1 for g in games if g["ace"]),
        "comebacks": sum(1 for g in games if g["win"] and (g.get("teamGold15") or 0) <= -AHEAD_GOLD),
        "throws": sum(1 for g in games if not g["win"] and (g.get("teamGold15") or 0) >= AHEAD_GOLD),
    }
    out.update(ping_stats(games))
    return out


def _wl(bucket: dict, key, win: bool):
    cell = bucket.setdefault(str(key), [0, 0])
    cell[0] += 1
    cell[1] += 1 if win else 0


def trends(games: list) -> dict:
    """Winrate splits, as [games, wins]: hour of start and weekday / day of end in Spain time, right
    after a loss or a win (next game within SESSION_GAP_MS), side, duration, team gold at 15."""
    out = {"byHour": {}, "byWeekday": {}, "byDay": {}, "afterLoss": [0, 0], "afterWin": [0, 0],
           "bySide": {}, "byDuration": {}, "ahead15": [0, 0], "behind15": [0, 0], "even15": [0, 0],
           "comebacks": [], "throws": []}
    prev = None
    for g in sorted(games, key=lambda x: (x["start"] or 0, x["id"])):
        win = g["win"]
        _wl(out["byHour"], spain_time(g["start"] or 0).hour, win)
        ended = spain_time(g["end"] or 0)
        _wl(out["byWeekday"], ended.isoweekday(), win)
        _wl(out["byDay"], ended.strftime("%Y-%m-%d"), win)
        if prev is not None and (g["start"] or 0) - (prev["end"] or 0) <= SESSION_GAP_MS:
            cell = out["afterWin"] if prev["win"] else out["afterLoss"]
            cell[0] += 1
            cell[1] += 1 if win else 0
        prev = g
        side = {100: "blue", 200: "red"}.get(g["team"])
        if side:
            _wl(out["bySide"], side, win)
        minutes = g["duration"] / 60
        label = next(lb for limit, lb in DURATION_BUCKETS if limit is None or minutes < limit)
        _wl(out["byDuration"], label, win)
        lead = g.get("teamGold15")
        if lead is not None:
            cell = out["ahead15"] if lead >= AHEAD_GOLD else out["behind15"] if lead <= -AHEAD_GOLD else out["even15"]
            cell[0] += 1
            cell[1] += 1 if win else 0
            if win and lead <= -AHEAD_GOLD:
                out["comebacks"].append(g["id"])
            if not win and lead >= AHEAD_GOLD:
                out["throws"].append(g["id"])
    out["byDay"] = dict(sorted(out["byDay"].items()))
    out["byDuration"] = {lb: out["byDuration"][lb] for _, lb in DURATION_BUCKETS if lb in out["byDuration"]}
    out["bySide"] = {side: out["bySide"][side] for side in ("blue", "red") if side in out["bySide"]}
    for name in ("byHour", "byWeekday"):
        out[name] = dict(sorted(out[name].items(), key=lambda kv: int(kv[0])))
    return out


def heatmap(spots: list) -> list:
    """[[cellX, cellY, count]] of map positions (cells of MAP_CELL units), sorted."""
    cells = {}
    for x, y, _ in spots:
        if x is None or y is None:
            continue
        c = (int(x) // MAP_CELL, int(y) // MAP_CELL)
        cells[c] = cells.get(c, 0) + 1
    return [[cx, cy, n] for (cx, cy), n in sorted(cells.items())]


def head_to_head(by_match: dict, order: list) -> list:
    """Pairs of challenge players that met in a match, same team or against each other."""
    pos = {key: i for i, key in enumerate(order)}
    pairs = {}
    for mid, entries in by_match.items():
        entries = sorted(entries, key=lambda e: pos.get(e[0], 99))
        for i in range(len(entries)):
            for j in range(i + 1, len(entries)):
                (ka, ga), (kb, gb) = entries[i], entries[j]
                rec = pairs.setdefault((ka, kb), {
                    "a": ka, "b": kb, "with": {"games": 0, "wins": 0},
                    "vs": {"games": 0, "aWins": 0, "bWins": 0},
                    "lane": {"games": 0, "aGoldDiff15": None, "aWins": 0}, "matches": []})
                same = ga["team"] == gb["team"]
                if same:
                    rec["with"]["games"] += 1
                    rec["with"]["wins"] += 1 if ga["win"] else 0
                else:
                    rec["vs"]["games"] += 1
                    rec["vs"]["aWins" if ga["win"] else "bWins"] += 1
                    if ga.get("opponentId") == gb["pid"]:
                        lane = rec["lane"]
                        lane["games"] += 1
                        lane["aWins"] += 1 if ga["win"] else 0
                        lane.setdefault("_diffs", [])
                        if ga.get("goldDiff15") is not None:
                            lane["_diffs"].append(ga["goldDiff15"])
                rec["matches"].append(mid)
    out = []
    for rec in pairs.values():
        diffs = rec["lane"].pop("_diffs", [])
        rec["lane"]["aGoldDiff15"] = rnd(sum(diffs) / len(diffs), 0) if diffs else None
        rec["matches"] = sorted(set(rec["matches"]), reverse=True)
        out.append(rec)
    return sorted(out, key=lambda r: (-(r["with"]["games"] + r["vs"]["games"]), pos.get(r["a"], 99),
                                      pos.get(r["b"], 99)))


def match_row(match: dict, derived: dict, games: list) -> dict:
    parts = {p.get("participantId"): p for p in match.get("participants") or []}

    def who(pid):
        p = parts.get(pid)
        return None if p is None else [pid, p.get("championName") or ""]

    kills = {}
    for p in parts.values():
        team = str(p.get("teamId"))
        kills[team] = kills.get(team, 0) + (num(p.get("kills")) or 0)

    def multi(g):
        return 5 if g["pentas"] else 4 if g["quadras"] else 3 if g["triples"] else 2 if g["doubles"] else None

    return {
        "id": match.get("id"), "start": match.get("start"), "end": match.get("end"),
        "duration": match.get("duration"), "queue": match.get("queueId"), "remake": derived["remake"],
        "mvp": who(derived.get("mvp")), "ace": who(derived.get("ace")),
        "kills": kills,
        "players": [{
            "key": g["key"], "team": g["team"], "win": g["win"], "champion": g["champion"], "role": g["role"],
            "k": g["kills"], "d": g["deaths"], "a": g["assists"], "cs": g["cs"], "gold": g["gold"],
            "damage": g["damage"], "score": g["score"],
            "tag": "MVP" if g["mvp"] else "ACE" if g["ace"] else None,
            # Enough to read a game from the list without opening it.
            "items": (parts.get(g["pid"]) or {}).get("items") or [],
            "vs": (who(g.get("opponentId")) or [None, None])[1],
            "kp": g["kp"], "share": g["damageShare"], "gd15": g["goldDiff15"], "vision": g["vision"],
            "multi": multi(g), "solo": g["soloKills"], "fb": g["firstBlood"] or None,
            # Pings in the game and how many were "?" (enemy missing); None for games stored before pings.
            "pings": sum(g["pings"].values()) if g["pings"] is not None else None,
            "q": g["pings"].get("enemyMissingPings", 0) if g["pings"] is not None else None,
        } for g in games],
    }


def build_stats(entries: list, players: list) -> dict:
    """stats.json from [(match, derived)] and the challenge players [(key, name)] in state order."""
    names = dict(players)
    order = [key for key, _ in players]
    per_player = {key: [] for key in order}
    by_match, rows = {}, []
    for match, derived in sorted(entries, key=lambda e: (e[0].get("end") or 0, e[0].get("id")), reverse=True):
        ders = {d["participantId"]: d for d in derived["participants"]}
        games = []
        for part in match.get("participants") or []:
            key = part.get("key")
            if key not in names:
                continue
            g = player_game(match, part, ders.get(part.get("participantId")) or {}, derived)
            g["key"] = key
            games.append(g)
            if not g["remake"]:
                per_player[key].append(g)
                by_match.setdefault(match["id"], []).append((key, g))
        if games:
            games.sort(key=lambda g: order.index(g["key"]))
            rows.append(match_row(match, derived, games))
    out_players = {}
    all_games = []
    for key in order:
        games = per_player[key]
        all_games.extend(games)
        champs, roles = {}, {}
        for g in games:
            champs.setdefault(g["champion"], []).append(g)
            roles.setdefault(g["role"], []).append(g)
        out_players[key] = {
            "name": names[key],
            "global": aggregate(games),
            "champions": {c: aggregate(gs) for c, gs in sorted(champs.items(), key=lambda kv: (-len(kv[1]), kv[0]))},
            "roles": {r: aggregate(gs) for r, gs in sorted(roles.items(), key=lambda kv: (-len(kv[1]), kv[0]))},
            "map": {"kills": heatmap([s for g in games for s in g["killSpots"]]),
                    "deaths": heatmap([s for g in games for s in g["deathSpots"]])},
            "trends": trends(games),
        }
    # Group trends count player-games; "right after a game" only makes sense per player, so it is the
    # sum of each player's afterLoss / afterWin, not the order of everybody's games mixed together.
    group_trends = trends(all_games)
    for name in ("afterLoss", "afterWin"):
        group_trends[name] = [sum(out_players[k]["trends"][name][i] for k in order) for i in (0, 1)]
    return {
        "version": STATS_VERSION, "derivedVersion": DERIVED_VERSION, "scoreVersion": scoring.SCORE_VERSION,
        "matches": len(rows), "aheadGold": AHEAD_GOLD, "mapCell": MAP_CELL,
        "players": out_players,
        "group": {"global": aggregate(all_games), "trends": group_trends},
        "headToHead": head_to_head(by_match, order),
        # Start of the oldest game with pings: the web says "since …" for the ping numbers.
        "pingsSince": min((r["start"] for r in rows if any(p["pings"] is not None for p in r["players"])), default=None),
        "rows": rows,
    }


# ---------- files ----------

def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return None


def _dump(data: dict) -> bytes:
    return (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def _write_if_changed(path: Path, data: dict) -> bool:
    raw = _dump(data)
    try:
        if path.read_bytes() == raw:
            return False
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(raw)
    tmp.replace(path)
    return True


def challenge_players(state: dict) -> list:
    return [(p["key"], p.get("name") or p["key"]) for p in (state or {}).get("players") or [] if p.get("key")]


def in_window(match: dict, state: dict) -> bool:
    ch = (state or {}).get("challenge") or {}
    try:
        start = datetime.fromisoformat(ch["start"].replace("Z", "+00:00")).timestamp() * 1000
        end = datetime.fromisoformat(ch["end"].replace("Z", "+00:00")).timestamp() * 1000
    except (KeyError, ValueError, AttributeError):
        return True
    return start <= (match.get("end") or 0) <= end


def run(data_dir: Path, state: dict) -> dict:
    """Derive every stored match and write stats.json. Returns counters (files = files written)."""
    matches_dir = data_dir / "matches"
    entries, written, failed = [], 0, 0
    if not matches_dir.is_dir():  # nothing stored yet: write nothing
        return {"matches": 0, "failed": 0, "files": 0, "statsBytes": 0}
    for path in sorted(matches_dir.glob("*.json")):
        match = _read(path)
        if not match or not store.MATCH_ID.match(str(match.get("id", ""))):
            failed += 1
            continue
        if match.get("queueId") not in (None, SOLO_QUEUE) or not in_window(match, state):
            continue
        timeline = _read(store.timeline_path(data_dir, match["id"]))
        try:
            derived = derive_match(match, timeline)
        except Exception:  # noqa: BLE001 - one odd file must not stop the rest
            failed += 1
            continue
        written += _write_if_changed(derived_path(data_dir, match["id"]), derived)
        entries.append((match, derived))
    stats = build_stats(entries, challenge_players(state))
    stats_path = data_dir / "stats.json"
    written += _write_if_changed(stats_path, stats)
    return {"matches": len(entries), "failed": failed, "files": written,
            "statsBytes": stats_path.stat().st_size}
