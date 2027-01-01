"""Hlavní běh: stáhne data, spočítá metriky, vygeneruje site/data/*.json + calendar.ics.

    python -m pipeline.build                 # vše
    python -m pipeline.build --fast          # bez zpráv a SEC (rychlý test)
    python -m pipeline.build --no-alerts

Každá část je izolovaná: když spadne jeden zdroj, zbytek se vygeneruje a ve
`summary.json -> sources` je vidět, co selhalo. Když selže víc než polovina cen,
skript skončí chybou a nic se nepřepíše (GitHub pošle e-mail o selhání workflow).
"""
from __future__ import annotations

import argparse
import os
import sys
import time

import pandas as pd

from . import alerts, events, fx, macro, metrics, news, prices, scope, sec
from .util import DATA, OUT, log, now_iso, read_json, safe_name, write_json, load_config, load_leveraged, load_listings, product_symbols, is_index, ORPHAN_GROUP

SEC_CACHE = DATA / "sec_cache.json"
SEC_V = 3     # zvýšit při změně výpočtu v sec.py -> výkazy se stáhnou znovu

# Rozšíření: moduly pipeline/x_<jmeno>.py. Každý může mít
#   run(ctx)  -> dict|None   po výpočtu řádků, před alerty (smí doplnit pole do ctx["rows"],
#                            zapisovat do ctx["out"]/ctx["data"], přidat klíče do ctx["extra"] → summary.json)
#   post(ctx, summary) -> dict|None   po zápisu summary.json
# Vrácený dict se uloží do summary["sources"][jmeno]; výjimka rozšíření nikdy neshodí build.
EXTENSIONS: list[str] = ["lookthrough", "dividends", "risk", "marketcal",
                         "secwarn", "fundhist", "czcorp", "czmacro", "smartalerts", "etfprofile", "heatmap",
                         "analyst", "newsbtc", "gold",
                         "cols_perf", "cols_fund", "cols_events",  # sloupce Přehledu – až po zdrojích, které čtou
                         "closes", "calendar"]  # calendar musí být poslední (sbírá ctx["cal_events"] ostatních)


def run_ext(phase: str, ctx: dict, *args) -> None:
    import importlib
    for name in EXTENSIONS:
        try:
            mod = importlib.import_module(f".x_{name}", __package__)
        except Exception as e:
            ctx["sources"][name] = {"ok": False, "err": f"import: {e}"}
            continue
        fn = getattr(mod, phase, None)
        if not fn:
            continue
        t = time.time()
        try:
            r = fn(ctx, *args) or {}
            r.setdefault("ok", True)
        except Exception as e:
            log(f"rozšíření {name}.{phase}: {e}")
            r = {"ok": False, "err": str(e)}
        r["sec"] = round(time.time() - t, 1)
        ctx["sources"][name if phase == "run" else f"{name}.{phase}"] = r


def fill_from_meta(m: dict, mt: dict) -> dict:
    """Doplní do SEC metrik počet akcií a dluh z Yahoo tam, kde je SEC nemá (víc tříd akcií, jiné štítky výkazů).

    Cizí firmy (ADR: TSMC, Novo Nordisk): SEC udává počet domácích akcií, cena je ale za ADR (TSMC: 1 ADR = 5
    akcií) -> vždy počet přepočtený Yahoo na obchodovaný papír, bez něj raději nic."""
    m = dict(m or {})
    if mt.get("country") not in (None, "", "United States") and mt.get("fin_ccy") not in (None, "USD"):
        m["shares"] = mt.get("shares")
    elif not m.get("shares") and mt.get("shares"):
        m["shares"] = mt["shares"]
    if m.get("total_debt") is None and mt.get("total_debt") is not None and mt.get("fin_ccy") == "USD":
        m["total_debt"], m["debt_src"] = mt["total_debt"], "Yahoo"
    return m


def sec_usable(f: dict | None, mt: dict) -> bool:
    """Dají se z výkazů SEC počítat poměry? Ne, když v nich chybí zisk i tržby (výkazy podle IFRS: Ferrari, TSMC)
    nebo když firma vykazuje v jiné měně než USD (ASML: jen roční výkaz v eurech) -> použije se Yahoo jako u evropských akcií."""
    m = (f or {}).get("metrics") or {}
    return mt.get("fin_ccy") in (None, "", "USD") and any(m.get(k) is not None for k in ("eps_diluted", "net_income", "revenue"))


