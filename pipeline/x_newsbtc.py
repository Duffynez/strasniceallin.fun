"""Rozšíření „newsbtc“: nejdůležitější zprávy z archivu + ukazatele Bitcoinu.

1) Zprávy: z data/news_archive/ (plní news.fetch při každém buildu) vybere u každého tickeru
   top příběhy za 30 dní podle skóre důležitosti a spočítá „neobvyklou pozornost“:
   pokrytí za 48 h (součet médií) ≥ 3× obvyklé A ZÁROVEŇ pohyb ceny ≥ 2σ (vlastní volatilita
   tickeru za 250 dní). Jen pozornost bez pohybu ceny je šum → ikona se neukáže.
2) Bitcoin (jen když je BTC ve watchlistu), 1× za 12 h, cache data/newsbtc/:
   * MVRV – Coin Metrics Community API (bez klíče, nekomerční použití s uvedením zdroje),
   * Crypto Fear & Greed Index – alternative.me (bez klíče, podmínka: uvést zdroj s odkazem),
   * stav sítě – mempool.space REST API (úprava obtížnosti, poplatky, odhad halvingu).
   Upozornění jen v extrémech (pravidlo `btc_extreme` v alerts.yml), s hysterezí proti kmitání.

Výstup: site/data/x_newsbtc.json. Žádné investiční doporučení – jen informace se zdrojem.
"""
from __future__ import annotations

import json
import math
import statistics
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import news, prices
from .util import http_get, log, read_json, write_json

UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)", "Accept": "application/json"}
CM_URL = ("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur"
          "&frequency=1d&page_size=10000&start_time={start}")
FNG_URL = "https://api.alternative.me/fng/?limit={n}&format=json"
MP = "https://mempool.space/api"
REFRESH_H = 12
HALVING_EVERY = 210_000
FNG_CZ = {"extreme fear": "extrémní strach", "fear": "strach", "neutral": "neutrální",
          "greed": "chamtivost", "extreme greed": "extrémní chamtivost"}
DEF_RULE = {"mvrv_low": 1.0, "mvrv_high": 3.5, "fng_low": 10, "fng_high": 90}


