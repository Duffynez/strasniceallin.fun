"""Testy x_analyst (fundamenty mimo SEC, konsenzus analytiků, loga) – bez sítě."""
import json
from pathlib import Path

import pytest

from pipeline import x_analyst as A

FIX = Path(__file__).parent / "fixtures" / "analyst"
RAW = json.loads((FIX / "raw.json").read_text(encoding="utf-8"))
FX = {"EUR": 24.47, "USD": 22.546, "GBP": 28.6}


def test_ccy_factor():
    assert A.ccy_factor("CZK", "CZK", FX) == 1
    assert A.ccy_factor("GBp", "GBP", FX) == 100
    assert A.ccy_factor("GBP", "GBp", FX) == 0.01
    assert A.ccy_factor("USD", "EUR", FX) == pytest.approx(24.47 / 22.546)
    assert A.ccy_factor("USD", "XYZ", FX) is None


def test_fund_cez():
    f = A.fundamentals(RAW["CEZ.PR"], 1322.0, "CZK", FX)
    assert f["pe"] == pytest.approx(19.1)
    assert f["pb"] == pytest.approx(2.86)
    assert f["div_yield"] == pytest.approx(42 / 1322)
    assert f["roe"] == pytest.approx(0.148) and f["roe_src"].startswith("Yahoo")
    assert f["payout"] == pytest.approx(0.61)
    assert f["mcap"] == pytest.approx(711.5e9) and f["mcap_ccy"] == "CZK"
    assert f["asof"] == "2025-09-30"
    assert "bank" not in f


def test_fund_bank_roe_fallback():
    f = A.fundamentals(RAW["KOMB.PR"], 945.0, "CZK", FX)
    assert f["bank"] is True
    assert f["roe"] == pytest.approx(16.1 / 127.3, rel=1e-3) and "FY 2025" in f["roe_src"]
    assert f["pb"] == pytest.approx(1.41)
    assert f["payout"] == pytest.approx(1.13)


def test_fund_plausibility():
    raw = {"info": {"currency": "USD", "financialCurrency": "USD", "trailingPE": 5000, "trailingEps": 0.01,
                    "priceToBook": -3, "dividendYield": 250, "payoutRatio": 12, "returnOnEquity": 40,
                    "marketCap": 1e9, "sharesOutstanding": 1e6}}
    f = A.fundamentals(raw, 100, "USD", FX)
    assert "pe" not in f and "pb" not in f and "div_yield" not in f and "payout" not in f and "roe" not in f
    assert f["mcap"] == pytest.approx(1e8)       # Yahoo marketCap nesedí s cena × akcie → přepočet
    assert A.fundamentals({"info": {}}, 1, "USD", FX) is None


def test_fund_currency_mismatch():
    # kotace v USD, výkazy v CZK; Yahoo P/B spočtené bez kurzu (cena / účetní hodnota v CZK) -> přepočet
    raw = {"info": {"currency": "USD", "financialCurrency": "CZK", "trailingEps": 2.0, "bookValue": 220.0,
                    "priceToBook": 50 / 220, "trailingPE": 25.0}}
    f = A.fundamentals(raw, 50.0, "USD", FX)
    assert f["pb"] == pytest.approx(50 / (220 / 22.546))
    assert f["notes"]
    assert f["pe"] == pytest.approx(25.0)        # EPS už v měně kotace → Yahoo P/E konzistentní
    # GBp kotace: market cap v GBP
    g = A.fundamentals({"info": {"currency": "GBp", "financialCurrency": "GBP", "sharesOutstanding": 1e9,
                                 "trailingEps": 0.5, "trailingPE": 1000}}, 1000.0, "GBp", FX)
    assert g["mcap"] == pytest.approx(1e10) and g["mcap_ccy"] == "GBP"
    assert g["pe"] == pytest.approx(20.0)


def test_consensus():
    c = A.consensus(RAW["AAPL"], 344.78)
    assert c["target"]["mean"] == 352.4 and c["target"]["upside"] == pytest.approx(352.4 / 344.78 - 1)
    assert c["rec"] == {"buy": 28, "hold": 15, "sell": 3, "n": 46, "prev3m": {"buy": 26, "hold": 16, "sell": 4}}
    assert c["eps"]["period"] == "+1y" and c["eps"]["chg_90d"] == pytest.approx(9.02 / 8.61 - 1)
    assert c["eps"]["up30"] == 18 and c["n_analysts"] == 41
    k = A.consensus(RAW["KOMB.PR"], 945)
    assert "eps" not in k and k["rec"]["n"] == 6


def test_consensus_absurd_target():
    raw = {"targets": {"mean": 3500, "low": 3000, "high": 4000}, "rec": []}   # např. GBp vs GBP
    assert A.consensus(raw, 35.0) is None


def test_logo_validation():
    assert A.valid_logo((FIX / "logo64.png").read_bytes())
    assert not A.valid_logo((FIX / "globe16.png").read_bytes())
    assert not A.valid_logo(b"<html>not found</html>" * 20)
    urls = A.logo_urls("CEZ.PR", "https://www.cez.cz")
    assert urls[0][1].endswith("/CEZ.PR.png") and urls[1][1].endswith("/CEZ.png")
    assert urls[-1][1] == "https://www.google.com/s2/favicons?domain=cez.cz&sz=64"


