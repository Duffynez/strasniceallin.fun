"""Titulky zpráv k tickeru z RSS (bez klíče) + archiv se skóre důležitosti.

Ukládáme jen titulek + odkaz + zdroj + datum (žádné texty článků).
Zdroje: Google News RSS (EN pro všechny, CS pro pražské tituly), Yahoo Finance RSS (US),
pro pražské tituly navíc české RSS (Patria, E15 – robots.txt RSS nezakazuje; kurzy.cz ne, blokuje roboty).

Archiv: data/news_archive/<SYM>.json, max 90 dní. Stejný příběh z více médií (podobnost titulků)
se slučuje do jedné položky; `outlets` = seznam médií, která o něm psala.
Skóre důležitosti (bez ML): váha zdroje + počet médií + klíčová slova (výsledky, dividenda,
akvizice, žaloba, CEO…) − clickbait / tržní souhrny. Používá ho x_newsbtc (Detail, Přehled).

Rozsah a rozpočet (71+ tickerů): indexy, kurzy, futures a pákové produkty zprávy nemají (scope.wants_news);
za běh se stahuje nejvýš MAX_FETCH tickerů (nejstarší archiv napřed) a TIME_CAP sekund, ostatní
se obslouží z archivu. Google 429/503 → zbytek běhu bez Google.
"""
from __future__ import annotations

import math
import re
import time
import unicodedata
import urllib.error
import urllib.parse as up
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

from . import scope
from .util import DATA, http_get, log, read_json, safe_name, write_json

ARCHIVE = DATA / "news_archive"
KEEP_DAYS = 90
MAX_ITEMS = 400
UA = "invest-dashboard/1.0 (personal, non-commercial)"

# Rozpočet jednoho běhu (Google News chce ≥ 2 s mezi dotazy; 71 tickerů by bez limitu trvalo minuty):
MAX_FETCH = 40        # max. tickerů se staženými zprávami za běh – nejstarší archiv napřed (rotace)
TIME_CAP = 240        # s – po vyčerpání se další tickery obslouží z archivu (data/news_archive)
MIN_AGE_H = 3         # archiv mladší než 3 h se nestahuje znovu (běhy 15:47 a 16:17 UTC, push buildy)

# české RSS – stahují se 1× za běh a filtrují podle názvu firmy
CZ_FEEDS = {"Patria": "https://www.patria.cz/rss.xml", "E15": "https://www.e15.cz/rss"}
# přezdívky firem (složené bez diakritiky, malými písmeny); jinak se použije název z watchlistu
ALIASES = {"CEZ.PR": ["cez"], "KOMB.PR": ["komercni banka", "komercni banky", "komercni bance", "kb"],
           "MONET.PR": ["moneta"], "ERBAG.PR": ["erste"], "TABAK.PR": ["philip morris cr"]}

# dotaz pro Google News, když název z watchlistu nikdo v článcích doslova nepíše
QUERIES = {"CSG.AS": '"Czechoslovak Group" OR "CSG" (Strnad OR defence OR munice OR shares)'}

_last = 0.0
_cz_cache: list[dict] | None = None
_google_off = False          # Google odpověděl 429/503 → v tomto běhu už ho nevoláme
_plan: set[str] | None = None  # tickery, které smí tento běh stahovat (None = ještě nespočteno)
_budget: scope.Budget | None = None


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
    global _last, _google_off
    google = "news.google" in url
    if google:
        if _google_off:
            return []
        wait = 2.0 - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
    try:
        hdr = {"User-Agent": UA} if not google and "yahoo" not in url else None
        # Google: bez opakování – 429 s Retry-After by jinak čekal až 30 s na každý ticker
        return parse_rss(http_get(url, headers=hdr, timeout=20, retries=1 if google else 2),
                         default_source or ("Yahoo Finance" if "yahoo" in url else ""))
    except urllib.error.HTTPError as e:
        if google and e.code in (429, 503):
            _google_off = True
            log(f"Google News {e.code} – zbytek zpráv v tomto běhu z archivu")
        return []
    except Exception:
        return []
    finally:
        if google:
            _last = time.time()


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
    seen, uniq = set(), []                       # stejný článek jen jednou (podle adresy i titulku)
    for c in xs:
        ks = {("u", c.get("url")), ("t", re.sub(r"\W+", " ", c.get("title") or "").strip().lower())}
        if not ks & seen:
            uniq.append(c)
        seen |= ks
    xs = uniq
    return [{k: c.get(k) for k in ("title", "url", "source", "published", "score", "n_src", "outlets")}
            | {"kw": keywords(c["title"])} for c in xs[:n]]


def _ignore(symbol: str, name: str | None) -> set[str]:
    """Slova názvu firmy a ticker – jsou ve všech titulcích, podobnost by zkreslovala."""
    base = symbol.split(".")[0].split("-")[0]
    return _tokens(" ".join([base, name or ""])) | {_fold(base)}


