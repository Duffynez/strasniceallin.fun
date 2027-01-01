"""Tržní kalendář: zavřené burzy, zasedání FOMC/ECB/ČNB a US CPI/NFP -> x_marketcal.json + market.ics.

- Svátky burz se počítají pravidly (Velikonoce, „n-tý pondělek“, přesuny z víkendu). Pravidla jsou
  ověřená proti oficiálním seznamům burz pro 2026–2027 (viz testy). Mimořádné uzavírky -> EXTRA_CLOSED.
- FOMC a ECB: ručně ověřená tabulka + 1× týdně živý parse oficiálních stránek (cache data/marketcal/).
- ČNB, CPI, NFP: jen ruční tabulka (ČNB nemá strojový formát, BLS blokuje skripty 403).
Bez nové závislosti (stdlib + pandas není ani potřeba).
"""
from __future__ import annotations

import html as _html
import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from .events import _esc, _fold
from .util import http_get, log, now_iso, read_json, write_json

VERIFIED = "2026-12-10"  # kdy byly ruční tabulky naposledy ověřeny proti oficiálním zdrojům
HORIZON_DAYS = 190
UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"}

MARKETS = {
    "US": {"name": "USA (NYSE/Nasdaq)", "short": "NYSE", "tz": "America/New_York",
           "url": "https://www.nyse.com/trade/hours-calendars"},
    "XETRA": {"name": "Xetra (Frankfurt)", "short": "Xetra", "tz": "Europe/Berlin",
              "url": "https://cashmarket.deutsche-boerse.com/cash-en/trading/trading-calendar-and-trading-hours"},
    "LSE": {"name": "London Stock Exchange", "short": "LSE", "tz": "Europe/London",
            "url": "https://www.londonstockexchange.com/en/resources/markets-products/business-days"},
    "EURONEXT": {"name": "Euronext (Amsterdam, Paříž)", "short": "Euronext", "tz": "Europe/Paris",
                 "url": "https://www.euronext.com/en/trade/trading-hours-holidays"},
    "PSE": {"name": "Burza cenných papírů Praha", "short": "BCPP", "tz": "Europe/Prague",
            "url": "https://www.pse.cz/informace-o-obchodovani/kalendar-burzovnich-dni"},
}
# mimořádné uzavírky (státní smutek apod.), které pravidla neznají: {"US": {"2025-01-09": "Národní den smutku"}}
EXTRA_CLOSED: dict[str, dict[str, str]] = {}
# mimořádně otevřeno, ač pravidlo říká zavřeno
EXTRA_OPEN: dict[str, set[str]] = {}

# ---- ruční tabulky (ověřeno VERIFIED na oficiálních stránkách) ----
# FOMC: (1. den, 2. den = rozhodnutí 14:00 ET), * = s projekcemi (SEP)
FOMC = {"url": "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", "dates": [
    ("2026-12-08", "2026-12-09"),
    ("2027-01-26", "2027-01-27"), ("2027-03-16", "2027-03-17"), ("2027-04-27", "2027-04-28"),
    ("2027-06-08", "2027-06-09"), ("2027-07-27", "2027-07-28"), ("2027-09-14", "2027-09-15"),
    ("2027-10-26", "2027-10-27"), ("2027-11-16", "2027-11-17"), ("2028-01-25", "2028-01-26")]}
# ECB: 2. den měnověpolitického zasedání (rozhodnutí 14:15 SEČ, tisková konference 14:45)
ECB = {"url": "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html", "dates": [
    "2026-12-17", "2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10", "2027-07-22", "2027-09-09",
    "2027-10-28", "2027-12-16", "2028-02-03", "2028-03-23", "2028-05-04", "2028-06-08", "2028-07-20",
    "2028-09-07", "2028-10-11", "2028-12-07"]}
# ČNB: měnověpolitická jednání bankovní rady (rozhodnutí 14:30 Praha, TK 15:00)
CNB = {"url": "https://www.cnb.cz/cs/cnb-news/aktuality/Terminy-jednani-bankovni-rady-CNB-vnbsproce-2027/", "dates": [
    "2026-12-17", "2027-02-04", "2027-03-25", "2027-05-06", "2027-06-23", "2027-08-05", "2027-09-23",
    "2027-11-04", "2027-12-16"]}
