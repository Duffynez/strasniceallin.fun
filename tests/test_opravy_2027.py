"""Chyby nalezené při revizi 1. 1. 2027: skoky v historii pákových produktů, dluh 0, ADR, dividendy, zdroje místo FRED."""
import numpy as np
import pandas as pd

from pipeline import build, macro, prices, x_cols_events, x_czmacro, x_dividends, x_marketcal, x_risk


def _px(vals, start="2026-08-10"):
    c = pd.Series(vals, index=pd.bdate_range(start, periods=len(vals), name="date"), dtype=float)
    return pd.DataFrame({k: c for k in ("open", "high", "low", "close", "adj_close")} |
                        {"volume": 1, "dividend": 0.0, "split": 0.0})


def test_fix_jumps_reverse_split():
    und = pd.Series([100, 101, 102, 101, 103.0], index=pd.bdate_range("2026-08-10", periods=5))
    df = prices.fix_jumps(_px([2.5, 2.57, 2.571, 38.7, 39.5]), und, 3)          # sloučení 15:1
    assert abs(df["close"].iloc[2] - 2.571 * df["close"].iloc[0] / 2.5) < 1e-9
    n = df["close"].iloc[0] / 2.5
    assert n in (15, 16) and df["close"].iloc[3] == 38.7
    assert prices.fix_jumps(df, und, 3) is df                                   # podruhé už nic


def test_fix_jumps_real_move_and_predecessor():
    und = pd.Series([100, 155.0, 156], index=pd.bdate_range("2026-08-10", periods=3))
    x = _px([10, 26.5, 27])                                                      # 3 × +55 % = skutečný pohyb
    assert prices.fix_jumps(x, und, 3) is x
    y = prices.fix_jumps(_px([0.0005, 0.0005, 25.3, 25.0]), None, 3)            # jiný produkt pod stejným tickerem
    assert len(y) == 2 and y["close"].iloc[0] == 25.3


def test_repo_history_has_no_unexplained_jumps():
    for s, u in (("RHM3.L", "RHM.DE"), ("3LNF.L", "NFLX"), ("TSL3.L", "TSLA")):
        df = prices.load(s)
        if df is None:
            continue
        fixed = prices.fix_jumps(df, prices.load(u)["close"], 3)
        assert s != "RHM3.L" or fixed["close"].iloc[-1] / fixed["close"].iloc[0] < 0.5
        r = (lambda c: c / c.shift())(fixed["close"])
        assert r.max() < 2.5 and (s == "3LNF.L" or r.min() > 0.3), s    # Netflix 20. 4. 2022 spadl o 35 % doopravdy


def test_unknown_debt_and_adr():
    us = {"country": "United States", "fin_ccy": "USD", "shares": 10, "total_debt": 500.0}
    m = build.fill_from_meta({"shares": None, "total_debt": None, "eps_diluted": 5.0}, us)
    assert m["shares"] == 10 and m["total_debt"] == 500.0
    m = build.fill_from_meta({"shares": 25_900}, {"country": "Taiwan", "fin_ccy": "TWD", "shares": 5_180, "total_debt": 9})
    assert m["shares"] == 5_180 and m.get("total_debt") is None
    r = build._ratios({"metrics": {"eps_diluted": 5.0, "ebitda": 10}}, 100)
    assert r["pe"] == 20 and "market_cap" not in r                             # P/E i bez počtu akcií
    assert build._ratios({"metrics": {"shares": 2, "total_debt": None, "ebitda": 10}}, 100)["ev_ebitda"] is None


def _div(pairs):
    return pd.Series([v for _, v in pairs], index=pd.to_datetime([d for d, _ in pairs]))


def test_semiannual_uneven_dividend():
    d = _div([("2023-03-24", .59), ("2023-08-18", .44), ("2024-03-22", .93), ("2024-08-16", .51), ("2025-03-31", 1.10),
              ("2025-08-18", .58), ("2026-03-30", 1.275), ("2026-08-17", .579)])
    r = x_dividends.analyze(d, today="2027-01-01", symbol="NVO", isin="US6701002056", meta={"country": "Denmark"}, quote_type="EQUITY")
    assert r["country"] == "DK" and r["wht"] == 0.27 and r["specials"] == []
    assert abs(r["fwd"] - (1.275 + .579)) < 1e-9


