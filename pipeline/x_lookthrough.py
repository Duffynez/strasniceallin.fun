"""Look-through: co skutečně držíš přes ETF (složení fondů → firmy, země, sektory, měny).

Zdroje (všechny bez klíče, neoficiální, osobní nekomerční použití):
  iShares    – JSON API product-data (plné holdingy; potřebuje portfolioId)
  Vanguard   – GraphQL webu vanguard.co.uk (plné holdingy; potřebuje portId)
  Xtrackers  – CSV export DWS podle ISIN
  Amundi     – JSON ProductAPI podle ISIN
  justETF    – HTML profil podle ISIN (top 10, 5 zemí a 5 sektorů) – VYPNUTO ve výchozím stavu:
               obchodní podmínky justETF (čl. 3.1) zakazují automatické dotazy na ceny a profil ceny
               obsahuje; zapne se jen výslovně u fondu (`lookthrough: justetf`) nebo env JUSTETF_LOOKTHROUGH=1

Cache: data/lookthrough/<ISIN>.json (normalizovaný záznam, top 200 pozic), obnova 1× týdně.
Výstup: site/data/x_lookthrough/<SYM>.json + _index.json (přímo držené akcie, modelové portfolio).
Volitelně ve watchlistu u ETF: `lookthrough: ishares:<pid> | vanguard:<portId> | xtrackers | amundi | justetf | off`.
"""
from __future__ import annotations

import csv
import html
import io
import json
import os
import re
import unicodedata
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from . import scope
from .util import BROWSER_UA, http_get, log, read_json, safe_name, write_json

CACHE_DAYS = 7
TOP_N = 200

# Ověřená ID fondů (ISIN → ID u emitenta). Další doplň sem nebo přes `lookthrough:` ve watchlistu.
ISHARES = {"IE00B4L5Y983": "251882",   # SWDA / IWDA / EUNL – Core MSCI World
           "IE00B5BMR087": "253743",   # CSPX / SXR8 – Core S&P 500
           "IE00B3WJKG14": "280510",   # IUIT / QDVE – S&P 500 Information Technology Sector
           "IE00BKM4GZ66": "264659"}   # EIMI / IS3N – Core MSCI EM IMI
VANGUARD = {"IE00BK5BQT80": "9679"}    # VWCE / VWRA – FTSE All-World Acc
# Symbol → ISIN pro známé UCITS fondy, když ISIN není ve watchlistu (Yahoo meta ISIN nevrací).
# US ETF (SPY, QQQ, XLE, SOXX…) zdroj složení nemají (iShares US / SSGA tu nejsou) → bez look-through.
KNOWN_ISIN = {"SXR8.DE": "IE00B5BMR087", "CSPX.L": "IE00B5BMR087", "CSPX.AS": "IE00B5BMR087",
              "QDVE.DE": "IE00B3WJKG14", "IUIT.L": "IE00B3WJKG14",
              "EUNL.DE": "IE00B4L5Y983", "IWDA.AS": "IE00B4L5Y983", "SWDA.L": "IE00B4L5Y983",
              "IS3N.DE": "IE00BKM4GZ66", "EIMI.L": "IE00BKM4GZ66",
              "VWCE.DE": "IE00BK5BQT80", "VWRA.L": "IE00BK5BQT80"}


def isin_of(sym: str, row: dict | None = None, t: dict | None = None, meta: dict | None = None) -> str | None:
    return (row or {}).get("isin") or (t or {}).get("isin") or (meta or {}).get("isin") or KNOWN_ISIN.get(sym)

ISH_URL = ("https://www.ishares.com/varnish-api/uk-retail01-product-data/product-data/api/v2/get-product-data"
           "?appSubType=ISHARES&appType=PRODUCT_PAGE&component=holdings.all&locale=en_GB&portfolioId={pid}"
           "&targetSite=ishares-uk&userType=individual&excludeContent=true&includeConfig=true")
VG_URL = "https://www.vanguard.co.uk/gpx/graphql"
VG_Q = ("query Q($portIds: [String!]!, $lastItemKey: String) { borHoldings(portIds: $portIds) { "
        "holdings(limit: 1500, lastItemKey: $lastItemKey) { totalHoldings lastItemKey items { issuerName "
        "gicsSectorDescription marketValuePercentage ticker isin securityType bloombergIsoCountry effectiveDate } } } }")
