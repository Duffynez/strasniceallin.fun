"""Testy x_fundhist (historie fundamentů, shareholder yield, 13F známých fondů) – bez sítě."""
import json
from datetime import date
from pathlib import Path

import pytest

from pipeline import x_fundhist as X

FX = Path(__file__).parent / "fixtures" / "fundhist"
SPLITS = [["2020-08-31", 4.0]]


@pytest.fixture(scope="module")
def facts():
    return json.loads((FX / "companyfacts.json").read_text())


@pytest.fixture(scope="module")
def ext(facts):
    return X.extract(facts, SPLITS)


# ---------------- roční řady ----------------
def test_years_and_tag_switch(ext):
    # 11 posledních fiskálních let; tržby slepené ze SalesRevenueNet (do 2017) a RevenueFromContract… (od 2018)
    assert ext["years"] == list(range(2015, 2026))
    rev = ext["s"]["revenue"]
    assert all(v is not None for v in rev)
    assert rev[0] == pytest.approx(100e9 * 1.1, rel=1e-6)
    assert rev[-1] == pytest.approx(100e9 * 1.1 ** 11, rel=1e-6)


def test_eps_split_adjusted(ext):
    # EPS z podání před splitem 4:1 (2020-08-31) se musí vydělit 4 → hladká řada +8 % ročně
    eps = ext["s"]["eps"]
    for i, y in enumerate(ext["years"]):
        assert eps[i] == pytest.approx(1.08 ** (y - 2014), rel=1e-3)


def test_fcf_and_dps(ext):
    y = ext["years"].index(2020)
    assert ext["s"]["fcf"][y] == pytest.approx(30e9 * 1.1 ** 6 - 5e9 * 1.05 ** 6, rel=1e-6)
    # DPS declared od FY2019 (a srovnání 2017+), dřív odhad z vyplacených dividend / akcií
    assert ext["s"]["dps"][ext["years"].index(2022)] == pytest.approx(0.5 * 1.05 ** 8, rel=1e-3)
    assert ext["dps_est"] is True
    assert ext["s"]["dps"][0] == pytest.approx(10e9 * 1.05 / (20e9 * 0.97), rel=1e-3)


def test_ttm_buyback_dividends(ext):
    # TTM = FY2025 + Q1 FY26 − Q1 FY25
    assert ext["ttm"]["buyback"] == pytest.approx(40e9 + 12e9 - 10e9)
    assert ext["ttm"]["issuance"] == pytest.approx(1e9 + 0.3e9 - 0.2e9)
    assert ext["ttm"]["div_paid"] == pytest.approx(10e9 * 1.05 ** 11 + 4e9 - 3e9, rel=1e-6)
    assert ext["ttm_end"] == "2025-12-31"


def test_share_history_split_and_classes(ext):
    sh = ext["shares"]
    assert len(sh) == 44
    # před splitem 4× méně akcií + od 2022 dvě třídy → po úpravě hladký pokles ~3 % ročně
    vals = [v for _, v in sh]
    assert all(b < a for a, b in zip(vals, vals[1:]))
    assert max(a / b for a, b in zip(vals, vals[1:])) < 1.02


def test_enrich_cagr_and_yield(ext):
    e = X.enrich(ext, 100.0, 14e9)
    assert e["cagr"]["revenue"]["10"] == pytest.approx(0.10, abs=1e-6)
    assert e["cagr"]["eps"]["5"] == pytest.approx(0.08, abs=1e-4)
    assert e["shares_cagr"]["5"] == pytest.approx(-0.03, abs=2e-3)
    y = e["yield"]
    assert y["mcap"] == 1.4e12
    assert y["net_buyback"] == pytest.approx(42e9 - 1.1e9)
    assert y["total"] == pytest.approx((y["div"] + y["net_buyback"]) / 1.4e12)
    # bez ceny žádné výnosy, ale nespadne
    assert "total" not in X.enrich(ext, None, None)["yield"]


def test_cagr_edge_cases():
    assert X.cagr([1, 2], 1) == 1.0
    assert X.cagr([1, 2], 3) is None
    assert X.cagr([-1, 2], 1) is None
    assert X.cagr([None, 2], 1) is None


def test_fy_label_and_split_factor():
    assert X.fy_label("2025-09-27") == 2025
    assert X.fy_label("2025-01-03") == 2024  # 53týdenní rok končící v 1. týdnu ledna
    assert X.fy_label("2025-01-26") == 2025  # NVDA: FY2025 končí v lednu 2025
    assert X.split_factor([["2021-07-20", 4], ["2024-06-10", 10]], "2021-05-01") == 40
    assert X.split_factor([["2021-07-20", 4], ["2024-06-10", 10]], "2024-06-10") == 1


def test_extract_empty():
    e = X.extract({"facts": {}})
    assert e["years"] == [] and e["shares"] == []
    assert X.enrich(e, 10, None)["yield"]["mcap"] is None


# ---------------- 13F ----------------
def test_parse_infotable():
    h = X.parse_infotable((FX / "infotable_q3.xml").read_bytes())
    assert h["90353T100"][2] == 30301161          # opce (Call) vynechány
    assert h["02079K305"][:2] == ["ALPHABET INC", "CAP STK CL A"]
    h2 = X.parse_infotable((FX / "infotable_q2.xml").read_bytes())
    assert "44267TAA0" not in h2                   # dluhopis (PRN) vynechán


