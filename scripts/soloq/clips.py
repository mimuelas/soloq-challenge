"""Clips: the answers of a Google Form (published as CSV) -> docs/data/clips.json.

People upload a clip to Medal, YouTube, Twitch, TikTok or Streamable and paste the link in the
form (who appears in it, a title or trash talk line, who sends it). The form's answer sheet is
published to the web as CSV; its URL goes in config.json -> "clipsCsv" (it is not a secret).
Each collector pass downloads it and rewrites clips.json; nothing goes to Riot.

Columns are found by their header (the form questions, in Spanish), so the order may change:
  "Marca temporal" (timestamp, dd/mm/yyyy hh:mm:ss in Spain time), "Enlace…" (the clip URL),
  "¿Quién sale…" (comma separated player names, as in config.json), "Título…" (optional),
  "¿Quién lo sube…" (free text), and optionally an "Oculto" column the owner adds to the sheet:
  any text there hides the row. Deleting the row in the sheet also removes the clip.

Only links from the platforms in PLATFORMS are kept; anything else is dropped (and logged).
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

SCHEMA = 1
MAX_TITLE = 100
MAX_BY = 30
MAX_CLIPS = 500
TIMEOUT = 20
MAX_BYTES = 2_000_000

# host (without "www.") -> platform name the page uses to embed it
PLATFORMS = {
    "youtube.com": "youtube", "m.youtube.com": "youtube", "youtu.be": "youtube",
    "medal.tv": "medal",
    "twitch.tv": "twitch", "clips.twitch.tv": "twitch", "m.twitch.tv": "twitch",
    "tiktok.com": "tiktok", "vm.tiktok.com": "tiktok", "m.tiktok.com": "tiktok",
    "streamable.com": "streamable",
}


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text).strip().lower()


def _clean(text, limit: int) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(text or ""))).strip()[:limit].strip()


def platform_of(url: str) -> str | None:
    """Platform for a clip link, or None if it is not an https link of a known platform."""
    try:
        u = urlparse(str(url or "").strip())
    except ValueError:
        return None
    if u.scheme not in ("https", "http") or not u.hostname:
        return None
    host = u.hostname.lower()
    host = host[4:] if host.startswith("www.") else host
    return PLATFORMS.get(host)


def _column(headers: list[str], *needles: str) -> int | None:
    for i, h in enumerate(headers):
        n = _norm(h)
        if any(x in n for x in needles):
            return i
    return None


def parse_time(text: str) -> str | None:
    """Google Sheets timestamp (Spain time) -> ISO UTC. Accepts dd/mm/yyyy h:mm[:ss]."""
    m = re.match(r"\s*(\d{1,2})/(\d{1,2})/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?", str(text or ""))
    if not m:
        return None
    d, mo, y, h, mi, s = (int(x or 0) for x in m.groups())
    try:
        local = datetime(y, mo, d, h, mi, s)
    except ValueError:
        return None
    # Spain: UTC+1 in winter, UTC+2 from the last Sunday of March to the last Sunday of October.
    def last_sunday(month):
        day = datetime(y, month, 31)
        return day - timedelta(days=(day.weekday() + 1) % 7)
    summer = last_sunday(3).replace(hour=2) <= local < last_sunday(10).replace(hour=3)
    utc = local - timedelta(hours=2 if summer else 1)
    return utc.replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_csv(text: str, players: list[dict]) -> tuple[list[dict], list[str]]:
    """Returns (clips newest first, warnings). players: [{key, name}] of the challenge."""
    rows = list(csv.reader(io.StringIO(text)))
    if not rows:
        return [], []
    headers = rows[0]
    c_time = _column(headers, "marca temporal", "timestamp")
    c_url = _column(headers, "enlace", "link", "url")
    c_who = _column(headers, "quien sale", "quienes salen", "jugador")
    c_title = _column(headers, "titulo", "frase")
    c_by = _column(headers, "quien lo sube", "tu nombre", "subido por")
    c_hidden = _column(headers, "oculto", "ocultar")
    if c_url is None:
        return [], ["clips: no link column in the CSV"]
    by_name = {_norm(p["name"]): p["key"] for p in players}
    clips, warnings, seen = [], [], set()
    cell = lambda row, i: row[i] if i is not None and i < len(row) else ""
    for n, row in enumerate(rows[1:], start=2):
        if not any(x.strip() for x in row):
            continue
        if cell(row, c_hidden).strip():
            continue
        url = cell(row, c_url).strip()
        platform = platform_of(url)
        if not platform:
            warnings.append(f"clips: row {n}: link not accepted ({url[:60]!r})")
            continue
        if url in seen:
            continue
        seen.add(url)
        keys = []
        for name in re.split(r"[,;]", cell(row, c_who)):
            key = by_name.get(_norm(name))
            if key and key not in keys:
                keys.append(key)
        clips.append({
            "id": hashlib.sha1(url.encode("utf-8")).hexdigest()[:12],
            "url": url,
            "platform": platform,
            "players": keys,
            "title": _clean(cell(row, c_title), MAX_TITLE),
            "by": _clean(cell(row, c_by), MAX_BY),
            "at": parse_time(cell(row, c_time)),
        })
    clips.sort(key=lambda c: c["at"] or "", reverse=True)
    return clips[:MAX_CLIPS], warnings


def fetch_csv(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "soloq-challenge-collector"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as res:  # noqa: S310 - fixed https URL from config.json
        return res.read(MAX_BYTES).decode("utf-8", "replace")


def run(config: dict, players: list[dict], data_dir: Path, fetch=fetch_csv) -> dict:
    """Rewrites data_dir/clips.json if the form has a published CSV. Returns {files, clips, warnings}."""
    url = str(config.get("clipsCsv") or "").strip()
    if not url:
        return {"files": 0, "clips": None, "warnings": []}
    if not url.startswith("https://docs.google.com/"):
        return {"files": 0, "clips": None, "warnings": ["clips: clipsCsv must be a docs.google.com link"]}
    clips, warnings = parse_csv(fetch(url), players)
    out = data_dir / "clips.json"
    text = json.dumps({"schema": SCHEMA, "clips": clips}, ensure_ascii=False, indent=1) + "\n"
    if out.exists() and out.read_text(encoding="utf-8") == text:
        return {"files": 0, "clips": len(clips), "warnings": warnings}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    return {"files": 1, "clips": len(clips), "warnings": warnings}
