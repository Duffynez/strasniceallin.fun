"""Pákové varianty, indexy/futures/kurzy/krypto a GBp v pipeline – offline se syntetickými daty."""
import json

import numpy as np
import pandas as pd
import pytest

from pipeline import alerts, build, fx, metrics, prices, quotes
from pipeline.util import load_config


def _df(n=400, drift=0.0005, vol=0.02, seed=1, start=100.0, end=None):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(end=end or pd.Timestamp.today().normalize(), periods=n, name="date")
    c = start * np.exp(np.cumsum(rng.normal(drift, vol, n)))
    return pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "adj_close": c,
                         "volume": 0, "dividend": 0.0, "split": 0.0}, index=idx)


def _lev(und: pd.DataFrame, L: float, fee_daily: float = 0.0, start=50.0) -> pd.DataFrame:
    """Ideální denně rebalancovaný pákový produkt na podklad (volitelně s denním poplatkem)."""
    r = und["adj_close"].pct_change().fillna(0)
    c = start * np.cumprod(1 + L * r - fee_daily)
    c.iloc[0] = start
    df = und.copy()
    for k in ("open", "high", "low", "close", "adj_close"):
        df[k] = c
    return df


# ------------------------------------------------------------------ měna / typ ze symbolu
def test_guess_currency_and_type():
    g = fx.guess_currency
    assert g("EURUSD=X") == "USD" and g("EURCZK=X") == "CZK" and g("CZK=X") == "CZK"
    assert g("^GSPC") == "USD" and g("^ICESEMI") == "USD" and g("^N100") == "EUR"
    assert g("ES=F") == "USD" and g("BTC-USD") == "USD" and g("SXR8.DE") == "EUR"
    assert g("NVD3.L") is None and g("BA.L") is None          # Londýn jen z Yahoo meta
    assert g("NVDA") == "USD" and g("MC.PA") == "EUR"
    t = prices.guess_type
    assert (t("^GSPC"), t("ES=F"), t("CZK=X"), t("BTC-USD"), t("NVDA")) == \
           ("INDEX", "FUTURE", "CURRENCY", "CRYPTOCURRENCY", None)


def test_with_guesses_keeps_yahoo_meta():
    meta = {"NVD3.L": {"currency": "GBp", "quote_type": "etf"}, "EURUSD=X": {}}
    m = prices.with_guesses(meta, ["NVD3.L", "EURUSD=X", "^N100", "3LNF.L"])
    assert m["NVD3.L"]["currency"] == "GBp" and m["NVD3.L"]["quote_type"] == "ETF"
    assert "currency_guess" not in m["NVD3.L"]
    assert m["EURUSD=X"] == {"currency": "USD", "currency_guess": True, "quote_type": "CURRENCY"}
    assert m["^N100"]["currency"] == "EUR" and m["^N100"]["quote_type"] == "INDEX"
    assert "currency" not in m["3LNF.L"]
    assert meta["EURUSD=X"] == {}                                # originál se nemění


def test_gbp_pence_to_czk():
    fxdf = pd.DataFrame({"GBP": [30.0], "USD": [21.0]}, index=pd.DatetimeIndex(["2026-12-01"]))
    idx = pd.DatetimeIndex(["2026-12-02"])
    assert fx.series_czk(fxdf, "GBp", idx).iloc[0] == pytest.approx(0.30)   # 1 penny = 0,30 Kč
    assert fx.series_czk(fxdf, "GBP", idx).iloc[0] == pytest.approx(30.0)
    assert fx.series_czk(fxdf, "USD", idx).iloc[0] == pytest.approx(21.0)


def test_fix_pence_glitches():
    df = _df(60, vol=0.01, start=1500)
    bad = df.copy()
    for c in ("open", "high", "low", "close", "adj_close"):
        bad.iloc[20:23, bad.columns.get_loc(c)] /= 100     # 3 dny v librách místo pencí
        bad.iloc[-1, bad.columns.get_loc(c)] /= 100         # i poslední den
    fixed = prices.fix_pence(bad)
    assert np.allclose(fixed["close"], df["close"]) and np.allclose(fixed["adj_close"], df["adj_close"])
    assert prices.fix_pence(df).equals(df)                  # bez skoků beze změny