def _now(ctx) -> datetime:
    try:
        d = datetime.fromisoformat(str(ctx.get("now")).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _get_json(url: str):
    return json.loads(http_get(url, headers=UA, timeout=20, retries=2))


# ================================================================ zprávy
def _sigma_move(sym: str, m: dict) -> float | None:
    """Pohyb za 1–2 dny v násobcích obvyklé denní volatility (σ za 250 dní)."""
    try:
        s = prices.load(sym)["adj_close"].dropna()
        r = s.pct_change().dropna().iloc[-250:]
        sd = float(r.std())
        if len(r) < 30 or not sd:
            return None
        r1 = m.get("chg_1d") if m.get("chg_1d") is not None else float(r.iloc[-1])
        r2 = float(s.iloc[-1] / s.iloc[-3] - 1) if len(s) >= 3 else r1
        return round(max(abs(r1) / sd, abs(r2) / (sd * math.sqrt(2))), 2)
    except Exception:
        return None


def attention(items: list[dict], now: datetime) -> dict:
    """Pokrytí (součet médií) za posledních 48 h vs. medián 2denních oken za předchozích 30 dní."""
    def cov(lo, hi):
        return sum(c.get("n_src") or 1 for c in items if lo <= (c.get("published") or "") < hi)
    iso = lambda d: d.isoformat()
    c48 = cov(iso(now - timedelta(hours=48)), iso(now + timedelta(days=1)))
    base = [cov(iso(now - timedelta(days=2 + 2 * k + 2)), iso(now - timedelta(days=2 + 2 * k)))
            for k in range(15)]
    med = statistics.median(base) if base else 0
    # bez aspoň 20 dní historie archivu nelze říct, co je „obvyklé“
    oldest = min((c.get("published") or "9" for c in items), default="9")
    enough = oldest <= iso(now - timedelta(days=20))
    return {"cov48": c48, "base48": med, "high": enough and c48 >= max(4, 3 * med)}


def news_part(ctx) -> dict:
    now = _now(ctx)
    base = Path(ctx["data"]) / "news_archive"
    since = (now - timedelta(days=30)).isoformat()
    out = {}
    for r in ctx.get("rows") or []:
        sym = r["symbol"]
        items = news.load_archive(sym, base)
        if not items:
            continue
        att = attention(items, now)
        z = _sigma_move(sym, r.get("m") or {}) if att["high"] else None
        out[sym] = {"top": news.top_stories(items, since, 5, min_score=1.0),
                    "n30": sum(1 for c in items if (c.get("published") or "") >= since),
                    **att, "z": z, "hot": bool(att["high"] and z is not None and z >= 2)}
    return out


# ================================================================ bitcoin
def parse_coinmetrics(js: dict) -> list[tuple[str, float]]:
    out = []
    for d in js.get("data") or []:
        try:
            out.append((d["time"][:10], float(d["CapMVRVCur"])))
        except (KeyError, TypeError, ValueError):
            pass
    return out


def fetch_mvrv(hist: dict) -> dict:
    """Doplní historii MVRV (inkrementálně od posledního dne)."""
    t, v = list(hist.get("t") or []), list(hist.get("v") or [])
    url = CM_URL.format(start=t[-1] if t else "2010-07-18")
    for _ in range(5):  # stránkování
        js = _get_json(url)
        for d, x in parse_coinmetrics(js):
            if t and d <= t[-1]:
                if d == t[-1]:
                    v[-1] = x
                continue
            t.append(d)
            v.append(x)
        url = js.get("next_page_url")
        if not url:
            break
    return {"t": t, "v": v}


def parse_fng(js: dict) -> list[dict]:
    out = []
    for d in js.get("data") or []:
        try:
            day = datetime.fromtimestamp(int(d["timestamp"]), timezone.utc).date().isoformat()
            out.append({"date": day, "value": int(d["value"]), "label": d.get("value_classification") or ""})
        except (KeyError, TypeError, ValueError):
            pass
    return sorted(out, key=lambda x: x["date"])


def parse_network(diff: dict, fees: dict, height: int, now: datetime) -> dict:
    nxt = (height // HALVING_EVERY + 1) * HALVING_EVERY
    left = nxt - height
    tavg = float(diff.get("timeAvg") or 600_000) / 1000  # ms → s na blok
    out = {"height": height,
           "halving": {"height": nxt, "blocks_left": left, "epoch": height // HALVING_EVERY,
                       "date": (now + timedelta(seconds=left * min(max(tavg, 480), 720))).date().isoformat()},
           "fees": {k: fees.get(k) for k in ("fastestFee", "halfHourFee", "hourFee", "economyFee", "minimumFee")
                    if k in fees}}
    if diff:
        ts = diff.get("estimatedRetargetDate")
        out["difficulty"] = {"progress": diff.get("progressPercent"), "change": diff.get("difficultyChange"),
                             "prev": diff.get("previousRetarget"), "blocks_left": diff.get("remainingBlocks"),
                             "height": diff.get("nextRetargetHeight"), "block_min": round(tavg / 60, 2),
                             "date": datetime.fromtimestamp(ts / 1000, timezone.utc).date().isoformat() if ts else None}
    return out


def mvrv_zone(x: float) -> str:
    if x < 1:
        return "pod průměrnou on-chain pořizovací cenou"
    if x < 2.4:
        return "běžné pásmo"
    if x < 3.5:
        return "zvýšené"
    return "přehřáté (historicky vzácné)"


def summarize_btc(mv: dict, fng: list[dict], net: dict | None) -> dict:
    out: dict = {}
    t, v = mv.get("t") or [], mv.get("v") or []
    if v:
        cur = v[-1]
        out["mvrv"] = {"value": round(cur, 3), "date": t[-1], "zone": mvrv_zone(cur),
                       "pct": round(100 * sum(1 for x in v if x <= cur) / len(v), 1),  # percentil od r. 2010
                       "min_1y": round(min(v[-365:]), 3), "max_1y": round(max(v[-365:]), 3),
                       "spark": [round(x, 3) for x in v[-365::7]] + ([round(cur, 3)] if (len(v[-365:]) - 1) % 7 else [])}
    if fng:
        f = fng[-1]
        out["fng"] = {"value": f["value"], "label": FNG_CZ.get(f["label"].lower(), f["label"]), "date": f["date"],
                      "avg30": round(sum(x["value"] for x in fng[-30:]) / len(fng[-30:]), 1),
                      "hist": [x["value"] for x in fng[-30:]]}
    if net:
        out["net"] = net
    return out


def btc_alerts(btc: dict, r: dict | None, state: dict) -> tuple[dict[str, str], dict]:
    """Extrémy s hysterezí: stav trvá, dokud se hodnota nevrátí o pásmo zpět (MVRV 0,1; F&G 10)."""
    if not r:
        return {}, {}
    th = {k: float(r.get(k, d)) for k, d in DEF_RULE.items()}
    mv, fg = (btc.get("mvrv") or {}).get("value"), (btc.get("fng") or {}).get("value")
    conds = {
        "mvrv_low": (mv, lambda x, on: x < th["mvrv_low"] + (0.1 if on else 0),
                     lambda x: f"BTC: MVRV {x:.2f} – cena pod průměrnou on-chain pořizovací cenou (< {th['mvrv_low']:g})"),
        "mvrv_high": (mv, lambda x, on: x > th["mvrv_high"] - (0.1 if on else 0),
                      lambda x: f"BTC: MVRV {x:.2f} – historicky přehřáté pásmo (> {th['mvrv_high']:g})"),
        "fng_low": (fg, lambda x, on: x <= th["fng_low"] + (10 if on else 0),
                    lambda x: f"BTC: Crypto Fear & Greed {x:.0f} = extrémní strach"),
        "fng_high": (fg, lambda x, on: x >= th["fng_high"] - (10 if on else 0),
                     lambda x: f"BTC: Crypto Fear & Greed {x:.0f} = extrémní chamtivost"),
    }
    active, new = {}, {}
    for k, (x, test, text) in conds.items():
        if x is None:
            new[k] = bool(state.get(k))
            continue
        on = test(x, bool(state.get(k)))
        new[k] = on
        if on:
            active[f"btc_extreme:BTC-USD:{k}"] = text(x).replace(".", ",")
    return active, new


def btc_part(ctx) -> dict | None:
    if not any(str(r.get("symbol", "")).startswith("BTC-") for r in ctx.get("rows") or []):
        return None
    now = _now(ctx)
    d = Path(ctx["data"]) / "newsbtc"
    cache = read_json(d / "btc.json", {}) or {}
    mv = read_json(d / "mvrv.json", {}) or {}
    stale = (now - datetime.fromisoformat(cache["fetched_at"])).total_seconds() > REFRESH_H * 3600 \
        if cache.get("fetched_at") else True
    errs = {}
    if stale and not ctx.get("fast"):
        try:
            mv = fetch_mvrv(mv)
            write_json(d / "mvrv.json", mv)
        except Exception as e:
            errs["coinmetrics"] = f"{type(e).__name__}: {e}"[:200]
        try:
            fng = parse_fng(_get_json(FNG_URL.format(n=60)))
            if fng:
                old = {x["date"]: x for x in cache.get("fng") or []}
                old.update({x["date"]: x for x in fng})
                cache["fng"] = sorted(old.values(), key=lambda x: x["date"])[-400:]
        except Exception as e:
            errs["alternative.me"] = f"{type(e).__name__}: {e}"[:200]
        try:
            diff = _get_json(f"{MP}/v1/difficulty-adjustment")
            fees = _get_json(f"{MP}/v1/fees/recommended")
            height = int(http_get(f"{MP}/blocks/tip/height", headers=UA, timeout=20, retries=2).decode().strip())
            cache["net"] = parse_network(diff, fees, height, now)
        except Exception as e:
            errs["mempool.space"] = f"{type(e).__name__}: {e}"[:200]
        cache["fetched_at"] = now.replace(microsecond=0).isoformat()
        cache["errors"] = errs
        write_json(d / "btc.json", cache, compact=False)
    btc = summarize_btc(mv, cache.get("fng") or [], cache.get("net"))
    btc["fetched_at"] = cache.get("fetched_at")
    btc["errors"] = cache.get("errors") or {}
    return btc


# ================================================================ run
def run(ctx) -> dict:
    out: dict = {"generated_at": _now(ctx).replace(microsecond=0).isoformat()}
    res: dict = {"ok": True, "src": "archiv zpráv (Google News, Yahoo, Patria, E15)"}
    try:
        out["news"] = news_part(ctx)
        res["news"] = len(out["news"])
        res["hot"] = [s for s, v in out["news"].items() if v["hot"]]
    except Exception as e:
        log(f"newsbtc zprávy: {e}")
        res["news_err"] = str(e)[:200]
    try:
        btc = btc_part(ctx)
        if btc:
            out["btc"] = btc
            res["src"] += " · Coin Metrics, alternative.me, mempool.space"
            if btc["errors"]:
                res["btc_err"] = "; ".join(btc["errors"])
            from .alerts import load_rules, rule
            st_path = Path(ctx["data"]) / "newsbtc" / "state.json"
            active, st = btc_alerts(btc, rule(load_rules(), "btc_extreme"), read_json(st_path, {}) or {})
            if not ctx.get("dry_run"):
                write_json(st_path, st, compact=False)
            if active:
                ctx.setdefault("alerts", {}).update(active)
            h = (btc.get("net") or {}).get("halving")
            if h:
                ctx.setdefault("cal_events", []).append({
                    "date": h["date"], "title": f"Bitcoin halving – odhad (blok {h['height']:,})".replace(",", " "),
                    "symbol": "BTC-USD", "kind": "btc_halving", "url": "https://mempool.space/"})
    except Exception as e:
        log(f"newsbtc btc: {e}")
        res["btc_err"] = str(e)[:200]
    write_json(Path(ctx["out"]) / "x_newsbtc.json", out)
    return res
