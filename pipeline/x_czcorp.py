"""České firmy na BCPP (*.PR): oficiální oznámení emitentů a firemní kalendář.

(a) Oznámení (výsledky, dividenda, vnitřní informace, změna podílu akcionářů, valná hromada…)
    - ČEZ: výpis „Aktuálně“ na cez.cz (server-side HTML, položky .../informacni-povinnost/<slug>-<id>)
    - všechny *.PR: Patria RSS (titulky emitentů ve tvaru „Komerční banka, a.s.: …“) – drží jen ~50
      posledních zpráv, proto se oznámení archivují v data/czcorp/announcements.json
    - záloha pro firmy bez vlastního parseru (KB – výpis na kb.cz je jen JavaScript): Google News RSS
      s tímtéž prefixem titulku
    kurzy.cz se NEPOUŽÍVÁ (zakazuje automatické stahování). Ukládá se jen datum, titulek, odkaz, kategorie.
(b) Firemní kalendář: navržená/schválená dividenda, rozhodný den, ex-date, výplata, valná hromada, výsledky
    - KB: tabulka „Financial calendar“ na kb.cz (EN, data M/D/YYYY)
    - pse.cz detail podle ISIN: poslední dividenda, ex-date, rozhodný den (křížová kontrola)
    - částka a termíny z textu oznámení o dividendě / valné hromadě (detail stažen jednou, cache)

Mapování firma → zdroje: COMPANIES níže; ve watchlist.yml lze u tickeru přepsat/vypnout:
    czcorp: {prefix: "MONETA Money Bank, a.s.", ir: null, calendar: null}   nebo   czcorp: off
Výstup: site/data/x_czcorp.json, ctx["cal_events"], ctx["alerts"] (pravidlo `cz_announcement`).
"""
from __future__ import annotations

import hashlib
import html as htmlmod
import re
import unicodedata
import urllib.parse as up
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from .util import http_get, log, now_iso, read_json, write_json

UA = "invest-dashboard/1.0 (personal, non-commercial)"
TIMEOUT = 20
ANN_EVERY_H = 6          # oznámení: nejvýš 1× za 6 h (build běží 3× denně)
CAL_EVERY_H = 72         # kalendář a pse.cz: 1× za 3 dny (mění se několikrát ročně)
KEEP_DAYS = 730          # archiv oznámení: 2 roky
ALERT_DAYS = 3           # upozornit jen na oznámení z posledních 3 dnů
ALERT_CATS = ["dividend", "results", "inside", "holders"]

PATRIA_RSS = "https://www.patria.cz/rss.xml"
GNEWS = "https://news.google.com/rss/search?q={q}&hl=cs&gl=CZ&ceid=CZ:cs"

# Výchozí mapování firem. prefix = začátek titulku oficiálního oznámení v Patria/Google News.
COMPANIES: dict[str, dict] = {
    "CEZ.PR": {"name": "ČEZ", "isin": "CZ0005112300", "prefix": ["ČEZ, a.s."], "ir": "cez",
               "ir_url": "https://www.cez.cz/cs/pro-investory/aktualne", "calendar": None,
               "calendar_url": "https://www.cez.cz/en/investors/ir-events-calendar", "gnews": False},
    "KOMB.PR": {"name": "Komerční banka", "isin": "CZ0008019106", "prefix": ["Komerční banka, a.s."], "ir": None,
                "ir_url": "https://www.kb.cz/cs/o-bance/pro-investory/novinky", "calendar": "kb",
                "calendar_url": "https://www.kb.cz/en/about-bank/for-investors/financial-calendar",
                "gnews": True},
    "MONET.PR": {"name": "MONETA Money Bank", "isin": "CZ0008040318", "prefix": ["MONETA Money Bank, a.s."]},
    "KOFOL.PR": {"name": "Kofola ČeskoSlovensko", "isin": "CZ0009000121", "prefix": ["Kofola ČeskoSlovensko a.s."]},
    "COLT.PR": {"name": "Colt CZ Group", "isin": "CZ0009008942", "prefix": ["Colt CZ Group SE"]},
    "ERBAG.PR": {"name": "Erste Group Bank", "isin": "AT0000652011", "prefix": ["Erste Group Bank AG"]},
}

