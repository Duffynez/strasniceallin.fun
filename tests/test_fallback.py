"""Záložní zdroje cen – bez sítě. Fixtures jsou zkrácené živé odpovědi z 2026-12-10."""
import json

import pandas as pd
import pytest

from pipeline import fallback as fb
from pipeline import prices

PSE_HTML = """<div class="detail-chart-info-item-content-title">Datum a čas</div>
<div class="detail-chart-info-item-content-value">10.12.2026 | 16:19:46</div></div></div>
<div class="detail-chart-info-item-content-title">Aktuální cena</div>
<div class="detail-chart-info-item-content-value"> <td>1 322,00 Kč</td> </div>
<table><tr><td>Otevírací cena</td><td>1 315,00 Kč</td></tr>
<tr><td>Denní maximum</td><td>1 334,00 Kč</td></tr><tr><td>Denní minimum</td><td>1 310,00 Kč</td></tr>
<tr><td>Závěrečný kurz</td><td>1 311,00 Kč</td></tr>
<tr><td>Celkový objem v ks</td><td>64 711 ks</td></tr></table>
<th><a class="js-history-data no-filter">Otevírací cena</a></th>"""

JUSTETF = json.loads("""{"latestQuote": {"raw": 165.38}, "latestQuoteDate": "2026-12-10", "series": [
{"date": "2026-12-03", "value": {"raw": 170.59}}, {"date": "2026-12-04", "value": {"raw": 168.85}},
{"date": "2026-12-05", "value": {"raw": 168.85}}, {"date": "2026-12-06", "value": {"raw": 168.85}},
{"date": "2026-12-07", "value": {"raw": 166.43}}, {"date": "2026-12-08", "value": {"raw": 167.31}},
{"date": "2026-12-09", "value": {"raw": 167.09}}, {"date": "2026-12-10", "value": {"raw": 165.38}}]}""")

COINBASE = [[1796860800, 47133.03, 50437.22, 50437.22, 47550.85, 11828.61],
            [1796774400, 46801.84, 51081.43, 47283.62, 50438.99, 24959.43],
            [1796688000, 46157.89, 48148, 47400.01, 47283.62, 20464.09]]

BINANCE = [[1796515200000, "43077.93", "47314.31", "42938.99", "46428.74", "44661.41", 1796601599999],
           [1796601600000, "46428.48", "48766.96", "45867.57", "47428.06", "47593.23", 1796687999999]]

EODHD = [{"date": "2026-12-08", "open": 350.63, "high": 354.7, "low": 348.16, "close": 354.05,
          "adjusted_close": 354.05, "volume": 38083153},
         {"date": "2026-12-09", "open": 353.56, "high": 353.85, "low": 348.14, "close": 352.27,
          "adjusted_close": 352.27, "volume": 31715296}]


def _old(last="2026-12-04", n=10, close=100.0, adj=95.0):
    idx = pd.bdate_range(end=last, periods=n)
    return pd.DataFrame({"open": close, "high": close, "low": close, "close": close, "adj_close": adj,
                         "volume": 1, "dividend": 0.0, "split": 0.0}, index=idx).rename_axis("date")


# ------------------------------------------------------------------ parsery
def test_parse_pse():
    df = fb.parse_pse(PSE_HTML)
    assert list(df.index.strftime("%Y-%m-%d")) == ["2026-12-10"]
    r = df.iloc[0]
    assert (r.close, r.open, r.high, r.low, r.volume) == (1322, 1315, 1334, 1310, 64711)
    assert fb.parse_pse("<html>ALTCHA</html>").empty


def test_parse_justetf_drops_weekends_and_scales():
    df = fb.parse_justetf(JUSTETF)
    assert "2026-12-05" not in df.index.strftime("%Y-%m-%d")
    assert len(df) == 6 and df["close"].iloc[-1] == 165.38
    assert fb.parse_justetf(JUSTETF, 100)["close"].iloc[-1] == pytest.approx(16538)


