"""Dividendy: frekvence, růst, odhad příštích 12 měsíců a srážková daň podle země emitenta.

Výstup site/data/x_dividends.json obsahuje JEN data o tickerech (žádné pozice/kusy).
Příjem v Kč si počítá prohlížeč z lokálního portfolia.

Zdroj historie: prices.load(sym)["dividend"] (Yahoo, index = ex-date, částky upravené o splity).
Známé budoucí termíny: ctx["events"] (yfinance calendar: ex_div, div_pay) mají přednost před odhadem.
"""
from __future__ import annotations

import re
from datetime import date

import pandas as pd

from . import prices
from .util import log, now_iso, write_json

# (srážka u zdroje, doplatek v ČR, poznámka). Rezident ČR: zahraniční dividendy 15 % v DAP (§ 16a ZDP),
# zápočet zahraniční daně max. do sazby ze smlouvy -> doplatek = max(0, 15 % − srážka).
TAX = {
    "US": (0.15, 0.0, "USA: 15 % dle smlouvy CZ–US (čl. 10) s platným W-8BEN, bez něj 30 %"),
    "CZ": (0.15, 0.0, "ČR: srážková daň 15 % (§ 36 ZDP), konečná"),
    "DE": (0.26375, 0.0, "Německo: 25 % + 5,5 % solidární přirážka = 26,375 %; smlouva dovoluje 15 %, "
                         "rozdíl 11,375 % lze reklamovat u BZSt"),
    "GB": (0.0, 0.15, "Velká Británie dividendy nesráží; v ČR 15 % v daňovém přiznání"),
    "IE": (0.0, 0.15, "Irský fond (UCITS ETF) nerezidentům nesráží; v ČR 15 % v daňovém přiznání"),
    "NL": (0.15, 0.0, "Nizozemsko: 15 %"),
    "AT": (0.275, 0.0, "Rakousko: 27,5 % (smlouva 10 %, rozdíl lze reklamovat)"),
    "CH": (0.35, 0.0, "Švýcarsko: 35 % (smlouva 15 %, 20 % lze reklamovat)"),
    "DK": (0.27, 0.0, "Dánsko: 27 %; smlouva dovoluje 15 %, rozdíl 12 % lze reklamovat u dánského úřadu"),
    "TW": (0.21, None, "Tchaj-wan: 21 %; kolik z toho jde započíst v ČR, určuje smlouva"),
    "FR": (0.128, 0.022, "Francie: 12,8 % pro fyzické osoby; doplatek v ČR do 15 %"),
}
COUNTRY = {"United States": "US", "Czech Republic": "CZ", "Czechia": "CZ", "Germany": "DE",
           "United Kingdom": "GB", "Ireland": "IE", "Netherlands": "NL", "Austria": "AT",
           "Switzerland": "CH", "France": "FR", "Denmark": "DK", "Taiwan": "TW"}
SUFFIX = {"PR": "CZ", "DE": "DE", "F": "DE", "L": "GB", "AS": "NL", "VI": "AT", "SW": "CH", "PA": "FR"}
# (počet výplat za rok, popisek, typický interval ve dnech)
FREQS = [(12, "měsíční", 30.4), (4, "čtvrtletní", 91.3), (2, "pololetní", 182.6), (1, "roční", 365.2)]
LAG = {"US": 21, "CZ": 30}  # výchozí odstup výplaty od ex-date (dny), když ho neznáme

ACC_RE = re.compile(r"\b(acc|accumulating|accumulation|thesaurierend|capitalisation|\(c\))(\b|$)", re.I)
DIST_RE = re.compile(r"\b(dist|distributing|distribution|aussch\w+|\(d\)|inc|income)(\b|$)", re.I)


def country_of(symbol: str, isin: str | None = None, meta: dict | None = None) -> str | None:
    """Země emitenta: ISIN prefix (= sídlo pro daň) > meta.country > přípona burzy > bez přípony = US."""
    land = (meta or {}).get("country") or ""
    c = COUNTRY.get(land)
    adr = isin and isin.startswith("US") and (c or "US") != "US"     # ADR má americký ISIN, daň je podle země firmy
    if isin and re.match(r"^[A-Z]{2}[A-Z0-9]{9}\d$", isin) and not adr:
        return isin[:2]
    if c:
        return c
    if land:
        return None      # známá země, kterou v tabulce nemáme – netvrdit, že je to USA
    if "-" in symbol and symbol.endswith(("USD", "EUR")):
        return None  # krypto
    if "." in symbol:
        return SUFFIX.get(symbol.rsplit(".", 1)[1])
    return None if symbol.startswith("^") else "US"


