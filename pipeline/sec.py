"""SEC EDGAR (data.sec.gov) – fundamenty (TTM), insider obchody (Form 4) a filingy.

Zdarma, bez klíče. SEC vyžaduje User-Agent s kontaktem -> proměnná prostředí
SEC_USER_AGENT (v GitHubu jako Secret), např. "muj-dashboard jmeno@domena.cz".
Limit 10 req/s – držíme ~6 req/s. Jen pro US firmy (ty, co podávají 10-K/10-Q).

TTM = poslední FY + aktuální YTD − YTD o rok dříve (funguje i pro kumulativní cash-flow).
"""
from __future__ import annotations

import gzip
import json
import os
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, timedelta

from . import scope

UA = os.environ.get("SEC_USER_AGENT") or "personal-invest-dashboard contact@example.com"
_last_call = 0.0

# Strop jednoho běhu pro VŠECHNY dotazy na SEC (build.run_sec + x_secwarn + x_fundhist): ~25 US akcií
# × (submissions + companyfacts + ≤ 25 Form 4) ≈ 700 dotazů ≈ 4–5 min při prvním běhu; pak jen 1× denně.
RUN_BUDGET_S = 480
DEAD_AFTER = 3          # tolik síťových chyb za sebou → SEC v tomto běhu nevoláme (jinak 30 s timeout × stovky URL)
_t0: float | None = None
_fails = 0


class SecUnavailable(RuntimeError):
    """SEC v tomto běhu nevoláme (jistič nebo vyčerpaný časový strop) – zbytek příště z cache."""


def reset_run() -> None:
    global _t0, _fails
    _t0, _fails = None, 0


def _get(url: str) -> bytes:
    global _last_call, _t0, _fails
    if _t0 is None:
        _t0 = time.monotonic()
    if _fails >= DEAD_AFTER:
        raise SecUnavailable("SEC v tomto běhu nereaguje – přeskočeno")
    if time.monotonic() - _t0 > RUN_BUDGET_S:
        raise SecUnavailable(f"vyčerpán časový strop SEC ({RUN_BUDGET_S} s) – zbytek v dalším běhu")
    wait = 0.16 - (time.time() - _last_call)
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
    except urllib.error.HTTPError as e:
        _last_call = time.time()
        if e.code in (403, 429):    # SEC blokuje (chybí User-Agent / překročen limit) → dál nezkoušet
            _fails = DEAD_AFTER
        raise
    except Exception:
        _last_call = time.time()
        _fails += 1
        raise
    _fails = 0
    _last_call = time.time()
    return raw


def get_json(url: str) -> dict:
    return json.loads(_get(url))


_TICKERS: dict[str, int] | None = None


def _leveraged_in_watchlist(ticker: str) -> bool:
    """Páková varianta / produkt podle watchlistu (variant_of, tracks, leverage) – SEC ji nepotřebuje."""
    try:
        from .util import load_config
        t = next((x for x in load_config()["tickers"] if x["symbol"] == ticker.upper()), None)
        return scope.cfg_leveraged(t)
    except Exception:
        return False


def ticker_to_cik(ticker: str) -> str | None:
    """None = není US emitent podávající na SEC (ETF, evropské akcie, index, kurz, páková varianta…)."""
    global _TICKERS
    if scope.sym_kind(ticker) in ("index", "fx", "future", "crypto") or _leveraged_in_watchlist(ticker):
        return None
    if _TICKERS is None:
        data = get_json("https://www.sec.gov/files/company_tickers.json")
        _TICKERS = {v["ticker"].upper(): v["cik_str"] for v in data.values()}
    t = ticker.upper().replace(".", "-")  # BRK.B -> BRK-B (tak je to v souboru)
    return f"{_TICKERS[t]:010d}" if t in _TICKERS else None


# Fallback seznamy tagu - firmy pouzivaji ruzne koncepty pro totez.
TAGS = {
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueNet",
        "RevenuesNetOfInterestExpense",  # banky (JPM aj.)
    ],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["OperatingIncomeLoss"],
    "net_income": ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"],
    "eps_diluted": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
    "ocf": ["NetCashProvidedByUsedInOperatingActivities",
            "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment",
              "PaymentsToAcquireProductiveAssets"],
    "dna": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization",
            "DepreciationAmortizationAndAccretionNet", "Depreciation"],
    "dividends_paid": ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"],
    "dps": ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"],
    # instant (rozvaha)
    "cash": ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "st_investments": ["MarketableSecuritiesCurrent", "ShortTermInvestments",
                       "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
    "debt_lt": ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations",
                "LongTermDebtAndFinanceLeaseObligationsNoncurrent", "LongTermDebt"],
    "debt_current": ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "DebtCurrent"],
    "commercial_paper": ["CommercialPaper", "ShortTermBorrowings"],
    "equity": ["StockholdersEquity",
               "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
}

