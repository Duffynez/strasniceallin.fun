"""Testy x_risk (teploměr rizika) a x_marketcal (tržní kalendář) – bez sítě."""
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from pipeline import x_marketcal as M
from pipeline import x_risk as R


# ---------------- percentily, zóny, skóre ----------------
def test_percentile_basic():
    h = pd.Series(range(1, 101), dtype=float)
    assert R.percentile(h, 50.5) == 50
    assert R.percentile(h, 0) == 0
    assert R.percentile(h, 1000) == 100
    assert R.percentile(pd.Series([1.0, 2, 2, 3]), 2) == 50  # shody napůl


def test_zones():
    assert [R.zone(x) for x in (0, 24.9, 25, 74, 75, 89, 90, 100)] == \
        ["klid", "klid", "normál", "normál", "napětí", "napětí", "stres", "stres"]
    assert R.zone(None) is None


def test_drawdown():
    s = pd.Series([100, 120, 90, 130, 117.0])
    assert np.allclose(R.drawdown(s).values, [0, 0, -0.25, 0, -0.1])


def _ser(vals, start="2006-01-02", freq="B"):
    return pd.Series(vals, index=pd.date_range(start, periods=len(vals), freq=freq), dtype=float)


def test_indicator_invert_and_short_history():
    s = _ser(np.linspace(-1, 3, 5000))  # ~19 let
    s.iloc[-1] = -0.5                   # nízký sklon křivky
    it = R.indicator("curve", "Křivka", s, "p.b.", True, True, "test")
    assert it["pct"] < 15 and it["risk_pct"] > 85 and it["zone"] == "napětí" and it["in_score"]
    short = R.indicator("hy", "HY", _ser(np.linspace(3, 5, 700)), "p.b.", False, False, "test")
    assert short["short_history"] and short["zone"] is None and not short["in_score"]
    assert len(it["spark"]) <= 54


def test_score_needs_three_and_rounds_to_5():
    ind = [{"risk_pct": 10, "in_score": True}, {"risk_pct": 40, "in_score": True}]
    assert R.score(ind)["score"] is None
    ind.append({"risk_pct": 52, "in_score": True})
    ind.append({"risk_pct": 99, "in_score": False})  # nezapočítaný
    s = R.score(ind)
    assert s["score"] == 35 and s["zone"] == "normál" and s["n"] == 3


def test_breadth_history():
    idx = pd.date_range("2024-01-01", periods=300, freq="B")
    up = pd.DataFrame({"close": np.linspace(10, 20, 300)}, index=idx)
    down = pd.DataFrame({"close": np.linspace(20, 10, 300)}, index=idx)
    data = {"A": up, "B": up, "C": down, "D": None}
    rows = [{"symbol": k} for k in data]
    bh = R.breadth_history(rows, load=lambda s: data[s])
    assert len(bh) == 101 and abs(bh.iloc[-1] - 200 / 3) < 1e-9


def test_run_offline_from_cache(tmp_path):
    cache = tmp_path / "data" / "marketcal"
    cache.mkdir(parents=True)
    rng = np.random.default_rng(1)
    for sid, base in (("VIXCLS", 18), ("BAA10Y", 2), ("BAMLH0A0HYM2", 4), ("T10Y2Y", 1), ("NFCI", -0.3), ("SP500", 3000)):
        s = _ser(base + rng.normal(0, 0.1, 5200).cumsum() * (50 if sid == "SP500" else 1))
        s.index = pd.bdate_range(end=pd.Timestamp.now().normalize(), periods=len(s))   # čerstvá data, jinak by byla „stará“
        s.abs().rename("value").rename_axis("date").to_csv(cache / f"fred_{sid}.csv")
    out = tmp_path / "out"
    out.mkdir()
    ctx = {"data": tmp_path / "data", "out": out, "fast": True, "rows": []}
    r = R.run(ctx)
    assert r["ok"] and r["failed"] == []
    import json
    j = json.loads((out / "x_risk.json").read_text(encoding="utf-8"))
    assert j["score"] % 5 == 0 and j["zone"] in ("klid", "normál", "napětí", "stres")
    assert {i["id"] for i in j["indicators"]} == {"vix", "credit", "hy", "curve", "nfci", "dd"}
    assert "není" in j["disclaimer"].lower() or "Není" in j["disclaimer"]