# BLS (08:30 ET); bls.gov vrací skriptům 403 -> ručně, BLS zveřejňuje rozpis na další rok v říjnu
CPI = {"url": "https://www.bls.gov/schedule/news_release/cpi.htm", "dates": [
    "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14",
    "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"]}
NFP = {"url": "https://www.bls.gov/schedule/news_release/empSit.htm", "dates": [
    "2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04", "2027-07-02",
    "2027-08-06", "2027-09-03", "2027-10-08", "2027-11-05", "2027-12-03"]}


# ---------------- svátky burz ----------------
def easter(y: int) -> date:
    """Velikonoční neděle (gregoriánský kalendář, anonymní algoritmus)."""
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mo = (h + l - 7 * m + 114) // 31
    return date(y, mo, (h + l - 7 * m + 114) % 31 + 1)


def nth_weekday(y: int, m: int, wd: int, n: int) -> date:
    """n-tý den v týdnu (0 = pondělí) v měsíci; n = -1 poslední."""
    if n > 0:
        d = date(y, m, 1)
        return d + timedelta(days=(wd - d.weekday()) % 7 + 7 * (n - 1))
    d = date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)
    return d - timedelta(days=(d.weekday() - wd) % 7)


def _us_obs(d: date) -> date:
    return d - timedelta(days=1) if d.weekday() == 5 else d + timedelta(days=1) if d.weekday() == 6 else d


def _uk_subst(days: list[tuple[date, str]]) -> list[tuple[date, str]]:
    """UK: svátek o víkendu se přesouvá na nejbližší volný pracovní den."""
    out, taken = [], set()
    for d, n in days:
        x = d
        while x.weekday() >= 5 or x in taken:
            x += timedelta(days=1)
        taken.add(x)
        out.append((x, n + (" (náhradní den)" if x != d else "")))
    return out


def holidays(market: str, y: int) -> tuple[dict[str, str], dict[str, str]]:
    """-> (zavřeno {iso: název}, zkrácené obchodování {iso: popis}) pro pracovní dny roku y."""
    e = easter(y)
    gf, em = e - timedelta(days=2), e + timedelta(days=1)
    closed: list[tuple[date, str]] = []
    early: list[tuple[date, str]] = []
    if market == "US":
        nyd = date(y, 1, 1)
        if nyd.weekday() != 5:  # NYSE nepřesouvá Nový rok ze soboty na pátek
            closed.append((_us_obs(nyd), "Nový rok"))
        closed += [(nth_weekday(y, 1, 0, 3), "Den M. L. Kinga"), (nth_weekday(y, 2, 0, 3), "Presidents' Day"),
                   (gf, "Velký pátek"), (nth_weekday(y, 5, 0, -1), "Memorial Day"),
                   (nth_weekday(y, 9, 0, 1), "Labor Day"), (nth_weekday(y, 11, 3, 4), "Thanksgiving"),
                   (_us_obs(date(y, 7, 4)), "Den nezávislosti"), (_us_obs(date(y, 12, 25)), "Vánoce")]
        if y >= 2022:
            closed.append((_us_obs(date(y, 6, 19)), "Juneteenth"))
        early.append((nth_weekday(y, 11, 3, 4) + timedelta(days=1), "den po Thanksgiving, konec 13:00 ET"))
        for d, why in ((date(y, 7, 3), "před Dnem nezávislosti"), (date(y, 12, 24), "Štědrý den")):
            if d.weekday() <= 3:
                early.append((d, f"{why}, konec 13:00 ET"))
    elif market == "XETRA":
        closed += [(date(y, 1, 1), "Nový rok"), (gf, "Velký pátek"), (em, "Velikonoční pondělí"),
                   (date(y, 5, 1), "Svátek práce"), (date(y, 12, 24), "Štědrý den"), (date(y, 12, 25), "Vánoce"),
                   (date(y, 12, 26), "2. svátek vánoční"), (date(y, 12, 31), "Silvestr")]
    elif market == "EURONEXT":
        closed += [(date(y, 1, 1), "Nový rok"), (gf, "Velký pátek"), (em, "Velikonoční pondělí"),
                   (date(y, 5, 1), "Svátek práce"), (date(y, 12, 25), "Vánoce"), (date(y, 12, 26), "2. svátek vánoční")]
        early += [(date(y, 12, 24), "Štědrý den, konec 14:05"), (date(y, 12, 31), "Silvestr, konec 14:05")]
    elif market == "LSE":
        closed += _uk_subst([(date(y, 1, 1), "Nový rok")])
        closed += [(gf, "Velký pátek"), (em, "Velikonoční pondělí"), (nth_weekday(y, 5, 0, 1), "Early May Bank Holiday"),
                   (nth_weekday(y, 5, 0, -1), "Spring Bank Holiday"), (nth_weekday(y, 8, 0, -1), "Summer Bank Holiday")]
        closed += _uk_subst([(date(y, 12, 25), "Vánoce"), (date(y, 12, 26), "Boxing Day")])
        for d, why in ((date(y, 12, 24), "před Vánoci"), (date(y, 12, 31), "před Novým rokem")):
            while d.weekday() >= 5:  # o víkendu se zkrácený den posouvá na pátek (LSE 2028: 22. a 29. 12.)
                d -= timedelta(days=1)
            early.append((d, f"{why}, konec 12:30"))
    elif market == "PSE":
        for m, d, n in ((1, 1, "Nový rok"), (5, 1, "Svátek práce"), (5, 8, "Den vítězství"),
                        (7, 5, "Cyril a Metoděj"), (7, 6, "Jan Hus"), (9, 28, "Den české státnosti"),
                        (10, 28, "Vznik Československa"), (11, 17, "Den boje za svobodu a demokracii"),
                        (12, 24, "Štědrý den"), (12, 25, "1. svátek vánoční"), (12, 26, "2. svátek vánoční"),
                        (12, 31, "Silvestr")):
            closed.append((date(y, m, d), n))
        closed += [(gf, "Velký pátek"), (em, "Velikonoční pondělí")]
    cl = {d.isoformat(): n for d, n in sorted(closed) if d.weekday() < 5 and d.year == y}
    for d, n in (EXTRA_CLOSED.get(market) or {}).items():
        if d.startswith(str(y)):
            cl[d] = n
    for d in EXTRA_OPEN.get(market, set()):
        cl.pop(d, None)
    er = {d.isoformat(): n for d, n in sorted(early) if d.weekday() < 5 and d.isoformat() not in cl}
    return cl, er