def etf_policy(names: list[str], divs: pd.Series, today: pd.Timestamp) -> str:
    """'acc' / 'dist' – historie dividend (2 roky) má přednost před názvem."""
    if len(divs) and (pd.to_datetime(divs.index) > today - pd.Timedelta(days=730)).any():
        return "dist"
    txt = " ".join(n for n in names if n)
    if DIST_RE.search(txt) and not ACC_RE.search(txt) and len(divs):
        return "dist"
    return "acc"


def _freq(dates: list[pd.Timestamp]) -> tuple[int | None, str, bool]:
    """Z ex-dates odhadne (výplat/rok, popisek, nepravidelná?)."""
    if len(dates) < 2:
        return (1, "roční", True) if dates else (None, "žádná", True)
    gaps = pd.Series(dates).diff().dt.days.dropna()
    med = gaps.median()
    n, lab, step = min(FREQS, key=lambda f: abs(f[2] - med))
    if med > 500:
        return None, "nepravidelná", True
    bad = ((gaps - step).abs() > 0.4 * step).mean()
    return n, lab, bool(bad > 1 / 3)


def _bday(d: pd.Timestamp) -> pd.Timestamp:
    """Odhadnuté datum nesmí padnout na víkend: sobota -> pátek, neděle -> pondělí."""
    return d - pd.Timedelta(days=1) if d.weekday() == 5 else d + pd.Timedelta(days=1) if d.weekday() == 6 else d


def _add_years(d: pd.Timestamp, y: int = 1) -> pd.Timestamp:
    try:
        return _bday(d.replace(year=d.year + y))
    except ValueError:  # 29. 2.
        return _bday(d.replace(year=d.year + y, day=28))


