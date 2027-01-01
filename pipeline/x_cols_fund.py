"""Volitelné sloupce Přehledu: ocenění, fundamenty a konsenzus analytiků (skupiny „Ocenění“,
„Fundamenty“, „Analytici“). Nic nestahuje – jen slučuje data, která už jsou k dispozici:

  * ctx["sec"]               SEC EDGAR fundamenty (TTM, US akcie) → P/E, P/S, P/B, EV/EBITDA, marže, dluh…
  * <out>/x_fundhist.json    roční řady SEC → růst y/y, CAGR 3/5/10 let, shareholder/buyback yield, počet akcií
  * <out>/x_analyst.json     Yahoo (yfinance) → fundamenty mimo SEC (Praha…), cílová cena, doporučení, revize EPS

Výsledek jde do řádku tickeru jako `row["c"][<klíč>]` (→ summary.json `tickers[].c`), čísla zaokrouhlená
na 5 platných míst. Sloupce v prohlížeči registruje site/ext/cols_fund.js.

POŘADÍ: musí běžet AŽ PO rozšířeních `fundhist` a `analyst` (čte jejich výstupní JSONy z tohoto buildu).
Není to investiční doporučení.
"""
from __future__ import annotations

import math

from .util import read_json

# klíče, které tohle rozšíření zapisuje do row["c"] (prefix f_ = bez kolizí s ostatními sloupci)
KEYS = ("f_mcap", "f_mcap_ccy", "f_mcap_czk", "f_pe", "f_pe_fwd", "f_pe_fwd_st", "f_ps", "f_pb", "f_ev_ebitda", "f_fcf_yield",
        "f_ey", "f_peg", "f_rev", "f_ni", "f_fcf", "f_gm", "f_om", "f_nm", "f_fcf_m", "f_roe", "f_de",
        "f_nd_ebitda", "f_rev_yoy", "f_eps_yoy", "f_rev_c3", "f_rev_c5", "f_rev_c10", "f_eps_c3", "f_eps_c5",
        "f_eps_c10", "f_fcf_c5", "f_shy", "f_bby", "f_sh_1y", "f_sh_5y", "a_up", "a_tgt", "a_n", "a_buy",
        "a_hold", "a_sell", "a_buy_pct", "a_eps90", "f_src")


# ---------------- pomůcky ----------------
def num(v):
    """float, nebo None (None/NaN/inf/nečíslo)."""
    if isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def rnd(v, sig: int = 5):
    """Zaokrouhlení na `sig` platných míst (ať summary.json nebobtná)."""
    v = num(v)
    if v is None:
        return None
    if v == 0:
        return 0.0
    r = round(v, sig - 1 - int(math.floor(math.log10(abs(v)))))
    return int(r) if abs(r) >= 1e6 else r


def div(a, b, pos_den: bool = True):
    """a / b; s pos_den jen pro kladný jmenovatel (P/E se ztrátou nedává smysl)."""
    a, b = num(a), num(b)
    if a is None or not b or (pos_den and b <= 0):
        return None
    return a / b


def in_rng(v, lo, hi):
    v = num(v)
    return v if v is not None and lo <= v <= hi else None


def yoy(series):
    """Meziroční změna posledních dvou ročních hodnot (jen když předchozí > 0)."""
    s = [num(x) for x in (series or [])]
    if len(s) < 2 or s[-1] is None or s[-2] is None or s[-2] <= 0:
        return None
    return s[-1] / s[-2] - 1


def czk_rate(cur, fx_now: dict):
    """CZK za 1 jednotku měny (GBp/GBX = GBP/100)."""
    if not cur:
        return None
    if cur == "CZK":
        return 1.0
    if cur in ("GBp", "GBX"):
        r = num((fx_now or {}).get("GBP"))
        return r / 100 if r else None
    return num((fx_now or {}).get(cur))


