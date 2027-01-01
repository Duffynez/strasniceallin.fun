"""Fundamenty pro akcie mimo SEC (Praha apod.), konsenzus analytiků a loga firem.

Zdroj fundamentů a konsenzu: yfinance (Ticker.info, analyst_price_targets, recommendations_summary,
eps_trend, eps_revisions, financials/balance_sheet jen jako záloha pro ROE). Yahoo – osobní,
nekomerční použití. Hodnoty procházejí kontrolou věrohodnosti (rozsahy, měna výkazů vs. měna
kotace, GBp = GBP × 0,01); co neprojde, se nezobrazí.

Loga: stažená při buildu do data/analyst/logos/ (commituje se) a zkopírovaná do site/data/logos/,
aby návštěvník webu nic nenačítal od třetích stran. Pořadí zdrojů: FMP image-stock (bez klíče,
„legacy“ endpoint), Google s2 favicon podle webu firmy z meta.json. Bez loga = nic.

Cache: data/analyst/cache.json (surová data + čas), obnova 1× týdně, loga 1× za 30 dní
(neúspěch se zkusí znovu po týdnu). Výstup: site/data/x_analyst.json + doplní řádkům `pe`
(když chybí) a `logo`. NENÍ to investiční doporučení.
"""
from __future__ import annotations

import shutil
import struct
import urllib.parse
from datetime import datetime, timezone

import pandas as pd

from . import scope
from .util import http_get, log, now_iso, read_json, safe_name, write_json

UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"}
DATA_DAYS = 7          # fundamenty + konsenzus
LOGO_DAYS = 30         # úspěšně stažené logo
LOGO_RETRY_DAYS = 7    # když logo nebylo k dispozici
MAX_FETCH = 15         # max. tickerů za jeden běh (rozložení zátěže na Yahoo)
TIME_CAP = 150         # s – strop pro yfinance za běh (~3–6 s/ticker); zbytek příště, nejstarší napřed
LOGO_MAX = 20          # max. nových log za běh
LOGO_TIME_CAP = 60     # s
SRC = "Yahoo Finance (yfinance)"

INFO_KEYS = ("currentPrice", "regularMarketPrice", "currency", "financialCurrency", "marketCap",
             "sharesOutstanding", "trailingPE", "forwardPE", "trailingEps", "forwardEps", "priceToBook",
             "bookValue", "dividendRate", "dividendYield", "trailingAnnualDividendRate",
             "trailingAnnualDividendYield", "payoutRatio", "returnOnEquity", "returnOnAssets",
             "industry", "sector", "numberOfAnalystOpinions", "recommendationMean", "recommendationKey",
             "targetMeanPrice", "targetMedianPrice", "targetHighPrice", "targetLowPrice",
             "mostRecentQuarter", "lastFiscalYearEnd", "quoteType", "website")


# ---------------- pomůcky ----------------
def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f or f in (float("inf"), float("-inf")) else f


def _rng(v, lo, hi):
    v = _num(v)
    return v if v is not None and lo <= v <= hi else None


def _age_days(iso: str | None, now: datetime) -> float:
    if not iso:
        return 1e9
    try:
        t = datetime.fromisoformat(iso)
    except ValueError:
        return 1e9
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return (now - t).total_seconds() / 86400


def _epoch_date(v) -> str | None:
    v = _num(v)
    if not v or v < 1e8:
        return None
    return datetime.fromtimestamp(v, tz=timezone.utc).strftime("%Y-%m-%d")


def czk_rate(cur: str | None, fx_now: dict) -> float | None:
    """CZK za 1 jednotku měny (GBp/GBX = GBP/100)."""
    if not cur:
        return None
    if cur == "CZK":
        return 1.0
    if cur in ("GBp", "GBX"):
        g = _num((fx_now or {}).get("GBP"))
        return g * 0.01 if g else None
    return _num((fx_now or {}).get(cur))


def ccy_factor(trade: str | None, fin: str | None, fx_now: dict) -> float | None:
    """Kolik jednotek měny kotace odpovídá 1 jednotce měny výkazů (None = neznámé)."""
    if not fin or not trade or fin == trade:
        return 1.0
    if {fin, trade} == {"GBP", "GBp"} or {fin, trade} == {"GBP", "GBX"}:
        return 100.0 if fin == "GBP" else 0.01
    a, b = czk_rate(fin, fx_now), czk_rate(trade, fx_now)
    return a / b if a and b else None


def is_bank(industry: str | None) -> bool:
    s = (industry or "").lower()
    return "bank" in s or "banks" in s


