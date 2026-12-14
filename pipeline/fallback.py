"""Záložní zdroje denních cen, když Yahoo (yfinance) selže, vrátí prázdná nebo stará data.

Podle typu tickeru (ověřeno živě 2026-12-10, bez klíčů):
    .PR (Praha)          -> pse.cz detail podle ISIN (HTML, jen poslední den; /api/ je v robots.txt zakázané)
    UCITS ETF (má ISIN)  -> justETF performance-chart JSON podle ISIN (denní řada, zvolená měna)
    US akcie             -> jen EODHD s klíčem (Nasdaq API: robots.txt Disallow + 403 z Pythonu -> ne)
    krypto (XXX-USD)     -> Coinbase Exchange candles, záloha Binance data-api (USDT)
    cokoli               -> EODHD, jen když je env EODHD_API_KEY (free 20 req/den)

Fallback jen doplňuje chybějící poslední dny do CSV. `adj_close` navazuje na poslední
řádek z Yahoo (bez dividend); řádky se označí v data/fallback.json a příští úspěšný
běh Yahoo je přepíše (viz prices.update).
"""
from __future__ import annotations

import json
import os
import re
from datetime import date

import pandas as pd

from .util import DATA, http_get, load_config, log, read_json, write_json, now_iso

FB_META = DATA / "fallback.json"
COLS = ["open", "high", "low", "close", "adj_close", "volume", "dividend", "split"]
WARN_PCT = 0.02          # křížová kontrola: odchylka posledního close > 2 % = varování
TIMEOUT = 15

# ISIN akcií BCPP (ověřeno z pse.cz); ISIN z watchlist.yml má přednost
PSE_ISIN = {
    "CEZ.PR": "CZ0005112300", "KOMB.PR": "CZ0008019106", "MONET.PR": "CZ0008040318",
    "ERBAG.PR": "AT0000652011", "KOFOL.PR": "CZ0009000121", "COLT.PR": "CZ0009008942",
    "DSPW.PR": "CZ1008000310", "PRIUA.PR": "CZ0005135970",
}
# Yahoo sufix -> EODHD burza
EOD_EXCH = {"": "US", ".DE": "XETRA", ".F": "F", ".L": "LSE", ".AS": "AS", ".PA": "PA",
            ".MI": "MI", ".SW": "SW", ".PR": "PR", ".VI": "VI", ".WA": "WAR"}
NAMES = {"yahoo": "Yahoo", "pse": "pse.cz", "justetf": "justETF",
         "coinbase": "Coinbase", "binance": "Binance", "eodhd": "EODHD"}


# --------------------------------------------------------------------------- parsery
def _frame(rows: list[dict]) -> pd.DataFrame:
    """Seznam {date, open, high, low, close, volume} -> DataFrame ve tvaru prices.csv."""
    if not rows:
        return pd.DataFrame(columns=COLS)
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"]).dt.normalize()
    df = df.drop_duplicates("date", keep="last").set_index("date").sort_index()
    for c in ("open", "high", "low", "close", "volume"):
        df[c] = pd.to_numeric(df.get(c), errors="coerce")
    df = df[df["close"].notna() & (df["close"] > 0)]
    for c in ("open", "high", "low"):
        df[c] = df[c].where(df[c] > 0, df["close"])
    df["volume"] = df["volume"].fillna(0)
    df["adj_close"] = float("nan")
    df["dividend"] = 0.0
    df["split"] = 0.0
    return df[COLS]


def _cz_num(s: str) -> float:
    """'1 322,00 Kč' -> 1322.0"""
    s = re.sub(r"[^\d,.\-]", "", s.replace("\xa0", "").replace(" ", ""))
    return float(s.replace(".", "").replace(",", ".")) if s else float("nan")


def parse_pse(html: str) -> pd.DataFrame:
    """Detail titulu na pse.cz: datum posledního obchodu, aktuální/závěrečná cena, O/H/L, objem."""
    t = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))
    num = r"(-?[\d  ]+,\d+)"
    m_d = re.search(r"Datum a čas (\d{1,2})\.(\d{1,2})\.(\d{4})", t)
    m_c = re.search(r"Aktuální cena " + num, t)
    if not (m_d and m_c):
        return _frame([])
    get = lambda lbl: (lambda m: _cz_num(m.group(1)) if m else None)(re.search(lbl + " " + num, t))
    vol = re.search(r"Celkový objem v ks ([\d  ]+)", t)
    d = date(int(m_d.group(3)), int(m_d.group(2)), int(m_d.group(1)))
    return _frame([{"date": d, "close": _cz_num(m_c.group(1)), "open": get("Otevírací cena"),
                    "high": get("Denní maximum"), "low": get("Denní minimum"),
                    "volume": _cz_num(vol.group(1)) if vol else 0}])


