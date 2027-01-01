"""Sjednocený kalendář: události z ostatních rozšíření + splity + Dluhopisy Republiky -> x_calendar.json
a rozšířený calendar.ics (stejná URL odběru jako dřív).

MUSÍ běžet jako POSLEDNÍ run-rozšíření: ostatní přidávají do ctx["cal_events"] položky
{"date": "YYYY-MM-DD", "title": "...", "symbol": "SYM"|None, "kind": "<typ>", "url": "..."|None}.

- Splity minulé: z cenových dat (sloupec split, Yahoo) – web je používá i pro přepočet transakcí
  zadaných před splitem (computePortfolio v app.js).
- Splity budoucí: kalendář splitů Yahoo (yfinance Calendars, jen US trh), cache 3 dny.
  Nasdaq se nepoužívá (robots.txt zakazuje API).
- Dluhopisy Republiky: ruční tabulka upisovacích období (MF ČR, emisní kalendáře DR) + 1× denně
  stažení stránek emisního kalendáře (mf.gov.cz, robots.txt nic nezakazuje) -> parse tabulky a hash
  obsahu; změna stránky = upozornění, ať se tabulka zkontroluje. Pravidlo alertu: bond_window.
"""
from __future__ import annotations

import hashlib
import html as _html
import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from . import events, prices
from .util import http_get, log, now_iso, read_json, write_json

UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"}
DR_BASE = "https://mf.gov.cz/cs/rozpoctova-politika/rizeni-statniho-dluhu/emise-statnich-dluhopisu/emisni-kalendare-dr"
DR_INFO = "https://dluhopisy.gov.cz"
# ---- ruční tabulka upisovacích období Dluhopisů Republiky (ověřeno na mf.gov.cz) ----
DR_VERIFIED = "2026-12-14"
DR_WINDOWS = [
    {"start": "2026-05-14", "end": "2026-06-28", "issue": "2026-07-15",
     "products": ["Fixní 2026–2031", "Proti-inflační 2026–2031", "Flexi Bond (poukázka) 001"],
     "url": f"{DR_BASE}/2026/emisni-kalendar-dluhopisu-republiky-i-pololeti-202-63931"},
    {"start": "2026-08-24", "end": "2026-10-04", "issue": "2026-10-15",
     "products": ["Flexi Bond (poukázka) 002"],
     "url": f"{DR_BASE}/2026/emisni-kalendar-dluhopisu-republiky-ii-pololeti-20-63939"},
    {"start": "2026-12-01", "end": "2027-01-10", "issue": "2027-01-15",
     "products": ["Fixní 2027–2032 (4,95 % p.a.)", "Proti-inflační 2027–2032", "Flexi Bond (poukázka) 003 (4,10 % p.a.)"],
     "url": f"{DR_BASE}/2026/emisni-kalendar-dluhopisu-republiky-ii-pololeti-20-63939"},
]
_DATE = r"(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})"
_RANGE = re.compile(_DATE + r"\s*(?:[-–—]|až|do)\s*" + _DATE)


def _iso(d, m, y) -> str:
    return f"{int(y):04d}-{int(m):02d}-{int(d):02d}"


def _text(h: str) -> str:
    return re.sub(r"\s+", " ", _html.unescape(re.sub(r"<[^>]+>", " ", h))).strip()


# ---------------- Dluhopisy Republiky ----------------
def parse_dr_links(page: str, year: int) -> list[str]:
    """Stránka roku emisních kalendářů -> URL jednotlivých kalendářů (pololetí)."""
    out = []
    for href in re.findall(r'href="([^"]*/emisni-kalendare-dr/%d/[^"#?]+)"' % year, page):
        u = href if href.startswith("http") else "https://mf.gov.cz" + href
        if u not in out:
            out.append(u)
    return out


