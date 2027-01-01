"""Doplňkové metriky výkonnosti a rizika pro volitelné sloupce v Přehledu.

Počítá z denních cen data/prices/<SYM>.csv (prices.load) to, co metrics.compute nemá:
výnosy 6M/2R/3R/5R (celkové, vč. dividend), výnosy v Kč 1M/3M/5R, výnos YTD a 1R vůči benchmarku,
max. propad za 1 rok, podíl rostoucích dní, nejlepší/nejhorší den, downside volatilitu, Calmar,
průměrný denní objem za 3M (kusy, v měně titulu a v Kč) a sérii rostoucích/klesajících dní.

Výstup: row["c"]["<klíč>"] → summary.json → tickers[].c (čísla zaokrouhlená na 5 platných míst).
Nic nestahuje, nic neposílá. Při chybě u tickeru ho přeskočí.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from . import fx, prices
from .util import log

TD = 252


def _r(x, sig: int = 5):
    """Zaokrouhlení na `sig` platných míst; NaN/inf/None → None."""
    if x is None:
        return None
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(x):
        return None
    if x == 0:
        return 0.0
    return round(x, sig - 1 - int(math.floor(math.log10(abs(x)))))


def ret_since(s: pd.Series, start: pd.Timestamp) -> float | None:
    """Výnos od posledního dne ≤ start do konce; None, když historie začíná víc než týden po startu."""
    s = s.dropna()
    if s.empty:
        return None
    base = s[s.index <= start]
    if base.empty or s.index[0] > start + pd.Timedelta(days=7) or not base.iloc[-1]:
        return None
    return float(s.iloc[-1] / base.iloc[-1] - 1)


def max_dd(s: pd.Series) -> float | None:
    s = s.dropna()
    if len(s) < 2:
        return None
    return float((s / s.cummax() - 1).min())


def streak(close: pd.Series) -> int:
    """Počet po sobě jdoucích rostoucích (+) / klesajících (−) uzávěrů do posledního dne (0 = beze změny)."""
    d = np.sign(close.dropna().diff().dropna().to_numpy())
    if not len(d) or d[-1] == 0:
        return 0
    last, n = d[-1], 0
    for v in d[::-1]:
        if v != last:
            break
        n += 1
    return int(n * last)


def compute(df: pd.DataFrame, czk_rate: pd.Series | None = None, bench_adj: pd.Series | None = None,
            volume_is_value: bool = False, ytd_year: int | None = None) -> dict:
    """Metriky z OHLCV tabulky (index = datum, sloupce close, adj_close, volume).

    czk_rate: kurz CZK za jednotku měny zarovnaný na df.index (None = bez Kč metrik).
    volume_is_value: objem už je v měně (Yahoo u kryptoměn) – nenásobí se cenou.
    """
    df = df.sort_index()
    close, adj = df["close"].astype(float), df["adj_close"].astype(float)
    last = df.index[-1]
    c: dict = {}

    # --- výnosy (celkové, vč. dividend) ---
    c["ret_6m"] = ret_since(adj, last - pd.DateOffset(months=6))
    for y in (2, 3, 5):
        c[f"ret_{y}y"] = ret_since(adj, last - pd.DateOffset(years=y))

    # --- v Kč ---
    if czk_rate is not None:
        czk = adj * czk_rate.reindex(df.index).ffill()
        c["ret_1m_czk"] = ret_since(czk, last - pd.DateOffset(months=1))
        c["ret_3m_czk"] = ret_since(czk, last - pd.DateOffset(months=3))
        c["ret_5y_czk"] = ret_since(czk, last - pd.DateOffset(years=5))

    # --- vůči benchmarku (rozdíl výnosů v p.b., stejné období, každý ve své měně) ---
    if bench_adj is not None and len(bench_adj.dropna()):
        b = bench_adj.dropna().sort_index()
        b = b[b.index <= last]
        y = ytd_year or last.year              # stejný rok jako sloupec YTD (build.align_ytd)
        ytd0, end = pd.Timestamp(y - 1, 12, 31), pd.Timestamp(y, 12, 31)
        for k, start, to in (("ytd", ytd0, end), ("1y", last - pd.DateOffset(years=1), last)):
            if last < start:
                continue
            x, bx = adj[adj.index <= to], b[b.index <= to]
            a, bb = ret_since(x, start) if len(x) else None, ret_since(bx, start) if len(bx) else None
            c[f"rel_{k}"] = a - bb if a is not None and bb is not None else None

    # --- riziko za 1 rok ---
    y1 = adj[adj.index >= last - pd.DateOffset(years=1)]
    r1 = y1.pct_change().dropna()
    if len(r1) > 20:
        c["mdd_1y"] = max_dd(adj[adj.index >= last - pd.DateOffset(years=1)])
        moves = r1[r1 != 0]
        c["up_days_1y"] = float((moves > 0).mean()) if len(moves) else None
        c["best_1d_1y"] = float(r1.max())
        c["worst_1d_1y"] = float(r1.min())
        dn = np.minimum(r1.to_numpy(), 0.0)
        c["downvol_1y"] = float(np.sqrt((dn ** 2).mean()) * np.sqrt(TD))  # semi-odchylka vůči 0

    # --- Calmar: CAGR 3R / |max. propad 3R| ---
    s3 = last - pd.DateOffset(years=3)
    r3 = ret_since(adj, s3)
    if r3 is not None:
        dd3 = max_dd(adj[adj.index >= s3])
        if dd3 is not None and dd3 < 0:
            c["calmar_3y"] = float(((1 + r3) ** (1 / 3) - 1) / abs(dd3))

    # --- objem (průměr za 3 měsíce) ---
    if "volume" in df:
        m3 = df[df.index > last - pd.DateOffset(months=3)]
        vol = m3["volume"].astype(float)
        vol = vol[vol > 0]
        if len(vol) >= 5:
            px = m3.loc[vol.index, "close"].astype(float)
            val = vol if volume_is_value else vol * px
            c["adv_3m"] = None if volume_is_value else float(vol.mean())
            c["adv_3m_val"] = float(val.mean())
            if czk_rate is not None:
                k = czk_rate.reindex(df.index).ffill().loc[vol.index]
                c["adv_3m_czk"] = float((val * k).mean())

    c["streak"] = streak(close)
    return {k: (v if isinstance(v, int) and not isinstance(v, bool) else _r(v)) for k, v in c.items()
            if v is not None}


def run(ctx) -> dict:
    fxdf = ctx.get("fxdf")
    bench_sym = ctx.get("benchmark")
    bench = None
    if bench_sym:
        try:
            bdf = prices.load(bench_sym)
            bench = bdf["adj_close"] if bdf is not None else None
        except Exception as e:
            log(f"cols_perf benchmark {bench_sym}: {e}")
    meta = ctx.get("meta") or {}
    n, failed = 0, []
    for row in ctx.get("rows", []):
        s = row.get("symbol")
        try:
            df = prices.load(s)
            if df is None or len(df) < 2:
                continue
            mt = meta.get(s, {})
            cur = row.get("currency") or mt.get("currency")
            rate = None
            if fxdf is not None:
                try:
                    rate = fx.series_czk(fxdf, cur, df.index)
                except Exception as e:
                    log(f"cols_perf CZK {s}: {e}")
            qt = (row.get("type") or mt.get("quote_type") or "").upper()
            c = compute(df, rate, None if s == bench_sym else bench, volume_is_value=qt == "CRYPTOCURRENCY",
                        ytd_year=ctx.get("ytd_year"))
            row.setdefault("c", {}).update(c)
            n += 1
        except Exception as e:  # jeden ticker nikdy neshodí ostatní
            log(f"cols_perf {s}: {e}")
            failed.append(s)
    return {"ok": not failed, "n": n, "failed": failed, "src": "Yahoo ceny (výpočet)"}