FLOW = {"revenue", "gross_profit", "operating_income", "net_income", "eps_diluted",
        "ocf", "capex", "dna", "dividends_paid", "dps"}


def _d(s: str) -> date:
    return date.fromisoformat(s)


def _facts(us_gaap: dict, tag: str) -> list[dict]:
    node = us_gaap.get(tag)
    if not node:
        return []
    units = node["units"]
    for u in ("USD", "USD/shares", "shares"):
        if u in units:
            return units[u]
    return next(iter(units.values()))


def _dedupe(facts: list[dict], flow: bool) -> dict:
    """Stejna perioda se opakuje v dalsich podanich (srovnavaci sloupce).
    Bereme verzi z nejnovejsiho podani (zachyti i restatementy)."""
    out = {}
    for f in facts:
        if f.get("form") not in ("10-K", "10-Q", "10-K/A", "10-Q/A", "20-F", "40-F", "6-K", "8-K"):
            continue
        key = (f.get("start"), f["end"]) if flow else f["end"]
        if flow and not f.get("start"):
            continue
        if key not in out or f["filed"] >= out[key]["filed"]:
            out[key] = f
    return out


def ttm_flow(facts: list[dict]):
    """Vrati (hodnota, konec_obdobi, popis_metody) nebo None."""
    per = _dedupe(facts, flow=True)
    if not per:
        return None
    rows = [(_d(s), _d(e), f["val"]) for (s, e), f in per.items()]
    latest_end = max(e for _, e, _ in rows)

    def find(end, min_days, max_days):
        c = [(s, e, v) for s, e, v in rows
             if abs((e - end).days) <= 7 and min_days <= (e - s).days <= max_days]
        return c[0] if c else None

    annual = find(latest_end, 350, 380)
    if annual:
        return annual[2], latest_end, "FY (10-K)"
    # YTD = nejdelsi obdobi koncici latest_end
    ytds = sorted([r for r in rows if abs((r[1] - latest_end).days) <= 7 and (r[1] - r[0]).days < 350],
                  key=lambda r: (r[1] - r[0]).days, reverse=True)
    if not ytds:
        return None
    ys, ye, yv = ytds[0]
    ylen = (ye - ys).days
    fy = find(ys - timedelta(days=1), 350, 380)          # FY koncici den pred zacatkem YTD
    prev = find(ye - timedelta(days=364), ylen - 10, ylen + 10)  # stejne YTD o rok driv
    if fy and prev:
        return fy[2] + yv - prev[2], latest_end, f"FY + YTD({ylen}d) - YTD_prev"
    # nouzove: soucet 4 poslednich ctvrtleti (~90 dni), pokud existuji
    qs = sorted([r for r in rows if 80 <= (r[1] - r[0]).days <= 100], key=lambda r: r[1], reverse=True)
    if len(qs) >= 4 and (qs[0][1] - qs[3][1]).days < 300:
        return sum(q[2] for q in qs[:4]), latest_end, "sum 4Q"
    return None


def latest_instant(facts: list[dict]):
    per = _dedupe(facts, flow=False)
    if not per:
        return None
    end = max(per)
    return per[end]["val"], _d(end), "instant"


def pick(us_gaap: dict, key: str):
    """Projde fallback tagy; vybere ten s NEJCERSTVEJSIM obdobim (ne prvni nalezeny -
    firmy casem meni tagy, napr. AAPL SalesRevenueNet -> RevenueFromContract...)."""
    best = None
    for tag in TAGS[key]:
        facts = _facts(us_gaap, tag)
        if not facts:
            continue
        r = ttm_flow(facts) if key in FLOW else latest_instant(facts)
        if r and (best is None or r[1] > best[1]):
            best = (*r, tag)
    return best


def shares_outstanding(facts: dict):
    """dei:EntityCommonStockSharesOutstanding z titulni strany posledniho podani.
    Vice trid akcii (GOOGL A/B/C) = vice zaznamu se stejnym 'end' -> secist."""
    arr = facts.get("dei", {}).get("EntityCommonStockSharesOutstanding", {}).get("units", {}).get("shares", [])
    if not arr:
        r = pick_simple(facts.get("us-gaap", {}), "CommonStockSharesOutstanding")
        return r
    last_accn = max(arr, key=lambda f: f["filed"])["accn"]
    same = [f for f in arr if f["accn"] == last_accn]
    by_end = {}
    for f in same:
        by_end.setdefault(f["end"], []).append(f["val"])
    end = max(by_end)
    return sum(by_end[end]), _d(end), f"dei cover ({len(by_end[end])} tridy)"


def pick_simple(us_gaap, tag):
    f = _facts(us_gaap, tag)
    return latest_instant(f) if f else None