# ---------------- svátky burz ----------------
def test_easter():
    assert M.easter(2026) == date(2026, 4, 5)
    assert M.easter(2027) == date(2027, 3, 28)
    assert M.easter(2028) == date(2028, 4, 16)


# oficiální seznamy (ověřeno 2026-12-10 na stránkách burz), jen pracovní dny
OFFICIAL = {
    ("US", 2027): ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
                   "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"],
    ("US", 2028): ["2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04",
                   "2028-09-04", "2028-11-23", "2028-12-25"],
    ("XETRA", 2027): ["2027-01-01", "2027-03-26", "2027-03-29", "2027-12-24", "2027-12-31"],
    ("LSE", 2027): ["2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30",
                    "2027-12-27", "2027-12-28"],
    ("LSE", 2028): ["2028-01-03", "2028-04-14", "2028-04-17", "2028-05-01", "2028-05-29", "2028-08-28",
                    "2028-12-25", "2028-12-26"],
    ("PSE", 2026): ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-05-08", "2026-07-06",
                    "2026-09-28", "2026-10-28", "2026-11-17", "2026-12-24", "2026-12-25", "2026-12-31"],
    ("PSE", 2027): ["2027-01-01", "2027-03-26", "2027-03-29", "2027-07-05", "2027-07-06", "2027-09-28",
                    "2027-10-28", "2027-11-17", "2027-12-24", "2027-12-31"],
}


@pytest.mark.parametrize("key", list(OFFICIAL))
def test_holidays_match_official(key):
    cl, _ = M.holidays(*key)
    assert sorted(cl) == OFFICIAL[key]


def test_early_closes():
    assert set(M.holidays("US", 2026)[1]) == {"2026-11-27", "2026-12-24"}
    assert set(M.holidays("US", 2027)[1]) == {"2027-11-26"}
    assert set(M.holidays("LSE", 2028)[1]) == {"2028-12-22", "2028-12-29"}


def test_extra_closed(monkeypatch):
    monkeypatch.setitem(M.EXTRA_CLOSED, "US", {"2027-04-07": "Státní smutek"})
    assert M.holidays("US", 2027)[0]["2027-04-07"] == "Státní smutek"


def test_market_of():
    f = M.market_of
    assert f({"symbol": "AAPL", "exchange": "NMS"}) == "US"
    assert f({"symbol": "CEZ.PR"}) == "PSE"
    assert f({"symbol": "CSPX.L"}) == "LSE"
    assert f({"symbol": "VWCE.DE", "exchange": "GER"}) == "XETRA"
    assert f({"symbol": "BTC-USD", "type": "CRYPTOCURRENCY"}) is None
    assert f({"symbol": "^GSPC"}) is None and f({"symbol": "EURCZK=X"}) is None


# ---------------- centrální banky ----------------
FOMC_HTML = """<h4><a id="1">2027 FOMC Meetings</a></h4>
<div class="fomc-meeting__month col"><strong>January</strong></div><div class="fomc-meeting__date c">26-27</div>
<div class="fomc-meeting__month col"><strong>Apr/May</strong></div><div class="fomc-meeting__date c">30-1</div>
<div class="fomc-meeting__month col"><strong>August</strong></div><div class="fomc-meeting__date c">22 (notation vote)</div>
<div class="fomc-meeting__month col"><strong>March</strong></div><div class="fomc-meeting__date c">16-17*</div>"""
ECB_HTML = """<dt>04/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference</dd>
<dt>03/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)</dd>
<dt>24/02/2027</dt><dd>Governing Council of the ECB: non-monetary policy meeting (virtual)</dd>"""


def test_parse_fomc_and_ecb():
    assert M.parse_fomc(FOMC_HTML) == [("2027-01-26", "2027-01-27"), ("2027-03-16", "2027-03-17"),
                                       ("2027-04-30", "2027-05-01")]
    assert M.parse_ecb(ECB_HTML) == ["2027-02-04"]


