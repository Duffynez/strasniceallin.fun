"""Testy x_cols_perf (doplňkové metriky výkonnosti a rizika) – bez sítě, na umělých cenách."""
import numpy as np
import pandas as pd
import pytest

from pipeline import x_cols_perf as C


def _df(values, start="2020-01-01", volume=None, freq="B"):
    idx = pd.date_range(start, periods=len(values), freq=freq)
    v = np.asarray(values, dtype=float)
    return pd.DataFrame({"close": v, "adj_close": v,
                         "volume": volume if volume is not None else np.full(len(v), 1000.0)}, index=idx)


def test_round_sig():
    assert C._r(0.0123456789) == 0.012346
    assert C._r(123456.7) == 123460
    assert C._r(float("nan")) is None
    assert C._r(None) is None
    assert C._r(0) == 0.0


def test_ret_since_and_short_history():
    s = pd.Series([100.0, 110, 121], index=pd.to_datetime(["2024-01-01", "2024-06-01", "2025-01-01"]))
    assert C.ret_since(s, pd.Timestamp("2024-06-15")) == pytest.approx(0.1)
    # historie začíná až po startu → None
    assert C.ret_since(s, pd.Timestamp("2023-01-01")) is None


def test_constant_growth_returns_and_czk():
    # 1 % za týden po dobu 6 let (týdenní data stačí)
    n = 52 * 6 + 2
    vals = 100 * 1.01 ** np.arange(n)
    df = _df(vals, start="2019-01-04", freq="W-FRI")
    rate = pd.Series(25.0, index=df.index)
    rate.iloc[-5:] = 27.5          # koruna za poslední měsíc oslabila o 10 %
    c = C.compute(df, rate)
    assert c["ret_2y"] == pytest.approx(1.01 ** 104 - 1, rel=0.02)
    assert c["ret_5y"] == pytest.approx(1.01 ** 261 - 1, rel=0.02)
    assert 1.01 ** 26 - 1 <= c["ret_6m"] <= 1.01 ** 28 - 1   # týdenní body → ±1 týden
    # měsíc v Kč = výnos v měně × 1,1
    r1m = 1.01 ** 5 - 1           # měsíc zpět = 5. týdenní bod
    assert c["ret_1m_czk"] == pytest.approx((1 + r1m) * 1.1 - 1, rel=1e-3)
    assert c["ret_3m_czk"] > c["ret_1m_czk"]
    # stále roste → žádný propad, Calmar se nespočítá, všechny dny nahoru
    assert c["mdd_1y"] == 0
    assert "calmar_3y" not in c
    assert c["up_days_1y"] == 1
    assert c["downvol_1y"] == 0
    assert c["streak"] == n - 1


def test_drawdown_best_worst_updays_calmar():
    # 3,5 roku obchodních dní: růst, pak propad o 20 % a částečné zotavení
    n = int(252 * 3.5)
    vals = np.linspace(100, 200, n)
    vals[-60:-30] = 160.0          # skok dolů o ~20 %
    vals[-30:] = np.linspace(161, 180, 30)
    df = _df(vals)
    c = C.compute(df)
    assert c["worst_1d_1y"] == pytest.approx(160 / vals[-61] - 1, rel=1e-3)
    assert c["mdd_1y"] == pytest.approx(160 / vals[-61] - 1, rel=1e-3)
    assert c["best_1d_1y"] > 0
    assert 0.5 < c["up_days_1y"] < 1
    assert c["downvol_1y"] > 0
    assert c["calmar_3y"] > 0
    assert "ret_1m_czk" not in c     # bez kurzu žádné Kč metriky
    assert c["streak"] == 30          # 160 → 161 je také růst


def test_streak_down_and_flat():
    assert C.streak(pd.Series([5.0, 4, 3, 2])) == -3
    assert C.streak(pd.Series([1.0, 2, 2])) == 0
    assert C.streak(pd.Series([3.0, 1, 2, 3])) == 2
    assert C.streak(pd.Series([1.0])) == 0


def test_relative_to_benchmark():
    idx = pd.date_range("2024-06-03", "2026-12-10", freq="B")
    a = pd.Series(100 * 1.001 ** np.arange(len(idx)), index=idx)
    b = pd.Series(100.0, index=idx)
    df = pd.DataFrame({"close": a, "adj_close": a, "volume": 1.0}, index=idx)
    c = C.compute(df, bench_adj=b)
    assert c["rel_1y"] == pytest.approx(C.ret_since(a, idx[-1] - pd.DateOffset(years=1)), rel=1e-4)
    assert c["rel_ytd"] > 0
    assert c["rel_ytd"] < c["rel_1y"]


def test_volume_value_and_crypto():
    vals = np.full(200, 10.0)
    vol = np.full(200, 500.0)
    vol[-3] = 0                    # nulový objem se ignoruje
    df = _df(vals, volume=vol)
    rate = pd.Series(20.0, index=df.index)
    c = C.compute(df, rate)
    assert c["adv_3m"] == 500
    assert c["adv_3m_val"] == 5000
    assert c["adv_3m_czk"] == 100000
    cc = C.compute(df, rate, volume_is_value=True)
    assert "adv_3m" not in cc
    assert cc["adv_3m_val"] == 500
    assert cc["adv_3m_czk"] == 10000


def test_short_history_is_robust():
    c = C.compute(_df([10.0, 11.0]))
    assert c["streak"] == 1
    assert "ret_6m" not in c and "mdd_1y" not in c


def test_run_fills_row_c(monkeypatch):
    vals = 100 * 1.0005 ** np.arange(800)
    df = _df(vals, start="2023-12-01")
    monkeypatch.setattr(C.prices, "load", lambda s: None if s == "MISSING" else df)
    fxdf = pd.DataFrame({"USD": 23.0}, index=df.index)
    rows = [{"symbol": "AAA", "currency": "USD", "type": "EQUITY", "c": {"other": 1}},
            {"symbol": "MISSING", "currency": "USD"},
            {"symbol": "BTC", "currency": "USD", "type": "CRYPTOCURRENCY"}]
    r = C.run({"rows": rows, "fxdf": fxdf, "benchmark": "BENCH", "meta": {}})
    assert r["ok"] and r["n"] == 2
    assert rows[0]["c"]["other"] == 1 and "ret_2y" in rows[0]["c"] and "adv_3m_czk" in rows[0]["c"]
    assert "c" not in rows[1]
    assert "adv_3m" not in rows[2]["c"]