def parse_dr_page(page: str) -> list[dict]:
    """Tabulka emisního kalendáře -> [{name, isin, start, end, issue}] (řádky bez období přeskočí)."""
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", page, flags=re.S | re.I):
        cells = [_text(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, flags=re.S | re.I)]
        joined = " | ".join(cells)
        m = _RANGE.search(joined)
        if not m or not cells:
            continue
        isin = re.search(r"\bCZ\d{10}\b", joined)
        rest = joined[m.end():]
        iss = re.search(_DATE, rest)
        rows.append({"name": cells[0], "isin": isin.group(0) if isin else None,
                     "start": _iso(*m.groups()[:3]), "end": _iso(*m.groups()[3:]),
                     "issue": _iso(*iss.groups()) if iss else None})
    return rows


def _short(name: str) -> str:
    n = name.lower()
    if "inflač" in n:
        return "Proti-inflační"
    if "fix" in n:
        return "Fixní"
    if "poukáz" in n or "flexi" in n:
        return "Flexi Bond (poukázka)"
    return name[:40]


def dr_windows(live_rows: list[dict] | None) -> list[dict]:
    """Ruční tabulka + živě zjištěná období (stejný začátek = přednost má živá stránka)."""
    win = {w["start"]: dict(w, src="ručně") for w in DR_WINDOWS}
    groups: dict[tuple, list] = {}
    for r in live_rows or []:
        groups.setdefault((r["start"], r["end"], r.get("issue")), []).append(r)
    for (s, e, iss), rs in groups.items():
        old = win.get(s, {})
        prods = sorted({_short(r["name"]) for r in rs})
        win[s] = {"start": s, "end": e, "issue": iss or old.get("issue"),
                  "products": old.get("products") if old and len(old.get("products", [])) >= len(prods) else prods,
                  "isins": [r["isin"] for r in rs if r.get("isin")], "url": rs[0].get("url") or old.get("url") or DR_BASE,
                  "src": "mf.gov.cz"}
    return sorted(win.values(), key=lambda w: w["start"])


def cz_date(iso: str | None) -> str:
    """'2027-01-15' → '15. 1. 2027' (texty událostí čte člověk)."""
    try:
        d = date.fromisoformat(str(iso)[:10])
        return f"{d.day}. {d.month}. {d.year}"
    except ValueError:
        return "?"


def refresh_dr(cache_path, today: date, fast: bool, max_age_h: int = 20) -> dict:
    """1× denně stáhne emisní kalendáře DR pro letošní a příští rok; ukládá řádky a hash obsahu."""
    c = read_json(cache_path, {}) or {}
    if fast or (c.get("fetched") and datetime.now(timezone.utc) - datetime.fromisoformat(c["fetched"]) < timedelta(hours=max_age_h)):
        return c
    texts, rows, err = [], [], None
    for y in (today.year, today.year + 1):
        try:
            idx = http_get(f"{DR_BASE}/{y}", headers=UA, timeout=20, retries=2).decode("utf-8", "ignore")
        except Exception as e:  # příští rok typicky ještě neexistuje (404)
            if y == today.year:
                err = str(e)
            continue
        for u in parse_dr_links(idx, y)[:4]:
            try:
                p = http_get(u, headers=UA, timeout=20, retries=2).decode("utf-8", "ignore")
            except Exception as e:
                err = str(e)
                continue
            got = parse_dr_page(p)
            rows += [dict(r, url=u) for r in got]
            texts.append(u + "\n" + "\n".join(f"{r['name']}|{r['isin']}|{r['start']}|{r['end']}|{r['issue']}" for r in got))
    new = dict(c, fetched=now_iso(), err=err)
    if texts:  # hash jen z vyparsovaných řádků -> změna vzhledu webu nehlásí falešné změny
        h = hashlib.sha256("\n\n".join(sorted(texts)).encode("utf-8")).hexdigest()
        if c.get("hash") and h != c["hash"]:
            new.update(prev_hash=c["hash"], changed_at=now_iso())
        new.update(hash=h, rows=rows)
    elif err:
        log(f"calendar DR: {err}")
    write_json(cache_path, new, compact=False)
    return new


