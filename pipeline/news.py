"""Titulky zpráv k tickeru z RSS (bez klíče) + archiv se skóre důležitosti.

Ukládáme jen titulek + odkaz + zdroj + datum (žádné texty článků).
Zdroje: Google News RSS (EN pro všechny, CS pro pražské tituly), Yahoo Finance RSS (US),
pro pražské tituly navíc české RSS (Patria, E15 – robots.txt RSS nezakazuje; kurzy.cz ne, blokuje roboty).

Archiv: data/news_archive/<SYM>.json, max 90 dní. Stejný příběh z více médií (podobnost titulků)
se slučuje do jedné položky; `outlets` = seznam médií, která o něm psala.
Skóre důležitosti (bez ML): váha zdroje + počet médií + klíčová slova (výsledky, dividenda,
akvizice, žaloba, CEO…) − clickbait / tržní souhrny. Používá ho x_newsbtc (Detail, Přehled) a x_weekly.
"""
from __future__ import annotations

import math
import re
import time
import unicodedata
import urllib.parse as up
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

from .util import DATA, http_get, read_json, safe_name, write_json

ARCHIVE = DATA / "news_archive"
KEEP_DAYS = 90
MAX_ITEMS = 400
UA = "invest-dashboard/1.0 (personal, non-commercial)"

# české RSS – stahují se 1× za běh a filtrují podle názvu firmy
CZ_FEEDS = {"Patria": "https://www.patria.cz/rss.xml", "E15": "https://www.e15.cz/rss"}
# přezdívky firem (složené bez diakritiky, malými písmeny); jinak se použije název z watchlistu
ALIASES = {"CEZ.PR": ["cez"], "KOMB.PR": ["komercni banka", "komercni banky", "komercni bance", "kb"],
           "MONET.PR": ["moneta"], "ERBAG.PR": ["erste"], "TABAK.PR": ["philip morris cr"]}

_last = 0.0
_cz_cache: list[dict] | None = None


# ---------------------------------------------------------------- stahování
def parse_rss(xml: bytes | str, default_source: str = "") -> list[dict]:
    root = ET.fromstring(xml)
    out = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        src_el = it.find("source")
        src = src_el.text.strip() if src_el is not None and src_el.text else ""
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        try:
            pub = parsedate_to_datetime(it.findtext("pubDate")).astimezone(timezone.utc).isoformat()
        except Exception:
            pub = None
        if title:
            out.append({"title": title, "url": (it.findtext("link") or "").strip().replace("?.tsrc=rss", "").replace("&.tsrc=rss", ""),
                        "source": src or default_source, "published": pub})
    return out


def _rss(url: str, default_source: str = "") -> list[dict]:
    global _last
    if "news.google" in url:
        wait = 2.0 - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
    try:
        hdr = {"User-Agent": UA} if "news.google" not in url and "yahoo" not in url else None
        return parse_rss(http_get(url, headers=hdr, timeout=20, retries=2),
                         default_source or ("Yahoo Finance" if "yahoo" in url else ""))
    except Exception:
        return []


def _cz_all() -> list[dict]:
    """Všechny položky českých RSS (jednou za proces)."""
    global _cz_cache
    if _cz_cache is None:
        _cz_cache = []
        for src, url in CZ_FEEDS.items():
            _cz_cache += _rss(url, src)
    return _cz_cache


def _aliases(symbol: str, name: str | None) -> list[str]:
    al = list(ALIASES.get(symbol, []))
    if name:
        n = re.sub(r"\b(a s|as|se|plc|inc|ag|nv)\b", " ", _fold(name)).strip()
        if len(n) >= 3:
            al.append(n)
    return al


def cz_match(items: list[dict], symbol: str, name: str | None) -> list[dict]:
    pats = [re.compile(r"\b" + re.escape(a) + r"\b") for a in _aliases(symbol, name)]
    return [x for x in items if any(p.search(_fold(x["title"])) for p in pats)] if pats else []


# ---------------------------------------------------------------- podobnost a skóre
def _fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s)).strip()


STOP = set("""a an the of to in on for and or as at by with from is are be its it this that after
over into vs amid says said new stock stocks shares share inc corp co ltd company update
v ve na se do za z ze o a i k s u po pro pri jak jako je jsou ma bude by""".split())


def _tokens(title: str, ignore: set[str] = frozenset()) -> set[str]:
    return {w for w in _fold(title).split() if w not in STOP and w not in ignore and (len(w) > 2 or w.isdigit())}


def similar(a: set[str], b: set[str]) -> bool:
    """Stejný příběh? Jaccard ≥ 0,5, nebo ≥ 3 společná slova a překryv kratšího titulku ≥ 0,6."""
    if not a or not b:
        return False
    i = len(a & b)
    return i / len(a | b) >= 0.5 or (i >= 3 and i / min(len(a), len(b)) >= 0.6)


