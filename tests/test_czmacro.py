"""Testy x_czmacro (Česko a eurozóna, křivky, CAPE, Fed) – bez sítě, na fixtures."""
import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import pytest

from pipeline import x_czmacro as Z

FX = Path(__file__).parent / "fixtures" / "czmacro"


def rb(name):
    return (FX / name).read_bytes()


def test_cnb_repo():
    s = Z.parse_cnb_repo(rb("cnb_repo.txt"))
    assert s.iloc[-1] == 4.0 and str(s.index[-1].date()) == "2026-11-06"
    assert Z.last_change(s) == ("2026-11-06", 3.75)
    # duplicitní 7,00 (2022 a 2023) neznamená změnu
    assert Z.last_change(s[s.index < "2023-12-01"]) == (None, None)


def test_ecb_csv_and_policy_tile():
    s = Z.parse_ecb_csv(rb("ecb_dfr.csv"))["FM.B.U2.EUR.4F.KR.DFR.LEV"]
    t = Z.tile("ecb", "ECB", s, "test", "change", policy=True, today=pd.Timestamp("2026-12-14"))
    assert t["value"] == 2.5 and t["changed"] == "2026-09-16" and t["prev"] == 2.25
    assert t["chg"] == pytest.approx(0.25)
    assert t["chg_1y"] == pytest.approx(0.5)  # před rokem 2,00
    assert 50 <= len(t["spark"]) <= 54          # týdenní body za rok


def test_csu_cpi_and_index():
    yy, mm = Z.parse_csu_cpi(rb("csu_cpi.csv"))
    assert yy.iloc[-1] == 2.4 and str(yy.index[-1].date()) == "2026-11-01"
    assert mm.iloc[-1] == -0.3 and len(mm) == 12 * 12 + 11
    idx = Z.cpi_index(mm)
    assert str(idx.index[0].date()) == "2014-12-01" and idx.iloc[0] == 100
    pairs = Z.monthly_pairs(idx)
    assert pairs[0] == ["2014-12", 100.0] and pairs[-1][0] == "2026-11"
    assert pairs[-1][1] == pytest.approx(pairs[-2][1] * 0.997, rel=1e-4)


def test_eurostat():
    s = Z.parse_eurostat(rb("eurostat.json"))
    assert list(s.values) == [3.6, 3.8, 4.0, 3.7] and str(s.index[-1].date()) == "2026-11-01"


def test_curves():
    us = Z.parse_ust(rb("ust.csv"))
    assert list(us.columns)[:3] == ["1M", "3M", "6M"] and "1.5 Month" not in us.columns
    c = Z.curve_snapshot(us)
    assert c["date"] == "2026-12-11" and c["ago_date"] == "2025-12-11"
    assert c["shape"] == "rostoucí (normální)" and len(c["now"]) == len(c["tenors"]) == 11
    ea = Z.ecb_curve(Z.parse_ecb_csv(rb("ecb_yc.csv")))
    assert list(ea.columns) == Z.YC_TENORS
    c = Z.curve_snapshot(ea)
    assert c["date"] == "2026-12-11" and c["ago_date"] == "2025-12-11"


def test_shiller():
    assert Z.shiller_link(rb("shiller.html").decode()).startswith("https://img1.wsimg.com/")
    assert Z.shiller_link(rb("shiller.html").decode()).endswith("ver=1796408277969&x=1")
    assert Z.shiller_link("<a href='x.pdf'>") is None
    df = pd.read_csv(FX / "shiller_data.csv", header=None)
    sh = Z.parse_shiller(df)
    assert str(sh.index[-1].date()) == "2026-11-01"
    assert pd.Timestamp("1881-10-01") in sh.index        # 1881.1 = říjen
    c = Z.cape_summary(sh, 4.5, 2.0)
    assert c["pct"] == 100 and c["date"] == "2026-11"
    assert c["ey"] == pytest.approx(100 / c["value"], abs=0.01)
    assert c["ey_minus_10y"] == pytest.approx(c["ey"] - 4.5, abs=0.01)


def test_kalshi():
    j = json.loads(rb("kalshi.json"))
    o = Z.parse_kalshi(j, now=datetime(2026, 12, 14, tzinfo=timezone.utc))
    assert o["event"] == "KXFEDDECISION-27JAN" and o["date"] == "2027-01-27"
    assert o["outcomes"][0]["label"] == "beze změny" and 78 < o["outcomes"][0]["p"] < 84
    assert sum(x["p"] for x in o["outcomes"]) == pytest.approx(100, abs=0.5)
    # nevěrohodné ceny (součet daleko od 100 %) -> nic
    for m in j["markets"]:
        m["yes_bid_dollars"] = m["yes_ask_dollars"] = "0.9"
    assert Z.parse_kalshi(j, now=datetime(2026, 12, 14, tzinfo=timezone.utc)) is None
    assert Z.parse_kalshi({"markets": []}) is None


