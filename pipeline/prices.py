"""Denní ceny přes yfinance (Yahoo) – hromadně, inkrementálně, s validací.

Ukládá data/prices/<SYMBOL>.csv se sloupci:
    date, open, high, low, close, adj_close, volume, dividend, split
`close` je cena upravená jen o splity (tak ji dává Yahoo), `adj_close` i o dividendy
(total return). Když se v novém okně objeví split nebo dividenda, stáhne se celá
historie znovu, protože Yahoo zpětně přepočítá i starší řádky.
Když Yahoo selže nebo je pozadu, doplní poslední dny pipeline/fallback.py (pse.cz,
Coinbase/Binance, EODHD…); takové řádky jsou v data/fallback.json a Yahoo je později přepíše.
"""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pandas as pd

from .util import DATA, log, read_json, safe_name, write_json, now_iso

PRICES = DATA / "prices"
META = DATA / "meta.json"
COLS = ["open", "high", "low", "close", "adj_close", "volume", "dividend", "split"]


def _csv(symbol: str) -> Path:
    return PRICES / f"{safe_name(symbol)}.csv"


def load(symbol: str) -> pd.DataFrame | None:
    p = _csv(symbol)
    if not p.exists():
        return None
    df = pd.read_csv(p, parse_dates=["date"], index_col="date")
    return df if len(df) else None


def _normalize(raw: pd.DataFrame) -> pd.DataFrame:
    m = {"Open": "open", "High": "high", "Low": "low", "Close": "close",
         "Adj Close": "adj_close", "Volume": "volume", "Dividends": "dividend",
         "Stock Splits": "split"}
    df = raw.rename(columns=m)
    for c in COLS:
        if c not in df:
            df[c] = 0.0 if c in ("dividend", "split", "volume") else float("nan")
    df = df[COLS].copy()
    df.index = pd.to_datetime(df.index).tz_localize(None).normalize()
    df.index.name = "date"
    df = df[~df.index.duplicated(keep="last")]
    df["adj_close"] = df["adj_close"].fillna(df["close"])
    # validace: bez ceny / nekladná cena = pryč
    df = df[df["close"].notna() & (df["close"] > 0)]
    for c in ("open", "high", "low"):
        df[c] = df[c].where(df[c] > 0, df["close"])
    return df


def _download(symbols: list[str], period: str) -> dict[str, pd.DataFrame]:
    import yfinance as yf
    if not symbols:
        return {}
    raw = yf.download(symbols, period=period, interval="1d", auto_adjust=False,
                      actions=True, group_by="ticker", threads=True, progress=False,
                      timeout=30)
    out = {}
    for s in symbols:
        try:
            sub = raw[s] if isinstance(raw.columns, pd.MultiIndex) else raw
            df = _normalize(sub.dropna(how="all"))
            if s.upper().endswith(".L"):
                df = fix_pence(df)
            if len(df):
                out[s] = df
        except KeyError:
            pass
    return out


def fix_pence(df: pd.DataFrame) -> pd.DataFrame:
    """Londýn: Yahoo občas kotuje některé dny v librách místo pencí (GBp) nebo naopak → skok ~100×.

    Najde denní skoky blízké 100× / 0,01× a přepočítá dotčené úseky na jednotku VĚTŠINY řádků
    (jednotka posledního dne může být sama chybná). Skutečný pád o 98 % za den je u ETP prakticky
    jen ukončení produktu, proto je hranice ±0,35 řádu kolem 100×.
    """
    if df is None or len(df) < 2:
        return df
    lg = np.log10(df["close"].astype(float))
    d = lg.diff().fillna(0)
    step = np.where((d - 2).abs() < 0.35, -2, np.where((d + 2).abs() < 0.35, 2, 0))
    if not step.any():
        return df
    cum = pd.Series(step, index=df.index).cumsum()
    cum = cum - cum.mode().iloc[0]
    if not (cum != 0).any():
        return df
    f = 10.0 ** cum
    df = df.copy()
    for c in ("open", "high", "low", "close", "adj_close", "dividend"):
        if c in df:
            df[c] = df[c] * f
    return df


