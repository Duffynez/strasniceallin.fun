"""Důležité události firem mimo běžné americké hlášení 8-K. Jen zdarma a bez klíče.

Není to samostatné rozšíření v build.EXTENSIONS: volá ho x_secwarn a události přidá do x_secwarn.json.
  LVMH (MC.PA)        – francouzský úřední registr info-financiere.gouv.fr (otevřená data, 10 000 dotazů/den)
  CSG (CSG.AS)        – nizozemský registr vnitřních informací AFM (veřejný export CSV)
  Rheinmetall (RHM.DE)– seznam ad hoc oznámení na webu firmy (jen pokud to dovoluje robots.txt)
  všechny akcie       – zpráva, o které píše víc médií najednou (archiv data/news_archive, nic se nestahuje)
  US akcie            – zastavení obchodování (RSS Nasdaq Trader; běžné pauzy kvůli výkyvu ceny se ignorují)
Ukládá se jen datum, titulek a odkaz: data/eucorp.json. Chyba jednoho zdroje ostatní neshodí.
"""
from __future__ import annotations

import csv
import html as htmlmod
import io
import json
import re
import urllib.parse as up
import urllib.robotparser
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta

from .util import http_get, log, read_json, write_json

UA = "invest-dashboard/1.0 (personal, non-commercial)"
CACHE_NAME = "eucorp.json"
EVERY_H = 6
KEEP_DAYS = 400
ROWS_V = 3             # změna parseru → zdroj se stáhne znovu
NEWS_DAYS, NEWS_MIN_OUTLETS, NEWS_MAX = 30, 3, 4

FR_API = "https://www.info-financiere.gouv.fr/api/explore/v2.1/catalog/datasets/flux-amf-new-prod"
AFM_CSV = "https://www.afm.nl/export.aspx?type=fb94a1d1-ee14-4103-b6ca-02ad6ec9d8b6&format=csv"
AFM_PAGE = "https://www.afm.nl/en/sector/registers/meldingenregisters/openbaarmaking-voorwetenschap"
RHM_PAGE = "https://www.rheinmetall.com/en/investor-relations/intern/publications/ad-hoc-announcements"
HALTS = "https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts"

# ---------------------------------------------------------------- o čem oznámení je
# rutina, která nikoho nezajímá (zpětný odkup, počty hlasů, obchody manažerů, „dokument je k dispozici“)
ROUTINE = re.compile(
    r"own shares|share (?:repurchase|buy.?back)|buy.?back|voting rights|share capital and|persons discharging|"
    r"managers.{0,20}transactions|trading in .{0,40}shares by|articles of association|liquidity contract|"
    r"rachat d.actions|actions propres|droits de vote|contrat de liquidit|mise à disposition|"
    r"monthly (?:revenue|sales)|revenue report for|annual general meeting|assembl[ée]e g[ée]n[ée]rale|"
    r"financial calendar|calendrier", re.I)