# ---------------- výpočet ----------------
def sec_ratios(metrics: dict, price) -> dict:
    """Ocenění a fundamenty z TTM SEC metrik a ceny (stejná logika jako build._ratios + pár navíc)."""
    m = metrics or {}
    price = num(price)
    sh = num(m.get("shares"))
    rev, ni, fcf = num(m.get("revenue")), num(m.get("net_income")), num(m.get("fcf"))
    eq, ebitda = num(m.get("equity")), num(m.get("ebitda"))
    debt, cash = num(m.get("total_debt")), num(m.get("cash_and_st_inv"))
    eps = num(m.get("eps_diluted"))
    o = {"f_rev": rev, "f_ni": ni, "f_fcf": fcf,
         "f_gm": in_rng(m.get("gross_margin"), -5, 1), "f_om": in_rng(m.get("operating_margin"), -50, 1),
         "f_nm": in_rng(m.get("net_margin"), -50, 5), "f_fcf_m": in_rng(m.get("fcf_margin"), -50, 5),
         "f_roe": in_rng(div(ni, eq), -5, 5),
         "f_de": in_rng(div(debt, eq), 0, 100) if debt is not None else None,
         "f_nd_ebitda": in_rng(div(debt - (cash or 0), ebitda), -100, 100) if debt is not None else None}
    if price:
        o.update(f_pe=in_rng(div(price, eps), 0, 2000), f_ey=div(eps, price))
    if price and sh:
        mcap = price * sh
        ev = mcap + debt - (cash or 0) if debt is not None else None
        o.update(f_mcap=mcap, f_mcap_ccy="USD",
                 f_ps=div(mcap, rev), f_pb=div(mcap, eq),
                 f_ev_ebitda=in_rng(div(ev, ebitda), 0, 2000),
                 f_fcf_yield=div(fcf, mcap),
                 f_ey=div(eps, price) if eps is not None else div(ni, mcap))
    return o


def from_fund(f: dict, price) -> dict:
    """Fundamenty z x_analyst (akcie mimo SEC; už prošly kontrolou věrohodnosti v x_analyst)."""
    o = {"f_pe": num(f.get("pe")), "f_pe_fwd": num(f.get("pe_fwd")), "f_pb": num(f.get("pb")),
         "f_roe": num(f.get("roe")), "f_mcap": num(f.get("mcap")), "f_mcap_ccy": f.get("mcap_ccy")}
    if o["f_pe"]:
        o["f_ey"] = 1 / o["f_pe"]
    return o


def from_hist(h: dict) -> dict:
    """Růst a výnos pro akcionáře z x_fundhist."""
    s, cg = h.get("s") or {}, h.get("cagr") or {}
    c = lambda k, n: num((cg.get(k) or {}).get(str(n)))
    y, shc = h.get("yield") or {}, h.get("shares_cagr") or {}
    return {"f_rev_yoy": yoy(s.get("revenue")), "f_eps_yoy": yoy(s.get("eps")),
            "f_rev_c3": c("revenue", 3), "f_rev_c5": c("revenue", 5), "f_rev_c10": c("revenue", 10),
            "f_eps_c3": c("eps", 3), "f_eps_c5": c("eps", 5), "f_eps_c10": c("eps", 10),
            "f_fcf_c5": c("fcf", 5),
            "f_shy": in_rng(y.get("total"), -1, 1), "f_bby": in_rng(y.get("bb_yield"), -1, 1),
            "f_sh_1y": in_rng(shc.get("1"), -0.9, 5), "f_sh_5y": in_rng(shc.get("5"), -0.9, 5)}


def from_cons(cons: dict, price) -> dict:
    """Konsenzus analytiků z x_analyst."""
    o = {}
    t = cons.get("target") or {}
    o["a_up"], o["a_tgt"] = num(t.get("upside")), num(t.get("mean"))
    r = cons.get("rec") or {}
    n = num(r.get("n"))
    if n:
        o.update(a_buy=int(r.get("buy") or 0), a_hold=int(r.get("hold") or 0), a_sell=int(r.get("sell") or 0))
        o["a_buy_pct"] = o["a_buy"] / n
    o["a_n"] = int(num(cons.get("n_analysts")) or n or 0) or None
    e = cons.get("eps") or {}
    o["a_eps90"] = num(e.get("chg_90d"))
    # forward P/E = cena / odhad EPS na příští fiskální rok
    if e.get("period") == "+1y":
        o["f_pe_fwd"] = in_rng(div(price, e.get("current")), 0.5, 300)
    return o


