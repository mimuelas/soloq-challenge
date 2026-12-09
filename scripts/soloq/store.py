"""Files under docs/data/matches and docs/data/timelines: paths, schema check and writing.

Each file carries an integer `schema`. A file is immutable while its schema is the current one;
when the format changes, SCHEMA goes up and the collector rebuilds old files a quota per run.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

MATCH_SCHEMA = 2  # 2: participants carry "pings"; older files are downloaded again once
TIMELINE_SCHEMA = 1
MATCH_ID = re.compile(r"^[A-Z0-9]+_[0-9]+$")


def match_path(data_dir: Path, match_id: str) -> Path:
    return data_dir / "matches" / f"{match_id}.json"


def timeline_path(data_dir: Path, match_id: str) -> Path:
    return data_dir / "timelines" / f"{match_id}.json"


SCHEMA_PREFIX = re.compile(rb'^\{"schema":(\d+),')


def file_schema(path: Path):
    """Schema version of a stored file, or None if it is missing or unreadable."""
    try:
        with path.open("rb") as fh:
            head = fh.read(32)
            fh.seek(max(0, path.stat().st_size - 8))
            tail = fh.read()
    except FileNotFoundError:
        return None
    if not tail.rstrip().endswith(b"}"):
        return None  # truncated
    found = SCHEMA_PREFIX.match(head)  # files written by write_json start with the schema
    if found:
        return int(found.group(1))
    try:
        raw = path.read_bytes()
        value = json.loads(raw.decode("utf-8")).get("schema")
    except (ValueError, AttributeError):
        return None
    return value if isinstance(value, int) else None


def is_current(path: Path, schema: int) -> bool:
    found = file_schema(path)
    return found is not None and found >= schema


def pending(data_dir: Path, match_id: str) -> tuple[bool, bool]:
    """(match file needs writing, timeline file needs writing)."""
    return (not is_current(match_path(data_dir, match_id), MATCH_SCHEMA),
            not is_current(timeline_path(data_dir, match_id), TIMELINE_SCHEMA))


def write_json(path: Path, data: dict) -> int:
    """Compact UTF-8 JSON, written atomically. Returns the size in bytes."""
    if not MATCH_ID.match(str(data.get("id", ""))):
        raise ValueError(f"Unexpected match id: {data.get('id')!r}")
    raw = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(raw)
    tmp.replace(path)
    return len(raw)
