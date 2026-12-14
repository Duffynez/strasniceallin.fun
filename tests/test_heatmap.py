"""Sektorová/regionální mapa bez sítě: výpočet 1D/1M/YTD, přepočet do Kč, cache a odolnost."""
import json

import pandas as pd
import pytest

from pipeline import x_heatmap as X


def _df(vals, end="2026-12-11"):
    idx = pd.bdate_range(end=end, periods=len(vals))
    s = pd.Series(vals, index=idx, dtype=float)
    return pd.DataFrame({"close": s, "adj_close": s})


def _ramp(n=260, start=100.0, step=0.1):
    return [start + i * step for i in range(n)]


def test_perf_basic():
    df = _df(_ramp())
    p = X.perf(df["adj_close"])
    s = df["adj_close"]
    assert p["date"] == "2026-12-11" and p["d1"] == pytest.approx(s.iloc[-1] / s.iloc[-2] - 1)
    base_m = s[s.index <= pd.Timestamp("2026-11-11")].iloc[-1]
    assert p["m1"] == pytest.approx(s.iloc[-1] / base_m - 1)
    base_y = s[s.index <= pd.Timestamp("2025-12-31")].iloc[-1]
    assert p["ytd"] == pytest.approx(s.iloc[-1] / base_y - 1)
    assert X.perf(pd.Series([1.0], index=[pd.Timestamp("2026-12-11")])) == {}
    short = X.perf(_df([100, 101], end="2026-12-11")["close"])
    assert short["d1"] == pytest.approx(0.01) and short["m1"] is None and short["ytd"] is None


def test_compute_and_czk():
    frames = {"XDWT.DE": _df(_ramp()), "FPXAA.PR": _df(_ramp(start=2000, step=1)), "XDWH.DE": _df([])}
    idx = pd.bdate_range(end="2026-12-11", periods=300)
    fxdf = pd.DataFrame({"EUR": [25.0] * 299 + [24.0]}, index=idx)
    rows = X.compute(frames, fxdf)
    by = {r["symbol"]: r for r in rows}
    assert set(by) == {"XDWT.DE", "FPXAA.PR"}
    it = by["XDWT.DE"]
    assert it["group"] == "sector" and it["label"] == "IT" and it["ccy"] == "EUR"
    assert it["czk"]["d1"] == pytest.approx((1 + it["d1"]) * 24 / 25 - 1)
    px = by["FPXAA.PR"]
    assert px["group"] == "region" and px["ccy"] == "CZK" and px["czk"]["ytd"] == pytest.approx(px["ytd"])
    assert X.compute(frames, None)[0]["czk"] is None


def _ctx(tmp_path, fast=False):
    (tmp_path / "data").mkdir(exist_ok=True)
    return {"data": tmp_path / "data", "out": tmp_path / "out", "fast": fast, "fxdf": None}


def test_run_downloads_caches_and_survives_failure(tmp_path, monkeypatch):
    from pipeline import prices
    calls = []
    monkeypatch.setattr(prices, "_download", lambda syms, period: calls.append(period) or {"SXR8.DE": _df(_ramp())})
    r = X.run(_ctx(tmp_path))
    assert r["ok"] and r["n"] == 1 and calls == ["1y"]
    out = json.loads((tmp_path / "out" / "x_heatmap.json").read_text(encoding="utf-8"))
    assert out["rows"][0]["symbol"] == "SXR8.DE" and "Yahoo" in out["src"]
    # čerstvá cache -> žádný další dotaz
    X.run(_ctx(tmp_path))
    assert calls == ["1y"]
    # stará cache + výpadek Yahoo -> poslední stav zůstane, build nespadne
    cache = json.loads((tmp_path / "data" / "heatmap.json").read_text(encoding="utf-8"))
    cache["fetched"] = "2000-01-01T00:00:00+00:00"
    (tmp_path / "data" / "heatmap.json").write_text(json.dumps(cache), encoding="utf-8")

    def boom(*a):
        raise OSError("429")
    monkeypatch.setattr(prices, "_download", boom)
    r = X.run(_ctx(tmp_path))
    assert not r["ok"] and "429" in r["err"] and r["n"] == 1


def test_run_without_data(tmp_path, monkeypatch):
    from pipeline import prices
    monkeypatch.setattr(prices, "_download", lambda *a: {})
    r = X.run(_ctx(tmp_path))
    assert r == {"ok": False, "err": "Yahoo nevrátil žádná data", "fast": False}
    assert not (tmp_path / "out" / "x_heatmap.json").exists()
    assert X.run(_ctx(tmp_path, fast=True))["ok"] is False