def test_parse_crypto_and_eodhd():
    cb = fb.parse_coinbase(COINBASE)
    assert cb.index[-1] == pd.Timestamp("2026-12-10") and cb.index.is_monotonic_increasing
    assert cb.loc["2026-12-09", "close"] == 50438.99 and cb.loc["2026-12-09", "open"] == 47283.62
    bn = fb.parse_binance(BINANCE)
    assert bn.index[-1] == pd.Timestamp("2026-12-07") and bn["close"].iloc[-1] == 47428.06
    eo = fb.parse_eodhd(EODHD)
    assert eo["close"].iloc[-1] == 352.27 and list(eo.columns) == fb.COLS


# ------------------------------------------------------------------ výběr zdroje
def test_candidates(monkeypatch):
    monkeypatch.delenv("EODHD_API_KEY", raising=False)
    assert fb.candidates("CEZ.PR", {}) == ["pse"]
    assert fb.candidates("VWCE.DE", {"isin": "IE00BK5BQT80"}) == ["justetf"]
    assert fb.candidates("SAP.DE", {}) == []
    assert fb.candidates("BTC-USD", {}) == ["coinbase", "binance"]
    assert fb.candidates("AAPL", {}) == [] and fb.candidates("^GSPC", {}) == []
    monkeypatch.setenv("EODHD_API_KEY", "x")
    assert fb.candidates("AAPL", {}) == ["eodhd"]
    assert fb.candidates("CEZ.PR", {}) == ["pse", "eodhd"]
    assert fb.eodhd_symbol("VWCE.DE") == "VWCE.XETRA" and fb.eodhd_symbol("CSPX.L") == "CSPX.LSE"
    assert fb.eodhd_symbol("BTC-USD") == "BTC-USD.CC" and fb.eodhd_symbol("^GSPC") is None


def test_fetch_falls_through_errors():
    def boom(*a):
        raise OSError("451")
    src, df = fb.fetch("BTC-USD", {}, None, {"coinbase": boom,
                                             "binance": lambda *a: fb.parse_binance(BINANCE)})
    assert src == "binance" and len(df) == 2
    assert fb.fetch("BTC-USD", {}, None, {"coinbase": boom, "binance": boom}) == (None, None)


# ------------------------------------------------------------------ napojení adj_close
def test_splice_continues_adj_close():
    old = _old()                                         # adj/close = 0.95
    new = fb.parse_justetf(JUSTETF)
    merged, added = fb.splice(old, new, set())
    assert added == ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]
    assert merged.loc["2026-12-10", "adj_close"] == pytest.approx(165.38 * 0.95)
    assert merged.loc["2026-12-04", "close"] == 100     # starší řádky z Yahoo nedotčeny
    assert (merged.loc[added, "dividend"] == 0).all()
    # opakovaný fallback smí přepsat vlastní řádky, kotva zůstává poslední řádek z Yahoo
    again, added2 = fb.splice(merged, new.assign(close=new["close"] + 1), set(added))
    assert added2 == added and again.loc["2026-12-10", "close"] == pytest.approx(166.38)
    assert fb.splice(old, new[new.index <= "2026-12-04"], set()) == (old, [])


def test_crosscheck():
    y = _old(last="2026-12-10", close=100.0)
    w, det = fb.crosscheck(y, pd.DataFrame({"close": [103.0]}, index=[pd.Timestamp("2026-12-10")]), "pse")
    assert w and "+3.0%" in w and det["diff"] == 0.03
    w, det = fb.crosscheck(y, pd.DataFrame({"close": [101.0]}, index=[pd.Timestamp("2026-12-10")]), "pse")
    assert w is None and det["date"] == "2026-12-10"
    # poslední den záložního zdroje Yahoo nemá -> nesrovnává se
    assert fb.crosscheck(y, pd.DataFrame({"close": [1.0]}, index=[pd.Timestamp("2026-12-11")]), "x") == (None, None)


# ------------------------------------------------------------------ celé prices.update s výpadkem Yahoo
@pytest.fixture
def tmpdata(tmp_path, monkeypatch):
    monkeypatch.setattr(prices, "PRICES", tmp_path / "prices")
    monkeypatch.setattr(fb, "FB_META", tmp_path / "fallback.json")
    monkeypatch.setattr(fb, "symbol_info", lambda syms: {s: {"isin": fb.PSE_ISIN.get(s)} for s in syms})
    monkeypatch.delenv("EODHD_API_KEY", raising=False)
    (tmp_path / "prices").mkdir()
    return tmp_path


