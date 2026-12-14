"""Varovné signály ze SEC EDGAR + upozornění „výsledky vyhlášeny“.

(a) Varovné filingy US tickerů za posledních 12 měsíců (data.sec.gov/submissions/CIK##########.json):
    NT 10-K / NT 10-Q (pozdní podání), 8-K položky 4.02 (neplatnost dřívějších výkazů), 4.01 (změna
    auditora), 1.03 (bankrot), 2.06 (odpis/impairment), 5.02 (změna CEO/CFO – ověřeno z textu 8-K),
    1.05 (kyberincident) a nové SC 13D (aktivní investor nad 5 %).
    → site/data/x_secwarn.json, upozornění typu `sec_warning` (klíč podle accession number).
(b) Výsledky vyhlášeny: 8-K s položkou 2.02 nebo nové čtvrtletí v historii EPS (yfinance, ctx["events"])
    → upozornění typu `earnings_result` se skutečným EPS, odhadem a překvapením v %.

Submissions se stahují max. 1× denně a ticker (cache data/secwarn.json – jen zúžené řádky, ne celý JSON).
Text 8-K s položkou 5.02 se stáhne jen jednou (výsledek se cachuje podle accession number).
Jen informace z veřejných podání, nic z toho není doporučení.
"""
from __future__ import annotations

import html as _html
import re
from datetime import date, datetime, timedelta, timezone

from . import scope, sec
from .util import log, now_iso, read_json, write_json

SRC = "SEC EDGAR (data.sec.gov)"
MAX_AGE_H = 20          # submissions max. 1× denně (build běží 3× denně)
KEEP_DAYS = 400         # v cache držíme ~13 měsíců
SHOW_DAYS = 365         # na webu posledních 12 měsíců
BADGE_DAYS = 30         # ⚠ v přehledu
MAX_DOCS = 8            # max. stažených textů 8-K (5.02) za jeden běh
TIME_CAP = 90           # s – strop sítě za běh (~25 US akcií × submissions ≈ 10 s; navíc globální strop v sec.py)

# položka 8-K -> (popis, závažnost 3 = vysoká, 2 = střední, 1 = nízká)
ITEMS = {
    "4.02": ("Neplatnost dříve zveřejněných výkazů (restatement)", 3),
    "1.03": ("Bankrot nebo nucená správa", 3),
    "4.01": ("Změna auditora", 2),
    "2.06": ("Významný odpis / snížení hodnoty aktiv", 2),
    "1.05": ("Kybernetický incident", 2),
    "5.02": ("Změna CEO/CFO", 2),
}
NT_FORMS = {"NT 10-K": "Pozdní podání výroční zprávy (NT 10-K)",
            "NT 10-Q": "Pozdní podání čtvrtletní zprávy (NT 10-Q)",
            "NT 20-F": "Pozdní podání výroční zprávy (NT 20-F)",
            "NT 10-K/A": "Pozdní podání výroční zprávy (NT 10-K/A)",
            "NT 10-Q/A": "Pozdní podání čtvrtletní zprávy (NT 10-Q/A)"}
D13_FORMS = {"SC 13D", "SCHEDULE 13D"}      # od 12/2024 EDGAR používá „SCHEDULE 13D“; /A (dodatky) ignorujeme
EIGHT_K = {"8-K", "8-K/A"}
CACHE_NAME = "secwarn.json"


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _items(s: str | None) -> list[str]:
    return [x.strip() for x in (s or "").split(",") if x.strip()]


def url_of(cik: str | int, acc: str, doc: str | None) -> str:
    base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/"
    return base + (doc or f"{acc}-index.htm")


# ---------------- parsování submissions ----------------
def relevant_rows(sub: dict, today: date | None = None, keep_days: int = KEEP_DAYS) -> list[dict]:
    """Z `filings.recent` vybere jen řádky, které nás zajímají (varování + 8-K 2.02)."""
    r = (sub.get("filings") or {}).get("recent") or {}
    forms = r.get("form") or []
    n = len(forms)
    col = lambda k: (r.get(k) or [None] * n) + [None] * max(0, n - len(r.get(k) or []))
    dates, accs, docs, items = col("filingDate"), col("accessionNumber"), col("primaryDocument"), col("items")
    cutoff = ((today or _today()) - timedelta(days=keep_days)).isoformat()
    out = []
    for i, form in enumerate(forms):
        d = dates[i] or ""
        if not d or d < cutoff or not accs[i]:
            continue
        its = _items(items[i])
        if form in NT_FORMS or form in D13_FORMS or (form in EIGHT_K and (set(its) & (set(ITEMS) | {"2.02"}))):
            out.append({"form": form, "date": d, "acc": accs[i], "doc": docs[i] or None, "items": its})
    return out


