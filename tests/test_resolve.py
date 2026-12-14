"""Testy pipeline.resolve bez sítě (yf.Search, OpenFIGI, Yahoo chart i country jsou nahrazené)."""
import shutil
from pathlib import Path

import pytest
import yaml

from pipeline import resolve as R
from pipeline import watchlist_edit
from pipeline.util import CONFIG


def Q(sym, qt, ex, name, score=20000, short=None, disp=None):
    return {"symbol": sym, "quoteType": qt, "exchange": ex, "longname": name, "shortname": short or name,
            "score": score, "exchDisp": disp or ex, "isYahooFinance": True}


SEARCH = {
    "vwce": [Q("VWCE.MI", "ETF", "MIL", "Vanguard FTSE All-World UCITS ETF USD Accumulation", 20222),
             Q("VWCE.DE", "ETF", "GER", "Vanguard FTSE All-World UCITS ETF USD Accumulation", 26566, disp="XETRA"),
             Q("VWCE.DU", "ETF", "DUS", None, 20060, short="Vanguard FTSE All-World U.ETF R")],
    "IE00BK5BQT80": [Q("VWRA.L", "ETF", "LSE", "Vanguard FTSE All-World UCITS ETF USD Accumulation", 21905),
                     Q("IE00BK5BQT80.SG", "MUTUALFUND", "STU", None, 20065, short="Vanguard FTSE All-World")],
    "cez": [Q("CEZ.PR", "EQUITY", "PRA", "CEZ, a. s.", 20156),
            Q("CEZVX", "MUTUALFUND", "NAS", "CI Marret Alternative Enhanced Yield Fund", 20010)],
    "komercni banka": [Q("KONN.F", "EQUITY", "FRA", "Komercn� banka, a.s.", 20001, short="KOMERCNI BANKA AS             I"),
                       Q("KOMB.PR", "EQUITY", "PRA", "Komercn� banka, a.s.", 20345, short="KOMERCNI BANKA")],
    "apple": [Q("AAPL", "EQUITY", "NMS", "Apple Inc.", 369688),
              Q("SAAPL=F", "FUTURE", "CME", "Apple Inc Single Stock futures", 30120),
              Q("APC.F", "EQUITY", "FRA", "Apple Inc.", 20005),
              Q("APLE", "EQUITY", "NYQ", "Apple Hospitality REIT, Inc.", 21336)],
    "sap": [Q("SAP", "EQUITY", "NYQ", "SAP SE", 12313500), Q("SAP.DE", "EQUITY", "GER", "SAP SE", 22838),
            Q("SAP.TO", "EQUITY", "TOR", "Saputo Inc.", 20200)],
    "bitcoin": [Q("BTC-USD", "CRYPTOCURRENCY", "CCC", "Bitcoin USD", 957872),
                Q("BTC-EUR", "CRYPTOCURRENCY", "CCC", "Bitcoin EUR", 30000),
                Q("IBIT", "ETF", "NGM", "iShares Bitcoin Trust ETF", 83640)],
    "msci world": [Q("EUNL.DE", "ETF", "GER", "iShares Core MSCI World UCITS ETF USD (Acc)", 20500),
                   Q("XDWD.DE", "ETF", "GER", "Xtrackers MSCI World UCITS ETF 1C", 20400),
                   Q("URTH", "ETF", "PCX", "iShares MSCI World ETF", 20300)],
    "nvidea": [], "nvid": [Q("NVDA", "EQUITY", "NMS", "NVIDIA Corporation", 500000),
                           Q("NVD.DE", "EQUITY", "GER", "NVIDIA Corporation", 20100)],
    "VWCE.DE": [Q("VWCE.DE", "ETF", "GER", "Vanguard FTSE All-World UCITS ETF USD Accumulation", 26566)],
    "AMD": [Q("AMD", "EQUITY", "NMS", "Advanced Micro Devices, Inc.", 300000)],
    "XDWD.DE": [Q("XDWD.DE", "ETF", "GER", "Xtrackers MSCI World UCITS ETF 1C", 20400)],
    "URTH": [Q("URTH", "ETF", "PCX", "iShares MSCI World ETF", 20300)],
}
SEARCH = {k.lower(): v for k, v in SEARCH.items()}
FIGI = {"IE00BK5BQT80": [
    {"ticker": "VWRA", "exchCode": "LN", "securityType": "ETP", "name": "VANG FTSE AW USDA"},
    {"ticker": "VWRP", "exchCode": "LN", "securityType": "ETP", "name": "VANG FTSE AW USDA"},
    {"ticker": "VWCE", "exchCode": "GR", "securityType": "ETP", "name": "VANG FTSE AW USDA"},
    {"ticker": "VWCE", "exchCode": "GF", "securityType": "ETP", "name": "VANG FTSE AW USDA"},
    {"ticker": "VWRAEUR", "exchCode": "EO", "securityType": "ETP", "name": "VANG FTSE AW USDA"}]}
