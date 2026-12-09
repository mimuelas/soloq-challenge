#!/usr/bin/env python3
"""
Import the pickem bets sent by WhatsApp into docs/data/picks.json.

    python scripts/import_picks.py apuestas.txt [more.txt ...]
    python scripts/import_picks.py - < apuestas.txt        (stdin)

Each bet is the text the #/pickem page copies; its last line carries the bet encoded:

    PICKEM:v2:<base64url of UTF-8 JSON {v, n, r, l, c, f, t, x}>:FIN

n voter name, r ranking (player names, first to last), l last place (name), c category picks
(player names, in the order of pickem.json categories), f optional trash talk line (cut to 80
characters), t epoch seconds when it was copied. x is the optional spicy part (added on
09/12/2026, so the v2 bets sent before it stay valid): {s: spicy picks (names, in the order of
pickem.json `spicy`), j: joker category or spicy id, w: league the winner reaches (one of
WINNER_TIERS), o: optional name the trash talk line is aimed at}. Anything around the lines (chat timestamps,
other messages) is ignored, and so are spaces or line breaks a chat app may insert inside the
encoded part.

v1 lines (the first form, with 1-vs-1 duels in `d` instead of categories) are still accepted:
their order and last place are kept and the bet is stored with "version": 1 and no categories
(the page counts only those two parts for it). A newer v2 bet from the same voter replaces it.

Incremental: the bets already in picks.json are kept and merged with the new texts, so the
organizers can import as bets arrive (re-pasting texts already imported is harmless).
--fresh ignores the existing picks.json.

Rules: player names must match docs/data/pickem.json exactly; one bet per voter
name (case and spaces ignored), the most recent `t` wins (ties: the one later in the input,
and new texts over picks.json), with a warning. Invalid bets are listed and nothing is
written unless --skip-invalid. Bets copied after the deadline are skipped unless
--allow-late. Before the deadline the script refuses to write unless --before-close:
picks.json is public once pushed, and the page lists those bets under the form.

On success writes picks.json ({schema, closesAt, players, categories, bets}, the format the page
reads) and sets "revealed": true in pickem.json, which tells the page that picks.json exists
(before the deadline it lists the bets received; after it, the reveal with points).
"""
from __future__ import annotations

import argparse
import base64
import binascii
import json
import re
import sys
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "docs" / "data" / "pickem.json"
DEFAULT_OUT = ROOT / "docs" / "data" / "picks.json"
SCHEMA = 2
MAX_NAME = 30
MAX_QUOTE = 80
VERSIONS = (1, 2)
WINNER_TIERS = ("GOLD", "PLATINUM", "EMERALD", "DIAMOND")

PREFIX = re.compile(r"PICKEM\s*:\s*v(\d+)\s*:", re.IGNORECASE)
WITH_END = re.compile(r"([A-Za-z0-9_\-\s]+?)\s*:\s*FIN", re.IGNORECASE)
NO_END = re.compile(r"\s*([A-Za-z0-9_\-]+)")


class BetError(ValueError):
    pass


def extract(text: str) -> list[tuple[int, str]]:
    """Returns (version, encoded payload) for every PICKEM line in the text, in order."""
    found = []
    for m in PREFIX.finditer(text):
        rest = text[m.end():]
        end = WITH_END.match(rest)
        bare = NO_END.match(rest)
        blob = end.group(1) if end else (bare.group(1) if bare else "")
        found.append((int(m.group(1)), re.sub(r"\s+", "", blob)))
    return found


def decode(blob: str) -> dict:
    try:
        raw = base64.urlsafe_b64decode(blob + "=" * (-len(blob) % 4))
        data = json.loads(raw.decode("utf-8"))
    except (binascii.Error, ValueError, UnicodeDecodeError) as e:
        raise BetError(f"unreadable bet ({e.__class__.__name__}): the text was cut or changed") from e
    if not isinstance(data, dict):
        raise BetError("unreadable bet: not an object")
    return data


def clean_name(name: object) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(name or ""))).strip()


def voter_id(name: str) -> str:
    return clean_name(name).casefold()


