"""Zlato v CZK pro stránku Makro: GC=F (Yahoo, USD za trojskou unci) × USD/CZK (ČNB) -> x_gold.json.

GC=F je nejbližší futures kontrakt COMEX, ne spotová cena – rozdíl bývá jednotky dolarů/oz.
Kurz ČNB se bere ke stejnému dni (forward-fill přes víkendy a svátky). Nic se nestahuje,
ceny GC=F už pipeline má v data/prices/GC_F.csv (stačí mít GC=F v makro panelu watchlistu).
"""
from __future__ import annotations

import pandas as pd

from . import prices
from .util import now_iso, write_json

SYMBOL = "GC=F"
OZ_G = 31.1034768  # gramů v trojské unci


def compute(px: pd.DataFrame, fxdf: pd.DataFrame) -> dict | None:
    """px = prices.load(GC=F), fxdf = kurzy ČNB (sloupec USD). -> dict pro web nebo None."""
    if px is None or not len(px) or fxdf is None or "USD" not in fxdf:
        return None
    c = px["close"].dropna()
    c = c[c > 0]
    if len(c) < 2:
        return None
    usd = fxdf["USD"].reindex(fxdf.index.union(c.index)).sort_index().ffill().reindex(c.index)
    czk = (c * usd).dropna()
    if len(czk) < 2:
        return None
    last_d = czk.index[-1]

    def since(d) -> float | None:
        s = czk[czk.index <= d]
        return float(czk.iloc[-1] / s.iloc[-1] - 1) if len(s) and s.iloc[-1] else None

    y1 = czk[czk.index >= last_d - pd.DateOffset(years=1)]
    return {"date": last_d.strftime("%Y-%m-%d"), "czk_oz": round(float(czk.iloc[-1]), 0),
            "czk_g": round(float(czk.iloc[-1]) / OZ_G, 2), "usd_oz": round(float(c.iloc[-1]), 2),
            "usdczk": round(float(usd.iloc[-1]), 4),
            "chg_1d": float(czk.iloc[-1] / czk.iloc[-2] - 1),
            "chg_ytd": since(pd.Timestamp(year=last_d.year, month=1, day=1) - pd.Timedelta(days=1)),
            "chg_1y": since(last_d - pd.DateOffset(years=1)),
            "chg_1y_usd": (lambda s: float(c.iloc[-1] / s.iloc[-1] - 1) if len(s) else None)(c[c.index <= last_d - pd.DateOffset(years=1)]),
            "spark": [round(float(v), 0) for v in y1.iloc[::5]] + ([round(float(y1.iloc[-1]), 0)] if (len(y1) - 1) % 5 else [])}


def run(ctx: dict) -> dict:
    g = compute(prices.load(SYMBOL), ctx.get("fxdf"))
    if not g:
        return {"ok": False, "err": "chybí ceny GC=F nebo kurz USD"}
    write_json(ctx["out"] / "x_gold.json", {"generated": now_iso(), "src": "Yahoo GC=F (COMEX futures) × kurz ČNB USD/CZK",
                                            "oz_g": OZ_G, **g})
    return {"ok": True, "src": "GC=F × ČNB", "date": g["date"]}
