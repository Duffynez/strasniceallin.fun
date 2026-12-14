"""Metriky z denních cen. Výnosy jsou total return (adj_close = včetně dividend).

Pro dlouhodobého investora jsou hlavní: YTD, 1R, CAGR 3/5/10R, volatilita,
max. propad a propad od maxima. RSI / SMA křížení jsou „technický šum“ –
počítají se, ale frontend je ukazuje jen nenápadně.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

TD = 252  # obchodních dní v roce


def _ret_since(s: pd.Series, start: pd.Timestamp) -> float | None:
    base = s[s.index <= start]
    if base.empty or s.index[0] > start + pd.Timedelta(days=7):
        return None
    return float(s.iloc[-1] / base.iloc[-1] - 1)


def _cagr(s: pd.Series, years: float) -> float | None:
    start = s.index[-1] - pd.DateOffset(days=int(365.25 * years))
    r = _ret_since(s, start)
    return None if r is None else float((1 + r) ** (1 / years) - 1)


def rsi(close: pd.Series, n: int = 14) -> float | None:
    if len(close) <= n:
        return None
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    rs = up.iloc[-1] / dn.iloc[-1] if dn.iloc[-1] else np.inf
    return float(100 - 100 / (1 + rs))


def max_drawdown(s: pd.Series) -> tuple[float, str | None, str | None]:
    peak = s.cummax()
    dd = s / peak - 1
    trough = dd.idxmin()
    peak_date = s[:trough].idxmax()
    return float(dd.min()), str(peak_date.date()), str(trough.date())


def weekly_beta(s: pd.Series, bench: pd.Series | None, years: int = 3) -> tuple[float | None, float | None]:
    """Beta a korelace z TÝDENNÍCH výnosů (různé zavírací časy US/EU burz zkreslují denní)."""
    if bench is None:
        return None, None
    start = s.index[-1] - pd.DateOffset(years=years)
    a = s[s.index >= start].resample("W-FRI").last().pct_change()
    b = bench[bench.index >= start].resample("W-FRI").last().pct_change()
    df = pd.concat([a, b], axis=1).dropna()
    if len(df) < 26:
        return None, None
    cov = np.cov(df.iloc[:, 0], df.iloc[:, 1])
    return float(cov[0, 1] / cov[1, 1]), float(df.corr().iloc[0, 1])


def compute(df: pd.DataFrame, bench_adj: pd.Series | None = None) -> dict:
    close, adj = df["close"], df["adj_close"]
    last = df.index[-1]
    m: dict = {"last_date": str(last.date()), "price": float(close.iloc[-1])}
    if len(close) >= 2:
        m["prev_close"] = float(close.iloc[-2])
        m["chg_1d"] = float(close.iloc[-1] / close.iloc[-2] - 1)
    m["ret_1w"] = _ret_since(adj, last - pd.Timedelta(days=7))
    m["ret_1m"] = _ret_since(adj, last - pd.DateOffset(months=1))
    m["ret_3m"] = _ret_since(adj, last - pd.DateOffset(months=3))
    m["ret_ytd"] = _ret_since(adj, pd.Timestamp(year=last.year, month=1, day=1) - pd.Timedelta(days=1))
    m["ret_1y"] = _ret_since(adj, last - pd.DateOffset(years=1))
    for y in (3, 5, 10):
        m[f"cagr_{y}y"] = _cagr(adj, y)

    r1y = adj[adj.index >= last - pd.DateOffset(years=1)].pct_change().dropna()
    if len(r1y) > 20:
        m["vol_1y"] = float(r1y.std() * np.sqrt(TD))
        neg = r1y[r1y < 0]
        if len(neg) > 5 and m.get("ret_1y") is not None:
            m["sortino_1y"] = float(m["ret_1y"] / (neg.std() * np.sqrt(TD)))
        if m.get("ret_1y") is not None and m["vol_1y"]:
            m["sharpe_1y"] = float(m["ret_1y"] / m["vol_1y"])  # bez bezrizikové sazby (zjednodušení)

    # typická DENNÍ volatilita (směrodatná odchylka denních výnosů za 60 obchodních dní PŘED dneškem –
    # dnešní pohyb se nezapočítá, aby se sám „neschoval“); pro alert move_sigma
    rc = close.pct_change().dropna()
    if len(rc) >= 21:
        prev = rc.iloc[-61:-1]
        m["vol_60d"] = float(prev.std())
        if m["vol_60d"] and "chg_1d" in m:
            m["chg_1d_sigma"] = float(m["chg_1d"] / m["vol_60d"])

    m["mdd"], m["mdd_peak"], m["mdd_trough"] = max_drawdown(adj)
    ath = adj.max()
    m["dd_from_ath"] = float(adj.iloc[-1] / ath - 1)
    m["ath_date"] = str(adj.idxmax().date())

    y1 = close[close.index >= last - pd.DateOffset(years=1)]
    m["hi_52w"], m["lo_52w"] = float(y1.max()), float(y1.min())
    rng = m["hi_52w"] - m["lo_52w"]
    m["pos_52w"] = float((close.iloc[-1] - m["lo_52w"]) / rng) if rng else None

    for n in (50, 200):
        if len(close) >= n:
            m[f"sma{n}"] = float(close.iloc[-n:].mean())
    if "sma200" in m:
        m["above_sma200"] = bool(close.iloc[-1] > m["sma200"])
        if len(close) >= 205:
            sma50 = close.rolling(50).mean()
            sma200 = close.rolling(200).mean()
            sign = np.sign(sma50 - sma200).dropna()
            flips = sign[sign.diff().fillna(0) != 0]
            if len(flips):
                m["last_cross"] = {"date": str(flips.index[-1].date()),
                                   "type": "golden" if flips.iloc[-1] > 0 else "death"}
    m["rsi14"] = rsi(close)
    m["beta_3y"], m["corr_3y"] = weekly_beta(adj, bench_adj)

    div12 = df.loc[df.index > last - pd.DateOffset(years=1), "dividend"].fillna(0).sum()
    m["div_ttm"] = float(div12)
    m["div_yield_ttm"] = float(div12 / close.iloc[-1]) if div12 else None

    # sparkline: týdenní uzávěry za 1 rok (~53 bodů)
    sp = close[close.index >= last - pd.DateOffset(years=1)].resample("W-FRI").last().dropna()
    m["spark"] = [round(float(x), 4) for x in sp.tolist()] + [round(float(close.iloc[-1]), 4)]
    return m


def ohlcv_compact(df: pd.DataFrame, years: int | None = None) -> dict:
    """Sloupcový formát pro frontend (o řád menší než seznam objektů)."""
    if years:
        df = df[df.index >= df.index[-1] - pd.DateOffset(years=years)]
    r = lambda s: [None if pd.isna(x) else float(f"{x:.6g}") for x in s]
    return {
        "t": [d.strftime("%Y-%m-%d") for d in df.index],
        "o": r(df["open"]), "h": r(df["high"]), "l": r(df["low"]), "c": r(df["close"]),
        "a": r(df["adj_close"]), "v": [int(x) if pd.notna(x) else 0 for x in df["volume"]],
    }
