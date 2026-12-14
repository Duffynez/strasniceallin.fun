"""Testy look-through bez sítě: normalizace, parsery zdrojů, slučování firem, agregace, cache."""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from pipeline import x_lookthrough as X


# ---------- normalizace ----------
def test_norm_country_sector():
    assert X.norm_country("US") == "United States"
    assert X.norm_country("Korea (South)") == X.norm_country("Korea, Republic of") == "South Korea"
    assert X.norm_country(None) == X.norm_country("None") == "Other"
    assert X.norm_sector("Technology") == X.norm_sector("Information Technology") == "Information Technology"
    assert X.norm_sector("Communication") == "Communication Services"
    assert X.norm_sector("Consumer Defensive") == "Consumer Staples"
    assert X.norm_sector("Cash and/or Derivatives") == "Other"
    assert X.ccy_of("Germany") == "EUR" and X.ccy_of("Japan") == "JPY"


def test_norm_name_ticker():
    assert X.norm_name("Apple Inc.") == X.norm_name("APPLE") == X.norm_name("Apple") == "apple"
    assert X.norm_name("Alphabet Inc Class A") == X.norm_name("ALPHABET CLASS C") == "alphabet"
    assert X.norm_name("The Coca-Cola Company") == "coca cola"
    assert X.norm_name("ČEZ a.s.") == "cez"
    assert X.norm_ticker("AAPL UW") == "AAPL"
    assert X.norm_ticker("BRK.B") == X.norm_ticker("BRK-B") == "BRKB"
    assert X.norm_ticker("CEZ.PR") == "CEZ"


def test_build_record_excludes_cash_and_fills_other():
    rec = X.build_record([
        {"name": "APPLE", "isin": "US0378331005", "weight": 60, "country": "United States", "sector": "Technology", "currency": "USD"},
        {"name": "SAP", "isin": "DE0007164600", "weight": 39, "country": "DE", "sector": "Information Technology"},
        {"name": "USD CASH", "weight": 1, "equity": False},
    ], src="t", isin="IE0000000001", as_of="2026-12-01")
    assert [h["name"] for h in rec["holdings"]] == ["APPLE", "SAP"]
    assert dict(rec["countries"]) == {"United States": 60, "Germany": 39, "Other": 1}
    assert dict(rec["sectors"])["Information Technology"] == 99
    assert dict(rec["currencies"]) == {"USD": 60, "EUR": 39, "Other": 1}     # EUR odhadnuto ze země
    assert rec["est"] == ["currencies"] and rec["cash_other"] == 1


# ---------- parsery zdrojů (zmenšené vzorky skutečných odpovědí) ----------
def _ish():
    v = lambda *a: {"value": list(a)}
    return {"componentsByNameMap": {"holdings": {"containersByNameMap": {"all": {"dataPointsByNameMap": {
        "asOfDate": {"value": 20261209},
        "issueName": v("APPLE", "ALPHABET CLASS A", "USD CASH"), "ticker": v("AAPL", "GOOGL", "USD"),
        "isin": v("US0378331005", "US02079K3059", None), "holdingPercent": v(8.2, 2.6, 0.2),
        "countryOfRisk": v("United States", "United States", "United States"),
        "sectorName": v("Information Technology", "Communication", "Cash and/or Derivatives"),
        "marketCurrencyCode": v("USD", "USD", "USD"), "assetClass": v("Equity", "Equity", "Cash")}}}}}}


def test_parse_ishares():
    r = X.parse_ishares(_ish(), "IE00B5BMR087")
    assert r["as_of"] == "2026-12-09" and r["src"] == "iShares" and r["n"] == 2
    assert r["holdings"][0] == {"name": "APPLE", "ticker": "AAPL", "isin": "US0378331005", "weight": 8.2,
                                "country": "United States", "sector": "Information Technology"}
    assert dict(r["sectors"])["Communication Services"] == 2.6


def test_parse_vanguard():
    items = [{"issuerName": "Apple Inc", "ticker": "AAPL", "isin": "US0378331005", "marketValuePercentage": 4.7,
              "bloombergIsoCountry": "US", "gicsSectorDescription": "Information Technology",
              "securityType": "EQ.STOCK", "effectiveDate": "2026-10-31"},
             {"issuerName": "BANK OF AMERICA NA SWAP", "ticker": None, "isin": None, "marketValuePercentage": 0.3,
              "bloombergIsoCountry": "CN", "gicsSectorDescription": None, "securityType": "CT.PORTSWAP",
              "effectiveDate": "2026-10-31"}]
    r = X.parse_vanguard(items, "IE00BK5BQT80")
    assert r["as_of"] == "2026-10-31" and len(r["holdings"]) == 1
    assert r["holdings"][0]["country"] == "United States"
    assert dict(r["currencies"])["USD"] == 4.7 and "currencies" in r["est"]