def market_of(row: dict) -> str | None:
    """Ticker -> burza pro kalendář (None = krypto, FX, futures, index)."""
    s = str(row.get("symbol", "")).upper()
    ex = str(row.get("exchange") or "").upper()
    if (row.get("type") or "").upper() in ("CRYPTOCURRENCY", "CURRENCY", "FUTURE", "INDEX") or s[:1] == "^" or "=" in s:
        return None
    suf = s.rsplit(".", 1)[1] if "." in s else ""
    if suf == "PR" or ex == "PRA":
        return "PSE"
    if suf == "L" or ex in ("LSE", "IOB"):
        return "LSE"
    if suf in ("DE", "F") or ex in ("GER", "FRA", "ETR"):
        return "XETRA"
    if suf in ("AS", "PA", "BR", "LS"):
        return "EURONEXT"
    if not suf and not s.endswith("-USD"):
        return "US"
    return None


# ---------------- živé zdroje (FOMC, ECB) ----------------
_MON = {m: i + 1 for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July",
                                         "August", "September", "October", "November", "December"])}
_MON.update({k[:3]: v for k, v in list(_MON.items())})


def parse_fomc(page: str) -> list[tuple[str, str]]:
    """federalreserve.gov fomccalendars.htm -> [(den1, den2)]; hlasování „notation vote“ přeskočí."""
    out = []
    parts = re.split(r">(\d{4}) FOMC Meetings<", page)
    for i in range(1, len(parts) - 1, 2):
        y = int(parts[i])
        for mon, dd in re.findall(r'fomc-meeting__month[^>]*>\s*<strong>([A-Za-z/]+)</strong>.*?'
                                  r'fomc-meeting__date[^>]*>([^<]+)<', parts[i + 1], flags=re.S):
            m = re.match(r"\s*(\d{1,2})-(\d{1,2})", dd)
            if not m:
                continue
            ms = mon.split("/")
            m1, m2 = _MON.get(ms[0][:3]), _MON.get(ms[-1][:3])
            if not m1 or not m2:
                continue
            out.append((date(y, m1, int(m.group(1))).isoformat(), date(y, m2, int(m.group(2))).isoformat()))
    return sorted(set(out))


