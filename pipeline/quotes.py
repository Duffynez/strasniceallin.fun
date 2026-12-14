"""Průběžné ceny (zpožděné ~15 min) pro web – lehký běh každých 5 minut během obchodních hodin.

    python -m pipeline.quotes quotes.json

Stáhne dvěma hromadnými dotazy na Yahoo (yfinance) poslední cenu z 5minutových svíček
a předchozí uzávěrku z denních dat. Nic necommituje do main: workflow `quotes.yml`
výsledek vynutí jako jediný commit do větve `quotes` a web ho čte přes
raw.githubusercontent.com (CORS povolen). Plný build (`update.yml`) se tím nemění.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone

import pandas as pd

from .util import load_config, log

MAX_JUMP = 0.5  # cena se od denní uzávěrky liší o víc než 50 % → podezřelé, přeskočit


def _frames(raw: pd.DataFrame, symbols: list[str]) -> dict[str, pd.Series]:
    """yf.download(group_by='ticker') → {symbol: Close bez NaN}."""
    out: dict[str, pd.Series] = {}
    if raw is None or raw.empty:
        return out
    for s in symbols:
        try:
            df = raw[s] if isinstance(raw.columns, pd.MultiIndex) else raw
            c = df["Close"].dropna()
            c = c[c > 0]
            if len(c):
                out[s] = c
        except KeyError:
            continue
    return out


def compute(daily: dict[str, pd.Series], intraday: dict[str, pd.Series]) -> dict[str, dict]:
    """Z denních a 5min uzávěrek spočítá {symbol: {price, prev_close, chg, time}}.

    prev_close = poslední denní uzávěrka PŘED dnem poslední ceny (dnešní denní svíčka je
    během obchodování neúplná). Bez intraday dat se bere poslední denní uzávěrka.
    """
    res: dict[str, dict] = {}
    for s, d in daily.items():
        if d is None or not len(d):
            continue
        d = d.copy()
        d.index = pd.to_datetime(d.index)
        di = d.index.tz_localize(None) if d.index.tz is not None else d.index
        d.index = di.normalize()
        i = intraday.get(s)
        if i is not None and len(i):
            ts = pd.Timestamp(i.index[-1])
            price = float(i.iloc[-1])
            # den poslední ceny v čase burzy (index intraday nese časové pásmo burzy)
            day = (ts.tz_localize(None) if ts.tz is not None else ts).normalize()
            t_utc = ts.tz_convert("UTC") if ts.tz is not None else ts.tz_localize("UTC")
        else:
            day = d.index[-1]
            price = float(d.iloc[-1])
            t_utc = None
        prev = d[d.index < day]
        if not len(prev):
            continue
        pc = float(prev.iloc[-1])
        if pc <= 0 or abs(price / pc - 1) > MAX_JUMP:
            log(f"quotes {s}: podezřelá cena {price} vs. {pc} – přeskočeno")
            continue
        res[s] = {"price": round(price, 6), "prev_close": round(pc, 6),
                  "chg": round(price / pc - 1, 6), "day": day.date().isoformat(),
                  "time": t_utc.strftime("%Y-%m-%dT%H:%M:%SZ") if t_utc is not None else None}
    return res


def symbols(cfg: dict) -> list[str]:
    """Všechny tickery watchlistu včetně pákových variant (variant_of / tracks) – i ty mají vlastní
    detail a na detailu firmy se ukazuje jejich průběžná cena. Bez duplicit, v pořadí watchlistu."""
    out: list[str] = []
    for t in cfg.get("tickers") or []:
        s = str(t.get("symbol") or "").strip()
        if s and s not in out:
            out.append(s)
    return out


def fetch(symbols: list[str]) -> dict[str, dict]:
    import yfinance as yf
    kw = dict(group_by="ticker", auto_adjust=False, progress=False, threads=True)
    daily = _frames(yf.download(symbols, period="10d", interval="1d", **kw), symbols)
    try:
        intra = _frames(yf.download(symbols, period="5d", interval="5m", prepost=False, **kw), symbols)
    except Exception as e:  # bez intraday aspoň denní ceny
        log(f"quotes intraday: {e}")
        intra = {}
    return compute(daily, intra)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    out = argv[0] if argv else "quotes.json"
    cfg = load_config()
    syms = symbols(cfg)
    q = fetch(syms)
    payload = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "source": "Yahoo Finance (yfinance), zpožděno dle burzy", "quotes": q}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    log(f"quotes: {len(q)}/{len(syms)} tickerů → {out}")
    if syms and not q:
        return 1  # nic nepřišlo → workflow selže a stará data ve větvi quotes zůstanou
    return 0


if __name__ == "__main__":
    sys.exit(main())