CCY = {".DE": "EUR", ".MI": "EUR", ".PR": "CZK", ".L": "USD", ".F": "EUR", ".DU": "EUR"}
DEAD = {"VWCE.MI"}  # simulace symbolu bez dat


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    calls = {"search": [], "meta": []}

    def search(q, n=10):
        calls["search"].append(q)
        return [dict(x) for x in SEARCH.get(q.lower(), [])]

    def meta(sym):
        calls["meta"].append(sym)
        if sym in DEAD:
            return None
        suf = "." + sym.split(".")[-1] if "." in sym else ""
        return {"currency": CCY.get(suf, "USD"), "exchange": "X", "name": None, "quote_type": None}

    monkeypatch.setattr(R, "_search", search)
    monkeypatch.setattr(R, "_figi", lambda isin: FIGI.get(isin, []))
    monkeypatch.setattr(R, "_meta", meta)
    monkeypatch.setattr(R, "_country", lambda sym: {"SAP": "Germany"}.get(sym, "United States"))
    return calls


def test_ucits_prefers_xetra():
    r = R.resolve("vwce")
    assert r["symbol"] == "VWCE.DE" and r["currency"] == "EUR" and r["group"] == "ETF"
    assert r["confidence"] == "high" and not r["ambiguous"]
    assert {a["symbol"] for a in r["alternatives"]} == {"VWCE.MI", "VWCE.DU"}


def test_isin_uses_openfigi():
    r = R.resolve("IE00BK5BQT80")
    assert r["symbol"] == "VWCE.DE" and r["isin"] == "IE00BK5BQT80"   # Yahoo by dal VWRA.L
    assert "VWRA.L" in [a["symbol"] for a in r["alternatives"]]
    assert not any(a["symbol"].endswith(".SG") for a in r["alternatives"])  # MUTUALFUND vyřazen


def test_isin_checksum():
    assert R.isin_ok("IE00BK5BQT80") and R.isin_ok("US0378331005") and R.isin_ok("CZ0005112300")
    assert not R.isin_ok("IE00BK5BQT81") and not R.isin_ok("VWCE")


def test_prague_and_diacritics():
    assert R.resolve("cez")["symbol"] == "CEZ.PR"
    r = R.resolve("Komerční banka")  # diakritika se odstraní před hledáním
    assert r["symbol"] == "KOMB.PR" and r["group"] == "Praha" and r["currency"] == "CZK"
    assert "�" not in r["name"]


def test_us_primary_not_frankfurt_and_no_futures():
    r = R.resolve("apple")
    assert r["symbol"] == "AAPL" and r["group"] == "USA" and r["confidence"] == "high"
    assert "SAAPL=F" not in [a["symbol"] for a in r["alternatives"] + r["candidates"]]


def test_cross_listed_home_exchange():
    r = R.resolve("sap")
    assert r["symbol"] == "SAP.DE" and r["group"] == "Evropa"


def test_crypto_usd():
    r = R.resolve("bitcoin")
    assert r["symbol"] == "BTC-USD" and r["group"] == "Krypto" and not r["ambiguous"]


def test_ambiguous_candidates():
    r = R.resolve("msci world")
    assert r["ambiguous"] and r["confidence"] == "low"
    assert [c["symbol"] for c in r["candidates"]] == ["EUNL.DE", "XDWD.DE", "URTH"]


def test_typo_fallback():
    r = R.resolve("nvidea")
    assert r["symbol"] == "NVDA" and r["confidence"] == "medium"


def test_exact_symbol_and_dead_listing():
    assert R.resolve("VWCE.DE")["symbol"] == "VWCE.DE"
    DEAD.add("VWCE.DE")
    try:
        assert R.resolve("vwce")["symbol"] == "VWCE.DU"  # .DE i .MI bez dat → další v pořadí
    finally:
        DEAD.discard("VWCE.DE")


def test_nothing_found():
    r = R.resolve("xyzxyz")
    assert r["symbol"] is None and r["confidence"] == "none"


# ---------- watchlist ----------
WL = """# hlavička – komentář musí zůstat
settings:
  base_currency: CZK

tickers:
  # --- ETF ---
  - symbol: VWCE.DE
    group: ETF
  - symbol: vwce          # můj komentář
    target_weight: 5
  - symbol: komercni banka
  - symbol: AMD
  - symbol: "CEZ"
    resolve: true
    group: Moje
  - {symbol: msci world, group: ETF}

# makro
macro:
  - {symbol: "^GSPC", name: "S&P 500"}
"""