SRC_HIGH = re.compile(r"reuters|bloomberg|financial times|\bft\b|wall street journal|\bwsj\b|cnbc|associated press|"
                      r"ap news|barron|marketwatch|economist|nikkei|ctk|čtk|patria|e15|hospodarsk|"
                      r"business wire|pr newswire|globenewswire|sec\.gov|skupina cez|komercni banka", re.I)
SRC_LOW = re.compile(r"motley fool|fool\.com|zacks|benzinga|insider monkey|simply wall|marketbeat|ainvest|"
                     r"investorplace|24/7 wall|tipranks|gurufocus|stocktwits|coinpedia|finbold|"
                     r"seeking alpha|yahoo finance video|ad hoc news|zprávy kurzy", re.I)
CLICKBAIT = re.compile(r"price prediction|predikce ceny|stocks? to buy|should you buy|buy now|is it (too late|time) to|"
                       r"better buy|millionaire|\d+ reasons|could make you|prediction:|forecast 20\d\d|"
                       r"magnificent seven|stock market today|stocks to watch|dow jones futures|"
                       r"rozbresk|ranni zpravy|hlavni trhy|prazska burza|burza dnes|wall street dnes", re.I)
# klíčová slova (začátky slov po složení bez diakritiky) → váha
KEYWORDS = {
    "výsledky": (2.0, r"earnings|results|quarterly|revenue|profit|eps\b|vysledk|hospodarsk|zisk(u|em|y)?\b|trzb|ztrat(a|u|y|ou)\b"),
    "výhled": (1.5, r"guidance|outlook|forecast|vyhled|odhad"),
    "dividenda": (2.0, r"dividend|payout|buyback|repurchase|odkup"),
    "akvizice": (2.0, r"acqui|merger|takeover|buyout|spin ?off|spinoff|akvizic|prevzet|fuz|vytesn|zestatn|rozdelen|odstep"),
    "soud/regulace": (2.0, r"lawsuit|sues?\b|sued\b|probe|investigat|antitrust|fined?\b|settle|recall|zalob|pokut|soud|vysetrov|regulat"),
    "vedení": (1.5, r"ceo\b|cfo\b|chief executive|resign|steps down|appoint|generalni reditel|predstavenst|dozorci rad|odstoup"),
    "účetnictví": (2.5, r"restat|material weakness|delay|bankrupt|insolven|default|auditor|nt 10"),
    "hodnocení": (1.0, r"downgrade|upgrade|price target|cilova cena|doporuc"),
    "valná hromada": (1.5, r"valn|shareholder meeting|agm\b|stock split|split\b"),
}
_KW = {k: (w, re.compile(r"\b(" + p + r")")) for k, (w, p) in KEYWORDS.items()}


def src_weight(src: str) -> float:
    if SRC_LOW.search(src or ""):
        return 0.3
    return 1.5 if SRC_HIGH.search(src or "") else 1.0


def keywords(title: str) -> list[str]:
    f = _fold(title)
    return [k for k, (_, p) in _KW.items() if p.search(f)]


def score(item: dict) -> float:
    """Skóre důležitosti ~0–10. Počet médií je nejsilnější signál."""
    outlets = item.get("outlets") or [item.get("source") or ""]
    s = max(src_weight(o) for o in outlets)
    s += 1.5 * math.log2(min(len(set(outlets)), 8))          # 2 média +1,5; 4 média +3; 8 médií +4,5
    kw = sorted((KEYWORDS[k][0] for k in keywords(item["title"])), reverse=True)
    s += (kw[0] + 0.5 * (len(kw) - 1)) if kw else 0
    if CLICKBAIT.search(_fold(item["title"])) or CLICKBAIT.search(item["title"]):
        s -= 2
    if len(re.findall(r"\b[A-Z]{2,5}\b", item["title"])) >= 4:  # tržní souhrn (výčet tickerů)
        s -= 1
    return round(max(s, 0.0), 1)


def cluster(items: list[dict], ignore: set[str] = frozenset(), existing: list[dict] | None = None) -> list[dict]:
    """Sloučí stejné příběhy. Vrací položky s poli outlets (média) a first (první výskyt).
    `existing` = položky archivu (doplní se jim média). Porovnává jen zprávy do 4 dnů od sebe."""
    out = [dict(x) for x in existing or []]
    toks = [_tokens(x["title"], ignore) for x in out]
    for x in sorted(items, key=lambda x: x.get("published") or ""):
        t = _tokens(x["title"], ignore)
        if not t:
            continue
        pub = x.get("published") or ""
        hit = None
        for i, c in enumerate(out):
            if pub and c.get("published") and abs(_days(pub, c["published"])) > 4:
                continue
            if similar(t, toks[i]):
                hit = i
                break
        if hit is None:
            out.append({"title": x["title"], "url": x["url"], "source": x.get("source") or "",
                        "published": pub or None, "outlets": [x.get("source") or ""]})
            toks.append(t)
            continue
        c = out[hit]
        src = x.get("source") or ""
        if src not in c["outlets"]:
            c["outlets"].append(src)
            # titulek/odkaz bereme od nejváženějšího média
            if src_weight(src) > src_weight(c.get("source") or ""):
                c.update(title=x["title"], url=x["url"], source=src)
                toks[hit] = toks[hit] | t
        if pub and (not c.get("published") or pub < c["published"]):
            c["published"] = pub
    for c in out:
        c["score"] = score(c)
        c["n_src"] = len(set(c["outlets"]))
    return out