DWS_URL = "https://etf.dws.com/etfdata/export/GBR/ENG/csv/product/constituent/{isin}/"
AM_URL = "https://www.amundietf.com/mapi/ProductAPI/getProductsData"
JE_URL = "https://www.justetf.com/en/etf-profile.html?isin={isin}"

# ---------- normalizace zemí, sektorů, měn ----------
ISO2 = {"US": "United States", "JP": "Japan", "GB": "United Kingdom", "CA": "Canada", "FR": "France",
        "DE": "Germany", "CH": "Switzerland", "CN": "China", "TW": "Taiwan", "IN": "India", "KR": "South Korea",
        "AU": "Australia", "NL": "Netherlands", "SE": "Sweden", "DK": "Denmark", "IT": "Italy", "ES": "Spain",
        "HK": "Hong Kong", "BR": "Brazil", "SA": "Saudi Arabia", "ZA": "South Africa", "MX": "Mexico",
        "SG": "Singapore", "BE": "Belgium", "FI": "Finland", "NO": "Norway", "IE": "Ireland", "IL": "Israel",
        "ID": "Indonesia", "TH": "Thailand", "MY": "Malaysia", "AE": "United Arab Emirates", "PL": "Poland",
        "QA": "Qatar", "KW": "Kuwait", "TR": "Turkey", "PH": "Philippines", "CL": "Chile", "GR": "Greece",
        "AT": "Austria", "NZ": "New Zealand", "PT": "Portugal", "HU": "Hungary", "CZ": "Czech Republic",
        "CO": "Colombia", "PE": "Peru", "EG": "Egypt", "RO": "Romania", "LU": "Luxembourg", "RU": "Russia"}
COUNTRY_ALIAS = {"korea (south)": "South Korea", "korea, republic of": "South Korea", "korea": "South Korea",
                 "republic of korea": "South Korea", "russian federation": "Russia", "uae": "United Arab Emirates",
                 "czechia": "Czech Republic", "usa": "United States", "united states of america": "United States",
                 "uk": "United Kingdom", "great britain": "United Kingdom", "turkiye": "Turkey",
                 "taiwan, province of china": "Taiwan", "european union": "Other", "none": "Other",
                 "unknown": "Other", "other": "Other", "others": "Other"}
EURO = {"Germany", "France", "Netherlands", "Italy", "Spain", "Belgium", "Finland", "Ireland", "Austria",
        "Portugal", "Greece", "Luxembourg"}
CCY = {"United States": "USD", "Japan": "JPY", "United Kingdom": "GBP", "Canada": "CAD", "Switzerland": "CHF",
       "China": "CNY", "Taiwan": "TWD", "India": "INR", "South Korea": "KRW", "Australia": "AUD", "Sweden": "SEK",
       "Denmark": "DKK", "Hong Kong": "HKD", "Brazil": "BRL", "Saudi Arabia": "SAR", "South Africa": "ZAR",
       "Mexico": "MXN", "Singapore": "SGD", "Norway": "NOK", "Israel": "ILS", "Indonesia": "IDR",
       "Thailand": "THB", "Malaysia": "MYR", "United Arab Emirates": "AED", "Poland": "PLN", "Qatar": "QAR",
       "Kuwait": "KWD", "Turkey": "TRY", "Philippines": "PHP", "Chile": "CLP", "New Zealand": "NZD",
       "Hungary": "HUF", "Czech Republic": "CZK", "Colombia": "COP", "Peru": "PEN", "Egypt": "EGP",
       "Romania": "RON", "Russia": "RUB", **{c: "EUR" for c in EURO}}
SECTOR_ALIAS = {"communication": "Communication Services", "telecommunication": "Communication Services",
                "telecommunications": "Communication Services", "communication services": "Communication Services",
                "technology": "Information Technology", "information technology": "Information Technology",
                "basic materials": "Materials", "materials": "Materials", "financial services": "Financials",
                "financials": "Financials", "healthcare": "Health Care", "health care": "Health Care",
                "consumer cyclical": "Consumer Discretionary", "consumer discretionary": "Consumer Discretionary",
                "consumer defensive": "Consumer Staples", "consumer staples": "Consumer Staples",
                "real estate": "Real Estate", "energy": "Energy", "utilities": "Utilities",
                "industrials": "Industrials"}