def test_etf_huge_payout_not_repeated():
    d = _div([("2025-03-25", .209), ("2025-06-24", .2), ("2025-12-10", 8.0), ("2026-03-24", .1), ("2026-06-23", .209),
              ("2026-09-22", .209), ("2026-12-10", 19.56)])
    assert x_dividends.analyze(d, today="2027-01-01", symbol="TECL", quote_type="ETF")["fwd"] < 2


def test_sources_without_fred():
    e = macro.parse_effr({"refRates": [{"effectiveDate": "2026-12-30", "percentRate": 3.6, "targetRateFrom": 3.5, "targetRateTo": 3.75}]})
    assert e["upper"].iloc[0] == 3.75
    n = x_risk.parse_nfci(b"Friday_of_Week,NFCI,ANFCI\n12/18/2026,-0.5,-0.4\n12/25/2026,-0.48,-0.4\n")
    assert str(n.index[-1].date()) == "2026-12-25" and n.iloc[-1] == -0.48
    u = x_czmacro.parse_ust(b"Date,5 YR,7 YR,10 YR\n12/30/2026,1.9,2.0,2.1\n")
    assert u["10Y"].iloc[0] == 2.1


def test_misc():
    c = {}
    x_cols_events._put(c, "a", np.float64(1.5)); x_cols_events._put(c, "b", [])
    assert c == {"a": 1.5}
    assert x_marketcal.market_of({"symbol": "MC.PA", "type": "EQUITY"}) == "EURONEXT"
    assert "2027-03-26" in x_marketcal.holidays("EURONEXT", 2027)[0]


def test_ytd_one_year():
    fx = pd.DataFrame({"USD": [20.0, 22.0]}, index=pd.to_datetime(["2025-12-31", "2026-12-31"]))
    btc = pd.DataFrame({"adj_close": [100.0, 150.0, 155.0]}, index=pd.to_datetime(["2025-12-31", "2026-12-31", "2027-01-01"]))
    rows = [{"symbol": s, "type": "EQUITY", "m": {"last_date": "2026-12-31", "ret_ytd": .1}} for s in "AB"]
    rows += [{"symbol": "BTC-USD", "type": "CRYPTOCURRENCY", "currency": "USD", "m": {"last_date": "2027-01-01", "ret_ytd": .03}}]
    assert build.align_ytd(rows, fx, load=lambda s: btc) == 2026
    assert abs(rows[2]["m"]["ret_ytd"] - .5) < 1e-9 and abs(rows[2]["m"]["ret_ytd_czk"] - .65) < 1e-9
    for r in rows[:2]:
        r["m"]["last_date"] = "2027-01-04"
    rows.append({"symbol": "C", "type": "EQUITY", "m": {"last_date": "2026-12-31", "ret_ytd": .2}})
    assert build.align_ytd(rows, fx, load=lambda s: btc) == 2027 and rows[3]["m"]["ret_ytd"] is None


def test_pence_dividends():
    df = _px([2000.0] * 4)
    df.iloc[2, df.columns.get_loc("dividend")] = 20.0          # 20 p, Yahoo odečetlo jen 0,20
    df.iloc[:2, df.columns.get_loc("adj_close")] = 1999.8
    out = prices.fix_pence_dividends(df)
    assert abs(out["adj_close"].iloc[0] - 1980) < 1e-6 and out["adj_close"].iloc[-1] == 2000
    assert prices.fix_pence_dividends(out) is out              # správná řada se nemění


def test_keep_older():
    old, new = _px([10.0] * 9), _px([5.0], start="2026-08-20")
    out = prices.keep_older(new, old)
    assert len(out) == 9 and out["close"].iloc[0] == 5.0        # starší dny zůstaly a sedí na novou řadu
    assert prices.keep_older(old, new) is old


def test_form4_other_issuer():
    from pipeline import sec
    xml = b"""<o><issuer><issuerCik>0000000099</issuerCik></issuer><nonDerivativeTable><nonDerivativeTransaction>
      <transactionCoding><transactionCode>S</transactionCode></transactionCoding></nonDerivativeTransaction></nonDerivativeTable></o>"""
    assert sec.parse_form4(xml, "1543151") == [] and len(sec.parse_form4(xml, "99")) == 1


