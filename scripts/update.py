#!/usr/bin/env python3
"""
Recolector del reto de soloQ.

Lee config.json, consulta la API de Riot y escribe docs/data/state.json,
que es lo que pinta la web. Solo usa la biblioteca estandar de Python.

    RIOT_API_KEY=RGAPI-xxxx python scripts/update.py

En GitHub Actions la clave llega desde el secreto RIOT_API_KEY.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config.json"
STATE_PATH = ROOT / "docs" / "data" / "state.json"

# servidor -> (plataforma, enrutado de account-v1, enrutado de match-v5)
SERVERS = {
    "EUW": ("euw1", "europe", "europe"),
    "EUNE": ("eun1", "europe", "europe"),
    "TR": ("tr1", "europe", "europe"),
    "RU": ("ru", "europe", "europe"),
    "NA": ("na1", "americas", "americas"),
    "BR": ("br1", "americas", "americas"),
    "LAN": ("la1", "americas", "americas"),
    "LAS": ("la2", "americas", "americas"),
    "OCE": ("oc1", "americas", "sea"),
    "KR": ("kr", "asia", "asia"),
    "JP": ("jp1", "asia", "asia"),
}

SOLO_QUEUE = 420
MIN_INTERVAL = 1.25      # segundos entre peticiones: ~96 cada 2 min (limite de las claves: 100 / 2 min)
MAX_NEW_MATCHES = 160    # partidas nuevas por ejecucion (~3,5 min como mucho); si hay mas, entran en la siguiente
MAX_RETRIES = 4
# Dias antes de la fecha limite en los que un jugador que pasa a "sin clasificar" se toma como
# reinicio de temporada (y no como un fallo puntual de la API).
RESET_WINDOW = timedelta(days=3)
USER_AGENT = "soloq-challenge-tracker/1.0"
DDRAGON_VERSIONS = "https://ddragon.leagueoflegends.com/api/versions.json"

TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND",
         "MASTER", "GRANDMASTER", "CHALLENGER"]
TIERS_ES = {"HIERRO": "IRON", "BRONCE": "BRONZE", "PLATA": "SILVER", "ORO": "GOLD",
            "PLATINO": "PLATINUM", "ESMERALDA": "EMERALD", "DIAMANTE": "DIAMOND",
            "MAESTRO": "MASTER", "GRANMAESTRO": "GRANDMASTER", "ASPIRANTE": "CHALLENGER"}
DIVISIONS = ["IV", "III", "II", "I"]

# El cliente de LoL copia los Riot ID con marcas invisibles de direccion de texto (U+2066...).
INVISIBLE = dict.fromkeys(map(ord, "​‌‍‎‏‪‫‬‭‮"
                                   "⁦⁧⁨⁩﻿"))


def clean_text(value) -> str:
    return str(value or "").translate(INVISIBLE).strip()


class KeyProblem(Exception):
    """La API key no es valida o ha caducado."""


def log(msg: str) -> None:
    print(msg, flush=True)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(value: str) -> datetime:
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError(f"La fecha {value!r} necesita zona horaria, p. ej. 2026-12-08T00:00:00+01:00")
    return dt.astimezone(timezone.utc)


def parse_rank(text):
    """'ORO IV 20', 'Gold 4 20 LP' o 'Master 150' -> {'tier', 'division', 'lp'}."""
    if not text:
        return None
    tokens = str(text).upper().replace("LP", " ").split()
    if len(tokens) > 1 and tokens[0] == "GRAN":
        tokens = ["GRANMAESTRO"] + tokens[2:]
    if not tokens:
        return None
    tier = TIERS_ES.get(tokens[0], tokens[0])
    if tier not in TIERS:
        raise ValueError(f"Rango inicial no reconocido: {text!r}")
    rest = tokens[1:]
    division = "I"
    if TIERS.index(tier) < 7:
        if not rest:
            raise ValueError(f"Falta la division en el rango inicial {text!r}")
        d = rest.pop(0)
        d = {"1": "I", "2": "II", "3": "III", "4": "IV"}.get(d, d)
        if d not in DIVISIONS:
            raise ValueError(f"Division no reconocida en {text!r}")
        division = d
    lp = int(rest[0]) if rest else 0
    return {"tier": tier, "division": division, "lp": lp}


class RiotClient:
    """Cliente minimo con espaciado entre peticiones y reintentos."""

    def __init__(self, key: str):
        self.key = key
        self.last = 0.0
        self.calls = 0

    def get(self, url: str):
        for attempt in range(MAX_RETRIES):
            wait = self.last + MIN_INTERVAL - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            self.calls += 1
            req = urllib.request.Request(url, headers={"X-Riot-Token": self.key, "User-Agent": USER_AGENT})
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    return json.load(resp)
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code in (401, 403):
                    raise KeyProblem(f"HTTP {e.code}") from e
                if e.code == 429:
                    retry = int(e.headers.get("Retry-After") or 10)
                    log(f"   limite de peticiones: espero {retry} s")
                    time.sleep(retry + 1)
                    continue
                if e.code >= 500:
                    time.sleep(2 ** attempt)
                    continue
                raise
            except (urllib.error.URLError, TimeoutError):
                time.sleep(2 ** attempt)
        raise RuntimeError("Riot no responde tras varios intentos")


def ddragon_version(fallback):
    try:
        req = urllib.request.Request(DDRAGON_VERSIONS, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.load(resp)[0]
    except Exception as e:  # noqa: BLE001 - un fallo aqui no debe parar la actualizacion
        log(f"Aviso: no pude leer la version de Data Dragon ({e})")
        return fallback


def summarize_match(match: dict, puuid: str):
    info = match.get("info") or {}
    part = next((p for p in info.get("participants", []) if p.get("puuid") == puuid), None)
    if not part:
        return None
    duration = int(info.get("gameDuration") or 0)
    if duration > 100_000:  # partidas antiguas venian en milisegundos
        duration //= 1000
    end = info.get("gameEndTimestamp") or (info.get("gameStartTimestamp", 0) + duration * 1000)
    return {
        "id": match["metadata"]["matchId"],
        "end": int(end),
        "duration": duration,
        "champion": part.get("championName", ""),
        "position": part.get("teamPosition") or part.get("individualPosition") or "",
        "win": bool(part.get("win")),
        "remake": bool(part.get("gameEndedInEarlySurrender")),
        "kills": part.get("kills", 0),
        "deaths": part.get("deaths", 0),
        "assists": part.get("assists", 0),
        "cs": part.get("totalMinionsKilled", 0) + part.get("neutralMinionsKilled", 0),
        "vision": part.get("visionScore", 0),
        "damage": part.get("totalDamageDealtToChampions", 0),
        "gold": part.get("goldEarned", 0),
        "multikill": part.get("largestMultiKill", 0),
        "pentas": part.get("pentaKills", 0),
        "team": part.get("teamId", 0),
    }


def list_match_ids(client: RiotClient, route: str, puuid: str, start: datetime, until: datetime):
    ids, begin = [], 0
    while True:
        params = urllib.parse.urlencode({
            "startTime": int(start.timestamp()), "endTime": int(until.timestamp()),
            "queue": SOLO_QUEUE, "type": "ranked", "start": begin, "count": 100,
        })
        page = client.get(f"https://{route}.api.riotgames.com/lol/match/v5/matches/by-puuid/{puuid}/ids?{params}") or []
        ids.extend(page)
        if len(page) < 100 or begin >= 900:
            return ids
        begin += 100


def update_player(client, routes, entry, start, end, now, budget, cache):
    platform, account_route, match_route = routes
    game_name, _, tag = entry["riotId"].partition("#")
    if not game_name or not tag:
        entry["error"] = "El Riot ID debe tener la forma Nombre#TAG"
        return
    q = urllib.parse.quote
    account = client.get(
        f"https://{account_route}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/{q(game_name)}/{q(tag)}")
    if not account:
        entry["error"] = f"No existe el Riot ID {entry['riotId']}: revisa el nombre y el #TAG en config.json"
        return
    # El PUUID depende de la API key, asi que se resuelve en cada ejecucion y no se guarda.
    puuid = account["puuid"]
    entry["riotId"] = f"{account.get('gameName', game_name)}#{account.get('tagLine', tag)}"

    summoner = client.get(f"https://{platform}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/{puuid}")
    if summoner:
        entry["profileIconId"] = summoner.get("profileIconId")
        entry["level"] = summoner.get("summonerLevel")

    # Pasada la fecha limite, o si la temporada ya se ha reiniciado, el rango queda congelado:
    # es la clasificacion final.
    if now < end and not entry.get("frozenAt"):
        leagues = client.get(f"https://{platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/{puuid}") or []
        solo = next((x for x in leagues if x.get("queueType") == "RANKED_SOLO_5x5"), None)
        rank = None
        if solo:
            rank = {
                "tier": solo["tier"], "division": solo["rank"], "lp": solo["leaguePoints"],
                "wins": solo["wins"], "losses": solo["losses"], "hotStreak": bool(solo.get("hotStreak")),
            }
        last = entry["history"][-1] if entry["history"] else None
        # Dentro de una temporada las victorias + derrotas nunca bajan y nadie vuelve a "sin clasificar":
        # si pasa, Riot ha empezado la temporada nueva y nos quedamos con el ultimo rango leido.
        reset = bool(last) and (
            (rank is None and now >= end - RESET_WINDOW)
            or (rank is not None and rank["wins"] + rank["losses"] < last["wins"] + last["losses"]))
        if reset:
            entry["frozenAt"] = iso(now)
            log("   la temporada se ha reiniciado: rango congelado con la ultima lectura")
        elif rank is None and entry["rank"]:
            log("   Riot no devuelve rango (fallo puntual?): se mantiene el anterior")
        else:
            if rank:
                snap = {k: rank[k] for k in ("tier", "division", "lp", "wins", "losses")}
                if not last or any(last.get(k) != v for k, v in snap.items()):
                    entry["history"].append({"t": iso(now), **snap})
            elif not entry["history"] and not entry.get("unrankedAt"):
                # Sin rango al empezar: su inicio sera el rango con el que se clasifique.
                entry["unrankedAt"] = iso(now)
            entry["rank"] = rank

    # Las partidas de la temporada nueva ya no cuentan.
    limit = min(end, parse_time(entry["frozenAt"])) if entry.get("frozenAt") else end

    if now >= start:
        ids = list_match_ids(client, match_route, puuid, start, min(now, limit))
        known = {m["id"] for m in entry["matches"]}
        new = [i for i in ids if i not in known]  # la API las da de mas nueva a mas antigua
        for match_id in new[:budget]:
            match = cache.get(match_id)
            if match is None:
                match = client.get(f"https://{match_route}.api.riotgames.com/lol/match/v5/matches/{match_id}")
                if match is None:
                    continue
                cache[match_id] = match
            summary = summarize_match(match, puuid)
            if summary:
                entry["matches"].append(summary)
        if len(new) > budget:
            log(f"   quedan {len(new) - budget} partidas por descargar; entran en la siguiente ejecucion")

    start_ms, end_ms = start.timestamp() * 1000, limit.timestamp() * 1000
    entry["matches"] = sorted(
        (m for m in entry["matches"] if start_ms <= m["end"] <= end_ms),
        key=lambda m: m["end"], reverse=True)


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def main() -> int:
    config = load_json(CONFIG_PATH, None)
    if config is None:
        log("No encuentro config.json")
        return 1
    previous = load_json(STATE_PATH, {})
    server = str(config.get("server", "EUW")).upper()
    if server not in SERVERS:
        log(f"Servidor desconocido: {server}. Usa uno de: {', '.join(SERVERS)}")
        return 1
    routes = SERVERS[server]
    start, end = parse_time(config["start"]), parse_time(config["end"])
    now = datetime.now(timezone.utc)

    prev_players = {p.get("key"): p for p in previous.get("players", [])}
    players = []
    for cp in config.get("players", []):
        riot_id = clean_text(cp.get("riotId"))
        key = riot_id.lower()
        prev = prev_players.get(key, {})
        players.append({
            "key": key,
            "name": clean_text(cp.get("name")) or riot_id.split("#")[0],
            "riotId": prev.get("riotId") or riot_id,
            "profileIconId": prev.get("profileIconId"),
            "level": prev.get("level"),
            "rank": prev.get("rank"),
            "startRank": parse_rank(cp.get("startRank")),
            "history": list(prev.get("history", [])),
            "frozenAt": prev.get("frozenAt"),
            "unrankedAt": prev.get("unrankedAt"),
            "matches": list(prev.get("matches", [])),
            "error": None,
        })

    api_key = os.environ.get("RIOT_API_KEY", "").strip()
    status, message, calls = "ok", "", 0
    if not api_key:
        status, message = "no_key", "Falta la API key de Riot (secreto RIOT_API_KEY)."
        log(message)
    else:
        client = RiotClient(api_key)
        cache: dict = {}
        budget = max(10, MAX_NEW_MATCHES // max(1, len(players)))
        try:
            for entry in players:
                log(f"-> {entry['name']} ({entry['riotId']})")
                try:
                    update_player(client, routes, entry, start, end, now, budget, cache)
                except KeyProblem:
                    raise
                except Exception as e:  # noqa: BLE001 - un jugador con problemas no tumba al resto
                    entry["error"] = f"Error consultando a Riot: {e}"
                if entry["error"]:
                    log(f"   ERROR: {entry['error']}")
                else:
                    r = entry["rank"]
                    rank_txt = f"{r['tier']} {r['division']} {r['lp']} LP" if r else "sin clasificar"
                    log(f"   {rank_txt} | {len(entry['matches'])} partidas en el reto")
        except KeyProblem as e:
            status = "key_error"
            message = "La API key de Riot no es valida o ha caducado. Renueva el secreto RIOT_API_KEY."
            log(f"{message} ({e})")
        calls = client.calls
        if status == "ok" and any(p["error"] for p in players):
            status, message = "partial", "Algunos jugadores no se pudieron actualizar."

    prev_meta = previous.get("meta", {})
    state = {
        "meta": {
            "status": status,
            "message": message,
            "ddragonVersion": ddragon_version(prev_meta.get("ddragonVersion")),
            "demo": False,
        },
        "challenge": {
            "name": config.get("name") or "SoloQ Challenge",
            "server": server,
            "start": iso(start),
            "end": iso(end),
        },
        "players": players,
    }
    digest = hashlib.sha256(json.dumps(state, sort_keys=True).encode("utf-8")).hexdigest()
    changed = digest != prev_meta.get("digest")
    state["meta"]["digest"] = digest
    state["meta"]["updatedAt"] = iso(now) if changed or not prev_meta.get("updatedAt") else prev_meta["updatedAt"]
    state["meta"]["checkedAt"] = iso(now)

    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    log(f"Estado: {status} | peticiones a Riot: {calls} | cambios: {'si' if changed else 'no'}")

    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"changed={'true' if changed else 'false'}\nstatus={status}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
