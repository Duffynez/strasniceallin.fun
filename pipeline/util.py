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


INDEX_GROUP = "Indexy"       # indexy, obory a témata – první skupina Přehledu
DEFAULT_GROUP = "Ostatní"    # ticker bez skupiny
ORPHAN_GROUP = "Násobené s nedostupným podkladem"   # pákové produkty, jejichž podklad se nedá koupit (konec Přehledu)


def is_index(symbol: str, quote_type: str | None = None) -> bool:
    """Čistý index = Yahoo symbol začínající ^ (nebo quoteType INDEX)."""
    return str(symbol).startswith("^") or str(quote_type or "").upper() == "INDEX"


def default_group(symbol: str, quote_type: str | None = None) -> str:
    """Skupina pro ticker, u kterého ve watchlistu chybí: index → „Indexy“, jinak „Ostatní“."""
    return INDEX_GROUP if is_index(symbol, quote_type) else DEFAULT_GROUP


def load_config() -> dict:
    import yaml
    cfg = yaml.safe_load((CONFIG / "watchlist.yml").read_text(encoding="utf-8")) or {}
    cfg.setdefault("settings", {})
    cfg.setdefault("tickers", [])
    cfg.setdefault("macro", [])
    seen = set()
    out = []
    for t in cfg["tickers"] or []:
        if isinstance(t, str):
            t = {"symbol": t}
        if not isinstance(t, dict) or not str(t.get("symbol") or "").strip():
            log(f"watchlist: přeskočena položka bez symbolu: {t!r}")
            continue
        t["symbol"] = str(t["symbol"]).strip().upper()
        if t["symbol"] in seen:
            log(f"watchlist: {t['symbol']} je tam dvakrát – beru jen první výskyt")
            continue
        seen.add(t["symbol"])
        g = str(t.get("group") or "").strip()
        t["group"] = g or default_group(t["symbol"], t.get("type"))
        for k in ("variant_of", "tracks"):
            if t.get(k):
                t[k] = str(t[k]).strip().upper()
        out.append(t)
    # odkazy na podklad (variant_of / tracks) mají mířit na ticker ve watchlistu – jinak jen varování
    for t in out:
        for k in ("variant_of", "tracks"):
            if t.get(k) and (t[k] not in seen or t[k] == t["symbol"]):
                log(f"watchlist: {t['symbol']}: {k}: {t[k]} ve watchlistu není")
    cfg["tickers"] = out
    return cfg


LISTING_EXCHANGES = {"xetra": "Xetra", "lse": "Londýn", "nyse": "NYSE", "nyse_arca": "NYSE Arca"}


LEV_KEYS = {"lev", "name", "isin", "note", *LISTING_EXCHANGES}


def load_leveraged(path: Path | None = None) -> dict[str, list[dict]]:
    """config/paky.yml → {podklad: [{lev, name, isin, note, items: [{exchange, ticker, currency}]}]}.

    Úplný seznam násobených produktů, i těch, které ve watchlistu nejsou. Vadný řádek se přeskočí a zapíše do logu."""
    import yaml
    try:
        raw = yaml.safe_load((path or CONFIG / "paky.yml").read_text(encoding="utf-8")) or {}
        out = {}
        for und, rows in raw.items():
            good = []
            for d in rows or []:
                try:
                    items = [{"exchange": label, "ticker": tk, "currency": cur}
                             for k, label in LISTING_EXCHANGES.items() for tk, cur in (str(x).split() for x in d.get(k) or [])]
                    if set(d) - LEV_KEYS or not items or not d.get("name") or abs(float(d["lev"])) <= 1:
                        raise ValueError("chybí údaj nebo neznámý klíč")
                    good.append({"lev": d["lev"], "name": d["name"], "isin": d.get("isin"), "note": d.get("note"), "items": items})
                except (ValueError, TypeError, KeyError, AttributeError) as e:
                    log(f"páky: {und} přeskočeno {d!r} ({e})")
            if good:
                out[str(und).strip().upper()] = good
        return out
    except (OSError, yaml.YAMLError, AttributeError) as e:
        log(f"páky: soubor nejde načíst ({e})")
        return {}


def product_symbols(p: dict) -> list[str]:
    """Yahoo symboly kotací produktu z paky.yml (Londýn .L, Xetra .DE, NYSE bez přípony)."""
    suf = {"Londýn": ".L", "Xetra": ".DE"}
    return [x["ticker"].rstrip(".") + suf.get(x["exchange"], "") for x in p["items"]]


def load_listings(symbols=None, path: Path | None = None) -> dict[str, dict]:
    """config/burzy.yml → {symbol: {"items": [{exchange, ticker, currency}], "note": str | None}}.

    Prázdné `items` = ověřeno, že titul na Xetře, v Londýně ani na NYSE není. Chyba v souboru
    build nezastaví: vadná položka se přeskočí a zapíše do logu."""
    import yaml
    try:
        raw = yaml.safe_load((path or CONFIG / "burzy.yml").read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError) as e:
        log(f"burzy: soubor nejde načíst ({e})")
        return {}
    if not isinstance(raw, dict):
        log("burzy: soubor nemá tvar symbol: {…}")
        return {}
    known = set(symbols) if symbols is not None else None
    out = {}
    for sym, d in raw.items():
        sym = str(sym).strip().upper()
        if known is not None and sym not in known:
            log(f"burzy: {sym} ve watchlistu není")
            continue
        d = {} if d is None else d
        bad = set(d) - set(LISTING_EXCHANGES) - {"note"} if isinstance(d, dict) else {"tvar"}
        items = []
        for key, label in LISTING_EXCHANGES.items() if not bad else ():
            v = d.get(key) or []
            for line in v if isinstance(v, list) else [v]:
                p = str(line).split()
                if len(p) != 2:
                    bad.add(str(line))
                    continue
                items.append({"exchange": label, "ticker": p[0], "currency": p[1]})
        if bad:
            log(f"burzy: {sym} přeskočeno, nerozumím: {', '.join(sorted(map(str, bad)))}")
            continue
        out[sym] = {"items": items, "note": d.get("note") or None}
    if path is None:      # násobené produkty mají burzy v paky.yml, v burzy.yml se neopakují
        for p in (p for rows in load_leveraged().values() for p in rows):
            for s in product_symbols(p):
                if s not in out and (known is None or s in known):
                    out[s] = {"items": p["items"], "note": None}
    return out
