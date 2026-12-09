"""Minimal Riot API client: request spacing, retries and rate-limit handling."""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request

# server -> (platform, account-v1 routing, match-v5 routing)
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

# Seconds between requests: 1.25 s is ~96 every 2 min (key limit: 100 / 2 min).
# SOLOQ_MIN_INTERVAL lets a local run go slower when it shares the key with the live Action.
MIN_INTERVAL = float(os.environ.get("SOLOQ_MIN_INTERVAL") or 1.25)
MAX_RETRIES = 4
USER_AGENT = "soloq-challenge-tracker/1.0"


class KeyProblem(Exception):
    """The API key is invalid or expired."""


def log(msg: str) -> None:
    print(msg, flush=True)


def retry_after(headers, default: int) -> int:
    try:
        return max(1, int((headers or {}).get("Retry-After") or default))
    except (TypeError, ValueError):
        return default


class RiotClient:
    """Spaced requests with retries. Returns parsed JSON, or None on 404."""

    def __init__(self, key: str, min_interval: float | None = None, opener=None, sleep=time.sleep):
        self.key = key
        self.min_interval = MIN_INTERVAL if min_interval is None else min_interval
        self.last = 0.0
        self.calls = 0
        self._open = opener or urllib.request.urlopen
        self._sleep = sleep

    def get(self, url: str):
        for attempt in range(MAX_RETRIES):
            wait = self.last + self.min_interval - time.monotonic()
            if wait > 0:
                self._sleep(wait)
            self.last = time.monotonic()
            self.calls += 1
            req = urllib.request.Request(url, headers={"X-Riot-Token": self.key, "User-Agent": USER_AGENT})
            try:
                with self._open(req, timeout=20) as resp:
                    return json.load(resp)
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code in (401, 403):
                    raise KeyProblem(f"HTTP {e.code}") from e
                if e.code == 429:
                    wait_s = retry_after(e.headers, 10)
                    kind = (e.headers or {}).get("X-Rate-Limit-Type") or "?"
                    log(f"   rate limited ({kind}): waiting {wait_s} s")
                    self._sleep(wait_s + 1)
                    continue
                if e.code >= 500:
                    self._sleep(retry_after(e.headers, 2 ** attempt) if e.code == 503 else 2 ** attempt)
                    continue
                raise
            except (urllib.error.URLError, TimeoutError):
                self._sleep(2 ** attempt)
        raise RuntimeError("Riot does not respond after several attempts")