def _ratios(f: dict, price: float) -> dict:
    """Valuační poměry z cachovaných SEC fundamentů a aktuální ceny."""
    m = dict(f.get("metrics") or {})
    sh = m.get("shares")
    eps = m.get("eps_diluted")
    if price:
        m["pe"] = price / eps if (eps or 0) > 0 else None
    if not (price and sh):
        return m
    mcap = price * sh
    if eps is None and (m.get("net_income") or 0) > 0:      # zisk na akcii SEC neudává jedním číslem (Berkshire: třídy A a B)
        m["pe"] = mcap / m["net_income"]
    debt, cash = m.get("total_debt"), m.get("cash_and_st_inv") or 0
    ev = None if debt is None else mcap + debt - cash      # neznámý dluh -> EV se nepočítá
    div = lambda a, b: (a / b) if (a is not None and b) else None
    m.update(price=price, market_cap=mcap, enterprise_value=ev,
             ps=div(mcap, m.get("revenue")), pb=div(mcap, m.get("equity")) if (m.get("equity") or 0) > 0 else None,
             ev_ebitda=div(ev, m.get("ebitda")) if (m.get("ebitda") or 0) > 0 else None,
             fcf_yield=div(m.get("fcf"), mcap))
    return m


# ---------------------------------------------------------------- pákové varianty
VARIANT_FIELDS = ("variant_of", "tracks", "leverage", "underlying_name", "index_name")
# typy, u kterých nemá smysl stahovat zprávy (titulky by byly šum)
NO_NEWS_TYPES = {"CURRENCY", "FUTURE"}


def underlyings(tick: list[dict]) -> set[str]:
    """Symboly podkladů z watchlistu (variant_of / tracks)."""
    return {t.get("variant_of") or t.get("tracks") for t in tick if t.get("variant_of") or t.get("tracks")}


def link_variants(rows: list[dict], tick: list[dict], meta: dict | None = None) -> None:
    """Doplní do řádků pole z watchlistu (variant_of, tracks, leverage, underlying_name) a vazby:
    firma → `variants: [{symbol, leverage, name}]` (z variant_of), index/ETF → `tracked_by: [...]`
    (z tracks). Seznamy jsou jen u řádků, které nějakou variantu mají; seřazeno od nejvyšší páky."""
    by = {r["symbol"]: r for r in rows}
    wl = {t["symbol"]: t for t in tick}
    for r in rows:
        t = wl.get(r["symbol"]) or {}
        for k in VARIANT_FIELDS:
            if t.get(k) not in (None, ""):
                r[k] = t[k]
        und = r.get("variant_of") or r.get("tracks")
        if und and not r.get("underlying_name"):
            r["underlying_name"] = ((wl.get(und) or {}).get("name") or (by.get(und) or {}).get("name")
                                    or ((meta or {}).get(und) or {}).get("name") or und)
    for r in rows:
        for fld, lst in (("variant_of", "variants"), ("tracks", "tracked_by")):
            u = by.get(r.get(fld))
            if u is not None and u is not r:
                u.setdefault(lst, []).append({"symbol": r["symbol"], "leverage": r.get("leverage"),
                                              "name": r.get("name")})
    for r in rows:
        for lst in ("variants", "tracked_by"):
            if r.get(lst):
                r[lst].sort(key=lambda v: (-abs(float(v["leverage"])) if isinstance(v.get("leverage"), (int, float))
                                           else 0, v["symbol"]))


def place_orphans(tick: list[dict], listings: dict[str, dict]) -> list[dict]:
    """Pákové produkty, jejichž podklad se nedá koupit na Xetře, v Londýně ani na NYSE, přeřadí i s podkladem do
    ORPHAN_GROUP a tu dá na konec seznamu; varianty zůstávají u podkladu. Produkt bez podkladu ve watchlistu
    tam jde sám. Podklad zatím chybějící v burzy.yml se bere jako koupitelný. Je-li podkladem index
    (^… nebo `index_name`), měna nebo kryptoměna, nikam se nepřesouvá: kupují se produkty na něj."""
    indexes = {t["symbol"] for t in tick if is_index(t["symbol"]) or t.get("index_name")
               or scope.sym_kind(t["symbol"]) in ("fx", "crypto")}
    have = {t["symbol"] for t in tick}
    move = set()
    for t in tick:
        und = t.get("variant_of")
        if und not in have:
            if und or t.get("leverage") not in (None, "", 1, 1.0):
                move.add(t["symbol"])
        elif und not in indexes and und in listings and not listings[und]["items"]:
            move.add(und)
    for t in tick:
        if t["symbol"] in move or t.get("variant_of") in move:
            t["group"] = ORPHAN_GROUP
    return sorted(tick, key=lambda t: t["group"] == ORPHAN_GROUP)