def test_parse_dws():
    csv = ("ShareClass ISIN;Constituent ISIN;Constituent Name;Constituent Country;Constituent Currency ISO Code;"
           "Constituent Weighting;Constituent Rating;Constituent Main Exchange Name;Constituent Industry Classification Name\n"
           "IE00BJ0KDQ92;US0378331005;APPLE;United States;USD;0.0595;Aa1;NASDAQ;Information Technology\n"
           "IE00BJ0KDQ92;JP3633400001;TOYOTA MOTOR CORP;Japan;JPY;0.01;A1;Tokyo;Consumer Discretionary\n")
    r = X.parse_dws(csv, "IE00BJ0KDQ92", as_of="2026-12-10")
    assert [h["weight"] for h in r["holdings"]] == [5.95, 1.0]
    assert dict(r["currencies"])["JPY"] == 1.0 and r["as_of_est"]


def test_parse_amundi():
    d = {"products": [{"composition": {"totalNumberOfInstruments": 3, "compositionData": [
        {"weight": 0.06, "compositionCharacteristics": {"date": "2026-12-08", "bbg": "AAPL UW", "name": "APPLE INC",
                                                         "type": "EQUITY_ORDINARY", "sector": "Information Technology",
                                                         "isin": "US0378331005", "countryOfRisk": "United States", "currency": "USD"}},
        {"weight": 0.01, "compositionCharacteristics": {"date": "2026-12-08", "name": "CASH", "type": "CASH"}}]}}]}
    r = X.parse_amundi(d, "IE000BI8OT95")
    assert r["n"] == 3 and r["holdings"][0]["ticker"] == "AAPL" and r["holdings"][0]["weight"] == 6.0


JE_HTML = """
<tr data-testid="etf-holdings_top-holdings_row"> <td>  <a data-testid="tl_etf-holdings_top-holdings_link_name" href="/en/stock-profiles/US0378331005" title="Apple"><span>Apple</span></a> </td> <td> <div class="right ws"> <span data-testid="tl_etf-holdings_top-holdings_value_percentage">4.74%</span></div></td> </tr>
<tr data-testid="etf-holdings_top-holdings_row"> <td> <span>Some Co &amp; Sons</span></td><td><span data-testid="tl_etf-holdings_top-holdings_value_percentage">1.10%</span></td></tr>
<tr data-testid="etf-holdings_countries_row"> <td data-testid="tl_etf-holdings_countries_value_name">United States</td> <td> <span data-testid="tl_etf-holdings_countries_value_percentage">60.35%</span></td></tr>
<tr data-testid="etf-holdings_countries_row"> <td data-testid="tl_etf-holdings_countries_value_name">Other</td> <td> <span data-testid="tl_etf-holdings_countries_value_percentage">39.65%</span></td></tr>
<tr data-testid="etf-holdings_sectors_row"> <td data-testid="tl_etf-holdings_sectors_value_name">Technology</td> <td> <span data-testid="tl_etf-holdings_sectors_value_percentage">28.97%</span></td></tr>
<div class="val bold" data-testid="etf-profile-header_holdings-value">3,559</div>
<div class="disclaimer_txt text-right" data-testid="tl_etf-holdings_reference-date">As of 31/10/2026</div>
"""


def test_parse_justetf():
    r = X.parse_justetf(JE_HTML, "IE00BK5BQT80")
    assert r["as_of"] == "2026-10-31" and r["n"] == 3559 and r["partial"]
    assert r["holdings"][0]["isin"] == "US0378331005" and r["holdings"][1]["name"] == "Some Co & Sons"
    assert dict(r["countries"]) == {"United States": 60.35, "Other": 39.65}
    assert dict(r["sectors"]) == {"Information Technology": 28.97, "Other": 71.03}


