"""Rychlé offline testy (běží v Actions před stažením dat)."""
import shutil

import numpy as np
import pandas as pd
import pytest
import yaml

from pipeline import alerts, events, fx, metrics, watchlist_edit
from pipeline import util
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


def test_watchlist_groups():
    """Skupiny: indexy zvlášť, varianty u firmy, žádná skupina s jediným tickerem, odkazy míří na existující symbol."""
    tick = load_config()["tickers"]
    by = {t["symbol"]: t for t in tick}
    assert all(t.get("group") for t in tick)
    for s in ("^GSPC", "^N100", "^ICESEMI", "^DJI", "^IXIC", "^NDX", "^RUT", "^VIX",
              "^STOXX50E", "^GDAXI", "^FTSE", "^N225", "^HSI"):
        assert by[s]["group"] == "Indexy" and by[s].get("name"), s
    assert all(t["group"] == "Indexy" for t in tick if t["symbol"].startswith("^"))
    # ve skupině Indexy je index, ETF zastupující index (index_name), nebo produkt na některý z nich
    idx = {t["symbol"] for t in tick if t["symbol"].startswith("^") or t.get("index_name")}
    assert all(t["symbol"] in idx or t.get("variant_of") in idx for t in tick if t["group"] == "Indexy")
    assert all(t.get("note") for t in tick if t["symbol"] in idx)
    names = [t.get("index_name") or t["name"] for t in tick if t["symbol"] in idx]
    assert len(names) == len(set(names))
    for t in tick:
        for k in ("variant_of", "tracks"):
            if t.get(k):
                assert t[k] in by and t[k] != t["symbol"], (t["symbol"], k)
        if t.get("variant_of"):
            assert t["group"] == by[t["variant_of"]]["group"], t["symbol"]
    counts = {}
    for t in tick:
        counts[t["group"]] = counts.get(t["group"], 0) + 1
    assert min(counts.values()) >= 2, counts
    assert 5 <= len(counts) <= 10
    assert not {"Další", "Leverege NYSE", "Europe", "LEV", "Firmy", "Money", "S and P", "My List"} & set(counts)
    assert b"\r\n" in (CONFIG / "watchlist.yml").read_bytes()


def test_load_config_default_group(tmp_path, monkeypatch):
    (tmp_path / "watchlist.yml").write_text(
        "tickers:\n  - AAPL\n  - {symbol: '^dji'}\n  - {symbol: x, group: '  '}\n  - {symbol: AAPL, group: Dup}\n"
        "  - {symbol: Y, variant_of: nope}\n  - {name: bez symbolu}\n", encoding="utf-8")
    monkeypatch.setattr(util, "CONFIG", tmp_path)
    tick = util.load_config()["tickers"]
    assert [(t["symbol"], t["group"]) for t in tick] == [("AAPL", "Ostatní"), ("^DJI", "Indexy"),
                                                       ("X", "Ostatní"), ("Y", "Ostatní")]
    assert tick[-1]["variant_of"] == "NOPE"  # jen varování v logu, build nespadne
    assert util.default_group("^GSPC") == "Indexy" and util.default_group("FOO", "INDEX") == "Indexy"


def test_watchlist_edit_auto_group(tmp_path, monkeypatch):
    p = tmp_path / "watchlist.yml"
    shutil.copy(CONFIG / "watchlist.yml", p)
    monkeypatch.setattr(watchlist_edit, "PATH", p)
    assert "Indexy" in watchlist_edit.add("^OMX", None, "OMX Stockholm 30")
    assert "Ostatní" in watchlist_edit.add("KO")
    assert "Polovodiče a AI" in watchlist_edit.add("ASML", "polovodiče a ai")  # převezme zápis existující skupiny
    raw = p.read_bytes()
    assert b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b"")  # CRLF zůstane
    tick = yaml.safe_load(raw.decode("utf-8"))["tickers"]
    syms = [t["symbol"] for t in tick]
    by = {t["symbol"]: t for t in tick}
    # nový ticker jde hned za poslední titul své skupiny
    last_in_group = lambda s: [x for x in syms if by[x].get("group") == by[s]["group"]][-1] == s and by[syms[syms.index(s) - 1]]["group"] == by[s]["group"]
    assert by["^OMX"]["group"] == "Indexy" and last_in_group("^OMX")
    assert by["ASML"]["group"] == "Polovodiče a AI" and last_in_group("ASML")
    assert by["KO"]["group"] == "Ostatní" and syms[-1] == "KO" and b"# === Ostatn" in raw
    assert "odebrán" in watchlist_edit.remove("ASML")
    assert "ASML" not in [t["symbol"] for t in yaml.safe_load(p.read_text(encoding="utf-8"))["tickers"]]
    body = "### Akce\n\npřidat\n\n### Co přidat / odebrat\n\nko\n\n### Skupina (nepovinné)\n\nautomaticky\n"
    assert watchlist_edit.parse_issue(body) == {"action": "přidat", "query": "ko"}


def test_safe_name():
    assert safe_name("^GSPC") == "_GSPC" and safe_name("EURCZK=X") == "EURCZK_X" and safe_name("CEZ.PR") == "CEZ.PR"
