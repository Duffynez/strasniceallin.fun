"""Chytřejší upozornění: změna dividendy (zvýšení / snížení / mimořádná / vynechaná výplata).

Pravidlo v alerts.yml: `{type: dividend_change, min_pct: 1, days: 30, grace_days: 21}`
  min_pct     – menší rozdíl proti předchozí běžné dividendě se ignoruje (zaokrouhlení Yahoo)
  days        – jak dlouho po ex-date je změna „aktuální“ (déle se neohlašuje)
  grace_days  – o kolik dní smí výplata zaváhat proti očekávanému ex-date, než ji označíme za vynechanou

Zdroj: prices.load(sym)["dividend"] (Yahoo, index = ex-date, částky upravené o splity) –
stejná data jako x_dividends. Jen akcie s pravidelnou výplatou; ETF (distribuce kolísají
z podstaty) a krypto se přeskakují. Klíče alertů jsou stabilní (obsahují ex-date), takže
edge-trigger a cooldown v alerts.run pošlou každou změnu jen jednou.
Jen informace – Yahoo může mít mimořádnou dividendu zapsanou nepřesně, ověř v tiskové zprávě firmy.
"""
from __future__ import annotations

from datetime import date

import pandas as pd

from .util import log

SKIP_TYPES = {"ETF", "MUTUALFUND", "CRYPTOCURRENCY", "INDEX", "FUTURE", "CURRENCY"}
STEP = {12: 30.4, 4: 91.3, 2: 182.6, 1: 365.2}


def _amt(x: float) -> str:
    s = f"{x:.4f}".rstrip("0")
    if s.endswith("."):
        s += "00"
    elif len(s.split(".")[1]) == 1:
        s += "0"
    return s.replace(".", ",")


def _pctx(x: float) -> str:
    return f"{x * 100:+.1f} %".replace(".", ",").replace("-", "−")


def _specials(divs: pd.Series, n: int | None) -> pd.Series:
    """Bool Series: mimořádná výplata.

    a) výplata těsně po předchozí (< 40 % běžného intervalu) a výrazně odlišná = výplata navíc,
    b) > 2× předchozí i následující (jako v x_dividends; trvalé zvýšení se tím nechytí),
    c) roční plátce: druhá výplata během < 60 % roku.
    """
    a, d = divs.to_numpy(), divs.index
    flags = [False] * len(a)
    if not n:
        return pd.Series(flags, index=d, dtype=bool)
    if n == 1:  # roční plátce: druhá výplata v témže roce (< 60 % roku od předchozí) je mimořádná
        last_reg = d[0]
        for i in range(1, len(a)):
            if (d[i] - last_reg).days < 0.6 * 365:
                flags[i] = True
            else:
                last_reg = d[i]
        return pd.Series(flags, index=d, dtype=bool)
    step = STEP.get(n, 91.3)
    for i in range(1, len(a)):
        gap = (d[i] - d[i - 1]).days
        if gap < 0.4 * step:
            # dvě výplaty těsně po sobě: mimořádná je ta, která se liší od okolí víc
            ref = a[i - 2] if i >= 2 else min(a[i], a[i - 1])
            j = i if abs(a[i] - ref) >= abs(a[i - 1] - ref) else i - 1
            flags[j] = True
        elif 0 < i < len(a) - 1 and a[i] > 2 * a[i - 1] and a[i] > 2 * a[i + 1]:
            flags[i] = True
    return pd.Series(flags, index=d, dtype=bool)


def _freq(divs: pd.Series, today: pd.Timestamp) -> tuple[int | None, bool]:
    """(výplat/rok, nepravidelná?) z posledních ~3 let. Když mimořádná výplata rozbije rozvrh
    (roční plátce + jednorázová výplata v listopadu), zkusí se frekvence znovu bez ní."""
    from .x_dividends import _freq as f

    def recent_of(x):
        r = x[x.index > today - pd.Timedelta(days=3 * 365 + 30)]
        return r if len(r) >= 3 else x.tail(6)

    n, _lab, irregular = f(list(recent_of(divs).index))
    if irregular:
        for cand in dict.fromkeys([n, 1]):
            if not cand:
                continue
            rest = divs[~_specials(divs, cand)]
            n2, _l2, irr2 = f(list(recent_of(rest).index))
            if not irr2 and n2 == cand:
                return n2, False
    return n, irregular


def _prev_regular(regular: pd.Series, n: int, last_d: pd.Timestamp) -> tuple[pd.Timestamp, float] | None:
    """Srovnávací běžná výplata: u čtvrtletních/měsíčních předchozí, u pololetních/ročních
    ta z téhož období před rokem (interim a final bývají rozdílné z principu)."""
    prev = regular[regular.index < last_d - pd.Timedelta(days=5)]
    if not len(prev):
        return None
    if n <= 2:
        target = last_d - pd.Timedelta(days=365)
        near = prev[abs((prev.index - target).days) <= 75]
        if len(near):
            i = abs((near.index - target).days).argmin()
            return near.index[i], float(near.iloc[i])
        if n == 2:
            return None  # bez stejného období loni nesrovnáváme interim s final
    return prev.index[-1], float(prev.iloc[-1])