# firma se přestěhovala do nové holdingové společnosti (nové CIK) a starší výkazy zůstaly pod původním číslem
PREDECESSORS = {"0002115436": "0000034088"}      # ExxonMobil Holdings (od 7/2026) ← Exxon Mobil Corp


def merge_facts(new: dict, old: dict) -> dict:
    """Spojí companyfacts nástupce a předchůdce (stejný tvar; duplicitní období řeší až _dedupe podle data podání)."""
    for ns, tags in (old.get("facts") or {}).items():
        dst = new.setdefault("facts", {}).setdefault(ns, {})
        for tag, node in tags.items():
            units = dst.setdefault(tag, {**node, "units": {}})["units"]
            for u, xs in node["units"].items():
                units[u] = xs + units.get(u, [])
    return new


def company_facts(cik: str) -> dict:
    url = "https://data.sec.gov/api/xbrl/companyfacts/CIK{}.json"
    facts = get_json(url.format(cik))
    old = PREDECESSORS.get(cik)
    return merge_facts(facts, get_json(url.format(old))) if old else facts


def fundamentals(ticker: str, price: float | None = None, sub: dict | None = None) -> dict:
    cik = ticker_to_cik(ticker)
    facts = company_facts(cik)
    sub = sub or submissions(cik)
    ug = facts["facts"].get("us-gaap", {})
    out = {"ticker": ticker.upper(), "cik": cik, "name": sub.get("name"),
           "sic": sub.get("sic"), "industry": sub.get("sicDescription"),
           "exchanges": sub.get("exchanges"), "fiscal_year_end": sub.get("fiscalYearEnd"),
           "last_10x": next((f"{fm} {d}" for fm, d in zip(sub["filings"]["recent"]["form"],
                                                           sub["filings"]["recent"]["filingDate"])
                             if fm in ("10-K", "10-Q")), None),
           "src": {}}
    v = {}
    picked = {key: pick(ug, key) for key in TAGS}
    # referencni datum = konec posledniho obdobi vykazu zisku; starsi hodnoty zahodit
    ref = max((picked[k][1] for k in ("revenue", "net_income") if picked.get(k)), default=None)
    for key, r in picked.items():
        if not r:
            continue
        if ref and (ref - r[1]).days > 120:
            out["src"][key] = f"ZAHOZENO (zastarale) {r[3]} do {r[1]}"
            continue
        v[key] = r[0]
        out["src"][key] = f"{r[3]} | {r[2]} | do {r[1]}"
    so = shares_outstanding(facts["facts"])
    if so and ref and (ref - so[1]).days > 120:      # Nike: poslední údaj na titulní straně je z roku 2015
        out["src"]["shares"] = f"ZAHOZENO (zastarale) {so[2]} k {so[1]}"
    elif so:
        v["shares"] = so[0]
        out["src"]["shares"] = f"{so[2]} | k {so[1]}"
    # žádný použitelný štítek = nevíme (None), ne nula; doplní se z Yahoo (build.fill_from_meta)
    dk = [k for k in ("debt_lt", "debt_current", "commercial_paper") if k in v]
    had_lt = bool(picked.get("debt_lt"))                # firma dluh má, ale štítek je zastaralý -> součet by byl neúplný
    debt = sum(v[k] for k in dk) if dk and ("debt_lt" in v or not had_lt) else None
    ck = [k for k in ("cash", "st_investments") if k in v]
    cash = sum(v[k] for k in ck) if ck else None
    m = {k: v.get(k) for k in ("revenue", "gross_profit", "operating_income", "net_income",
                               "eps_diluted", "ocf", "capex", "dna", "shares", "equity")}
    m["fcf"] = (v["ocf"] - v["capex"]) if "ocf" in v and "capex" in v else None
    m["ebitda"] = (v["operating_income"] + v["dna"]) if "operating_income" in v and "dna" in v else None
    m["total_debt"] = debt
    m["cash_and_st_inv"] = cash
    rev = v.get("revenue")
    if rev:
        for k in ("gross_profit", "operating_income", "net_income"):
            if v.get(k) is not None:
                m[k.replace("_income", "").replace("_profit", "") + "_margin"] = round(v[k] / rev, 4)
        if m["fcf"] is not None:
            m["fcf_margin"] = round(m["fcf"] / rev, 4)
    if price and v.get("shares"):
        mcap = price * v["shares"]
        ev = mcap + (debt or 0) - (cash or 0)
        m.update(price=price, market_cap=mcap, enterprise_value=ev,
                 pe=round(price / v["eps_diluted"], 2) if v.get("eps_diluted") else None,
                 ps=round(mcap / rev, 2) if rev else None,
                 ev_ebitda=round(ev / m["ebitda"], 2) if m["ebitda"] else None,
                 fcf_yield=round(m["fcf"] / mcap, 4) if m["fcf"] else None,
                 pb=round(mcap / v["equity"], 2) if v.get("equity") else None,
                 div_yield=round(v["dps"] / price, 4) if v.get("dps") else
                 (round(v["dividends_paid"] / mcap, 4) if v.get("dividends_paid") else None))
    out["metrics"] = m
    return out


