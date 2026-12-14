"""Testy rozšíření cols_events (volitelné sloupce: dividendy, události, ETF, ostatní) – bez sítě."""
import json
from datetime import datetime, timezone

from pipeline import x_cols_events as x


def _w(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj), encoding="utf-8")


def test_round_sig():
    assert x._r(0.0031034123) == 0.0031034
    assert x._r(90752812345.0) == 90753000000.0
    assert x._r(float("nan")) is None and x._r(True) is None and x._r(0) == 0


def test_div_part_estimate_and_known():
    row = {"m": {"div_ttm": 0.0, "div_yield_ttm": None, "price": 100.0}, "currency": "USD",
           "events": {"div_pay": "2026-12-23"}}
    d = {"status": "ok", "ttm": 1.07, "yld": 0.0031, "fwd": 1.08, "fwd_yld": 0.0032, "g1": 0.04, "g5": 0.043,
         "freq": 4, "freq_label": "čtvrtletní", "streak": 9, "wht": 0.15, "cur": "USD",
         "items": [{"ex": "2026-12-02", "pay": "2026-12-23", "amt": 0.25, "ex_k": True, "pay_k": True, "past": True},
                   {"ex": "2027-03-11", "amt": 0.25, "pay": "2027-04-01"}]}
    c = x.div_part(row, d, None, "2026-12-14")
    assert c["dv_ttm"] == 1.07 and c["dv_yld"] == 0.0031 and c["dv_freq"] == 4 and c["dv_streak"] == 9
    assert c["dv_ex"] == "2027-03-11" and c["dv_ex_k"] is False and c["dv_next_amt"] == 0.25
    # potvrzená výplata za už proběhlý ex-den má přednost před odhadem
    assert c["dv_pay"] == "2026-12-23" and c["dv_pay_k"] is True


def test_div_part_cz_proposal_beats_estimate():
    row = {"m": {"price": 1322.0}, "currency": "CZK", "events": {}}
    d = {"status": "ok", "ttm": 42.0, "cur": "CZK", "freq": 1, "streak": 0,
         "items": [{"ex": "2027-06-04", "amt": 42.0, "pay": "2027-07-05"}]}
    cz = {"proposed_dividend": {"dps": 38.0, "currency": "CZK", "status": "navrženo", "date": "2026-12-14",
                                "ex": "2027-06-30", "pay": "2027-08-03"}}
    c = x.div_part(row, d, cz, "2026-12-14")
    assert c["dv_ex"] == "2027-06-30" and c["dv_ex_k"] is True and c["dv_next_amt"] == 38.0
    assert c["dv_pay"] == "2027-08-03"
    assert c["cz_dps"] == 38.0 and c["cz_dps_st"] == "navrženo"
    assert abs(c["cz_dps_yld"] - 38 / 1322) < 1e-6
    assert c["dv_streak"] == 0      # nula se nezahodí


def test_div_part_acc_etf_and_missing():
    c = x.div_part({"m": {}}, {"status": "acc", "freq": None, "freq_label": "akumulační – nevyplácí", "wht": 0.0, "items": []},
                   None, "2026-12-14")
    assert "dv_freq" not in c and "dv_ex" not in c and c["dv_wht"] == 0
    assert x.div_part({"m": {}}, None, None, "2026-12-14") == {}


def test_eps_part():
    ev = {"eps_est": 0.60729, "surprises": [
        {"date": "2026-07-28", "surprise_pct": 4.05}, {"date": "2026-10-27", "surprise_pct": -3.3},
        {"date": "2026-04-28", "surprise_pct": 5.88}, {"date": "2026-02-10", "surprise_pct": 2.69},
        {"date": "2025-10-21", "surprise_pct": -1.0}]}
    c = x.eps_part(ev)
    assert c["eps_sur"] == -0.033 and c["eps_sur_d"] == "2026-10-27"
    assert c["eps_beats"] == "3/4" and c["eps_est"] == 0.60729
    assert x.eps_part(None) == {}


def test_sec_part():
    w = {"recent": 1, "warnings": [{"date": "2026-12-01", "sev": 2}, {"date": "2026-03-01", "sev": 0},
                                   {"date": "2025-11-01", "sev": 3}]}
    c = x.sec_part(w, "2026-12-14")
    assert c == {"sec_n12": 1, "sec_n30": 1, "sec_last": "2026-12-01", "sec_max": 2}
    assert x.sec_part(None, "2026-12-14") == {}
    assert x.sec_part({"warnings": [], "recent": 0}, "2026-12-14") == {"sec_n12": 0, "sec_n30": 0}