def _expected_next(regular: pd.Series, n: int, last_d: pd.Timestamp) -> pd.Timestamp | None:
    """Očekávané další ex-date: opakující se slot (výplata ve stejném období aspoň 2 roky po sobě)
    posunutý o rok. Jednorázová výplata mimo rozvrh (např. KOMB 11/2022) slot nezakládá → None."""
    step = STEP.get(n, 365.2)
    idx = regular.index
    cands = []
    for d in idx:
        nxt = d + pd.DateOffset(years=1)
        if nxt <= last_d + pd.Timedelta(days=0.5 * step):
            continue
        if (abs((idx - (d - pd.DateOffset(years=1))).days) <= 60).any():
            cands.append(nxt)
    return min(cands) if cands else None


def dividend_change(divs: pd.Series, *, today, symbol: str, currency: str = "", min_pct: float = 1,
                    days: int = 30, grace_days: int = 21, next_ex: str | None = None) -> dict[str, str]:
    """{klíč: text} pro aktuálně platnou změnu dividendy jednoho tickeru (nebo {})."""
    today = pd.Timestamp(today).normalize()
    divs = divs[divs > 0].sort_index()
    divs.index = pd.to_datetime(divs.index).normalize()
    divs = divs[divs.index <= today + pd.Timedelta(days=1)]
    if len(divs) < 2:
        return {}
    n, irregular = _freq(divs, today)
    if not n or irregular:
        return {}
    cur = f" {currency}" if currency else ""
    spec = _specials(divs, n)
    last_d, last_a = divs.index[-1], float(divs.iloc[-1])
    regular = divs[~spec]
    out: dict[str, str] = {}
    ex = last_d.strftime("%Y-%m-%d")
    fresh = (today - last_d).days <= days

    if fresh and spec.iloc[-1]:
        base = float(regular.iloc[-1]) if len(regular) else None
        out[f"dividend_change:{symbol}:special:{ex}"] = (
            f"{symbol}: mimořádná dividenda {_amt(last_a)}{cur} (ex-date {ex})"
            + (f", běžná je {_amt(base)}{cur}" if base else "") + ". Jednorázová – nepočítej s ní dál.")
    elif fresh and len(regular) and regular.index[-1] == last_d:
        ref = _prev_regular(regular, n, last_d)
        if ref:
            pd_, pa = ref
            ch = last_a / pa - 1
            if abs(ch) * 100 >= min_pct:
                kind = "raise" if ch > 0 else "cut"
                verb = "zvýšena" if ch > 0 else "snížena"
                note = ""
                if ch > 1 and n == 1:
                    note = " Výrazný skok – může obsahovat mimořádnou část, ověř u firmy."
                elif ch > 1:
                    note = " Výrazný skok – pokud jde o jednorázovou výplatu, ukáže to až další dividenda."
                out[f"dividend_change:{symbol}:{kind}:{ex}"] = (
                    f"{symbol}: dividenda {verb} {_amt(pa)} → {_amt(last_a)}{cur} ({_pctx(ch)}), ex-date {ex}"
                    f" (srovnání s {pd_:%d. %m. %Y}).{note}")

    # vynechaná výplata: od očekávaného ex-date uplynulo víc než grace_days a nic nového
    if len(regular):
        lr = regular.index[-1]
        exp = _expected_next(regular, n, lr)
        step = STEP.get(n, 365.2)
        known_future = next_ex and pd.Timestamp(next_ex) >= today
        if (exp is not None and not known_future
                and exp + pd.Timedelta(days=grace_days) < today <= lr + pd.Timedelta(days=round(2.5 * step))):
            out[f"dividend_change:{symbol}:omitted:{lr:%Y-%m-%d}"] = (
                f"{symbol}: dividenda zatím nepřišla – čekala se kolem {exp:%d. %m. %Y} "
                f"(poslední {_amt(float(regular.iloc[-1]))}{cur}, ex-date {lr:%d. %m. %Y}). "
                f"Může jít o zpoždění dat – ověř zprávy firmy.")
    return out


def run(ctx) -> dict:
    from .alerts import load_rules, rule
    r = rule(load_rules(), "dividend_change")
    if not r:
        return {"ok": True, "src": "pravidlo dividend_change vypnuté", "n": 0}
    from . import prices
    today = pd.Timestamp(ctx.get("now") or date.today())
    today = (today.tz_convert(None) if today.tzinfo else today).normalize()
    meta, events = ctx.get("meta") or {}, ctx.get("events") or {}
    found, failed = {}, []
    for row in ctx.get("rows", []):
        s = row["symbol"]
        mt = meta.get(s, {})
        qt = (row.get("type") or mt.get("quote_type") or "").upper()
        if qt in SKIP_TYPES or s.startswith("^"):
            continue
        try:
            df = prices.load(s)
            if df is None or "dividend" not in df:
                continue
            found.update(dividend_change(
                df["dividend"], today=today, symbol=s, currency=row.get("currency") or mt.get("currency") or "",
                min_pct=float(r.get("min_pct", 1)), days=int(r.get("days", 30)),
                grace_days=int(r.get("grace_days", 21)), next_ex=(events.get(s) or {}).get("ex_div")))
        except Exception as e:  # jeden ticker nikdy neshodí ostatní
            log(f"smartalerts {s}: {e}")
            failed.append(s)
    ctx.setdefault("alerts", {}).update(found)
    return {"ok": True, "src": "Yahoo dividendy (data/prices)", "n": len(found), "failed": failed}