def test_merge_live_overrides_year():
    man = ["2027-01-01", "2027-06-01", "2028-01-01"]
    assert M._merge(man, ["2027-02-02"]) == ["2027-02-02", "2028-01-01"]
    assert M._merge(man, None) == man


def test_build_events_window_and_times():
    ev = M.build_events(date(2026, 12, 10))
    ds = [e["date"] for e in ev]
    assert ds == sorted(ds) and ds[0] >= "2026-12-10" and ds[-1] <= "2027-06-18"
    fomc = [e for e in ev if e.get("bank") == "FOMC"]
    assert fomc[0]["date"] == "2027-01-27" and fomc[0]["time_utc"] == "2027-01-27T19:00Z"  # EST
    assert next(e for e in ev if e.get("bank") == "FOMC" and e["date"] == "2027-03-17")["time_utc"] == "2027-03-17T18:00Z"  # EDT
    cnb = [e for e in ev if e.get("bank") == "ČNB"]
    assert cnb[0]["date"] == "2026-12-17" and cnb[0]["time_utc"] == "2026-12-17T13:30Z"
    assert any(e["kind"] == "closed" and e["market"] == "US" and e["date"] == "2026-12-25" for e in ev)


# ---------------- ICS ----------------
def test_ics_valid():
    ev = M.build_events(date(2026, 12, 10))
    ics = M.to_ics(ev)
    raw = ics.encode("utf-8")
    assert ics.startswith("BEGIN:VCALENDAR\r\n") and ics.endswith("END:VCALENDAR\r\n")
    assert "\n" not in ics.replace("\r\n", "")  # jen CRLF
    assert all(len(l.encode("utf-8")) <= 75 for l in raw.decode("utf-8").split("\r\n"))
    assert ics.count("BEGIN:VEVENT") == ics.count("END:VEVENT") == len(ev)
    uids = [l for l in ics.split("\r\n") if l.startswith("UID:")]
    assert len(uids) == len(set(uids)) == len(ev)
    assert all(l.isascii() for l in uids)
    # každá událost má DTSTAMP a DTSTART, časované jsou v UTC
    blocks = ics.split("BEGIN:VEVENT")[1:]
    assert all("DTSTAMP:" in b and "DTSTART" in b for b in blocks)
    assert "DTSTART:20270127T190000Z" in ics and "DTSTART;VALUE=DATE:20261225" in ics
    # deterministické (stejný vstup -> stejný soubor, žádný now())
    assert M.to_ics(ev) == ics


def test_run_writes_outputs(tmp_path, monkeypatch):
    monkeypatch.setattr(M, "http_get", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("bez sítě")))
    (tmp_path / "data").mkdir()
    out = tmp_path / "out"
    out.mkdir()
    ctx = {"data": tmp_path / "data", "out": out, "fast": True,
           "rows": [{"symbol": "AAPL"}, {"symbol": "CEZ.PR"}, {"symbol": "BTC-USD", "type": "CRYPTOCURRENCY"}]}
    r = M.run(ctx)
    assert r["ok"] and r["events"] > 10
    import json
    j = json.loads((out / "x_marketcal.json").read_text(encoding="utf-8"))
    assert j["tickers"] == {"AAPL": "US", "CEZ.PR": "PSE"}
    assert (out / "market.ics").read_bytes().startswith(b"BEGIN:VCALENDAR\r\n")


def test_with_yahoo_appends_only_newer():
    s = _ser([20.0, 21.0], start="2026-12-07")
    y = pd.DataFrame({"close": [19.0, 21.0, 23.5]}, index=pd.date_range("2026-12-07", periods=3, freq="B"))
    out, used = R.with_yahoo(s, "^VIX", load=lambda _: y)
    assert used and list(out.values) == [20.0, 21.0, 23.5]
    assert R.with_yahoo(s, None)[1] is False


def test_deeper_drawdown_is_riskier():
    s = R.drawdown(_ser(np.r_[np.linspace(100, 200, 3000), np.linspace(200, 170, 50)])) * 100
    it = R.indicator("dd", "DD", s, "%", True, True, "test")
    assert it["value"] == -15 and it["risk_pct"] > 95 and it["zone"] == "stres"