def norm_country(c) -> str:
    s = str(c or "").strip()
    if not s:
        return "Other"
    if len(s) == 2 and s.isupper():
        return ISO2.get(s, "Other")
    return COUNTRY_ALIAS.get(s.lower(), s)


def norm_sector(s) -> str:
    return SECTOR_ALIAS.get(str(s or "").strip().lower(), "Other")


def ccy_of(country: str):
    return CCY.get(country)


LEGAL = {"inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "sa", "ag",
         "nv", "se", "spa", "asa", "ab", "oyj", "as", "adr", "reg", "registered", "shs", "ord", "ordinary",
         "the", "class", "cl", "a", "b", "c", "pref", "non", "voting"}


def norm_name(n) -> str:
    """'Alphabet Inc Class A' / 'ALPHABET CLASS C' → 'alphabet'; 'Apple Inc.' → 'apple'."""
    s = unicodedata.normalize("NFKD", str(n or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b([a-z])\.([a-z])\.?(?=\s|$)", r"\1\2", s)          # a.s. / s.a. / n.v.
    s = re.sub(r"[^a-z0-9 ]+", " ", s.replace("&", " and "))
    t = s.split()
    while t and t[0] == "the":
        t.pop(0)
    while len(t) > 1 and t[-1] in LEGAL:
        t.pop()
    return " ".join(t)


def norm_ticker(t) -> str:
    """'AAPL UW' → 'AAPL', 'BRK.B' / 'BRK-B' / 'BRK/B' → 'BRKB', 'CEZ.PR' → 'CEZ'."""
    s = str(t or "").strip().upper().split(" ")[0]
    s = re.sub(r"\.(PR|DE|L|AS|PA|MI|SW|F|HK|T|TO)$", "", s)
    return re.sub(r"[^A-Z0-9]", "", s)


# ---------- sestavení normalizovaného záznamu ----------
def _pairs(d: dict) -> list:
    return [[k, round(v, 3)] for k, v in sorted(d.items(), key=lambda kv: -kv[1]) if v > 0.0005]


def build_record(rows: list[dict], *, src: str, isin: str, as_of, n=None, extra=None) -> dict:
    """rows: {name, ticker, isin, weight (v %), country, sector, currency?, equity: bool}.
    Rozpady se počítají z akciových řádků; zbytek do 100 % je hotovost/deriváty/neuvedeno."""
    eq = [r for r in rows if r.get("equity", True) and (r.get("weight") or 0) > 0]
    cn, se, cu, est = defaultdict(float), defaultdict(float), defaultdict(float), False
    hold = []
    for r in eq:
        w = float(r["weight"])
        c, s = norm_country(r.get("country")), norm_sector(r.get("sector"))
        cur = (r.get("currency") or "").upper() or None
        if cur in ("CNH",):
            cur = "CNY"
        if not cur:
            cur, est = ccy_of(c), True
        cn[c] += w
        se[s] += w
        cu[cur or "Other"] += w
        hold.append({"name": str(r.get("name") or "").strip(), "ticker": norm_ticker(r.get("ticker")) or None,
                     "isin": (r.get("isin") or None) if re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", str(r.get("isin") or "")) else None,
                     "weight": round(w, 4), "country": c, "sector": s})
    covered = sum(r["weight"] for r in hold)
    rest = max(0.0, 100.0 - covered)
    if rest > 0.05:
        for d in (cn, se, cu):
            d["Other"] += rest
    hold.sort(key=lambda h: -h["weight"])
    rec = {"isin": isin, "src": src, "as_of": as_of, "n": n or len(hold), "holdings": hold[:TOP_N],
           "countries": _pairs(cn), "sectors": _pairs(se), "currencies": _pairs(cu),
           "cash_other": round(rest, 3), "est": ["currencies"] if est else []}
    rec.update(extra or {})
    return rec


# ---------- zdroje ----------
def _post_json(url: str, body: dict, headers: dict | None = None, timeout: int = 60):
    h = {"User-Agent": BROWSER_UA, "Content-Type": "application/json", "Accept": "application/json"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def parse_ishares(d: dict, isin: str) -> dict:
    dp = d["componentsByNameMap"]["holdings"]["containersByNameMap"]["all"]["dataPointsByNameMap"]
    col = lambda k: (dp.get(k) or {}).get("value") or []
    names = col("issueName")
    rows = [{"name": names[i], "ticker": col("ticker")[i], "isin": col("isin")[i],
             "weight": col("holdingPercent")[i] or 0, "country": col("countryOfRisk")[i],
             "sector": col("sectorName")[i], "currency": col("marketCurrencyCode")[i],
             "equity": col("assetClass")[i] == "Equity"} for i in range(len(names))]
    a = str((dp.get("asOfDate") or {}).get("value") or "")
    as_of = f"{a[:4]}-{a[4:6]}-{a[6:8]}" if len(a) == 8 else None
    return build_record(rows, src="iShares", isin=isin, as_of=as_of)


def fetch_ishares(pid: str, isin: str) -> dict:
    raw = http_get(ISH_URL.format(pid=pid), headers={"Accept": "application/json", "x-application-id": "pp-ui-csr"},
                   timeout=60, retries=2)
    return parse_ishares(json.loads(raw), isin)


def parse_vanguard(items: list, isin: str, total=None) -> dict:
    rows = [{"name": it.get("issuerName"), "ticker": it.get("ticker"), "isin": it.get("isin"),
             "weight": it.get("marketValuePercentage") or 0, "country": it.get("bloombergIsoCountry"),
             "sector": it.get("gicsSectorDescription"),
             "equity": str(it.get("securityType") or "").startswith("EQ.")} for it in items]
    dates = [it.get("effectiveDate") for it in items if it.get("effectiveDate")]
    return build_record(rows, src="Vanguard", isin=isin, as_of=max(dates) if dates else None, n=None)


def fetch_vanguard(port_id: str, isin: str) -> dict:
    items, key = [], None
    hdr = {"x-consumer-id": "uk0", "apollographql-client-name": "gpx", "Referer": "https://www.vanguard.co.uk/"}
    for _ in range(6):                       # 1500 řádků na stránku, VWCE ~3 900
        d = _post_json(VG_URL, {"query": VG_Q, "variables": {"portIds": [port_id], "lastItemKey": key}}, hdr)
        h = d["data"]["borHoldings"][0]["holdings"]
        items += h["items"]
        key = h.get("lastItemKey")
        if not key:
            break
    return parse_vanguard(items, isin)


def parse_dws(text: str, isin: str, as_of=None) -> dict:
    rows = []
    for r in csv.DictReader(io.StringIO(text.lstrip("﻿")), delimiter=";"):
        try:
            w = float(r.get("Constituent Weighting") or 0) * 100
        except ValueError:
            continue
        rows.append({"name": r.get("Constituent Name"), "isin": r.get("Constituent ISIN"), "weight": w,
                     "country": r.get("Constituent Country"), "currency": r.get("Constituent Currency ISO Code"),
                     "sector": r.get("Constituent Industry Classification Name"),
                     "equity": bool(r.get("Constituent ISIN")) and "CASH" not in str(r.get("Constituent Name")).upper()})
    return build_record(rows, src="Xtrackers (DWS)", isin=isin, as_of=as_of, extra={"as_of_est": True})


def fetch_dws(isin: str) -> dict:
    text = http_get(DWS_URL.format(isin=isin), timeout=60, retries=2).decode("utf-8-sig")
    if not text.startswith("ShareClass"):
        raise ValueError("DWS: nečekaný formát (není CSV)")
    return parse_dws(text, isin, as_of=datetime.now(timezone.utc).date().isoformat())


def parse_amundi(d: dict, isin: str) -> dict:
    comp = d["products"][0]["composition"]
    rows, dates = [], []
    for x in comp.get("compositionData") or []:
        c = x.get("compositionCharacteristics") or {}
        dates.append(c.get("date"))
        rows.append({"name": c.get("name"), "ticker": c.get("bbg"), "isin": c.get("isin"),
                     "weight": (x.get("weight") or 0) * 100, "country": c.get("countryOfRisk") or c.get("country"),
                     "sector": c.get("sector"), "currency": c.get("currency"),
                     "equity": str(c.get("type") or "").startswith(("EQUITY", "PREFERENCE", "DEPOSITORY"))})
    dates = [x for x in dates if x]
    return build_record(rows, src="Amundi", isin=isin, as_of=max(dates) if dates else None,
                        n=comp.get("totalNumberOfInstruments"))


def fetch_amundi(isin: str) -> dict:
    body = {"context": {"countryCode": "DEU", "languageCode": "en", "userProfileName": "RETAIL"},
            "productIds": [isin], "productType": "PRODUCT",
            "composition": {"compositionFields": ["date", "type", "bbg", "isin", "name", "weight", "currency",
                                                  "sector", "country", "countryOfRisk"]}}
    return parse_amundi(_post_json(AM_URL, body), isin)


def _pct(s: str) -> float:
    return float(s.replace(",", ""))


def parse_justetf(h: str, isin: str) -> dict:
    top = []
    for row in re.findall(r'data-testid="etf-holdings_top-holdings_row">(.*?)</tr>', h, re.S):
        m = re.search(r'value_percentage">\s*([\d.,]+)\s*%', row)
        if not m:
            continue
        i = re.search(r'stock-profiles/([A-Z]{2}[A-Z0-9]{9}\d)', row)
        n = re.search(r'title="([^"]*)"', row) or re.search(r"<span>([^<]*)</span>", row)
        top.append({"name": html.unescape(n.group(1)) if n else "?", "isin": i.group(1) if i else None,
                    "weight": _pct(m.group(1))})

    def table(kind):
        out = defaultdict(float)
        for name, p in re.findall(rf'tl_etf-holdings_{kind}_value_name">([^<]*)</td>.*?{kind}_value_percentage">\s*([\d.,]+)\s*%',
                                  h, re.S):
            out[norm_country(html.unescape(name)) if kind == "countries" else norm_sector(html.unescape(name))] += _pct(p)
        return out

    cn, se = table("countries"), table("sectors")
    for d in (cn, se):                          # justETF ukazuje jen top 5 + „Other“; doplň do 100 %
        rest = 100 - sum(d.values())
        if rest > 0.05:
            d["Other"] += rest
    cu = defaultdict(float)
    for c, p in cn.items():
        cu[ccy_of(c) or "Other"] += p
    m = re.search(r'reference-date">\s*As of (\d\d)/(\d\d)/(\d{4})', h)
    n = re.search(r'holdings-value">\s*([\d,]+)\s*<', h)
    if not top and not cn:
        raise ValueError("justETF: v HTML nejsou data o složení")
    return {"isin": isin, "src": "justETF", "as_of": f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else None,
            "n": int(n.group(1).replace(",", "")) if n else None,
            "holdings": [{"name": t["name"], "ticker": None, "isin": t["isin"], "weight": t["weight"],
                          "country": None, "sector": None} for t in top],
            "countries": _pairs(cn), "sectors": _pairs(se), "currencies": _pairs(cu),
            "cash_other": None, "est": ["currencies"], "partial": True}


def fetch_justetf(isin: str) -> dict:
    return parse_justetf(http_get(JE_URL.format(isin=isin), timeout=45, retries=2).decode("utf-8", "replace"), isin)


def plan(isin: str, family: str = "", name: str = "", override: str | None = None) -> list[tuple]:
    """Pořadí zdrojů pro fond: [(druh, id), …], poslední vždy justETF."""
    if override:
        kind, _, oid = str(override).partition(":")
        kind = kind.strip().lower()
        if kind == "off":
            return []
        if kind != "justetf":
            return [(kind, oid or isin), ("justetf", isin)]
        return [("justetf", isin)]
    txt = f"{family} {name}".lower()
    p = []
    if isin in ISHARES:
        p.append(("ishares", ISHARES[isin]))
    elif isin in VANGUARD:
        p.append(("vanguard", VANGUARD[isin]))
    elif "xtrackers" in txt or "dws" in txt:
        p.append(("xtrackers", isin))
    elif "amundi" in txt or "lyxor" in txt:
        p.append(("amundi", isin))
    return p + [("justetf", isin)]


FETCH = {"ishares": lambda i, isin: fetch_ishares(i, isin), "vanguard": lambda i, isin: fetch_vanguard(i, isin),
         "xtrackers": lambda i, isin: fetch_dws(isin), "amundi": lambda i, isin: fetch_amundi(isin),
         "justetf": lambda i, isin: fetch_justetf(isin)}


def justetf_allowed(override=None) -> bool:
    """justETF jen na výslovné přání (šedá zóna podmínek užití, čl. 3.1 – viz docstring modulu)."""
    return str(override or "").strip().lower().startswith("justetf") or os.environ.get("JUSTETF_LOOKTHROUGH") == "1"


def _fresh(rec: dict | None, now: datetime) -> bool:
    try:
        return now - datetime.fromisoformat(rec["fetched"]) < timedelta(days=CACHE_DAYS)
    except Exception:
        return False


def load_fund(cache_dir, isin: str, steps: list[tuple], fast: bool, now: datetime) -> tuple[dict | None, str | None]:
    """Vrátí (záznam, chyba). Při chybě stahování ponechá starou cache."""
    path = cache_dir / f"{isin}.json"
    old = read_json(path)
    if fast or _fresh(old, now) or not steps:
        return old, None
    errs = []
    for kind, oid in steps:
        try:
            rec = FETCH[kind](oid, isin)
            if not rec.get("holdings") and not rec.get("countries"):
                raise ValueError("prázdné složení")
            rec["fetched"] = now.replace(microsecond=0).isoformat()
            write_json(path, rec)
            return rec, None
        except Exception as e:  # zkus další zdroj
            errs.append(f"{kind}: {str(e)[:80]}")
            log(f"lookthrough {isin} {kind}: {e}")
    return old, "; ".join(errs)


# ---------- slučování stejných firem napříč fondy a přímým držením ----------
class _UF:
    def __init__(self):
        self.p = {}

    def find(self, x):
        self.p.setdefault(x, x)
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[max(ra, rb)] = min(ra, rb)


def _ids(h: dict) -> list[str]:
    ids = []
    if h.get("isin"):
        ids.append("i:" + h["isin"])
    n = norm_name(h.get("name"))
    if len(n) >= 3:
        ids.append("n:" + n)
    t = norm_ticker(h.get("ticker"))
    if t and h.get("country") and h["country"] != "Other":
        ids.append(f"t:{t}|{h['country']}")
    return ids


def _display(names: list[str]) -> str:
    names = [n for n in names if n]
    if not names:
        return "?"
    mixed = [n for n in names if n != n.upper()]
    pick = min(mixed, key=lambda n: (len(n), n)) if mixed else Counter(names).most_common(1)[0][0].title()
    return re.sub(r"\s+(Class|Cl\.?)\s+[A-C]$", "", pick, flags=re.I).strip()


def link(funds: dict, stocks: dict) -> None:
    """Každé pozici přiřadí `k` (stejná firma = stejné k) a sjednocené `name`.
    Shoda podle ISIN, normalizovaného jména, nebo tickeru + země."""
    uf = _UF()
    items = [h for f in funds.values() for h in f.get("holdings", [])] + list(stocks.values())
    for h in items:
        ids = _ids(h) or ["x:" + str(id(h))]
        for i in ids[1:]:
            uf.union(ids[0], i)
        h["_root"] = uf.find(ids[0])
    groups = defaultdict(list)
    for h in items:
        h["_root"] = uf.find(h["_root"])
        groups[h["_root"]].append(h)
    for root, hs in groups.items():
        keys = sorted({"i:" + h["isin"] for h in hs if h.get("isin")}) or [root]
        direct = [h["name"] for h in hs if h.get("direct")]
        name = direct[0] if direct else _display([h.get("name") for h in hs])
        for h in hs:
            h["k"] = keys[0]
            h["name"] = name
            del h["_root"]


# ---------- agregace (referenční implementace; frontend dělá totéž v JS) ----------
def aggregate(positions: dict, funds: dict, stocks: dict, other: dict | None = None, top: int = 15) -> dict:
    """positions: {SYM: hodnota}. Vrátí podíly (0–1) na celku: firmy (s rozpadem `via`), země, sektory, měny."""
    other = other or {}
    total = sum(v for v in positions.values() if v and v > 0)
    firms, cn, se, cu = {}, defaultdict(float), defaultdict(float), defaultdict(float)
    if not total:
        return {"total": 0, "firms": [], "countries": [], "sectors": [], "currencies": []}
    for sym, v in positions.items():
        if not v or v <= 0:
            continue
        sh = v / total
        if sym in funds:
            f = funds[sym]
            for h in f.get("holdings", []):
                x = firms.setdefault(h["k"], {"k": h["k"], "name": h["name"], "w": 0.0, "via": defaultdict(float)})
                x["w"] += sh * h["weight"] / 100
                x["via"][sym] += sh * h["weight"] / 100
            for src, dst in (("countries", cn), ("sectors", se), ("currencies", cu)):
                for k, p in f.get(src, []):
                    dst[k] += sh * p / 100
        elif sym in stocks:
            s = stocks[sym]
            x = firms.setdefault(s["k"], {"k": s["k"], "name": s["name"], "w": 0.0, "via": defaultdict(float)})
            x["w"] += sh
            x["via"]["přímo"] += sh
            cn[s.get("country") or "Other"] += sh
            se[s.get("sector") or "Other"] += sh
            cu[s.get("currency") or "Other"] += sh
        else:
            lab = other.get(sym, "Unknown")
            cn[lab] += sh
            se[lab] += sh
            cu[lab] += sh
    srt = lambda d: [[k, round(v, 6)] for k, v in sorted(d.items(), key=lambda kv: -kv[1])]
    fl = sorted(firms.values(), key=lambda x: -x["w"])[:top]
    for x in fl:
        x["via"] = dict(x["via"])
    return {"total": total, "firms": fl, "countries": srt(cn), "sectors": srt(se), "currencies": srt(cu)}


# ---------- hlavní vstup ----------
def _stock_info(row: dict, meta: dict, cfg_t: dict) -> dict:
    sym = row["symbol"]
    return {"direct": True, "sym": sym, "name": cfg_t.get("name") or meta.get("name") or row.get("name") or sym,
            "isin": row.get("isin") or cfg_t.get("isin"), "ticker": norm_ticker(sym),
            "country": norm_country(meta.get("country")) if meta.get("country") else "Other",
            "sector": norm_sector(meta.get("sector") or row.get("sector")), "currency": row.get("currency")}


def run(ctx) -> dict | None:
    now = datetime.now(timezone.utc)
    cache_dir, out_dir = ctx["data"] / "lookthrough", ctx["out"] / "x_lookthrough"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cfg = {t["symbol"]: t for t in ctx.get("tickers", [])}
    meta = ctx.get("meta") or {}
    funds, stocks, other, failed, srcs = {}, {}, {}, [], Counter()
    for row in ctx.get("rows", []):
        sym, t, m = row["symbol"], cfg.get(row["symbol"], {}), meta.get(row["symbol"], {})
        typ = (row.get("type") or m.get("quote_type") or "").upper()
        if typ == "ETF" and scope.is_leveraged(sym, t, m, row.get("name")):
            other[sym] = "Pákový produkt"   # složení = swapy/futures, look-through by klamal; nic nestahujeme
        elif typ == "ETF":
            isin = isin_of(sym, row, t, m)
            if not isin:
                other[sym] = "Unknown"
                continue
            steps = plan(isin, m.get("fund_family") or "", f"{m.get('name') or ''} {row.get('name') or ''}",
                         t.get("lookthrough"))
            if not justetf_allowed(t.get("lookthrough")):
                steps = [st for st in steps if st[0] != "justetf"]
            rec, err = load_fund(cache_dir, isin, steps, bool(ctx.get("fast")), now)
            if err:
                failed.append(sym)
            if rec:
                funds[sym] = json.loads(json.dumps(rec))   # kopie – link() přepisuje jména
                srcs[rec["src"]] += 1
            else:
                other[sym] = "Unknown"
        elif typ in ("EQUITY", ""):
            stocks[sym] = _stock_info(row, m, t)
        else:
            other[sym] = "Crypto" if typ == "CRYPTOCURRENCY" else "Other"
    link(funds, stocks)
    index = {"generated": now.replace(microsecond=0).isoformat(), "funds": {}, "stocks": {}, "other": other}
    for sym, f in funds.items():
        f.pop("fetched", None)
        write_json(out_dir / f"{safe_name(sym)}.json", {"symbol": sym, **f})
        index["funds"][sym] = {"file": f"{safe_name(sym)}.json", "src": f["src"], "as_of": f.get("as_of"),
                               "isin": f["isin"], "n": f.get("n"), "partial": bool(f.get("partial"))}
    for sym, s in stocks.items():
        index["stocks"][sym] = {k: s.get(k) for k in ("k", "name", "isin", "ticker", "country", "sector", "currency")}
    # modelové portfolio z target_weight (veřejné údaje z watchlistu, ne pozice uživatele)
    tw = {s: float(t["target_weight"]) for s, t in cfg.items() if t.get("target_weight")}
    if tw:
        agg = aggregate(tw, funds, index["stocks"], other, top=15)
        agg.pop("total", None)
        index["model"] = agg
    write_json(out_dir / "_index.json", index)
    return {"ok": not failed, "src": " + ".join(sorted(srcs)) or "–", "funds": len(funds),
            "failed": failed, "fast": bool(ctx.get("fast"))}