def build_leveraged(rows: list[dict], cat: dict[str, list[dict]] | None = None) -> dict:
    """site/data/x_paky.json: podklad → všechny násobené produkty z config/paky.yml; `symbol` mají ty, které web sleduje.
    Sledované produkty mimo paky.yml (jen Nasdaq) se připojí s prázdným `items`."""
    cat = load_leveraged() if cat is None else cat
    lev = {r["symbol"]: r for r in rows if r.get("variant_of") and r.get("leverage") not in (None, 1, 1.0)}
    out, seen = {}, set()
    for r in rows:
        if r.get("variant_of"):
            continue
        ps = []
        for p in cat.get(r["symbol"], []):
            s = next((s for s in product_symbols(p) if lev.get(s, {}).get("variant_of") == r["symbol"]), None)
            seen.add(s)
            ps.append({**p, "symbol": s})
        ps += [{"lev": v["leverage"], "name": v["name"], "isin": v.get("isin"), "note": None, "items": [], "symbol": s}
               for s, v in lev.items() if v["variant_of"] == r["symbol"] and s not in seen]
        ps.sort(key=lambda p: (p["lev"] < 0, abs(p["lev"])))
        out[r["symbol"]] = ps
    return {"underlyings": out}


VARIANT_KEYS = ("price", "chg_1d", "ret_1m", "ret_ytd", "ret_1y", "vol_1y", "mdd", "dd_from_ath", "last_date")


def _vm(m: dict | None, currency: str | None) -> dict | None:
    if not m:
        return None
    return {"currency": currency, **{k: m.get(k) for k in VARIANT_KEYS}}


def build_variants(rows: list[dict], load=None, stamp: str | None = None) -> dict:
    """site/data/x_variants.json: podklad → jeho pákové produkty s klíčovými metrikami a odhadem
    „rozpadu“ (decay) za 1 rok: skutečný výnos vs. páka × výnos podkladu (viz metrics.leverage_decay)."""
    load = load or prices.load
    by = {r["symbol"]: r for r in rows}
    out: dict[str, dict] = {}
    for r in rows:
        und = r.get("variant_of") or r.get("tracks")
        if not und:
            continue
        u = by.get(und)
        udf = load(und)
        e = out.get(und)
        if e is None:
            um, ucur = (u or {}).get("m"), (u or {}).get("currency")
            if u is None and udf is not None:          # podklad mimo watchlist – metriky dopočítat
                try:
                    um = metrics.compute(udf)
                except Exception as ex:
                    log(f"varianty {und}: {ex}")
            e = out[und] = {"symbol": und, "name": (u or {}).get("name") or r.get("underlying_name") or und,
                            "type": (u or {}).get("type"), "in_watchlist": u is not None,
                            "m": _vm(um, ucur), "variants": []}
        lev = r.get("leverage")
        try:
            lev = float(lev) if lev is not None else None
        except (TypeError, ValueError):
            lev = None
        dec = None
        vdf = load(r["symbol"])
        if lev and vdf is not None and udf is not None:
            try:
                dec = metrics.leverage_decay(vdf["adj_close"], udf["adj_close"], lev)
            except Exception as ex:
                log(f"decay {r['symbol']}: {ex}")
        if dec:
            vc = fx.to_czk_factor(r.get("currency"))[0] if r.get("currency") else None
            uc = fx.to_czk_factor((u or {}).get("currency"))[0] if (u or {}).get("currency") else None
            dec["fx_mismatch"] = bool(vc and uc and vc != uc)
        e["variants"].append({"symbol": r["symbol"], "name": r.get("name"), "leverage": r.get("leverage"),
                              "kind": "variant" if r.get("variant_of") else "tracks", "type": r.get("type"),
                              "m": _vm(r.get("m"), r.get("currency")), "decay": dec})
    for e in out.values():
        e["variants"].sort(key=lambda v: (-abs(v["leverage"]) if isinstance(v.get("leverage"), (int, float)) else 0,
                                          v["symbol"]))
    return {"generated_at": stamp or now_iso(), "src": "Yahoo (yfinance), vlastní výpočet",
            "note": "decay = skutečný výnos − páka × výnos podkladu za 1 rok; vol_drag = denně rebalancovaná "
                    "páka − naivní páka; tracking = skutečnost − denně rebalancovaná páka (poplatky, financování, "
                    "měna, zavírací časy). Jen informace, ne doporučení.",
            "underlyings": out}