def analyze(divs: pd.Series, *, today: date | str | None = None, symbol: str = "", isin: str | None = None,
            meta: dict | None = None, names: list[str] | None = None, quote_type: str | None = None,
            price: float | None = None, events: dict | None = None, hist_start=None) -> dict:
    """Vše o dividendách jednoho tickeru. `divs` = Series částek (index ex-date), jen > 0."""
    meta = meta or {}
    events = events or {}
    today = pd.Timestamp(today or date.today()).normalize()
    divs = divs[divs > 0].sort_index()
    divs.index = pd.to_datetime(divs.index).normalize()
    divs = divs[divs.index <= today + pd.Timedelta(days=1)]
    cc = country_of(symbol, isin, meta)
    wht, topup, note = TAX.get(cc, (None, None, "srážková daň pro tuto zemi není v tabulce"))
    if cc and cc != "CZ" and cc not in TAX:
        topup = None
    qt = (quote_type or meta.get("quote_type") or "").upper()
    is_etf = qt in ("ETF", "MUTUALFUND")
    out: dict = {"country": cc, "wht": wht, "cz_topup": topup, "tax_note": note,
                 "etf": etf_policy(names or [], divs, today) if is_etf else None, "items": []}
    if out["etf"] == "acc":
        out.update(status="acc", freq=None, freq_label="akumulační – nevyplácí")
        return out
    if not len(divs):
        out.update(status="none", freq=None, freq_label="nevyplácí")
        return out

    # --- frekvence z posledních ~3 let (krátká historie -> celá) ---
    recent = divs[divs.index > today - pd.Timedelta(days=3 * 365 + 30)]
    if len(recent) < 3:
        recent = divs.tail(6)
    n, lab, irregular = _freq(list(recent.index))
    # mimořádná dividenda (akcie s ≥ 2 výplatami/rok): > 2× předchozí i následující výplata
    # (trvalé zvýšení, např. NVDA 0,01 -> 0,25, mimořádné není)
    # střídání velké a malé výplaty (BAE, Novo Nordisk) není mimořádnost: podobně velká byla i zhruba o rok dřív či později
    a = divs.to_numpy()
    yearly = [any(330 <= abs((d - e).days) <= 400 and 0.5 <= y / x <= 2 for e, y in divs.items()) for d, x in divs.items()]
    special = pd.Series([(n or 0) >= 2 and not is_etf and 0 < i < len(a) - 1
                         and a[i] > 2 * a[i - 1] and a[i] > 2 * a[i + 1] and not yearly[i] for i in range(len(a))],
                        index=divs.index, dtype=bool)
    regular = divs[~special]
    last_d, last_a = divs.index[-1], float(divs.iloc[-1])
    step = dict((f[0], f[2]) for f in FREQS).get(n, 365.2)
    stopped = (today - last_d).days > 1.5 * step + 60
    out.update(freq=n, freq_label="nepravidelná" if irregular else lab, irregular=irregular,
               status="stopped" if stopped else "ok",
               last={"ex": last_d.strftime("%Y-%m-%d"), "amt": last_a},
               specials=[[d.strftime("%Y-%m-%d"), float(v)] for d, v in divs[special].items()
                         if d > today - pd.Timedelta(days=5 * 365)])
    # typické měsíce ex-date (z posledních 3 let; měsíc, který se opakuje, nebo všechny při krátké historii)
    mc = recent.index.month.value_counts()
    months = sorted(int(m) for m, c in mc.items() if c >= 2)
    if n and not irregular:  # pravidelný plátce: měsíce posledních n výplat (aktuální rozvrh)
        months = sorted({int(d.month) for d in regular.index[-n:]})
    out["months_ex"] = months or sorted(int(m) for m in mc.index)

    # --- TTM, roky, růst, let bez snížení ---
    ttm = float(divs[divs.index > today - pd.Timedelta(days=365)].sum())
    out["ttm"] = ttm
    hs = pd.Timestamp(hist_start) if hist_start is not None else divs.index[0]
    first_full = hs.year + (1 if hs > pd.Timestamp(hs.year, 1, 15) else 0)
    by_year = divs.groupby(divs.index.year).sum()
    cnt = divs.groupby(divs.index.year).size()
    years = {y: float(by_year.get(y, 0.0)) for y in range(first_full, today.year + 1)}
    cur_done = n is not None and cnt.get(today.year, 0) >= n and not irregular
    full = [y for y in years if y < today.year or (y == today.year and cur_done)]
    out["years"] = [[y, round(v, 6), int(y not in full)] for y, v in years.items()]
    g1 = g5 = None
    if len(full) >= 2 and years[full[-2]] > 0:
        g1 = years[full[-1]] / years[full[-2]] - 1
    if len(full) >= 6 and years[full[-6]] > 0 and years[full[-1]] > 0:
        g5 = (years[full[-1]] / years[full[-6]]) ** (1 / 5) - 1
    streak, i = 0, len(full) - 1
    while i > 0 and years[full[i]] > 0 and years[full[i]] >= years[full[i - 1]] * 0.995:
        streak, i = streak + 1, i - 1
    out.update(g1=g1, g5=g5, streak=streak, streak_from_start=bool(full) and i == 0 and years[full[0]] > 0)
    if price:
        out["yld"] = ttm / price

    # --- odstup výplaty od ex-date ---
    ev_ex = events.get("ex_div")
    ev_pay = events.get("div_pay")
    lag = LAG.get(cc or "", 21)
    if ev_ex and ev_pay and 0 <= (pd.Timestamp(ev_pay) - pd.Timestamp(ev_ex)).days <= 90:
        lag = (pd.Timestamp(ev_pay) - pd.Timestamp(ev_ex)).days
    elif ev_pay and 0 < (pd.Timestamp(ev_pay) - last_d).days <= 75:
        lag = (pd.Timestamp(ev_pay) - last_d).days
    out["pay_lag"] = lag
    base = regular.index[-n:] if n and not irregular else recent.index
    out["months_pay"] = sorted({int((d + pd.Timedelta(days=lag)).month) for d in base})

    # --- odhad příštích 12 měsíců ---
    items = []
    if not stopped and n:
        slots = regular[regular.index > today - pd.Timedelta(days=365)].tail(n)
        use_last = not is_etf and not irregular and n != 2     # u pololetních se jarní a podzimní výplata liší
        cap = 5 * float(recent.median()) if is_etf else None      # jednorázově obří výplata ETF se sama neopakuje
        last_reg = float(regular.iloc[-1]) if len(regular) else last_a
        for d, a in slots.items():
            ex = _add_years(d)
            if ex <= today:
                continue
            items.append({"ex": ex, "amt": last_reg if use_last else float(recent.median()) if cap and a > cap else float(a)})
    end = today + pd.Timedelta(days=365)
    if ev_ex and pd.Timestamp(ev_ex) >= today:
        k = pd.Timestamp(ev_ex)
        near = [it for it in items if abs((it["ex"] - k).days) < step / 2]
        if near:
            it = min(near, key=lambda it: abs((it["ex"] - k).days))
            it.update(ex=k, ex_k=True)
        elif k <= end:
            items.append({"ex": k, "amt": float(regular.iloc[-1]) if len(regular) else last_a, "ex_k": True})
    for it in items:
        it["pay"] = _bday(it["ex"] + pd.Timedelta(days=lag))
    if ev_pay:
        p = pd.Timestamp(ev_pay)
        match = [it for it in items if 0 <= (p - it["ex"]).days <= 90]
        if match:
            match[0].update(pay=p, pay_k=True)
        elif p >= today and 0 < (p - last_d).days <= 75:
            # ex-date už proběhl, výplata teprve bude (nárok má, kdo držel před ex-date)
            items.append({"ex": last_d, "pay": p, "amt": last_a, "ex_k": True, "pay_k": True, "amt_k": True,
                          "past": True})
    items = [it for it in items if it["ex"] <= end and (it["pay"] >= today or not it.get("past"))]
    items.sort(key=lambda it: it["ex"])
    out["items"] = [{k: (v.strftime("%Y-%m-%d") if isinstance(v, pd.Timestamp) else v) for k, v in it.items()}
                    for it in items]
    fut = [it for it in items if not it.get("past")]
    out["fwd"] = sum(it["amt"] for it in fut)
    if price:
        out["fwd_yld"] = out["fwd"] / price
    out["next"] = next((o for o in out["items"] if not o.get("past")), None)
    # jistota odhadu: kolísání ročních částek (CV posledních 5 plných let)
    vals = [years[y] for y in full[-5:] if years[y] > 0]
    cv = float(pd.Series(vals).std() / pd.Series(vals).mean()) if len(vals) >= 3 else None
    out["conf"] = ("nízká" if irregular or is_etf or cv is None or cv > 0.35
                   else "vysoká" if (streak >= 3 and cv < 0.25) else "střední")
    return out


