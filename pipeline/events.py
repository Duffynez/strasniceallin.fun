"""Kalendář: příští výsledky (earnings) a dividendy z yfinance + export .ics.

.ics na GitHub Pages lze odebírat v Google/Apple kalendáři (URL .../data/calendar.ics).
UID je stabilní (ticker + typ + kvartál), takže posun data událost přepíše, nezdvojí.
DTSTAMP = den vygenerování dat, ne aktuální čas -> soubor se nemění zbytečně.
"""
from __future__ import annotations

import hashlib
import re
from datetime import date, datetime, timedelta

import pandas as pd

from .util import DATA, log, now_iso, read_json, write_json

EVENTS = DATA / "events.json"


def _d(x) -> str | None:
    if x is None or (isinstance(x, float) and pd.isna(x)):
        return None
    try:
        d = pd.Timestamp(x)
    except Exception:
        return None
    if d.year < 2000:  # Yahoo občas vrací 1970 u evropských titulů
        return None
    return d.strftime("%Y-%m-%d")


def fetch_one(symbol: str) -> dict:
    import yfinance as yf
    t = yf.Ticker(symbol)
    ev: dict = {}
    try:
        cal = t.calendar or {}
    except Exception:
        cal = {}
    ed = cal.get("Earnings Date")
    if isinstance(ed, (list, tuple)) and ed:
        ev["earnings"] = _d(ed[0])
    elif ed is not None:
        ev["earnings"] = _d(ed)
    for k_src, k in (("Ex-Dividend Date", "ex_div"), ("Dividend Date", "div_pay"),
                     ("Earnings Average", "eps_est"), ("Revenue Average", "rev_est")):
        v = cal.get(k_src)
        if v is not None:
            ev[k] = _d(v) if "Date" in k_src else (float(v) if not pd.isna(v) else None)
    try:  # posledních 8 výsledků: odhad vs. skutečnost
        e = t.get_earnings_dates(limit=12)
        if e is not None and len(e):
            e = e.dropna(subset=["Reported EPS"]).head(8)
            ev["surprises"] = [{"date": _d(i), "est": r.get("EPS Estimate"), "eps": r.get("Reported EPS"),
                                "surprise_pct": r.get("Surprise(%)")} for i, r in e.iterrows()]
    except Exception:
        pass
    # zahodit minulé termíny
    today = date.today().isoformat()
    for k in ("earnings", "ex_div", "div_pay"):
        if ev.get(k) and ev[k] < (date.today() - timedelta(days=3)).isoformat():
            ev.pop(k)
    ev["updated"] = now_iso()
    return ev


def update(symbols: list[str], meta: dict, max_age_days: int = 3) -> dict:
    cache = read_json(EVENTS, {}) or {}
    now = pd.Timestamp.now(tz="UTC")
    for s in symbols:
        qt = (meta.get(s) or {}).get("quote_type", "")
        if qt and qt.upper() not in ("EQUITY",):
            continue
        c = cache.get(s)
        if c and c.get("updated") and (now - pd.Timestamp(c["updated"])).days < max_age_days:
            continue
        try:
            cache[s] = fetch_one(s)
        except Exception as e:
            log(f"events {s}: {e}")
    write_json(EVENTS, cache, compact=False)
    return cache


def _esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> str:
    """RFC 5545: řádky max 75 oktetů, pokračování začíná mezerou."""
    b = line.encode("utf-8")
    if len(b) <= 75:
        return line
    parts, cur = [], b""
    for ch in line:
        e = ch.encode("utf-8")
        if len(cur) + len(e) > (75 if not parts else 74):
            parts.append(cur.decode("utf-8"))
            cur = b""
        cur += e
    parts.append(cur.decode("utf-8"))
    return "\r\n ".join(parts)


def _uid_part(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9.-]", "", s.replace(" ", "-")) or "x"


def to_ics(events: dict, names: dict, stamp: str, extra: list[dict] | None = None) -> str:
    """extra = obecné celodenní události {date, title, symbol?, kind, url?, note?, uid?} (splity,
    Dluhopisy Republiky, události z dalších rozšíření; sloučí je x_calendar)."""
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//invest-dashboard//CS", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", "X-WR-CALNAME:Moje tickery – výsledky\\, dividendy\\, splity a další",
             "X-PUBLISHED-TTL:PT12H", "REFRESH-INTERVAL;VALUE=DURATION:PT12H"]
    dtstamp = stamp.replace("-", "").replace(":", "")[:15] + "Z"
    kinds = {"earnings": "📊 výsledky", "ex_div": "💰 ex-dividenda", "div_pay": "💵 výplata dividendy"}
    for sym, ev in sorted(events.items()):
        for k, label in kinds.items():
            d = ev.get(k)
            if not d:
                continue
            dd = datetime.strptime(d, "%Y-%m-%d")
            q = f"{dd.year}Q{(dd.month - 1) // 3 + 1}"
            summ = f"{sym} {label}"
            desc = names.get(sym, "")
            if k == "earnings" and ev.get("eps_est") is not None:
                desc += f" – odhad EPS {ev['eps_est']:.2f}"
            lines += ["BEGIN:VEVENT", f"UID:{sym}-{k}-{q}@invest-dashboard", f"DTSTAMP:{dtstamp}",
                      f"DTSTART;VALUE=DATE:{dd:%Y%m%d}", f"DTEND;VALUE=DATE:{dd + timedelta(days=1):%Y%m%d}",
                      _fold(f"SUMMARY:{_esc(summ)}"), _fold(f"DESCRIPTION:{_esc(desc)}"),
                      "TRANSP:TRANSPARENT", "END:VEVENT"]
    for e in extra or []:
        dd = datetime.strptime(e["date"], "%Y-%m-%d")
        uid = e.get("uid") or "-".join([_uid_part(e.get("kind") or "ev"), _uid_part(e.get("symbol") or "x"), f"{dd:%Y%m%d}",
                                        hashlib.sha1(e["title"].encode("utf-8")).hexdigest()[:8]])
        desc = " – ".join(x for x in (e.get("note"), e.get("url")) if x)
        lines += ["BEGIN:VEVENT", f"UID:{_uid_part(uid)}@invest-dashboard", f"DTSTAMP:{dtstamp}",
                  f"DTSTART;VALUE=DATE:{dd:%Y%m%d}", f"DTEND;VALUE=DATE:{dd + timedelta(days=1):%Y%m%d}",
                  _fold(f"SUMMARY:{_esc(e['title'])}")]
        if desc:
            lines.append(_fold(f"DESCRIPTION:{_esc(desc)}"))
        if e.get("url"):
            lines.append(_fold(f"URL:{e['url']}"))
        lines += ["TRANSP:TRANSPARENT", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"
