"""Testy dividend – syntetické řady, bez sítě."""
import json

import pandas as pd

from pipeline import x_dividends as X

TODAY = "2026-12-10"


def _s(dates, amts):
    return pd.Series(amts if isinstance(amts, list) else [amts] * len(dates), index=pd.to_datetime(dates))


def _quarterly(start=2017, end=2026, base=0.40, raise_=0.02):
    d, a, v = [], [], base
    for y in range(start, end + 1):
        for m in (3, 6, 9, 12):
            d.append(f"{y}-{m:02d}-01")
            a.append(round(v, 4))
        v += raise_
    return _s(d, a)


def test_quarterly_grower():
    r = X.analyze(_quarterly(), today=TODAY, symbol="KO", meta={"country": "United States"},
                  quote_type="EQUITY", price=50, hist_start="2016-12-12")
    assert r["freq"] == 4 and r["freq_label"] == "čtvrtletní" and not r["irregular"]
    assert r["months_ex"] == [3, 6, 9, 12]
    assert abs(r["ttm"] - 4 * 0.58) < 1e-9 and abs(r["yld"] - 4 * 0.58 / 50) < 1e-9
    assert abs(r["g1"] - (0.58 / 0.56 - 1)) < 1e-6
    assert abs(r["g5"] - ((0.58 / 0.48) ** 0.2 - 1)) < 1e-6
    assert r["streak"] == 9 and r["streak_from_start"]
    # odhad: 4 výplaty v příštích 12M, částka = poslední, data o rok dál (2027-03-01 je pondělí)
    assert len(r["items"]) == 4 and r["items"][0]["ex"] == "2027-03-01"
    assert all(it["amt"] == 0.58 for it in r["items"]) and abs(r["fwd"] - 2.32) < 1e-9
    assert r["wht"] == 0.15 and r["cz_topup"] == 0 and r["conf"] == "vysoká"


def test_monthly_and_weekend_roll():
    d = pd.date_range("2024-01-31", "2026-11-30", freq="ME")
    r = X.analyze(_s(d, 0.25), today=TODAY, symbol="O", quote_type="EQUITY")
    assert r["freq"] == 12
    assert len(r["items"]) == 12
    assert all(pd.Timestamp(it["ex"]).weekday() < 5 and pd.Timestamp(it["pay"]).weekday() < 5 for it in r["items"])


def test_annual_cut_and_cz_tax():
    s = _s(["2021-06-28", "2022-07-01", "2023-06-29", "2024-06-27", "2025-06-26", "2026-06-04"],
           [52, 48, 145, 52, 47, 42])
    r = X.analyze(s, today=TODAY, symbol="CEZ.PR", quote_type="EQUITY", price=1300)
    assert r["country"] == "CZ" and r["wht"] == 0.15 and r["cz_topup"] == 0
    assert r["freq"] == 1 and r["months_ex"] == [6]
    assert r["streak"] == 0 and r["g1"] < 0
    assert r["conf"] == "nízká"   # kolísavé částky
    assert len(r["items"]) == 1 and r["items"][0]["ex"].startswith("2027-06") and r["items"][0]["amt"] == 42


def test_semiannual():
    s = _s([f"{y}-{m}-15" for y in range(2021, 2027) for m in ("04", "10")], 1.0)
    r = X.analyze(s, today=TODAY, symbol="ALV.DE", isin="DE0008404005", quote_type="EQUITY")
    assert r["freq"] == 2 and r["months_ex"] == [4, 10]
    assert r["wht"] == 0.26375 and r["cz_topup"] == 0


def test_irregular():
    s = _s(["2019-03-01", "2019-05-01", "2020-11-20", "2021-02-01", "2023-08-01", "2024-01-10", "2025-12-01"], 1.0)
    r = X.analyze(s, today=TODAY, symbol="XYZ", quote_type="EQUITY")
    assert r["irregular"] and r["freq_label"] == "nepravidelná" and r["conf"] == "nízká"


def test_stopped_payer_no_forecast():
    s = _s(["2021-03-01", "2021-06-01", "2021-09-01", "2021-12-01", "2022-03-01"], 0.5)
    r = X.analyze(s, today=TODAY, symbol="STOP", quote_type="EQUITY")
    assert r["status"] == "stopped" and r["items"] == []


