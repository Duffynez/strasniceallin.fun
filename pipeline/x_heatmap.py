"""Sektorová a regionální mapa pro stránku Makro: výkonnost 1D / 1M / YTD.

Pevná malá sada UCITS ETF z Xetry (vše v EUR, akumulační -> adj_close = celkový výnos):
  sektory  – Xtrackers MSCI World <sektor> UCITS ETF 1C (10 sektorů GICS) + iShares Developed
             Markets Property Yield (nemovitosti),
  regiony  – iShares Core ETF (svět, USA, Evropa, Německo, Japonsko, rozvíjející se trhy) + index PX (CZK).
Zdroj: Yahoo přes yfinance (stejná funkce prices._download jako pro watchlist), jeden hromadný dotaz,
nejvýš 1× za MIN_HOURS. Cache v data/heatmap.json (při výpadku zůstane poslední stav).
Výstup: site/data/x_heatmap.json. Výkonnost i v Kč (kurz ČNB z ctx["fxdf"]).
Jen informace o trhu, žádné doporučení.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pandas as pd

from .util import log, read_json, write_json

MIN_HOURS = 3

SECTORS = [  # (Yahoo symbol, český popisek)
    ("XDWT.DE", "IT"), ("XWTS.DE", "Komunikace"), ("XDWC.DE", "Zbytná spotřeba"),
    ("XDWS.DE", "Základní spotřeba"), ("XDWH.DE", "Zdravotnictví"), ("XDWF.DE", "Finance"),
    ("XDWI.DE", "Průmysl"), ("XDWM.DE", "Materiály"), ("XDW0.DE", "Energie"),
    ("XDWU.DE", "Utility"), ("IQQ6.DE", "Nemovitosti"),
]
REGIONS = [
    ("EUNL.DE", "Svět (MSCI World)"), ("SXR8.DE", "USA (S&P 500)"), ("EXSA.DE", "Evropa (STOXX 600)"),
    ("EXS1.DE", "Německo (DAX)"), ("SXR5.DE", "Japonsko (MSCI Japan IMI)"),
    ("IS3N.DE", "Rozvíjející se trhy (MSCI EM IMI)"), ("FPXAA.PR", "Česko (index PX)"),
]
CCY = {"PR": "CZK"}            # podle sufixu; ostatní EUR


def ccy_of(sym: str) -> str:
    return CCY.get(sym.rsplit(".", 1)[-1], "EUR") if "." in sym else "USD"


def _ret(s: pd.Series, base_date) -> float | None:
    """Výnos od posledního bodu k datu base_date (včetně) do posledního bodu řady."""
    s = s.dropna()
    s = s[s > 0]
    if len(s) < 2:
        return None
    base = s[s.index <= base_date]
    if not len(base) or base.index[-1] == s.index[-1]:
        return None
    return float(s.iloc[-1] / base.iloc[-1] - 1)


def perf(series: pd.Series, today: pd.Timestamp | None = None) -> dict:
    """{d1, m1, ytd, last, date} z denní řady (index = datum)."""
    s = series.dropna()
    s = s[s > 0].sort_index()
    if len(s) < 2:
        return {}
    last = s.index[-1]
    today = (today or last).normalize()
    return {"d1": _ret(s, s.index[-2]), "m1": _ret(s, last - pd.DateOffset(months=1)),
            "ytd": _ret(s, pd.Timestamp(year=today.year, month=1, day=1) - pd.Timedelta(days=1)),
            "last": round(float(s.iloc[-1]), 4), "date": last.strftime("%Y-%m-%d")}


def to_czk(series: pd.Series, ccy: str, fxdf: pd.DataFrame | None) -> pd.Series | None:
    if ccy == "CZK":
        return series
    if fxdf is None or ccy not in getattr(fxdf, "columns", []):
        return None
    fx = fxdf[ccy].dropna().reindex(series.index, method="ffill")
    return (series * fx).dropna()


def compute(frames: dict[str, pd.DataFrame], fxdf=None, today=None) -> list[dict]:
    rows = []
    for grp, lst in (("sector", SECTORS), ("region", REGIONS)):
        for sym, label in lst:
            df = frames.get(sym)
            if df is None or not len(df):
                continue
            col = df["adj_close"] if "adj_close" in df and df["adj_close"].notna().any() else df["close"]
            p = perf(col, today)
            if not p or all(p.get(k) is None for k in ("d1", "m1", "ytd")):
                continue
            ccy = ccy_of(sym)
            cz = to_czk(col, ccy, fxdf)
            pc = perf(cz, today) if cz is not None else {}
            rows.append({"group": grp, "symbol": sym, "label": label, "ccy": ccy, **p,
                         "czk": {k: pc.get(k) for k in ("d1", "m1", "ytd")} if pc else None})
    return rows


def run(ctx) -> dict | None:
    now = datetime.now(timezone.utc)
    cache_path, out_path = ctx["data"] / "heatmap.json", ctx["out"] / "x_heatmap.json"
    cache = read_json(cache_path, {}) or {}
    err = None
    stale = True
    try:
        stale = now - datetime.fromisoformat(cache["fetched"]) > timedelta(hours=MIN_HOURS)
    except Exception:
        pass
    if not ctx.get("fast") and stale:
        try:
            from . import prices
            syms = [s for s, _ in SECTORS + REGIONS]
            frames = prices._download(syms, "1y")
            rows = compute(frames, ctx.get("fxdf"))
            if rows:
                cache = {"fetched": now.replace(microsecond=0).isoformat(), "rows": rows}
                write_json(cache_path, cache, compact=False)
            else:
                err = "Yahoo nevrátil žádná data"
        except Exception as e:      # nikdy neshodí build
            err = str(e)[:120]
            log(f"heatmap: {e}")
    if not cache.get("rows"):
        return {"ok": False, "err": err or "zatím bez dat", "fast": bool(ctx.get("fast"))}
    write_json(out_path, {"generated": cache["fetched"], "src": "Yahoo Finance (yfinance), kurzy ČNB",
                          "rows": cache["rows"]})
    return {"ok": err is None, "src": "Yahoo", "n": len(cache["rows"]), "err": err,
            "as_of": cache["fetched"], "fast": bool(ctx.get("fast"))}