# ---------------- 5.02: je to CEO/CFO? ----------------
_ROLE = re.compile(r"chief\s+executive\s+officer|chief\s+financial\s+officer|principal\s+executive\s+officer|"
                   r"principal\s+financial\s+officer|\bCEO\b|\bCFO\b", re.I)
_CHANGE = re.compile(r"resign|retire|step(?:ped|s)?\s+down|terminat|depart|separat|success|appoint|"
                     r"will\s+(?:serve|become|assume)|named|promot|transition|interim|leave\s+of\s+absence", re.I)


def html_text(raw: bytes | str) -> str:
    s = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw
    s = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", s)
    s = re.sub(r"(?s)<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", _html.unescape(s))


def ceo_cfo_change(text: str) -> dict:
    """Heuristika nad textem 8-K: v části Item 5.02 hledá CEO/CFO a slovo o odchodu/jmenování
    ve stejné větě. Vrací {"ceo": bool, "cfo": bool}."""
    m = re.search(r"item\s*5\.02", text, re.I)
    part = text[m.start():] if m else text
    nxt = re.search(r"item\s*(?:5\.0[3-8]|[6-9]\.0\d)", part[10:], re.I)
    part = part[:nxt.start() + 10] if nxt else part
    part = part[:20000]
    ceo = cfo = False
    for sent in re.split(r"(?<=[.;])\s+", part):
        if not _CHANGE.search(sent):
            continue
        for role in _ROLE.findall(sent):
            r = role.lower()
            if "executive" in r or r == "ceo":
                ceo = True
            else:
                cfo = True
    return {"ceo": ceo, "cfo": cfo}


# ---------------- klasifikace ----------------
def classify(row: dict, cik: str | int, docs: dict) -> list[dict]:
    """Řádek z relevant_rows -> seznam varování (8-K může mít víc položek)."""
    url = url_of(cik, row["acc"], row["doc"])
    base = {"date": row["date"], "form": row["form"], "acc": row["acc"], "url": url}
    if row["form"] in NT_FORMS:
        return [{**base, "code": row["form"], "label": NT_FORMS[row["form"]], "sev": 3}]
    if row["form"] in D13_FORMS:
        return [{**base, "code": "13D", "sev": 1,
                 "label": "Nový podíl nad 5 % s aktivním záměrem (Schedule 13D)"}]
    out = []
    for it in row["items"]:
        if it not in ITEMS:
            continue
        label, sev = ITEMS[it]
        w = {**base, "code": it, "label": label, "sev": sev}
        if it == "5.02":
            chk = docs.get(row["acc"])
            if not chk:                      # text jsme (zatím) neověřili
                w.update(label="Změna ve vedení nebo boardu (8-K 5.02, neověřeno)", sev=0)
            elif not (chk.get("ceo") or chk.get("cfo")):
                continue                     # 5.02 bez CEO/CFO (board, odměny) – šum
            else:
                who = "/".join(x for x, k in (("CEO", "ceo"), ("CFO", "cfo")) if chk.get(k))
                w["label"] = f"Změna {who}"
        out.append(w)
    return out


def earnings_filings(rows: list[dict], cik: str | int) -> list[dict]:
    return [{"date": r["date"], "acc": r["acc"], "url": url_of(cik, r["acc"], r["doc"])}
            for r in rows if r["form"] in EIGHT_K and "2.02" in r["items"]]


# ---------------- výsledky (b) ----------------
def _q(d: str) -> str:
    y, m = int(d[:4]), int(d[5:7])
    return f"{y}Q{(m - 1) // 3 + 1}"


def _num(x: float, nd: int = 2) -> str:
    return f"{x:.{nd}f}".replace(".", ",").replace("-", "−")