def test_fetch_logo_fallback():
    logo = (FIX / "logo64.png").read_bytes()
    calls = []

    def get(url, **kw):
        calls.append(url)
        if "financialmodelingprep" in url:
            raise OSError("404")
        return logo
    assert A.fetch_logo("KOMB.PR", "https://www.kb.cz", get=get) == (logo, "Google favicon")
    assert len(calls) == 3


def _ctx(tmp_path):
    rows = [{"symbol": "CEZ.PR", "type": "EQUITY", "currency": "CZK", "m": {"price": 1322.0}, "pe": None},
            {"symbol": "AAPL", "type": "EQUITY", "currency": "USD", "m": {"price": 344.78}, "pe": 38.4},
            {"symbol": "VWCE.DE", "type": "ETF", "currency": "EUR", "m": {"price": 140}}]
    return {"rows": rows, "data": tmp_path / "data", "out": tmp_path / "out", "fast": False,
            "meta": {"CEZ.PR": {"website": "https://www.cez.cz"}}, "fx_now": FX,
            "sec": {"AAPL": {"fundamentals": {"x": 1}}}, "alerts": {}}


def test_run(tmp_path, monkeypatch):
    logo = (FIX / "logo64.png").read_bytes()
    monkeypatch.setattr(A, "fetch_raw", lambda s: RAW[s])
    monkeypatch.setattr(A, "fetch_logo", lambda s, w: (logo, "FMP") if s == "CEZ.PR" else None)
    monkeypatch.setattr(A, "_alerts", lambda ctx, res: None)
    ctx = _ctx(tmp_path)
    r = A.run(ctx)
    assert r["ok"] and r["fetched"] == 2
    out = json.loads((ctx["out"] / "x_analyst.json").read_text(encoding="utf-8"))["tickers"]
    assert set(out) == {"CEZ.PR", "AAPL"}
    assert "fund" in out["CEZ.PR"] and "fund" not in out["AAPL"]       # AAPL má SEC fundamenty
    assert out["AAPL"]["cons"]["rec"]["n"] == 46
    assert out["CEZ.PR"]["logo"] == "data/logos/CEZ.PR.png"
    assert (ctx["out"] / "logos" / "CEZ.PR.png").read_bytes() == logo
    assert ctx["rows"][0]["pe"] == pytest.approx(19.1) and ctx["rows"][0]["logo"]
    assert ctx["rows"][1]["pe"] == 38.4
    # druhý běh: cache čerstvá → žádné stahování
    monkeypatch.setattr(A, "fetch_raw", lambda s: pytest.fail("nemá stahovat"))
    monkeypatch.setattr(A, "fetch_logo", lambda s, w: pytest.fail("nemá stahovat"))
    assert A.run(_ctx(tmp_path))["fetched"] == 0


def test_run_fast_and_errors(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "fetch_raw", lambda s: (_ for _ in ()).throw(OSError("blocked")))
    monkeypatch.setattr(A, "fetch_logo", lambda s, w: None)
    monkeypatch.setattr(A, "_alerts", lambda ctx, res: None)
    r = A.run(_ctx(tmp_path))
    assert not r["ok"] and set(r["failed"]) == {"CEZ.PR", "AAPL"}
    c = _ctx(tmp_path); c["fast"] = True
    assert A.run(c)["ok"]
    assert json.loads((c["out"] / "x_analyst.json").read_text(encoding="utf-8"))["tickers"] == {}


def test_alerts(monkeypatch):
    import pipeline.alerts as AL
    monkeypatch.setattr(AL, "load_rules", lambda: [{"type": "eps_revision", "pct": 4}])
    ctx = {"alerts": {}}
    res = {"AAPL": {"cons": A.consensus(RAW["AAPL"], 344.78)}, "CEZ.PR": {"cons": A.consensus(RAW["CEZ.PR"], 1322)}}
    A._alerts(ctx, res)
    assert set(ctx["alerts"]) == {"eps_revision:AAPL:+1y:up", "eps_revision:CEZ.PR:+1y:up"}
    monkeypatch.setattr(AL, "load_rules", lambda: [])
    ctx = {"alerts": {}}
    A._alerts(ctx, res)
    assert ctx["alerts"] == {}


def test_forward_pe():
    i = lambda **k: {"info": {"currentPrice": 100.0, **k}}
    assert A.forward_pe(i(forwardPE=20.0, forwardEps=5.0), 110.0) == {"pe": pytest.approx(22.0)}   # dnešní cena
    assert A.forward_pe(i(forwardPE=20.0), 10.0) == {"pe": 20.0}                 # split 10:1 → beze změny
    assert A.forward_pe(i(forwardPE=-35.0, forwardEps=-1.6), 100.0) == {"state": "loss"}
    assert A.forward_pe(i(forwardPE=757.0, forwardEps=0.07), 100.0) == {"state": "high"}
    assert A.forward_pe(i(), 100.0) == {} and A.forward_pe({}, 100.0) == {}
    # GBp kotace, EPS v GBP: poměr z Yahoo P/E, ne z EPS
    assert A.forward_pe({"info": {"currentPrice": 2163.0, "forwardPE": 22.6753, "forwardEps": 0.9539}}, 2163.0)["pe"] == pytest.approx(22.6753)
