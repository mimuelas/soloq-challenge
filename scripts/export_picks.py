#!/usr/bin/env python3
"""
Dump the pickem bets to docs/data/picks.json once voting has closed.

    SUPABASE_URL=https://<ref>.supabase.co SUPABASE_ANON_KEY=<public key> python scripts/export_picks.py
    python scripts/export_picks.py --url https://<ref>.supabase.co --key <public key> [--out docs/data/picks.json]

Calls the public RPC public.pickem_reveal() (it refuses before the deadline) with the
public key only: no secret is needed. When docs/data/picks.json exists the web reads it and
stops calling Supabase, so the pickem keeps working if the project is paused later.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "docs" / "data" / "picks.json"
SCHEMA = 1

Fetch = Callable[[str, dict, bytes], bytes]


def http_post(url: str, headers: dict, body: bytes) -> bytes:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as res:  # noqa: S310 (https URL given by the user)
        return res.read()


def headers_for(key: str) -> dict:
    headers = {"apikey": key, "Content-Type": "application/json", "Accept": "application/json"}
    if key.startswith("eyJ"):  # legacy anon JWT; the new publishable keys go in apikey only
        headers["Authorization"] = f"Bearer {key}"
    return headers


def validate(data: object) -> dict:
    """Checks the shape returned by pickem_reveal() and returns it normalized."""
    if not isinstance(data, dict):
        raise ValueError("unexpected response: not an object")
    for field in ("closesAt", "players", "duels", "bets"):
        if field not in data:
            raise ValueError(f"unexpected response: missing {field}")
    keys = {p.get("key") for p in data["players"]}
    if len(keys) != len(data["players"]) or None in keys:
        raise ValueError("unexpected response: bad players")
    duel_ids = {d.get("id") for d in data["duels"]}
    for bet in data["bets"]:
        if not bet.get("label"):
            raise ValueError("bet without label")
        if sorted(bet.get("ranking") or []) != sorted(keys):
            raise ValueError(f"bad ranking in bet of {bet['label']}")
        if bet.get("last") not in keys:
            raise ValueError(f"bad last in bet of {bet['label']}")
        if set((bet.get("duels") or {}).keys()) != duel_ids:
            raise ValueError(f"bad duels in bet of {bet['label']}")
    return {
        "schema": SCHEMA,
        "closesAt": data["closesAt"],
        "players": data["players"],
        "duels": data["duels"],
        "bets": data["bets"],
    }


def export(url: str, key: str, out: Path, fetch: Fetch = http_post) -> dict:
    endpoint = url.rstrip("/") + "/rest/v1/rpc/pickem_reveal"
    raw = fetch(endpoint, headers_for(key), b"{}")
    picks = validate(json.loads(raw.decode("utf-8")))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(picks, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return picks


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=os.environ.get("SUPABASE_URL", ""))
    parser.add_argument("--key", default=os.environ.get("SUPABASE_ANON_KEY", ""))
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    if not args.url or not args.key:
        print("missing --url/--key (or SUPABASE_URL / SUPABASE_ANON_KEY)", file=sys.stderr)
        return 2
    try:
        picks = export(args.url, args.key, args.out)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")
        print(f"HTTP {e.code}: {detail}", file=sys.stderr)
        return 1
    except (urllib.error.URLError, ValueError) as e:
        print(f"export failed: {e}", file=sys.stderr)
        return 1
    print(f"{len(picks['bets'])} bet(s) -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