def test_cb_alerts():
    tiles = [{"id": "cnb", "value": 4.0, "prev": 3.75, "changed": "2026-11-06"},
             {"id": "fed", "value": 4.5, "prev": 4.25, "changed": "2026-12-10"},
             {"id": "estr", "value": 2.4, "prev": 2.1, "changed": "2026-12-10"}]
    a = Z.cb_alerts(tiles, pd.Timestamp("2026-12-14"))
    assert list(a) == ["cb_rate:fed:2026-12-10"]
    assert "zvýšila" in a["cb_rate:fed:2026-12-10"] and "4,25 % → 4,50 %" in a["cb_rate:fed:2026-12-10"]


ROUTES = [("cnb.cz", "cnb_repo.txt"), ("KR.DFR", "ecb_dfr.csv"), ("EST/", "ecb_estr.csv"), ("MIR/", "ecb_mir.csv"),
          ("YC/", "ecb_yc.csv"), ("csu.gov.cz", "csu_cpi.csv"), ("eurostat", "eurostat.json"),
          ("IRLTLT01CZM156N", "fred_cz10.csv"), ("DFEDTARU", "fred_dfedtaru.csv"), ("DGS10", "fred_cz10.csv"),
          ("DFII10", "fred_cz10.csv"), ("treasury.gov", "ust.csv"), ("shillerdata", "shiller.html"),
          ("kalshi", "kalshi.json")]


def _ctx(tmp_path, fast=False):
    (tmp_path / "out").mkdir(parents=True, exist_ok=True)
    return {"data": tmp_path / "data", "out": tmp_path / "out", "fast": fast, "alerts": {}}


def test_run_offline(tmp_path, monkeypatch):
    calls = []

    def fake_get(url, timeout=30):
        calls.append(url)
        for k, f in ROUTES:
            if k in url:
                return rb(f)
        raise OSError("síť nedostupná")
    monkeypatch.setattr(Z, "_get", fake_get)
    monkeypatch.setattr(Z, "fetch_shiller", lambda: Z.parse_shiller(pd.read_csv(FX / "shiller_data.csv", header=None)))
    ctx = _ctx(tmp_path)
    r = Z.run(ctx)
    assert r["ok"] and r["failed"] == []
    o = json.loads((tmp_path / "out" / "x_czmacro.json").read_text(encoding="utf-8"))
    ids = [t["id"] for t in o["tiles"]]
    assert ids == ["cnb", "ecb", "fed", "estr", "cpi_cz", "hicp_ea", "cz10y", "dep_cz"]
    assert o["cpi_cz"][0][0] == "2014-12" and o["deposit_rate_cz"][0] == ["2015-01", 0.41]
    assert "MIR.M.CZ.B.L22.F.R.A.2250.CZK.N" in o["deposit_rate_cz_src"]
    assert set(o["curves"]) == {"us", "ea"} and o["cape"]["value"] > 10
    assert (tmp_path / "data" / "czmacro" / "cnb_repo.csv").exists()
    # druhý běh týž den: nic se nestahuje, data z cache
    n = len(calls)
    Z.run(ctx)
    assert len(calls) == n
    # fast režim bez sítě a bez cache -> prázdné, ale kontraktní klíče zůstanou
    monkeypatch.setattr(Z, "_get", lambda *a, **k: (_ for _ in ()).throw(OSError("x")))
    ctx2 = _ctx(tmp_path / "x", fast=True)
    r2 = Z.run(ctx2)
    o2 = json.loads((tmp_path / "x" / "out" / "x_czmacro.json").read_text(encoding="utf-8"))
    assert r2["ok"] is False and o2["cpi_cz"] == [] and o2["deposit_rate_cz"] == [] and o2["tiles"] == []


def test_run_network_errors(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise OSError("síť nedostupná")
    monkeypatch.setattr(Z, "_get", boom)
    r = Z.run(_ctx(tmp_path))
    assert r["ok"] is False and "cnb_repo" in r["failed"]
    o = json.loads((tmp_path / "out" / "x_czmacro.json").read_text(encoding="utf-8"))
    assert "cpi_cz" in o and "deposit_rate_cz" in o and "fed_odds" not in o