def parse_ecb(page: str) -> list[str]:
    """ECB kalendář -> data 2. dne měnověpolitických zasedání (nepeněžní zasedání ignoruje)."""
    t = re.sub(r"\s+", " ", _html.unescape(re.sub(r"<[^>]+>", " ", page)))
    ds = re.findall(r"(\d\d)/(\d\d)/(\d{4}) Governing Council of the ECB: monetary policy meeting[^()]*\(Day 2\)", t)
    return sorted({f"{y}-{m}-{d}" for d, m, y in ds})


def refresh_live(cache_path, fast: bool, max_age_days: int = 7) -> dict:
    c = read_json(cache_path, {}) or {}
    if fast:
        return c
    if c.get("fetched") and (datetime.now(timezone.utc) - datetime.fromisoformat(c["fetched"])).days < max_age_days:
        return c
    new = dict(c)
    for key, url, fn in (("fomc", FOMC["url"], parse_fomc), ("ecb", ECB["url"], parse_ecb)):
        try:
            got = fn(http_get(url, headers=UA, timeout=20, retries=2).decode("utf-8", "ignore"))
            if len(got) >= 4:  # rozumná sanity kontrola, jinak nechat starou cache
                new[key] = got
        except Exception as e:
            log(f"marketcal {key}: {e}")
    new["fetched"] = now_iso()
    write_json(cache_path, new, compact=False)
    return new


def _merge(manual: list, live: list | None) -> list:
    """Roky, které zná živý zdroj, se berou z něj (přeložená zasedání), ostatní z ruční tabulky."""
    if not live:
        return list(manual)
    key = (lambda x: x[0][:4]) if manual and isinstance(manual[0], (list, tuple)) else (lambda x: x[:4])
    live = [tuple(x) if isinstance(x, list) else x for x in live]
    years = {key(x) for x in live}
    return sorted([x for x in manual if key(x) not in years] + live)


# ---------------- sestavení ----------------
def _utc(d: str, hhmm: str, tz: str) -> str:
    h, m = map(int, hhmm.split(":"))
    dt = datetime.fromisoformat(d).replace(hour=h, minute=m, tzinfo=ZoneInfo(tz))
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")


def build_events(today: date, live: dict | None = None, horizon: int = HORIZON_DAYS) -> list[dict]:
    live = live or {}
    end = today + timedelta(days=horizon)
    lo, hi = today.isoformat(), end.isoformat()
    ev: list[dict] = []
    for mk, info in MARKETS.items():
        for y in range(today.year, end.year + 1):
            cl, er = holidays(mk, y)
            ev += [{"date": d, "kind": "closed", "market": mk, "title": f"{info['short']} zavřeno – {n}",
                    "note": n, "url": info["url"]} for d, n in cl.items()]
            ev += [{"date": d, "kind": "early", "market": mk, "title": f"{info['short']} zkrácené obchodování",
                    "note": n, "url": info["url"]} for d, n in er.items()]
    for d1, d2 in _merge(FOMC["dates"], live.get("fomc")):
        ev.append({"date": d2, "kind": "cb", "bank": "FOMC", "title": "FOMC – rozhodnutí o sazbách Fedu",
                   "note": f"zasedání {d1[8:].lstrip('0')}.–{d2[8:].lstrip('0')}. {int(d2[5:7])}.; rozhodnutí 14:00 ET, TK 14:30 ET",
                   "time_utc": _utc(d2, "14:00", "America/New_York"), "url": FOMC["url"]})
    for d in _merge(ECB["dates"], live.get("ecb")):
        ev.append({"date": d, "kind": "cb", "bank": "ECB", "title": "ECB – rozhodnutí o sazbách",
                   "note": "rozhodnutí 14:15 SEČ, tisková konference 14:45", "time_utc": _utc(d, "14:15", "Europe/Berlin"),
                   "url": ECB["url"]})
    for d in CNB["dates"]:
        ev.append({"date": d, "kind": "cb", "bank": "ČNB", "title": "ČNB – měnověpolitické jednání bankovní rady",
                   "note": "rozhodnutí 14:30, tisková konference 15:00", "time_utc": _utc(d, "14:30", "Europe/Prague"),
                   "url": CNB["url"]})
    for tab, name, what in ((CPI, "US CPI", "inflace (index spotřebitelských cen)"), (NFP, "US NFP", "zaměstnanost (Employment Situation)")):
        for d in tab["dates"]:
            ev.append({"date": d, "kind": "macro", "title": f"{name} – {what}", "note": "zveřejnění 8:30 ET (BLS)",
                       "time_utc": _utc(d, "08:30", "America/New_York"), "url": tab["url"]})
    return sorted([e for e in ev if lo <= e["date"] <= hi], key=lambda e: (e["date"], e["kind"], e["title"]))