# ---------------- stažení (síť) ----------------
def _df_records(df) -> list[dict]:
    if df is None or not isinstance(df, pd.DataFrame) or df.empty:
        return []
    return [{k: (_num(v) if k != "period" else v) for k, v in r.items()} for r in df.reset_index().to_dict("records")]


def _df_index(df) -> dict:
    if df is None or not isinstance(df, pd.DataFrame) or df.empty:
        return {}
    return {str(i): {c: _num(v) for c, v in row.items()} for i, row in df.to_dict("index").items()}


def _latest(df, names) -> tuple[float | None, str | None]:
    if df is None or not isinstance(df, pd.DataFrame) or df.empty:
        return None, None
    for n in names:
        if n in df.index:
            s = df.loc[n].dropna()
            if len(s):
                col = s.index[0]
                return _num(s.iloc[0]), str(getattr(col, "date", lambda: col)())
    return None, None


def fetch_raw(sym: str) -> dict:
    """Surová data z yfinance jako JSON-serializovatelný dict (každá část samostatně odolná)."""
    import yfinance as yf
    t = yf.Ticker(sym)
    raw: dict = {}
    try:
        info = t.info or {}
        raw["info"] = {k: info.get(k) for k in INFO_KEYS if info.get(k) not in (None, "")}
    except Exception as e:
        raw["info_err"] = str(e)[:200]
    for key, fn in (("targets", lambda: dict(t.analyst_price_targets or {})),
                    ("rec", lambda: _df_records(t.recommendations_summary)),
                    ("eps_trend", lambda: _df_index(t.eps_trend)),
                    ("eps_rev", lambda: _df_index(t.eps_revisions))):
        try:
            v = fn()
            raw[key] = {k: _num(x) for k, x in v.items()} if key == "targets" else v
        except Exception as e:
            raw[key + "_err"] = str(e)[:200]
    if (raw.get("info") or {}).get("returnOnEquity") is None:   # záloha pro ROE z výkazů
        try:
            ni, fy = _latest(t.financials, ["Net Income Common Stockholders", "Net Income"])
            eq, _ = _latest(t.balance_sheet, ["Stockholders Equity", "Common Stock Equity"])
            raw["fin"] = {"net_income": ni, "equity": eq, "fy": fy}
        except Exception as e:
            raw["fin_err"] = str(e)[:200]
    return raw


# ---------------- zpracování (bez sítě) ----------------
def forward_pe(raw: dict, price: float | None) -> dict:
    """Forward P/E z Yahoo (cena / odhad EPS na příští fiskální rok), přepočtené na dnešní cenu.

    Odhad EPS se bere zpětně z Yahoo P/E a ceny ve stejném okamžiku, takže je vždy v měně kotace
    (forwardEps i eps_trend bývají u ADR a londýnských titulů v jiné měně).
    → {"pe": x} | {"state": "loss"} (čeká se ztráta) | {"state": "high"} (> 300) | {} (zdroj ho nemá)
    """
    i = raw.get("info") or {}
    f, eps = _num(i.get("forwardPE")), _num(i.get("forwardEps"))
    if (f is not None and f < 0) or (eps is not None and eps < 0):
        return {"state": "loss"}
    if not f:
        return {}
    then, now = _num(i.get("currentPrice")) or _num(i.get("regularMarketPrice")), _num(price)
    if then and now and 0.5 < now / then < 2:     # větší skok = nejspíš split → Yahoo hodnota beze změny
        f *= now / then
    if f > 300:
        return {"state": "high"}
    return {"pe": f} if f >= 0.5 else {}