def parse_justetf(js: dict, scale: float = 1.0) -> pd.DataFrame:
    """justETF performance-chart: řada vč. víkendů (dopředu vyplněné) -> jen pracovní dny."""
    rows = [{"date": x["date"], "close": float(x["value"]["raw"]) * scale}
            for x in js.get("series", []) if x.get("value")]
    df = _frame(rows)
    df = df[df.index.day_of_week < 5]
    # svátek = stejná hodnota jako předchozí den -> pryč (kromě posledního řádku)
    same = df["close"].eq(df["close"].shift())
    if len(df):
        same.iloc[-1] = False
    return df[~same]


def parse_coinbase(js: list) -> pd.DataFrame:
    """[[time, low, high, open, close, volume], ...] – denní svíčky UTC."""
    return _frame([{"date": pd.Timestamp(r[0], unit="s"), "low": r[1], "high": r[2], "open": r[3],
                    "close": r[4], "volume": r[5]} for r in js])


def parse_binance(js: list) -> pd.DataFrame:
    """klines: [openTime ms, open, high, low, close, volume, ...]"""
    return _frame([{"date": pd.Timestamp(r[0], unit="ms"), "open": float(r[1]), "high": float(r[2]),
                    "low": float(r[3]), "close": float(r[4]), "volume": float(r[5])} for r in js])


def parse_eodhd(js: list) -> pd.DataFrame:
    return _frame([{k: r.get(k) for k in ("date", "open", "high", "low", "close", "volume")}
                   for r in js if isinstance(r, dict)])


# --------------------------------------------------------------------------- stahování
def _get(url: str, **h) -> bytes:
    return http_get(url, headers=h or None, timeout=TIMEOUT, retries=2, backoff=1.5)


def fetch_pse(sym: str, info: dict, since: date) -> pd.DataFrame:
    isin = info.get("isin") or PSE_ISIN.get(sym)
    if not isin:
        return _frame([])
    return parse_pse(_get(f"https://www.pse.cz/detail/{isin}").decode("utf-8", "replace"))


def fetch_justetf(sym: str, info: dict, since: date) -> pd.DataFrame:
    isin, ccy = info.get("isin"), (info.get("currency") or "")
    if not isin or not ccy:
        return _frame([])
    scale = 100.0 if ccy in ("GBp", "GBX") else 1.0       # pence
    ccy = "GBP" if scale != 1 else ccy.upper()
    url = (f"https://www.justetf.com/api/etfs/{isin}/performance-chart?locale=en&currency={ccy}"
           f"&valuesType=MARKET_VALUE&reduceData=false&includeDividends=false"
           f"&dateFrom={since:%Y-%m-%d}&dateTo={date.today():%Y-%m-%d}")
    return parse_justetf(json.loads(_get(url, Accept="application/json")), scale)


def fetch_coinbase(sym: str, info: dict, since: date) -> pd.DataFrame:
    url = (f"https://api.exchange.coinbase.com/products/{sym}/candles?granularity=86400"
           f"&start={since:%Y-%m-%d}T00:00:00Z&end={date.today():%Y-%m-%d}T23:59:59Z")
    return parse_coinbase(json.loads(_get(url)))


def fetch_binance(sym: str, info: dict, since: date) -> pd.DataFrame:
    pair = sym.replace("-USD", "USDT").replace("-", "")
    n = min(max((date.today() - since).days + 1, 2), 100)
    url = f"https://data-api.binance.vision/api/v3/klines?symbol={pair}&interval=1d&limit={n}"
    return parse_binance(json.loads(_get(url)))


def eodhd_symbol(sym: str) -> str | None:
    if sym.endswith("-USD"):
        return f"{sym}.CC"
    m = re.match(r"^([A-Z0-9\-]+?)(\.[A-Z]{1,3})?$", sym)
    if not m or sym.startswith("^") or "=" in sym:
        return None
    ex = EOD_EXCH.get(m.group(2) or "")
    return f"{m.group(1)}.{ex}" if ex else None