# Typ a měna podle tvaru symbolu – jen když Yahoo meta chybí (bez sítě, nový ticker, výpadek).
def guess_type(symbol: str) -> str | None:
    s = (symbol or "").upper()
    if s.startswith("^"):
        return "INDEX"
    if s.endswith("=F"):
        return "FUTURE"
    if s.endswith("=X"):
        return "CURRENCY"
    if re.match(r"^[A-Z0-9]+-(USD|EUR|USDT|BTC|GBP|CZK)$", s):
        return "CRYPTOCURRENCY"
    return None


def with_guesses(meta: dict, symbols: list[str]) -> dict:
    """Kopie meta doplněná o odhad `currency` / `quote_type` tam, kde Yahoo nic nevrátilo.
    Odhadnutá měna má příznak `currency_guess: True`; quote_type je vždy VELKÝMI písmeny
    (EQUITY, ETF, INDEX, FUTURE, CURRENCY, CRYPTOCURRENCY, MUTUALFUND)."""
    from .fx import guess_currency
    out = {k: dict(v) for k, v in (meta or {}).items()}
    for s in symbols:
        m = out.setdefault(s, {})
        if not m.get("currency"):
            g = guess_currency(s)
            if g:
                m["currency"], m["currency_guess"] = g, True
        qt = m.get("quote_type") or guess_type(s)
        if qt:
            m["quote_type"] = str(qt).upper()
    return out


def _validate(symbol: str, df: pd.DataFrame) -> list[str]:
    """Varování (neblokují): skok > 40 % bez splitu, stará data."""
    warn = []
    if len(df) >= 2:
        r = df["close"].iloc[-1] / df["close"].iloc[-2] - 1
        if abs(r) > 0.4 and df["split"].iloc[-1] in (0, 1) and "-USD" not in symbol:
            ratio = df["close"].iloc[-2] / df["close"].iloc[-1]
            warn.append(f"skok {r:+.0%} – možný split ~{ratio:.1f}:1?")
    age = (pd.Timestamp.now().normalize() - df.index[-1]).days
    if age > 6:
        warn.append(f"poslední cena je {age} dní stará")
    return warn


def _save(symbol: str, df: pd.DataFrame) -> None:
    df.to_csv(_csv(symbol), float_format="%.6g")