def fundamentals(raw: dict, price: float | None, trade_ccy: str | None, fx_now: dict) -> dict | None:
    """Ukazatele s kontrolou věrohodnosti. price = poslední cena z našich dat (měna kotace)."""
    i = raw.get("info") or {}
    if not i:
        return None
    price = _num(price) or _num(i.get("currentPrice")) or _num(i.get("regularMarketPrice"))
    trade = trade_ccy or i.get("currency")
    fin = i.get("financialCurrency") or trade
    fac = ccy_factor(trade, fin, fx_now)
    notes = []
    if fac is None:
        notes.append(f"výkazy v {fin}, kotace v {trade}: bez kurzu nelze ověřit")

    # P/E: Yahoo, nebo vlastní výpočet cena / (EPS × kurz)
    eps = _num(i.get("trailingEps"))
    own_pe = price / (eps * fac) if price and eps and eps > 0 and fac else None
    pe = _rng(i.get("trailingPE"), 0.5, 300)
    if pe and own_pe and not (0.67 < pe / own_pe < 1.5):
        # Yahoo P/E nesedí s EPS přepočteným kurzem → zkusit, zda EPS už není v měně kotace
        raw_pe = price / eps if price and eps and eps > 0 else None
        if not (raw_pe and 0.8 < pe / raw_pe < 1.25):
            pe = _rng(own_pe, 0.5, 300)
            notes.append("P/E přepočteno z EPS (Yahoo hodnota nesouhlasila)")
    pe = pe or _rng(own_pe, 0.5, 300)
    loss = eps is not None and eps < 0

    # P/B
    pb = _rng(i.get("priceToBook"), 0.01, 100)
    bv = _num(i.get("bookValue"))
    own_pb = price / (bv * fac) if price and bv and bv > 0 and fac else None
    if pb and own_pb and not (0.5 < pb / own_pb < 2):
        pb = _rng(own_pb, 0.01, 100)
        notes.append("P/B přepočteno z účetní hodnoty (Yahoo hodnota nesouhlasila s měnou)")
    pb = pb or _rng(own_pb, 0.01, 100)

    # dividendový výnos: roční dividenda / cena; záloha trailing yield (podíl) a dividendYield (yfinance ≥0.2.5 v %)
    dy = None
    rate = _num(i.get("dividendRate")) or _num(i.get("trailingAnnualDividendRate"))
    if rate is not None and trade in ("GBp", "GBX"):
        rate *= 100                       # dividenda je v librách, cena v pencích
    if rate is not None and price:
        dy = _rng(rate / price, 0, 0.25)
    if dy is None:
        dy = _rng(i.get("trailingAnnualDividendYield"), 0, 0.25)
    if dy is None and _num(i.get("dividendYield")) is not None:
        dy = _rng(_num(i.get("dividendYield")) / 100, 0, 0.25)

    roe = _rng(i.get("returnOnEquity"), -2, 3)
    roe_src = "Yahoo (TTM)" if roe is not None else None
    f = raw.get("fin") or {}
    if roe is None and _num(f.get("net_income")) and _num(f.get("equity")) and f["equity"] > 0:
        roe = _rng(f["net_income"] / f["equity"], -2, 3)
        roe_src = f"výkaz FY {str(f.get('fy') or '?')[:4]}" if roe is not None else None

    payout = _rng(i.get("payoutRatio"), 0.001, 3)

    # tržní kapitalizace v měně kotace (GBp → GBP), kontrola proti cena × počet akcií
    mcap, mcap_ccy = _num(i.get("marketCap")), ("GBP" if trade in ("GBp", "GBX") else trade)
    sh = _num(i.get("sharesOutstanding"))
    calc = price * sh * (0.01 if trade in ("GBp", "GBX") else 1) if price and sh else None
    if calc and (not mcap or not (0.5 < mcap / calc < 2)):
        mcap = calc
    if mcap is not None and mcap <= 0:
        mcap = None

    if fac is None:          # účetní hodnota v neověřitelné měně nebo na domácí akcii místo ADR (TSMC: P/B 67) -> raději nic
        pb = None
    out = {"pe": pe, "pe_fwd": forward_pe(raw, price).get("pe"), "loss": loss or None, "pb": pb,
           "div_yield": dy, "roe": roe, "roe_src": roe_src, "payout": payout,
           "mcap": mcap, "mcap_ccy": mcap_ccy, "fin_ccy": fin,
           "asof": _epoch_date(i.get("mostRecentQuarter")) or _epoch_date(i.get("lastFiscalYearEnd")),
           "bank": is_bank(i.get("industry")) or None, "notes": notes or None}
    if all(out[k] is None for k in ("pe", "pb", "div_yield", "roe", "mcap")):
        return None
    return {k: v for k, v in out.items() if v is not None}


def _pct_chg(new, old):
    new, old = _num(new), _num(old)
    if new is None or not old or abs(old) < 1e-9:
        return None
    return (new - old) / abs(old)