# ------------------------------------------------------------------ metriky pro „ne-akcie“
@pytest.mark.parametrize("sym", ["EURUSD=X", "^ICESEMI", "ES=F", "BTC-USD"])
def test_metrics_non_equity(sym):
    df = _df(300, vol=0.005, start=1.05 if "=X" in sym else 5000)
    m = metrics.compute(df)
    assert m["div_ttm"] == 0 and m["div_yield_ttm"] is None
    assert m["vol_1y"] > 0 and m["ret_1y"] is not None


# ------------------------------------------------------------------ decay
def test_leverage_decay_ideal_and_fee():
    und = _df(400, drift=0.0, vol=0.03, seed=3)
    d = metrics.leverage_decay(_lev(und, 3)["adj_close"], und["adj_close"], 3)
    assert d["tracking"] == pytest.approx(0, abs=1e-9)          # ideální produkt = denní páka
    assert d["daily_lev"] == pytest.approx(d["realised"])
    assert d["naive"] == pytest.approx(3 * d["underlying_ret"])
    assert d["vol_drag"] == pytest.approx(d["daily_lev"] - d["naive"])
    assert d["lev_realised"] == pytest.approx(3, abs=0.6) and d["days"] >= 360
    # poplatek 1 %/rok → tracking záporný
    d2 = metrics.leverage_decay(_lev(und, 3, 0.01 / 252)["adj_close"], und["adj_close"], 3)
    assert d2["tracking"] < -0.005
    # short −1
    d3 = metrics.leverage_decay(_lev(und, -1)["adj_close"], und["adj_close"], -1)
    assert d3["tracking"] == pytest.approx(0, abs=1e-9) and d3["lev_realised"] < 0


def test_leverage_decay_short_history():
    und = _df(400)
    var = _lev(und, 2).iloc[-30:]                               # nový produkt, 30 dní
    assert metrics.leverage_decay(var["adj_close"], und["adj_close"], 2) is None
    var = _lev(und, 2).iloc[-120:]
    d = metrics.leverage_decay(var["adj_close"], und["adj_close"], 2)
    assert d and 150 < d["days"] < 200


# ------------------------------------------------------------------ vazby a x_variants
def _rows():
    mk = lambda s, cur, typ, **kw: {"symbol": s, "name": f"{s} name", "currency": cur, "type": typ,
                                     "m": {"price": 1.0, "chg_1d": 0.01, "ret_1y": 0.1, "mdd": -0.3}, **kw}
    return [mk("NVDU", "USD", "ETF"), mk("NVDA", "USD", "EQUITY"), mk("NVD3.L", "GBp", "ETF"),
            mk("SPY", "USD", "ETF"), mk("UPRO", "USD", "ETF"), mk("SP5Y.L", "USD", "ETF"),
            mk("MSF3.L", "USD", "ETF")]


TICK = [{"symbol": "NVDU", "variant_of": "NVDA", "leverage": 2}, {"symbol": "NVDA"},
        {"symbol": "NVD3.L", "variant_of": "NVDA", "leverage": 3}, {"symbol": "SPY"},
        {"symbol": "UPRO", "tracks": "SPY", "leverage": 3}, {"symbol": "SP5Y.L", "tracks": "SPY", "leverage": 5},
        {"symbol": "MSF3.L", "variant_of": "MSFT", "leverage": 3, "underlying_name": "Microsoft"}]


def test_link_variants():
    rows = _rows()
    build.link_variants(rows, TICK)
    by = {r["symbol"]: r for r in rows}
    assert [v["symbol"] for v in by["NVDA"]["variants"]] == ["NVD3.L", "NVDU"]
    assert by["NVDA"]["variants"][0] == {"symbol": "NVD3.L", "leverage": 3, "name": "NVD3.L name"}
    assert [v["symbol"] for v in by["SPY"]["tracked_by"]] == ["SP5Y.L", "UPRO"]
    assert by["NVDU"]["variant_of"] == "NVDA" and by["NVDU"]["leverage"] == 2
    assert by["NVDU"]["underlying_name"] == "NVDA name"
    assert by["UPRO"]["tracks"] == "SPY" and "variants" not in by["UPRO"]
    assert by["MSF3.L"]["underlying_name"] == "Microsoft"      # podklad mimo watchlist, jméno z YAML