def to_bet(data: dict, config: dict) -> dict:
    """Validates a decoded payload against pickem.json and returns a picks.json bet."""
    by_name = {p["name"]: p["key"] for p in config["players"]}
    label = clean_name(data.get("n"))
    if not label:
        raise BetError("missing voter name")
    if len(label) > MAX_NAME:
        raise BetError(f"voter name longer than {MAX_NAME} characters")
    who = f"bet of {label}"
    ranking = data.get("r")
    if not isinstance(ranking, list) or not all(isinstance(n, str) for n in ranking) or sorted(ranking) != sorted(by_name):
        raise BetError(f"{who}: the order must have the {len(by_name)} players exactly once ({ranking!r})")
    last = data.get("l")
    if not isinstance(last, str) or last not in by_name:
        raise BetError(f"{who}: unknown last place {last!r}")
    version = data.get("v", 1)
    categories = {}
    if version == 2:
        picks = data.get("c")
        cats = config.get("categories") or []
        if not isinstance(picks, list) or len(picks) != len(cats):
            raise BetError(f"{who}: needs one pick per category ({len(cats)})")
        for cat, pick in zip(cats, picks):
            key = by_name.get(pick) if isinstance(pick, str) else None
            if key is None:
                raise BetError(f"{who}: unknown player {pick!r} in the category {cat['id']}")
            categories[cat["id"]] = key
    elif version != 1:
        raise BetError(f"{who}: unsupported version v{version}")
    t = data.get("t")
    if not isinstance(t, (int, float)) or isinstance(t, bool) or t <= 0:
        raise BetError(f"{who}: missing time")
    voted = datetime.fromtimestamp(int(t), tz=timezone.utc)
    bet = {
        "label": label,
        "version": version,
        "ranking": [by_name[n] for n in ranking],
        "last": by_name[last],
    }
    if version == 2:
        bet["categories"] = categories
        quote = clean_name(data.get("f"))[:MAX_QUOTE].strip()
        if quote:
            bet["quote"] = quote
        if data.get("x") is not None:
            bet.update(spicy_part(data["x"], config, by_name, who, bool(quote)))
    bet["votedAt"] = voted.strftime("%Y-%m-%dT%H:%M:%SZ")
    return bet


def spicy_part(x, config: dict, by_name: dict, who: str, has_quote: bool) -> dict:
    """Validates the optional spicy part of a v2 bet; returns the fields to add to the bet."""
    spicy = config.get("spicy") or []
    if not isinstance(x, dict) or not spicy:
        raise BetError(f"{who}: unexpected spicy part")
    picks = x.get("s")
    if not isinstance(picks, list) or len(picks) != len(spicy):
        raise BetError(f"{who}: needs one pick per spicy category ({len(spicy)})")
    out = {"spicy": {}}
    for cat, pick in zip(spicy, picks):
        key = by_name.get(pick) if isinstance(pick, str) else None
        if key is None:
            raise BetError(f"{who}: unknown player {pick!r} in the spicy category {cat['id']}")
        out["spicy"][cat["id"]] = key
    tier = x.get("w")
    if tier not in WINNER_TIERS:
        raise BetError(f"{who}: unknown winner league {tier!r}")
    out["tier"] = tier
    ids = {c["id"] for c in (config.get("categories") or [])} | {c["id"] for c in spicy}
    joker = x.get("j")
    if joker not in ids:
        raise BetError(f"{who}: unknown joker category {joker!r}")
    out["joker"] = joker
    target = x.get("o")
    if target is not None and has_quote:
        if not isinstance(target, str) or target not in by_name:
            raise BetError(f"{who}: unknown trash talk target {target!r}")
        out["quoteTo"] = by_name[target]
    return out


