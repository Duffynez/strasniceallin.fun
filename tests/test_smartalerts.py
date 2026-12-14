"""Chytrá upozornění: move_sigma (pohyb vůči volatilitě), risk_zone (teploměr) a dividend_change – bez sítě."""
import numpy as np
import pandas as pd

from pipeline import alerts, metrics, x_risk, x_smartalerts as xs


# ---------------- move_sigma ----------------
def _t(sym, chg, vol, price=100.0, cur="USD", price_czk=None):
    m = {"price": price, "chg_1d": chg, "vol_60d": vol}
    if price_czk:
        m["price_czk"] = price_czk
    return {"symbol": sym, "currency": cur, "m": m}


def test_move_sigma_btc_quiet_ko_loud():
    rule = [{"type": "move_sigma", "sigma": 2.5, "min_pct": 3}]
    btc = _t("BTC-USD", 0.06, 0.035)          # 6 % při běžných 3,5 % = 1,7σ -> nic
    ko = _t("KO", -0.031, 0.011, price=61.2, price_czk=61.2 * 21)   # −3,1 % při 1,1 % = 2,8σ
    a = alerts.evaluate(rule, [btc, ko])
    assert list(a) == ["move_sigma:KO:2.5:down"]
    txt = a["move_sigma:KO:2.5:down"]
    assert txt.startswith("KO dnes −3,1 % (2,8× typický denní pohyb ±1,1 %) → 61,20 USD")
    assert "2,8×" in txt and "±1,1 %" in txt and "Kč/ks" in txt
    # CZK pohyb na kus: 61,2*21 * (−0,031/0,969) ≈ −41,12 Kč
    assert "−41,12 Kč/ks" in txt


def test_move_sigma_min_pct_and_missing_vol():
    rule = [{"type": "move_sigma", "sigma": 2, "min_pct": 3}]
    # 2,5 % je 5σ u velmi klidného titulu, ale pod min_pct -> nic
    assert alerts.evaluate(rule, [_t("X", 0.025, 0.005)]) == {}
    assert alerts.evaluate(rule, [_t("X", 0.08, None)]) == {}
    a = alerts.evaluate(rule, [_t("CEZ.PR", 0.04, 0.01, price=1000, cur="CZK")])
    assert list(a) == ["move_sigma:CEZ.PR:2:up"] and "+38,46 Kč/ks" in a["move_sigma:CEZ.PR:2:up"]


def test_old_move_rule_unchanged():
    t = [{"symbol": "X", "m": {"price": 11, "chg_1d": 0.06, "vol_60d": 0.05}}]
    assert list(alerts.evaluate([{"type": "move", "pct": 5}], t)) == ["move:X:5:up"]


def test_metrics_vol_60d_excludes_today():
    idx = pd.bdate_range("2025-01-01", periods=300)
    rng = np.random.default_rng(1)
    r = rng.normal(0, 0.01, len(idx))
    r[-1] = 0.05                                     # dnešní šok
    close = pd.Series(100 * np.cumprod(1 + r), index=idx)
    df = pd.DataFrame({"open": close, "high": close, "low": close, "close": close, "adj_close": close,
                       "volume": 1, "dividend": 0.0, "split": 0.0}, index=idx)
    m = metrics.compute(df)
    assert 0.007 < m["vol_60d"] < 0.013
    assert abs(m["vol_60d"] - pd.Series(r[-61:-1]).std()) < 1e-9
    assert m["chg_1d_sigma"] > 3.5


# ---------------- risk_zone ----------------
def test_risk_zone():
    stres = {"score": 95, "zone": "stres", "n": 5}
    napeti = {"score": 80, "zone": "napětí", "n": 5}
    assert list(x_risk.risk_alert(stres, {"type": "risk_zone"})) == ["risk_zone:stres"]
    assert x_risk.risk_alert(napeti, {"type": "risk_zone"}) == {}
    assert list(x_risk.risk_alert(napeti, {"type": "risk_zone", "zone": "napětí"})) == ["risk_zone:napětí"]
    # stres je nad prahem napětí -> stejný klíč (žádné nové pípnutí při eskalaci v rámci cooldownu)
    assert list(x_risk.risk_alert(stres, {"zone": "napětí"})) == ["risk_zone:napětí"]
    assert x_risk.risk_alert(stres, None) == {}
    assert x_risk.risk_alert({"score": None, "zone": None}, {"zone": "stres"}) == {}
    assert x_risk.risk_alert(stres, {"zone": "panika"}) == {}
    assert "95/100" in x_risk.risk_alert(stres, {"type": "risk_zone"})["risk_zone:stres"]


def test_risk_zone_rule_empty_dict_defaults_to_stres():
    # prázdné pravidlo = výchozí práh stres
    assert list(x_risk.risk_alert({"score": 95, "zone": "stres"}, {"type": "risk_zone"})) == ["risk_zone:stres"]


# ---------------- dividend_change ----------------
def _q(amounts, start="2023-02-10"):
    """Čtvrtletní výplaty (každé 3 měsíce)."""
    idx = pd.date_range(start, periods=len(amounts), freq="3MS") + pd.Timedelta(days=9)
    return pd.Series(amounts, index=idx, dtype=float)