CATS = {  # klíč -> popisek pro web
    "dividend": "dividenda", "results": "výsledky", "inside": "vnitřní informace", "holders": "akcionáři",
    "agm": "valná hromada", "management": "vedení", "mgr_tx": "transakce manažerů", "bonds": "dluhopisy",
    "other": "ostatní",
}
# pořadí = priorita (první shoda vyhrává); hledá se v textu bez diakritiky, malými písmeny
CAT_RULES = [
    ("mgr_tx", r"ridici pravomoc|manazersk\w* transakc|osob\w* s ridici"),
    ("holders", r"hlasovac\w* prav|zmen\w* podilu|podil\w* na hlasovac|oznameni o podilu|vyznamn\w* podil"
                r"|major holding|voting rights|nabidk\w* prevzet|povinn\w* nabidk|vytesn"),
    ("dividend", r"dividend|podil\w* na zisku|rozdeleni zisku"),
    ("inside", r"vnitrni informac|inside information|ad hoc"),
    ("results", r"vysledk|vyrocni zprav|pololetni zprav|ctvrtletn|financni zprav|results|hospodar"),
    ("agm", r"valn\w* hromad|general meeting"),
    ("bonds", r"dluhopis|urokov\w* vynos|kupon|emise|bond"),
    ("management", r"predstavenst|dozorci rad|generaln\w* reditel|clen\w* vedeni|odvolan|jmenovan|zvolil"),
]
MONTHS = {"ledna": 1, "unora": 2, "brezna": 3, "dubna": 4, "kvetna": 5, "cervna": 6, "cervence": 7,
          "srpna": 8, "zari": 9, "rijna": 10, "listopadu": 11, "prosince": 12}


# --------------------------------------------------------------------------- pomůcky
def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


def classify(text: str) -> str:
    t = fold(text)
    for cat, rx in CAT_RULES:
        if re.search(rx, t):
            return cat
    return "other"


def _text(html: str) -> str:
    """HTML -> čistý text; blokové prvky = nový řádek."""
    html = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html)
    html = re.sub(r"(?i)<br\s*/?>|</(p|div|li|tr|td|th|h\d|dt|dd|section|article)>", "\n", html)
    t = htmlmod.unescape(re.sub(r"<[^>]+>", " ", html)).replace("\xa0", " ")
    return "\n".join(re.sub(r"[ \t]+", " ", ln).strip() for ln in t.splitlines() if ln.strip())


def _d(y, m, d) -> str | None:
    try:
        return date(int(y), int(m), int(d)).isoformat()
    except (ValueError, TypeError):
        return None


# datum: 12/11/2026 (d/m), 12. 11. 2026, 12. listopadu 2026
DATE_RX = r"(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4})|(\d{1,2})\.\s*([a-zA-ZÀ-ž]+)\s+(\d{4})"


def parse_cz_date(s: str) -> str | None:
    m = re.search(DATE_RX, s)
    if not m:
        return None
    if m.group(1):
        return _d(m.group(3), m.group(2), m.group(1))
    mo = MONTHS.get(fold(m.group(5)))
    return _d(m.group(6), mo, m.group(4)) if mo else None


def _get(url: str) -> str:
    return http_get(url, headers={"User-Agent": UA}, timeout=TIMEOUT, retries=2, backoff=2).decode("utf-8", "replace")


def companies(ctx: dict) -> dict[str, dict]:
    """Mapování pro tickery *.PR z watchlistu; watchlist `czcorp:` přepisuje výchozí hodnoty."""
    out = {}
    for t in ctx.get("tickers") or []:
        sym = t.get("symbol", "")
        if not sym.endswith(".PR"):
            continue
        ov = t.get("czcorp")
        if ov in (False, "off", "no"):
            continue
        c = {"name": t.get("name") or sym[:-3], "isin": t.get("isin"), "prefix": [], "ir": None,
             "calendar": None, "gnews": False}
        c.update(COMPANIES.get(sym, {}))
        if isinstance(ov, dict):
            c.update(ov)
        if t.get("isin"):
            c["isin"] = t["isin"]
        if isinstance(c.get("prefix"), str):
            c["prefix"] = [c["prefix"]]
        if not c["prefix"]:  # obecná firma: prefix z názvu ve watchlistu / meta
            mn = ((ctx.get("meta") or {}).get(sym) or {}).get("name")
            c["prefix"] = [x for x in (c["name"], mn) if x]
        out[sym] = c
    return out