def test_apply_watchlist(tmp_path, monkeypatch):
    p = tmp_path / "watchlist.yml"
    p.write_text(WL, encoding="utf-8")
    monkeypatch.setattr(R, "_verified", lambda sym, meta: sym == "VWCE.DE")
    msgs = R.apply_watchlist(p)
    text = p.read_text(encoding="utf-8")
    cfg = yaml.safe_load(text)
    syms = [t["symbol"] for t in cfg["tickers"]]
    assert "# hlavička – komentář musí zůstat" in text and "# makro" in text and "# --- ETF ---" in text
    assert syms == ["VWCE.DE", "vwce", "KOMB.PR", "AMD", "CEZ.PR", "msci world"]  # duplicita a nejednoznačné zůstanou
    kb = cfg["tickers"][2]
    assert kb["group"] == "Praha" and kb["name"].lower().startswith("komer")
    cez = cfg["tickers"][4]
    assert cez["group"] == "Moje" and "resolve" not in cez  # vlastní skupina zůstane, příznak zmizí
    assert cfg["tickers"][1]["target_weight"] == 5 and cfg["macro"]
    assert any("už ve watchlistu" in m for m in msgs) and any("nejednoznačné" in m for m in msgs)
    # druhý běh: nic nového
    R.apply_watchlist(p)
    assert p.read_text(encoding="utf-8") == text


def test_rewrite_flow_style():
    t = "tickers:\n  - {symbol: vwce, resolve: true}\n"
    new = R.rewrite_entry(t, "vwce", {"symbol": "VWCE.DE", "name": "Vanguard", "group": "ETF", "isin": None})
    assert yaml.safe_load(new)["tickers"][0] == {"symbol": "VWCE.DE", "name": "Vanguard", "group": "ETF"}


# ---------- GitHub Issue ----------
def body(query, action="přidat", group=None):
    return (f"### Co přidat / odebrat\n\n{query}\n\n### Akce\n\n{action}\n\n"
            f"### Skupina (nepovinné)\n\n{group or '_No response_'}\n\n### Cílová váha v portfoliu v % (nepovinné)\n\n_No response_\n")


@pytest.fixture
def wl(tmp_path, monkeypatch):
    p = tmp_path / "watchlist.yml"
    shutil.copy(Path(__file__).parent / "fixtures" / "watchlist_old.yml", p)  # stabilni testovaci watchlist
    monkeypatch.setattr(watchlist_edit, "PATH", p)
    return p


def test_parse_issue_new_form():
    f = watchlist_edit.parse_issue(body("komercni banka", group="Praha"))
    assert f == {"query": "komercni banka", "action": "přidat", "group": "Praha"}


def test_issue_clear_add(wl):
    st, msg, txt = R.handle_issue("issues", body("IE00BK5BQT80"))
    assert st == "noop"  # VWCE.DE už ve watchlistu je
    st, msg, txt = R.handle_issue("issues", body("sap"))
    assert st == "done" and "SAP.DE" in txt and "EUR" in txt
    t = yaml.safe_load(wl.read_text(encoding="utf-8"))["tickers"][-1]
    assert t["symbol"] == "SAP.DE" and t["group"] == "Evropa"


def test_issue_ambiguous_then_reply(wl):
    st, _, txt = R.handle_issue("issues", body("msci world", group="ETF"))
    assert st == "ask" and "1. `EUNL.DE`" in txt and "<!-- resolve:" in txt
    prev = "nějaký starší komentář\n\n" + txt
    st, msg, txt2 = R.handle_issue("issue_comment", body("msci world", group="ETF"), "2", prev)
    assert st == "done" and msg == "XDWD.DE"
    st, _, _ = R.handle_issue("issue_comment", body("msci world"), "9", prev)
    assert st == "fail"
    st, msg, _ = R.handle_issue("issue_comment", body("msci world"), "URTH", prev)
    assert st == "done" and msg == "URTH"


def test_issue_remove_and_injection(wl):
    st, _, txt = R.handle_issue("issues", body("komercni banka", action="odebrat"))
    assert st == "done" and "KOMB.PR" in txt
    assert "KOMB.PR" not in [t["symbol"] for t in yaml.safe_load(wl.read_text(encoding="utf-8"))["tickers"]]
    st, _, _ = R.handle_issue("issues", body("AMD", group="x; rm -rf /"))
    assert st == "fail"  # skupina neprojde validací
    st, _, _ = R.handle_issue("issues", body("AMD", action="odebrat"))
    assert st == "fail"  # není ve watchlistu