def parse_texts(texts: list[str], config: dict, allow_late: bool = False, existing: list[dict] | None = None):
    """Returns (bets, warnings, errors). Bets: one per voter, sorted by time.

    `existing` are the bets already in picks.json: they are kept unless a new text from the
    same voter is more recent (or equally recent: the new text wins)."""
    closes = datetime.fromisoformat(config["closesAt"])
    chosen: dict[str, tuple[float, int, dict]] = {}
    warnings: list[str] = []
    errors: list[str] = []
    old_bets = existing or []
    for i, bet in enumerate(old_bets):
        stamp = datetime.fromisoformat(bet["votedAt"].replace("Z", "+00:00")).timestamp()
        chosen[voter_id(bet["label"])] = (stamp, i - len(old_bets), bet)
    seq = 0
    for text in texts:
        for version, blob in extract(text):
            seq += 1
            try:
                if version not in VERSIONS:
                    raise BetError(f"unsupported version v{version}")
                if not blob:
                    raise BetError("empty PICKEM line")
                bet = to_bet(decode(blob), config)
            except BetError as e:
                errors.append(f"#{seq}: {e}")
                continue
            voted = datetime.fromisoformat(bet["votedAt"].replace("Z", "+00:00"))
            if voted > closes and not allow_late:
                warnings.append(f"#{seq}: bet of {bet['label']} copied after the deadline ({bet['votedAt']}): skipped")
                continue
            vid = voter_id(bet["label"])
            stamp = voted.timestamp()
            if vid in chosen:
                old = chosen[vid]
                if old[2] == bet:
                    continue  # the same text imported again
                keep_new = (stamp, seq) >= (old[0], old[1])
                warnings.append(f"#{seq}: {bet['label']} has more than one bet; keeping the one from "
                                f"{(bet if keep_new else old[2])['votedAt']}")
                if not keep_new:
                    continue
            chosen[vid] = (stamp, seq, bet)
    if seq == 0:
        errors.append("no PICKEM line found")
    bets = [b for _, _, b in sorted(chosen.values(), key=lambda x: (x[0], x[1]))]
    return bets, warnings, errors


def build_picks(config: dict, bets: list[dict]) -> dict:
    return {
        "schema": SCHEMA,
        "closesAt": config["closesAt"],
        "players": config["players"],
        "categories": config.get("categories") or [],
        "spicy": config.get("spicy") or [],
        "bets": bets,
    }


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_inputs(paths: list[str]) -> list[str]:
    if not paths or paths == ["-"]:
        return [sys.stdin.buffer.read().decode("utf-8", "replace")]
    return [Path(p).read_text(encoding="utf-8", errors="replace") for p in paths]


def main(argv: list[str] | None = None, now: datetime | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("inputs", nargs="*", help="text files with the pasted bets ('-' or none: stdin)")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--skip-invalid", action="store_true", help="write the valid bets even if some are invalid")
    parser.add_argument("--allow-late", action="store_true", help="accept bets copied after the deadline")
    parser.add_argument("--before-close", action="store_true", help="write even if voting is still open")
    parser.add_argument("--fresh", action="store_true", help="ignore the bets already in the output file")
    parser.add_argument("--dry-run", action="store_true", help="print the result, write nothing")
    args = parser.parse_args(argv)
    # Names may carry accents or emoji: never crash on a cp1252 console.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    config = json.loads(args.config.read_text(encoding="utf-8"))
    existing = []
    if args.out.exists() and not args.fresh:
        existing = json.loads(args.out.read_text(encoding="utf-8")).get("bets") or []
        print(f"{len(existing)} bet(s) already in {args.out.name}: merging")
    bets, warnings, errors = parse_texts(read_inputs(args.inputs), config, args.allow_late, existing)
    for w in warnings:
        print(f"warning {w}", file=sys.stderr)
    for e in errors:
        print(f"invalid {e}", file=sys.stderr)
    print(f"{len(bets)} bet(s): {', '.join(b['label'] for b in bets) or '-'}")
    picks = build_picks(config, bets)
    if args.dry_run:
        print(json.dumps(picks, ensure_ascii=False, indent=2))
        return 1 if errors else 0
    if errors and not args.skip_invalid:
        print("nothing written: fix or drop the invalid bets, or use --skip-invalid", file=sys.stderr)
        return 1
    if not bets:
        print("nothing written: no valid bet", file=sys.stderr)
        return 1
    now = now or datetime.now(timezone.utc)
    if now < datetime.fromisoformat(config["closesAt"]) and not args.before_close:
        print("nothing written: voting is still open (picks.json is public once pushed); "
              "use --before-close to write anyway", file=sys.stderr)
        return 1
    write_json(args.out, picks)
    if not config.get("revealed"):
        config["revealed"] = True
        write_json(args.config, config)
    print(f"-> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
