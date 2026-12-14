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

from . import alerts, events, fx, macro, metrics, news, prices, sec
from .util import DATA, OUT, log, now_iso, read_json, safe_name, write_json, load_config

SEC_CACHE = DATA / "sec_cache.json"

# Rozšíření: moduly pipeline/x_<jmeno>.py. Každý může mít
#   run(ctx)  -> dict|None   po výpočtu řádků, před alerty (smí doplnit pole do ctx["rows"],
#                            zapisovat do ctx["out"]/ctx["data"], přidat klíče do ctx["extra"] → summary.json)
#   post(ctx, summary) -> dict|None   po zápisu summary.json (např. týdenní report)
# Vrácený dict se uloží do summary["sources"][jmeno]; výjimka rozšíření nikdy neshodí build.
EXTENSIONS: list[str] = ["lookthrough", "dividends", "tax", "risk", "marketcal",
                         "secwarn", "fundhist", "czcorp", "czmacro", "smartalerts", "etfprofile", "heatmap",
                         "analyst", "newsbtc", "gold", "weekly",
                         "cols_perf", "cols_fund", "cols_events",  # sloupce Přehledu – až po zdrojích, které čtou
                         "calendar"]  # calendar musí být poslední (sbírá ctx["cal_events"] ostatních)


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


def _ratios(f: dict, price: float) -> dict:
    """Valuační poměry z cachovaných SEC fundamentů a aktuální ceny."""
    m = dict(f.get("metrics") or {})
    sh = m.get("shares")
    if not (price and sh):
        return m
    mcap = price * sh
    debt, cash = m.get("total_debt") or 0, m.get("cash_and_st_inv") or 0
    ev = mcap + debt - cash
    div = lambda a, b: (a / b) if (a is not None and b) else None
    m.update(price=price, market_cap=mcap, enterprise_value=ev,
             pe=div(price, m.get("eps_diluted")) if (m.get("eps_diluted") or 0) > 0 else None,
             ps=div(mcap, m.get("revenue")), pb=div(mcap, m.get("equity")) if (m.get("equity") or 0) > 0 else None,
             ev_ebitda=div(ev, m.get("ebitda")) if (m.get("ebitda") or 0) > 0 else None,
             fcf_yield=div(m.get("fcf"), mcap))
    return m


