"""Game score 0-10 for each of the ten players of a match, plus MVP and ACE.

Our own formula (not op.gg's), explained in plain Spanish in knowledge/score.md:

1. For every metric below, each player gets the share of the other nine players he beats
   (a tie counts half): 1.0 = best of the ten, 0.0 = worst, 0.5 = in the middle.
2. Those shares are averaged with the weights of the player's role (ROLE_WEIGHTS): what matters
   for a support is not what matters for an ADC. Metrics without data in that game (lane diffs
   without a timeline) are left out and the remaining weights are scaled up to add 1.
3. score = 10 * (PERFORMANCE_SHARE * weighted average + WIN_SHARE * won), rounded to one decimal.
   Winning is worth up to WIN_SHARE * 10 points: the result matters, but a great game in a loss
   still beats a passenger in a win.

MVP = best score of the winning team; ACE = best score of the losing team (ties: lowest
participantId). Remakes get no score. Pure function of the stored match + derived values, so the
same match always gets the same score.
"""
from __future__ import annotations

SCORE_VERSION = 1
PERFORMANCE_SHARE = 0.85
WIN_SHARE = 0.15

# Metric -> how it is read for one participant (part = stored participant, der = derived values).
# Every metric is "higher is better". Values may be None (missing data).


def _num(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _get(part: dict, field: str):
    return _num(part.get(field))


def _sum(*values):
    nums = [v for v in values if v is not None]
    return sum(nums) if nums else None


def _kda(part, der):
    k, d, a = _get(part, "kills"), _get(part, "deaths"), _get(part, "assists")
    if k is None and a is None:
        return None
    return ((k or 0) + (a or 0)) / max(1.0, d or 0)


def _lane(part, der):
    """Gold lead over the lane opponent at 15 min (at 10 if the game has no 15-minute frame)."""
    for when in ("at15", "at10"):
        diff = (der.get(when) or {}).get("gold")
        if diff is not None:
            return float(diff)
    return None


def _objectives(part, der):
    epic = sum((der.get("objectives") or {}).values()) if der.get("objectives") is not None else None
    return _sum(epic, _get(part, "turretTakedowns"), (_get(part, "damageDealtToBuildings") or 0) / 2000)


def _heal_shield(part, der):
    return _sum(_get(part, "totalHealsOnTeammates"), _get(part, "totalDamageShieldedOnTeammates"))


METRICS = {
    "kda": _kda,
    "kp": lambda part, der: _num(der.get("kp")),
    "damage": lambda part, der: _get(part, "totalDamageDealtToChampions"),
    "tank": lambda part, der: _sum(_get(part, "totalDamageTaken"), _get(part, "damageSelfMitigated")),
    "gold": lambda part, der: _get(part, "goldEarned"),
    "cs": lambda part, der: _sum(_get(part, "totalMinionsKilled"), _get(part, "neutralMinionsKilled")),
    "lane": _lane,
    "objectives": _objectives,
    "vision": lambda part, der: _get(part, "visionScore"),
    # "utility" is the mean of two shares: heal + shield on allies, and crowd control on enemies.
    "utility": None,
}
UTILITY_PARTS = {"healShield": _heal_shield, "cc": lambda part, der: _get(part, "timeCCingOthers")}

# Weights per role (each row adds 1). Why each one, in knowledge/score.md.
ROLE_WEIGHTS = {
    "TOP":     {"kda": .15, "kp": .10, "damage": .15, "tank": .10, "gold": .10, "cs": .10, "lane": .15,
                "objectives": .10, "vision": .05},
    "JUNGLE":  {"kda": .15, "kp": .20, "damage": .10, "tank": .05, "gold": .10, "cs": .05, "lane": .05,
                "objectives": .20, "vision": .10},
    "MIDDLE":  {"kda": .15, "kp": .15, "damage": .20, "gold": .10, "cs": .10, "lane": .15, "objectives": .05,
                "vision": .05, "utility": .05},
    "BOTTOM":  {"kda": .15, "kp": .10, "damage": .25, "gold": .10, "cs": .15, "lane": .15, "objectives": .05,
                "vision": .05},
    "UTILITY": {"kda": .20, "kp": .15, "damage": .10, "tank": .05, "lane": .10, "objectives": .10,
                "vision": .15, "utility": .15},
}
# Role unknown (Riot left teamPosition empty): every metric weighs the same.
DEFAULT_WEIGHTS = {name: 1 / len(METRICS) for name in METRICS}


def beaten_share(value, others):
    """Share of the other players (with data) that `value` beats; a tie counts half."""
    others = [o for o in others if o is not None]
    if value is None or not others:
        return None
    wins = sum(1.0 if value > o else 0.5 if value == o else 0.0 for o in others)
    return wins / len(others)


def _shares(values: dict) -> dict:
    """participantId -> share of the others beaten, for one metric."""
    return {pid: beaten_share(v, [o for q, o in values.items() if q != pid]) for pid, v in values.items()}


def metric_shares(match: dict, derived: dict) -> dict:
    """participantId -> {metric: share 0-1 or None} for the ten players."""
    parts = {p.get("participantId"): p for p in match.get("participants") or []}
    ders = {d.get("participantId"): d for d in derived.get("participants") or []}
    pids = sorted(pid for pid in parts if pid is not None)
    table = {pid: {} for pid in pids}
    for name, fn in METRICS.items():
        if fn is None:
            continue
        shares = _shares({pid: fn(parts[pid], ders.get(pid) or {}) for pid in pids})
        for pid in pids:
            table[pid][name] = shares[pid]
    util = {sub: _shares({pid: fn(parts[pid], ders.get(pid) or {}) for pid in pids})
            for sub, fn in UTILITY_PARTS.items()}
    for pid in pids:
        subs = [util[sub][pid] for sub in UTILITY_PARTS if util[sub][pid] is not None]
        table[pid]["utility"] = sum(subs) / len(subs) if subs else None
    return table


def weights_for(role) -> dict:
    return ROLE_WEIGHTS.get(str(role or "").upper(), DEFAULT_WEIGHTS)


def player_score(shares: dict, role, won: bool):
    """(score 0-10, weighted performance 0-1) from the metric shares of one player."""
    weights = weights_for(role)
    used = {m: w for m, w in weights.items() if shares.get(m) is not None}
    total = sum(used.values())
    if not total:
        return None, None
    performance = sum(shares[m] * w for m, w in used.items()) / total
    value = 10 * (PERFORMANCE_SHARE * performance + WIN_SHARE * (1.0 if won else 0.0))
    return round(value + 1e-9, 1), performance


def score_match(match: dict, derived: dict) -> dict:
    """{participantId: {"score", "parts"}} plus "mvp" / "ace" participantIds; empty for remakes."""
    if derived.get("remake"):
        return {"players": {}, "mvp": None, "ace": None}
    table = metric_shares(match, derived)
    parts = {p.get("participantId"): p for p in match.get("participants") or []}
    players = {}
    for pid, shares in table.items():
        part = parts[pid]
        role = part.get("teamPosition") or part.get("individualPosition")
        value, _ = player_score(shares, role, bool(part.get("win")))
        players[pid] = {"score": value,
                        "parts": {m: round(s, 2) for m, s in shares.items() if s is not None}}

    def best(won: bool):
        side = [(pid, v["score"]) for pid, v in players.items()
                if bool(parts[pid].get("win")) == won and v["score"] is not None]
        return min(side, key=lambda x: (-x[1], x[0]))[0] if side else None

    return {"players": players, "mvp": best(True), "ace": best(False)}