def match_prefix(title: str, prefixes: list[str]) -> str | None:
    """Vrátí titulek bez prefixu emitenta, pokud ho titulek má („ČEZ, a.s.: Pozvánka…“)."""
    ft = fold(title)
    for p in prefixes:
        fp = re.sub(r"[\s,.]+$", "", fold(p))
        core = re.escape(fp).replace(r"\ ", r"\s*").replace(r"\.", r"\.\s*")
        m = re.match(rf"\s*{core}[^:]{{0,25}}:\s*", ft)
        if m:
            return title[m.end():].strip()
    return None


# --------------------------------------------------------------------------- parsery
def parse_cez(html: str, base: str = "https://www.cez.cz") -> list[dict]:
    """Výpis cez.cz/cs/pro-investory/aktualne: odkazy na /informacni-povinnost/<slug>-<id> + nejbližší datum."""
    out, seen = [], set()
    for m in re.finditer(r'<a\b[^>]*href="([^"]*/informacni-povinnost/[^"#?]*?-(\d+))"[^>]*>(.*?)</a>', html, re.S | re.I):
        href, iid, inner = m.group(1), m.group(2), m.group(3)
        if iid in seen:
            continue
        title = _text(inner).replace("\n", " ").strip()
        ta = re.search(r'title="([^"]+)"', m.group(0))
        if (not title or len(title) < 8) and ta:
            title = htmlmod.unescape(ta.group(1))
        if not title:
            title = href.rsplit("/", 1)[-1].rsplit("-", 1)[0].replace("-", " ").capitalize()
        # datum: nejbližší ve výřezu před odkazem (karta), jinak za ním
        before = _text(html[max(0, m.start() - 700):m.start()])
        after = _text(html[m.end():m.end() + 400])
        ds = re.findall(r"\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4}", before)
        d = parse_cz_date(ds[-1]) if ds else parse_cz_date(after)
        if not d:
            continue
        seen.add(iid)
        out.append({"id": f"cez:{iid}", "date": d, "title": title, "url": up.urljoin(base, htmlmod.unescape(href)),
                    "src": "cez.cz"})
    return out


def parse_rss(xml: bytes | str, src: str) -> list[dict]:
    """RSS 2.0 -> [{title, url, published, desc}] (Patria, Google News)."""
    try:
        root = ET.fromstring(xml if isinstance(xml, bytes) else xml.encode("utf-8"))
    except ET.ParseError:
        return []
    out = []
    for it in root.iter("item"):
        title = htmlmod.unescape((it.findtext("title") or "").strip())
        se = it.find("source")
        if se is not None and se.text and title.endswith(" - " + se.text.strip()):
            title = title[: -len(se.text.strip()) - 3]
        try:
            pub = parsedate_to_datetime(it.findtext("pubDate") or "")
            pub = pub.astimezone(timezone.utc).isoformat() if pub.tzinfo else pub.isoformat()
        except Exception:
            pub = None
        desc = _text(htmlmod.unescape(it.findtext("description") or "")).replace("\n", " ")
        out.append({"title": title, "url": (it.findtext("link") or "").strip(), "published": pub,
                    "desc": desc[:600], "src": (se.text.strip() if se is not None and se.text else src)})
    return out


def rss_announcements(items: list[dict], comps: dict[str, dict], src: str) -> list[tuple[str, dict]]:
    """Z RSS vybere titulky s prefixem emitenta -> [(symbol, oznámení)]."""
    out = []
    for x in items:
        for sym, c in comps.items():
            rest = match_prefix(x["title"], c["prefix"])
            if rest is None or not rest:
                continue
            m = re.search(r"/(\d{5,})/", x["url"])
            iid = f"patria:{m.group(1)}" if src == "patria" and m else \
                f"{src}:{hashlib.sha1(fold(rest).encode()).hexdigest()[:12]}"
            out.append((sym, {"id": iid, "date": (x["published"] or now_iso())[:10], "title": rest,
                              "url": x["url"], "src": "Patria" if src == "patria" else (x.get("src") or "Google News"),
                              "desc": x.get("desc") or None}))
            break
    return out