def submissions(cik: str) -> dict:
    return get_json(f"https://data.sec.gov/submissions/CIK{cik}.json")


# ---------------- filingy ----------------
ITEMS_8K = {"1.01": "významná smlouva", "2.02": "výsledky hospodaření", "2.05": "restrukturalizace",
            "5.02": "změna ve vedení", "5.07": "hlasování akcionářů", "7.01": "Reg FD", "8.01": "jiné události",
            "2.01": "akvizice/prodej aktiv", "1.05": "kyberincident", "3.01": "delisting", "9.01": "přílohy"}
INTERESTING = {"10-K", "10-Q", "8-K", "20-F", "6-K", "SC 13D", "SC 13D/A", "SCHEDULE 13D", "S-1", "DEF 14A"}


def filings(cik: str, sub: dict, n: int = 15) -> list[dict]:
    r = sub["filings"]["recent"]
    out = []
    for i, form in enumerate(r["form"]):
        if form not in INTERESTING:
            continue
        acc = r["accessionNumber"][i]
        items = [x.strip() for x in (r.get("items", [""] * len(r["form"]))[i] or "").split(",") if x.strip()]
        desc = ", ".join(ITEMS_8K.get(x, x) for x in items if x != "9.01") if form == "8-K" else ""
        out.append({"date": r["filingDate"][i], "form": form, "desc": desc,
                    "url": f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{r['primaryDocument'][i]}"})
        if len(out) >= n:
            break
    return out


# ---------------- insider obchody (Form 4) ----------------
CODES = {"P": "nákup", "S": "prodej", "A": "grant", "M": "opce", "F": "daň", "G": "dar"}


def _t(el, path):
    x = el.find(path) if el is not None else None
    return x.text.strip() if x is not None and x.text else None


def parse_form4(xml: bytes, cik: str | None = None) -> list[dict]:
    root = ET.fromstring(xml)
    issuer = _t(root, "issuer/issuerCik")
    if cik and issuer and int(issuer) != int(cik):      # firma sama hlásí obchod s akciemi JINÉ firmy (Uber jako velký akcionář)
        return []
    owner = _t(root, "reportingOwner/reportingOwnerId/rptOwnerName")
    rel = root.find("reportingOwner/reportingOwnerRelationship")
    title = _t(rel, "officerTitle") or ("Director" if _t(rel, "isDirector") in ("1", "true") else "") \
        or ("10% owner" if _t(rel, "isTenPercentOwner") in ("1", "true") else "")
    plan = _t(root, "aff10b5One") in ("1", "true")
    out = []
    for t in root.findall("nonDerivativeTable/nonDerivativeTransaction"):
        code = _t(t, "transactionCoding/transactionCode")
        out.append(dict(date=_t(t, "transactionDate/value"), owner=owner, title=title, code=code,
                        kind=CODES.get(code, code),
                        shares=float(_t(t, "transactionAmounts/transactionShares/value") or 0),
                        price=float(_t(t, "transactionAmounts/transactionPricePerShare/value") or 0),
                        after=float(_t(t, "postTransactionAmounts/sharesOwnedFollowingTransaction/value") or 0),
                        plan=plan))
    return out


def insiders(cik: str, sub: dict, days: int = 120, max_filings: int = 25) -> dict:
    """Jen tržní nákupy (P) a prodeje (S) – granty/opce/daně jsou šum.
    Vrací seznam transakcí + souhrn (počet nákupů, čistý objem v USD)."""
    r = sub["filings"]["recent"]
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    rows, seen = [], 0
    for i, form in enumerate(r["form"]):
        if form != "4":
            continue
        if r["filingDate"][i] < cutoff or seen >= max_filings:
            break
        seen += 1
        acc = r["accessionNumber"][i].replace("-", "")
        doc = r["primaryDocument"][i].split("/")[-1]
        url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc}/{doc}"
        try:
            for tx in parse_form4(_get(url), cik):
                if tx["code"] in ("P", "S"):
                    tx["url"] = url
                    rows.append(tx)
        except Exception:
            continue
    buys = [x for x in rows if x["code"] == "P"]
    sells = [x for x in rows if x["code"] == "S"]
    val = lambda xs: sum(x["shares"] * x["price"] for x in xs)
    return {"days": days, "filings_checked": seen, "buys": len(buys), "sells": len(sells),
            "buy_usd": val(buys), "sell_usd": val(sells),
            "sells_10b5_1": sum(1 for x in sells if x["plan"]), "tx": rows[:40]}