def columns(row: dict, sec_entry: dict | None, hist: dict | None, an: dict | None, fx_now: dict) -> dict:
    """Sloučené hodnoty sloupců pro jeden řádek (bez None)."""
    price = num((row.get("m") or {}).get("price"))
    o: dict = {}
    src = []
    fm = ((sec_entry or {}).get("fundamentals") or {}).get("metrics")
    # SEC výkazy jsou v USD → použijeme je jen pro tituly kótované v USD
    if fm and (row.get("currency") or "USD") == "USD":
        o.update({k: v for k, v in sec_ratios(fm, price).items() if v is not None})
        src.append("SEC")
    an = an or {}
    fwd = an.get("fwd") or {}
    # stav místo čísla: "loss" = analytici čekají ztrátu, "high" = P/E přes 300
    o["f_pe_fwd"], o["f_pe_fwd_st"] = num(fwd.get("pe")), fwd.get("state")
    if an.get("fund"):
        for k, v in from_fund(an["fund"], price).items():
            if v is not None and o.get(k) is None:
                o[k] = v
        src.append("Yahoo")
    if hist:
        o.update({k: v for k, v in from_hist(hist).items() if v is not None})
        if "SEC" not in src:
            src.append("SEC")
    if an.get("cons"):
        co = from_cons(an["cons"], price)
        fin = fwd.get("fin_ccy") or (an.get("fund") or {}).get("fin_ccy")
        if fwd.get("state") or (fin and fin != row.get("currency")):
            co.pop("f_pe_fwd", None)   # odhad EPS v jiné měně než cena → nesrovnatelné
        for k, v in co.items():
            if v is not None and o.get(k) is None:
                o[k] = v
        if "Yahoo" not in src:
            src.append("Yahoo")
    if o.get("f_pe") is None and num(row.get("pe")):
        o["f_pe"] = num(row["pe"])
        o.setdefault("f_ey", 1 / o["f_pe"])
    # PEG = P/E / (růst EPS v %) – 5letý CAGR, záloha 3letý; jen při kladném růstu
    g = o.get("f_eps_c5") if o.get("f_eps_c5") is not None else o.get("f_eps_c3")
    if o.get("f_pe") and g and g > 0.005:
        o["f_peg"] = in_rng(o["f_pe"] / (g * 100), 0, 100)
    if o.get("f_mcap"):
        rate = czk_rate(o.get("f_mcap_ccy") or row.get("currency"), fx_now)
        if rate:
            o["f_mcap_czk"] = o["f_mcap"] * rate
    out = {}
    for k, v in o.items():
        if v is None:
            continue
        out[k] = v if isinstance(v, (str, int)) and not isinstance(v, bool) else rnd(v)
    if out and src:
        out["f_src"] = "+".join(src)
    return {k: v for k, v in out.items() if v is not None}


def run(ctx) -> dict:
    out_dir = ctx["out"]
    hist = (read_json(out_dir / "x_fundhist.json", {}) or {}).get("tickers") or {}
    ana = (read_json(out_dir / "x_analyst.json", {}) or {}).get("tickers") or {}
    secc, fx_now = ctx.get("sec") or {}, ctx.get("fx_now") or {}
    n, errs = 0, {}
    for row in ctx.get("rows", []):
        if (row.get("type") or "").upper() != "EQUITY":
            continue
        s = row["symbol"]
        try:
            c = columns(row, secc.get(s), hist.get(s), ana.get(s), fx_now)
        except Exception as e:  # jeden vadný ticker nesmí shodit ostatní
            errs[s] = str(e)[:200]
            continue
        if c:
            row.setdefault("c", {}).update(c)
            n += 1
    res = {"ok": True, "src": "SEC EDGAR + Yahoo Finance (sloučeno z fundhist/analyst)", "tickers": n,
           "fundhist": bool(hist), "analyst": bool(ana)}
    if errs:
        res["err"] = "; ".join(f"{k}: {v}" for k, v in errs.items())[:500]
    return res
