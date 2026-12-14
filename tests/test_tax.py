"""Testy rozšíření tax (bez sítě): jednotný kurz, FIFO, časový test, limit 100k, dividendy."""
import numpy as np
import pandas as pd
import pytest

from pipeline import fx, x_tax


def _fx_const(year=2025, usd=None, eur=25.0):
    idx = pd.bdate_range(f"{year}-01-01", f"{year}-12-31")
    usd = usd if usd is not None else np.full(len(idx), 20.0)
    return pd.DataFrame({"USD": usd, "EUR": eur, "JPY": 0.15}, index=idx)


# ---------- jednotný kurz ----------

def test_unified_synthetic_month_ends():
    idx = pd.bdate_range("2025-01-01", "2025-12-31")
    usd = pd.Series(0.0, index=idx)
    for m in range(1, 13):                       # kurz = číslo měsíce, poslední pracovní den měsíce = 100+m
        sel = idx[idx.month == m]
        usd[sel] = m
        usd[sel[-1]] = 100 + m
    df = pd.DataFrame({"USD": usd, "EUR": 25.0, "JPY": 0.123456}, index=idx)
    u = x_tax.unified_rates(df, 2025)
    assert u["months"] == 12 and u["complete"]
    assert u["rates"]["USD"] == pytest.approx(round(sum(100 + m for m in range(1, 13)) / 12, 2))
    assert u["rates"]["JPY"] == 12.35                       # za 100 jednotek, zaokrouhleno


def test_unified_weekend_month_end_uses_last_fixing():
    # 31. 5. 2025 je sobota -> platí kurz pátku 30. 5.
    idx = pd.bdate_range("2025-05-01", "2025-06-30")
    df = pd.DataFrame({"USD": [1.0] * len(idx)}, index=idx)
    df.loc["2025-05-30", "USD"] = 7.0
    me = x_tax.month_end_rates(df, 2025, asof="2025-06-30")
    assert me.loc["2025-05-31", "USD"] == 7.0


def test_round_half_up():
    assert x_tax._r2(21.835) == 21.84
    assert x_tax._r2(np.float64(2.125)) == 2.13


def test_unified_real_csv_matches_gfr():
    """Výpočet ze skutečného data/fx_cnb.csv = pokyny GFŘ-D-63, D-66, D-75 (všech 13 měn)."""
    df = pd.read_csv(fx.FX_CSV, parse_dates=["date"], index_col="date")
    for y, off in x_tax.OFFICIAL.items():
        calc = x_tax.unified_rates(df, y)["rates"]
        assert {c: calc[c] for c in off["r"]} == off["r"], y
    res = x_tax.build(df)
    assert res["mismatch"] == []
    assert res["years"]["2025"]["status"] == "oficiální"
    assert res["years"]["2025"]["rates"]["JPY"] == pytest.approx(0.1459)


def test_current_year_preliminary(tmp_path):
    df = _fx_const(2025)
    df = df[df.index <= "2025-06-15"]
    res = x_tax.build(df)
    y = res["years"]["2025"]
    assert y["status"] == "oficiální"            # oficiální hodnota má přednost i když data nejsou úplná
    df2 = df.copy()
    df2.index = df2.index + pd.DateOffset(years=2)   # 2027: není v OFFICIAL
    y2 = x_tax.build(df2)["years"]["2027"]
    assert y2["status"].startswith("předběžný") and y2["months"] == 6
    r = x_tax.run({"fxdf": df2, "out": tmp_path})
    assert r["ok"] and (tmp_path / "x_tax_rates.json").exists()


# ---------- časový test ----------

def test_time_test_anniversary_edge():
    assert not x_tax.time_test_ok("2022-05-10", "2025-05-10")    # přesně 3 roky -> nepřesahuje
    assert x_tax.time_test_ok("2022-05-10", "2025-05-11")
    assert not x_tax.time_test_ok("2024-02-29", "2027-02-28")    # výročí 29. 2. -> 28. 2.
    assert x_tax.time_test_ok("2024-02-29", "2027-03-01")


# ---------- FIFO + limit ----------

def _rate20(cur, iso, explicit=None):
    return 1.0 if cur == "CZK" else 20.0


def B(d, q, p, fee=0.0, sym="X"):
    return {"date": d, "symbol": sym, "type": "BUY", "qty": q, "price": p, "currency": "USD", "fee": fee}


def S(d, q, p, fee=0.0, sym="X"):
    return {"date": d, "symbol": sym, "type": "SELL", "qty": q, "price": p, "currency": "USD", "fee": fee}