def test_special_vs_permanent_raise():
    # mimořádná 5.0 mezi 0.5 -> special; trvalé zvýšení 0.01 -> 0.25 (NVDA) special není
    s = _quarterly(2023, 2026, 0.5, 0.0)
    s.iloc[-6] = 5.0
    r = X.analyze(s, today=TODAY, symbol="SP", quote_type="EQUITY")
    assert len(r["specials"]) == 1 and all(it["amt"] == 0.5 for it in r["items"])
    nv = _s(["2025-12-04", "2026-03-11", "2026-06-04", "2026-09-10", "2026-12-02"], [0.01, 0.01, 0.25, 0.25, 0.25])
    r2 = X.analyze(nv, today=TODAY, symbol="NVDA", quote_type="EQUITY")
    assert r2["specials"] == [] and all(it["amt"] == 0.25 for it in r2["items"])


def test_known_events_override():
    s = _quarterly()
    # známá ex-date posune odhad; známá výplata určí odstup
    r = X.analyze(s, today=TODAY, symbol="MSFT", quote_type="EQUITY",
                  events={"ex_div": "2027-02-18", "div_pay": "2027-03-11"})
    first = r["items"][0]
    assert first["ex"] == "2027-02-18" and first.get("ex_k") and first["pay"] == "2027-03-11" and first.get("pay_k")
    assert r["pay_lag"] == 21 and len(r["items"]) == 4
    # ex-date už proběhla, výplata bude -> položka „past“ s known amount
    r2 = X.analyze(s, today=TODAY, symbol="KO", quote_type="EQUITY", events={"div_pay": "2026-12-15"})
    past = [it for it in r2["items"] if it.get("past")]
    assert len(past) == 1 and past[0]["ex"] == "2026-12-01" and past[0]["amt"] == 0.58
    assert r2["pay_lag"] == 14 and r2["next"]["ex"] > TODAY


def test_etf_acc_dist_and_country():
    today = pd.Timestamp(TODAY)
    empty = pd.Series(dtype=float)
    r = X.analyze(empty, today=TODAY, symbol="VWCE.DE", isin="IE00BK5BQT80", quote_type="ETF",
                  names=["Vanguard FTSE All-World (Acc)"])
    assert r["etf"] == "acc" and r["status"] == "acc" and r["country"] == "IE" and r["items"] == []
    dist = _s(["2025-03-20", "2025-06-19", "2025-09-18", "2025-12-18", "2026-03-19", "2026-06-18", "2026-09-17"],
              [0.43, 0.76, 0.36, 0.47, 0.40, 0.79, 0.47])
    r = X.analyze(dist, today=TODAY, symbol="VWRL.AS", isin="IE00B3RBWM25", quote_type="ETF",
                  names=["Vanguard FTSE All-World UCITS ETF"])
    assert r["etf"] == "dist" and r["wht"] == 0 and r["cz_topup"] == 0.15
    # ETF: částka podle stejného období loni (sezónnost), ne poslední
    amts = {it["ex"][:7]: it["amt"] for it in r["items"]}
    assert amts["2026-12"] == 0.47 and amts["2027-06"] == 0.79
    assert X.etf_policy(["iShares Core S&P 500 UCITS ETF USD (Dist)"], empty, today) == "acc"  # bez historie
    assert X.country_of("CEZ.PR") == "CZ" and X.country_of("AAPL") == "US" and X.country_of("BTC-USD") is None
    assert X.country_of("SAP.DE", meta={"country": "Germany"}) == "DE"
    assert X.country_of("CSPX.L", isin="IE00B5BMR087") == "IE"


def test_run_writes_only_ticker_data(tmp_path, monkeypatch):
    idx = pd.bdate_range("2016-12-12", TODAY)
    df = pd.DataFrame({"close": 50.0, "dividend": 0.0}, index=idx)
    for d, a in _quarterly().items():
        df.loc[df.index[df.index >= d][0], "dividend"] = a
    monkeypatch.setattr(X.prices, "load", lambda s: df if s == "KO" else None)
    ctx = {"rows": [{"symbol": "KO", "currency": "USD", "type": "EQUITY", "m": {"price": 50}},
                    {"symbol": "NOPE"}],
           "tickers": [], "meta": {}, "events": {"KO": {"div_pay": "2026-12-15"}}, "out": tmp_path, "now": TODAY}
    res = X.run(ctx)
    assert res["ok"] and res["n"] == 1
    out = json.loads((tmp_path / "x_dividends.json").read_text(encoding="utf-8"))
    ko = out["tickers"]["KO"]
    assert ko["cur"] == "USD" and ko["freq"] == 4 and "US" in out["tax"]
    txt = json.dumps(out)
    assert "qty" not in txt and "pos" not in txt