def coverage(live: dict | None = None) -> dict:
    """Poslední známé datum v každé tabulce – když je blízko, je čas tabulku doplnit."""
    live = live or {}
    return {"FOMC": max(x[1] for x in _merge(FOMC["dates"], live.get("fomc"))),
            "ECB": max(_merge(ECB["dates"], live.get("ecb"))), "ČNB": max(CNB["dates"]),
            "CPI": max(CPI["dates"]), "NFP": max(NFP["dates"])}


def to_ics(events: list[dict], stamp: str = VERIFIED) -> str:
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//invest-dashboard//market//CS", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", "X-WR-CALNAME:Trh – svátky burz\\, centrální banky\\, CPI/NFP",
             "X-PUBLISHED-TTL:PT12H", "REFRESH-INTERVAL;VALUE=DURATION:PT12H"]
    dtstamp = stamp.replace("-", "")[:8] + "T000000Z"
    for e in events:
        tag = e.get("market") or e.get("bank") or e["title"].split(" –")[0]
        uid = re.sub(r"[^A-Za-z0-9-]", "", f"{e['kind']}-{tag}".replace(" ", "-").replace("Č", "C")) + f"-{e['date']}@invest-dashboard-market"
        lines += ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{dtstamp}"]
        if e.get("time_utc"):
            st = datetime.strptime(e["time_utc"], "%Y-%m-%dT%H:%MZ")
            lines += [f"DTSTART:{st:%Y%m%dT%H%M00}Z", f"DTEND:{st + timedelta(minutes=30):%Y%m%dT%H%M00}Z"]
        else:
            d = datetime.strptime(e["date"], "%Y-%m-%d")
            lines += [f"DTSTART;VALUE=DATE:{d:%Y%m%d}", f"DTEND;VALUE=DATE:{d + timedelta(days=1):%Y%m%d}"]
        lines += [_fold(f"SUMMARY:{_esc(e['title'])}"), _fold(f"DESCRIPTION:{_esc((e.get('note') or '') + ' – ' + e['url'])}"),
                  _fold(f"URL:{e['url']}"), "TRANSP:TRANSPARENT", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def run(ctx: dict) -> dict:
    today = datetime.now(ZoneInfo("Europe/Prague")).date()
    cache_dir = ctx["data"] / "marketcal"
    live = refresh_live(cache_dir / "cb_live.json", ctx.get("fast", False))
    events = build_events(today, live)
    tick = {r["symbol"]: m for r in ctx.get("rows", []) if (m := market_of(r))}
    cov = coverage(live)
    warn = [f"{k}: termíny známy jen do {v}" for k, v in cov.items() if v < (today + timedelta(days=HORIZON_DAYS)).isoformat()]
    out = {"generated": now_iso(), "today": today.isoformat(), "horizon_days": HORIZON_DAYS, "verified": VERIFIED,
           "live_fetched": live.get("fetched"), "markets": MARKETS, "tickers": tick, "coverage": cov, "warnings": warn,
           "events": events}
    write_json(ctx["out"] / "x_marketcal.json", out)
    # ICS: od začátku minulého měsíce, aby nedávné události nemizely z kalendáře hned
    past = build_events(today.replace(day=1) - timedelta(days=31), live, HORIZON_DAYS + 62)
    (ctx["out"] / "market.ics").write_bytes(to_ics(past).encode("utf-8"))
    return {"ok": True, "src": "pravidla burz + federalreserve.gov/ECB (živě) + ruční tabulky ČNB/BLS",
            "events": len(events), "warn": "; ".join(warn) or None}