def test_fifo_multi_lots_partial():
    txs = [B("2021-01-04", 10, 100, 2), B("2023-01-02", 10, 150, 4), S("2025-03-03", 14, 200, 7)]
    parts, warn = x_tax.fifo(txs)
    assert not warn
    assert [(p["buy"], p["qty"]) for p in parts] == [("2021-01-04", 10), ("2023-01-02", 4)]
    assert parts[0]["buy_fee"] == pytest.approx(2) and parts[1]["buy_fee"] == pytest.approx(1.6)
    assert parts[0]["sell_fee"] == pytest.approx(5) and parts[1]["sell_fee"] == pytest.approx(2)
    rep = x_tax.tax_report(txs, 2025, _rate20)
    r1, r2 = rep["rows"]
    assert r1["exempt"] and not r2["exempt"]
    assert r2["income"] == pytest.approx(4 * 200 * 20)
    assert r2["expense"] == pytest.approx((4 * 150 + 1.6) * 20 + 2 * 20)
    # úhrn (konzervativně i osvobozená část) = 14*200*20 = 56 000 < 100k -> nic k dani
    assert rep["s10"]["gross_limit"] == pytest.approx(56000) and not rep["s10"]["over_limit"]
    assert rep["s10"]["r209"] == 0
    # zbylých 6 ks z druhého lotu zůstává pro další prodej
    parts2, _ = x_tax.fifo(txs + [S("2025-04-01", 6, 210)])
    assert parts2[-1]["buy"] == "2023-01-02" and parts2[-1]["qty"] == 6


def test_limit_100k_edge_and_losses():
    # přesně 100 000 Kč -> nepřesahuje -> osvobozeno
    txs = [B("2024-01-02", 50, 90), S("2025-02-03", 50, 100)]          # 50*100*20 = 100 000
    assert not x_tax.tax_report(txs, 2025, _rate20)["s10"]["over_limit"]
    # 100 020 Kč -> zdaní se celý zisk (ne jen přebytek)
    txs = [B("2024-01-02", 50, 90), S("2025-02-03", 50, 100.02)]
    s = x_tax.tax_report(txs, 2025, _rate20)["s10"]
    assert s["over_limit"] and s["r207"] == 100020 and s["r208"] == 90000 and s["r209"] == 10020
    # ztráta z jiného CP se v témže roce započte; čistá ztráta -> výdaje max. do výše příjmů
    txs = [B("2024-01-02", 50, 90), B("2024-01-02", 10, 500, sym="Y"),
           S("2025-02-03", 50, 100.02), S("2025-03-03", 10, 400, sym="Y")]
    s = x_tax.tax_report(txs, 2025, _rate20)["s10"]
    assert s["r207"] == 180020 and s["r208"] == 180020 and s["r209"] == 0 and s["raw_diff"] < 0


def test_limit_exempt_toggle():
    # 90k osvobozených (po testu) + 20k bez testu
    txs = [B("2020-01-02", 45, 50), B("2025-01-02", 10, 90), S("2025-06-02", 45, 100), S("2025-06-03", 10, 100)]
    cons = x_tax.tax_report(txs, 2025, _rate20)["s10"]
    assert cons["over_limit"] and cons["r209"] == (10 * 100 - 10 * 90) * 20
    lib = x_tax.tax_report(txs, 2025, _rate20, count_exempt_in_limit=False)["s10"]
    assert not lib["over_limit"] and lib["r209"] == 0


def test_sell_without_buy_warns():
    _, warn = x_tax.fifo([B("2024-01-02", 1, 10), S("2025-01-02", 3, 10)])
    assert warn and "2 ks" in warn[0]


# ---------- dividendy (Příloha 4) ----------

def test_dividends_p4():
    txs = [{"date": "2025-03-03", "symbol": "KO", "type": "DIV", "qty": 1, "price": 85.0, "currency": "USD",
            "gross": 100.0, "wht": 15.0, "country": "US"},
           {"date": "2025-04-03", "symbol": "T", "type": "DIV", "qty": 1, "price": 70.0, "currency": "USD",
            "gross": 100.0, "wht": 30.0, "country": "US"},                       # bez W-8BEN
           {"date": "2025-05-03", "symbol": "CEZ.PR", "type": "DIV", "qty": 1, "price": 850.0,
            "currency": "CZK", "country": "CZ"}]
    p = x_tax.tax_report(txs, 2025, _rate20)["p4"]
    assert p["r401a"] == 4000 and p["r409"] == 4000 and p["r410"] == 600
    assert p["r412"] == 600                    # 30 % srážka se započte jen do 15 %
    assert p["r413"] == 600 and p["r414"] == 0
    # bez srážky -> doplatek 15 %, ř. 409 zaokrouhlen na stovky dolů
    txs2 = [{"date": "2025-03-03", "symbol": "VUSA", "type": "DIV", "qty": 1, "price": 61.7, "currency": "USD",
             "gross": 61.7, "wht": 0.0, "country": "IE"}]
    p2 = x_tax.tax_report(txs2, 2025, _rate20)["p4"]
    assert p2["r406"] == 1234 and p2["r409"] == 1200 and p2["r410"] == 180 and p2["r411"] == 0 and p2["r414"] == 180


def test_unified_mode_uses_year_of_each_item():
    R = {"years": {"2024": {"rates": {"USD": 23.28}}, "2025": {"rates": {"USD": 21.84}}}}
    f = x_tax.rate_fn(None, R, unified=True)
    rep = x_tax.tax_report([B("2024-06-03", 1, 100), S("2025-02-10", 1, 200)], 2025, f)
    r = rep["rows"][0]
    assert r["income"] == pytest.approx(200 * 21.84) and r["expense"] == pytest.approx(100 * 23.28)
