"""Testy sjednoceného kalendáře (x_calendar), rozšířeného calendar.ics a zlata v CZK (x_gold). Bez sítě."""
from datetime import date
from pathlib import Path

import pandas as pd

from pipeline import events, x_calendar as xc, x_gold

FIX = Path(__file__).parent / "fixtures" / "calendar"


def test_parse_dr_links_and_page():
    links = xc.parse_dr_links((FIX / "dr_2026.html").read_text(encoding="utf-8"), 2026)
    assert len(links) == 2 and all(u.startswith("https://mf.gov.cz/cs/") for u in links)
    rows = xc.parse_dr_page((FIX / "dr_2026_h2.html").read_text(encoding="utf-8"))
    assert len(rows) == 4
    assert rows[0] == {"name": "Vyměnitelná státní pokladniční poukázka České republiky pro fyzické osoby",
                       "isin": "CZ0001007744", "start": "2026-08-24", "end": "2026-10-04", "issue": "2026-10-15"}
    assert rows[1]["start"] == "2026-12-01" and rows[1]["end"] == "2027-01-10" and rows[1]["issue"] == "2027-01-15"


def test_dr_windows_merge_live_with_manual():
    rows = xc.parse_dr_page((FIX / "dr_2026_h2.html").read_text(encoding="utf-8"))
    rows.append({"name": "Fixní státní dluhopis 2027–2032", "isin": "CZ0001009999", "start": "2027-03-01",
                 "end": "2027-03-29", "issue": "2027-04-15"})
    w = xc.dr_windows(rows)
    starts = [x["start"] for x in w]
    assert starts == sorted(starts) and "2026-05-14" in starts and "2027-03-01" in starts
    dec = next(x for x in w if x["start"] == "2026-12-01")
    assert dec["src"] == "mf.gov.cz" and len(dec["isins"]) == 3 and len(dec["products"]) == 3
    new = next(x for x in w if x["start"] == "2027-03-01")
    assert new["products"] == ["Fixní"]
    ev = xc.dr_events(w)
    assert len(ev) == 2 * len(w) and all(e["kind"] == "bond" for e in ev)


def test_dr_alerts():
    w = xc.dr_windows(None)
    a = xc.dr_alerts(w, {}, date(2027, 1, 8), {"type": "bond_window", "days_before_end": 3})
    assert "bond_window:open:2026-12-01" in a and "bond_window:end:2026-12-01" in a
    a = xc.dr_alerts(w, {}, date(2026, 12, 14), {"type": "bond_window"})
    assert list(a) == ["bond_window:open:2026-12-01"]
    a = xc.dr_alerts(w, {}, date(2026, 8, 22), {"type": "bond_window"})
    assert list(a) == ["bond_window:soon:2026-08-24"]
    a = xc.dr_alerts([], {"hash": "abcdef0123456789", "changed_at": "2026-12-13T08:00:00+00:00"}, date(2026, 12, 14), {})
    assert list(a) == ["bond_window:page:abcdef012345"]


def test_refresh_dr_detects_change(tmp_path, monkeypatch):
    pages = {f"{xc.DR_BASE}/2026": (FIX / "dr_2026.html").read_text(encoding="utf-8")}
    h2 = (FIX / "dr_2026_h2.html").read_text(encoding="utf-8")
    for u in xc.parse_dr_links(pages[f"{xc.DR_BASE}/2026"], 2026):
        pages[u] = h2

    def fake_get(url, **kw):
        if url not in pages:
            raise OSError("404")
        return pages[url].encode("utf-8")
    monkeypatch.setattr(xc, "http_get", fake_get)
    p = tmp_path / "dr.json"
    c1 = xc.refresh_dr(p, date(2026, 12, 14), fast=False)
    assert c1["hash"] and len(c1["rows"]) == 8 and not c1.get("changed_at")
    assert xc.refresh_dr(p, date(2026, 12, 14), fast=False)["hash"] == c1["hash"]  # cache (max_age)
    for u in list(pages)[1:]:
        pages[u] = h2.replace("10.01.2027", "17.01.2027")
    c2 = xc.refresh_dr(p, date(2026, 12, 14), fast=False, max_age_h=0)
    assert c2["hash"] != c1["hash"] and c2["prev_hash"] == c1["hash"] and c2["changed_at"]