def parse_kb_calendar(html: str) -> list[dict]:
    """KB „Financial calendar“ (EN, M/D/YYYY): [{date, kind, title}]."""
    lines = _text(html).splitlines()
    out = []
    drx = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
    for i, ln in enumerate(lines):
        m = drx.search(ln)
        if not m:
            continue
        d = _d(m.group(3), m.group(1), m.group(2))  # EN = měsíc/den/rok
        label = drx.sub("", ln).strip(" -–:|")
        if len(label) < 6:  # datum ve vlastní buňce -> popisek ve vedlejší
            cands = [lines[j] for j in (i + 1, i - 1) if 0 <= j < len(lines) and not drx.search(lines[j])]
            label = next((c for c in cands if cal_kind(c)), cands[0] if cands else "")
        k = cal_kind(label)
        if d and k:
            out.append({"date": d, "kind": k, "title": cz_title(k, label.strip())})
    seen, res = set(), []
    for e in out:
        if (e["date"], e["kind"]) not in seen:
            seen.add((e["date"], e["kind"]))
            res.append(e)
    return res


def cz_title(kind: str, label: str) -> str:
    """Anglický popisek z kalendáře KB -> český („Q1 2027 results“ -> „Výsledky za 1. čtvrtletí 2027“)."""
    t, y = fold(label), re.search(r"\b(20\d\d)\b", label)
    y = f" {y.group(1)}" if y else ""
    if kind == "results":
        for rx, cz in ((r"full[- ]year|annual", "za rok"), (r"half[- ]year|h1", "za 1. pololetí"),
                       (r"nine[- ]month|9m|q3", "za 1.–3. čtvrtletí"), (r"q1|first quarter", "za 1. čtvrtletí")):
            if re.search(rx, t):
                return f"Výsledky {cz}{y}"
        return "Výsledky" + y
    if kind == "agm":
        return "Valná hromada" + (" (navržený termín)" if re.search(r"propos|navrh", t) else "")
    return KIND_LABEL.get(kind, label)


def cal_kind(label: str) -> str | None:
    t = fold(label)
    if re.search(r"general meeting|valn\w* hromad", t):
        return "agm_record" if re.search(r"record|rozhodn", t) else "agm"
    if re.search(r"dividend", t):
        if re.search(r"payment|vyplat", t):
            return "div_pay"
        if re.search(r"record|rozhodn", t):
            return "div_record"
        if re.search(r"ex[- ]?d", t):
            return "ex_div"
        return None
    if re.search(r"results|vysledk", t):
        return "results"
    return None


def parse_pse_dividend(html: str) -> dict | None:
    """pse.cz/en/detail/<ISIN> blok Dividends (Last Dividend, Currency, Ex Date, Record Date)."""
    t = re.sub(r"\s+", " ", _text(html))
    amt = re.search(r"(?:Last Dividend|Poslední dividenda)\s*([\d  ]+(?:[,.]\d+)?)", t)
    if not amt:
        return None
    try:
        v = float(amt.group(1).replace(" ", "").replace(" ", "").replace(",", "."))
    except ValueError:
        return None
    cur = re.search(r"(?:Dividend Currency|Měna dividendy)\s*([A-Z]{3})", t)
    ex = re.search(r"(?:Dividend Ex Date|Ex-?dividendový den|Datum ex)\s*(\d{1,2}\.\s*\d{1,2}\.\s*\d{4})", t)
    rec = re.search(r"(?:Dividend Record Date|Rozhodný den)\s*(\d{1,2}\.\s*\d{1,2}\.\s*\d{4})", t)
    return {"dps": v, "currency": cur.group(1) if cur else "CZK",
            "ex": parse_cz_date(ex.group(1)) if ex else None, "record": parse_cz_date(rec.group(1)) if rec else None}