def dr_events(windows: list[dict]) -> list[dict]:
    ev = []
    for w in windows:
        prods = ", ".join(w.get("products") or [])
        ev.append({"date": w["start"], "kind": "bond", "symbol": None, "url": w.get("url") or DR_INFO,
                   "title": "Dluhopisy Republiky – začíná upisování", "note": f"do {w['end']}: {prods}",
                   "uid": f"dr-start-{w['start']}"})
        ev.append({"date": w["end"], "kind": "bond", "symbol": None, "url": w.get("url") or DR_INFO,
                   "title": "Dluhopisy Republiky – poslední den upisování",
                   "note": f"{prods}; emise {cz_date(w.get('issue'))}", "uid": f"dr-end-{w['start']}"})
    return ev


def dr_alerts(windows: list[dict], cache: dict, today: date, r: dict) -> dict[str, str]:
    t, out = today.isoformat(), {}
    end_days, soon_days = int(r.get("days_before_end", 3)), int(r.get("days_before_start", 3))
    for w in windows:
        prods = ", ".join(w.get("products") or [])
        if w["start"] <= t <= w["end"]:
            out[f"bond_window:open:{w['start']}"] = f"🇨🇿 Dluhopisy Republiky: upisování běží do {w['end']} ({prods})"
            left = (date.fromisoformat(w["end"]) - today).days
            if left <= end_days:
                out[f"bond_window:end:{w['start']}"] = f"🇨🇿 Dluhopisy Republiky: upisování končí za {left} d ({w['end']})"
        elif t < w["start"] and (date.fromisoformat(w["start"]) - today).days <= soon_days:
            out[f"bond_window:soon:{w['start']}"] = f"🇨🇿 Dluhopisy Republiky: upisování začne {w['start']} ({prods})"
    if cache.get("changed_at") and cache.get("hash") and cache["changed_at"][:10] >= (today - timedelta(days=7)).isoformat():
        out[f"bond_window:page:{cache['hash'][:12]}"] = "🇨🇿 MF ČR změnilo emisní kalendář Dluhopisů Republiky – zkontroluj termíny"
    return out


# ---------------- splity ----------------
def past_splits(symbols: list[str]) -> dict[str, list]:
    """{symbol: [[datum, poměr]]} z uložených cen (poměr 4.0 = 4:1, 0.1 = zpětný 1:10)."""
    out = {}
    for s in symbols:
        df = prices.load(s)
        if df is None or "split" not in df:
            continue
        sp = df[(df["split"] > 0) & (df["split"] != 1)]["split"]
        if len(sp):
            out[s] = [[str(d.date()), float(v)] for d, v in sp.items()]
    return out


def parse_split_cal(df) -> list[dict]:
    """DataFrame z yfinance Calendars.get_splits_calendar -> [{symbol, date, ratio}]."""
    if df is None or not len(df):
        return []
    cols = {str(c).lower(): c for c in df.columns}
    dcol = next((cols[k] for k in cols if "payable" in k or "date" in k), None)
    old = next((cols[k] for k in cols if "old" in k and "worth" in k), None)
    new = next((cols[k] for k in cols if "worth" in k and "old" not in k), None)
    out = []
    for sym, r in df.iterrows():
        try:
            d = events._d(r[dcol]) if dcol is not None else None
            o, n = float(r[old]), float(r[new])
        except Exception:
            continue
        if d and o > 0 and n > 0 and o != n:
            out.append({"symbol": str(sym).upper(), "date": d, "ratio": n / o, "label": f"{n:g}:{o:g}"})
    return out


def refresh_upcoming_splits(cache_path, today: date, fast: bool, max_age_days: int = 3) -> dict:
    c = read_json(cache_path, {}) or {}
    if fast or (c.get("fetched") and (datetime.now(timezone.utc) - datetime.fromisoformat(c["fetched"])).days < max_age_days):
        return c
    try:
        import yfinance as yf
        cal, items = yf.Calendars(), []
        for off in (0, 100, 200):
            df = cal.get_splits_calendar(start=today.isoformat(), end=(today + timedelta(days=90)).isoformat(),
                                         limit=100, offset=off, force=True)
            got = parse_split_cal(df)
            items += got
            if len(df) < 100:
                break
        c = {"fetched": now_iso(), "items": items}
    except Exception as e:
        log(f"calendar splity: {e}")
        c = dict(c, fetched=now_iso(), err=str(e))
    write_json(cache_path, c, compact=False)
    return c


