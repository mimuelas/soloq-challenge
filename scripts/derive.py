#!/usr/bin/env python3
"""Recompute docs/data/derived/ and docs/data/stats.json from the stored files, without calling Riot.

    python scripts/derive.py                                       # real data
    python scripts/derive.py --data-dir docs/data/demo --state docs/data/demo.json   # demo data

The collector (scripts/update.py) runs the same step after every pass.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from soloq import derive  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-dir", default=str(ROOT / "docs" / "data"))
    parser.add_argument("--state", default=None, help="state file (default: <data-dir>/state.json)")
    args = parser.parse_args()
    data_dir = Path(args.data_dir)
    state_path = Path(args.state) if args.state else data_dir / "state.json"
    state = json.loads(state_path.read_text(encoding="utf-8"))
    began = time.perf_counter()
    result = derive.run(data_dir, state)
    took = time.perf_counter() - began
    print(f"Derived {result['matches']} matches in {took:.2f} s: {result['files']} file(s) written, "
          f"{result['failed']} failed, stats.json {result['statsBytes'] / 1024:.1f} KB")
    return 1 if result["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
