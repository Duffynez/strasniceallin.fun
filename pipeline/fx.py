"""Kurzy ČNB (oficiální, pro daňové přiznání) – historie v data/fx_cnb.csv.

Formát ročního souboru ČNB:
    Datum|1 AUD|...|1 USD|...        (hlavička se může během roku zopakovat se změnou měn)
    02.01.2026|13,797|...|20,611|...
Hodnota je kurz za `množství` jednotek -> dělíme množstvím. Víkendy/svátky
nejsou publikovány -> platí poslední vyhlášený kurz (forward-fill).
"""
from __future__ import annotations

import re
from datetime import date

import pandas as pd

from .util import DATA, http_get, log

FX_CSV = DATA / "fx_cnb.csv"
YEAR_URL = ("https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/"
            "kurzy-devizoveho-trhu/rok.txt?rok={y}")
KEEP = ["USD", "EUR", "GBP", "CHF", "PLN", "HUF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK", "CNY", "HKD"]


def parse_year(text: str) -> pd.DataFrame:
    rows, header = [], None
    for line in text.strip().splitlines():
        parts = line.strip().split("|")
        if parts[0] == "Datum":
            header = []
            for h in parts[1:]:
                amt, code = h.split(" ") if " " in h else ("1", h)
                header.append((code, float(amt)))
            continue
        if not header or len(parts) < 2:
            continue
        d = pd.to_datetime(parts[0], format="%d.%m.%Y")
        rec = {"date": d}
        for (code, amt), v in zip(header, parts[1:]):
            if code in KEEP and v:
                rec[code] = float(v.replace(",", ".")) / amt
        rows.append(rec)
    return pd.DataFrame(rows).set_index("date").sort_index()


def update(since_year: int) -> pd.DataFrame:
    old = pd.read_csv(FX_CSV, parse_dates=["date"], index_col="date") if FX_CSV.exists() else None
    this = date.today().year
    # nová měna v KEEP -> jednou dotáhnout i starší roky
    new_cur = old is not None and any(c not in old for c in KEEP)
    first = since_year if old is None or new_cur else min(old.index[-1].year, this)
    frames = [] if old is None else [old]
    for y in range(first, this + 1):
        try:
            frames.append(parse_year(http_get(YEAR_URL.format(y=y)).decode("utf-8")))
        except Exception as e:
            log(f"ČNB {y}: {e}")
    if not frames:
        raise RuntimeError("žádné kurzy ČNB")
    df = pd.concat(frames)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    for c in KEEP:
        if c not in df:
            df[c] = float("nan")       # ČNB ji nevrátila -> nezkoušet každý běh znovu
    DATA.mkdir(exist_ok=True)
    df.to_csv(FX_CSV, float_format="%.6g")
    return df


def to_czk_factor(currency: str | None) -> tuple[str, float]:
    """Vrátí (kód ČNB, násobič). GBp (pence) -> GBP × 0.01."""
    c = (currency or "CZK")
    if c in ("GBp", "GBX"):
        return "GBP", 0.01
    if c == "ZAc":
        return "ZAR", 0.01
    return c.upper(), 1.0


# Měna kotace podle tvaru symbolu – jen ZÁLOHA, když Yahoo meta měnu nevrátí (meta má vždy přednost).
_IDX_CUR = {"^GSPC": "USD", "^NDX": "USD", "^IXIC": "USD", "^DJI": "USD", "^RUT": "USD", "^VIX": "USD",
            "^SOX": "USD", "^ICESEMI": "USD", "^N100": "EUR", "^STOXX50E": "EUR", "^STOXX": "EUR",
            "^GDAXI": "EUR", "^FCHI": "EUR", "^AEX": "EUR", "^FTSE": "GBP", "^N225": "JPY", "^SSMI": "CHF"}
_SUFFIX_CUR = {"DE": "EUR", "F": "EUR", "PA": "EUR", "AS": "EUR", "MI": "EUR", "MC": "EUR", "BR": "EUR",
               "VI": "EUR", "LS": "EUR", "HE": "EUR", "IR": "EUR", "PR": "CZK", "SW": "CHF", "TO": "CAD",
               "WA": "PLN", "CO": "DKK", "ST": "SEK", "OL": "NOK", "T": "JPY", "HK": "HKD", "AX": "AUD"}


def guess_currency(symbol: str) -> str | None:
    """Odhad měny kotace ze symbolu Yahoo. Měnové páry mají měnu KOTOVANÉ strany:
    EURUSD=X → USD, EURCZK=X → CZK, CZK=X (= USD/CZK) → CZK. Londýn (.L) je nejednoznačný
    (GBp / GBP / USD podle řádku produktu) → None; tam rozhoduje jen Yahoo meta."""
    s = (symbol or "").upper()
    if s.endswith("=X"):
        p = s[:-2]
        return p[-3:] if len(p) in (3, 6) and p.isalpha() else None
    if s.endswith("=F"):
        return "USD"                      # CME/COMEX/NYMEX futures (ES=F, GC=F, CL=F…)
    if s.startswith("^"):
        return _IDX_CUR.get(s)
    m = re.match(r"^[A-Z0-9]+-([A-Z]{3})$", s)
    if m:                                 # krypto BTC-USD, ETH-EUR
        return m.group(1)
    if "." in s:
        return _SUFFIX_CUR.get(s.rsplit(".", 1)[1])
    return "USD" if re.match(r"^[A-Z]{1,5}$", s) else None   # bez přípony = US burza


def series_czk(fx: pd.DataFrame, currency: str | None, index: pd.DatetimeIndex) -> pd.Series:
    """Kurz měny vůči CZK zarovnaný na dané dny (forward-fill)."""
    code, mult = to_czk_factor(currency)
    if code == "CZK":
        return pd.Series(1.0, index=index)
    if code not in fx:
        raise KeyError(f"ČNB nemá kurz {code}")
    s = fx[code].reindex(fx.index.union(index)).sort_index().ffill()
    return s.reindex(index) * mult