# kód: (co se stalo, proč na tom záleží, závažnost 0–3, vzor). Pořadí = priorita.
TOPICS: dict[str, tuple[str, str, int, str]] = {
    "insolvence": ("Insolvence nebo nesplácení dluhů",
                   "Akcionáři při úpadku často přijdou o většinu peněz.", 3,
                   r"\binsolven|bankrupt|chapter 11|default on|redressement judiciaire"),
    "vyhled_nahoru": ("Firma zlepšila výhled", "Firma čeká lepší rok, než dosud slibovala.", 0,
                      r"(?:guidance|outlook|forecast)\b[^.]{0,60}\b(?:rais|increas|upgrad|lift)\w*|"
                      r"\b(?:rais|increas|upgrad|lift)\w*\b[^.]{0,40}\b(?:guidance|outlook|forecast)"),
    "vyhled_dolu": ("Firma zhoršila výhled",
                    "Firma čeká horší rok, než dosud slibovala. Cena na to často reaguje prudce.", 2,
                    r"(?:guidance|outlook|forecast|prévisions?)\b[^.]{0,60}\b(?:lower|cut|reduc|withdraw|abaiss)\w*|"
                    r"\b(?:lower|cut|reduc|withdraw)\w*\b[^.]{0,40}\b(?:guidance|outlook|forecast)|profit warning"),
    "vyhled_zmena": ("Firma upravila výhled",
                     "Firma změnila, jaký rok čeká. Jestli k lepšímu, nebo k horšímu, je v oznámení.", 1,
                     r"(?:guidance|outlook|forecast)\b[^.]{0,60}\b(?:revis\w+|narrow\w*|adjusts?)\b|"
                     r"\b(?:revis\w+|narrow\w*|adjusts?|update (?:on|of))\b[^.]{0,40}\b(?:guidance|outlook|forecast)"),
    "propousteni": ("Propouštění nebo velká reorganizace",
                    "Jednorázově to stojí peníze, později to může snížit náklady. Často to ukazuje na slabší poptávku.", 1,
                    r"layoffs?|job cuts|workforce reduction|restructuring|reduc\w+ .{0,30}(?:workforce|positions)|"
                    r"company.wide transformation|plan social"),
    "studie": ("Výsledek studie nebo rozhodnutí o léku",
               "U farmaceutických firem rozhoduje o budoucích tržbách.", 0,
               r"phase [123]|clinical trial|\btrial\b.{0,60}(?:result|endpoint|achiev|demonstrat|fail)|"
               r"(?:FDA|EMA|CHMP|European Commission).{0,60}(?:approv|reject|opinion|submi)|complete response letter"),
    "utok": ("Kybernetický útok nebo únik dat", "Může zastavit provoz, stát peníze nebo vést k žalobám.", 2,
             r"unauthori[sz]ed access|data breach|cyber.?(?:attack|security incident|incident)|ransomware"),
    "investice": ("Velká investice do výroby", "Stojí hodně peněz předem, tržby přinese až za několik let.", 0,
                  r"plan to build|investment plan|(?:new|build\w*) .{0,40}(?:\bfab\b|factory|plant)\b"),
    "akcie": ("Vydání nových akcií nebo dluhopisů",
              "Nové akcie zmenší podíl těch dosavadních, nové dluhopisy zvýší dluh.", 1,
              r"capital increase|new shares|share offering|convertible|rights issue|augmentation de capital|"
              r"bond (?:issue|offering)|(?:notes|bonds) offering|emission obligataire"),
    "akvizice": ("Nákup, prodej nebo spojení firmy",
                 "Mění velikost firmy, její dluh i to, na čem vydělává.", 0,
                 r"acqui(?:re|res|red|sition)|merger|takeover|spin.?off|divest|(?:sell|sale|disposal) of|"
                 r"to sell|sells? (?:its|activities)|joint venture|invest(?:ment|s) in\b|cession|rachat de"),
    "vedeni": ("Změna ve vedení firmy", "Nový šéf často mění strategii, náhlý odchod bývá varování.", 1,
               r"(?:chief executive|chief financial|\bCEO\b|\bCFO\b|chair(?:man|woman)?|executive board|executive management)"
               r".{0,80}(?:step|resign|appoint|succe|depart|leav|new|change)|"
               r"(?:appoint|nam)\w*.{0,60}(?:chief executive|chief financial|\bCEO\b|\bCFO\b|chair)|nomination de"),
    "soud": ("Soud, vyšetřování nebo pokuta", "Může skončit pokutou, odškodněním nebo omezením prodeje.", 1,
             r"lawsuit|litigation|investigation|antitrust|\bfine[sd]?\b|settlement (?:with|of)|enquête|condamn"),
    "zakazka": ("Velká zakázka nebo její zrušení", "Ovlivní tržby na několik let dopředu.", 0,
                r"contract|framework agreement|\border\b|cancellation of"),
    "vysledky": ("Hospodářské výsledky", "Ukazují, jak firma skutečně vydělává.", 0,
                 r"(?:financial|annual|half.year|interim|quarter\w*|first.half|full.year|Q[1-4]|H[12]|9M).{0,50}(?:results?|report|figures|expectations)|"
                 r"trading statement|\bQ[1-4] 20\d\d update|preliminary .{0,40}(?:figures|results|margin)|results for|chiffre d.affaires|résultats|ventes"),
    "dividenda": ("Dividenda", "Kolik peněz firma vyplatí akcionářům.", 0, r"dividend"),
}
_T = {k: re.compile(v[3], re.I | re.S) for k, v in TOPICS.items()}