def latest_result(ev: dict, ek: list[dict], today: date, days: int, grace_days: int = 1) -> dict | None:
    """Poslední vyhlášené výsledky, pokud jsou mladší než `days` dní.

    Spojí 8-K 2.02 (US) a historii EPS z yfinance (±4 dny = totéž vyhlášení). Klíč upozornění je
    podle čtvrtletí data vyhlášení → při pozdějším doplnění EPS nepřijde druhá zpráva. Když 8-K už je,
    ale EPS zatím ne, čeká se `grace_days` dní (yfinance se aktualizuje se zpožděním)."""
    tday = today.isoformat()
    sur = [s for s in (ev or {}).get("surprises") or []
           if s.get("date") and s["date"] <= tday and s.get("eps") is not None]
    s = max(sur, key=lambda x: x["date"]) if sur else None
    f = max(ek, key=lambda x: x["date"]) if ek else None
    cands = [x["date"] for x in (s, f) if x]
    if not cands:
        return None
    d = max(cands)
    if (today - date.fromisoformat(d)).days > days:
        return None
    # páruj jen pokud jsou obě data blízko
    if s and f and abs((date.fromisoformat(s["date"]) - date.fromisoformat(f["date"])).days) > 4:
        if s["date"] > f["date"]:
            f = None
        else:
            s = None
    if f and not s and (today - date.fromisoformat(f["date"])).days < grace_days:
        return None
    out = {"date": (f or s)["date"], "q": _q((f or s)["date"]), "url": f["url"] if f else None,
           "eps": s.get("eps") if s else None, "est": s.get("est") if s else None,
           "surprise_pct": s.get("surprise_pct") if s else None}
    if out["surprise_pct"] is None and out["eps"] is not None and out["est"]:
        out["surprise_pct"] = round((out["eps"] / out["est"] - 1) * 100 * (1 if out["est"] > 0 else -1), 2)
    return out


def result_text(sym: str, r: dict) -> str:
    d = date.fromisoformat(r["date"])
    head = f"📊 {sym} vyhlásil výsledky ({d.day}. {d.month}. {d.year})"
    if r.get("eps") is None:
        return head + " – EPS zatím není k dispozici" + (" (8-K 2.02)" if r.get("url") else "")
    t = f"{head}: EPS {_num(r['eps'])}"
    if r.get("est") is not None:
        t += f" vs. odhad {_num(r['est'])}"
    if r.get("surprise_pct") is not None:
        t += f" → překvapení {'+' if r['surprise_pct'] >= 0 else ''}{_num(r['surprise_pct'], 1)} %"
    return t


# ---------------- hlavní běh ----------------
def _us_symbols(ctx: dict) -> dict[str, str | None]:
    """{symbol: cik|None} – US akcie bez přípony burzy (scope.wants_sec; build.run_sec má stejné podmínky)."""
    out = {}
    for t in ctx.get("tickers") or []:
        s = t.get("symbol") or ""
        if not scope.wants_sec(s, t, (ctx.get("meta") or {}).get(s)):   # ETF, index, kurz, páka, ne-US
            continue
        out[s] = ((ctx.get("sec") or {}).get(s) or {}).get("cik")
    return out


def _fresh(entry: dict | None, now: datetime) -> bool:
    try:
        return (now - datetime.fromisoformat(entry["updated"])).total_seconds() < MAX_AGE_H * 3600
    except Exception:
        return False


def refresh(ctx: dict, cache: dict, now: datetime, today: date) -> list[str]:
    """Stáhne submissions (1× denně) a texty 8-K 5.02. Vrací seznam chyb."""
    errs = []
    for k in ("subs", "docs"):   # poškozená cache (jiný typ) by shodila celé rozšíření
        if not isinstance(cache.get(k), dict):
            cache[k] = {}
    subs, docs = cache.setdefault("subs", {}), cache.setdefault("docs", {})
    budget = scope.Budget(seconds=TIME_CAP)
    todo = [(s, cik) for s, cik in _us_symbols(ctx).items() if not _fresh(subs.get(s), now)]
    todo.sort(key=lambda x: (subs.get(x[0]) or {}).get("updated") or "")   # nejstarší napřed
    for s, cik in todo:
        if not budget.take():
            errs.append(f"časový strop {TIME_CAP} s – {len(todo) - budget.used} tickerů příště")
            break
        try:
            cik = cik or sec.ticker_to_cik(s)
            if not cik:
                continue
            sub = sec.submissions(cik)
            subs[s] = {"updated": now.replace(microsecond=0).isoformat(), "cik": cik,
                       "rows": relevant_rows(sub, today)}
        except Exception as e:
            errs.append(f"{s}: {e}")
    # texty 8-K 5.02 – jen jednou za accession, max MAX_DOCS za běh
    n_docs = MAX_DOCS
    for s, e in subs.items():
        for r in e.get("rows", []):
            if n_docs <= 0 or not budget.left() or "5.02" not in r["items"] or r["acc"] in docs:
                continue
            n_docs -= 1
            try:
                txt = html_text(sec._get(url_of(e["cik"], r["acc"], r["doc"])))
                docs[r["acc"]] = {**ceo_cfo_change(txt), "checked": today.isoformat()}
            except Exception as ex:
                errs.append(f"{s} 8-K {r['acc']}: {ex}")
    return errs


