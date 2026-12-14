"""Sdílené pomůcky: HTTP s retry, atomický zápis, cesty, log."""
from __future__ import annotations

import gzip
import json
import math
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
DATA = ROOT / "data"            # trvalá data (commitují se): historie cen, kurzy, stav alertů
SITE = ROOT / "site"
OUT = SITE / "data"             # generovaný výstup pro web (necommituje se, deployuje se)

BROWSER_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def safe_name(symbol: str) -> str:
    """Symbol -> bezpečný název souboru (^GSPC -> _GSPC, EURCZK=X -> EURCZK_X)."""
    return re.sub(r"[^A-Za-z0-9.\-]", "_", symbol)


# Jistič: host, který v tomto běhu opakovaně nereaguje (timeout / spojení), se dál nevolá.
# Např. FRED z IP GitHub Actions často jen čeká – bez jističe by build ztratil ~1 min na každou řadu.
_DEAD_HOSTS: dict[str, int] = {}
DEAD_AFTER = 2


def http_get(url: str, headers: dict | None = None, timeout: int = 30,
             retries: int = 3, backoff: float = 2.0) -> bytes:
    """GET s retry a exponenciálním backoffem; respektuje Retry-After."""
    from urllib.parse import urlsplit
    host = urlsplit(url).hostname or ""
    if _DEAD_HOSTS.get(host, 0) >= DEAD_AFTER:
        raise TimeoutError(f"{host}: v tomto běhu nereaguje – přeskočeno")
    h = {"User-Agent": BROWSER_UA, "Accept-Encoding": "gzip"}
    h.update(headers or {})
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=h)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                _DEAD_HOSTS.pop(host, None)
                return raw
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (400, 401, 403, 404):
                raise
            wait = float(e.headers.get("Retry-After") or backoff * 2 ** attempt)
        except Exception as e:  # síť, timeout
            last = e
            wait = backoff * 2 ** attempt
        if attempt < retries - 1:
            time.sleep(min(wait, 30))
    if not isinstance(last, urllib.error.HTTPError):
        _DEAD_HOSTS[host] = _DEAD_HOSTS.get(host, 0) + 1
    raise last  # type: ignore[misc]


def http_json(url: str, **kw):
    return json.loads(http_get(url, **kw))


def clean(o):
    """NaN/inf -> None, numpy -> python, zaokrouhlení floatů (menší JSON)."""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if hasattr(o, "item") and not isinstance(o, (str, bytes)):  # numpy skalár
        o = o.item()
    if isinstance(o, float):
        if math.isnan(o) or math.isinf(o):
            return None
        return float(f"{o:.6g}") if abs(o) < 1e15 else o
    return o


def write_json(path: Path, obj, compact: bool = True):
    """Atomický zápis: nejdřív do tmp, pak rename (nikdy nenecháme rozbitý soubor)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(clean(obj), ensure_ascii=False,
                      separators=(",", ":") if compact else None,
                      indent=None if compact else 1)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(data)
    os.replace(tmp, path)


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def load_config() -> dict:
    import yaml
    cfg = yaml.safe_load((CONFIG / "watchlist.yml").read_text(encoding="utf-8")) or {}
    cfg.setdefault("settings", {})
    cfg.setdefault("tickers", [])
    cfg.setdefault("macro", [])
    seen = set()
    out = []
    for t in cfg["tickers"]:
        if isinstance(t, str):
            t = {"symbol": t}
        t["symbol"] = str(t["symbol"]).strip().upper()
        if t["symbol"] in seen:
            continue
        seen.add(t["symbol"])
        t.setdefault("group", "Ostatní")
        out.append(t)
    cfg["tickers"] = out
    return cfg