def test_build_variants():
    und = _df(400, vol=0.03, seed=5)
    spy = _df(400, vol=0.01, seed=6)
    data = {"NVDA": und, "NVDU": _lev(und, 2), "NVD3.L": _lev(und, 3, 0.02 / 252, start=2000),
            "SPY": spy, "UPRO": _lev(spy, 3), "SP5Y.L": _lev(spy, 5).iloc[-20:],
            "MSFT": _df(400, seed=7), "MSF3.L": _lev(_df(400, seed=7), 3)}
    rows = _rows()
    build.link_variants(rows, TICK)
    xv = build.build_variants(rows, load=data.get, stamp="2026-12-14T00:00:00+00:00")
    json.dumps(xv)
    u = xv["underlyings"]
    assert set(u) == {"NVDA", "SPY", "MSFT"}
    nv = u["NVDA"]
    assert nv["m"]["currency"] == "USD" and set(nv["m"]) >= {"price", "chg_1d", "ret_1m", "ret_ytd",
                                                              "ret_1y", "vol_1y", "mdd"}
    v3 = nv["variants"][0]
    assert v3["symbol"] == "NVD3.L" and v3["kind"] == "variant" and v3["m"]["currency"] == "GBp"
    assert v3["decay"]["fx_mismatch"] is True and v3["decay"]["tracking"] < 0
    assert nv["variants"][1]["decay"]["tracking"] == pytest.approx(0, abs=1e-9)
    sp = {v["symbol"]: v for v in u["SPY"]["variants"]}
    assert sp["UPRO"]["kind"] == "tracks" and sp["SP5Y.L"]["decay"] is None   # krátká historie
    assert u["MSFT"]["in_watchlist"] is False and u["MSFT"]["m"]["vol_1y"] > 0  # dopočteno z cen


# ------------------------------------------------------------------ alerty
def test_alerts_skip_variants():
    t = [{"symbol": "NVDA", "m": {"price": 100, "chg_1d": -0.12}},
         {"symbol": "NVD3.L", "variant_of": "NVDA", "m": {"price": 10, "chg_1d": -0.36},
          "targets": {"buy_below": 11}},
         {"symbol": "UPRO", "tracks": "SPY", "m": {"price": 50, "chg_1d": -0.15}}]
    a = alerts.evaluate([{"type": "move", "pct": 10}, {"type": "targets", "near_pct": 0}], t)
    assert any(k.startswith("move:NVDA") for k in a) and any(k.startswith("move:UPRO") for k in a)
    assert not any(k.startswith("move:NVD3.L") for k in a)
    assert "price_below:NVD3.L:11" in a                         # cíl u varianty platí dál
    a = alerts.evaluate([{"type": "move", "pct": 10, "include_variants": True}], t)
    assert any(k.startswith("move:NVD3.L") for k in a)
    a = alerts.evaluate([{"type": "move", "symbol": "NVD3.L", "pct": 10}], t)
    assert "move:NVD3.L:10:down" in a and not any(k.startswith("move:NVDA") for k in a)


# ------------------------------------------------------------------ quotes
def test_quotes_include_variants():
    cfg = load_config()
    syms = quotes.symbols(cfg)
    assert len(syms) == len(set(syms))
    assert all(t["symbol"] in syms for t in cfg["tickers"])
    assert quotes.symbols({"tickers": [{"symbol": "A"}, {"symbol": "A"}, {"symbol": "B", "variant_of": "A"}]}) == ["A", "B"]