def run(ctx) -> dict:
    today = pd.Timestamp(ctx.get("now") or date.today())
    today = (today.tz_convert(None) if today.tzinfo else today).normalize()
    tick = {t["symbol"]: t for t in ctx.get("tickers", [])}
    res, failed = {}, []
    for row in ctx.get("rows", []):
        s = row["symbol"]
        try:
            df = prices.load(s)
            if df is None:
                continue
            mt = (ctx.get("meta") or {}).get(s, {})
            r = analyze(df["dividend"], today=today, symbol=s, isin=row.get("isin") or tick.get(s, {}).get("isin"),
                        meta=mt, names=[row.get("name"), mt.get("name"), mt.get("short_name")],
                        quote_type=row.get("type") or mt.get("quote_type"),
                        price=(row.get("m") or {}).get("price"), events=(ctx.get("events") or {}).get(s),
                        hist_start=df.index[0])
            r["cur"] = row.get("currency") or mt.get("currency")
            res[s] = r
        except Exception as e:  # jeden ticker nikdy neshodí ostatní
            log(f"dividends {s}: {e}")
            failed.append(s)
    write_json(ctx["out"] / "x_dividends.json", {"generated_at": now_iso(), "asof": today.strftime("%Y-%m-%d"),
                                                 "tax": {k: {"wht": v[0], "cz_topup": v[1], "note": v[2]}
                                                         for k, v in TAX.items()},
                                                 "tickers": res})
    payers = sum(1 for r in res.values() if r.get("status") == "ok")
    return {"ok": not failed or len(failed) < len(res), "src": "Yahoo dividendy + kalendář (odhad)",
            "n": len(res), "payers": payers, "failed": failed}