# ---------------- sloučení ----------------
def clean_events(raw: list) -> list[dict]:
    """Validace a deduplikace událostí z ostatních rozšíření."""
    out, seen = [], set()
    for e in raw or []:
        if not isinstance(e, dict) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(e.get("date", ""))) or not e.get("title"):
            continue
        x = {"date": e["date"], "title": str(e["title"])[:200], "symbol": e.get("symbol") or None,
             "kind": str(e.get("kind") or "other")[:30], "url": e.get("url") or None}
        for k in ("note", "uid"):
            if e.get(k):
                x[k] = str(e[k])[:300]
        key = (x["date"], x["kind"], x["symbol"], x["title"])
        if key not in seen:
            seen.add(key)
            out.append(x)
    return sorted(out, key=lambda e: (e["date"], e["kind"], e["symbol"] or "", e["title"]))


def run(ctx: dict) -> dict:
    today = datetime.now(ZoneInfo("Europe/Prague")).date()
    cdir = ctx["data"] / "calendar"
    fast = ctx.get("fast", False)
    rows = ctx.get("rows", [])
    syms = [r["symbol"] for r in rows]
    names = {r["symbol"]: r.get("name") or r["symbol"] for r in rows}

    # splity
    past = past_splits(syms)
    up = refresh_upcoming_splits(cdir / "splits_upcoming.json", today, fast)
    upcoming = [s for s in up.get("items", []) if s["symbol"] in names and s["date"] >= today.isoformat()]
    sp_ev = [{"date": s["date"], "kind": "split", "symbol": s["symbol"], "url": None, "uid": f"split-{s['symbol']}-{s['date']}",
              "title": f"{s['symbol']} ✂️ split {s['label']}", "note": names[s["symbol"]]} for s in upcoming]
    recent = (today - timedelta(days=60)).isoformat()
    for s, lst in past.items():
        for d, ratio in lst:
            if d >= recent:
                lbl = f"{ratio:g}:1" if ratio >= 1 else f"1:{1 / ratio:g}"
                sp_ev.append({"date": d, "kind": "split", "symbol": s, "url": None, "uid": f"split-{s}-{d}",
                              "title": f"{s} ✂️ split {lbl}", "note": names[s]})

    # Dluhopisy Republiky
    dr = refresh_dr(cdir / "dr.json", today, fast)
    wins = dr_windows(dr.get("rows"))
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "bond_window")
    except Exception:
        r = None
    if r:
        ctx.setdefault("alerts", {}).update(dr_alerts(wins, dr, today, r))

    merged = clean_events(list(ctx.get("cal_events") or []) + sp_ev + dr_events(wins))
    open_w = next((w for w in wins if w["start"] <= today.isoformat() <= w["end"]), None)
    out = {"generated": now_iso(), "today": today.isoformat(), "events": merged, "splits": past,
           "upcoming_splits": upcoming,
           "bonds": {"windows": wins, "open": open_w, "verified": DR_VERIFIED, "checked": dr.get("fetched"),
                     "changed_at": dr.get("changed_at"), "err": dr.get("err"), "info": DR_INFO, "src": DR_BASE}}
    write_json(ctx["out"] / "x_calendar.json", out)

    # calendar.ics = výsledky/dividendy (jako dřív) + sloučené události; URL odběru se nemění
    ev_cache = ctx.get("events") or {}
    stamp = max((ev_cache.get(s, {}).get("updated", "2000-01-01T00:00:00") for s in names), default=ctx.get("now") or now_iso())
    lo = (today - timedelta(days=31)).isoformat()
    ics = events.to_ics({s: ev_cache.get(s, {}) for s in names}, names, stamp, [e for e in merged if e["date"] >= lo])
    (ctx["out"] / "calendar.ics").write_text(ics, encoding="utf-8", newline="")
    return {"ok": True, "src": "rozšíření + Yahoo (splity) + mf.gov.cz (Dluhopisy Republiky)", "events": len(merged),
            "from_ext": len(ctx.get("cal_events") or []), "upcoming_splits": len(upcoming),
            "warn": f"DR: {dr['err']}" if dr.get("err") else None}
