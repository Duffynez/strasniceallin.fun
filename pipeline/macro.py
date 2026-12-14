"""Makro panel: Yahoo symboly (indexy, komodity) + FRED řady bez klíče (fredgraph.csv)."""
from __future__ import annotations

import io

import pandas as pd

from . import prices
from .util import http_get, log


def fred(series_id: str) -> pd.Series:
    # FRED blokuje UA, který se vydává za prohlížeč -> poctivý UA; jen poslední 2 roky
    start = (pd.Timestamp.now() - pd.DateOffset(years=2)).strftime("%Y-%m-%d")
    raw = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}&cosd={start}",
                   headers={"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"},
                   timeout=25, retries=2)
    df = pd.read_csv(io.BytesIO(raw))
    df.columns = ["date", "value"]
    df["date"] = pd.to_datetime(df["date"])
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    return df.dropna().set_index("date")["value"]


def _tile(name: str, s: pd.Series, unit: str = "") -> dict:
    last = s.index[-1]
    def at(delta):
        b = s[s.index <= last - delta]
        return float(b.iloc[-1]) if len(b) else None
    v = float(s.iloc[-1])
    prev = float(s.iloc[-2]) if len(s) > 1 else None
    y1 = at(pd.DateOffset(years=1))
    tile = {"name": name, "value": v, "date": str(last.date()), "unit": unit}
    if unit == "%":  # u sazeb dává smysl rozdíl v p.b., ne % změna
        tile["chg"] = None if prev is None else v - prev
        tile["chg_1y"] = None if y1 is None else v - y1
    else:
        tile["chg"] = None if not prev else v / prev - 1
        tile["chg_1y"] = None if not y1 else v / y1 - 1
    sp = s[s.index >= last - pd.DateOffset(years=1)].resample("W").last().dropna()
    tile["spark"] = [round(float(x), 4) for x in sp]
    return tile


def build(items: list[dict]) -> list[dict]:
    yahoo = [i["symbol"] for i in items if not i["symbol"].startswith("fred:")]
    try:
        prices.update(yahoo, years=2)
    except Exception as e:
        log(f"makro yahoo: {e}")
    out = []
    for i in items:
        sym = i["symbol"]
        try:
            if sym.startswith("fred:"):
                s = fred(sym[5:])
            else:
                df = prices.load(sym)
                if df is None:
                    continue
                s = df["close"]
            out.append({"symbol": sym, **_tile(i.get("name", sym), s, i.get("unit", ""))})
        except Exception as e:
            log(f"makro {sym}: {e}")
    return out