def consensus(raw: dict, price: float | None) -> dict | None:
    """Cílová cena 12M, počty doporučení a revize odhadu EPS za 90 dní."""
    i = raw.get("info") or {}
    price = _num(price) or _num(i.get("currentPrice")) or _num(i.get("regularMarketPrice"))
    out: dict = {}

    tg = raw.get("targets") or {}
    mean = _num(tg.get("mean")) or _num(i.get("targetMeanPrice"))
    lo = _num(tg.get("low")) or _num(i.get("targetLowPrice"))
    hi = _num(tg.get("high")) or _num(i.get("targetHighPrice"))
    med = _num(tg.get("median")) or _num(i.get("targetMedianPrice"))
    if mean and price and 0.3 < mean / price < 3 and (lo is None or hi is None or lo <= mean <= hi):
        out["target"] = {"mean": mean, "median": med, "low": lo, "high": hi, "upside": mean / price - 1}

    rec = raw.get("rec") or []
    cur = next((r for r in rec if r.get("period") == "0m"), rec[0] if rec else None)
    if cur:
        c = lambda k: int(_num(cur.get(k)) or 0)
        buy, hold, sell = c("strongBuy") + c("buy"), c("hold"), c("sell") + c("strongSell")
        if buy + hold + sell > 0:
            out["rec"] = {"buy": buy, "hold": hold, "sell": sell, "n": buy + hold + sell}
            prev = next((r for r in rec if r.get("period") == "-3m"), None)
            if prev:
                pc = lambda k: int(_num(prev.get(k)) or 0)
                pb_, ph, ps = pc("strongBuy") + pc("buy"), pc("hold"), pc("sell") + pc("strongSell")
                if pb_ + ph + ps:
                    out["rec"]["prev3m"] = {"buy": pb_, "hold": ph, "sell": ps}
    n = _num(i.get("numberOfAnalystOpinions"))
    if n:
        out["n_analysts"] = int(n)

    tr, rv = raw.get("eps_trend") or {}, raw.get("eps_rev") or {}
    for per, lbl in (("+1y", "příští fiskální rok"), ("0y", "letošní fiskální rok")):
        row = tr.get(per) or {}
        ch = _pct_chg(row.get("current"), row.get("90daysAgo"))
        if ch is not None and abs(ch) < 2:     # >200 % = podezřelé (změna měny/fiskálního roku)
            r = rv.get(per) or {}
            out["eps"] = {"period": per, "label": lbl, "current": _num(row.get("current")),
                          "d90": _num(row.get("90daysAgo")), "chg_90d": ch,
                          "chg_30d": _pct_chg(row.get("current"), row.get("30daysAgo")),
                          "up30": _num(r.get("upLast30days")), "down30": _num(r.get("downLast30days"))}
            break
    return out or None


# ---------------- loga ----------------
def png_size(b: bytes) -> tuple[int, int] | None:
    if len(b) >= 24 and b[:8] == b"\x89PNG\r\n\x1a\n" and b[12:16] == b"IHDR":
        return struct.unpack(">II", b[16:24])
    return None


def valid_logo(b: bytes | None) -> bool:
    """Skutečný PNG obrázek aspoň 32×32 px (Google vrací pro neznámou doménu výchozí 16px glóbus)."""
    if not b or len(b) < 200 or len(b) > 500_000:
        return False
    sz = png_size(b)
    return bool(sz and sz[0] >= 32 and sz[1] >= 32)


def logo_urls(sym: str, website: str | None) -> list[tuple[str, str]]:
    urls = [("FMP", f"https://financialmodelingprep.com/image-stock/{urllib.parse.quote(sym)}.png")]
    base = sym.split(".")[0]
    if base != sym:
        urls.append(("FMP", f"https://financialmodelingprep.com/image-stock/{urllib.parse.quote(base)}.png"))
    host = urllib.parse.urlparse(website or "").hostname
    if host:
        host = host.removeprefix("www.")
        urls.append(("Google favicon", f"https://www.google.com/s2/favicons?domain={host}&sz=64"))
    return urls


def fetch_logo(sym: str, website: str | None, get=http_get) -> tuple[bytes, str] | None:
    for src, url in logo_urls(sym, website):
        try:
            b = get(url, headers=UA, timeout=15, retries=1)
        except Exception:
            continue
        if valid_logo(b):
            return b, src
    return None


# ---------------- hlavní běh ----------------
def _alerts(ctx, res: dict) -> None:
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "eps_revision")
    except Exception:
        r = None
    if not r:
        return
    thr = float(r.get("pct", 10)) / 100
    for sym, x in res.items():
        e = ((x.get("cons") or {}).get("eps") or {})
        ch = e.get("chg_90d")
        if ch is None or abs(ch) < thr or (r.get("symbol") and r["symbol"] != sym):
            continue
        d = "up" if ch > 0 else "down"
        ctx.setdefault("alerts", {})[f"eps_revision:{sym}:{e['period']}:{d}"] = (
            f"{sym}: analytici za 90 dní {'zvýšili' if ch > 0 else 'snížili'} odhad EPS ({e['label']}) "
            f"o {abs(ch) * 100:.0f} % ({e['d90']:.2f} → {e['current']:.2f})")