# ------------------------------------------------------------------ celý build offline
def test_build_main_offline(tmp_path, monkeypatch):
    pdir, out = tmp_path / "prices", tmp_path / "out"
    pdir.mkdir()
    und, spy = _df(400, vol=0.03, seed=11), _df(400, vol=0.01, seed=12)
    data = {"NVDA": und, "NVD3.L": _lev(und, 3, start=1500), "SPY": spy, "UPRO": _lev(spy, 3),
            "^ICESEMI": _df(400, seed=13, start=5000), "EURUSD=X": _df(400, vol=0.004, start=1.1),
            "CZK=X": _df(400, vol=0.004, start=21), "ES=F": _df(400, seed=14, start=6000),
            "BTC-USD": _df(400, vol=0.04, start=90000), "3LNF.L": _df(400, seed=15)}
    tick = [{"symbol": s, "group": "G"} for s in data]
    tick[1].update(variant_of="NVDA", leverage=3)
    tick[3].update(tracks="SPY", leverage=3)
    cfg = {"settings": {"benchmark": "SPY", "history_years": 2, "news_per_ticker": 0},
           "tickers": tick, "macro": []}
    # meta: Yahoo vrátil jen něco (zbytek se odhadne ze symbolu)
    meta = {"NVDA": {"currency": "USD", "quote_type": "EQUITY", "name": "NVIDIA"},
            "NVD3.L": {"currency": "GBp", "quote_type": "ETF"}, "SPY": {"currency": "USD", "quote_type": "ETF"},
            "UPRO": {"currency": "USD", "quote_type": "ETF"}}
    fxdf = pd.DataFrame({"USD": 21.0, "EUR": 24.5, "GBP": 28.0},
                        index=pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=800))
    monkeypatch.setattr(prices, "PRICES", pdir)
    for s, df in data.items():
        prices._save(s, df)
    monkeypatch.setattr(prices, "update", lambda syms, years=10: {s: {"ok": s in data, "src": "yahoo", "warn": []}
                                                                  for s in syms})
    monkeypatch.setattr(prices, "update_meta", lambda syms: {k: dict(v) for k, v in meta.items()})
    monkeypatch.setattr(fx, "update", lambda since_year: fxdf)
    monkeypatch.setattr(build, "load_config", lambda: cfg)
    monkeypatch.setattr(build, "OUT", out)
    monkeypatch.setattr(build, "EXTENSIONS", [])
    assert build.main(["--fast", "--no-alerts"]) == 0
    summ = json.loads((out / "summary.json").read_text(encoding="utf-8"))
    by = {r["symbol"]: r for r in summ["tickers"]}
    assert set(by) == set(data)
    assert by["NVDA"]["variants"] == [{"symbol": "NVD3.L", "leverage": 3, "name": "NVD3.L"}]
    assert by["SPY"]["tracked_by"][0]["symbol"] == "UPRO"
    assert by["NVD3.L"]["variant_of"] == "NVDA" and by["NVD3.L"]["underlying_name"] == "NVIDIA"
    types = {s: by[s]["type"] for s in by}
    assert types["^ICESEMI"] == "INDEX" and types["ES=F"] == "FUTURE" and types["EURUSD=X"] == "CURRENCY"
    assert types["BTC-USD"] == "CRYPTOCURRENCY" and types["NVD3.L"] == "ETF"
    # GBp: pence × 0,01 × GBP
    p = by["NVD3.L"]["m"]
    assert p["price_czk"] == pytest.approx(p["price"] * 0.01 * 28.0, rel=1e-4)
    # kurzy: měna kotované strany
    assert by["CZK=X"]["currency"] == "CZK" and by["CZK=X"]["m"]["price_czk"] == pytest.approx(by["CZK=X"]["m"]["price"], rel=1e-4)
    assert by["EURUSD=X"]["currency"] == "USD" and by["EURUSD=X"]["currency_guess"] is True
    # Londýn bez meta: žádný (špatný) přepočet do CZK
    assert by["3LNF.L"]["currency"] is None and "price_czk" not in by["3LNF.L"]["m"]
    assert summ["sources"]["variants"]["ok"] and summ["sources"]["variants"]["underlyings"] == 2
    det = json.loads((out / "t" / "NVD3.L.json").read_text(encoding="utf-8"))
    assert det["variant_of"] == "NVDA" and det["leverage"] == 3 and det["ohlcv"]["t"]
    assert not any(k.startswith("_") for k in det)
    assert json.loads((out / "t" / "NVDA.json").read_text(encoding="utf-8"))["variants"][0]["symbol"] == "NVD3.L"
    assert (out / "t" / "_ICESEMI.json").exists() and (out / "t" / "EURUSD_X.json").exists()
    xv = json.loads((out / "x_variants.json").read_text(encoding="utf-8"))
    d = xv["underlyings"]["NVDA"]["variants"][0]["decay"]
    assert d["tracking"] == pytest.approx(0, abs=1e-4) and d["fx_mismatch"] is True
