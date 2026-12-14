"""Testy x_closes (kompaktní historie cen pro „vlastní období“) – syntetická data, bez sítě."""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline import x_closes as X


def _df(start, end, freq="B", p0=100.0, drift=0.0003, adj=True, seed=0):
    idx = pd.date_range(start, end, freq=freq)
    rng = np.random.default_rng(seed)
    close = p0 * np.exp(np.cumsum(drift + 0.01 * rng.standard_normal(len(idx))))
    df = pd.DataFrame({"close": close}, index=idx)
    if adj:
        df["adj_close"] = close * 0.9
    return df


def test_rnd():
    assert X.rnd(12345.6789) == 12345.68
    assert X.rnd(123.456) == 123.46
    assert X.rnd(5.12345) == 5.123
    assert X.rnd(0.0123456) == 0.01235
    assert X.rnd(float("nan")) is None and X.rnd(None) is None and X.rnd(0) is None and X.rnd(-1) is None


def test_price_series_prefers_adj_and_falls_back_to_close():
    df = _df("2024-01-01", "2024-01-31")
    s = X.price_series(df)
    assert np.allclose(s.values, df["adj_close"].values)
    df.iloc[3, df.columns.get_loc("adj_close")] = np.nan
    s = X.price_series(df)
    assert s.iloc[3] == df["close"].iloc[3]
    only_close = df[["close"]]
    assert np.allclose(X.price_series(only_close).values, only_close["close"].values)
    assert X.price_series(None) is None
    assert X.price_series(pd.DataFrame({"close": []})) is None


def test_daily_recent_weekly_older_max_10y():
    end = "2026-12-14"
    ser = {"OLD": X.price_series(_df("2010-01-01", end)),
           "BTC": X.price_series(_df("2015-01-01", end, freq="D", seed=1))}
    dates = X.common_dates(ser)
    assert dates.max() == pd.Timestamp(end)
    assert dates.min() >= pd.Timestamp(end) - pd.DateOffset(years=10)
    assert (dates.day_of_week < 5).all()                        # víkendy kryptoměn ne
    cut = pd.Timestamp(end) - pd.DateOffset(years=2)
    old, new = dates[dates <= cut], dates[dates > cut]
    assert (old.day_of_week == 4).all() and 410 <= len(old) <= 420      # pátky, ~8 let
    assert 515 <= len(new) <= 525                                       # všechny pracovní dny ~2 let
    assert np.diff(old.values).astype("timedelta64[D]").astype(int).max() == 7


def test_alignment_and_gaps():
    a = X.price_series(_df("2020-01-01", "2026-12-14"))
    b = X.price_series(_df("2025-06-02", "2026-06-30", seed=2))   # začíná pozdě, končí dřív (delisting)
    c = X.price_series(_df("2020-01-01", "2026-12-14", seed=3)).drop(pd.Timestamp("2026-12-11"))  # svátek
    res = X.build({"A": a, "B": b, "C": c, "NONE": None}, generated_at="x")
    d = res["dates"]
    assert set(res["s"]) == {"A", "B", "C"}
    assert all(len(v) == len(d) for v in res["s"].values())
    i = d.index("2026-12-11")
    assert res["s"]["C"][i] == X.rnd(c.loc["2026-12-10"])    # svátek → předchozí den
    assert res["s"]["A"][i] == X.rnd(a.loc["2026-12-11"])
    B = res["s"]["B"]
    assert B[d.index("2025-05-30")] is None and B[d.index("2025-06-02")] is not None
    assert B[d.index("2026-06-30")] is not None
    assert B[d.index("2026-07-08")] is not None             # ≤ 10 dní po konci ještě poslední cena
    assert B[d.index("2026-07-31")] is None                 # pak null
    # výnos z řady sedí na výnos z originálních dat (na zaokrouhlení)
    r_json = res["s"]["A"][-1] / res["s"]["A"][d.index("2026-03-02")] - 1
    r_src = a.iloc[-1] / a.loc["2026-03-02"] - 1
    assert abs(r_json - r_src) < 1e-3


def test_size_for_90_tickers(tmp_path):
    ser = {}
    for k in range(90):
        f = "D" if k % 15 == 0 else "B"
        p0 = [0.5, 30, 250, 4000, 60000][k % 5]
        ser[f"T{k}"] = X.price_series(_df("2000-01-01" if k % 2 else "2019-01-01", "2026-12-14", freq=f, p0=p0, seed=k))
    res = X.build(ser)
    p = tmp_path / "closes.json"
    from pipeline.util import write_json
    write_json(p, res)
    size = p.stat().st_size
    assert size < 2_000_000, size
    back = json.loads(p.read_text())
    assert len(back["s"]) == 90 and len(back["dates"]) < 1100


def test_run_writes_file(tmp_path, monkeypatch):
    data = {"AAA": _df("2018-01-01", "2026-12-14"), "^GSPC": _df("2016-01-01", "2026-12-14", adj=False),
            "LEV3": _df("2024-01-01", "2026-12-14", seed=5)}
    monkeypatch.setattr(X.prices, "load", lambda s: data.get(s))
    rows = [{"symbol": "AAA"}, {"symbol": "^GSPC", "type": "INDEX"}, {"symbol": "LEV3", "variant_of": "AAA"},
            {"symbol": "MISSING"}]
    r = X.run({"rows": rows, "out": tmp_path, "now": "2026-12-14T10:00:00+00:00", "benchmark": "^GSPC"})
    assert r["ok"] and r["n"] == 3 and r["missing"] == ["MISSING"]
    out = json.loads((tmp_path / "closes.json").read_text())
    assert set(out["s"]) == {"AAA", "^GSPC", "LEV3"} and out["generated_at"].startswith("2026-12-14")
    assert out["s"]["^GSPC"][-1] == X.rnd(data["^GSPC"]["close"].iloc[-1])