def test_plan():
    assert X.plan("IE00B5BMR087")[0] == ("ishares", "253743")
    assert X.plan("IE00BK5BQT80")[0] == ("vanguard", "9679")
    assert X.plan("IE00BJ0KDQ92", "DWS Investment S.A.")[0] == ("xtrackers", "IE00BJ0KDQ92")
    assert X.plan("IE000BI8OT95", "", "Amundi Core MSCI World")[0] == ("amundi", "IE000BI8OT95")
    assert X.plan("IE00X")[-1] == ("justetf", "IE00X") and len(X.plan("IE00X")) == 1
    assert X.plan("IE00X", override="ishares:123")[0] == ("ishares", "123")
    assert X.plan("IE00X", override="off") == []


# ---------- slučování firem ----------
def _h(name, w, isin=None, ticker=None, country="United States"):
    return {"name": name, "ticker": ticker, "isin": isin, "weight": w, "country": country, "sector": "Information Technology"}


def _funds():
    return {
        "CSPX.L": {"holdings": [_h("APPLE", 8.0, "US0378331005", "AAPL"), _h("ALPHABET CLASS A", 2.0, "US02079K3059", "GOOGL"),
                                _h("ALPHABET CLASS C", 1.5, "US02079K1079", "GOOG")],
                   "countries": [["United States", 100]], "sectors": [["Information Technology", 100]], "currencies": [["USD", 100]]},
        "VWCE.DE": {"holdings": [_h("Apple Inc", 5.0, None, "AAPL"), _h("Alphabet Inc Class A", 1.0, "US02079K3059"),
                                 _h("CEZ", 0.01, "CZ0005112300", "CEZ", "Czech Republic")],
                    "countries": [["United States", 60], ["Other", 40]], "sectors": [["Information Technology", 30], ["Other", 70]],
                    "currencies": [["USD", 60], ["Other", 40]]},
    }


def _stocks():
    return {"AAPL": {"direct": True, "name": "Apple Inc.", "isin": None, "ticker": "AAPL", "country": "United States",
                     "sector": "Information Technology", "currency": "USD"},
            "CEZ.PR": {"direct": True, "name": "ČEZ", "isin": None, "ticker": "CEZ", "country": "Czech Republic",
                       "sector": "Utilities", "currency": "CZK"}}


def test_link_merges_same_company():
    f, s = _funds(), _stocks()
    X.link(f, s)
    c, v = f["CSPX.L"]["holdings"], f["VWCE.DE"]["holdings"]
    # Apple: ISIN v CSPX, jen ticker/jméno ve VWCE, přímé držení bez ISIN → jedna firma s klíčem podle ISIN
    assert c[0]["k"] == v[0]["k"] == s["AAPL"]["k"] == "i:US0378331005"
    assert c[0]["name"] == v[0]["name"] == "Apple Inc."          # jméno z watchlistu má přednost
    # Alphabet A + C = jedna firma, hezčí jméno bez „Class“
    assert c[1]["k"] == c[2]["k"] == v[1]["k"] and c[1]["name"] == "Alphabet Inc"
    # ČEZ: přímé držení CEZ.PR ↔ ETF podle tickeru + země
    assert v[2]["k"] == s["CEZ.PR"]["k"] == "i:CZ0005112300" and v[2]["name"] == "ČEZ"


def test_link_does_not_merge_different_country_ticker():
    f = {"A": {"holdings": [_h("Foo Corp", 1, None, "ABC", "United States"), _h("Bar plc", 1, None, "ABC", "United Kingdom")]}}
    X.link(f, {})
    a, b = f["A"]["holdings"]
    assert a["k"] != b["k"]


# ---------- agregace ----------
def test_aggregate():
    f, s = _funds(), _stocks()
    X.link(f, s)
    agg = X.aggregate({"CSPX.L": 50, "VWCE.DE": 30, "AAPL": 10, "BTC-USD": 10, "XYZ": 0}, f, s, {"BTC-USD": "Crypto"})
    assert agg["total"] == 100
    top = agg["firms"][0]
    assert top["name"] == "Apple Inc."
    assert top["w"] == pytest.approx(0.5 * 0.08 + 0.3 * 0.05 + 0.1)
    assert top["via"] == pytest.approx({"CSPX.L": 0.04, "VWCE.DE": 0.015, "přímo": 0.1})
    alpha = next(x for x in agg["firms"] if x["name"] == "Alphabet Inc")
    assert alpha["w"] == pytest.approx(0.5 * 0.035 + 0.3 * 0.01)
    cn = dict(agg["countries"])
    assert cn["United States"] == pytest.approx(0.5 + 0.3 * 0.6 + 0.1)
    assert cn["Crypto"] == pytest.approx(0.1)
    assert sum(cn.values()) == pytest.approx(1.0)
    assert sum(dict(agg["currencies"]).values()) == pytest.approx(1.0)