def topic(title: str) -> str | None:
    """Kód tématu podle titulku; rutina a nerozpoznané → None."""
    if ROUTINE.search(title or ""):
        return None
    same = re.search(r"\b(?:reaffirm|confirm|maintain|unchanged|reiterat)", title or "", re.I)   # výhled beze změny
    return next((k for k, rx in _T.items() if rx.search(title or "") and not (same and k.startswith("vyhled"))), None)


def event(code: str, d: str, url: str | None, src: str, title: str, acc: str | None = None, form: str | None = None) -> dict:
    lab, why, sev, _ = TOPICS[code]
    return {"date": d, "form": form or "oznámení", "acc": acc or "", "url": url or "", "code": code,
            "label": lab, "why": why, "sev": sev, "info": sev == 0, "title": title, "src": src}


# ---------------------------------------------------------------- pomůcky
def iso(s: str | None) -> str | None:
    """Datum z různých formátů → YYYY-MM-DD (den před měsícem, jak píší evropské weby)."""
    s = (s or "").strip()
    m = re.match(r"(\d{4})-(\d\d)-(\d\d)", s)
    if m:
        y, mo, d = map(int, m.groups())
    else:
        m = re.match(r"(\d{1,2})[./-](\d{1,2})[./-](\d{4})", s)
        if m:
            d, mo, y = map(int, m.groups())
        else:
            m = re.match(r"(\d{1,2})\s+([a-z]{3})[a-z.]*\s+(\d{4})", s, re.I)
            mon = {"jan": 1, "feb": 2, "mar": 3, "maa": 3, "mrt": 3, "apr": 4, "may": 5, "mei": 5, "jun": 6, "jul": 7,
                   "aug": 8, "sep": 9, "oct": 10, "okt": 10, "nov": 11, "dec": 12}
            if not m or m[2].lower() not in mon:
                return None
            d, mo, y = int(m[1]), mon[m[2].lower()], int(m[3])
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


