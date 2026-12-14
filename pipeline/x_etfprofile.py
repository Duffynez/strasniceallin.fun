"""Profil ETF: TER, velikost fondu, akumulační/distribuční, domicil, replikace, datum vzniku.

Zdroje (vše zdarma, bez klíče; vrstvy, pozdější přepisují dřívější):
  1. Yahoo (data/meta.json, už stažené v prices.update_meta): netExpenseRatio -> TER, totalAssets -> AUM,
     název fondu -> Acc/Dist, ISIN -> domicil (prefix země).
  2. iShares – JSON API product-data, komponenta `keyFundFacts` (stejné neoficiální API, které už používá
     x_lookthrough pro holdingy): emeaMgt (TER), totalNetAssets, useOfProfitsCode, productStructure,
     fundMethodologyTypeCode, domicile, inceptionDate. Jen fondy se známým portfolioId
     (x_lookthrough.ISHARES nebo `lookthrough: ishares:<pid>` ve watchlistu). Cache 1× týdně.
  3. Ruční hodnoty ve watchlist.yml u ETF (mají přednost): `ter` (v %, např. 0.22),
     `dist` (acc | dist), volitelně `replication`, `inception` (YYYY-MM-DD), `domicile`.
justETF se NEPOUŽÍVÁ: obchodní podmínky čl. 3.1 zakazují automatické dotazy na ceny.

Výstup: site/data/x_etfprofile.json {generated, funds: {SYM: {...}}}. Náklady v Kč za rok
(TER × hodnota pozice) počítá až prohlížeč – pozice z webu nikam neodchází.
Upozornění (pravidlo `etf_profile` v alerts.yml): změna TER, malý fond (AUM < min_aum_eur).
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone

from .util import http_get, log, read_json, write_json

CACHE_DAYS = 7
TER_ALERT_DAYS = 30            # jak dlouho po změně TER drží upozornění aktivní
MIN_AUM_EUR = 100e6            # pod touto velikostí roste riziko zrušení/sloučení fondu

ISH_URL = ("https://www.ishares.com/varnish-api/uk-retail01-product-data/product-data/api/v2/get-product-data"
           "?appSubType=ISHARES&appType=PRODUCT_PAGE&component=keyFundFacts&locale=en_GB&portfolioId={pid}"
           "&targetSite=ishares-uk&userType=individual&excludeContent=true&includeConfig=true")

DOMICILE = {"IE": "Irsko", "LU": "Lucembursko", "DE": "Německo", "FR": "Francie", "NL": "Nizozemsko",
            "CZ": "Česko", "US": "USA", "GB": "Velká Británie", "CH": "Švýcarsko", "AT": "Rakousko",
            "JE": "Jersey", "SE": "Švédsko"}
DOMICILE_EN = {"ireland": "Irsko", "luxembourg": "Lucembursko", "germany": "Německo", "france": "Francie",
               "netherlands": "Nizozemsko", "united states": "USA", "switzerland": "Švýcarsko",
               "united kingdom": "Velká Británie", "jersey": "Jersey"}


# ---------- pomocné převody ----------
def _num(v):
    """0.07 | '0.07%' | 'USD 1,234,567' | {'value': …} | [x] -> float | None"""
    if isinstance(v, dict):
        v = next((v[k] for k in ("value", "raw", "formattedValue") if v.get(k) not in (None, "")), None)
    if isinstance(v, list):
        v = v[0] if v else None
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).replace("\xa0", "").replace(" ", "")
    m = re.search(r"-?[\d,]*\.?\d+", s)
    if not m:
        return None
    try:
        x = float(m.group(0).replace(",", ""))
    except ValueError:
        return None
    mult = {"k": 1e3, "m": 1e6, "mn": 1e6, "mil": 1e6, "b": 1e9, "bn": 1e9}
    suf = re.match(r"([a-zA-Z]+)", s[m.end():])
    return x * mult.get(suf.group(1).lower(), 1) if suf else x


def _str(v) -> str | None:
    if isinstance(v, dict):
        v = v.get("value", v.get("formattedValue"))
    if isinstance(v, list):
        v = v[0] if v else None
    return str(v).strip() if v not in (None, "") else None


def _date(v) -> str | None:
    """20100519 | '2010-05-19' | '19/May/2010' | '19/05/2010' | 'May 19, 2010' -> 'YYYY-MM-DD'"""
    s = _str(v)
    if not s:
        return None
    if re.fullmatch(r"\d{8}", s):
        return f"{s[:4]}-{s[4:6]}-{s[6:]}"
    for f in ("%Y-%m-%d", "%d/%b/%Y", "%d/%m/%Y", "%b %d, %Y", "%d %b %Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(s[:10] if f == "%Y-%m-%d" else s, f).date().isoformat()
        except ValueError:
            continue
    return None


def dist_of(v) -> str | None:
    """Text (název fondu, useOfProfits, hodnota z watchlistu) -> 'acc' | 'dist' | None"""
    s = (_str(v) or "").lower()
    if not s:
        return None
    if re.search(r"\bacc\b|accumulat|thesaur|kapitaliz|capitali|akumul|\(c\)|\b1c\b", s):
        return "acc"
    if re.search(r"\bdist?\b|distribut|ausschütt|ausschutt|distribu|income|\(d\)|\b1d\b", s):
        return "dist"
    return None


def replication_of(structure=None, method=None) -> str | None:
    st, me = (_str(structure) or "").lower(), (_str(method) or "").lower()
    if "synth" in st or "swap" in st or "synth" in me or "swap" in me:
        return "syntetická (swap)"
    if "optimi" in me or "sampl" in me:
        return "fyzická – optimalizovaná"
    if "replic" in me or "full" in me:
        return "fyzická – plná"
    if "phys" in st:
        return "fyzická"
    return _str(structure) or _str(method)


def domicile_of(isin: str | None, text=None) -> str | None:
    t = (_str(text) or "").lower()
    if t:
        return DOMICILE_EN.get(t, _str(text))
    return DOMICILE.get((isin or "")[:2].upper()) if isin else None


# ---------- iShares keyFundFacts ----------
def _datapoints(d: dict) -> dict:
    """Všechny dataPointsByNameMap z komponenty keyFundFacts (název kontejneru se může měnit)."""
    out = {}
    comps = (d or {}).get("componentsByNameMap") or {}
    comp = comps.get("keyFundFacts") or (next(iter(comps.values())) if len(comps) == 1 else {})
    for c in ((comp or {}).get("containersByNameMap") or {}).values():
        out.update((c or {}).get("dataPointsByNameMap") or {})
    out.update((comp or {}).get("dataPointsByNameMap") or {})
    return out


def parse_ishares_facts(d: dict) -> dict:
    """keyFundFacts -> {ter, aum, aum_ccy, dist, replication, domicile, inception, index, base_ccy}."""
    dp = _datapoints(d)
    g = lambda *ks: next((dp[k] for k in ks if k in dp and _str(dp[k]) is not None), None)
    aum_dp = g("totalNetAssets", "totalNetAssetsFund", "netAssetsOfShareClass")
    ccy = _str(g("totalNetAssetsCurrency", "baseCurrency", "fundBaseCurrency", "currencyCode"))
    if not ccy and isinstance(aum_dp, dict):           # 'USD 12,345' ve formattedValue
        m = re.match(r"\s*([A-Z]{3})\b", str(aum_dp.get("formattedValue") or ""))
        ccy = m.group(1) if m else None
    rec = {"ter": _num(g("emeaMgt", "ter", "ongoingCharges", "totalExpenseRatio")),
           "aum": _num(aum_dp), "aum_ccy": ccy,
           "dist": dist_of(g("useOfProfitsCode", "useOfProfits", "distributionType")),
           "replication": replication_of(g("productStructure"), g("fundMethodologyTypeCode", "replicationMethod")),
           "domicile": domicile_of(None, g("domicile")) if g("domicile") else None,
           "inception": _date(g("inceptionDate", "fundInceptionDate", "shareClassInceptionDate")),
           "index": _str(g("indexSeriesName", "benchmarkIndex", "underlyingIndex"))}
    if rec["ter"] is None and rec["aum"] is None and rec["dist"] is None:
        raise ValueError("iShares keyFundFacts: chybí TER/AUM/Acc-Dist")
    return {k: v for k, v in rec.items() if v not in (None, "")}


def fetch_ishares_facts(pid: str) -> dict:
    raw = http_get(ISH_URL.format(pid=pid), headers={"Accept": "application/json", "x-application-id": "pp-ui-csr"},
                   timeout=45, retries=2)
    return parse_ishares_facts(json.loads(raw))


def ishares_pid(isin: str, override=None) -> str | None:
    kind, _, oid = str(override or "").partition(":")
    if kind.strip().lower() == "ishares" and oid.strip():
        return oid.strip()
    try:
        from .x_lookthrough import ISHARES
        return ISHARES.get(isin)
    except Exception:
        return None


def _known_isin(sym: str) -> str | None:
    """ISIN známých UCITS fondů podle symbolu (x_lookthrough.KNOWN_ISIN) – Yahoo meta ISIN nevrací."""
    try:
        from .x_lookthrough import KNOWN_ISIN
        return KNOWN_ISIN.get(sym)
    except Exception:
        return None


# ---------- sestavení profilu ----------
def from_yahoo(meta: dict, isin: str | None, name: str | None) -> dict:
    m = meta or {}
    rec = {"ter": _num(m.get("ter")), "aum": _num(m.get("fund_aum")),
           "dist": dist_of(m.get("name")) or dist_of(name) or dist_of(m.get("short_name")),
           "family": m.get("fund_family")}
    return {k: v for k, v in rec.items() if v not in (None, "")}


def from_watchlist(t: dict) -> dict:
    rec = {}
    if _num(t.get("ter")) is not None:
        rec["ter"] = _num(t["ter"])
    if dist_of(t.get("dist")):
        rec["dist"] = dist_of(t["dist"])
    for k in ("replication", "domicile"):
        if _str(t.get(k)):
            rec[k] = _str(t[k])
    if _date(t.get("inception")):
        rec["inception"] = _date(t["inception"])
    return rec


def merge(layers: list[tuple[str, dict]]) -> dict:
    """[(zdroj, dict)] -> profil s 'src': {pole: zdroj}. Pozdější vrstva přepisuje dřívější."""
    out, src = {}, {}
    for name, d in layers:
        for k, v in (d or {}).items():
            if v in (None, ""):
                continue
            if k == "aum":                 # AUM a jeho měna patří k sobě
                out["aum_ccy"] = d.get("aum_ccy")
            elif k == "aum_ccy":
                continue
            out[k] = v
            src[k] = name
    out["src"] = src
    return out


def aum_eur(p: dict, fx_now: dict) -> float | None:
    """AUM v EUR přes kurzy ČNB (CZK za jednotku); bez známé měny None."""
    a, c = p.get("aum"), (p.get("aum_ccy") or "").upper()
    if a is None or not c:
        return None
    if c == "EUR":
        return a
    czk = 1.0 if c == "CZK" else (fx_now or {}).get(c)
    eur = (fx_now or {}).get("EUR")
    return a * czk / eur if czk and eur else None


def _cz(x: float) -> str:
    return f"{x:.2f}".replace(".", ",")


def _fresh(ts, now: datetime, days: int = CACHE_DAYS) -> bool:
    try:
        return now - datetime.fromisoformat(ts) < timedelta(days=days)
    except Exception:
        return False


def run(ctx) -> dict | None:
    now = datetime.now(timezone.utc)
    cache_path = ctx["data"] / "etfprofile.json"
    cache = read_json(cache_path, {}) or {}
    cfg = {t["symbol"]: t for t in ctx.get("tickers", [])}
    meta = ctx.get("meta") or {}
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "etf_profile")
    except Exception:
        r = None
    min_aum = float((r or {}).get("min_aum_eur", MIN_AUM_EUR))
    funds, errs, srcs = {}, [], set()
    for row in ctx.get("rows", []):
        sym, t, m = row["symbol"], cfg.get(row["symbol"], {}), meta.get(row["symbol"], {})
        if (row.get("type") or m.get("quote_type") or "").upper() != "ETF":
            continue
        isin = row.get("isin") or t.get("isin") or m.get("isin") or _known_isin(sym)
        layers = [("ISIN", {"domicile": domicile_of(isin)}), ("Yahoo", from_yahoo(m, isin, row.get("name") or t.get("name")))]
        c = cache.get(isin or sym) or {}
        pid = ishares_pid(isin, t.get("lookthrough")) if isin else None
        if pid:
            if not ctx.get("fast") and not _fresh(c.get("fetched"), now):
                try:
                    c["ishares"] = fetch_ishares_facts(pid)
                    c["fetched"] = now.replace(microsecond=0).isoformat()
                except Exception as e:     # ponech starou cache
                    errs.append(f"{sym}: {str(e)[:80]}")
                    log(f"etfprofile {sym} iShares: {e}")
            if c.get("ishares"):
                layers.append(("iShares", c["ishares"]))
        layers.append(("watchlist", from_watchlist(t)))
        p = merge(layers)
        # sledování změny TER (jen z automatických zdrojů, ne z ruční hodnoty)
        auto_ter = p["ter"] if p["src"].get("ter") in ("Yahoo", "iShares") else None
        if auto_ter is not None:
            last = c.get("ter")
            if last is not None and abs(last - auto_ter) > 1e-6:
                c["ter_change"] = {"from": last, "to": auto_ter, "date": now.date().isoformat()}
            c["ter"] = auto_ter
        if c.get("ter_change"):
            p["ter_change"] = c["ter_change"]
        ae = aum_eur(p, ctx.get("fx_now") or {})
        if ae is not None:
            p["aum_eur"] = round(ae)
            p["small"] = ae < min_aum
        p.update(isin=isin, name=row.get("name") or m.get("name") or sym, currency=row.get("currency"))
        funds[sym] = p
        srcs.update(p["src"].values())
        cache[isin or sym] = c
        # upozornění
        if r is not None:
            ch = c.get("ter_change")
            if ch and _fresh(ch["date"] + "T00:00:00+00:00", now, TER_ALERT_DAYS):
                ctx.setdefault("alerts", {})[f"etf_ter:{sym}:{ch['to']}"] = (
                    f"{sym}: TER fondu se změnilo z {_cz(ch['from'])} % na {_cz(ch['to'])} % "
                    f"(zdroj {p['src'].get('ter')})")
            if p.get("small"):
                ctx.setdefault("alerts", {})[f"etf_small:{sym}"] = (
                    f"{sym}: malý fond – {ae / 1e6:,.0f} mil. EUR (< {min_aum / 1e6:,.0f} mil.), "
                    f"vyšší riziko zrušení nebo sloučení".replace(",", " "))
    write_json(cache_path, cache, compact=False)
    write_json(ctx["out"] / "x_etfprofile.json",
               {"generated": now.replace(microsecond=0).isoformat(), "funds": funds})
    return {"ok": not errs, "src": " + ".join(sorted(srcs)) or "–", "funds": len(funds),
            "err": "; ".join(errs) or None, "fast": bool(ctx.get("fast"))}