def align_ytd(rows: list[dict], fxdf: pd.DataFrame, load=None) -> int:
    """Sloupec „od začátku roku“ drží ve všech řádcích stejný rok: ten, ve kterém už obchodovala většina akcií a fondů.

    Bez toho by se začátkem ledna míchalo (krypto a Evropa už nový rok, USA ještě starý). Řádky, které jsou o rok
    napřed, dostanou výnos za celý uplynulý rok; řádky pozadu prázdnou hodnotu. Vrací zvolený rok."""
    load = load or prices.load
    yr = lambda r: int(r["m"]["last_date"][:4])
    core = [yr(r) for r in rows if (r.get("type") or "").upper() in ("EQUITY", "ETF")] or [yr(r) for r in rows]
    if not core:
        return pd.Timestamp.now().year
    year = max(set(core), key=lambda y: (core.count(y), y))
    end, start = pd.Timestamp(year, 12, 31), pd.Timestamp(year - 1, 12, 31)
    for r in rows:
        if yr(r) == year:
            continue
        m = r["m"]
        m["ret_ytd"] = m["ret_ytd_czk"] = None
        df = load(r["symbol"]) if yr(r) > year else None
        if df is None:
            continue
        adj = df.loc[df.index <= end, "adj_close"]
        if len(adj) < 2:
            continue
        m["ret_ytd"] = metrics._ret_since(adj, start)
        try:
            if r.get("currency"):
                m["ret_ytd_czk"] = metrics._ret_since(adj * fx.series_czk(fxdf, r["currency"], adj.index), start)
        except KeyError:
            pass
    return year


