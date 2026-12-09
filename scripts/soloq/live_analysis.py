"""Live game analysis: the ten players of each game a challenge player is in right now.

live.py already asks spectator-v5 for every challenge player each pass; its answer carries the ten
participants (Riot ID, champion and skin, spells, keystone and rune trees —Riot no longer sends the
whole page—, team) and the bans, for free. This module adds, per
participant, what Riot gives about them, and writes one file per game:

    docs/data/live/<gameId>.json

Requests (only for ranked games, ANALYSIS_QUEUES), in this order of priority and shared by every
live game of the pass:
  1. rank   league-v4 entries by PUUID (soloQ and flex), one per player outside the challenge
            (the challenge players' rank is already in state.json);
  2. mastery champion-mastery-v4 by PUUID, every champion (current champion, top 3, how many played);
  3. ids    match-v5 ids of the last FORM_GAMES soloQ games, one per player outside the challenge;
  4. form   those matches, round robin (everyone's newest first). A match already stored under
            docs/data/matches/ or downloaded this pass is read from there, without a request, and one
            match counts for every live participant in it (duos share it).
Rank and mastery do not change during a game: they are read once per game and kept in the file, so
the next passes only spend requests on what is missing. A pass never spends more than `budget`
requests here (update.py: what is left under PASS_CAP, at most ANALYSIS_MAX), so the analysis
fills in over a few passes and never pushes a pass over the cap.

No PUUID is stored: within a game a participant is identified by team + champion (unique in a
draft), and the PUUIDs of this pass come from spectator. When the game is no longer live the file
is deleted: third-party data never outlives the game (the finished game, if it was a challenge
game, is stored as a match like any other).
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from itertools import permutations
from pathlib import Path

from .riot import KeyProblem, USER_AGENT, log

VERSION = 1
LIVE_DIR = "live"
ANALYSIS_QUEUES = {420, 440}  # ranked solo/duo and flex: the analysis spends requests only on these
FORM_GAMES = 10
SOLO_QUEUE = 420
ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
SMITE = 11
GAME_ID = re.compile(r"^[0-9]{1,20}$")
# A game not seen this pass is kept this long when a spectator request failed (it may still be on).
KEEP_ON_ERROR_S = 15 * 60

LEAGUE = "https://{platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/{puuid}"
MASTERY = "https://{platform}.api.riotgames.com/lol/champion-mastery/v4/champion-masteries/by-puuid/{puuid}"
MATCH_IDS = ("https://{route}.api.riotgames.com/lol/match/v5/matches/by-puuid/{puuid}/ids"
             "?queue=420&type=ranked&start=0&count={count}")
MATCH = "https://{route}.api.riotgames.com/lol/match/v5/matches/{match_id}"
CHAMPIONS = "https://ddragon.leagueoflegends.com/cdn/{version}/data/en_US/champion.json"

# Role hints from summoner spells and from a champion's main Data Dragon tag (small weights: the
# player's own recent positions and the champions' positions in stored games weigh more).
SPELL_HINTS = {
    12: {"TOP": 0.8, "MIDDLE": 0.3},          # Teleport
    7: {"BOTTOM": 1.0},                       # Heal
    3: {"UTILITY": 0.8},                      # Exhaust
    14: {"UTILITY": 0.3, "MIDDLE": 0.3, "TOP": 0.2},  # Ignite
    21: {"MIDDLE": 0.5, "BOTTOM": 0.3},       # Barrier
    1: {"BOTTOM": 0.5},                       # Cleanse
    6: {"TOP": 0.3, "BOTTOM": 0.3},           # Ghost
}
TAG_HINTS = {
    "Marksman": {"BOTTOM": 1.5},
    "Support": {"UTILITY": 1.5},
    "Mage": {"MIDDLE": 0.8, "UTILITY": 0.3},
    "Assassin": {"MIDDLE": 0.8, "JUNGLE": 0.3},
    "Fighter": {"TOP": 0.8, "JUNGLE": 0.4},
    "Tank": {"TOP": 0.6, "UTILITY": 0.4, "JUNGLE": 0.3},
}


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _int(value, default=None):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def live_dir(data_dir: Path) -> Path:
    return data_dir / LIVE_DIR


def live_path(data_dir: Path, game_id) -> Path:
    return live_dir(data_dir) / f"{game_id}.json"


def _load(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return None


def _write(path: Path, data: dict) -> bool:
    """Writes compact JSON if the content changed. Returns True when the file was written."""
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n"
    try:
        if path.read_text(encoding="utf-8") == raw:
            return False
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(raw, encoding="utf-8")
    tmp.replace(path)
    return True



# ---------- what spectator gives for free ----------

def participant_base(part: dict) -> dict:
    perks = part.get("perks") if isinstance(part.get("perks"), dict) else {}
    ids = [i for i in (_int(x) for x in perks.get("perkIds") or []) if i is not None]
    return {
        "riotId": str(part.get("riotId") or "").strip(),
        "teamId": _int(part.get("teamId"), 0),
        "championId": _int(part.get("championId"), 0),
        "spells": [_int(part.get("spell1Id"), 0), _int(part.get("spell2Id"), 0)],
        "perks": {"ids": ids, "style": _int(perks.get("perkStyle"), 0), "sub": _int(perks.get("perkSubStyle"), 0)}
        if ids else None,
        "profileIconId": _int(part.get("profileIconId")),
        "skin": _int(part.get("lastSelectedSkinIndex"), 0),  # Data Dragon skin num (splash art)
        "bot": bool(part.get("bot")),
    }


def slot(p: dict) -> str:
    """Identity of a participant inside one game: team + champion (unique in a draft)."""
    return f"{p.get('teamId')}:{p.get('championId')}"


def game_header(game: dict, now: datetime, prev: dict | None) -> dict:
    start_ms = _int(game.get("gameStartTime"), 0) or 0
    queue = _int(game.get("gameQueueConfigId"), 0)
    bans = [{"championId": _int(b.get("championId"), -1), "teamId": _int(b.get("teamId"), 0),
             "pickTurn": _int(b.get("pickTurn"), 0)}
            for b in game.get("bannedChampions") or [] if isinstance(b, dict)]
    return {
        "version": VERSION,
        "gameId": str(game.get("gameId")),
        "platform": str(game.get("platformId") or ""),
        "queueId": queue,
        "mapId": _int(game.get("mapId"), 0),
        "gameMode": str(game.get("gameMode") or ""),
        "gameStart": _iso(datetime.fromtimestamp(start_ms / 1000, timezone.utc)) if start_ms > 0 else None,
        "gameLength": _int(game.get("gameLength"), 0),
        "seenAt": _iso(now),
        "firstSeenAt": (prev or {}).get("firstSeenAt") or _iso(now),
        "analysis": queue in ANALYSIS_QUEUES,
        "bans": sorted(bans, key=lambda b: (b["teamId"], b["pickTurn"])),
    }


# ---------- what is stored already (no requests) ----------

def _part_riot_id(part: dict) -> str:
    rid = part.get("riotId")
    if rid:
        return str(rid).strip()
    name = str(part.get("riotIdGameName") or "").strip()
    tag = str(part.get("riotIdTagline") or "").strip()
    return f"{name}#{tag}" if tag else name


def _position(part: dict) -> str:
    pos = part.get("teamPosition") or part.get("individualPosition") or ""
    return pos if pos in ROLES else ""


def scan_stored(data_dir: Path, riot_ids: set) -> dict:
    """From docs/data/matches: champion positions (role prior), champion name -> id, and for each Riot ID
    in `riot_ids` (lowercase) how often they met each challenge player: {rid: {key: [with, against,
    wins with, wins against]}} (wins are the challenge player's)."""
    prior: dict = {}
    names: dict = {}
    met: dict = {}
    for path in sorted((data_dir / "matches").glob("*.json")):
        m = _load(path)
        if not isinstance(m, dict):
            continue
        parts = [p for p in m.get("participants") or [] if isinstance(p, dict)]
        for p in parts:
            cid, pos = _int(p.get("championId")), _position(p)
            if cid:
                if pos:
                    prior.setdefault(cid, Counter())[pos] += 1
                if p.get("championName"):
                    names[str(p["championName"]).lower()] = cid
        if m.get("remake"):
            continue
        ours = [p for p in parts if p.get("key")]
        for p in parts:
            rid = _part_riot_id(p).lower()
            if p.get("key") or rid not in riot_ids:
                continue
            for c in ours:
                row = met.setdefault(rid, {}).setdefault(c["key"], [0, 0, 0, 0])
                same = c.get("teamId") == p.get("teamId")
                row[0 if same else 1] += 1
                if c.get("win"):
                    row[2 if same else 3] += 1
    return {"prior": prior, "names": names, "met": met}


def challenge_form(entry: dict, names: dict) -> list:
    """Last FORM_GAMES challenge games of a challenge player, from state.json (no request)."""
    out = []
    for m in (entry.get("matches") or [])[:FORM_GAMES]:
        out.append({"id": m.get("id"), "championId": names.get(str(m.get("champion") or "").lower()),
                    "champion": m.get("champion") or "", "win": bool(m.get("win")),
                    "k": m.get("kills", 0), "d": m.get("deaths", 0), "a": m.get("assists", 0),
                    "cs": m.get("cs", 0), "dur": m.get("duration", 0), "end": m.get("end", 0),
                    "pos": m.get("position") if m.get("position") in ROLES else "", "remake": bool(m.get("remake"))})
    return out


def rank_entry(leagues, queue_type: str):
    e = next((x for x in leagues or [] if isinstance(x, dict) and x.get("queueType") == queue_type), None)
    if not e:
        return None
    return {"tier": e.get("tier"), "division": e.get("rank"), "lp": _int(e.get("leaguePoints"), 0),
            "wins": _int(e.get("wins"), 0), "losses": _int(e.get("losses"), 0),
            "hotStreak": bool(e.get("hotStreak")), "veteran": bool(e.get("veteran")),
            "freshBlood": bool(e.get("freshBlood")), "inactive": bool(e.get("inactive"))}


def mastery_summary(rows, champion_id: int) -> dict:
    rows = sorted((r for r in rows or [] if isinstance(r, dict)), key=lambda r: -(_int(r.get("championPoints"), 0)))
    cur = next((r for r in rows if _int(r.get("championId")) == champion_id), None)
    rank_of = next((i + 1 for i, r in enumerate(rows) if _int(r.get("championId")) == champion_id), None)
    return {
        "mastery": {"level": _int(cur.get("championLevel"), 0), "points": _int(cur.get("championPoints"), 0),
                    "lastPlayTime": _int(cur.get("lastPlayTime"), 0), "rank": rank_of,
                    "grades": [str(g) for g in cur.get("milestoneGrades") or [] if isinstance(g, str)][:10],
                    "milestone": _int(cur.get("championSeasonMilestone"), 0)} if cur else None,
        "top": [{"championId": _int(r.get("championId"), 0), "level": _int(r.get("championLevel"), 0),
                 "points": _int(r.get("championPoints"), 0)} for r in rows[:3]],
        "champions": len(rows),
    }


# ---------- one match of someone's recent history ----------

def match_view(match: dict):
    """(match id, end ms, duration s, queue, remake, participants) of a raw match-v5 answer or a stored
    (trimmed) match file. Participants: (puuid or None, riot id lowercase, part dict)."""
    if not isinstance(match, dict):
        return None
    if "info" in match:  # raw match-v5
        info = match.get("info") or {}
        mid = (match.get("metadata") or {}).get("matchId")
        duration = _int(info.get("gameDuration"), 0) or 0
        if duration > 100_000:
            duration //= 1000
        end = _int(info.get("gameEndTimestamp")) or (_int(info.get("gameStartTimestamp"), 0) + duration * 1000)
        parts = [p for p in info.get("participants") or [] if isinstance(p, dict)]
        remake = any(p.get("gameEndedInEarlySurrender") for p in parts)
        rows = [(p.get("puuid"), _part_riot_id(p).lower(), p) for p in parts]
        return mid, end, duration, _int(info.get("queueId"), 0), remake, rows
    parts = [p for p in match.get("participants") or [] if isinstance(p, dict)]
    rows = [(None, _part_riot_id(p).lower(), p) for p in parts]
    return (match.get("id"), _int(match.get("end"), 0), _int(match.get("duration"), 0), _int(match.get("queueId"), 0),
            bool(match.get("remake")), rows)


def game_summary(mid, end, duration, remake, part: dict) -> dict:
    return {"id": mid, "championId": _int(part.get("championId"), 0), "champion": part.get("championName") or "",
            "win": bool(part.get("win")), "k": _int(part.get("kills"), 0), "d": _int(part.get("deaths"), 0),
            "a": _int(part.get("assists"), 0),
            "cs": _int(part.get("totalMinionsKilled"), 0) + _int(part.get("neutralMinionsKilled"), 0),
            "dur": duration, "end": end, "pos": _position(part), "remake": bool(remake)}


# ---------- roles ----------

def role_scores(p: dict, prior: dict, tags: dict) -> dict:
    s = {r: 0.0 for r in ROLES}
    smite = SMITE in (p.get("spells") or [])
    s["JUNGLE"] += 6 if smite else -6
    seen = Counter(g.get("pos") for g in (p.get("form") or {}).get("games") or [] if g.get("pos") in ROLES)
    n = sum(seen.values())
    if n:
        for r in ROLES:
            s[r] += 4 * seen[r] / n
    c = prior.get(p.get("championId"))
    if c:
        total = sum(c.values())
        for r in ROLES:
            s[r] += 3 * (c[r] + 0.2) / (total + 1)
    for spell in p.get("spells") or []:
        for r, w in SPELL_HINTS.get(spell, {}).items():
            s[r] += w
    for r, w in TAG_HINTS.get(tags.get(p.get("championId")), {}).items():
        s[r] += w
    return s


def assign_roles(parts: list, prior: dict, tags: dict) -> None:
    """Sets p["role"] for each team of five (best total score over the 120 orders)."""
    for team in {p["teamId"] for p in parts}:
        members = [p for p in parts if p["teamId"] == team]
        if len(members) != len(ROLES):
            for p in members:
                p["role"] = None
            continue
        scores = [role_scores(p, prior, tags) for p in members]
        best = max(permutations(ROLES), key=lambda order: sum(sc[r] for sc, r in zip(scores, order)))
        for p, r in zip(members, best):
            p["role"] = r


def champion_tags(version) -> dict:
    """Champion key -> main Data Dragon tag ('Marksman', 'Support'…). {} when unreachable (never Riot's API)."""
    if not version:
        return {}
    try:
        req = urllib.request.Request(CHAMPIONS.format(version=version), headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.load(resp).get("data") or {}
        return {_int(c.get("key")): (c.get("tags") or [None])[0] for c in data.values()}
    except Exception as e:  # noqa: BLE001 - roles fall back to the other hints
        log(f"Live analysis: no Data Dragon champion tags ({e})")
        return {}


# ---------- the pass ----------

class Exhausted(Exception):
    """This pass has no requests left for the analysis."""


class Budget:
    """Counts the requests spent through it (retries included, as RiotClient counts them)."""

    def __init__(self, client, limit: int):
        self.client = client
        self.limit = max(0, int(limit))
        self.used = 0
        self.by_game: Counter = Counter()

    def get(self, url: str, game_id: str = ""):
        if self.used >= self.limit:
            raise Exhausted()
        before = self.client.calls
        try:
            return self.client.get(url)
        finally:
            n = max(1, self.client.calls - before)
            self.used += n
            self.by_game[game_id] += n


def _keep_form(p: dict) -> None:
    """Form games: the ones in the id list (newest first), or the newest FORM_GAMES while it is unknown."""
    form = p.setdefault("form", {"ids": None, "games": []})
    games = {g["id"]: g for g in form.get("games") or [] if isinstance(g, dict) and g.get("id")}
    if form.get("ids") is not None:
        form["games"] = [games[i] for i in form["ids"] if i in games]
    else:
        form["games"] = sorted(games.values(), key=lambda g: -(g.get("end") or 0))[:FORM_GAMES]


def run(client, routes, data_dir: Path, games: dict, puuids: dict, players: list, now: datetime, budget: int,
        cache: dict | None = None, keep_on_error: bool = False, tags_loader=None, ddragon_version=None) -> dict:
    """Writes live/<gameId>.json for each live game in `games` (gameId -> spectator answer) and deletes the
    files of games that are over. Never raises Riot errors. Returns {files, calls, games, pending}."""
    platform, _account_route, match_route = routes
    files = 0
    spent = Budget(client, budget)
    key_of = dict(puuids)  # PUUID -> challenge key (this pass only)
    by_key = {p["key"]: p for p in players}
    challenge_ids = {str(p.get("riotId") or "").lower(): p["key"] for p in players}
    cache = cache if cache is not None else {}

    docs, slot_puuid = {}, {}  # gameId -> file being built; gameId -> {slot: puuid}
    for gid, game in games.items():
        if not GAME_ID.match(str(gid)):
            continue
        path = live_path(data_dir, gid)
        prev = _load(path) if path.exists() else None
        prev = prev if isinstance(prev, dict) and prev.get("version") == VERSION else None
        doc = game_header(game, now, prev)
        doc["calls"] = _int((prev or {}).get("calls"), 0)
        doc["premades"] = dict((prev or {}).get("premades") or {})
        old = {slot(p): p for p in (prev or {}).get("participants") or []}
        parts, puuid_by_slot = [], {}
        for raw in game.get("participants") or []:
            if not isinstance(raw, dict):
                continue
            base = participant_base(raw)
            kept = old.get(slot(base), {})
            p = {**{k: v for k, v in kept.items() if k not in base}, **base}
            key = key_of.get(raw.get("puuid")) or challenge_ids.get(base["riotId"].lower())
            if key:
                p["key"] = key
            p.setdefault("rankRead", False)
            p.setdefault("masteryRead", False)
            p.setdefault("fails", 0)
            if raw.get("puuid") and not p.get("bot"):
                puuid_by_slot[slot(p)] = raw["puuid"]
            parts.append(p)
        doc["participants"] = parts
        docs[str(gid)] = doc
        slot_puuid[str(gid)] = puuid_by_slot

    stored = scan_stored(data_dir, {p["riotId"].lower() for d in docs.values() for p in d["participants"]}) \
        if docs else {"prior": {}, "names": {}, "met": {}}

    # Challenge players: rank and form from state.json (free), every pass so they stay current.
    for doc in docs.values():
        for p in doc["participants"]:
            entry = by_key.get(p.get("key"))
            if entry:
                p["rank"] = ({**entry["rank"], "veteran": False, "freshBlood": False, "inactive": False}
                             if entry.get("rank") else None)
                p["rankRead"] = True
                p["form"] = {"ids": None, "games": challenge_form(entry, stored["names"]), "source": "challenge"}
                p["level"] = entry.get("level")
            met = stored["met"].get(p["riotId"].lower())
            p["met"] = [{"key": k, "with": v[0], "against": v[1], "winsWith": v[2], "winsAgainst": v[3]}
                        for k, v in sorted(met.items())] if met and not p.get("key") else []

    def give_up(p, what):
        p["fails"] = p.get("fails", 0) + 1
        if p["fails"] >= 3:
            log(f"Live analysis: giving up on {what} of {p['riotId'] or slot(p)}")
            return True
        return False

    def analysed():
        for gid, doc in docs.items():
            if doc["analysis"]:
                for p in doc["participants"]:
                    puuid = slot_puuid[gid].get(slot(p))
                    if puuid:
                        yield gid, doc, p, puuid

    # puuid -> (gameId, participant), to credit one downloaded match to everyone in it.
    live_by_puuid = {puuid: (gid, p) for gid, doc, p, puuid in analysed()}
    live_by_rid = {p["riotId"].lower(): (gid, p) for gid, doc, p, _ in analysed() if p["riotId"]}

    def credit(match) -> None:
        view = match_view(match)
        if not view or not view[0]:
            return
        mid, end, duration, _queue, remake, rows = view
        teams: dict = {}
        for puuid, rid, part in rows:
            hit = live_by_puuid.get(puuid) if puuid else None
            hit = hit or live_by_rid.get(rid)
            if not hit:
                continue
            gid, p = hit
            teams.setdefault((gid, p["teamId"], _int(part.get("teamId"), 0)), []).append(p["riotId"])
            if p.get("key"):
                continue  # challenge players keep their challenge form (state.json)
            form = p.setdefault("form", {"ids": None, "games": []})
            if not any(g.get("id") == mid for g in form.get("games") or []):
                form.setdefault("games", []).append(game_summary(mid, end, duration, remake, part))
            lvl = _int(part.get("summonerLevel"))
            if lvl and end >= _int(p.get("levelAt"), 0):
                p["level"], p["levelAt"] = lvl, end
            _keep_form(p)
        for (gid, _live_team, _match_team), rids in teams.items():
            if len(rids) >= 2 and not remake:
                docs[gid]["premades"][mid] = sorted(rids)

    def stored_match(mid):
        if mid in cache:
            return cache[mid]
        path = data_dir / "matches" / f"{mid}.json"
        return _load(path) if path.exists() else None

    stop = None
    try:
        # 1. rank (outside the challenge)
        for gid, doc, p, puuid in list(analysed()):
            if p["rankRead"] or p.get("key"):
                continue
            try:
                leagues = spent.get(LEAGUE.format(platform=platform, puuid=puuid), gid)
            except (Exhausted, KeyProblem):
                raise
            except Exception as e:  # noqa: BLE001 - one player failing must not stop the analysis
                log(f"Live analysis: rank of {p['riotId']} failed ({e})")
                if give_up(p, "rank"):
                    p["rankRead"], p["rank"] = True, None
                continue
            p["rank"], p["flex"], p["rankRead"] = rank_entry(leagues, "RANKED_SOLO_5x5"), \
                rank_entry(leagues, "RANKED_FLEX_SR"), True
        # 2. mastery (everyone)
        for gid, doc, p, puuid in list(analysed()):
            if p["masteryRead"]:
                continue
            try:
                rows = spent.get(MASTERY.format(platform=platform, puuid=puuid), gid)
            except (Exhausted, KeyProblem):
                raise
            except Exception as e:  # noqa: BLE001
                log(f"Live analysis: mastery of {p['riotId']} failed ({e})")
                if give_up(p, "mastery"):
                    p["masteryRead"] = True
                continue
            p.update(mastery_summary(rows or [], p["championId"]))
            p["masteryRead"] = True
        # 3. ids of the recent soloQ games (outside the challenge)
        for gid, doc, p, puuid in list(analysed()):
            form = p.setdefault("form", {"ids": None, "games": []})
            if p.get("key") or form.get("ids") is not None:
                continue
            try:
                ids = spent.get(MATCH_IDS.format(route=match_route, puuid=puuid, count=FORM_GAMES), gid)
            except (Exhausted, KeyProblem):
                raise
            except Exception as e:  # noqa: BLE001
                log(f"Live analysis: match ids of {p['riotId']} failed ({e})")
                if give_up(p, "match ids"):
                    form["ids"] = []
                continue
            form["ids"] = [str(i) for i in ids or [] if isinstance(i, str)][:FORM_GAMES]
            form["source"] = "riot"
            _keep_form(p)
        # 4. the matches, round robin: everyone's newest first
        for depth in range(FORM_GAMES):
            for gid, doc, p, puuid in list(analysed()):
                form = p.get("form") or {}
                ids = form.get("ids") or []
                if p.get("key") or depth >= len(ids):
                    continue
                mid = ids[depth]
                if any(g.get("id") == mid for g in form.get("games") or []):
                    continue
                match = stored_match(mid)
                if match is None:
                    try:
                        match = spent.get(MATCH.format(route=match_route, match_id=mid), gid)
                    except (Exhausted, KeyProblem):
                        raise
                    except Exception as e:  # noqa: BLE001
                        log(f"Live analysis: match {mid} failed ({e})")
                        continue
                    if match is None:  # 404: drop it from the list
                        form["ids"] = [i for i in ids if i != mid]
                        continue
                    cache[mid] = match
                credit(match)
    except Exhausted:
        stop = "budget"
    except KeyProblem as e:
        stop = "key"
        log(f"Live analysis: the key was refused ({e}); stopped for this pass")

    tags = None
    for gid, doc in docs.items():
        parts = doc["participants"]
        for p in parts:
            if not p.get("key"):
                _keep_form(p)
        if tags is None:
            tags = (tags_loader or champion_tags)(ddragon_version) if any(len(d["participants"]) == 10
                                                                            for d in docs.values()) else {}
        assign_roles(parts, stored["prior"], tags)
        # Premades only among the listed recent games.
        listed = {g.get("id") for p in parts for g in (p.get("form") or {}).get("games") or []}
        doc["premades"] = {k: v for k, v in sorted(doc["premades"].items()) if k in listed}
        doc["progress"] = progress(doc)
        doc["calls"] += spent.by_game[gid]  # requests spent on this game, all passes
    for doc in docs.values():
        if _write(live_path(data_dir, doc["gameId"]), doc):
            files += 1

    files += cleanup(data_dir, set(docs), now, keep_on_error)
    pending = sum(doc["progress"]["pending"] for doc in docs.values())
    return {"files": files, "calls": spent.used, "games": len(docs), "pending": pending, "stoppedBy": stop}


def progress(doc: dict) -> dict:
    """How complete the analysis is: rank and mastery read, recent games in, requests still needed."""
    parts = [p for p in doc["participants"] if not p.get("bot")]
    if not doc.get("analysis"):
        return {"rank": 0, "mastery": 0, "form": 0, "players": len(parts), "pending": 0, "done": True}
    rank = sum(1 for p in parts if p.get("rankRead"))
    mastery = sum(1 for p in parts if p.get("masteryRead"))
    form = pending = 0
    for p in parts:
        f = p.get("form") or {}
        if p.get("key"):
            form += 1
            continue
        if f.get("ids") is None:
            pending += 1 + FORM_GAMES
            continue
        have = len(f.get("games") or [])
        pending += max(0, len(f["ids"]) - have)
        form += 1 if have >= len(f["ids"]) else 0
    pending += (len(parts) - rank) + (len(parts) - mastery)
    return {"rank": rank, "mastery": mastery, "form": form, "players": len(parts), "pending": pending,
            "done": pending == 0}


def cleanup(data_dir: Path, keep: set, now: datetime, keep_on_error: bool = False) -> int:
    """Deletes live/<gameId>.json of games no longer live. With keep_on_error (a spectator request failed
    this pass) a game seen in the last KEEP_ON_ERROR_S is kept. Returns how many files were deleted."""
    folder = live_dir(data_dir)
    if not folder.is_dir():
        return 0
    removed = 0
    for path in folder.glob("*"):
        if path.stem in keep and path.suffix == ".json":
            continue
        if keep_on_error and path.suffix == ".json":
            seen = (_load(path) or {}).get("seenAt")
            try:
                age = (now - datetime.fromisoformat(str(seen).replace("Z", "+00:00"))).total_seconds()
            except ValueError:
                age = KEEP_ON_ERROR_S + 1
            if age <= KEEP_ON_ERROR_S:
                continue
        try:
            path.unlink()
            removed += 1
        except OSError as e:
            log(f"Live analysis: could not delete {path.name} ({e})")
    return removed


def enabled() -> bool:
    return os.environ.get("SOLOQ_LIVE_ANALYSIS", "").strip().lower() not in ("off", "0", "false", "no")