def _days(a: str, b: str) -> float:
    try:
        return (datetime.fromisoformat(a) - datetime.fromisoformat(b)).total_seconds() / 86400
    except Exception:
        return 0.0


# ---------------------------------------------------------------- archiv
def _path(symbol: str, base: Path | None = None) -> Path:
    return Path(base or ARCHIVE) / f"{safe_name(symbol)}.json"


def load_archive(symbol: str, base: Path | None = None) -> list[dict]:
    """Položky archivu se (znovu) spočteným skóre – změna vah se projeví i zpětně."""
    items = (read_json(_path(symbol, base), {}) or {}).get("items") or []
    for c in items:
        c["outlets"] = c.get("outlets") or [c.get("source") or ""]
        c["score"] = score(c)
        c["n_src"] = len(set(c["outlets"]))
    return items


def update_archive(symbol: str, raw: list[dict], ignore: set[str] = frozenset(),
                   base: Path | None = None, now: datetime | None = None) -> list[dict]:
    now = now or datetime.now(timezone.utc)
    lim = (now - timedelta(days=KEEP_DAYS)).isoformat()
    old = [c for c in load_archive(symbol, base) if (c.get("published") or "9") >= lim]
    fresh = [x for x in raw if (x.get("published") or "9") >= lim]
    items = cluster(fresh, ignore, old)
    items.sort(key=lambda c: c.get("published") or "", reverse=True)
    items = items[:MAX_ITEMS]
    keep = ("title", "url", "source", "published", "outlets")
    write_json(_path(symbol, base), {"symbol": symbol, "updated": now.replace(microsecond=0).isoformat(),
                                     "items": [{k: c.get(k) for k in keep} for c in items]})
    return items


def top_stories(items: list[dict], since: str, n: int = 5, min_score: float = 0.0) -> list[dict]:
    """Nejdůležitější příběhy od data `since` (ISO), řazeno podle skóre, pak podle data."""
    xs = [c for c in items if (c.get("published") or "") >= since and c.get("score", 0) >= min_score]
    xs.sort(key=lambda c: (c.get("score", 0), c.get("published") or ""), reverse=True)
    return [{k: c.get(k) for k in ("title", "url", "source", "published", "score", "n_src", "outlets")}
            | {"kw": keywords(c["title"])} for c in xs[:n]]


def _ignore(symbol: str, name: str | None) -> set[str]:
    """Slova názvu firmy a ticker – jsou ve všech titulcích, podobnost by zkreslovala."""
    base = symbol.split(".")[0].split("-")[0]
    return _tokens(" ".join([base, name or ""])) | {_fold(base)}


# ---------------------------------------------------------------- veřejné API pro build.py
def fetch(symbol: str, name: str | None, n: int = 8, days: int = 10, archive: bool = True) -> list[dict]:
    base = symbol.split(".")[0].split("-")[0]
    if symbol.endswith(".PR"):
        days = 30  # malé české firmy mají za týden 0–2 zprávy
    is_us = "." not in symbol and "-" not in symbol and not symbol.startswith("^")
    items = []
    # Google News: firma + ticker (u ETF stačí název)
    q = f'"{name}"' if name else base
    if is_us:
        q = f'{base} stock' if not name else f'"{name}" OR "{base} stock"'
    items += _rss(f"https://news.google.com/rss/search?q={up.quote_plus(q + f' when:{days}d')}"
                  "&hl=en-US&gl=US&ceid=US:en")
    if symbol.endswith(".PR") and name:
        items += _rss(f"https://news.google.com/rss/search?q={up.quote_plus(name + f' when:{days}d')}"
                      "&hl=cs&gl=CZ&ceid=CZ:cs")
        items += cz_match(_cz_all(), symbol, name)
    if is_us:
        items += _rss(f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={up.quote(symbol)}&region=US&lang=en-US")
    ign = _ignore(symbol, name)
    if archive and items:
        try:
            update_archive(symbol, items, ign)
        except Exception:
            pass  # archiv je bonus, zprávy na detailu musí jít i bez něj
    lim = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    cl = [c for c in cluster(items, ign) if (c.get("published") or "9") >= lim]
    cl.sort(key=lambda c: c.get("published") or "", reverse=True)
    return [{k: c.get(k) for k in ("title", "url", "source", "published", "score", "n_src")} for c in cl[:n]]
