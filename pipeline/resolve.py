"""Volný text → kanonický Yahoo symbol („napíšu cokoli a zbytek se vyřeší sám“).

    python -m pipeline.resolve "komercni banka"          # JSON s výsledkem a alternativami
    python -m pipeline.resolve --apply [--dry-run]       # vyřeší neověřené položky watchlist.yml
    EVENT=issues BODY="..." python -m pipeline.resolve --issue   # GitHub Issue / komentář

Zdroje: Yahoo search (yfinance `Search`), pro ISIN navíc OpenFIGI (bez klíče, 25 req/min)
a ověření vybraného symbolu přes Yahoo chart (měna, burza, název).
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import sys
import unicodedata

import yaml

from . import watchlist_edit
from .util import DATA, log, safe_name

ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}[0-9]$")
SKIP_TYPES = {"MUTUALFUND", "FUTURE", "OPTION"}
WANT_TYPES = {"fond": "MUTUALFUND", "fund": "MUTUALFUND", "future": "FUTURE", "futures": "FUTURE",
              "opce": "OPTION", "option": "OPTION"}

US = {"NMS", "NGM", "NCM", "NYQ", "ASE", "PCX", "BTS", "NAS", "NYS", "US"}
# primární evropské burzy (Yahoo kód → země)
EU = {"GER": "Germany", "PAR": "France", "AMS": "Netherlands", "MIL": "Italy", "MCE": "Spain",
      "LSE": "United Kingdom", "EBS": "Switzerland", "STO": "Sweden", "CPH": "Denmark", "HEL": "Finland",
      "OSL": "Norway", "VIE": "Austria", "BRU": "Belgium", "LIS": "Portugal", "PRA": "Czech Republic",
      "WSE": "Poland", "ISE": "Ireland", "BUD": "Hungary"}
EX_DISP = {"GER": "XETRA", "AMS": "Amsterdam", "MIL": "Milan", "PAR": "Paris", "LSE": "London", "EBS": "SIX",
           "PRA": "Prague Stock Exchange", "US": "USA", "FRA": "Frankfurt"}
DE_REGIONAL = {"FRA", "MUN", "STU", "DUS", "BER", "HAM", "HAN"}
JUNK = {"PNK", "DXE", "CXE", "AQS", "MEX", "NEO", "IOB"}  # OTC, Cboe Europe, Mexiko…
UCITS_RANK = {"GER": 0, "AMS": 1, "MIL": 2, "PAR": 3, "EBS": 4, "LSE": 5}
# OpenFIGI exchCode → (Yahoo sufix, Yahoo kód burzy); GR = německý composite = Xetra (.DE)
FIGI_EXCH = {"GR": (".DE", "GER"), "GY": (".DE", "GER"), "GF": (".F", "FRA"), "GM": (".MU", "MUN"),
             "GS": (".SG", "STU"), "GD": (".DU", "DUS"), "GB": (".BE", "BER"), "GH": (".HM", "HAM"),
             "NA": (".AS", "AMS"), "IM": (".MI", "MIL"), "FP": (".PA", "PAR"), "LN": (".L", "LSE"),
             "SW": (".SW", "EBS"), "SE": (".SW", "EBS"), "CK": (".PR", "PRA"), "SM": (".MC", "MCE"),
             "AV": (".VI", "VIE"), "BB": (".BR", "BRU"), "SS": (".ST", "STO"), "DC": (".CO", "CPH"),
             "FH": (".HE", "HEL"), "NO": (".OL", "OSL"), "PL": (".LS", "LIS"), "PW": (".WA", "WSE"),
             "ID": (".IR", "ISE"), "US": ("", "US")}
ISIN_HOME = {"US": "US", "CZ": "PRA", "DE": "GER", "FR": "PAR", "NL": "AMS", "IT": "MIL", "ES": "MCE", "GB": "LSE", "CH": "EBS",
             "SE": "STO", "DK": "CPH", "FI": "HEL", "NO": "OSL", "AT": "VIE", "BE": "BRU", "PT": "LIS",
             "PL": "WSE", "IE": "ISE"}
STOP = {"inc", "corp", "corporation", "co", "company", "se", "plc", "ag", "as", "a", "s", "nv", "sa", "ltd",
        "the", "class", "holding", "holdings", "group", "ucits", "etf"}
SYN = {"accumulation": "acc", "accumulating": "acc", "distributing": "dist", "distribution": "dist"}


# ---------- síťové funkce (v testech se nahrazují) ----------
def _search(q: str, n: int = 10) -> list[dict]:
    import yfinance as yf
    return yf.Search(q, max_results=n, news_count=0, raise_errors=False).quotes or []


def _figi(isin: str) -> list[dict]:
    import requests
    r = requests.post("https://api.openfigi.com/v3/mapping", json=[{"idType": "ID_ISIN", "idValue": isin}],
                      headers={"Content-Type": "application/json"}, timeout=15)
    if r.status_code != 200:
        return []
    return (r.json() or [{}])[0].get("data", [])


def _meta(sym: str) -> dict | None:
    """Ověří symbol přes Yahoo chart (≈1 s): měna, burza, název. None = neexistuje / bez dat."""
    import yfinance as yf
    t = yf.Ticker(sym)
    if t.history(period="5d").empty:
        return None
    m = t.history_metadata or {}
    return {"currency": m.get("currency"), "exchange": m.get("exchangeName"),
            "name": m.get("longName") or m.get("shortName"), "quote_type": m.get("instrumentType")}


def _country(sym: str) -> str | None:
    import yfinance as yf
    return (yf.Ticker(sym).info or {}).get("country")


# ---------- pomůcky ----------
def ascii_fold(s: str) -> str:
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()


def norm_name(s: str) -> str:
    toks = re.sub(r"[^a-z0-9 ]", " ", ascii_fold(s).lower()).split()
    return " ".join(SYN.get(t, t) for t in toks if t not in STOP)


def isin_ok(s: str) -> bool:
    if not ISIN_RE.match(s):
        return False
    digits = "".join(str(int(c, 36)) for c in s[:-1])
    tot = 0
    for i, d in enumerate(reversed(digits)):
        n = int(d) * (2 if i % 2 == 0 else 1)
        tot += n // 10 + n % 10
    return (10 - tot % 10) % 10 == int(s[-1])


def root(sym: str) -> str:
    return re.split(r"[.\-=]", sym)[0] if not sym.startswith("^") else sym


def _names(q: dict) -> list[str]:
    return [n for n in (norm_name(q.get("longname") or ""), norm_name(q.get("shortname") or "")) if n]


def _tok_prefix(a: str, b: str, truncated: bool) -> bool:
    """Tokeny kratšího názvu = začátek delšího; poslední smí být useknutý (Yahoo shortname má ~30 znaků)."""
    ta, tb = a.split(), b.split()
    if len(ta) > len(tb):
        ta, tb = tb, ta
    if not ta or ta[:-1] != tb[:len(ta) - 1]:
        return False
    return ta[-1] == tb[len(ta) - 1] if not truncated else tb[len(ta) - 1].startswith(ta[-1])


def same_instrument(a: dict, b: dict) -> bool:
    if root(a["symbol"]) == root(b["symbol"]) and a.get("quoteType") == b.get("quoteType") == "ETF":
        return True
    la, lb = norm_name(a.get("longname") or ""), norm_name(b.get("longname") or "")
    if la and lb:
        return la == lb or difflib.SequenceMatcher(None, la, lb).ratio() >= 0.9
    for x, rx in ((la, a.get("longname")), (norm_name(a.get("shortname") or ""), a.get("shortname"))):
        for y, ry in ((lb, b.get("longname")), (norm_name(b.get("shortname") or ""), b.get("shortname"))):
            if x and y and (x == y or _tok_prefix(x, y, len(rx or "") >= 28 or len(ry or "") >= 28)
                            and min(len(x), len(y)) >= 5):
                return True
    return False


def is_ucits(listings: list[dict], isin: str | None = None) -> bool:
    if isin and isin[:2] in ("IE", "LU"):
        return True
    return any("ucits" in (q.get("longname") or q.get("shortname") or "").lower()
               or q.get("exchange") in EU or q.get("exchange") in DE_REGIONAL for q in listings)


def rank(q: dict, ctx: dict) -> int:
    """Nižší = lepší burza pro českého investora."""
    ex, sym, qt = q.get("exchange"), q["symbol"], q.get("quoteType")
    if qt == "CRYPTOCURRENCY":
        return 0 if sym.endswith("-USD") else 1 if sym.endswith("-EUR") else 2
    if qt == "ETF" and ctx.get("ucits"):
        return UCITS_RANK.get(ex, 8 if ex in DE_REGIONAL else 12 if ex in JUNK else 9)
    if ex == ctx.get("home") or ctx.get("home") == "US" and ex in US:
        return 0
    if ex == "PRA":
        return 0
    if ex in US:
        return 1
    if ex in EU:
        return 2
    if ex in DE_REGIONAL:
        return 6
    return 10 if ex in JUNK else 8


def _excess(score) -> float:
    s = float(score or 0)
    return max(s - 20000, 1.0) if s >= 20000 else max(s, 1.0)


def suggest_group(quote_type: str | None, exchange: str | None, symbol: str, existing=()) -> str:
    if symbol.startswith("^") or quote_type == "INDEX":
        g = "Indexy"
    elif quote_type == "ETF":
        g = "ETF"
    elif quote_type == "CRYPTOCURRENCY" or symbol.endswith(("-USD", "-EUR")):
        g = "Krypto"
    elif exchange == "PRA" or symbol.endswith(".PR"):
        g = "Praha"
    elif exchange in US or "." not in symbol and quote_type == "EQUITY":
        g = "USA"
    elif exchange in EU or exchange in DE_REGIONAL:
        g = "Evropa"
    else:
        g = "Ostatní"
    return next((e for e in existing if e.lower() == g.lower()), g)


def _name(*names) -> str | None:
    """První použitelný název (Yahoo občas vrací rozbitou diakritiku „Komercn\ufffd“)."""
    ok = [n for n in names if n]
    return next((n for n in ok if "\ufffd" not in n), ok[0] if ok else None)


def _brief(q: dict) -> dict:
    return {"symbol": q["symbol"], "name": _name(q.get("longname"), q.get("shortname")) or "",
            "exchange": q.get("exchDisp") or q.get("exchange"), "quote_type": q.get("quoteType")}


# ---------- hlavní funkce ----------
def resolve(text: str, existing_groups=(), verify: bool = True) -> dict:
    """Vrátí dict: symbol, name, currency, quote_type, exchange, isin, group, confidence
    (high|medium|low|none), ambiguous, alternatives (jiné burzy téhož), candidates (různé instrumenty)."""
    raw = (text or "").strip()
    q = ascii_fold(raw).strip()
    out = {"query": raw, "symbol": None, "name": None, "currency": None, "quote_type": None, "exchange": None,
           "isin": None, "group": None, "confidence": "none", "ambiguous": False, "alternatives": [], "candidates": []}
    if not q:
        return out
    want = {t for w, t in WANT_TYPES.items() if re.search(rf"\b{w}\b", q.lower())}
    if "=F" in q.upper():
        want.add("FUTURE")
    isin = q.upper().replace(" ", "") if isin_ok(q.upper().replace(" ", "")) else None

    try:
        quotes = [x for x in _search(isin or q, 10) if x.get("symbol") and x.get("isYahooFinance", True)]
    except Exception as e:  # síť / Yahoo
        log("resolve: search selhal", e)
        quotes = []

    # přesná shoda s plným symbolem (VWCE.DE, GC=F, ^GSPC) – uživatel ví, co chce
    exact = next((x for x in quotes if x["symbol"].upper() == q.upper()), None)
    if exact and not isin and re.search(r"[.\-=^]", q):
        return _finish(out, [exact], [], {"home": None}, "high", verify, existing_groups)

    quotes = [x for x in quotes if x.get("quoteType") not in SKIP_TYPES - want]

    if isin:
        listings = list(quotes)
        try:
            figi = _figi(isin)
        except Exception as e:
            log("resolve: OpenFIGI selhal", e)
            figi = []
        seen = {x["symbol"] for x in listings}
        etf = any(r.get("securityType") in ("ETP", "Mutual Fund") or "ETF" in (r.get("securityType2") or "")
                  for r in figi) or any(x.get("quoteType") == "ETF" for x in listings)
        for r in figi:
            if r.get("exchCode") not in FIGI_EXCH or not r.get("ticker"):
                continue
            suf, ex = FIGI_EXCH[r["exchCode"]]
            sym = r["ticker"].replace("/", "-").replace(" ", "-") + suf
            if sym not in seen and watchlist_edit.SYM_RE.match(sym):
                seen.add(sym)
                listings.append({"symbol": sym, "exchange": ex, "exchDisp": EX_DISP.get(ex, ex), "score": 0,
                                 "quoteType": "ETF" if etf else "EQUITY", "longname": r.get("name")})
        if not listings:
            return out
        ctx = {"ucits": etf and is_ucits(listings, isin), "home": ISIN_HOME.get(isin[:2])}
        out["isin"] = isin
        return _finish(out, listings, [], ctx, "high", verify, existing_groups)

    fuzzy = False
    if not quotes:  # překlep: zkusit kratší dotazy a vybrat podle podobnosti názvu
        quotes, fuzzy = _fuzzy(q, want), True
    if not quotes:
        return out
    # seskupit výpisy do instrumentů
    groups: list[list[dict]] = []
    for x in quotes:
        g = next((g for g in groups if same_instrument(g[0], x)), None)
        g.append(x) if g else groups.append([x])
    qu = q.upper().replace(" ", "")
    qn = norm_name(q)
    is_exact = lambda g: any(root(x["symbol"]).upper() == qu or qn and x.get("quoteType") != "INDEX"
                             and qn in (norm_name(x.get("longname") or ""), norm_name(x.get("shortname") or "")) for x in g)
    gscore = lambda g: max(_excess(x.get("score")) for x in g)
    groups.sort(key=lambda g: (not is_exact(g), -gscore(g)))
    top = groups[0]
    if len(groups) == 1:
        conf = "high"
    else:
        rival = groups[1]
        dominant = gscore(top) >= 3 * gscore(rival)
        if is_exact(top) and (not is_exact(rival) or dominant):
            conf = "high"
        elif dominant:
            conf = "medium"
        else:
            conf = "low"
    if fuzzy and conf == "high":
        conf = "medium"
    ctx = {"ucits": top[0].get("quoteType") == "ETF" and is_ucits(top), "home": None}
    # akcie kótovaná v USA i v Evropě (SAP, ASML, Shell): domovská burza podle země firmy
    if not ctx["ucits"] and any(x.get("exchange") in US for x in top) and any(x.get("exchange") in EU for x in top):
        try:
            c = _country(next(x["symbol"] for x in top if x.get("exchange") in US))
        except Exception:
            c = None
        if c and c != "United States":
            ctx["home"] = next((x.get("exchange") for x in top if EU.get(x.get("exchange")) == c), None)
    # málo výpisů (jen Švýcarsko, jen ADR…)? dohledat další burzy podle kořene symbolu
    best = min(top, key=lambda x: (rank(x, ctx), -_excess(x.get("score"))))
    if rank(best, ctx) > 0 and root(best["symbol"]).upper() != qu:
        try:
            seen = {x["symbol"] for x in top}
            top += [x for x in _search(root(best["symbol"]), 10)
                    if x.get("symbol") not in seen and same_instrument(best, x) and x.get("quoteType") == best.get("quoteType")]
        except Exception:
            pass
    if min(rank(x, ctx) for x in top) >= 6:  # jen regionální/OTC kotace → spíš špatná shoda, zeptat se
        conf = "low"
    others = [_brief(sorted(g, key=lambda x: (rank(x, ctx), -_excess(x.get("score"))))[0]) for g in groups[1:]]
    return _finish(out, top, others, ctx, conf, verify, existing_groups)


def _sim(q: str, x: dict) -> float:
    qn = norm_name(q) or q.lower()
    return max([difflib.SequenceMatcher(None, qn, n[:len(qn) + 2]).ratio() for n in _names(x)] + [0])


def _fuzzy(q: str, want: set) -> list[dict]:
    words = q.split()
    tries = ([words[0]] if len(words) > 1 else []) + [q[:max(3, len(q) * 2 // 3)].strip(), q[:4]]
    for t in dict.fromkeys(tries):
        try:
            res = [x for x in _search(t, 10) if x.get("symbol") and x.get("quoteType") not in SKIP_TYPES - want]
        except Exception:
            res = []
        res = [x for x in res if _sim(q, x) >= 0.7]
        if res:
            # Yahoo score přepočítat podle podobnosti, ať vyhraje nejpodobnější název
            return [dict(x, score=20000 + _excess(x.get("score")) * _sim(q, x) ** 8) for x in res]
    return []


def _finish(out, listings, others, ctx, conf, verify, existing_groups):
    ordered = sorted(listings, key=lambda x: (rank(x, ctx), -_excess(x.get("score"))))
    chosen, meta = ordered[0], None
    if verify:
        pence = None
        for x in ordered[:4]:
            try:
                m = _meta(x["symbol"])
            except Exception as e:
                log("resolve: ověření selhalo", x["symbol"], e)
                m = None
            # u UCITS ETF se vyhnout řadě v pencích (GBp), pokud existuje jiná
            if m and ctx.get("ucits") and m.get("currency") == "GBp":
                pence = pence or (x, m)
                continue
            if m:
                chosen, meta = x, m
                break
        if meta is None and pence:
            chosen, meta = pence
        if meta is None:
            out["confidence"] = "none"
            out["candidates"] = [_brief(x) for x in ordered[:6]] + others
            return out
    meta = meta or {}
    out.update(symbol=chosen["symbol"],
               name=_name(meta.get("name"), chosen.get("longname"), chosen.get("shortname")),
               currency=meta.get("currency"),
               quote_type=chosen.get("quoteType") or meta.get("quote_type"),
               exchange=chosen.get("exchDisp") or meta.get("exchange") or chosen.get("exchange"),
               confidence=conf, ambiguous=conf == "low")
    out["group"] = suggest_group(out["quote_type"], chosen.get("exchange"), chosen["symbol"], existing_groups)
    out["alternatives"] = [_brief(x) for x in ordered if x is not chosen][:6]
    if out["ambiguous"]:
        out["candidates"] = [_brief(chosen)] + others[:7]
    return out


# ---------- režim watchlistu ----------
def _verified(sym: str, meta: dict) -> bool:
    return sym in meta or (DATA / "prices" / f"{safe_name(sym)}.csv").exists()


def _is_yahoo_symbol(sym: str) -> bool:
    """Levné ověření neznámého symbolu: Yahoo search musí vrátit přesně tento symbol."""
    if not watchlist_edit.SYM_RE.match(sym):
        return False
    try:
        return any(x.get("symbol", "").upper() == sym for x in _search(sym, 5))
    except Exception:
        return True  # bez sítě nic neměnit


def _yq(s: str) -> str:
    return '"' + str(s).replace("\\", "").replace('"', "'") + '"'


def rewrite_entry(text: str, old: str, res: dict) -> str:
    """Textově přepíše položku `- symbol: <old>` na kanonický symbol, doplní chybějící name/group/isin
    a smaže `resolve: true`. Komentáře a zbytek souboru zůstanou."""
    lines = text.splitlines(keepends=True)
    pat = re.compile(r"^(\s*-\s*)(\{\s*)?symbol:\s*(['\"]?)" + re.escape(old) + r"\3\s*(?=[,}\n#]|$)")
    for i, l in enumerate(lines):
        m = pat.match(l)
        if not m:
            continue
        if m.group(2):  # flow styl {symbol: x, ...}
            new = l[:m.start(3)] + _yq(res["symbol"]) + l[m.end():]
            new = re.sub(r",\s*resolve:\s*\w+", "", new)
            for k in ("name", "group", "isin"):
                if res.get(k) and not re.search(rf"\b{k}:", new):
                    new = new.replace("}", f", {k}: {_yq(res[k])}}}", 1)
            lines[i] = new
            break
        lines[i] = l[:m.start(3)] + _yq(res["symbol"]) + l[m.end():]
        ind = " " * (len(m.group(1)))
        j, keys = i + 1, set()
        while j < len(lines) and re.match(rf"^{ind}\w", lines[j]) and not lines[j].lstrip().startswith("-"):
            k = lines[j].split(":", 1)[0].strip()
            if k == "resolve":
                del lines[j]
                continue
            keys.add(k)
            j += 1
        add = "".join(f"{ind}{k}: {_yq(res[k])}\n" for k in ("name", "group", "isin") if res.get(k) and k not in keys)
        if not lines[i].endswith("\n"):
            lines[i] += "\n"
        lines.insert(i + 1, add)
        break
    new = "".join(lines)
    yaml.safe_load(new)
    return new


def apply_watchlist(path=None, dry_run: bool = False) -> list[str]:
    from .util import read_json
    path = path or watchlist_edit.PATH
    raw = path.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"   # zachovat konce řádků souboru
    text = raw.replace("\r\n", "\n")
    cfg = yaml.safe_load(text) or {}
    tickers = cfg.get("tickers") or []
    meta = read_json(DATA / "meta.json", {}) or {}
    groups = list(dict.fromkeys(str(t.get("group")) for t in tickers if t.get("group")))
    present = {str(t.get("symbol", "")).upper() for t in tickers}
    msgs = []
    for t in tickers:
        old = str(t.get("symbol", "")).strip()
        if not old:
            continue
        force = bool(t.get("resolve"))
        if not force and _verified(old, meta):
            continue
        if not force and old == old.upper() and _is_yahoo_symbol(old):
            continue  # platný, jen ještě nestažený symbol
        res = resolve(old, groups)
        if not res["symbol"] or res["ambiguous"] or res["confidence"] == "none":
            cands = ", ".join(c["symbol"] for c in res["candidates"][:6]) or "nic nenalezeno"
            msgs.append(f"⚠ {old!r}: nejednoznačné ({cands}) – doplň symbol ručně")
            continue
        if res["symbol"].upper() in present and res["symbol"].upper() != old.upper():
            msgs.append(f"⚠ {old!r} → {res['symbol']}: už ve watchlistu je, položku smaž")
            continue
        fill = {"symbol": res["symbol"], "name": None if t.get("name") else clean_text(res["name"]),
                "group": None if t.get("group") else res["group"], "isin": None if t.get("isin") else res["isin"]}
        text = rewrite_entry(text, old, fill)
        present.add(res["symbol"].upper())
        msgs.append(f"✔ {old!r} → {res['symbol']} ({res['exchange']}, {res['currency']})")
    if not dry_run and text != raw.replace("\r\n", "\n"):
        path.write_bytes(text.replace("\n", eol).encode("utf-8"))
    return msgs


def clean_text(s: str | None, n: int = 60) -> str | None:
    """Název z Yahoo → bezpečný pro YAML/TEXT_RE (zahodí nepovolené znaky)."""
    if not s:
        return None
    s = "".join(ch for ch in s if watchlist_edit.TEXT_RE.match(ch)).strip()[:n].strip()
    return s or None


# ---------- režim GitHub Issue ----------
MARK = re.compile(r"<!--\s*resolve:\s*(\{.*?\})\s*-->", re.S)


def _fmt_res(r: dict) -> str:
    bits = [f"**{r['symbol']}**", r.get("name") or "", f"burza {r.get('exchange') or '?'}",
            f"měna {r.get('currency') or '?'}"]
    if r.get("isin"):
        bits.append(f"ISIN {r['isin']}")
    return " · ".join(b for b in bits if b)


def _ask(r: dict, query: str) -> tuple[str, str]:
    cands = r["candidates"]
    lines = [f"🤔 Na „{query}“ sedí víc instrumentů. Odpověz komentářem s **číslem** nebo přímo symbolem:", ""]
    for i, c in enumerate(cands, 1):
        lines.append(f"{i}. `{c['symbol']}` – {c.get('name') or ''} ({c.get('exchange') or '?'}, {c.get('quote_type') or '?'})")
    lines += ["", f"<!-- resolve: {json.dumps({'c': [c['symbol'] for c in cands], 'isin': r.get('isin')})} -->"]
    return "ask", "\n".join(lines)


def _add(r: dict, f: dict) -> tuple[str, str]:
    sym = r["symbol"].upper()
    if not watchlist_edit.SYM_RE.match(sym):
        return "fail", f"❌ Neplatný symbol {sym!r}."
    group = f.get("group") or r.get("group")
    if group and not watchlist_edit.TEXT_RE.match(group):
        return "fail", "❌ Neplatný název skupiny."
    target = None
    if f.get("target"):
        try:
            target = float(f["target"].replace(",", ".").rstrip(" %"))
        except ValueError:
            return "fail", "❌ Cílová váha musí být číslo."
    msg = watchlist_edit.add(sym, group, clean_text(r.get("name")), target, r.get("isin"))
    if "už" in msg:
        return "noop", f"ℹ️ {sym} už ve watchlistu je."
    return "done", f"✅ Přidáno: {_fmt_res(r)} · skupina {group}.\n\nStránka se aktualizuje za pár minut."


def handle_issue(event: str, body: str, comment: str = "", prev: str = "") -> tuple[str, str, str]:
    """→ (status done|noop|ask|fail|skip, krátká zpráva, text komentáře)."""
    f = watchlist_edit.parse_issue(body)
    query = (f.get("query") or f.get("symbol") or "").strip()[:80]
    cfg = yaml.safe_load(watchlist_edit.PATH.read_text(encoding="utf-8")) or {}
    tickers = cfg.get("tickers") or []
    groups = list(dict.fromkeys(str(t.get("group")) for t in tickers if t.get("group")))

    if f.get("action", "").startswith("odebrat"):
        if event != "issues":
            return "skip", "", ""
        qa, qn = query.upper(), norm_name(query)
        hits = [t["symbol"] for t in tickers if str(t.get("symbol", "")).upper() == qa]
        if not hits and qn:
            hits = [t["symbol"] for t in tickers if qn in norm_name(str(t.get("name") or "")) or qn == norm_name(str(t["symbol"]))]
        if not hits:
            r = resolve(query, groups, verify=False)
            hits = [t["symbol"] for t in tickers if r["symbol"] and str(t["symbol"]).upper() == r["symbol"].upper()]
        if len(hits) != 1:
            return "fail", "nenalezeno", f"❌ „{query}“ ve watchlistu nenacházím jednoznačně ({', '.join(hits) or 'nic'})."
        msg = watchlist_edit.remove(str(hits[0]).upper())
        return "done", msg, f"✅ Odebráno: **{hits[0]}**. Stránka se aktualizuje za pár minut."

    if event == "issue_comment":
        reply = (comment or "").strip().splitlines()[0].strip().strip("`*") if (comment or "").strip() else ""
        marks = MARK.findall(prev or "")  # poslední nabídka bota
        st = json.loads(marks[-1]) if marks else {"c": []}
        if re.fullmatch(r"\d{1,2}", reply):
            i = int(reply) - 1
            if not 0 <= i < len(st["c"]):
                return "fail", "mimo rozsah", f"❌ Číslo {reply} v nabídce není."
            reply = st["c"][i]
        if not reply or len(reply) > 80:
            return "fail", "prázdná odpověď", "❌ Odpověz číslem z nabídky nebo symbolem."
        r = resolve(reply, groups)
        if r["symbol"] and st.get("isin") and r["symbol"] in st["c"]:
            r["isin"] = st["isin"]
        query = reply
    else:
        if not query:
            return "fail", "prázdný dotaz", "❌ Formulář neobsahuje, co přidat."
        r = resolve(query, groups)

    if not r["symbol"] and not r["candidates"]:
        return "fail", "nenalezeno", f"❌ Na „{query}“ jsem nic nenašel. Zkus jiný název, ISIN nebo Yahoo symbol (např. VWCE.DE)."
    if r["ambiguous"] or not r["symbol"]:
        st_, txt = _ask(r, query)
        return st_, "nejednoznačné", txt
    st_, txt = _add(r, f)
    return st_, f"{r['symbol']}", txt


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("query", nargs="*")
    ap.add_argument("--apply", action="store_true", help="vyřešit neověřené položky watchlist.yml")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--issue", action="store_true", help="zpracovat GitHub Issue (env EVENT, BODY, COMMENT, PREV_FILE, COMMENT_FILE)")
    a = ap.parse_args(argv)
    if a.apply:
        try:
            for m in apply_watchlist(dry_run=a.dry_run):
                print(m)
        except Exception as e:  # nikdy neshodit build
            print(f"⚠ resolve --apply selhal: {e}", file=sys.stderr)
        return 0
    if a.issue:
        prev_f = os.environ.get("PREV_FILE")
        prev = open(prev_f, encoding="utf-8").read() if prev_f and os.path.exists(prev_f) else ""
        status, msg, text = handle_issue(os.environ.get("EVENT", "issues"), os.environ.get("BODY", ""),
                                         os.environ.get("COMMENT", ""), prev)
        with open(os.environ.get("COMMENT_FILE", "comment.md"), "w", encoding="utf-8") as fh:
            fh.write(text)
        print(f"status={status}")
        print("msg=" + re.sub(r"[\r\n]+", " ", msg)[:120])
        return 0
    print(json.dumps(resolve(" ".join(a.query)), ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