def extract_dividend(text: str) -> dict:
    """Z textu oznámení: částka na akcii, rozhodný den, ex-date, výplata, datum VH, stav (navrženo/schváleno)."""
    t = re.sub(r"\s+", " ", text)
    ft = fold(t)
    out: dict = {}
    m = re.search(r"(\d{1,4}(?:[ ,.]\d{1,2})?)\s*(?:kc|czk)\s*(?:\w+\s){0,2}?(?:na|za)\s*(?:jednu\s*)?akci", ft) \
        or re.search(r"dividend\w*[^.]{0,60}?ve vysi\s*(\d{1,4}(?:[,.]\d{1,2})?)\s*(?:kc|czk)", ft) \
        or re.search(r"(?:czk|kc)\s*(\d{1,4}(?:[,.]\d{1,2})?)\s*per share", ft) \
        or re.search(r"(\d{1,4}(?:[,.]\d{1,2})?)\s*(?:czk|kc)\s*per share", ft)
    if m:
        try:
            out["dps"] = float(m.group(1).replace(" ", "").replace(",", "."))
        except ValueError:
            pass

    def near(rx):
        mm = re.search(r"(?:" + rx + r")[^.;]{0,90}?(" + DATE_RX + ")", ft)
        return parse_cz_date(mm.group(1)) if mm else None
    out["record"] = near(r"rozhodn\w* (?:den|dnem)\w*(?: pro (?:uplatneni )?(?:prav\w* na )?(?:vyplat\w* )?dividend\w*)?|record date")
    out["ex"] = near(r"ex[- ]?dividend\w*(?: den| date)?|den ex")
    out["pay"] = near(r"(?:splatnost|vyplat\w*) dividend\w*|payment date")
    out["agm"] = near(r"valn\w* hromad\w*(?: se kona| se bude konat| svolan\w*| konan\w*)?|general meeting")
    if re.search(r"(valn\w* hromad\w*|akcionar\w*) (schvalil|rozhodl)|schvalil\w* vyplat|approved", ft):
        out["status"] = "schváleno"
    elif out.get("dps") is not None:
        out["status"] = "navrženo"
    return {k: v for k, v in out.items() if v is not None}


# --------------------------------------------------------------------------- archiv
def merge(arch: list[dict], new: list[dict], today: date) -> tuple[list[dict], list[dict]]:
    """Sloučí nová oznámení do archivu (dedupe podle id i podle titulku+data). Vrátí (archiv, přidané)."""
    ids = {a["id"] for a in arch}
    keys = {(a["date"], fold(a["title"])[:80]) for a in arch}
    added = []
    for n in sorted(new, key=lambda x: 0 if x["src"] == "cez.cz" else 1):  # oficiální zdroj má přednost
        k = (n["date"], fold(n["title"])[:80])
        near_dup = any(abs((date.fromisoformat(a["date"]) - date.fromisoformat(n["date"])).days) <= 1
                       and fold(a["title"])[:60] == fold(n["title"])[:60] for a in arch[-60:] + added)
        if n["id"] in ids or k in keys or near_dup:
            continue
        n = {**n, "cat": classify(n["title"] + " " + (n.get("desc") or "")), "seen": today.isoformat()}
        ids.add(n["id"])
        keys.add(k)
        added.append(n)
    cut = (today - timedelta(days=KEEP_DAYS)).isoformat()
    res = sorted([a for a in arch + added if a["date"] >= cut], key=lambda a: (a["date"], a["id"]), reverse=True)
    return res[:300], added


def _hours_since(iso: str | None) -> float:
    if not iso:
        return 1e9
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(iso)).total_seconds() / 3600
    except ValueError:
        return 1e9