def test_parse_split_cal():
    df = pd.DataFrame({"Company": ["Foo Inc", "Bar", "Same"], "Payable On": pd.to_datetime(["2027-01-20", "2027-02-01", "2027-02-02"]),
                       "Optionable": [True, False, True], "Old Share Worth": [1, 10, 1], "Share Worth": [4, 1, 1]},
                      index=pd.Index(["FOO", "bar", "SAME"], name="Symbol"))
    got = xc.parse_split_cal(df)
    assert got == [{"symbol": "FOO", "date": "2027-01-20", "ratio": 4.0, "label": "4:1"},
                   {"symbol": "BAR", "date": "2027-02-01", "ratio": 0.1, "label": "1:10"}]
    assert xc.parse_split_cal(pd.DataFrame()) == []


def test_clean_events_and_ics():
    raw = [{"date": "2027-01-05", "title": "Valná hromada", "symbol": "CEZ.PR", "kind": "agm", "url": "https://x"},
           {"date": "2027-01-05", "title": "Valná hromada", "symbol": "CEZ.PR", "kind": "agm", "url": "https://x"},
           {"date": "2027-1-5", "title": "špatné datum"}, {"date": "2027-01-06"}, "nesmysl",
           {"date": "2027-01-04", "title": "IPO, test; čárka", "kind": None}]
    ev = xc.clean_events(raw)
    assert [e["date"] for e in ev] == ["2027-01-04", "2027-01-05"] and ev[0]["kind"] == "other"
    ics = events.to_ics({"AAPL": {"earnings": "2027-01-28"}}, {"AAPL": "Apple"}, "2026-12-10T06:00:00", ev)
    assert ics.count("BEGIN:VEVENT") == 3 and "SUMMARY:IPO\\, test\\; čárka" in ics
    assert "UID:AAPL-earnings-2027Q1@invest-dashboard" in ics and "URL:https://x" in ics
    assert all(len(l.encode()) <= 75 for l in ics.split("\r\n"))
    # stabilní UID -> stejný vstup = stejný soubor
    assert ics == events.to_ics({"AAPL": {"earnings": "2027-01-28"}}, {"AAPL": "Apple"}, "2026-12-10T06:00:00", ev)


def test_run_offline(tmp_path):
    from pipeline.devctx import make_ctx
    ctx = make_ctx(tmp_path / "out")
    ctx["data"], ctx["fast"] = tmp_path / "data", True
    ctx["rows"] = ctx["rows"] or [{"symbol": "AAPL", "name": "Apple"}]
    ctx["cal_events"] = [{"date": "2099-01-01", "title": "Test z jiného rozšíření", "symbol": None, "kind": "test", "url": None}]
    r = xc.run(ctx)
    assert r["ok"] and r["from_ext"] == 1
    import json
    out = json.loads((tmp_path / "out" / "x_calendar.json").read_text(encoding="utf-8"))
    assert any(e["title"] == "Test z jiného rozšíření" for e in out["events"])
    assert out["splits"].get("AAPL") == [["2020-08-31", 4.0]]
    assert out["bonds"]["windows"]
    ics = (tmp_path / "out" / "calendar.ics").read_text(encoding="utf-8")
    assert "Test z jiného rozšíření" in ics and ics.startswith("BEGIN:VCALENDAR")


def test_gold_czk():
    idx = pd.to_datetime(["2025-12-10", "2026-01-02", "2026-12-09", "2026-12-10"])
    px = pd.DataFrame({"close": [3000.0, 3100.0, 3800.0, 3900.0]}, index=idx)
    fxdf = pd.DataFrame({"USD": [22.0, 21.5, 20.0]}, index=pd.to_datetime(["2025-12-10", "2026-01-02", "2026-12-08"]))
    g = x_gold.compute(px, fxdf)
    assert g["date"] == "2026-12-10" and g["usdczk"] == 20.0  # forward-fill kurzu
    assert g["czk_oz"] == 78000 and abs(g["czk_g"] - 78000 / 31.1034768) < 0.01
    assert abs(g["chg_1d"] - (3900 / 3800 - 1)) < 1e-9
    assert abs(g["chg_1y"] - (78000 / 66000 - 1)) < 1e-9 and abs(g["chg_1y_usd"] - 0.3) < 1e-9
    assert x_gold.compute(None, fxdf) is None