def build(ctx: dict, cache: dict, today: date) -> dict:
    """Z cache sestaví výstup pro web: {symbol: {warnings, recent, earnings_8k, result}}."""
    docs = cache.get("docs", {})
    show_cut = (today - timedelta(days=SHOW_DAYS)).isoformat()
    badge_cut = (today - timedelta(days=BADGE_DAYS)).isoformat()
    us = set(_us_symbols(ctx))
    out = {}
    for s, e in (cache.get("subs") or {}).items():
        if s not in us:
            continue
        ws = []
        for r in e.get("rows", []):
            if r["date"] >= show_cut:
                ws += classify(r, e["cik"], docs)
        ws.sort(key=lambda w: (w["date"], w["sev"]), reverse=True)
        out[s] = {"cik": e["cik"], "updated": e.get("updated"), "warnings": ws,
                  "recent": sum(1 for w in ws if w["date"] >= badge_cut and w["sev"] > 0),
                  "max_sev": max((w["sev"] for w in ws if w["date"] >= badge_cut), default=0),
                  "earnings_8k": earnings_filings([r for r in e.get("rows", []) if r["date"] >= show_cut],
                                                  e["cik"])[:4]}
    return out


def alerts_for(ctx: dict, tickers: dict, today: date, rules: list[dict]) -> dict[str, str]:
    from .alerts import rule
    act: dict[str, str] = {}
    rw = rule(rules, "sec_warning")
    if rw:
        days = int(rw.get("days", 7))
        min_sev = int(rw.get("min_sev", 1))
        cut = (today - timedelta(days=days)).isoformat()
        for s, t in tickers.items():
            for w in t["warnings"]:
                if w["date"] >= cut and w["sev"] >= min_sev:
                    d = date.fromisoformat(w["date"])
                    sign = "🚨" if w["sev"] >= 3 else "⚠️"
                    form = w["form"] + (f" {w['code']}" if w["form"] in EIGHT_K else "")
                    act[f"sec_warning:{s}:{w['acc']}:{w['code']}"] = (
                        f"{sign} {s}: {w['label']} – {form} ze dne {d.day}. {d.month}. {d.year}")
    re_ = rule(rules, "earnings_result")
    if re_:
        days = int(re_.get("days", 3))
        evs = ctx.get("events") or {}
        for row in ctx.get("rows") or []:
            s = row.get("symbol")
            if not s:
                continue
            ek = (tickers.get(s) or {}).get("earnings_8k") or []
            r = latest_result(evs.get(s) or {}, ek, today, days)
            if r:
                if s in tickers:
                    tickers[s]["result"] = r
                act[f"earnings_result:{s}:{r['q']}"] = result_text(s, r)
    return act


def run(ctx: dict) -> dict:
    now = datetime.now(timezone.utc)
    today = _today()
    path = ctx["data"] / CACHE_NAME
    cache = read_json(path, {}) or {}
    errs: list[str] = []
    if not ctx.get("fast"):
        errs = refresh(ctx, cache, now, today)
        # úklid: staré řádky a texty, které už nejsou potřeba
        cut = (today - timedelta(days=KEEP_DAYS)).isoformat()
        used = {r["acc"] for e in cache.get("subs", {}).values() for r in e.get("rows", [])}
        cache["docs"] = {k: v for k, v in cache.get("docs", {}).items() if k in used}
        for e in cache.get("subs", {}).values():
            e["rows"] = [r for r in e.get("rows", []) if r["date"] >= cut]
        write_json(path, cache, compact=False)
    tickers = build(ctx, cache, today)
    try:
        from .alerts import load_rules
        rules = load_rules()
    except Exception as e:
        log(f"secwarn pravidla: {e}")
        rules = []
    act = alerts_for(ctx, tickers, today, rules)
    ctx.setdefault("alerts", {}).update(act)
    write_json(ctx["out"] / "x_secwarn.json",
               {"generated": now_iso(), "src": SRC, "show_days": SHOW_DAYS, "badge_days": BADGE_DAYS,
                "tickers": tickers})
    for e in errs[:5]:
        log(f"secwarn: {e}")
    n = sum(t["recent"] for t in tickers.values())
    return {"ok": not errs or len(errs) < max(1, len(tickers)), "src": SRC, "tickers": len(tickers),
            "recent": n, "alerts": len(act), **({"err": "; ".join(errs[:3])} if errs else {})}