def text_of(raw: bytes) -> str:
    for enc in ("utf-16",) if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def _plain(s: str) -> str:
    return re.sub(r"\s+", " ", htmlmod.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


# ---------------------------------------------------------------- zdroje (parsování zvlášť kvůli testům)
def parse_afm(raw: bytes, company: str) -> list[dict]:
    """CSV export AFM → řádky dané firmy. Oddělovač i jazyk hlavičky se poznají."""
    txt = text_of(raw)
    head = txt.split("\n", 1)[0]
    delim = max(";,\t|", key=head.count)
    rows = list(csv.reader(io.StringIO(txt), delimiter=delim))
    if not rows:
        raise ValueError("AFM: prázdný export")
    h = [c.strip().lower() for c in rows[0]]
    col = lambda rx: next((i for i, c in enumerate(h) if re.search(rx, c)), None)
    cd, cn, ct = col(r"dat"), col(r"name|naam|issuer|instelling|onderneming"), col(r"titl|titel|subject|onderwerp")
    if None in (cd, cn, ct):
        raise ValueError(f"AFM: neznámé sloupce {h[:8]}")
    rx, out = re.compile(company, re.I), []
    for r in rows[1:]:
        if len(r) <= max(cd, cn, ct) or not rx.search(r[cn]):
            continue
        d = iso(r[cd])
        if d and r[ct].strip():
            out.append({"date": d, "title": r[ct].strip(), "url": AFM_PAGE})
    return out


def parse_rhm(raw: bytes) -> list[dict]:
    """Stránka ad hoc oznámení: odkazy /ir-data/… a k nim nejbližší datum DD/MM/YYYY."""
    s = re.sub(r"<!--.*?-->", "", htmlmod.unescape(text_of(raw)), flags=re.S)   # datum bývá rozsekané komentáři / entitami
    dates = [(m.start(), iso(m[0])) for m in re.finditer(r"\b\d{2}[/.]\d{2}[/.]20\d\d\b", s)]
    links = [(m.start(), m.end(), m[1], m[2]) for m in re.finditer(
        r'<a\b[^>]*href="([^"]*/ir-data/[^"]+)"[^>]*>(.*?)</a>', s, re.S | re.I)]
    if not dates or not links:
        raise ValueError("Rheinmetall: seznam oznámení na stránce není")
    inside = bool(re.search(r"\d{2}[/.]\d{2}[/.]20\d\d", links[0][3]))
    before = dates[0][0] < links[0][0]
    out, seen = [], set()
    for a, b, href, inner in links:
        if href in seen:
            continue
        if inside:
            ds = [d for p, d in dates if a <= p < b]
        elif before:
            ds = [d for p, d in dates if p < a][-1:]
        else:
            ds = [d for p, d in dates if p >= b][:1]
        if not ds or not ds[0]:
            continue
        t = re.sub(r"^\W*\d{2}[/.]\d{2}[/.]20\d\d\W*", "", _plain(inner))
        slug = re.sub(r"_+", " ", href.split("/ir-data/")[1].split("/")[0].split("__", 1)[-1]).strip()
        if len(t) < 20:
            t = slug[:1].upper() + slug[1:]
        seen.add(href)
        out.append({"date": ds[0], "title": t, "url": up.urljoin(RHM_PAGE, href)})
    if len(out) > 2 and len({r["date"] for r in out}) == 1:    # chytili jsme datum odjinud ze stránky – radši nic než špatné datum
        a = links[0][0]
        raise ValueError(f"Rheinmetall: data u oznámení nenalezena, okolí odkazu: {s[max(0, a - 500):links[0][1] + 500]!r}")
    return out


def fr_fields(schema: dict) -> dict:
    """Ze schématu datové sady vybere názvy polí (ISIN, titulek, datum, odkaz)."""
    fs = schema.get("fields") or (schema.get("dataset") or {}).get("fields") or []
    names = [f["name"] for f in fs]
    pick = lambda *rxs: next((n for rx in rxs for n in names if re.search(rx, n, re.I)), None)
    dates = [f["name"] for f in fs if str(f.get("type", "")).startswith("date")]
    out = {"isin": pick(r"cd_isi", r"isin"), "title": pick(r"inf_tit", r"titre", r"title"),
           "date": next((n for n in dates if re.search(r"amf|emt|dif|pub", n, re.I)), dates[0] if dates else None)
           or pick(r"dat_amf", r"date"),
           "url": pick(r"url_de_recup", r"^url", r"url")}   # ostatní url_* jsou weby firmy
    if not (out["isin"] and out["title"] and out["date"]):
        raise ValueError(f"info-financiere: neznámá pole {names[:40]}")
    return out


def parse_fr(data: dict, f: dict) -> list[dict]:
    out = []
    for r in data.get("results") or []:
        d, t, u = iso(str(r.get(f["date"]) or "")), str(r.get(f["title"]) or "").strip(), r.get(f["url"]) if f["url"] else None
        if not (isinstance(u, str) and u.startswith("http")):
            u = next((v for v in r.values() if isinstance(v, str) and v.startswith("http")), None)
        if d and t:
            out.append({"date": d, "title": t, "url": u if isinstance(u, str) and u.startswith("http")
                        else "https://www.info-financiere.gouv.fr/"})
    return out


# zastavení obchodování: kód → (co se stalo, závažnost). Krátké pauzy kvůli výkyvu ceny (LUDP, T5, M) jsou běžné.
HALT = {"T1": ("Obchodování zastaveno, čeká se na důležitou zprávu", 2),
        "T12": ("Obchodování zastaveno, burza chce od firmy vysvětlení", 3),
        "H4": ("Obchodování zastaveno, firma neplní pravidla burzy", 3),
        "H9": ("Obchodování zastaveno, firma nepodala povinné výkazy", 3),
        "H10": ("Obchodování zastavil americký úřad SEC", 3),
        "H11": ("Obchodování zastaveno na žádost úřadů", 3),
        "D": ("Akcie byla z burzy vyřazena", 3)}


def parse_halts(raw: bytes, symbols: set[str]) -> list[dict]:
    out = []
    for it in ET.fromstring(raw).iter("item"):
        v = {c.tag.rsplit("}", 1)[-1]: (c.text or "").strip() for c in it}
        s, code = v.get("IssueSymbol", "").upper(), v.get("ReasonCode", "").upper()
        m = re.match(r"(\d\d)/(\d\d)/(\d{4})", v.get("HaltDate", ""))
        if s in symbols and code in HALT and m:
            out.append({"symbol": s, "code": code, "date": f"{m[3]}-{m[1]}-{m[2]}"})
    return out


# ---------------------------------------------------------------- stahování
def _get(url: str) -> bytes:
    return http_get(url, headers={"User-Agent": UA}, timeout=30, retries=2)


def _fr() -> list[dict]:
    sch = json.loads(_get(FR_API))
    f = fr_fields(sch)
    log(f"info-financiere: {f}; pole: {[x.get('name') for x in sch.get('fields') or []]}")
    q = up.urlencode({"where": f'{f["isin"]}="FR0000121014"', "order_by": f'{f["date"]} desc', "limit": 100})
    return parse_fr(json.loads(_get(f"{FR_API}/records?{q}")), f)


def _rhm() -> list[dict]:
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(text_of(_get("https://www.rheinmetall.com/robots.txt")).splitlines())
    if not rp.can_fetch(UA, RHM_PAGE):
        raise PermissionError("Rheinmetall: robots.txt stahování nedovoluje")
    return parse_rhm(_get(RHM_PAGE))


# symbol → (funkce, popis zdroje, ponechat i nerozpoznané? – u vnitřních informací je důležité vše)
SOURCES = {"MC.PA": (_fr, "francouzský registr info-financiere.gouv.fr", False),
           "CSG.AS": (lambda: parse_afm(_get(AFM_CSV), r"\bCSG\b|czechoslovak group"), "nizozemský registr AFM", True),
           "RHM.DE": (_rhm, "oznámení na rheinmetall.com", True)}


def refresh(cache: dict, symbols: set[str], halt_symbols: set[str], now: datetime, today: date) -> list[str]:
    errs, cut = [], (today - timedelta(days=KEEP_DAYS)).isoformat()
    firms = cache.setdefault("firms", {})
    for s, (fn, _, _) in SOURCES.items():
        e = firms.get(s) or {}
        e = e if e.get("v") == ROWS_V else {}
        try:
            fresh = (now - datetime.fromisoformat(e["updated"])).total_seconds() < EVERY_H * 3600
        except Exception:
            fresh = False
        if s not in symbols or fresh:
            continue
        try:
            rows = fn()
            firms[s] = {"v": ROWS_V, "updated": now.replace(microsecond=0).isoformat(), "found": len(rows),
                        "rows": sorted((r for r in rows if r["date"] >= cut), key=lambda r: r["date"], reverse=True)[:150]}
        except Exception as ex:
            firms[s] = e            # staré řádky nechat, řádky ze staré verze parseru zahodit
            errs.append(f"{s}: {ex}")
    halts = [h for h in cache.get("halts") or [] if h["date"] >= cut]
    if halt_symbols:
        try:
            halts += [h for h in parse_halts(_get(HALTS), halt_symbols) if h not in halts]
        except Exception as ex:
            errs.append(f"Nasdaq: {ex}")
    cache["halts"] = halts
    return errs


# ---------------------------------------------------------------- sestavení
def firm_events(cache: dict, symbols: set[str], today: date, show_days: int = 365) -> dict[str, list[dict]]:
    cut, out = (today - timedelta(days=show_days)).isoformat(), {}
    for s, (_, src, keep_all) in SOURCES.items():
        if s not in symbols:
            continue
        for r in ((cache.get("firms") or {}).get(s) or {}).get("rows") or []:
            if r["date"] < cut:
                continue
            code = topic(r["title"])
            if code and any(e["date"] == r["date"] and e["code"] == code for e in out.get(s, [])):
                continue                 # totéž oznámení v druhém jazyce
            if code:
                out.setdefault(s, []).append(event(code, r["date"], r["url"], src, r["title"]))
            elif keep_all and not ROUTINE.search(r["title"]):
                out.setdefault(s, []).append({
                    **event("zakazka", r["date"], r["url"], src, r["title"]), "code": "oznameni",
                    "label": "Mimořádné oznámení firmy",
                    "why": "Firma ho musí zveřejnit hned, protože může pohnout cenou akcie."})
    for h in cache.get("halts") or []:
        if h["symbol"] in symbols and h["date"] >= cut:
            lab, sev = HALT[h["code"]]
            out.setdefault(h["symbol"], []).append({
                "date": h["date"], "form": "burza", "acc": "", "code": "halt", "label": lab, "sev": sev, "info": False,
                "why": "Dokud pauza trvá, akcii nejde koupit ani prodat.", "title": "", "src": "Nasdaq Trader",
                "url": "https://www.nasdaqtrader.com/Trader.aspx?id=TradeHalts"})
    return out


# zprávy: téma z news.KEYWORDS → (kód, přísnější podmínka na titulek)
NEWS_RULES = (
    ("insolvence", re.compile(r"files? for (?:bankruptcy|chapter 11|insolvency)|declares? bankruptcy|insolvency filing", re.I)),
    ("soud", re.compile(r"\bsue[sd]\b|lawsuit|\bprobe[sd]?\b|investigat|antitrust|\bfine[sd]\b|settle[sd]?\b|settlement|\brecall", re.I)),
    ("vedeni", re.compile(r"\b(?:CEO|CFO|chief executive|chair(?:man|woman)?)\b.{0,40}\b(?:steps? down|resigns?|to leave|ousted|fired|departs?|retires?|replaced)|"
                          r"\b(?:names?|appoints?)\b.{0,50}\b(?:CEO|CFO|chief executive|chair)", re.I)),
    ("propousteni", re.compile(r"\blay(?:s|ing)? off|layoffs|job cuts|cut(?:s|ting)? [\d,]+ (?:jobs|positions)", re.I)),
    ("akvizice", re.compile(r"\b(?:to|will) (?:buy|acquire)\b(?! (?:in|for|now|before|and|right)\b)|completes? .{0,40}acquisition|\bacquires?\b|acquisition of|merger|takeover|spin.?off", re.I)),
)
# názory, spekulace a hromadné přehledy nejsou událost
NEWS_SKIP = re.compile(r"\b(?:could|may|might|warns?|warned|should you|what if|last chance|investor alert|here.s|why)\b|\?|stock market today|formers?\b.{0,30}CEO|"
                       r"\bstocks\b|deadline|claim|collection|\bchips\b", re.I)
# jak se firmě říká v titulcích, když to není první slovo názvu z watchlistu ani ticker
NEWS_NAMES = {"GOOG": ["google", "alphabet"], "SMCI": ["super micro", "supermicro"], "MSTR": ["microstrategy", "strategy inc"],
              "MC.PA": ["lvmh"], "HPE": ["hewlett packard enterprise"], "CSG.AS": ["csg", "czechoslovak group"],
              "AMAT": ["applied materials"], "RKLB": ["rocket lab"], "XOM": ["exxon", "exxonmobil"], "LLY": ["eli lilly", "lilly"],
              "BRK-B": ["berkshire"]}


def _name_rx(symbol: str, name: str | None) -> re.Pattern:
    words = NEWS_NAMES.get(symbol) or [w for w in [(name or "").split(" ")[0]] if len(w) > 2]
    base = symbol.split(".")[0]
    return re.compile("|".join([rf"\b{re.escape(w)}\b" for w in words] + ([rf"\({re.escape(base)}\)"])), re.I)


def news_events(items: list[dict], today: date, symbol: str = "", name: str | None = None) -> list[dict]:
    """Příběhy, o kterých za posledních 30 dní psala aspoň 3 média; podobné titulky téhož tématu do 4 dnů = 1 událost."""
    from . import news
    cut = (today - timedelta(days=NEWS_DAYS)).isoformat()
    found: list[dict] = []
    nrx = _name_rx(symbol, name)
    for it in sorted(items, key=lambda x: x.get("published") or ""):
        d, t = (it.get("published") or "")[:10], it.get("title") or ""
        if d < cut or NEWS_SKIP.search(t) or news.CLICKBAIT.search(t):
            continue
        who = nrx.search(t)          # firma musí být přímo v titulku, jinak jde o zprávu o někom jiném
        if not who:
            continue
        code, m = next(((k, m) for k, rx in NEWS_RULES if (m := rx.search(t))), (None, None))
        if not code or (code == "akvizice" and who.start() > m.start()):
            continue
        outlets = set(it.get("outlets") or [it.get("source") or ""])
        hit = next((g for g in found if g["code"] == code and
                    (date.fromisoformat(d) - date.fromisoformat(g["last"])).days <= 4), None)
        if hit:
            hit["outlets"] |= outlets
            hit["last"] = d
            if len(outlets) > hit["n"]:
                hit.update(n=len(outlets), title=t, url=it.get("url"))
        else:
            found.append({"code": code, "date": d, "last": d, "n": len(outlets), "title": t, "url": it.get("url"), "outlets": outlets})
    out = [{**event(g["code"], g["date"], g["url"], "zprávy", g["title"], form="zprávy"), "n_src": len(g["outlets"]),
            **({} if g["code"] == "insolvence" else {"sev": 0, "info": True})}   # zpráva není úřední hlášení → bez ⚠
           for g in found if len(g["outlets"]) >= NEWS_MIN_OUTLETS]
    return sorted(out, key=lambda e: (e["sev"], e["date"]), reverse=True)[:NEWS_MAX]


def collect(ctx: dict, now: datetime, today: date, us: set[str]) -> tuple[dict[str, list[dict]], list[str]]:
    """{symbol: [události]} a seznam chyb."""
    from . import news, scope
    path = ctx["data"] / CACHE_NAME
    cache = read_json(path, {})
    cache = cache if isinstance(cache, dict) else {}
    symbols = {t.get("symbol") for t in ctx.get("tickers") or []}
    errs: list[str] = []
    if not ctx.get("fast"):
        errs = refresh(cache, symbols, us, now, today)
        write_json(path, cache, compact=False)
    ev = firm_events(cache, symbols, today)
    meta = ctx.get("meta") or {}
    for t in ctx.get("tickers") or []:
        s = t.get("symbol") or ""
        if (meta.get(s) or {}).get("quote_type") != "EQUITY" or not scope.wants_news(s, t, meta.get(s), t.get("name")):
            continue
        try:
            found = news_events(news.load_archive(s, ctx["data"] / "news_archive"), today, s, t.get("name"))
        except Exception as ex:
            errs.append(f"{s} zprávy: {ex}")
            continue
        if found:
            ev.setdefault(s, []).extend(found)
    for e in errs:
        log(f"eucorp: {e}")
    return ev, errs