def run(ctx) -> dict:
    data_dir = ctx["data"] / "analyst"
    logo_dir = data_dir / "logos"
    cache_p = data_dir / "cache.json"
    cache = read_json(cache_p, {}) or {}
    now = datetime.now(timezone.utc)
    fast = ctx.get("fast")
    meta, fx_now, sec = ctx.get("meta") or {}, ctx.get("fx_now") or {}, ctx.get("sec") or {}
    cfg = {t.get("symbol"): t for t in ctx.get("tickers") or []}
    # jen akcie; páková varianta (variant_of) ukazuje konsenzus své firmy
    rows = [r for r in ctx.get("rows", [])
            if scope.wants_analyst(r["symbol"], cfg.get(r["symbol"]), meta.get(r["symbol"]), r.get("type") or "")]
    failed, n_fetch, n_logo = [], 0, 0

    # 1) obnova surových dat (nejstarší napřed, max. MAX_FETCH)
    if not fast:
        stale = sorted((r["symbol"] for r in rows
                        if _age_days((cache.get(r["symbol"]) or {}).get("updated"), now) >= DATA_DAYS),
                       key=lambda s: (cache.get(s) or {}).get("updated") or "")
        budget = scope.Budget(seconds=TIME_CAP, count=MAX_FETCH)
        for s in stale:
            if not budget.take():
                break
            try:
                raw = fetch_raw(s)
                if not raw.get("info") and not raw.get("targets"):
                    raise RuntimeError(raw.get("info_err") or "prázdná odpověď")
                cache[s] = {**(cache.get(s) or {}), "raw": raw, "updated": now_iso()}
                n_fetch += 1
            except Exception as e:
                failed.append(s)
                log(f"analyst {s}: {e}")

    # 2) loga (týdně/měsíčně, i pro ETF ne – jen akcie)
    if not fast:
        lbudget = scope.Budget(seconds=LOGO_TIME_CAP, count=LOGO_MAX)
        for r in rows:
            s = r["symbol"]
            lg = (cache.get(s) or {}).get("logo") or {}
            age = _age_days(lg.get("updated"), now)
            if age < (LOGO_DAYS if lg.get("file") else LOGO_RETRY_DAYS):
                continue
            if not lbudget.take():
                break
            site = (meta.get(s) or {}).get("website") or ((cache.get(s) or {}).get("raw") or {}).get("info", {}).get("website")
            got = fetch_logo(s, site)
            ent = {"updated": now_iso()}
            if got:
                fn = f"{safe_name(s)}.png"
                logo_dir.mkdir(parents=True, exist_ok=True)
                (logo_dir / fn).write_bytes(got[0])
                ent.update(file=fn, src=got[1])
                n_logo += 1
            elif lg.get("file") and (logo_dir / lg["file"]).exists():
                ent.update(file=lg["file"], src=lg.get("src"))   # staré logo ponecháme
            cache.setdefault(s, {})["logo"] = ent

    if not fast:
        data_dir.mkdir(parents=True, exist_ok=True)
        write_json(cache_p, cache, compact=False)

    # 3) výstup pro web
    out_logos = ctx["out"] / "logos"
    res = {}
    for r in rows:
        s = r["symbol"]
        c = cache.get(s) or {}
        raw = c.get("raw") or {}
        price = (r.get("m") or {}).get("price")
        x: dict = {"updated": c.get("updated")}
        has_sec = bool((sec.get(s) or {}).get("fundamentals"))
        if raw and not has_sec:
            f = fundamentals(raw, price, r.get("currency"), fx_now)
            if f:
                x["fund"] = f
                if not r.get("pe") and f.get("pe"):
                    r["pe"] = f["pe"]          # sloupec P/E v přehledu i pro akcie bez SEC
        if raw:
            # forward P/E pro všechny akcie (i ty s fundamenty ze SEC – ty odhady nemají)
            fwd = forward_pe(raw, price)
            fin = (raw.get("info") or {}).get("financialCurrency")
            if fwd or fin:
                x["fwd"] = {**fwd, **({"fin_ccy": fin} if fin else {})}
            cons = consensus(raw, price)
            if cons:
                x["cons"] = cons
        lf = (c.get("logo") or {}).get("file")
        if lf and (logo_dir / lf).exists():
            out_logos.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(logo_dir / lf, out_logos / lf)
            x["logo"] = f"data/logos/{lf}"
            r["logo"] = x["logo"]
        if len(x) > 1 or x.get("logo"):
            res[s] = x
    write_json(ctx["out"] / "x_analyst.json", {"generated": now_iso(), "src": SRC, "tickers": res})
    _alerts(ctx, res)
    return {"ok": not failed or len(failed) < max(1, n_fetch + len(failed)),
            "src": f"{SRC}; loga FMP/Google favicon (staženo {n_logo})",
            "fetched": n_fetch, "failed": failed or None, "tickers": len(res)}
