"""Daně (ČR): jednotný kurz podle § 38 ZDP + referenční výpočet daňového výkazu.

Jednotný kurz = průměr kurzů devizového trhu ČNB „pro poslední den každého započatého
kalendářního měsíce zdaňovacího období“ (§ 38 odst. 7 ZDP ve znění od 2026, dříve odst. 1).
Kurz pro poslední den měsíce = poslední kurz vyhlášený k tomuto dni (víkend/svátek → předchozí
pracovní den). GFŘ ho zveřejňuje pokynem řady D (v lednu, Finanční zpravodaj) zaokrouhlený na
2 desetinná místa za kótované množství (JPY a HUF za 100 jednotek).

Výpočet z data/fx_cnb.csv se na haléř shoduje s pokyny GFŘ-D-63 (2023), D-66 (2024) a D-75 (2025)
u všech 13 sledovaných měn – oficiální tabulka má přednost, výpočet je fallback a předběžný údaj
pro běžný rok.

Výstup: site/data/x_tax_rates.json (veřejné, žádná data o portfoliu).
Referenční funkce `tax_report` zrcadlí logiku site/ext/tax.js a slouží k testům.
"""
from __future__ import annotations

import math
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

import pandas as pd

from .util import log, write_json

QUOTE = {"JPY": 100, "HUF": 100}           # kótované množství v kurzovním lístku ČNB / pokynu GFŘ

# Oficiální jednotné kurzy (kód: hodnota za QUOTE jednotek), opsáno z pokynů GFŘ.
OFFICIAL = {
    2023: {"src": "Pokyn GFŘ-D-63 (FZ 1/2024)", "r": {
        "AUD": 14.67, "CAD": 16.40, "CHF": 24.69, "CNY": 3.12, "DKK": 3.22, "EUR": 23.97, "GBP": 27.59,
        "HUF": 6.30, "JPY": 15.67, "NOK": 2.09, "PLN": 5.31, "SEK": 2.09, "USD": 22.14}},
    2024: {"src": "Pokyn GFŘ-D-66 (opravuje D-65)", "r": {
        "AUD": 15.31, "CAD": 16.96, "CHF": 26.40, "CNY": 3.24, "DKK": 3.37, "EUR": 25.16, "GBP": 29.78,
        "HUF": 6.34, "JPY": 15.35, "NOK": 2.16, "PLN": 5.85, "SEK": 2.20, "USD": 23.28}},
    2025: {"src": "Pokyn GFŘ-D-75 (FZ 2/2026)", "r": {
        "AUD": 14.06, "CAD": 15.61, "CHF": 26.33, "CNY": 3.05, "DKK": 3.30, "EUR": 24.66, "GBP": 28.80,
        "HUF": 6.22, "JPY": 14.59, "NOK": 2.11, "PLN": 5.82, "SEK": 2.23, "USD": 21.84}},
}

TREATY = {"US": 0.15}        # max. sazba srážky započitatelná dle smlouvy (ostatní: 15 % = strop ř. 413)
LIMIT_CP = 100_000           # § 4 odst. 1 písm. t)
NOTICE = 5_000_000           # § 38v – oznámení o osvobozeném příjmu (jednotlivě)