# --------------------------------------------------------------------------- run
def run(ctx: dict) -> dict:
    comps = companies(ctx)
    if not comps:   # žádný pražský ticker: bez sítě a bez cache, jen prázdný výstup (ať web nečte starý soubor)
        write_json(ctx["out"] / "x_czcorp.json", build_output({}, {}, {}, date.today()))
        return {"ok": True, "src": "–", "n": 0, "skipped": "žádné tickery *.PR"}
    ddir = ctx["data"] / "czcorp"
    st = read_json(ddir / "state.json", {}) or {}
    arch_all = read_json(ddir / "announcements.json", {}) or {}
    cal_all = read_json(ddir / "calendar.json", {}) or {}
    today = date.today()
    errs: list[str] = []
    net = not ctx.get("fast")

    # (a) oznámení
    if net and _hours_since(st.get("ann_fetched")) >= ANN_EVERY_H:
        found: dict[str, list[dict]] = {s: [] for s in comps}
        for sym, c in comps.items():
            if c.get("ir") == "cez":
                try:
                    found[sym] += parse_cez(_get(c.get("ir_url") or COMPANIES["CEZ.PR"]["ir_url"]))
                except Exception as e:
                    errs.append(f"cez.cz: {e}")
        try:
            for sym, a in rss_announcements(parse_rss(http_get(PATRIA_RSS, headers={"User-Agent": UA},
                                                               timeout=TIMEOUT, retries=2), "patria"), comps, "patria"):
                found[sym].append(a)
        except Exception as e:
            errs.append(f"patria: {e}")
        for sym, c in comps.items():
            if not c.get("gnews"):
                continue
            q = " OR ".join(f'"{p}"' for p in c["prefix"]) + " when:14d"
            try:
                items = parse_rss(http_get(GNEWS.format(q=up.quote_plus(q)), timeout=TIMEOUT, retries=2), "gnews")
                found[sym] += [a for s, a in rss_announcements(items, {sym: c}, "gnews")]
            except Exception as e:
                errs.append(f"google news {sym}: {e}")
        for sym, new in found.items():
            arch_all[sym], _ = merge(arch_all.get(sym, []), new, today)
        n_src = 1 + sum(1 for c in comps.values() if c.get("ir") == "cez") + sum(1 for c in comps.values() if c.get("gnews"))
        if len(errs) < n_src:  # aspoň jeden zdroj prošel
            st["ann_fetched"] = now_iso()

    # detail oznámení o dividendě / VH (jednou, cache v položce): částka a termíny
    if net:
        n_det = 0
        for sym, items in arch_all.items():
            for a in items:
                if a["cat"] not in ("dividend", "agm") or "det" in a or n_det >= 4:
                    continue
                if (today - date.fromisoformat(a["date"])).days > 400 or a.get("det_err", 0) >= 3:
                    a["det"] = {}
                    continue
                n_det += 1
                txt = a["title"] + " " + (a.get("desc") or "")
                if "news.google" not in a["url"]:
                    try:
                        txt += " " + _text(_get(a["url"]))[:20000]
                    except Exception as e:  # zkusí se znovu příště (max. 3×)
                        a["det_err"] = a.get("det_err", 0) + 1
                        errs.append(f"detail {a['id']}: {e}")
                        continue
                a["det"] = extract_dividend(txt)

    # (b) kalendář
    if net:
        for sym, c in comps.items():
            sk = f"cal:{sym}"
            if _hours_since(st.get(sk)) < CAL_EVERY_H:
                continue
            rec, ok = cal_all.setdefault(sym, {}), True
            if c.get("calendar") == "kb":
                try:
                    ev = parse_kb_calendar(_get(c["calendar_url"]))
                    if ev:
                        rec["calendar"] = ev
                        rec["calendar_src"] = c["calendar_url"]
                except Exception as e:
                    ok = False
                    errs.append(f"kb.cz kalendář: {e}")
            if c.get("isin"):
                try:
                    p = parse_pse_dividend(_get(f"https://www.pse.cz/en/detail/{c['isin']}"))
                    if p:
                        rec["pse"] = {**p, "url": f"https://www.pse.cz/detail/{c['isin']}", "fetched": now_iso()}
                except Exception as e:
                    ok = False
                    errs.append(f"pse.cz {sym}: {e}")
            # při chybě zkusit znovu za 12 h, jinak za CAL_EVERY_H
            st[sk] = now_iso() if ok else (datetime.now(timezone.utc) - timedelta(hours=CAL_EVERY_H - 12)
                                            ).replace(microsecond=0).isoformat()

    write_json(ddir / "announcements.json", arch_all, compact=False)
    write_json(ddir / "calendar.json", cal_all, compact=False)
    write_json(ddir / "state.json", st, compact=False)

    out = build_output(comps, arch_all, cal_all, today)
    write_json(ctx["out"] / "x_czcorp.json", out)

    ctx.setdefault("cal_events", []).extend(cal_events(out))
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "cz_announcement")
    except Exception:
        r = None
    if r:
        ctx.setdefault("alerts", {}).update(alerts_for(out, r, today))
    n = sum(len(v["announcements"]) for v in out["tickers"].values())
    res = {"ok": not errs or n > 0, "src": "cez.cz, Patria RSS, kb.cz, pse.cz", "n": n}
    if errs:
        res["err"] = "; ".join(errs[:4])
        log("czcorp:", res["err"])
    return res