def test_aggregate_empty():
    assert X.aggregate({}, {}, {})["firms"] == []


# ---------- cache a run bez sítě ----------
def _rec(fetched):
    r = X.build_record([_h("APPLE", 100, "US0378331005", "AAPL")], src="iShares", isin="IE00B5BMR087", as_of="2026-12-01")
    r["fetched"] = fetched.isoformat()
    return r


def test_load_fund_cache(tmp_path, monkeypatch):
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    calls = []
    monkeypatch.setitem(X.FETCH, "ishares", lambda i, isin: calls.append(i) or _rec(now))
    monkeypatch.setitem(X.FETCH, "justetf", lambda i, isin: (_ for _ in ()).throw(RuntimeError("down")))
    steps = [("ishares", "253743"), ("justetf", "IE00B5BMR087")]
    # fast bez cache: nic nestahuje
    assert X.load_fund(tmp_path, "IE00B5BMR087", steps, True, now) == (None, None) and not calls
    # čerstvá cache se nestahuje znovu
    (tmp_path / "IE00B5BMR087.json").write_text(json.dumps(_rec(now - timedelta(days=2))), encoding="utf-8")
    rec, err = X.load_fund(tmp_path, "IE00B5BMR087", steps, False, now)
    assert rec and err is None and not calls
    # starší než týden → stáhne a přepíše
    (tmp_path / "IE00B5BMR087.json").write_text(json.dumps(_rec(now - timedelta(days=8))), encoding="utf-8")
    rec, err = X.load_fund(tmp_path, "IE00B5BMR087", steps, False, now)
    assert calls == ["253743"] and rec["fetched"] == now.isoformat()
    # všechny zdroje selžou → zůstane stará cache a hlásí chybu
    monkeypatch.setitem(X.FETCH, "ishares", lambda i, isin: (_ for _ in ()).throw(RuntimeError("x")))
    (tmp_path / "IE00B5BMR087.json").write_text(json.dumps(_rec(now - timedelta(days=9))), encoding="utf-8")
    rec, err = X.load_fund(tmp_path, "IE00B5BMR087", steps, False, now)
    assert rec["src"] == "iShares" and "ishares" in err and "justetf" in err


def test_run_offline(tmp_path):
    data, out = tmp_path / "data", tmp_path / "out"
    (data / "lookthrough").mkdir(parents=True)
    (data / "lookthrough" / "IE00B5BMR087.json").write_text(
        json.dumps(_rec(datetime.now(timezone.utc))), encoding="utf-8")
    ctx = {"data": data, "out": out, "fast": True,
           "tickers": [{"symbol": "CSPX.L", "isin": "IE00B5BMR087", "target_weight": 80},
                       {"symbol": "AAPL", "target_weight": 20}, {"symbol": "BTC-USD"}],
           "rows": [{"symbol": "CSPX.L", "type": "ETF", "isin": "IE00B5BMR087"},
                    {"symbol": "AAPL", "type": "EQUITY", "name": "Apple Inc.", "currency": "USD", "sector": "Technology"},
                    {"symbol": "BTC-USD", "type": "CRYPTOCURRENCY"}],
           "meta": {"AAPL": {"country": "United States", "sector": "Technology"}}}
    r = X.run(ctx)
    assert r["ok"] and r["funds"] == 1
    idx = json.loads((out / "x_lookthrough" / "_index.json").read_text(encoding="utf-8"))
    assert idx["stocks"]["AAPL"]["k"] == "i:US0378331005" and idx["other"] == {"BTC-USD": "Crypto"}
    assert idx["model"]["firms"][0]["w"] == pytest.approx(1.0)       # 80 % × 100 % Apple + 20 % přímo
    f = json.loads((out / "x_lookthrough" / "CSPX.L.json").read_text(encoding="utf-8"))
    assert f["symbol"] == "CSPX.L" and "fetched" not in f and f["holdings"][0]["name"] == "Apple Inc."
    # žádná data o pozicích uživatele v souborech
    assert not any("qty" in p.read_text(encoding="utf-8") for p in (out / "x_lookthrough").iterdir())