def test_sec_outage_keeps_old(monkeypatch, tmp_path):
    from pipeline import sec
    monkeypatch.setattr(build, "SEC_CACHE", tmp_path / "s.json")
    build.write_json(tmp_path / "s.json", {"NVDA": {"updated": "2026-12-01T00:00:00+00:00", "fundamentals": {"a": 1}, "insiders": {"b": 2}}})
    monkeypatch.setattr(sec, "ticker_to_cik", lambda s: "1")
    monkeypatch.setattr(sec, "submissions", lambda c: {})
    monkeypatch.setattr(sec, "filings", lambda c, s: [])
    monkeypatch.setattr(sec, "insiders", lambda c, s: {"b": 3})
    def down(*a):
        raise OSError("503")
    monkeypatch.setattr(sec, "fundamentals", down)
    c = build.run_sec(["NVDA"], {"NVDA": {"quote_type": "EQUITY"}})["NVDA"]
    assert c["fundamentals"] == {"a": 1} and c["insiders"] == {"b": 3} and c["updated"] < "2026"


def test_top_stories_no_repeat():
    from pipeline import news
    xs = [{"title": "A b", "url": u, "published": "2026-12-31", "score": 3} for u in ("x", "x", "y")]
    assert len(news.top_stories(xs, "2026-12-01")) == 1


def test_fix_jumps_unadjusted_split_and_bad_day():
    und = pd.Series([100, 101, 102, 101, 103.0], index=pd.bdate_range("2026-08-10", periods=5))
    x = _px([1900, 1920, 9.7, 9.5, 9.9])
    x["split"] = [0, 0, 200.0, 0, 0]                                             # Yahoo split ohlásil, ceny nepřepočítal
    y = prices.fix_jumps(x, und, 2)
    assert y["close"].iloc[0] == 9.5 and y["close"].iloc[2] == 9.7 and prices.fix_jumps(y, und, 2) is y
    z = prices.fix_jumps(_px([23.0, 23.5, 0.068, 24.0, 24.5]), und, -3)          # jeden den s chybnou cenou
    assert list(z["close"]) == [23.0, 23.5, 24.0, 24.5]


def test_consolidation_from_notice_and_first_day():
    x = _px([0.03, 0.02, 0.021, 42.0, 0.0207, 42.5, 46.0], start="2026-12-16")   # 23. 12. sloučení 1811:1, 21. 12. už v nové ceně
    y = prices.apply_consolidation("CON3.L", x)
    assert abs(y["close"].iloc[0] - 54.33) < 1e-6 and y["close"].iloc[3] == 42.0 and y["close"].iloc[-1] == 46.0
    assert prices.apply_consolidation("CON3.L", y) is y and prices.apply_consolidation("XXX", x) is x
    z = _px([10.0, 20.0, 20.1, 20.2, 20.0, 20.3, 20.1])
    z["volume"] = 0
    assert prices.fix_jumps(z, None, 3)["close"].iloc[0] == 20.0                 # první den s emisní cenou se vyřadí


def test_sec_usable_and_predecessor():
    from pipeline import sec, x_fundhist
    usd, eur = {"fin_ccy": "USD"}, {"fin_ccy": "EUR"}
    f = {"metrics": {"net_income": 100, "eps_diluted": None, "shares": 10}}
    assert build.sec_usable(f, usd) and not build.sec_usable(f, eur) and not build.sec_usable({"metrics": {"shares": 5}}, usd)
    assert build._ratios(f, 160)["pe"] == 16                                     # bez EPS: tržní kapitalizace / zisk
    fact = lambda v: {"label": "x", "units": {"USD": [v]}}
    m = sec.merge_facts({"facts": {"us-gaap": {"A": fact(2)}}}, {"facts": {"us-gaap": {"A": fact(1), "B": fact(3)}, "dei": {"C": fact(4)}}})
    assert m["facts"]["us-gaap"]["A"]["units"]["USD"] == [1, 2] and m["facts"]["us-gaap"]["B"]["units"]["USD"] == [3] and "C" in m["facts"]["dei"]
    c = {**{k: None for k in ("name", "years", "fy_end", "dps_est")}, "ttm_end": "2026-09-30", "shares": [["2010-01-01", 5], ["2011-04-29", 4]],
         "s": {k: [] for k in ("revenue", "eps", "fcf", "dps")}}
    assert x_fundhist.enrich(c, 10, 7)["shares_cagr"]["1"] is None


def test_fix_pence_keeps_consolidation():
    old, new = [0.17] * 40, [24.0] * 15
    x = _px(old + new)
    assert prices.fix_pence(x)["close"].iloc[-1] == 24.0                         # sloučení: platí nová cena
    g = prices.fix_pence(_px([24.0] * 40 + [0.24] * 3))
    assert abs(g["close"].iloc[-1] - 24.0) < 1e-9                                # pár dní ve špatné jednotce se opraví