def test_dividend_raise_and_cut():
    d = _q([0.46] * 8 + [0.485])
    last = d.index[-1]
    a = xs.dividend_change(d, today=last + pd.Timedelta(days=3), symbol="KO", currency="USD")
    k = f"dividend_change:KO:raise:{last:%Y-%m-%d}"
    assert list(a) == [k] and "0,46 → 0,485 USD" in a[k] and "+5,4 %" in a[k]
    d2 = _q([0.5] * 8 + [0.25])
    a = xs.dividend_change(d2, today=d2.index[-1], symbol="X")
    assert list(a)[0].startswith("dividend_change:X:cut:") and "−50,0 %" in list(a.values())[0]
    # beze změny nebo pod min_pct -> nic; staré (> days) -> nic
    assert xs.dividend_change(_q([0.5] * 9), today=_q([0.5] * 9).index[-1], symbol="X") == {}
    assert xs.dividend_change(_q([0.5] * 8 + [0.503]), today=d.index[-1], symbol="X") == {}
    assert xs.dividend_change(d, today=last + pd.Timedelta(days=40), symbol="KO") == {}


def test_dividend_special_extra_payment():
    d = _q([0.5] * 8)
    sp = pd.Series([3.0], index=[d.index[-1] + pd.Timedelta(days=14)])
    d = pd.concat([d, sp]).sort_index()
    a = xs.dividend_change(d, today=sp.index[0] + pd.Timedelta(days=1), symbol="X", currency="USD")
    assert list(a) == [f"dividend_change:X:special:{sp.index[0]:%Y-%m-%d}"]
    assert "mimořádná" in list(a.values())[0] and "běžná je 0,50 USD" in list(a.values())[0]
    # další běžná výplata se srovná s běžnou, ne s mimořádnou -> žádné „snížení“
    nxt = pd.Series([0.5], index=[d.index[-2] + pd.Timedelta(days=91)])
    d2 = pd.concat([d, nxt]).sort_index()
    assert xs.dividend_change(d2, today=nxt.index[0], symbol="X") == {}


def test_dividend_omitted():
    d = _q([0.5] * 9)
    last = d.index[-1]
    assert xs.dividend_change(d, today=last + pd.Timedelta(days=100), symbol="X") == {}   # v toleranci
    a = xs.dividend_change(d, today=last + pd.Timedelta(days=125), symbol="X")
    assert list(a) == [f"dividend_change:X:omitted:{last:%Y-%m-%d}"] and "nepřišla" in list(a.values())[0]
    # známé budoucí ex-date z kalendáře = nevynecháno
    nx = (last + pd.Timedelta(days=130)).strftime("%Y-%m-%d")
    assert xs.dividend_change(d, today=last + pd.Timedelta(days=125), symbol="X", next_ex=nx) == {}
    # po dlouhé době (dávno zrušená dividenda) už neotravuje
    assert xs.dividend_change(d, today=last + pd.Timedelta(days=400), symbol="X") == {}


def test_dividend_annual_and_semiannual():
    # roční plátce (ČEZ): srovnání s loňskem, mimořádná výplata v listopadu se rozpozná
    d = pd.Series([40, 47, 51, 52], index=pd.to_datetime(["2019-06-20", "2020-06-22", "2021-06-21", "2022-06-20"]),
                  dtype=float)
    sp = pd.concat([d, pd.Series([30.0], index=[pd.Timestamp("2022-11-29")])])
    a = xs.dividend_change(sp, today="2022-12-01", symbol="CEZ.PR", currency="CZK")
    assert list(a) == ["dividend_change:CEZ.PR:special:2022-11-29"]
    nxt = pd.concat([sp, pd.Series([60.0], index=[pd.Timestamp("2023-06-21")])])
    a = xs.dividend_change(nxt, today="2023-06-25", symbol="CEZ.PR", currency="CZK")
    assert list(a) == ["dividend_change:CEZ.PR:raise:2023-06-21"] and "52,00 → 60,00 CZK" in a[
        "dividend_change:CEZ.PR:raise:2023-06-21"]
    # pololetní (interim menší než final): srovnává se stejné období loni, ne interim s final
    idx = pd.to_datetime(["2022-03-10", "2022-09-10", "2023-03-10", "2023-09-10", "2024-03-10", "2024-09-10"])
    semi = pd.Series([1.0, 0.5, 1.0, 0.5, 1.0, 0.5], index=idx)
    assert xs.dividend_change(semi, today="2024-09-12", symbol="X") == {}


def test_run_uses_rule_and_skips_etf(monkeypatch, tmp_path):
    import pipeline.alerts as al
    from pipeline import prices
    monkeypatch.setattr(al, "load_rules", lambda: [{"type": "dividend_change", "days": 30}])
    d = _q([0.46] * 8 + [0.485])
    df = pd.DataFrame({"dividend": d})
    monkeypatch.setattr(prices, "load", lambda s: df)
    ctx = {"rows": [{"symbol": "KO", "currency": "USD"}, {"symbol": "VWCE.DE", "type": "ETF"}],
           "now": (d.index[-1] + pd.Timedelta(days=2)).isoformat(), "alerts": {}}
    r = xs.run(ctx)
    assert r["ok"] and r["n"] == 1 and list(ctx["alerts"])[0].startswith("dividend_change:KO:raise")
    monkeypatch.setattr(al, "load_rules", lambda: [])
    ctx["alerts"] = {}
    assert xs.run(ctx)["n"] == 0 and ctx["alerts"] == {}
