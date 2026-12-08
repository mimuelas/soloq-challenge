#!/usr/bin/env python3
"""
Repo checks: Python unit tests plus a syntax check of every JS file under docs/.

    python scripts/check.py

Exits non-zero on the first failing step. JS files are parsed as ES modules by
Node (no execution), so both classic scripts and modules are accepted.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run_tests() -> bool:
    print("== unit tests", flush=True)
    result = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-q"], cwd=ROOT, check=False)
    return result.returncode == 0


def check_js() -> bool:
    print("== js syntax", flush=True)
    node = shutil.which("node")
    if not node:
        print("node not found: cannot check JS syntax")
        return False
    files = sorted((ROOT / "docs").rglob("*.js"))
    ok = True
    for path in files:
        with path.open("rb") as source:
            result = subprocess.run(
                [node, "--input-type=module", "--check"], stdin=source,
                capture_output=True, text=True, check=False)
        if result.returncode != 0:
            ok = False
            print(f"FAIL {path.relative_to(ROOT)}\n{result.stderr.strip()}")
    print(f"{len(files)} file(s) checked")
    return ok


def main() -> int:
    steps = [run_tests(), check_js()]
    print("OK" if all(steps) else "FAILED", flush=True)
    return 0 if all(steps) else 1


if __name__ == "__main__":
    sys.exit(main())