def _r2(x: float) -> float:
    return float(Decimal(repr(round(float(x), 8))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def month_end_rates(fxdf: pd.DataFrame, year: int, asof: pd.Timestamp | None = None) -> pd.DataFrame:
    """Kurz platný pro poslední den každého (započatého) měsíce roku; běžný měsíc = poslední známý."""
    asof = pd.Timestamp(asof or fxdf.index[-1]).normalize()
    ends = [e for e in pd.date_range(f"{year}-01-31", f"{year}-12-31", freq="ME")
            if e.replace(day=1) <= asof]
    if not ends:
        return fxdf.iloc[0:0]
    ends = [min(e, asof) for e in ends]
    df = fxdf[fxdf.index <= ends[-1]]
    out = df.reindex(df.index.union(ends)).sort_index().ffill().loc[ends]
    return out[out.index.year == year]


def unified_rates(fxdf: pd.DataFrame, year: int, asof=None) -> dict:
    """{kód: hodnota za QUOTE jednotek zaokrouhlená na 2 des. místa}, počet měsíců, zda je rok úplný."""
    me = month_end_rates(fxdf, year, asof)
    rates = {c: _r2(me[c].mean() * QUOTE.get(c, 1)) for c in me.columns if me[c].notna().all() and len(me)}
    last = pd.Timestamp(asof or fxdf.index[-1])
    return {"rates": rates, "months": len(me), "complete": len(me) == 12 and last >= pd.Timestamp(f"{year}-12-31")}


def build(fxdf: pd.DataFrame, asof=None) -> dict:
    years = {}
    first = fxdf.index[0].year + (0 if fxdf.index[0] <= pd.Timestamp(f"{fxdf.index[0].year}-01-05") else 1)
    mism = []
    for y in range(first, pd.Timestamp(asof or fxdf.index[-1]).year + 1):
        calc = unified_rates(fxdf, y, asof)
        off = OFFICIAL.get(y)
        if off:
            diff = {c: round(calc["rates"][c] - v, 2) for c, v in off["r"].items()
                    if c in calc["rates"] and abs(calc["rates"][c] - v) > 0.001}
            if diff:
                mism.append({"year": y, "diff": diff})
            rates, src, status = {**calc["rates"], **off["r"]}, off["src"], "oficiální"
        else:
            diff, rates = {}, calc["rates"]
            src = "výpočet z kurzů ČNB (metodika § 38 ZDP)"
            status = "výpočet" if calc["complete"] else f"předběžný ({calc['months']} měs.)"
        years[str(y)] = {"status": status, "src": src, "months": calc["months"],
                         "quoted": rates,                                  # jako v pokynu GFŘ
                         "rates": {c: v / QUOTE.get(c, 1) for c, v in rates.items()},   # za 1 jednotku
                         "calc_diff": diff}
    return {"generated": str(pd.Timestamp(asof or fxdf.index[-1]).date()), "quote": QUOTE,
            "method": "průměr kurzů ČNB pro poslední den každého měsíce, zaokr. na 2 des. místa za kótované množství",
            "treaty": TREATY, "years": years, "mismatch": mism}


def run(ctx):
    fxdf = ctx.get("fxdf")
    if fxdf is None or fxdf.empty:
        return {"ok": False, "err": "chybí kurzy ČNB"}
    res = build(fxdf)
    write_json(ctx["out"] / "x_tax_rates.json", res)
    if res["mismatch"]:
        log(f"tax: výpočet jednotného kurzu se liší od GFŘ: {res['mismatch']}")
    off = [y for y, v in res["years"].items() if v["status"] == "oficiální"]
    return {"ok": True, "src": f"ČNB + GFŘ ({', '.join(off)})", "years": len(res["years"]),
            "mismatch": len(res["mismatch"])}


# ---------------- referenční daňový výpočet (zrcadlo tax.js) ----------------

def add_years(d: date, n: int) -> date:
    try:
        return d.replace(year=d.year + n)
    except ValueError:                      # 29. 2. → lhůta končí posledním dnem února
        return d.replace(year=d.year + n, day=28)


def time_test_ok(buy: str, sell: str, years: int = 3) -> bool:
    """§ 4/1/u: doba mezi nabytím a převodem PŘESÁHNE 3 roky → prodej v den výročí ještě ne."""
    return date.fromisoformat(sell) > add_years(date.fromisoformat(buy), years)


def fifo(txs: list[dict]) -> tuple[list[dict], list[str]]:
    """Vrátí spárované části prodejů [{symbol, sell, buy, qty, sell_px, sell_fee, buy_px, buy_fee, cur, fx_*}]."""
    lots, out, warn = {}, [], []
    for t in sorted(txs, key=lambda t: t["date"]):
        q = lots.setdefault(t["symbol"], [])
        if t["type"] == "BUY":
            q.append({**t, "left": t["qty"]})
        elif t["type"] == "SELL":
            left = t["qty"]
            while left > 1e-9 and q:
                lot = q[0]
                take = min(left, lot["left"])
                out.append({"symbol": t["symbol"], "sell": t["date"], "buy": lot["date"], "qty": take,
                            "cur": t.get("currency") or "CZK", "sell_px": t["price"],
                            "sell_fee": (t.get("fee") or 0) * take / t["qty"], "sell_fx": t.get("fx"),
                            "buy_cur": lot.get("currency") or "CZK", "buy_px": lot["price"],
                            "buy_fee": (lot.get("fee") or 0) * take / lot["qty"], "buy_fx": lot.get("fx")})
                lot["left"] -= take
                left -= take
                if lot["left"] <= 1e-9:
                    q.pop(0)
            if left > 1e-9:
                warn.append(f"{t['symbol']} {t['date']}: prodej {left:g} ks bez nákupu")
    return out, warn


def tax_report(txs: list[dict], year: int, rate, count_exempt_in_limit: bool = True,
               cz_rate: float = 0.15) -> dict:
    """rate(cur, iso_date, explicit_fx) -> CZK za 1 jednotku (denní ČNB nebo jednotný kurz roku data)."""
    parts, warn = fifo(txs)
    rows = []
    for p in parts:
        if not p["sell"].startswith(str(year)):
            continue
        rs, rb = rate(p["cur"], p["sell"], p["sell_fx"]), rate(p["buy_cur"], p["buy"], p["buy_fx"])
        inc = p["qty"] * p["sell_px"] * rs
        exp = (p["qty"] * p["buy_px"] + p["buy_fee"]) * rb + p["sell_fee"] * rs
        rows.append({**p, "income": inc, "expense": exp, "exempt": time_test_ok(p["buy"], p["sell"])})
    gross_all = sum(r["income"] for r in rows)
    gross_lim = sum(r["income"] for r in rows if count_exempt_in_limit or not r["exempt"])
    taxable = [r for r in rows if not r["exempt"]]
    over = gross_lim > LIMIT_CP
    inc = sum(r["income"] for r in taxable) if over else 0.0
    exp = sum(r["expense"] for r in taxable) if over else 0.0
    exp_capped = min(exp, inc)                          # § 10 odst. 4: ztráta se nepřihlíží
    s10 = {"gross_all": gross_all, "gross_limit": gross_lim, "over_limit": over,
           "r207": round(inc), "r208": round(exp_capped), "r209": round(inc) - round(exp_capped),
           "raw_diff": inc - exp, "tax_est": (round(inc) - round(exp_capped)) * cz_rate}
    # dividendy (P4 – samostatný základ § 16a)
    divs = []
    for t in txs:
        if t["type"] != "DIV" or not t["date"].startswith(str(year)) or t.get("country") == "CZ":
            continue
        r = rate(t.get("currency") or "CZK", t["date"], t.get("fx"))
        gross = t.get("gross") if t.get("gross") is not None else t["qty"] * t["price"] + (t.get("wht") or 0)
        wht = t.get("wht") or 0.0
        lim = TREATY.get(t.get("country"), cz_rate) * gross
        divs.append({"date": t["date"], "symbol": t["symbol"], "gross": gross * r, "wht": wht * r,
                     "credit": min(wht, lim) * r})
    g = sum(d["gross"] for d in divs)
    g_cr = sum(d["gross"] for d in divs if d["wht"] > 0)
    # řádky v celých Kč, mezivýpočty na 2 des. místa (pokyny k Příloze 4)
    r406 = round(g)
    r409 = r406 // 100 * 100
    r410 = round(r409 * cz_rate, 2)
    r411, r412 = round(g_cr), round(sum(d["credit"] for d in divs))
    r413 = min(r412, round(cz_rate * r411, 2))
    p4 = {"r401a": r406, "r406": r406, "r409": r409, "r410": r410, "r411": r411, "r412": r412,
          "r413": r413, "r414": max(0, math.ceil(round(r410 - r413, 2)))}
    return {"rows": rows, "s10": s10, "divs": divs, "p4": p4, "warn": warn}


def rate_fn(fxdf: pd.DataFrame, rates_json: dict | None = None, unified: bool = False):
    """Pomůcka pro testy: kurz ČNB ke dni (ffill) nebo jednotný kurz roku data."""
    def f(cur, iso, explicit=None):
        mult = 0.01 if cur in ("GBp", "GBX") else 1.0
        cur = "GBP" if cur in ("GBp", "GBX") else cur
        if cur == "CZK":
            return 1.0
        if unified:
            return rates_json["years"][iso[:4]]["rates"][cur] * mult
        if explicit:
            return explicit
        s = fxdf[cur][fxdf.index <= pd.Timestamp(iso)].dropna()
        return float(s.iloc[-1]) * mult
    return f
