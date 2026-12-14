"""Kompaktní historie zavíracích cen všech tickerů pro „vlastní období“ na webu.

Zapisuje site/data/closes.json:
    {"generated_at": ISO, "dates": ["YYYY-MM-DD", …], "s": {SYM: [cena nebo null, …]}}
- všechny tickery watchlistu (vč. indexů ^…, pákových variant) + benchmark,
- cena = adj_close (upravená o dividendy a splity), kde chybí, close,
- všechny řady zarovnané na společné `dates`: posledních DAILY_YEARS let denně (pracovní dny
  ze sjednocení obchodních dní), starší týdně (pátky), nejvýš MAX_YEARS let zpět,
- hodnota k datu = poslední známá cena ≤ datum (max. GAP_DAYS dní stará), jinak null
  (před začátkem historie, po ukončení obchodování),
- zaokrouhlení na 2 desetinná místa, u malých cen na 4 platné číslice.
Web (site/ext/cols_custom.js) z toho počítá výnos za libovolné období. Nic nestahuje.
"""
from __future__ import annotations

import math

import pandas as pd

from . import prices
from .util import log, now_iso, write_json

DAILY_YEARS = 2
MAX_YEARS = 10
GAP_DAYS = 10


def rnd(x) -> float | None:
    """2 desetinná místa; u cen < 100 aspoň 4 platné číslice. NaN/≤0/None → None."""
    if x is None:
        return None
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(x) or x <= 0:
        return None
    return round(x, max(2, 3 - int(math.floor(math.log10(x)))))


def price_series(df: pd.DataFrame | None) -> pd.Series | None:
    """adj_close, kde je, jinak close; index normalizovaný, bez duplicit a nekladných hodnot."""
    if df is None or not len(df):
        return None
    s = None
    if "adj_close" in df:
        s = pd.to_numeric(df["adj_close"], errors="coerce")
        if "close" in df:
            s = s.fillna(pd.to_numeric(df["close"], errors="coerce"))
    elif "close" in df:
        s = pd.to_numeric(df["close"], errors="coerce")
    if s is None:
        return None
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize() if getattr(s.index, "tz", None) is not None \
        else pd.to_datetime(s.index).normalize()
    s = s[~s.index.duplicated(keep="last")].sort_index()
    s = s[s > 0].dropna()
    return s if len(s) else None


def common_dates(series: dict[str, pd.Series], end: pd.Timestamp | None = None,
                 daily_years: int = DAILY_YEARS, max_years: int = MAX_YEARS) -> pd.DatetimeIndex:
    """Společná osa: týdně (pátky) od max(nejstarší data, end − max_years) do end − daily_years,
    pak denně pracovní dny, kdy obchodoval aspoň jeden ticker."""
    allix = pd.DatetimeIndex([])
    for s in series.values():
        allix = allix.union(s.index)
    if not len(allix):
        return pd.DatetimeIndex([])
    end = end or allix.max()
    allix = allix[allix <= end]
    if not len(allix):
        return pd.DatetimeIndex([])
    dstart = end - pd.DateOffset(years=daily_years)
    start = max(allix.min(), end - pd.DateOffset(years=max_years))
    daily = allix[(allix > dstart) & (allix.day_of_week < 5)]
    weekly = pd.date_range(start, dstart, freq="W-FRI")
    weekly = weekly[weekly >= start]
    return weekly.union(daily)


def align(s: pd.Series, dates: pd.DatetimeIndex, gap_days: int = GAP_DAYS) -> list:
    """Hodnoty řady k datům osy (poslední známá ≤ datum, max. gap_days stará), zaokrouhlené."""
    if not len(dates):
        return []
    left = pd.DataFrame({"d": dates})
    right = pd.DataFrame({"d": s.index, "v": s.values})
    m = pd.merge_asof(left, right, on="d", direction="backward", tolerance=pd.Timedelta(days=gap_days))
    return [rnd(v) for v in m["v"]]


def build(series: dict[str, pd.Series], generated_at: str | None = None, **kw) -> dict:
    series = {k: v for k, v in series.items() if v is not None and len(v)}
    dates = common_dates(series, **kw)
    out = {}
    for sym, s in series.items():
        vals = align(s, dates)
        if any(v is not None for v in vals):
            out[sym] = vals
    return {"generated_at": generated_at or now_iso(),
            "dates": [d.strftime("%Y-%m-%d") for d in dates], "s": out}


def run(ctx) -> dict:
    syms = [r.get("symbol") for r in ctx.get("rows", []) if r.get("symbol")]
    if ctx.get("benchmark") and ctx["benchmark"] not in syms:
        syms.append(ctx["benchmark"])
    series, missing = {}, []
    for s in dict.fromkeys(syms):
        try:
            ps = price_series(prices.load(s))
        except Exception as e:  # jeden ticker nikdy neshodí ostatní
            log(f"closes {s}: {e}")
            ps = None
        if ps is None:
            missing.append(s)
        else:
            series[s] = ps
    res = build(series, generated_at=ctx.get("now"))
    path = ctx["out"] / "closes.json"
    write_json(path, res)
    size = path.stat().st_size
    if size > 2_000_000:
        log(f"closes.json má {size / 1e6:.1f} MB (cíl < 2 MB)")
    return {"ok": True, "src": "Yahoo ceny (adj. close)", "n": len(res["s"]), "dates": len(res["dates"]),
            "kb": round(size / 1024), "missing": missing}