def run_sec(symbols: list[str], meta: dict, max_age_h: float = 20) -> dict:
    cache = read_json(SEC_CACHE, {}) or {}
    now = pd.Timestamp.now(tz="UTC")
    for s in symbols:
        qt = (meta.get(s) or {}).get("quote_type", "")
        if "." in s or "-" in s and not s.startswith("BRK") or (qt and qt.upper() != "EQUITY"):
            continue
        c = cache.get(s)
        if c and (now - pd.Timestamp(c["updated"])).total_seconds() < max_age_h * 3600:
            continue
        try:
            cik = sec.ticker_to_cik(s)
            if not cik:
                continue
            sub = sec.submissions(cik)
            entry = {"updated": now_iso(), "cik": cik}
            try:
                entry["fundamentals"] = sec.fundamentals(s, None, sub)
            except Exception as e:
                log(f"SEC fundamenty {s}: {e}")
            entry["filings"] = sec.filings(cik, sub)
            try:
                entry["insiders"] = sec.insiders(cik, sub)
            except Exception as e:
                log(f"SEC insideři {s}: {e}")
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
    tick = cfg["tickers"]
    syms = [t["symbol"] for t in tick]
    bench_sym = st.get("benchmark")
    years = int(st.get("history_years", 10))
    sources: dict[str, dict] = {}

    # 1) ceny ---------------------------------------------------------------
    all_syms = syms + ([bench_sym] if bench_sym and bench_sym not in syms else [])
    pstat = prices.update(all_syms, years=years)
    failed = [s for s in syms if not pstat.get(s, {}).get("ok")]
    fb_used = {s: v["src"] for s, v in pstat.items() if v.get("src") not in (None, "yahoo")}
    sources["prices"] = {"ok": len(failed) == 0, "failed": failed,
                         "src": "Yahoo (yfinance)" + (" + záloha" if fb_used else ""), "fallback": fb_used,
                         "check": {s: v["check"] for s, v in pstat.items() if v.get("check")}}
    if len(failed) > len(syms) / 2:
        log(f"Selhalo {len(failed)}/{len(syms)} tickerů – končím bez zápisu.")
        return 2
    meta = prices.update_meta(all_syms)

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
                sec_cache = run_sec(syms, meta)
                sources["sec"] = {"ok": True, "src": "SEC EDGAR"}
            except Exception as e:
                sources["sec"] = {"ok": False, "err": str(e)}
        try:
            ev_cache = events.update(syms, meta)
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
    (OUT / "t").mkdir(parents=True, exist_ok=True)
    for t in tick:
        s = t["symbol"]
        df = prices.load(s)
        if df is None:
            continue
        mt = meta.get(s, {})
        cur = mt.get("currency")
        m = metrics.compute(df, bench if s != bench_sym else None)
        # přepočet do CZK (kurz ČNB)
        try:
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
        if secd.get("fundamentals"):
            fund = {"src": "SEC EDGAR (TTM)", "name": secd["fundamentals"].get("name"),
                    "industry": secd["fundamentals"].get("industry"),
                    "last_10x": secd["fundamentals"].get("last_10x"),
                    "m": _ratios(secd["fundamentals"], m["price"])}
        news_items = []
        if n_news and not args.fast:
            try:
                news_items = news.fetch(s, t.get("name") or mt.get("short_name") or mt.get("name"), n_news)
            except Exception as e:
                log(f"news {s}: {e}")
        ev = ev_cache.get(s, {})
        divs = df[df["dividend"] > 0]["dividend"]
        splits = df[(df["split"] > 0) & (df["split"] != 1)]["split"]
        row = {"symbol": s, "name": name, "group": t.get("group"), "isin": t.get("isin"),
               "note": t.get("note"), "target_weight": t.get("target_weight"),
               "currency": cur, "type": mt.get("quote_type"), "exchange": mt.get("exchange"),
               "sector": mt.get("sector"), "m": m, "src": pstat.get(s, {}).get("src", "yahoo"), "warn": pstat.get(s, {}).get("warn", []),
               "events": {k: ev.get(k) for k in ("earnings", "ex_div", "div_pay") if ev.get(k)},
               "insider": {k: secd["insiders"][k] for k in ("buys", "sells", "buy_usd", "sell_usd")}
               if secd.get("insiders") else None,
               "pe": (fund or {}).get("m", {}).get("pe"),
               "targets": {k: t[k] for k in ("buy_below", "sell_above", "alert_pct_from_target")
                           if isinstance(t.get(k), (int, float))} or None}
        rows.append(row)
        detail = {**row, "profile": {k: mt.get(k) for k in ("summary", "industry", "country", "website",
                                                             "fund_family", "category", "ter", "fund_aum")},
                  "ohlcv": metrics.ohlcv_compact(df),
                  "dividends": [[str(d.date()), float(v)] for d, v in divs.items()][-40:],
                  "splits": [[str(d.date()), float(v)] for d, v in splits.items()],
                  "fundamentals": fund, "filings": secd.get("filings"),
                  "insiders": secd.get("insiders"), "news": news_items,
                  "surprises": ev.get("surprises"), "events_full": ev}
        write_json(OUT / "t" / f"{safe_name(s)}.json", detail)
        # alerty potřebují i detail insiderů
        row["_ins"] = secd.get("insiders")

    # benchmark mimo watchlist: jen graf pro porovnání
    if bench_sym and bench_sym not in syms and prices.load(bench_sym) is not None:
        write_json(OUT / "t" / f"{safe_name(bench_sym)}.json",
                   {"symbol": bench_sym, "ohlcv": metrics.ohlcv_compact(prices.load(bench_sym))})

    # 5) makro, kurzy, kalendář --------------------------------------------
    mac = []
    if cfg["macro"]:
        try:
            mac = macro.build(cfg["macro"])
            sources["macro"] = {"ok": True, "src": "Yahoo + FRED"}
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
    ctx = {"cfg": cfg, "settings": st, "tickers": tick, "rows": rows, "meta": meta, "fxdf": fxdf,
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
               "repo": os.environ.get("GITHUB_REPOSITORY"), **ctx["extra"]}
    run_ext("post", ctx, summary)
    summary["build_seconds"] = round(time.time() - t0, 1)
    write_json(OUT / "summary.json", summary)
    log(f"hotovo za {time.time() - t0:.0f} s: {len(rows)} tickerů, makro {len(mac)}, alerty {len(fired)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