def fetch_eodhd(sym: str, info: dict, since: date) -> pd.DataFrame:
    key, es = os.environ.get("EODHD_API_KEY"), eodhd_symbol(sym)
    if not key or not es:
        return _frame([])
    url = f"https://eodhd.com/api/eod/{es}?api_token={key}&fmt=json&from={since:%Y-%m-%d}"
    return parse_eodhd(json.loads(_get(url)))   # LSE v GBp jako Yahoo (odhad, bez klíče neověřeno)


FETCHERS = {"pse": fetch_pse, "justetf": fetch_justetf,
            "coinbase": fetch_coinbase, "binance": fetch_binance, "eodhd": fetch_eodhd}


def kind(sym: str, info: dict) -> str:
    if sym.endswith(".PR"):
        return "pr"
    if re.match(r"^[A-Z0-9]+-(USD|EUR)$", sym):
        return "crypto"
    if sym.startswith("^") or "=" in sym:
        return "other"
    if "." not in sym:
        return "us"
    return "eu_etf" if info.get("isin") else "eu"


def candidates(sym: str, info: dict) -> list[str]:
    """Pořadí záložních zdrojů pro ticker (bez sítě)."""
    k = kind(sym, info)
    src = {"pr": ["pse"], "crypto": ["coinbase", "binance"], "eu_etf": ["justetf"],
           "us": [], "eu": [], "other": []}[k]
    if k != "other" and os.environ.get("EODHD_API_KEY"):
        src.append("eodhd")
    return src


def fetch(sym: str, info: dict, since: date, fetchers: dict | None = None,
          skip: tuple = ()) -> tuple[str | None, pd.DataFrame | None]:
    """První zdroj, který vrátí neprázdná data. Výjimky se jen logují."""
    fetchers = fetchers or FETCHERS
    for name in candidates(sym, info):
        if name in skip:
            continue
        try:
            df = fetchers[name](sym, info, since)
            if df is not None and len(df):
                return name, df
        except Exception as e:
            log(f"fallback {name} {sym}: {e}")
    return None, None


# --------------------------------------------------------------------------- napojení na CSV
def fb_meta() -> dict:
    return read_json(FB_META, {}) or {}


def save_meta(m: dict) -> None:
    write_json(FB_META, {k: v for k, v in m.items() if v.get("dates")}, compact=False)


def splice(old: pd.DataFrame, new: pd.DataFrame, fb_dates: set[str]) -> tuple[pd.DataFrame, list[str]]:
    """Připojí k `old` řádky z `new` novější než poslední řádek z Yahoo.

    Řádky dřív doplněné fallbackem (fb_dates) se smí přepsat. adj_close = close × (adj/close
    kotvy), tj. bez dividend za dobu výpadku. Vrací (sloučená data, přidaná data jako 'YYYY-MM-DD').
    """
    yahoo = old[~old.index.strftime("%Y-%m-%d").isin(fb_dates)]
    if not len(yahoo):
        return old, []
    anchor = yahoo.index[-1]
    f = yahoo.at[anchor, "adj_close"] / yahoo.at[anchor, "close"]
    add = new[new.index > anchor].copy()
    if not len(add):
        return old, []
    add["adj_close"] = add["close"] * f
    add["dividend"], add["split"] = 0.0, 0.0
    merged = pd.concat([old[~old.index.isin(add.index)], add[COLS]]).sort_index()
    return merged, [d.strftime("%Y-%m-%d") for d in add.index]


def crosscheck(yahoo: pd.DataFrame, other: pd.DataFrame, src: str, tol: float = WARN_PCT) -> tuple[str | None, dict | None]:
    """Porovná poslední close záložního zdroje se stejným dnem z Yahoo. Vrací (varování|None, detail).

    Jen poslední den: starší body justETF řady nejsou přesně závěr burzy (odchylky až ~4 %),
    poslední hodnota ale odpovídá latestQuote = Xetra.
    """
    if yahoo is None or other is None or not len(other) or other.index[-1] not in yahoo.index:
        return None, None
    d = other.index[-1]
    a, b = float(yahoo.at[d, "close"]), float(other.at[d, "close"])
    diff = b / a - 1
    det = {"src": src, "date": d.strftime("%Y-%m-%d"), "yahoo": a, "other": b, "diff": round(diff, 4)}
    if abs(diff) > tol:
        return f"{NAMES.get(src, src)} se liší od Yahoo o {diff:+.1%} ({det['date']}: {b:g} vs {a:g})", det
    return None, det


