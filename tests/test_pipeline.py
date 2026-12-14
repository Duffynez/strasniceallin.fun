"""Rychlé offline testy (běží v Actions před stažením dat)."""
import shutil

import numpy as np
import pandas as pd
import pytest
import yaml

from pipeline import alerts, events, fx, metrics, watchlist_edit
from pipeline.util import CONFIG, load_config, safe_name


def _df(n=800, drift=0.0004, seed=1):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=n)
    c = 100 * np.exp(np.cumsum(rng.normal(drift, 0.01, n)))
    return pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "adj_close": c,
                         "volume": 1000, "dividend": 0.0, "split": 0.0}, index=idx)


def test_config_valid():
    cfg = load_config()
    assert cfg["tickers"], "watchlist je prázdný"
    syms = [t["symbol"] for t in cfg["tickers"]]
    assert len(syms) == len(set(syms))
    yaml.safe_load((CONFIG / "alerts.yml").read_text(encoding="utf-8"))


def test_metrics_basic():
    df = _df()
    m = metrics.compute(df, df["adj_close"])
    assert m["price"] == pytest.approx(df["close"].iloc[-1])
    assert -1 < m["mdd"] <= 0 and m["dd_from_ath"] <= 0
    assert 0 <= m["pos_52w"] <= 1
    assert m["beta_3y"] == pytest.approx(1.0, abs=1e-6)   # sám se sebou
    assert 0 <= m["rsi14"] <= 100
    assert len(m["spark"]) > 40


def test_cagr_exact():
    idx = pd.date_range("2016-01-01", "2026-01-01", freq="D")
    s = pd.Series(np.exp(np.log(1.1) * (idx - idx[0]).days / 365.25), index=idx)
    assert metrics._cagr(s, 5) == pytest.approx(0.10, abs=2e-3)


def test_cnb_parse_amounts():
    txt = "Datum|1 EUR|100 JPY|1 USD\n02.01.2026|24,170|13,141|20,611\nDatum|1 EUR|1 USD\n05.01.2026|24,195|20,742\n"
    df = fx.parse_year(txt)
    assert df.loc["2026-01-02", "JPY"] == pytest.approx(0.13141)
    assert df.loc["2026-01-05", "USD"] == pytest.approx(20.742)
    idx = pd.DatetimeIndex(["2026-01-03", "2026-01-04"])  # víkend -> páteční kurz
    assert list(fx.series_czk(df, "USD", idx)) == pytest.approx([20.611, 20.611])
    assert fx.to_czk_factor("GBp") == ("GBP", 0.01)


def test_alerts_edge_trigger():
    rules = [{"type": "move", "pct": 5}, {"type": "price_below", "symbol": "X", "value": 10}]
    t = [{"symbol": "X", "m": {"price": 9, "chg_1d": -0.06}}]
    a = alerts.evaluate(rules, t)
    assert len(a) == 2 and any(k.endswith(":down") for k in a)
    assert alerts.evaluate(rules, [{"symbol": "X", "m": {"price": 11, "chg_1d": 0.01}}]) == {}


def test_ics_valid():
    ics = events.to_ics({"AAPL": {"earnings": "2027-01-28", "eps_est": 2.9}}, {"AAPL": "Apple " * 30}, "2026-12-10T10:00:00+00:00")
    assert ics.startswith("BEGIN:VCALENDAR\r\n") and ics.endswith("END:VCALENDAR\r\n")
    assert all(len(l.encode()) <= 75 for l in ics.split("\r\n"))
    assert "UID:AAPL-earnings-2027Q1@invest-dashboard" in ics


def test_watchlist_edit(tmp_path, monkeypatch):
    p = tmp_path / "watchlist.yml"
    shutil.copy(CONFIG / "watchlist.yml", p)
    monkeypatch.setattr(watchlist_edit, "PATH", p)
    assert "přidán" in watchlist_edit.add("SAP.DE", "Evropa", "SAP", 5)
    cfg = yaml.safe_load(p.read_text(encoding="utf-8"))
    assert cfg["tickers"][-1]["symbol"] == "SAP.DE" and cfg["macro"]
    assert "už" in watchlist_edit.add("SAP.DE")
    assert "odebrán" in watchlist_edit.remove("SAP.DE")
    assert "odebrán" in watchlist_edit.remove("NVDA")
    syms = [t["symbol"] for t in yaml.safe_load(p.read_text(encoding="utf-8"))["tickers"]]
    assert "NVDA" not in syms and "SAP.DE" not in syms and "AAPL" in syms
    body = "### Akce\n\npřidat\n\n### Symbol (formát Yahoo)\n\nvwce.de\n\n### Skupina\n\n_No response_\n"
    assert watchlist_edit.parse_issue(body) == {"action": "přidat", "symbol": "vwce.de"}
    assert not watchlist_edit.SYM_RE.match("AAPL; rm -rf /")


def test_safe_name():
    assert safe_name("^GSPC") == "_GSPC" and safe_name("EURCZK=X") == "EURCZK_X" and safe_name("CEZ.PR") == "CEZ.PR"