def test_latest_13f_and_index():
    sub = json.loads((FX / "fund_submissions.json").read_text())
    f = X.latest_13f(sub)
    assert [x["period"] for x in f] == ["2026-09-30", "2026-06-30"]
    assert X.info_table_names(json.loads((FX / "index.json").read_text())) == ["infotable.xml"]


def test_norm_and_match():
    assert X.norm_name("Apple Inc.") == X.norm_name("APPLE INC") == "APPLE"
    assert X.norm_name("The Coca-Cola Company") == X.norm_name("COCA COLA CO")
    h = X.parse_infotable((FX / "infotable_q3.xml").read_bytes())
    assert len(X.match(h, "Alphabet Inc.", None)) == 2       # obě třídy
    assert len(X.match(h, "x", "02079K305")) == 1            # přesný CUSIP
    assert X.match(h, "Apple Inc.", None) == []


def fake_get(urls):
    def get(url):
        urls.append(url)
        if "submissions" in url:
            return (FX / "fund_submissions.json").read_bytes()
        if url.endswith("index.json"):
            return (FX / "index.json").read_bytes()
        if "000117266126004411" in url:
            return (FX / "infotable_q3.xml").read_bytes()
        return (FX / "infotable_q2.xml").read_bytes()
    return get


def test_update_fund_and_positions(tmp_path):
    urls = []
    c = X.update_fund({"cik": 1336528}, tmp_path, "2026-12-14", get=fake_get(urls))
    assert [f["period"] for f in c["filings"]] == ["2026-09-30", "2026-06-30"]
    assert (tmp_path / "13f_1336528.json").exists()
    # do týdne žádné další požadavky
    n = len(urls)
    X.update_fund({"cik": 1336528}, tmp_path, "2026-12-18", get=fake_get(urls))
    assert len(urls) == n
    funds = [{**c, "label": "Pershing"}]
    cmg = X.fund_positions(funds, "Chipotle Mexican Grill, Inc.", None)[0]
    assert cmg["chg"] == "down" and cmg["chg_pct"] == pytest.approx(21541177 / 30e6 - 1)
    assert X.fund_positions(funds, "Brookfield Corp", None)[0]["chg"] == "new"
    cp = X.fund_positions(funds, "Canadian Pacific Kansas City", None)[0]
    assert cp["chg"] == "sold" and cp["shares"] == 0
    assert X.fund_positions(funds, "Hilton Worldwide Hldgs Inc", None)[0]["chg"] == "same"   # +3 %
    goog = X.fund_positions(funds, "Alphabet Inc.", None)[0]
    assert goog["chg"] == "same" and 0 < goog["weight"] < 1
    assert X.fund_positions(funds, "Apple Inc.", None) == []


def test_deadline():
    assert X.next_13f_deadline(date(2026, 12, 14)) == (date(2027, 2, 16), "Q4 2026")   # 14. 2. neděle, 15. 2. Presidents' Day
    assert X.next_13f_deadline(date(2026, 11, 14)) == (date(2026, 11, 16), "Q3 2026")


# ---------------- run(ctx) bez sítě ----------------
def test_run_offline(tmp_path, monkeypatch, facts):
    monkeypatch.setattr(X.sec, "get_json", lambda url: facts)
    monkeypatch.setattr(X.sec, "_get", fake_get([]))
    monkeypatch.setattr(X, "_splits", lambda s: SPLITS)
    import pipeline.alerts as A
    monkeypatch.setattr(A, "load_rules", lambda: [{"type": "fund_13f"}])
    ctx = {"settings": {"fundhist": {"funds": [{"cik": 1336528, "name": "Pershing Square"}]}},
           "rows": [{"symbol": "TST", "m": {"price": 100.0}}, {"symbol": "VWCE.DE", "m": {}}],
           "sec": {"TST": {"cik": "0000999999", "fundamentals": {"name": "Brookfield Corp", "metrics": {"shares": 14e9}}}},
           "data": tmp_path / "data", "out": tmp_path / "out", "fast": False, "now": "2026-12-14T06:00:00+00:00"}
    (tmp_path / "out").mkdir()
    r = X.run(ctx)
    assert r["ok"] and r["tickers"] == 1 and r["funds"] == 1 and r["fetched"] == 1
    o = json.loads((tmp_path / "out" / "x_fundhist.json").read_text())
    t = o["tickers"]["TST"]
    assert t["yield"]["mcap"] == 1.4e12 and t["funds"][0]["chg"] == "new"
    assert any(k.startswith("fund_13f:1336528:TST:") for k in ctx["alerts"])
    assert ctx["cal_events"][0]["kind"] == "13f"
    # druhý běh v rychlém režimu: jen z cache, beze změny
    ctx2 = {**ctx, "fast": True, "alerts": {}, "cal_events": []}
    monkeypatch.setattr(X.sec, "get_json", lambda url: (_ for _ in ()).throw(RuntimeError("síť")))
    assert X.run(ctx2)["tickers"] == 1


def test_run_network_error(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise OSError("blocked")
    monkeypatch.setattr(X.sec, "get_json", boom)
    monkeypatch.setattr(X.sec, "_get", boom)
    ctx = {"settings": {}, "rows": [{"symbol": "TST", "m": {"price": 1}}], "sec": {"TST": {"cik": "1"}},
           "data": tmp_path, "out": tmp_path, "fast": False, "now": "2026-12-14"}
    r = X.run(ctx)
    assert r["tickers"] == 0 and "blocked" in r["err"]
    assert json.loads((tmp_path / "x_fundhist.json").read_text())["tickers"] == {}