def _stale(df: pd.DataFrame, sym: str, today: pd.Timestamp) -> bool:
    last = df.index[-1]
    if kind(sym, {}) == "crypto":
        return (today - last).days > 1
    return len(pd.bdate_range(last + pd.Timedelta(days=1), today - pd.Timedelta(days=1))) > 0


def symbol_info(symbols: list[str]) -> dict[str, dict]:
    """ISIN z watchlistu (+ tabulka BCPP), měna z data/meta.json."""
    info = {s: {} for s in symbols}
    try:
        for t in load_config()["tickers"]:
            if t["symbol"] in info and t.get("isin"):
                info[t["symbol"]]["isin"] = t["isin"]
    except Exception as e:
        log(f"fallback config: {e}")
    meta = read_json(DATA / "meta.json", {}) or {}
    for s in symbols:
        info[s].setdefault("isin", PSE_ISIN.get(s))
        info[s]["currency"] = (meta.get(s) or {}).get("currency")
    return info


def run(symbols: list[str], status: dict, load, save, *, check: bool | None = None,
        fetchers: dict | None = None, today: pd.Timestamp | None = None) -> dict:
    """Po Yahoo kroku: doplní chybějící dny a udělá křížovou kontrolu. Mění `status` na místě.

    load(sym)->DataFrame|None, save(sym, df) – injektované kvůli testům.
    check=None -> podle env PRICE_CROSSCHECK (výchozí zapnuto).
    """
    if check is None:
        check = os.environ.get("PRICE_CROSSCHECK", "1") != "0"
    today = (today or pd.Timestamp.now()).normalize()
    meta = fb_meta()
    infos = symbol_info(symbols)
    for s in symbols:
        st = status.setdefault(s, {"ok": False, "warn": []})
        st.setdefault("src", "yahoo")
        st.setdefault("warn", [])
        info = infos.get(s, {})
        if not candidates(s, info):
            continue
        df = load(s)
        if df is None or not len(df):
            continue            # bez historie z Yahoo nemáme na co navázat
        need = (not st.get("ok")) or _stale(df, s, today)
        if not (need or check):
            continue
        since = (df.index[-1] - pd.Timedelta(days=10)).date()
        # EODHD (20 req/den) jen při skutečné potřebě, ne pro křížovou kontrolu
        src, new = fetch(s, info, since, fetchers, skip=() if need else ("eodhd",))
        if new is None:
            if need:
                st["warn"].append("záložní zdroj také nevrátil data")
            continue
        fbd = set((meta.get(s) or {}).get("dates", []))
        yahoo_part = df[~df.index.strftime("%Y-%m-%d").isin(fbd)]
        w, det = crosscheck(yahoo_part, new, src)
        if det:
            st["check"] = det
        if w:
            st["warn"].append(w)
        if not need:
            continue            # Yahoo je v pořádku -> jen křížová kontrola
        merged, added = splice(df, new, fbd)
        if added:
            save(s, merged)
            fbd |= set(added)
            meta[s] = {"src": src, "dates": sorted(fbd), "updated": now_iso()}
            st.update(ok=True, src=src, rows=len(merged), fallback_dates=added)
            st["warn"] = [x for x in st["warn"] if not x.startswith("zdroj nevrátil")]
            st["warn"].append(f"poslední ceny ({', '.join(added[-3:])}) ze záložního zdroje "
                              f"{NAMES.get(src, src)}, bez dividend; opraví je příští běh Yahoo")
            log(f"fallback {s}: +{len(added)} dní z {src}")
    save_meta(meta)
    return status


def clear_dates(meta: dict, sym: str, covered) -> None:
    """Yahoo přepsal tyto dny -> už nejsou z fallbacku."""
    if sym not in meta:
        return
    cov = {d.strftime("%Y-%m-%d") for d in covered}
    meta[sym]["dates"] = [d for d in meta[sym].get("dates", []) if d not in cov]
