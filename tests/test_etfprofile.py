"""Profil ETF bez sítě: parser iShares keyFundFacts, vrstvení zdrojů, náklady, upozornění."""
import json
from pathlib import Path

import pytest

from pipeline import x_etfprofile as X

FIX = Path(__file__).parent / "fixtures" / "etfprofile"


def _ish():
    return json.loads((FIX / "ishares_keyfundfacts_253743.json").read_text(encoding="utf-8"))


def test_parse_ishares_facts():
    r = X.parse_ishares_facts(_ish())
    assert r["ter"] == 0.07 and r["aum"] == pytest.approx(120345678901.23) and r["aum_ccy"] == "USD"
    assert r["dist"] == "acc" and r["replication"] == "fyzická – plná" and r["domicile"] == "Irsko"
    assert r["inception"] == "2010-05-19" and r["index"] == "S&P 500"


def test_parse_ishares_formatted_only_and_errors():
    d = {"componentsByNameMap": {"keyFundFacts": {"containersByNameMap": {"x": {"dataPointsByNameMap": {
        "emeaMgt": "0.20%", "totalNetAssets": {"formattedValue": "EUR 1,234.5"},
        "useOfProfitsCode": "Distributing", "productStructure": "Physical", "fundMethodologyTypeCode": "Optimised",
        "inceptionDate": "25/Sep/2009"}}}}}}
    r = X.parse_ishares_facts(d)
    assert r["ter"] == 0.2 and r["aum"] == 1234.5 and r["aum_ccy"] == "EUR" and r["dist"] == "dist"
    assert r["replication"] == "fyzická – optimalizovaná" and r["inception"] == "2009-09-25"
    with pytest.raises(ValueError):
        X.parse_ishares_facts({"componentsByNameMap": {}})


def test_helpers():
    assert X.dist_of("Vanguard FTSE All-World UCITS ETF USD Accumulation") == "acc"
    assert X.dist_of("iShares Core S&P 500 UCITS ETF USD (Acc)") == "acc"
    assert X.dist_of("Vanguard FTSE All-World UCITS ETF (USD) Distributing") == "dist"
    assert X.dist_of("Xtrackers MSCI World UCITS ETF 1C") == "acc" and X.dist_of("iShares Core MSCI World") is None
    assert X.dist_of("dist") == "dist" and X.dist_of("acc") == "acc"
    assert X.domicile_of("IE00BK5BQT80") == "Irsko" and X.domicile_of("LU0274208692") == "Lucembursko"
    assert X.replication_of("Synthetic", None).startswith("syntetická")
    assert X._date("2020-01-02") == "2020-01-02" and X._date("x") is None
    assert X._num("USD 90.5bn") == pytest.approx(90.5e9) and X._num(None) is None and X._num(True) is None
    assert X.ishares_pid("IE00B5BMR087") == "253743" and X.ishares_pid("IE00X", "ishares:123") == "123"
    assert X.ishares_pid("IE00X") is None


def test_merge_layers_and_aum_eur():
    p = X.merge([("Yahoo", {"ter": 0.08, "aum": 5e9, "dist": "acc", "domicile": "Irsko"}),
                 ("iShares", {"ter": 0.07, "aum": 6e9, "aum_ccy": "USD"}),
                 ("watchlist", {"dist": "dist"})])
    assert p["ter"] == 0.07 and p["aum"] == 6e9 and p["aum_ccy"] == "USD" and p["dist"] == "dist"
    assert p["src"] == {"ter": "iShares", "aum": "iShares", "dist": "watchlist", "domicile": "Yahoo"}
    assert X.aum_eur(p, {"USD": 22.5, "EUR": 24.5}) == pytest.approx(6e9 * 22.5 / 24.5)
    assert X.aum_eur({"aum": 1e9}, {"EUR": 24.5}) is None        # Yahoo AUM bez měny


def _ctx(tmp_path, rows, tickers, meta, fast=False):
    (tmp_path / "data").mkdir(exist_ok=True)
    return {"rows": rows, "tickers": tickers, "meta": meta, "fast": fast, "out": tmp_path / "out",
            "data": tmp_path / "data", "fx_now": {"EUR": 24.5, "USD": 22.5}}


