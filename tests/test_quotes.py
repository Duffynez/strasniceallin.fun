import pandas as pd

from pipeline.quotes import _frames, compute


def _daily(vals, end="2026-12-14"):
    idx = pd.date_range(end=end, periods=len(vals), freq="B")
    return pd.Series(vals, index=idx, dtype=float)


def test_intraday_vs_previous_close():
    d = _daily([100, 101, 102.5])  # poslední řádek = dnešní neúplná svíčka
    i = pd.Series([102.0, 103.0], index=pd.DatetimeIndex(
        ["2026-12-14 15:50", "2026-12-14 15:55"]).tz_localize("America/New_York"))
    q = compute({"AAPL": d}, {"AAPL": i})["AAPL"]
    assert q["price"] == 103.0 and q["prev_close"] == 101.0
    assert abs(q["chg"] - 0.019802) < 1e-6
    assert q["day"] == "2026-12-14" and q["time"] == "2026-12-14T20:55:00Z"


def test_closed_market_uses_daily():
    d = _daily([50, 51, 49])
    q = compute({"CEZ.PR": d}, {})["CEZ.PR"]
    assert q["price"] == 49 and q["prev_close"] == 51 and q["time"] is None


def test_suspicious_jump_skipped():
    d = _daily([100, 100])
    i = pd.Series([1.0], index=pd.DatetimeIndex(["2026-12-14 10:00"]).tz_localize("Europe/Prague"))
    assert compute({"X": d}, {"X": i}) == {}


def test_frames_multiindex():
    cols = pd.MultiIndex.from_product([["A", "B"], ["Close", "Open"]])
    raw = pd.DataFrame([[1, 1, None, 2], [2, 2, None, 2]], columns=cols)
    f = _frames(raw, ["A", "B", "C"])
    assert list(f) == ["A"] and f["A"].iloc[-1] == 2