def test_update_yahoo_down_then_repairs(tmpdata, monkeypatch):
    sym = "CEZ.PR"
    old = _old(last="2026-12-09", close=1300.0, adj=1300.0)
    old.to_csv(prices._csv(sym))
    pse = fb.parse_pse(PSE_HTML)
    monkeypatch.setattr(fb, "FETCHERS", {"pse": lambda *a: pse})

    # 1) Yahoo nic nevrátí -> doplní se 10. 12. z pse.cz
    monkeypatch.setattr(prices, "_download", lambda syms, period: {})
    st = prices.update([sym])
    assert st[sym]["ok"] and st[sym]["src"] == "pse" and st[sym]["fallback_dates"] == ["2026-12-10"]
    assert any("pse.cz" in w for w in st[sym]["warn"])
    df = prices.load(sym)
    assert df.index[-1] == pd.Timestamp("2026-12-10") and df["adj_close"].iloc[-1] == 1322
    assert fb.fb_meta()[sym]["dates"] == ["2026-12-10"]

    # 2) Yahoo zase jede a vrátí 10. 12. s dividendou -> dividenda v řádku z fallbacku = plná historie
    yahoo = old.copy()
    yahoo.loc[pd.Timestamp("2026-12-10")] = [1315, 1334, 1310, 1320, 1320, 5, 50.0, 0.0]
    calls = []

    def dl(syms, period):
        calls.append(period)
        y = yahoo.copy()
        if period != "1mo":                           # plná historie: Yahoo přepočítá adj_close
            y["adj_close"] = y["close"] * 0.96
        return {sym: y}
    monkeypatch.setattr(prices, "_download", dl)
    st = prices.update([sym], years=1, use_fallback=False)
    assert calls == ["1mo", "1y"] and st[sym]["src"] == "yahoo"
    df = prices.load(sym)
    assert df.loc["2026-12-10", "close"] == 1320 and df["adj_close"].iloc[0] == pytest.approx(1300 * 0.96)
    assert sym not in fb.fb_meta()


def test_update_yahoo_back_without_events_overwrites(tmpdata, monkeypatch):
    sym = "CEZ.PR"
    _old(last="2026-12-09", close=1300.0, adj=1300.0).to_csv(prices._csv(sym))
    monkeypatch.setattr(fb, "FETCHERS", {"pse": lambda *a: fb.parse_pse(PSE_HTML)})
    monkeypatch.setattr(prices, "_download", lambda syms, period: {})
    prices.update([sym])
    yahoo = _old(last="2026-12-10", close=1300.0, adj=1300.0)
    yahoo.loc["2026-12-10", ["close", "adj_close"]] = 1321
    monkeypatch.setattr(prices, "_download", lambda syms, period: {sym: yahoo})
    st = prices.update([sym], use_fallback=False)
    assert st[sym]["src"] == "yahoo" and prices.load(sym).loc["2026-12-10", "close"] == 1321
    assert sym not in fb.fb_meta()


def test_run_crosscheck_warns_only(tmpdata, monkeypatch):
    sym = "BTC-USD"
    y = _old(last="2026-12-10", close=47550.0, adj=47550.0)
    y.index = pd.date_range(end="2026-12-10", periods=len(y))
    saved = {}
    other = fb.parse_coinbase(COINBASE).assign(close=50000.0)
    st = fb.run([sym], {sym: {"ok": True, "warn": []}}, lambda s: y, lambda s, d: saved.update({s: d}),
                check=True, fetchers={"coinbase": lambda *a: other}, today=pd.Timestamp("2026-12-10"))
    assert not saved and st[sym]["src"] == "yahoo"
    assert st[sym]["check"]["src"] == "coinbase" and any("Coinbase" in w for w in st[sym]["warn"])


def test_crosscheck_skips_eodhd(tmpdata, monkeypatch):
    monkeypatch.setenv("EODHD_API_KEY", "x")
    y = _old(last="2026-12-10")
    used = []
    st = fb.run(["AAPL"], {"AAPL": {"ok": True, "warn": []}}, lambda s: y, lambda s, d: None, check=True,
                fetchers={"eodhd": lambda *a: used.append(1)}, today=pd.Timestamp("2026-12-10"))
    assert not used and "check" not in st["AAPL"]