# ---------------------------------------------------------------- rozsah a rozpočet běhu
def _updated(symbol: str, base: Path | None = None) -> str:
    return str((read_json(_path(symbol, base), {}) or {}).get("updated") or "")


def make_plan(tickers: list[dict], meta: dict, base: Path | None = None, now: datetime | None = None,
              max_fetch: int = MAX_FETCH, min_age_h: float = MIN_AGE_H) -> set[str]:
    """Které tickery smí tento běh stahovat: jen ty se zprávami (scope.wants_news), archiv starší
    než `min_age_h`, nejstarší napřed, nejvýš `max_fetch`. Zbytek se obslouží z archivu
    a přijde na řadu v dalším běhu (rotace)."""
    now = now or datetime.now(timezone.utc)
    lim = (now - timedelta(hours=min_age_h)).isoformat()
    cand = []
    for t in tickers:
        s = t.get("symbol") or ""
        m = meta.get(s) or {}
        if not scope.wants_news(s, t, m):
            continue
        u = _updated(s, base)
        if u and u >= lim:
            continue
        cand.append((u, s))
    cand.sort()  # "" (nikdy nestaženo) první, pak nejstarší
    return {s for _, s in cand[:max_fetch]}


_wl: tuple[dict, dict] | None = None   # (watchlist {symbol: položka}, meta) – načte se 1× za proces


def _watchlist() -> tuple[dict, dict]:
    global _wl
    if _wl is None:
        try:
            from .util import load_config
            cfg = {t["symbol"]: t for t in load_config()["tickers"]}
        except Exception as e:
            log(f"news: watchlist nejde načíst ({e}) – bez plánu")
            cfg = {}
        _wl = (cfg, read_json(DATA / "meta.json", {}) or {})
    return _wl


def _ensure_plan() -> set[str] | None:
    """Plán z watchlistu a data/meta.json (spočte se 1× za proces). None = watchlist není k dispozici."""
    global _plan
    cfg, meta = _watchlist()
    if not cfg:
        return None
    if _plan is None:
        _plan = make_plan(list(cfg.values()), meta)
    return _plan


def reset_run() -> None:
    """Nový běh (testy / dlouho žijící proces): zapomene plán, rozpočet a stav Google."""
    global _plan, _budget, _google_off, _cz_cache, _wl
    _plan, _budget, _google_off, _cz_cache, _wl = None, None, False, None, None


def from_archive(symbol: str, n: int = 8, days: int = 10, base: Path | None = None) -> list[dict]:
    """Zprávy z archivu (bez sítě) – pro tickery, na které v tomto běhu nezbyl rozpočet."""
    lim = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    items = [c for c in load_archive(symbol, base) if (c.get("published") or "") >= lim]
    items.sort(key=lambda c: c.get("published") or "", reverse=True)
    return [{k: c.get(k) for k in ("title", "url", "source", "published", "score", "n_src")} for c in items[:n]]


def may_fetch(symbol: str) -> bool:
    """Smí tento ticker v tomto běhu na síť? (plán, časový strop, Google neblokuje)."""
    global _budget
    if _google_off:
        return False
    if _budget is None:
        _budget = scope.Budget(seconds=TIME_CAP, count=MAX_FETCH)
    plan = _ensure_plan()
    if plan is not None and symbol not in plan:
        return False
    return _budget.take()


# ---------------------------------------------------------------- veřejné API pro build.py
def fetch(symbol: str, name: str | None, n: int = 8, days: int = 10, archive: bool = True) -> list[dict]:
    """Titulky k tickeru. Indexy, kurzy, futures a pákové produkty → [] (bez sítě).
    Mimo plán / po vyčerpání rozpočtu běhu → poslední zprávy z archivu."""
    if symbol.endswith(".PR"):
        days = 30  # malé české firmy mají za týden 0–2 zprávy
    cfg, meta = _watchlist()
    if not scope.wants_news(symbol, cfg.get(symbol), meta.get(symbol), name):
        return []
    if not may_fetch(symbol):
        return from_archive(symbol, n, days)
    base = symbol.split(".")[0].split("-")[0]
    is_us = "." not in symbol and "-" not in symbol and not symbol.startswith("^")
    items = []
    # Google News: firma + ticker (u ETF stačí název)
    q = QUERIES.get(symbol) or (f'"{name}"' if name else base)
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
    # i prázdný výsledek posune „updated“ archivu – jinak by ticker bez zpráv věčně předbíhal rotaci
    if archive and (items or not _google_off):
        try:
            update_archive(symbol, items, ign)
        except Exception:
            pass  # archiv je bonus, zprávy na detailu musí jít i bez něj
    lim = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    cl = [c for c in cluster(items, ign) if (c.get("published") or "9") >= lim]
    cl.sort(key=lambda c: c.get("published") or "", reverse=True)
    return [{k: c.get(k) for k in ("title", "url", "source", "published", "score", "n_src")} for c in cl[:n]]