def build_output(comps: dict, arch_all: dict, cal_all: dict, today: date) -> dict:
    t0 = today.isoformat()
    tick = {}
    for sym, c in comps.items():
        anns = arch_all.get(sym, [])
        cal = cal_all.get(sym, {})
        events = [{**e, "src": "kb.cz"} for e in cal.get("calendar", [])]
        pse = cal.get("pse")
        # navržená / schválená dividenda: nejnovější oznámení s částkou (do 13 měsíců)
        prop = None
        for a in anns:
            det = a.get("det") or {}
            if det.get("dps") is not None and (today - date.fromisoformat(a["date"])).days <= 400:
                prop = {"dps": det["dps"], "currency": "CZK", "status": det.get("status", "navrženo"),
                        "date": a["date"], "url": a["url"], "src": a["src"], "title": a["title"],
                        **{k: det[k] for k in ("record", "ex", "pay", "agm") if det.get(k)}}
                break
        if prop:
            for k, kind in (("record", "div_record"), ("ex", "ex_div"), ("pay", "div_pay"), ("agm", "agm")):
                if prop.get(k) and not any(e["kind"] == kind and e["date"] == prop[k] for e in events):
                    events.append({"date": prop[k], "kind": kind, "title": "", "src": prop["src"], "url": prop["url"]})
        if pse:
            # schválená dividenda z pse.cz potvrdí návrh (stejná částka, rozhodný den po oznámení)
            if prop and pse.get("record") and pse["record"] >= prop["date"] and abs(pse["dps"] - prop["dps"]) < 0.01:
                prop["status"] = "schváleno"
                prop.setdefault("record", pse["record"])
                prop.setdefault("ex", pse.get("ex"))
            for k, kind in (("ex", "ex_div"), ("record", "div_record")):
                if pse.get(k) and not any(e["kind"] == kind and e["date"] == pse[k] for e in events):
                    events.append({"date": pse[k], "kind": kind, "title": "", "src": "pse.cz", "url": pse.get("url")})
        for e in events:
            e["title"] = e.get("title") or KIND_LABEL.get(e["kind"], e["kind"])
        events.sort(key=lambda e: e["date"])
        tick[sym] = {
            "name": c.get("name"), "ir_url": c.get("ir_url"), "calendar_url": c.get("calendar_url"),
            "announcements": [{k: a.get(k) for k in ("date", "title", "url", "src", "cat")} for a in anns[:60]],
            "proposed_dividend": prop, "pse_dividend": pse,
            "events": [e for e in events if e["date"] >= (today - timedelta(days=200)).isoformat()],
            "upcoming": [e for e in events if e["date"] >= t0][:8],
        }
    return {"generated_at": now_iso(), "cats": CATS, "alert_cats": ALERT_CATS, "tickers": tick,
            "note": "Zdroje: cez.cz, kb.cz, pse.cz, Patria RSS, Google News. Jen titulky a odkazy; plné znění u emitenta."}


KIND_LABEL = {"agm": "Valná hromada", "agm_record": "Rozhodný den pro účast na VH", "div_record": "Rozhodný den dividendy",
              "ex_div": "Ex-dividend", "div_pay": "Výplata dividendy", "results": "Výsledky hospodaření"}
CAL_KIND = {"agm": "agm", "agm_record": "agm_record", "div_record": "div_record", "ex_div": "ex_div",
            "div_pay": "div_pay", "results": "earnings"}


def cal_events(out: dict) -> list[dict]:
    res = []
    for sym, r in out["tickers"].items():
        p = r.get("proposed_dividend")
        for e in r["events"]:
            title = f"{sym.split('.')[0]}: {e['title']}"
            if p and e["kind"] in ("div_record", "ex_div", "div_pay") and e["date"] >= p["date"]:
                title += f" ({_num(p['dps'])} Kč, {p['status']})"
            res.append({"date": e["date"], "title": title, "symbol": sym, "kind": CAL_KIND.get(e["kind"], e["kind"]),
                        "url": e.get("url") or r.get("calendar_url")})
    return res


def _num(x: float) -> str:
    return (f"{x:.2f}".rstrip("0").rstrip(".")).replace(".", ",")


def alerts_for(out: dict, r: dict, today: date) -> dict[str, str]:
    cats = r.get("categories") or ALERT_CATS
    days = int(r.get("days", ALERT_DAYS))
    cut = (today - timedelta(days=days)).isoformat()
    act = {}
    for sym, t in out["tickers"].items():
        for a in t["announcements"]:
            if a["cat"] in cats and a["date"] >= cut:
                key = f"cz_announcement:{sym}:{hashlib.sha1((a['url'] or a['title']).encode()).hexdigest()[:10]}"
                act[key] = f"📢 {t.get('name') or sym} ({CATS.get(a['cat'], a['cat'])}): {a['title'][:160]}"
        p = t.get("proposed_dividend")
        if p and "dividend" in cats and p["date"] >= cut:
            act[f"cz_announcement:{sym}:dps:{p['date']}:{p['dps']}"] = \
                f"💰 {t.get('name') or sym}: dividenda {_num(p['dps'])} Kč na akcii ({p['status']})"
    return act