def test_run_layers_cache_and_alerts(tmp_path, monkeypatch):
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [{"type": "etf_profile", "min_aum_eur": 100e6}])
    calls = []
    monkeypatch.setattr(X, "fetch_ishares_facts", lambda pid: calls.append(pid) or X.parse_ishares_facts(_ish()))
    rows = [{"symbol": "CSPX.L", "type": "ETF", "isin": "IE00B5BMR087", "currency": "USD"},
            {"symbol": "VWCE.DE", "type": "ETF", "isin": "IE00BK5BQT80", "currency": "EUR"},
            {"symbol": "TINY.DE", "type": "ETF", "isin": "LU0000000001", "currency": "EUR"},
            {"symbol": "AAPL", "type": "EQUITY"}]
    tickers = [{"symbol": "VWCE.DE", "ter": 0.19}, {"symbol": "TINY.DE", "dist": "dist"}]
    meta = {"CSPX.L": {"name": "iShares Core S&P 500 UCITS ETF USD (Acc)", "ter": 0.07},
            "VWCE.DE": {"name": "Vanguard FTSE All-World UCITS ETF USD Accumulation", "ter": 0.22, "fund_aum": 9e10}}
    ctx = _ctx(tmp_path, rows, tickers, meta)
    r = X.run(ctx)
    assert r["ok"] and r["funds"] == 3 and calls == ["253743"]
    out = json.loads((tmp_path / "out" / "x_etfprofile.json").read_text(encoding="utf-8"))["funds"]
    assert set(out) == {"CSPX.L", "VWCE.DE", "TINY.DE"}
    c = out["CSPX.L"]
    assert c["ter"] == 0.07 and c["src"]["ter"] == "iShares" and c["aum_ccy"] == "USD" and not c["small"]
    assert c["inception"] == "2010-05-19" and c["replication"] == "fyzická – plná"
    v = out["VWCE.DE"]
    assert v["ter"] == 0.19 and v["src"]["ter"] == "watchlist" and v["dist"] == "acc" and v["domicile"] == "Irsko"
    assert "aum_eur" not in v                                  # Yahoo AUM bez měny -> bez přepočtu
    assert out["TINY.DE"]["dist"] == "dist" and out["TINY.DE"]["domicile"] == "Lucembursko"
    assert not ctx.get("alerts")

    # druhý běh: cache čerstvá -> bez dotazu; změna TER z iShares + malý fond -> upozornění
    small = dict(X.parse_ishares_facts(_ish()), ter=0.05, aum=50e6)
    cache = json.loads((tmp_path / "data" / "etfprofile.json").read_text(encoding="utf-8"))
    cache["IE00B5BMR087"]["fetched"] = "2000-01-01T00:00:00+00:00"
    (tmp_path / "data" / "etfprofile.json").write_text(json.dumps(cache), encoding="utf-8")
    monkeypatch.setattr(X, "fetch_ishares_facts", lambda pid: small)
    ctx = _ctx(tmp_path, rows, tickers, meta)
    X.run(ctx)
    al = ctx["alerts"]
    assert al["etf_ter:CSPX.L:0.05"].startswith("CSPX.L: TER fondu se změnilo z 0,07 % na 0,05 %")
    assert "etf_small:CSPX.L" in al and "mil. EUR" in al["etf_small:CSPX.L"]


def test_run_fast_and_network_error_keeps_cache(tmp_path, monkeypatch):
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [])
    def boom(pid):
        raise OSError("403")
    monkeypatch.setattr(X, "fetch_ishares_facts", boom)
    rows = [{"symbol": "CSPX.L", "type": "ETF", "isin": "IE00B5BMR087"}]
    ctx = _ctx(tmp_path, rows, [], {"CSPX.L": {"ter": 0.07}})
    r = X.run(ctx)
    assert not r["ok"] and "403" in r["err"]
    out = json.loads((tmp_path / "out" / "x_etfprofile.json").read_text(encoding="utf-8"))["funds"]
    assert out["CSPX.L"]["ter"] == 0.07 and out["CSPX.L"]["src"]["ter"] == "Yahoo"
    assert "alerts" not in ctx
    r = X.run(_ctx(tmp_path, rows, [], {}, fast=True))
    assert r["ok"] and r["fast"]
