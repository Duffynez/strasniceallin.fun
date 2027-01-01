"""Historie fundamentů, výnos pro akcionáře a „známé fondy“ (13F) pro US akcie.

Zdroj: SEC EDGAR (public domain, bez klíče, User-Agent `sec.UA`, ~6 req/s přes `sec._get`).
  a) companyfacts (data.sec.gov/api/xbrl/companyfacts/CIK##########.json) → roční řady za ~10 let:
     tržby, čistý zisk, EPS (zředěný), OCF, capex, FCF = OCF − capex, dividenda na akcii, vyplacené
     dividendy, zpětné odkupy, emise akcií; počet akcií v čase (titulní strana dei).
     TTM dividendy + čisté buybacky (odkupy − emise) / tržní kapitalizace = „shareholder yield“.
     Hodnoty na akcii a počty akcií se přepočítávají na dnešní split (split po datu podání → úprava).
  b) 13F-HR „information table“ několika známých fondů → drží fond akcii? změna proti min. čtvrtletí.

Cache (commituje se, drží se malá – jen extrahované řady, ne surové JSONy):
  data/fundhist/<SYM>.json        roční řady + TTM, obnova 1× týdně
  data/fundhist/13f_<CIK>.json    poslední 2 čtvrtletí agregovaných pozic fondu, kontrola 1× týdně
Výstup pro web: site/data/x_fundhist.json.  Není to investiční doporučení.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone

from . import scope, sec
from .util import log, now_iso, read_json, safe_name, write_json

REFRESH_DAYS = 7
MAX_FETCH = 12      # companyfacts za běh (velké JSONy, 1–3 s/ks); ~25 US akcií → první plnění za 2–3 běhy
TIME_CAP = 120      # s – strop stahování companyfacts za běh
YEARS = 11  # 11 bodů = 10 let změny (CAGR 10R)
ANNUAL_FORMS = {"10-K", "10-K/A", "10-KT", "20-F", "40-F"}

# klíč → (fallback tagy us-gaap, „ps“ = na akcii / „usd“ / „sh“ = počet akcií)
SERIES = {
    "revenue": (sec.TAGS["revenue"], "usd"),
    "net_income": (["NetIncomeLoss", "ProfitLoss"], "usd"),
    "eps": (["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"], "ps"),
    "ocf": (sec.TAGS["ocf"], "usd"),
    "capex": (sec.TAGS["capex"], "usd"),
    "dps": (["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], "ps"),
    "div_paid": (["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"], "usd"),
    "buyback": (["PaymentsForRepurchaseOfCommonStock"], "usd"),
    "issuance": (["ProceedsFromIssuanceOfCommonStock", "ProceedsFromStockOptionsExercised"], "usd"),
    "shares_dil": (["WeightedAverageNumberOfDilutedSharesOutstanding"], "sh"),
}
TTM_KEYS = ("div_paid", "buyback", "issuance")

# Známé fondy (13F-HR). Výběr: dlouhodobí, koncentrovaní „quality/value“ investoři, kteří podávají 13F
# a jejichž portfolia jsou veřejně sledovaná. Přepsatelné v watchlist.yml → settings.fundhist.funds.
FUNDS = [
    {"cik": 1067983, "name": "Berkshire Hathaway (W. Buffett)"},   # nejsledovanější portfolio světa
    {"cik": 1336528, "name": "Pershing Square (B. Ackman)"},       # ~10 koncentrovaných pozic
    {"cik": 1569205, "name": "Fundsmith (T. Smith)"},              # oblíbený evropský „quality“ fond
    {"cik": 1112520, "name": "Akre Capital (Akre/Saler/Neff)"},    # „compounders“ (MA, V, MSFT, KKR…)
    {"cik": 1096343, "name": "Markel Group (T. Gayner)"},          # „mini-Berkshire“, široké akciové portfolio
]
MIN_CHANGE = 0.10  # menší změna počtu akcií q/q = „beze změny“


# ---------------- pomocné ----------------
CACHE_V = 2     # zvýšit při změně extract() -> řady se stáhnou znovu


def _d(s: str) -> date:
    return date.fromisoformat(s[:10])


def fy_label(end: str) -> int:
    """Fiskální rok podle konce období; 52/53týdenní roky končící v 1. týdnu ledna patří k předchozímu."""
    e = _d(end)
    return e.year - 1 if e.month == 1 and e.day <= 7 else e.year


def split_factor(splits: list, after: str) -> float:
    """Součin poměrů splitů s datem PO `after` (hodnota podaná před splitem → přepočet na dnešek)."""
    f = 1.0
    for d, r in splits or []:
        if str(d)[:10] > after[:10] and r and r > 0:
            f *= float(r)
    return f


def _units(us_gaap: dict, tag: str):
    node = us_gaap.get(tag)
    if not node:
        return []
    u = node.get("units", {})
    for k in ("USD", "USD/shares", "shares"):
        if k in u:
            return u[k]
    return []  # jiné měny (20-F v EUR…) vynecháváme – nesrovnatelné s cenou v USD


def annual(us_gaap: dict, tags: list[str]) -> dict[int, dict]:
    """Roční hodnoty (perioda 350–380 dní z 10-K) slepené z fallback tagů.
    Pro každou periodu verze z nejnovějšího podání; tagy podle priority, další doplní chybějící roky."""
    out: dict[int, dict] = {}
    for tag in tags:
        per: dict[tuple, dict] = {}
        for f in _units(us_gaap, tag):
            if f.get("form") not in ANNUAL_FORMS or not f.get("start"):
                continue
            if not 350 <= (_d(f["end"]) - _d(f["start"])).days <= 380:
                continue
            k = (f["start"], f["end"])
            if k not in per or f["filed"] >= per[k]["filed"]:
                per[k] = f
        by_year: dict[int, dict] = {}
        for f in per.values():
            y = fy_label(f["end"])
            if y not in by_year or f["end"] > by_year[y]["end"]:
                by_year[y] = f
        for y, f in by_year.items():
            out.setdefault(y, {"val": f["val"], "end": f["end"], "filed": f["filed"], "tag": tag})
    return out


def ttm(us_gaap: dict, tags: list[str], ref: date | None):
    """TTM přes sec.ttm_flow; tag s nejčerstvějším obdobím. Starší než ref o >120 dní → None, o >540 dní → 0 (firma přestala)."""
    best = None
    for tag in tags:
        facts = _units(us_gaap, tag)
        r = sec.ttm_flow(facts) if facts else None
        if r and (best is None or r[1] > best[1]):
            best = (r[0], r[1], tag)
    if best is None:
        return None
    if ref and (ref - best[1]).days > 120:
        # přes rok a půl bez údaje = firma přestala; kratší mezera = nejspíš jen změnila štítek výkazu -> nevíme
        return 0.0 if (ref - best[1]).days > 540 or not best[0] else None
    return best[0]


def share_history(facts: dict, splits: list, n: int = 44) -> list[list]:
    """Počet akcií v oběhu z titulní strany podání (dei), třídy sečtené, přepočtené na dnešní split.
    Fallback: roční vážený zředěný počet akcií."""
    arr = facts.get("dei", {}).get("EntityCommonStockSharesOutstanding", {}).get("units", {}).get("shares", [])
    by_acc: dict[str, dict] = {}
    for f in arr:
        a = by_acc.setdefault(f["accn"], {"end": f["end"], "filed": f["filed"], "val": {}})
        if f["end"] > a["end"]:
            a["end"] = f["end"]
        a["val"].setdefault(f["end"], 0)
        a["val"][f["end"]] += f["val"]
    pts: dict[str, float] = {}
    for a in sorted(by_acc.values(), key=lambda a: a["filed"]):
        v = a["val"][a["end"]]
        if v > 0:
            pts[a["end"]] = v * split_factor(splits, a["end"])
    an = annual(facts.get("us-gaap", {}), SERIES["shares_dil"][0])
    last_an = max((f["end"] for f in an.values()), default="")
    if len(pts) >= 4 and (not last_an or (_d(last_an) - _d(max(pts))).days < 200):   # řada z titulní strany může roky končit (Nike 2015)
        return [[d, round(v)] for d, v in sorted(pts.items())][-n:]
    return [[f["end"], round(f["val"] * split_factor(splits, f["filed"]))] for _, f in sorted(an.items())][-n:]


def cagr(vals: list, n: int):
    """CAGR za n let z posledního bodu; jen když obě hodnoty > 0."""
    if len(vals) <= n:
        return None
    a, b = vals[-1 - n], vals[-1]
    if a is None or b is None or a <= 0 or b <= 0:
        return None
    return (b / a) ** (1 / n) - 1


def extract(facts: dict, splits: list | None = None) -> dict:
    """Z companyfacts JSONu → malý dict pro cache (roky, řady, TTM, historie akcií)."""
    splits = splits or []
    ug = facts.get("facts", {}).get("us-gaap", {})
    raw = {k: annual(ug, tags) for k, (tags, _) in SERIES.items()}
    years = sorted(set(raw["revenue"]) | set(raw["eps"]) | set(raw["ocf"]))[-YEARS:]
    ser: dict[str, list] = {}
    for k, (_, kind) in SERIES.items():
        row = []
        for y in years:
            f = raw[k].get(y)
            if not f:
                row.append(None)
                continue
            v = f["val"]
            sf = split_factor(splits, f["filed"]) if kind in ("ps", "sh") else 1.0
            row.append(v / sf if kind == "ps" else v * sf)
        ser[k] = row
    ser["fcf"] = [(o - c) if o is not None and c is not None else None for o, c in zip(ser["ocf"], ser["capex"])]
    # DPS chybí → odhad = vyplacené dividendy / vážený počet akcií
    ser["dps_est"] = [d is None and p is not None and s for d, p, s in zip(ser["dps"], ser["div_paid"], ser["shares_dil"])]
    ser["dps"] = [d if d is not None else (p / s if p is not None and s else None)
                  for d, p, s in zip(ser["dps"], ser["div_paid"], ser["shares_dil"])]
    ends = [max((raw[k][y]["end"] for k in ("revenue", "eps", "ocf") if y in raw[k]), default=None) for y in years]
    ref_end = None
    rev_facts = [f for t in SERIES["revenue"][0] for f in _units(ug, t) if f.get("start")]
    if rev_facts:
        ref_end = max(_d(f["end"]) for f in rev_facts)
    t = {k: ttm(ug, SERIES[k][0], ref_end) for k in TTM_KEYS}
    return {"name": facts.get("entityName"), "years": years, "fy_end": ends,
            "s": {k: ser[k] for k in ("revenue", "net_income", "eps", "fcf", "dps", "div_paid", "buyback", "shares_dil")},
            "dps_est": any(ser["dps_est"]),
            "ttm": t, "ttm_end": ref_end.isoformat() if ref_end else None,
            "shares": share_history(facts.get("facts", {}), splits)}


def enrich(c: dict, price: float | None, shares_now: float | None, div_yield: float | None = None) -> dict:
    """Doplní CAGR, shareholder yield (k aktuální ceně) a změnu počtu akcií."""
    s = c["s"]
    out = {k: c[k] for k in ("name", "years", "fy_end", "s", "dps_est", "ttm_end", "shares")}
    out["cagr"] = {k: {str(n): cagr(s[k], n) for n in (3, 5, 10)} for k in ("revenue", "eps", "fcf", "dps")}
    sh = c["shares"]
    # firma počet akcií do výkazů přestala psát jedním číslem (Berkshire: třídy A a B od 2011) -> stará řada nic neříká
    if sh and c.get("ttm_end") and (_d(c["ttm_end"]) - _d(sh[-1][0])).days > 730:
        sh = out["shares"] = []
    if not shares_now and sh:
        shares_now = sh[-1][1]
    def sh_chg(years):
        if len(sh) < 2:
            return None
        last = _d(sh[-1][0])
        old = [p for p in sh if (last - _d(p[0])).days >= years * 365 - 45]
        if not old:
            return None
        p = old[-1]
        yrs = (last - _d(p[0])).days / 365.25
        return (sh[-1][1] / p[1]) ** (1 / yrs) - 1 if p[1] > 0 and yrs > 0 else None
    out["shares_cagr"] = {"1": sh_chg(1), "5": sh_chg(5), "10": sh_chg(10)}
    t = c.get("ttm") or {}
    mcap = price * shares_now if price and shares_now else None
    div, bb, iss = t.get("div_paid"), t.get("buyback"), t.get("issuance")
    if div is None and mcap and div_yield:      # výkaz dividendy neuvádí jednoznačně -> podle skutečných výplat
        div = div_yield * mcap
    net_bb = (bb or 0) - (iss or 0) if bb is not None or iss is not None else None
    y = {"div": div, "buyback": bb, "issuance": iss, "net_buyback": net_bb, "mcap": mcap}
    if mcap:
        y["div_yield"] = div / mcap if div is not None else None
        y["bb_yield"] = net_bb / mcap if net_bb is not None else None
        y["total"] = ((div or 0) + (net_bb or 0)) / mcap if (div is not None or net_bb is not None) else None
    out["yield"] = y
    return out


# ---------------- 13F ----------------
NS_RE = re.compile(r"\{[^}]*\}")


def parse_infotable(xml: bytes) -> dict[str, list]:
    """information table → {cusip: [jméno, třída, kusy, hodnota]}; sečte řádky (víc správců u Berkshire),
    vynechá opce (putCall) a dluhopisy (PRN)."""
    root = ET.fromstring(xml)
    out: dict[str, list] = {}
    for el in root.iter():
        if NS_RE.sub("", el.tag) != "infoTable":
            continue
        v = {NS_RE.sub("", x.tag): (x.text or "").strip() for x in el.iter()}
        if v.get("putCall") or v.get("sshPrnamtType", "SH").upper() != "SH":
            continue
        cu = v.get("cusip", "").upper()
        if not cu:
            continue
        h = out.setdefault(cu, [v.get("nameOfIssuer", ""), v.get("titleOfClass", ""), 0, 0])
        h[2] += float(v.get("sshPrnamt") or 0)
        h[3] += float(v.get("value") or 0)
    return out


def latest_13f(sub: dict, n: int = 2) -> list[dict]:
    """Posledních n čtvrtletí (originální 13F-HR, ne /A) ze submissions fondu."""
    r = sub.get("filings", {}).get("recent", {})
    seen, out = set(), []
    for i, form in enumerate(r.get("form", [])):
        if form != "13F-HR":
            continue
        per = r["reportDate"][i]
        if per in seen:
            continue
        seen.add(per)
        out.append({"period": per, "filed": r["filingDate"][i], "acc": r["accessionNumber"][i]})
    return sorted(out, key=lambda x: x["period"], reverse=True)[:n]


def info_table_names(index: dict) -> list[str]:
    items = index.get("directory", {}).get("item", [])
    names = [i["name"] for i in items if i.get("name", "").lower().endswith(".xml")]
    return [x for x in names if x.lower() != "primary_doc.xml"] or names


def update_fund(fund: dict, cache_dir, today: str, get=None) -> dict:
    """Zkontroluje (1× týdně) nové 13F-HR fondu a stáhne chybějící čtvrtletí. Vrací cache fondu."""
    get = get or sec._get
    cik = int(fund["cik"])
    p = cache_dir / f"13f_{cik}.json"
    c = read_json(p, {}) or {}
    if c.get("checked") and (_d(today) - _d(c["checked"])).days < REFRESH_DAYS:
        return c
    import json
    sub = json.loads(get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json"))
    have = {f["period"]: f for f in c.get("filings", [])}
    new = []
    for f in latest_13f(sub):
        if f["period"] in have and have[f["period"]].get("acc") == f["acc"]:
            new.append(have[f["period"]])
            continue
        base = f"https://www.sec.gov/Archives/edgar/data/{cik}/{f['acc'].replace('-', '')}"
        idx = json.loads(get(f"{base}/index.json"))
        hold = None
        for nm in info_table_names(idx):
            try:
                hold = parse_infotable(get(f"{base}/{nm}"))
                if hold:
                    break
            except ET.ParseError:
                continue
        if hold is None:
            continue
        if f["period"] < "2022-12-31":  # do 2022 se hodnoty uváděly v tisících USD
            for h in hold.values():
                h[3] *= 1000
        new.append({**f, "url": f"{base}/{f['acc']}-index.html", "holdings": hold})
    c = {"cik": cik, "name": sub.get("name") or fund.get("name"), "checked": today, "filings": new or c.get("filings", [])}
    write_json(p, c)
    return c


_SUFFIX = {"INC", "CORP", "CORPORATION", "CO", "COMPANY", "LTD", "PLC", "HLDGS", "HOLDINGS", "THE", "NEW",
           "DEL", "DE", "COM", "CL", "A", "B", "N", "V", "NV", "SA", "AG", "LP", "OF", "AND"}


def norm_name(s: str) -> str:
    s = re.sub(r"[^A-Z0-9 ]", " ", (s or "").upper().replace("&", " "))
    return " ".join(w for w in s.split() if w not in _SUFFIX)


def match(holdings: dict, name: str | None, cusip: str | None) -> list:
    """Pozice fondu v akcii: podle CUSIP (z nastavení), jinak podle normalizovaného jména emitenta
    (sečte všechny třídy – např. Alphabet A + C)."""
    if cusip:
        cu = cusip.upper()
        return [h for k, h in holdings.items() if k[:6] == cu[:6] and (len(cu) < 9 or k[6:8] == cu[6:8])]
    n = norm_name(name)
    return [h for h in holdings.values() if n and norm_name(h[0]) == n]


def fund_positions(funds: list[dict], name: str | None, cusip: str | None, min_change: float = MIN_CHANGE) -> list[dict]:
    rows = []
    for f in funds:
        fl = f.get("filings") or []
        if not fl:
            continue
        cur, prev = fl[0], (fl[1] if len(fl) > 1 else None)
        hc = match(cur["holdings"], name, cusip)
        hp = match(prev["holdings"], name, cusip) if prev else []
        sc, vc = sum(h[2] for h in hc), sum(h[3] for h in hc)
        sp = sum(h[2] for h in hp)
        if not sc and not sp:
            continue
        tot = sum(h[3] for h in cur["holdings"].values()) or None
        if prev is None:
            chg = None
        elif sc and not sp:
            chg = "new"
        elif sp and not sc:
            chg = "sold"
        elif abs(sc / sp - 1) >= min_change:
            chg = "up" if sc > sp else "down"
        else:
            chg = "same"
        rows.append({"cik": f["cik"], "fund": f.get("label") or f.get("name"), "period": cur["period"],
                     "filed": cur["filed"], "url": cur.get("url"), "shares": sc, "value": vc,
                     "weight": vc / tot if tot else None, "prev_shares": sp if prev else None,
                     "prev_period": prev["period"] if prev else None, "chg": chg,
                     "chg_pct": (sc / sp - 1) if sp and sc else None})
    return rows


def us_closed(y: int) -> dict:
    from .x_marketcal import holidays
    return holidays("US", y)[0]


def next_13f_deadline(today: date) -> tuple[date, str]:
    """Nejbližší zákonná lhůta 13F (45 dní po konci čtvrtletí)."""
    for y in (today.year - 1, today.year, today.year + 1):
        for m, d in ((3, 31), (6, 30), (9, 30), (12, 31)):
            dl = date(y, m, d) + timedelta(days=45)
            while dl.weekday() >= 5 or dl.isoformat() in us_closed(dl.year):   # lhůta SEC se posouvá na další pracovní den
                dl += timedelta(days=1)
            if dl >= today:
                return dl, f"Q{(m - 1) // 3 + 1} {y}"
    raise AssertionError


# ---------------- běh ----------------
def _splits(sym: str) -> list:
    try:
        from . import prices
        df = prices.load(sym)
        if df is None:
            return []
        s = df[(df["split"] > 0) & (df["split"] != 1)]["split"]
        return [[str(d.date()), float(v)] for d, v in s.items()]
    except Exception:
        return []


def run(ctx: dict) -> dict:
    st = (ctx.get("settings") or {}).get("fundhist") or {}
    if st.get("enabled") is False:
        return {"ok": True, "skipped": "vypnuto"}
    cache_dir = ctx["data"] / "fundhist"
    cache_dir.mkdir(parents=True, exist_ok=True)
    today = (ctx.get("now") or now_iso())[:10]
    secc = ctx.get("sec") or {}
    rows = {r["symbol"]: r for r in ctx.get("rows", [])}
    cusips = {k.upper(): v for k, v in (st.get("cusips") or {}).items()}
    out, errs, fetched = {}, [], 0

    # a+b) companyfacts → roční řady (1× týdně; za běh max. MAX_FETCH / TIME_CAP, nejstarší napřed)
    budget = scope.Budget(seconds=TIME_CAP, count=MAX_FETCH)
    cached = {sym: read_json(cache_dir / f"{safe_name(sym)}.json") for sym in secc}
    order = sorted(secc, key=lambda s: (cached.get(s) or {}).get("updated") or "")
    for sym in order:
        sc = secc[sym]
        if sym not in rows or not sc.get("cik"):
            continue
        p = cache_dir / f"{safe_name(sym)}.json"
        c = cached.get(sym)
        stale = not c or c.get("v") != CACHE_V or (_d(today) - _d(c.get("updated", "2000-01-01"))).days >= REFRESH_DAYS
        if stale and not ctx.get("fast") and budget.take():
            try:
                facts = sec.company_facts(sc["cik"])
                c = {**extract(facts, _splits(sym)), "updated": today, "cik": sc["cik"], "v": CACHE_V}
                write_json(p, c, compact=False)
                fetched += 1
            except Exception as e:
                log(f"fundhist {sym}: {e}")
                errs.append(f"{sym}: {e}")
        if not c:
            continue
        m = rows[sym].get("m") or {}
        fm = ((sc.get("fundamentals") or {}).get("metrics") or {})
        try:
            out[sym] = enrich(c, m.get("price"), fm.get("shares"), m.get("div_yield_ttm"))
            out[sym]["cik"] = sc["cik"]
        except Exception as e:
            errs.append(f"{sym} enrich: {e}")

    out = {s: out[s] for s in secc if s in out}   # pořadí jako v SEC cache (watchlist)

    # c) 13F známých fondů
    funds_cfg = st.get("funds") or FUNDS
    funds = []
    if out and st.get("funds_13f", True) is not False:
        for f in funds_cfg:
            try:
                if ctx.get("fast"):
                    c = read_json(cache_dir / f"13f_{int(f['cik'])}.json") or {}
                else:
                    c = update_fund(f, cache_dir, today)
                if c:
                    funds.append({**c, "label": f.get("name") or c.get("name")})
            except Exception as e:
                log(f"fundhist 13F {f.get('cik')}: {e}")
                errs.append(f"13F {f.get('cik')}: {e}")
                c = read_json(cache_dir / f"13f_{int(f['cik'])}.json")
                if c:
                    funds.append({**c, "label": f.get("name") or c.get("name")})
    min_chg = float(st.get("min_change", MIN_CHANGE))
    for sym, o in out.items():
        nm = (secc[sym].get("fundamentals") or {}).get("name") or o.get("name")
        o["funds"] = fund_positions(funds, nm, cusips.get(sym), min_chg)

    # upozornění: známý fond otevřel / zcela prodal pozici
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "fund_13f")
        if r:
            kinds = set(r.get("changes") or ["new", "sold"])
            for sym, o in out.items():
                for x in o["funds"]:
                    if x["chg"] in kinds:
                        txt = {"new": "nově koupil", "sold": "zcela prodal", "up": "navýšil", "down": "snížil"}[x["chg"]]
                        ctx.setdefault("alerts", {})[f"fund_13f:{x['cik']}:{sym}:{x['period']}"] = \
                            f"{sym}: {x['fund']} {txt} pozici (13F k {x['period']})"
    except Exception as e:
        errs.append(f"alerts: {e}")

    # kalendář: nejbližší lhůta 13F
    if out:
        dl, q = next_13f_deadline(_d(today))
        ctx.setdefault("cal_events", []).append(
            {"date": dl.isoformat(), "title": f"Lhůta 13F za {q} (portfolia velkých fondů)", "symbol": None,
             "kind": "13f", "url": "https://www.sec.gov/divisions/investment/13ffaq"})

    write_json(ctx["out"] / "x_fundhist.json", {
        "generated": ctx.get("now") or now_iso(), "src": "SEC EDGAR (XBRL companyfacts, 13F-HR)", "min_change": min_chg,
        "funds": [{"cik": f["cik"], "name": f["label"], "period": (f.get("filings") or [{}])[0].get("period"),
                   "filed": (f.get("filings") or [{}])[0].get("filed")} for f in funds],
        "tickers": out})
    res = {"ok": not errs or bool(out), "src": "SEC EDGAR", "tickers": len(out), "fetched": fetched,
           "funds": len(funds)}
    if errs:
        res["err"] = "; ".join(errs)[:500]
    return res
