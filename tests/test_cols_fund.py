"""Testy x_cols_fund (sloupce Ocenění / Fundamenty / Analytici v přehledu) – bez sítě."""
import json

import pytest

from pipeline import x_cols_fund as X

SEC_M = {"revenue": 400e9, "gross_profit": 180e9, "operating_income": 120e9, "net_income": 100e9,
         "eps_diluted": 6.5, "shares": 15e9, "equity": 60e9, "fcf": 110e9, "ebitda": 140e9,
         "total_debt": 100e9, "cash_and_st_inv": 60e9, "gross_margin": 0.45, "operating_margin": 0.3,
         "net_margin": 0.25, "fcf_margin": 0.275}
HIST = {"s": {"revenue": [300e9, 360e9, 400e9], "eps": [5.0, 6.0, 6.5]},
        "cagr": {"revenue": {"3": 0.12, "5": 0.1, "10": 0.09}, "eps": {"3": 0.15, "5": 0.13, "10": None},
                 "fcf": {"5": 0.11}},
        "shares_cagr": {"1": -0.03, "5": -0.025, "10": None},
        "yield": {"total": 0.035, "bb_yield": 0.03, "div_yield": 0.005}}
CONS = {"target": {"mean": 220.0, "upside": 0.1}, "rec": {"buy": 20, "hold": 8, "sell": 2, "n": 30},
        "n_analysts": 28, "eps": {"period": "+1y", "current": 8.0, "d90": 7.5, "chg_90d": 0.0667}}
FX = {"USD": 23.0, "EUR": 25.0, "GBP": 29.0}


def row(sym="AAA", cur="USD", price=200.0, typ="EQUITY", pe=None):
    return {"symbol": sym, "currency": cur, "type": typ, "m": {"price": price}, "pe": pe}


def test_rnd_and_helpers():
    assert X.rnd(0.0123456789) == 0.012346
    assert X.rnd(5010450000000.0) == 5010400000000 and isinstance(X.rnd(5.01e12), int)
    assert X.rnd(float("nan")) is None and X.rnd(None) is None and X.rnd(0) == 0.0
    assert X.div(1, 0) is None and X.div(1, -2) is None and X.div(1, -2, pos_den=False) == -0.5
    assert X.yoy([1, 2]) == 1.0 and X.yoy([0, 2]) is None and X.yoy([2]) is None and X.yoy(None) is None
    assert X.czk_rate("GBp", FX) == pytest.approx(0.29) and X.czk_rate("CZK", {}) == 1.0
    assert X.czk_rate("CHF", FX) is None and X.czk_rate(None, FX) is None


def test_sec_ratios():
    o = X.sec_ratios(SEC_M, 200.0)
    mcap = 200 * 15e9
    assert o["f_mcap"] == mcap and o["f_mcap_ccy"] == "USD"
    assert o["f_pe"] == pytest.approx(200 / 6.5)
    assert o["f_ps"] == pytest.approx(mcap / 400e9)
    assert o["f_pb"] == pytest.approx(mcap / 60e9)
    assert o["f_ev_ebitda"] == pytest.approx((mcap + 40e9) / 140e9)
    assert o["f_fcf_yield"] == pytest.approx(110e9 / mcap)
    assert o["f_ey"] == pytest.approx(6.5 / 200)
    assert o["f_roe"] == pytest.approx(100 / 60)
    assert o["f_de"] == pytest.approx(100 / 60)
    assert o["f_nd_ebitda"] == pytest.approx(40 / 140)
    assert o["f_gm"] == 0.45 and o["f_nm"] == 0.25


def test_sec_ratios_loss_and_negative_equity():
    m = {**SEC_M, "eps_diluted": -1.0, "net_income": -5e9, "equity": -2e9, "ebitda": -1e9}
    o = X.sec_ratios(m, 50.0)
    assert o["f_pe"] is None and o["f_pb"] is None and o["f_ev_ebitda"] is None
    assert o["f_roe"] is None and o["f_de"] is None and o["f_nd_ebitda"] is None
    assert o["f_ey"] == pytest.approx(-1 / 50)    # záporný ziskový výnos = ztráta
    # bez ceny/akcií žádné valuační poměry, ale marže zůstanou
    o2 = X.sec_ratios(SEC_M, None)
    assert "f_mcap" not in o2 and o2["f_om"] == 0.3