def run_sec(symbols: list[str], meta: dict, max_age_h: float = 20) -> dict:
    cache = read_json(SEC_CACHE, {}) or {}
    now = pd.Timestamp.now(tz="UTC")
    for s in symbols:
        qt = (meta.get(s) or {}).get("quote_type", "")
        if "." in s or "-" in s and not s.startswith("BRK") or s[:1] == "^" or "=" in s \
                or (qt and qt.upper() != "EQUITY"):
            continue
        c = cache.get(s)
        if c and c.get("v") == SEC_V and (now - pd.Timestamp(c["updated"])).total_seconds() < max_age_h * 3600:
            continue
        try:
            cik = sec.ticker_to_cik(s)
            if not cik:
                continue
            sub = sec.submissions(cik)
            keep: list[str] = []
            entry = {"updated": now_iso(), "cik": cik, "v": SEC_V}
            try:
                entry["fundamentals"] = sec.fundamentals(s, None, sub)
            except Exception as e:
                log(f"SEC fundamenty {s}: {e}")
                keep.append("fundamentals")
            entry["filings"] = sec.filings(cik, sub)
            try:
                entry["insiders"] = sec.insiders(cik, sub)
            except Exception as e:
                log(f"SEC insideři {s}: {e}")
                keep.append("insiders")
            for k in keep:                       # částečný výpadek: poslední dobrá data zůstanou a zkusí se to hned příště
                entry["updated"] = "2000-01-01T00:00:00+00:00"
                if (c or {}).get(k):
                    entry[k] = c[k]
            cache[s] = entry
        except Exception as e:
            log(f"SEC {s}: {e}")
    write_json(SEC_CACHE, cache, compact=False)
    return cache


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", action="store_true", help="bez zpráv, SEC a kalendáře")
    ap.add_argument("--no-alerts", action="store_true")
    args = ap.parse_args(argv)
    t0 = time.time()
    cfg = load_config()
    st = cfg["settings"]
    listings = load_listings([t["symbol"] for t in cfg["tickers"]])   # kde titul koupit (config/burzy.yml)
    tick = cfg["tickers"] = place_orphans(cfg["tickers"], listings)
    syms = [t["symbol"] for t in tick]
    bench_sym = st.get("benchmark")
    years = int(st.get("history_years", 10))
    sources: dict[str, dict] = {}

    # 1) ceny ---------------------------------------------------------------
    all_syms = syms + ([bench_sym] if bench_sym and bench_sym not in syms else [])
    # podklady pákových produktů, které nejsou ve watchlistu (jen pro výpočet decay v x_variants.json)
    all_syms += sorted(u for u in underlyings(tick) if u not in all_syms)
    variant_syms = {t["symbol"] for t in tick if t.get("variant_of") and not scope.plain_on_index(t)}
    core_syms = [s for s in syms if s not in variant_syms]   # SEC/události/zprávy jen pro „skutečné“ tickery
    pstat = prices.update(all_syms, years=years)
    try:
        prices.repair_leveraged(tick)
    except Exception as e:
        log(f"oprava historie pákových produktů: {e}")
    failed = [s for s in syms if not pstat.get(s, {}).get("ok")]
    fb_used = {s: v["src"] for s, v in pstat.items() if v.get("src") not in (None, "yahoo")}
    sources["prices"] = {"ok": len(failed) == 0, "failed": failed,
                         "src": "Yahoo (yfinance)" + (" + záloha" if fb_used else ""), "fallback": fb_used,
                         "check": {s: v["check"] for s, v in pstat.items() if v.get("check")}}
    if len(failed) > len(syms) / 2:
        log(f"Selhalo {len(failed)}/{len(syms)} tickerů – končím bez zápisu.")
        return 2
    meta = prices.update_meta(all_syms)
    # měna/typ odhadnuté ze symbolu, kde Yahoo meta chybí (indexy ^, futures =F, kurzy =X, krypto -USD)
    meta = prices.with_guesses(meta, all_syms)

    # 2) kurzy ČNB ----------------------------------------------------------
    try:
        fxdf = fx.update(since_year=pd.Timestamp.now().year - years)
        sources["fx"] = {"ok": True, "src": "ČNB", "date": str(fxdf.index[-1].date())}
    except Exception as e:
        log(f"FX: {e}")
        fxdf = pd.read_csv(fx.FX_CSV, parse_dates=["date"], index_col="date")
        sources["fx"] = {"ok": False, "err": str(e)}

    # 3) volitelné zdroje ---------------------------------------------------
    sec_cache, ev_cache = {}, {}
    if not args.fast:
        if st.get("fundamentals", True) or st.get("insiders", True):
            try:
                sec_cache = run_sec(core_syms, meta)
                sources["sec"] = {"ok": True, "src": "SEC EDGAR"}
            except Exception as e:
                sources["sec"] = {"ok": False, "err": str(e)}
        try:
            ev_cache = events.update(core_syms, meta)
            sources["events"] = {"ok": True, "src": "Yahoo (yfinance)"}
        except Exception as e:
            sources["events"] = {"ok": False, "err": str(e)}
    else:
        sec_cache = read_json(SEC_CACHE, {}) or {}
        ev_cache = read_json(events.EVENTS, {}) or {}

    bench = prices.load(bench_sym)["adj_close"] if bench_sym and prices.load(bench_sym) is not None else None
    n_news = int(st.get("news_per_ticker", 8))

    # 4) per-ticker výstup --------------------------------------------------
    rows = []
    details: list[tuple[dict, dict]] = []      # (řádek, část detailu) – zapisuje se až po propojení variant
    (OUT / "t").mkdir(parents=True, exist_ok=True)
    for t in tick:
        s = t["symbol"]
        df = prices.load(s)
        if df is None:
            continue
        mt = meta.get(s, {})
        cur = mt.get("currency")
        qtype = (mt.get("quote_type") or "").upper() or None
        m = metrics.compute(df, bench if s != bench_sym else None)
        # přepočet do CZK (kurz ČNB); neznámá měna → raději nic než špatně (to_czk_factor(None) = CZK)
        try:
            if not cur:
                raise KeyError("neznámá měna kotace")
            k = fx.series_czk(fxdf, cur, df.index)
            czk = df["adj_close"] * k
            m["price_czk"] = float(df["close"].iloc[-1] * k.iloc[-1])
            m["ret_1y_czk"] = metrics._ret_since(czk, df.index[-1] - pd.DateOffset(years=1))
            m["ret_ytd_czk"] = metrics._ret_since(czk, pd.Timestamp(year=df.index[-1].year, month=1, day=1) - pd.Timedelta(days=1))
        except Exception as e:
            log(f"CZK {s}: {e}")
        name = t.get("name") or mt.get("name") or mt.get("short_name") or s
        secd = sec_cache.get(s, {})
        fund = None
        if secd.get("fundamentals") and not sec_usable(secd["fundamentals"], mt):
            secd = sec_cache[s] = {k: v for k, v in secd.items() if k != "fundamentals"}   # jen v paměti, cache na disku zůstává
        if secd.get("fundamentals"):        # platí i pro sloupce Přehledu (x_cols_fund čte ctx["sec"])
            secd["fundamentals"] = {**secd["fundamentals"],
                                    "metrics": fill_from_meta(secd["fundamentals"].get("metrics"), mt)}
        if secd.get("fundamentals"):
            fund = {"src": "SEC EDGAR (TTM)", "name": secd["fundamentals"].get("name"),
                    "industry": secd["fundamentals"].get("industry"),
                    "last_10x": secd["fundamentals"].get("last_10x"),
                    "m": _ratios(secd["fundamentals"], m["price"])}
        news_items = []
        if n_news and not args.fast and s in core_syms and qtype not in NO_NEWS_TYPES:
            try:
                news_items = news.fetch(s, t.get("name") or mt.get("short_name") or mt.get("name"), n_news)
            except Exception as e:
                log(f"news {s}: {e}")
        ev = ev_cache.get(s, {})
        divs = df[df["dividend"] > 0]["dividend"]
        splits = df[(df["split"] > 0) & (df["split"] != 1)]["split"]
        row = {"symbol": s, "name": name, "group": t.get("group"), "isin": t.get("isin"),
               "note": t.get("note"), "target_weight": t.get("target_weight"),
               "listings": listings.get(s),
               "currency": cur, "type": qtype, "exchange": mt.get("exchange"),
               "sector": mt.get("sector"), "m": m, "src": pstat.get(s, {}).get("src", "yahoo"), "warn": pstat.get(s, {}).get("warn", []),
               "events": {k: ev.get(k) for k in ("earnings", "ex_div", "div_pay") if ev.get(k)},
               "insider": {k: secd["insiders"][k] for k in ("buys", "sells", "buy_usd", "sell_usd")}
               if secd.get("insiders") else None,
               "pe": (fund or {}).get("m", {}).get("pe"),
               "targets": {k: t[k] for k in ("buy_below", "sell_above", "alert_pct_from_target")
                           if isinstance(t.get(k), (int, float))} or None}
        if mt.get("currency_guess"):
            row["currency_guess"] = True
            row["warn"] = [*row["warn"], f"měna {cur} odhadnuta ze symbolu (Yahoo meta chybí)"]
        elif not cur:
            row["warn"] = [*row["warn"], "neznámá měna kotace – bez přepočtu do CZK"]
        rows.append(row)
        detail = {"profile": {k: mt.get(k) for k in ("summary", "industry", "country", "website",
                                                             "fund_family", "category", "ter", "fund_aum", "fin_ccy")},
                  "ohlcv": metrics.ohlcv_compact(df),
                  "dividends": [[str(d.date()), float(v)] for d, v in divs.items()][-40:],
                  "splits": [[str(d.date()), float(v)] for d, v in splits.items()],
                  "fundamentals": fund, "filings": secd.get("filings"),
                  "insiders": secd.get("insiders"), "news": news_items,
                  "surprises": ev.get("surprises"), "events_full": ev}
        details.append((row, detail))
        # alerty potřebují i detail insiderů
        row["_ins"] = secd.get("insiders")

    ytd_year = align_ytd(rows, fxdf)

    # 4b) pákové varianty: pole z watchlistu, vazby firma ↔ varianta, detail, x_variants.json
    link_variants(rows, tick, meta)
    news_by = {r["symbol"]: d.get("news") for r, d in details}
    for row, detail in details:
        if row.get("variant_of") and not detail.get("news") and news_by.get(row["variant_of"]):
            detail["news"], detail["news_from"] = news_by[row["variant_of"]], row["variant_of"]
        write_json(OUT / "t" / f"{safe_name(row['symbol'])}.json",
                   {**{k: v for k, v in row.items() if not k.startswith("_")}, **detail})
    try:
        xv = build_variants(rows)
        write_json(OUT / "x_variants.json", xv)
        sources["variants"] = {"ok": True, "src": "Yahoo (yfinance)", "underlyings": len(xv["underlyings"])}
    except Exception as e:
        log(f"varianty: {e}")
        sources["variants"] = {"ok": False, "err": str(e)}

    write_json(OUT / "x_paky.json", build_leveraged(rows))      # úplný seznam násobených produktů (stránka „Násobené“)

    # benchmark mimo watchlist: jen graf pro porovnání
    if bench_sym and bench_sym not in syms and prices.load(bench_sym) is not None:
        write_json(OUT / "t" / f"{safe_name(bench_sym)}.json",
                   {"symbol": bench_sym, "ohlcv": metrics.ohlcv_compact(prices.load(bench_sym))})

    # 5) makro, kurzy, kalendář --------------------------------------------
    mac = []
    if cfg["macro"]:
        try:
            mac = macro.build(cfg["macro"])
            got = {x["symbol"] for x in mac}
            sources["macro"] = {"ok": bool(mac), "src": "Yahoo, FRED, US Treasury, New York Fed",
                                "failed": [i.get("name", i["symbol"]) for i in cfg["macro"] if i["symbol"] not in got]}
        except Exception as e:
            sources["macro"] = {"ok": False, "err": str(e)}
    used = sorted({fx.to_czk_factor(r["currency"])[0] for r in rows} - {"CZK"} | {"USD", "EUR"})
    fx_out = fxdf[[c for c in used if c in fxdf]].dropna(how="all")
    write_json(OUT / "fx.json", {"src": "ČNB", "t": [d.strftime("%Y-%m-%d") for d in fx_out.index],
                                 **{c: [None if pd.isna(v) else float(v) for v in fx_out[c]] for c in fx_out}})
    fx_now = {c: float(fxdf[c].dropna().iloc[-1]) for c in used if c in fxdf}
    stamp = now_iso()
    names = {r["symbol"]: r["name"] for r in rows}
    (OUT / "calendar.ics").write_text(events.to_ics({s: ev_cache.get(s, {}) for s in names}, names,
                                                    max((ev_cache.get(s, {}).get("updated", "2000-01-01T00:00:00")
                                                         for s in names), default=stamp)),
                                      encoding="utf-8", newline="")

    # 5b) rozšíření ---------------------------------------------------------
    gr = os.environ.get("GITHUB_REPOSITORY", "")
    site_url = os.environ.get("SITE_URL") or (
        f"https://{gr.split('/')[0].lower()}.github.io/{gr.split('/')[1]}/" if "/" in gr else None)
    ctx = {"cfg": cfg, "ytd_year": ytd_year, "settings": st, "tickers": tick, "rows": rows, "meta": meta, "fxdf": fxdf,
           "fx_now": fx_now, "sources": sources, "fast": args.fast, "out": OUT, "data": DATA,
           "site_url": site_url, "benchmark": bench_sym, "events": ev_cache, "sec": sec_cache,
           "macro": mac, "extra": {}, "now": stamp,
           # rozšíření sem přidávají aktuálně platná upozornění {stabilní_klíč: text}; pravidla viz alerts.load_rules()
           "alerts": {}}
    run_ext("run", ctx)

    # 6) alerty -------------------------------------------------------------
    fired = []
    if not args.no_alerts:
        try:
            for r in rows:
                r["insiders"] = r.get("_ins")
            fired = alerts.run(rows, site_url, extra=ctx["alerts"])
            sources["alerts"] = {"ok": True, "fired": len(fired)}
        except Exception as e:
            sources["alerts"] = {"ok": False, "err": str(e)}
    for r in rows:
        r.pop("_ins", None)
        r.pop("insiders", None)

    summary = {"generated_at": stamp, "base_currency": st.get("base_currency", "CZK"),
               "benchmark": bench_sym, "fx": fx_now, "fx_date": sources.get("fx", {}).get("date"),
               "tickers": rows, "macro": mac, "sources": sources, "alerts_fired": fired,
               "ytd_year": ytd_year, "repo": os.environ.get("GITHUB_REPOSITORY"), "quotes_worker": st.get("quotes_worker"),
               **ctx["extra"]}
    run_ext("post", ctx, summary)
    summary["build_seconds"] = round(time.time() - t0, 1)
    write_json(OUT / "summary.json", summary)
    log(f"hotovo za {time.time() - t0:.0f} s: {len(rows)} tickerů, makro {len(mac)}, alerty {len(fired)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