def update(symbols: list[str], years: int = 10, use_fallback: bool = True) -> dict:
    """Stáhne/aktualizuje ceny. Vrací {symbol: {"ok":bool, "src":"yahoo|pse|…", "warn":[...], "rows":n}}.

    Řádky doplněné záložním zdrojem (data/fallback.json) se při úspěšném Yahoo přepíšou;
    když v nich byla dividenda/split nebo jsou starší než okno 1mo, stáhne se celá historie.
    """
    from . import fallback
    PRICES.mkdir(parents=True, exist_ok=True)
    have = {s: load(s) for s in symbols}
    full = [s for s, df in have.items() if df is None]
    incr = [s for s, df in have.items() if df is not None]
    status: dict[str, dict] = {}
    fbm = fallback.fb_meta()

    new_incr = _download(incr, "1mo")
    refetch = []
    for s in incr:
        new = new_incr.get(s)
        if new is None:
            status[s] = {"ok": False, "src": "yahoo", "warn": ["zdroj nevrátil data – ponechána stará"]}
            continue
        old = have[s]
        fbd = set((fbm.get(s) or {}).get("dates", []))
        yidx = old.index[~old.index.strftime("%Y-%m-%d").isin(fbd)]   # řádky opravdu z Yahoo
        overlap = new.index[new.index.isin(yidx)]
        events = ((new["split"].fillna(0) > 0) & (new["split"] != 1)).any() or \
                 (new.loc[new.index.difference(yidx), "dividend"].fillna(0) > 0).any()
        # Yahoo zpětně upravil ceny (split/dividenda) -> celá historie znovu
        drift = False
        if len(overlap):
            d0 = overlap[0]
            drift = abs(new.at[d0, "adj_close"] / old.at[d0, "adj_close"] - 1) > 0.002
        # fallback řádky starší než okno 1mo by jinak zůstaly s adj_close bez dividend
        gap = bool(fbd) and pd.Timestamp(min(fbd)) < new.index[0]
        if events or drift or gap:
            refetch.append(s)
            continue
        merged = pd.concat([old[~old.index.isin(new.index)], new]).sort_index()
        fallback.clear_dates(fbm, s, new.index)
        status[s] = {"ok": True, "src": "yahoo", "warn": _validate(s, merged), "rows": len(merged)}
        _save(s, merged)

    todo = full + refetch
    if todo:
        log(f"plná historie ({years}y): {', '.join(todo)}")
        got = _download(todo, f"{years}y" if years < 30 else "max")
        for s in todo:
            df = got.get(s)
            if df is None:
                status[s] = {"ok": have[s] is not None, "src": "yahoo",
                             "warn": ["zdroj nevrátil data" + (" – ponechána stará" if have[s] is not None else "")]}
                continue
            fallback.clear_dates(fbm, s, df.index)
            left = set((fbm.get(s) or {}).get("dates", []))
            if left and have[s] is not None:      # fallback má novější dny než Yahoo -> ponech je
                df, kept = fallback.splice(df, have[s][have[s].index > df.index[-1]], set())
                fbm[s]["dates"] = kept
            status[s] = {"ok": True, "src": "yahoo", "warn": _validate(s, df), "rows": len(df)}
            _save(s, df)
    fallback.save_meta(fbm)

    if use_fallback:
        try:
            fallback.run(symbols, status, load, _save)
            for s, st in status.items():           # stará data -> nové varování po doplnění
                df = load(s)
                if st.get("src") != "yahoo" and df is not None:
                    st["warn"] = [w for w in st["warn"] if "dní stará" not in w] + \
                                 [w for w in _validate(s, df) if "dní stará" in w]
        except Exception as e:                     # fallback nikdy neshodí ceny
            log(f"fallback: {e}")
    return status


def update_meta(symbols: list[str], max_age_days: int = 7) -> dict:
    """Název, měna, typ, sektor – z yfinance, cache v data/meta.json (obnova 1× týdně)."""
    import yfinance as yf
    meta = read_json(META, {}) or {}
    today = pd.Timestamp.now(tz="UTC")
    for s in symbols:
        m = meta.get(s, {})
        fresh = m.get("updated") and (today - pd.Timestamp(m["updated"])).days < max_age_days
        if fresh and m.get("currency"):
            continue
        try:
            t = yf.Ticker(s)
            fi = t.fast_info
            m["currency"] = fi.get("currency") or m.get("currency")
            m["exchange"] = fi.get("exchange") or m.get("exchange")
            m["quote_type"] = fi.get("quoteType") or m.get("quote_type")
            try:
                info = t.info or {}
            except Exception:
                info = {}
            for k_src, k in (("longName", "name"), ("shortName", "short_name"),
                             ("sector", "sector"), ("industry", "industry"),
                             ("country", "country"), ("website", "website"),
                             ("longBusinessSummary", "summary"), ("quoteType", "quote_type"),
                             ("fundFamily", "fund_family"), ("category", "category"),
                             ("netExpenseRatio", "ter"), ("totalAssets", "fund_aum")):
                if info.get(k_src) not in (None, ""):
                    m[k] = info[k_src]
            m["updated"] = now_iso()
        except Exception as e:  # meta nejsou kritická
            log(f"meta {s}: {e}")
        meta[s] = m
    write_json(META, meta, compact=False)
    return meta