def test_columns_us_full():
    an = {"cons": CONS}
    c = X.columns(row(), {"fundamentals": {"metrics": SEC_M}}, HIST, an, FX)
    assert c["f_rev_yoy"] == pytest.approx(400 / 360 - 1, rel=1e-4)
    assert c["f_eps_yoy"] == pytest.approx(6.5 / 6 - 1, rel=1e-4)
    assert c["f_rev_c5"] == 0.1 and c["f_eps_c5"] == 0.13 and "f_eps_c10" not in c
    assert c["f_shy"] == 0.035 and c["f_bby"] == 0.03 and c["f_sh_1y"] == -0.03
    assert c["f_peg"] == pytest.approx((200 / 6.5) / 13, rel=1e-4)
    assert c["f_pe_fwd"] == pytest.approx(25.0)
    assert c["a_up"] == 0.1 and c["a_tgt"] == 220.0 and c["a_n"] == 28
    assert (c["a_buy"], c["a_hold"], c["a_sell"]) == (20, 8, 2) and c["a_buy_pct"] == pytest.approx(2 / 3, rel=1e-4)
    assert c["a_eps90"] == 0.0667
    assert c["f_mcap_czk"] == pytest.approx(200 * 15e9 * 23, rel=1e-4)
    assert c["f_src"] == "SEC+Yahoo"
    assert all(v is not None for v in c.values())
    assert len(json.dumps(c)) < 1500   # kompaktní


def test_columns_non_us_from_analyst():
    fund = {"pe": 19.1, "pe_fwd": 17.4, "pb": 2.86, "roe": 0.148, "mcap": 7.115e11, "mcap_ccy": "CZK", "fin_ccy": "CZK"}
    c = X.columns(row("CEZ.PR", "CZK", 1300), None, None, {"fund": fund, "cons": CONS}, FX)
    assert c["f_pe"] == 19.1 and c["f_pe_fwd"] == 17.4   # Yahoo forward P/E má přednost před výpočtem
    assert c["f_ey"] == pytest.approx(1 / 19.1, rel=1e-4)
    assert c["f_mcap_czk"] == 711500000000 and c["f_src"] == "Yahoo"
    assert "f_ps" not in c and "f_peg" not in c


def test_columns_currency_mismatch():
    # SEC výkazy (USD) u titulu kótovaného v EUR se nepoužijí; forward P/E z EPS v jiné měně taky ne
    fund = {"pe": 15.0, "fin_ccy": "USD", "mcap": 1e9, "mcap_ccy": "EUR"}
    c = X.columns(row("XYZ.DE", "EUR", 100), {"fundamentals": {"metrics": SEC_M}}, None, {"fund": fund, "cons": CONS}, FX)
    assert "f_ps" not in c and c["f_pe"] == 15.0 and "f_pe_fwd" not in c
    assert c["f_mcap_czk"] == pytest.approx(25e9)


def test_columns_fallback_row_pe_and_empty():
    c = X.columns(row(pe=20.0), None, None, None, FX)
    assert c == {"f_pe": 20.0, "f_ey": 0.05}
    assert X.columns(row(), None, None, None, FX) == {}
    # rozbitá data nespadnou
    assert isinstance(X.columns(row(price=None), {"fundamentals": {"metrics": {"revenue": "x"}}}, {"s": None}, {"cons": {}}, {}), dict)


def test_run(tmp_path):
    (tmp_path / "x_fundhist.json").write_text(json.dumps({"tickers": {"AAA": HIST}}))
    (tmp_path / "x_analyst.json").write_text(json.dumps({"tickers": {"AAA": {"cons": CONS}}}))
    rows = [row(), row("ETF1", typ="ETF"), row("BBB", pe=10.0), row("CCC")]
    ctx = {"out": tmp_path, "rows": rows, "sec": {"AAA": {"fundamentals": {"metrics": SEC_M}}}, "fx_now": FX,
           "sources": {}}
    r = X.run(ctx)
    assert r["ok"] and r["tickers"] == 2 and r["fundhist"] and r["analyst"]
    assert rows[0]["c"]["f_pe"] == pytest.approx(30.769, rel=1e-4)
    assert "c" not in rows[1] and "c" not in rows[3]
    assert rows[2]["c"] == {"f_pe": 10.0, "f_ey": 0.1}
    # ostatní pole v row["c"] (jiná rozšíření) zůstanou
    rows[0]["c"]["other"] = 1
    X.run(ctx)
    assert rows[0]["c"]["other"] == 1
    assert set(rows[0]["c"]) - {"other"} <= set(X.KEYS)


def test_run_without_inputs(tmp_path):
    rows = [row()]
    r = X.run({"out": tmp_path, "rows": rows})
    assert r["ok"] and r["tickers"] == 0 and "c" not in rows[0]


def test_forward_pe_sec_companies():
    sec = {"fundamentals": {"metrics": SEC_M}}
    # Yahoo forward P/E má přednost před cena / EPS z konsenzu (ten bývá u ADR v jiné měně – NVO v DKK)
    c = X.columns(row(), sec, None, {"fwd": {"pe": 11.4, "fin_ccy": "DKK"}, "cons": CONS}, FX)
    assert c["f_pe_fwd"] == 11.4 and "f_pe_fwd_st" not in c
    assert "f_pe_fwd" not in X.columns(row(), sec, None, {"fwd": {"fin_ccy": "DKK"}, "cons": CONS}, FX)
    c = X.columns(row(), sec, None, {"fwd": {"state": "loss"}, "cons": CONS}, FX)
    assert c["f_pe_fwd_st"] == "loss" and "f_pe_fwd" not in c