def test_news_part():
    now = datetime(2026, 12, 14, 12, tzinfo=timezone.utc)
    items = [{"published": "2026-12-13T10:00:00+00:00"}, {"published": "2026-12-01T10:00:00+00:00"},
             {"published": "2026-10-01T10:00:00+00:00"}, {"published": "2026-12-20T10:00:00+00:00"}]
    c = x.news_part({"n30": 99, "top": [{"score": 2.5}, {"score": 3.0}], "cov48": 8, "hot": True}, items, now)
    assert c == {"nw_7": 1, "nw_30": 2, "nw_top": 3.0, "nw_cov48": 8, "nw_hot": True}
    assert x.news_part({"n30": 5, "top": [], "hot": False}, None, now) == {"nw_30": 5}


def test_etf_part():
    p = {"ter": 0.07, "aum": 42458612345.0, "dist": "acc", "domicile": "Irsko", "family": "iShares"}
    lf = {"n": 503, "holdings": [{"weight": w} for w in [7, 6, 5, 4, 3, 2, 2, 1.5, 1, 1, 0.5]]}
    c = x.etf_part(p, {"n": 503, "as_of": "2026-12-09"}, lf)
    assert c["etf_ter"] == 0.0007 and c["etf_aum"] == 42459000000.0 and c["etf_dist"] == "acc"
    assert c["lt_n"] == 503 and abs(c["lt_top10"] - 0.325) < 1e-9
    assert x.etf_part(None, None, None) == {}
    assert "lt_top10" not in x.etf_part(None, None, {"holdings": [{"weight": 50}]})


def test_f13_and_meta():
    assert x.f13_part({"funds": [{"shares": 10}, {"shares": 0}]}) == {"f13_n": 1}
    assert x.f13_part({"name": "X"}) == {} and x.f13_part(None) == {}
    assert x.meta_part({"industry": "Banks", "country": "Czech Republic"}) == {"o_industry": "Banks", "o_country": "Czech Republic"}


def test_run_merges_into_rows(tmp_path):
    out, data = tmp_path / "out", tmp_path / "data"
    _w(out / "x_dividends.json", {"tickers": {"KO": {"status": "ok", "ttm": 2.12, "freq": 4, "streak": 9, "cur": "USD",
                                                     "items": [{"ex": "2027-03-12", "amt": 0.53, "pay": "2027-03-26"}]}}})
    _w(out / "x_etfprofile.json", {"funds": {"CSPX.L": {"ter": 0.07, "dist": "acc"}}})
    _w(out / "x_lookthrough" / "_index.json", {"funds": {"CSPX.L": {"file": "CSPX.L.json", "n": 503}}})
    _w(out / "x_lookthrough" / "CSPX.L.json", {"holdings": [{"weight": 5.0}] * 10})
    _w(out / "x_secwarn.json", {"tickers": {"KO": {"recent": 0, "warnings": []}}})
    _w(out / "x_newsbtc.json", {"news": {"KO": {"n30": 8, "top": [{"score": 3.0}], "cov48": 8, "hot": False}}})
    _w(out / "x_fundhist.json", "oops")      # rozbitý tvar nesmí nic shodit
    _w(data / "news_archive" / "KO.json", {"items": [{"published": "2026-12-13T10:00:00+00:00", "title": "KO"}]})
    rows = [{"symbol": "KO", "m": {"price": 70.0}, "currency": "USD", "events": {"earnings": "2027-02-09"},
             "c": {"ret_6m": 0.1}},
            {"symbol": "CSPX.L", "m": {}, "events": {}}, {"symbol": "BTC-USD", "m": {}}]
    ctx = {"out": out, "data": data, "rows": rows, "now": "2026-12-14T12:00:00+00:00",
           "meta": {"KO": {"industry": "Beverages", "country": "United States"}},
           "events": {"KO": {"surprises": [{"date": "2026-10-27", "surprise_pct": 3.3}]}}}
    r = x.run(ctx)
    ko, etf = rows[0]["c"], rows[1]["c"]
    assert ko["ret_6m"] == 0.1                     # cizí klíče zůstanou
    assert ko["dv_ex"] == "2027-03-12" and ko["dv_streak"] == 9 and ko["sec_n12"] == 0
    assert ko["nw_7"] == 1 and ko["nw_top"] == 3.0 and ko["eps_sur"] == 0.033 and ko["o_industry"] == "Beverages"
    assert etf["etf_ter"] == 0.0007 and etf["lt_n"] == 503 and etf["lt_top10"] == 0.5
    assert rows[2]["c"] == {}
    assert r["tickers"] == 3 and "ok" in r
    json.dumps(rows)                               # vše serializovatelné


def test_run_without_any_sources(tmp_path):
    rows = [{"symbol": "AAPL", "m": {}}]
    r = x.run({"out": tmp_path, "data": tmp_path, "rows": rows, "now": None})
    assert r["ok"] and rows[0]["c"] == {} and set(r["missing"]) >= {"dividends", "secwarn"}
