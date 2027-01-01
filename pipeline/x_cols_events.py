"""Volitelné sloupce přehledu – dividendy, události a zprávy, ETF, ostatní (rozšíření `cols_events`).

Nic nestahuje: jen přečte výstupy ostatních rozšíření ze site/data (x_dividends, x_czcorp, x_secwarn,
x_newsbtc, x_etfprofile, x_lookthrough, x_fundhist), ctx["meta"] (Yahoo profil), ctx["events"]
(výsledky/EPS překvapení) a archiv zpráv data/news_archive a výsledek dá do řádku tickeru:
    row["c"][<klíč>] = hodnota      → summary.json → tickers[].c
Web (site/ext/cols_events.js) z toho registruje sloupce přes INV.addColumn.

POŘADÍ: musí běžet AŽ PO dividends, secwarn, fundhist, czcorp, etfprofile, lookthrough a newsbtc
(čte jejich čerstvě zapsané soubory) – v EXTENSIONS těsně před "calendar".
Dny do události počítá až prohlížeč (data mohou být den stará).
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from .util import log, read_json


def _r(x, sig: int = 5):
    """Zaokrouhlí na `sig` platných míst; nečísla/NaN → None."""
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return None
    if x != x or math.isinf(x):
        return None
    if x == 0:
        return 0
    r = round(float(x), sig - 1 - int(math.floor(math.log10(abs(x)))))
    return int(r) if abs(r) >= 1e15 else r


def _today(ctx: dict) -> date:
    try:
        return datetime.fromisoformat(str(ctx.get("now")).replace("Z", "+00:00")).date()
    except Exception:
        return datetime.now(timezone.utc).date()


def _d(x) -> dict:
    return x if isinstance(x, dict) else {}


def _sub(src: dict, part: str, s: str) -> dict | None:
    v = _d(src.get(part)).get(s)
    return v if isinstance(v, dict) else None


def _put(c: dict, k: str, v) -> None:
    if v is None or (isinstance(v, (str, list)) and not len(v)):
        return
    c[k] = _r(v) if isinstance(v, float) else v


# ---------------------------------------------------------------- dílčí části
def div_part(row: dict, d: dict | None, cz: dict | None, today: str) -> dict:
    """Dividendy: výnos, DPS, růst, frekvence, roky bez snížení, srážková daň, příští ex/výplata."""
    c: dict = {}
    m = row.get("m") or {}
    d = d or {}
    ttm = m.get("div_ttm") if (m.get("div_ttm") or 0) > 0 else d.get("ttm")
    _put(c, "dv_ttm", ttm)
    _put(c, "dv_yld", m.get("div_yield_ttm") if m.get("div_yield_ttm") is not None else d.get("yld"))
    _put(c, "dv_fwd", d.get("fwd"))
    _put(c, "dv_fwd_yld", d.get("fwd_yld"))
    _put(c, "dv_g1", d.get("g1"))
    _put(c, "dv_g5", d.get("g5"))
    if d.get("status") == "ok":
        _put(c, "dv_freq", d.get("freq"))
        _put(c, "dv_streak", d.get("streak"))
    _put(c, "dv_freq_l", d.get("freq_label"))
    _put(c, "dv_wht", d.get("wht"))
    _put(c, "dv_cur", d.get("cur"))
    _put(c, "dv_conf", d.get("conf"))
    # příští ex-date / výplata: potvrzené termíny (row.events, items s ex_k) > návrh BCPP (czcorp) > odhad
    cands = []   # (ex, pay, amt, potvrzeno)
    for it in d.get("items") or []:
        if it.get("ex") and it["ex"] >= today and not it.get("past"):
            cands.append((it["ex"], it.get("pay"), it.get("amt"), bool(it.get("ex_k"))))
    ev = row.get("events") or {}
    if ev.get("ex_div") and ev["ex_div"] >= today:
        cands.append((ev["ex_div"], None, None, True))
    prop = (cz or {}).get("proposed_dividend") or {}
    if prop.get("ex") and prop["ex"] >= today:
        cands.append((prop["ex"], prop.get("pay"), prop.get("dps"), True))
    if cands:
        known = [x for x in cands if x[3]]
        ex, pay, amt, k = min(known or cands, key=lambda x: x[0])
        if amt is None:   # částka ke stejnému ex z jiného zdroje
            amt = next((x[2] for x in cands if x[0] == ex and x[2] is not None), None)
        _put(c, "dv_ex", ex)
        c["dv_ex_k"] = k
        _put(c, "dv_next_amt", amt)
    # příští výplata: nejbližší potvrzená; bez ní odhad (u zvoleného ex nebo nejbližší odhadnutá)
    known_pay = [it["pay"] for it in d.get("items") or [] if it.get("pay_k") and (it.get("pay") or "") >= today]
    known_pay += [x for x in (ev.get("div_pay"), prop.get("pay")) if x and x >= today]
    est_pay = [it["pay"] for it in d.get("items") or [] if not it.get("pay_k") and (it.get("pay") or "") >= today]
    if known_pay:
        c["dv_pay"], c["dv_pay_k"] = min(known_pay), True
    elif cands and pay:
        c["dv_pay"], c["dv_pay_k"] = pay, False
    elif est_pay:
        c["dv_pay"], c["dv_pay_k"] = min(est_pay), False
    # navržená dividenda (pražské akcie, x_czcorp)
    if prop.get("dps") is not None:
        _put(c, "cz_dps", prop.get("dps"))
        _put(c, "cz_dps_cur", prop.get("currency"))
        _put(c, "cz_dps_st", prop.get("status"))
        _put(c, "cz_dps_d", prop.get("date"))
        px = m.get("price")
        if px and (prop.get("currency") or row.get("currency")) == row.get("currency"):
            _put(c, "cz_dps_yld", prop["dps"] / px)
    return c


def eps_part(ev: dict | None) -> dict:
    """Poslední EPS překvapení (Yahoo přes ctx["events"]) a odhad EPS příštích výsledků."""
    c: dict = {}
    ev = ev or {}
    su = [s for s in ev.get("surprises") or [] if s.get("date") and s.get("surprise_pct") is not None]
    if su:
        last = max(su, key=lambda s: s["date"])
        _put(c, "eps_sur", last["surprise_pct"] / 100)
        _put(c, "eps_sur_d", last["date"])
        su4 = sorted(su, key=lambda s: s["date"], reverse=True)[:4]
        beats = sum(1 for s in su4 if s["surprise_pct"] > 0)
        c["eps_beats"] = f"{beats}/{len(su4)}"
    _put(c, "eps_est", ev.get("eps_est"))
    return c


def sec_part(w: dict | None, today: str) -> dict:
    """Varovné SEC podání: počet za 12 měsíců (sev>0) a za 30 dní, nejvyšší závažnost."""
    if not w:
        return {}
    cut = (date.fromisoformat(today) - timedelta(days=365)).isoformat()
    ws = [x for x in w.get("warnings") or [] if (x.get("sev") or 0) > 0 and (x.get("date") or "") >= cut]
    c = {"sec_n12": len(ws), "sec_n30": int(w.get("recent") or 0)}
    if ws:
        c["sec_last"] = max(x["date"] for x in ws)
        c["sec_max"] = max(x["sev"] for x in ws)
    return c


def news_part(n: dict | None, items: list[dict] | None, now: datetime) -> dict:
    """Zprávy: počet za 7 dní (z archivu), za 30 dní, nejvyšší skóre, pozornost médií."""
    c: dict = {}
    if items:
        hi = (now + timedelta(hours=1)).isoformat()
        cnt = lambda days: sum(1 for x in items
                               if (now - timedelta(days=days)).isoformat() <= (x.get("published") or "") <= hi)
        c["nw_7"], c["nw_30"] = cnt(7), cnt(30)
    if n:
        if "nw_30" not in c:
            _put(c, "nw_30", n.get("n30"))
        top = [x.get("score") for x in n.get("top") or [] if isinstance(x.get("score"), (int, float))]
        if top:
            _put(c, "nw_top", max(top))
        _put(c, "nw_cov48", n.get("cov48"))
        if n.get("hot"):
            c["nw_hot"] = True
    return c


def etf_part(p: dict | None, lt_idx: dict | None, lt_file: dict | None) -> dict:
    """ETF: TER (jako podíl), AUM, Acc/Dist, domicil, replikace, počet pozic, váha top 10."""
    c: dict = {}
    if p:
        if isinstance(p.get("ter"), (int, float)):
            c["etf_ter"] = _r(p["ter"] / 100)
        _put(c, "etf_aum", p.get("aum"))
        _put(c, "etf_aum_ccy", p.get("aum_ccy"))
        _put(c, "etf_dist", p.get("dist"))
        _put(c, "etf_dom", p.get("domicile"))
        _put(c, "etf_rep", p.get("replication"))
        _put(c, "etf_fam", p.get("family"))
    if lt_idx:
        _put(c, "lt_n", lt_idx.get("n"))
        _put(c, "lt_asof", lt_idx.get("as_of"))
    if lt_file:
        ws = sorted((h.get("weight") for h in lt_file.get("holdings") or []
                     if isinstance(h.get("weight"), (int, float))), reverse=True)
        if len(ws) >= 10:
            _put(c, "lt_top10", sum(ws[:10]) / 100)
        if not c.get("lt_n") and ws:
            _put(c, "lt_n", lt_file.get("n") or len(ws))
    return c


def f13_part(fh: dict | None) -> dict:
    if not fh:
        return {}
    fs = [f for f in fh.get("funds") or [] if (f.get("shares") or 0) > 0]
    return {"f13_n": len(fs)} if fh.get("funds") is not None else {}


def meta_part(mt: dict | None) -> dict:
    c: dict = {}
    mt = mt or {}
    _put(c, "o_industry", mt.get("industry"))
    _put(c, "o_country", mt.get("country"))
    return c


# ---------------------------------------------------------------- run
def run(ctx: dict) -> dict:
    out = Path(ctx["out"])
    rows = ctx.get("rows") or []
    today_d = _today(ctx)
    today = today_d.isoformat()
    try:
        now = datetime.fromisoformat(str(ctx.get("now")).replace("Z", "+00:00"))
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
    except Exception:
        now = datetime.now(timezone.utc)
    src = {k: _d(read_json(out / f"x_{k}.json", {}))
           for k in ("dividends", "czcorp", "secwarn", "newsbtc", "etfprofile", "fundhist")}
    lt_idx = _d(_d(read_json(out / "x_lookthrough" / "_index.json", {})).get("funds"))
    meta = ctx.get("meta") or {}
    evs = ctx.get("events") or {}
    news_base = Path(ctx.get("data") or ".") / "news_archive"
    try:
        from . import news as news_mod
    except Exception:   # pragma: no cover
        news_mod = None

    def _archive(s: str):
        if not news_mod or not news_base.exists():
            return None
        try:
            return news_mod.load_archive(s, news_base)
        except Exception:
            return None

    n_cols, errs = 0, []
    for row in rows:
        s = row.get("symbol")
        if not s:
            continue
        c = row.setdefault("c", {})
        li = lt_idx.get(s) if isinstance(lt_idx.get(s), dict) else None
        parts = [
            ("div", lambda: div_part(row, _sub(src["dividends"], "tickers", s), _sub(src["czcorp"], "tickers", s), today)),
            ("eps", lambda: eps_part(evs.get(s))),
            ("sec", lambda: sec_part(_sub(src["secwarn"], "tickers", s), today)),
            ("news", lambda: news_part(_sub(src["newsbtc"], "news", s), _archive(s), now)),
            ("etf", lambda: etf_part(_sub(src["etfprofile"], "funds", s), li,
                                     _d(read_json(out / "x_lookthrough" / li["file"], None)) if li and li.get("file") else None)),
            ("f13", lambda: f13_part(_sub(src["fundhist"], "tickers", s))),
            ("meta", lambda: meta_part(meta.get(s))),
        ]
        for name, fn in parts:   # každá část zvlášť – chyba jednoho zdroje nezahodí ostatní
            try:
                c.update(fn())
            except Exception as e:
                errs.append(f"{s} {name}: {e}")
        n_cols += len(c)
    for e in errs[:5]:
        log(f"cols_events: {e}")
    missing = [k for k, v in src.items() if not v]
    return {"ok": len(errs) < max(1, len(rows)), "tickers": len(rows), "values": n_cols,
            **({"missing": missing} if missing else {}), **({"err": "; ".join(errs[:3])} if errs else {})}
