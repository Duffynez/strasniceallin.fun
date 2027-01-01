"""Testy rozšíření secwarn (varovné SEC filingy + výsledky vyhlášeny) – bez sítě."""
import json
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from pipeline import x_secwarn as X

FX = Path(__file__).parent / "fixtures" / "secwarn"
TODAY = date(2026, 12, 14)


def sub():
    return json.loads((FX / "submissions_sample.json").read_text(encoding="utf-8"))


def test_relevant_rows_filters():
    rows = X.relevant_rows(sub(), TODAY)
    forms = [(r["form"], tuple(r["items"])) for r in rows]
    assert ("4", ()) not in forms                     # Form 4 ne
    assert ("10-K", ()) not in forms                  # běžné podání ne
    assert ("8-K", ("8.01",)) not in forms            # 8-K bez varovné položky ne
    assert ("SCHEDULE 13D/A", ()) not in forms        # dodatky 13D ne
    assert ("8-K", ("4.02", "9.01")) in forms
    assert ("8-K", ("2.02", "9.01")) in forms         # výsledky si držíme
    assert ("NT 10-Q", ()) in forms and ("SCHEDULE 13D", ()) in forms
    assert all(r["date"] >= "2025-11-09" for r in rows)   # 1.03 z 2025-09 je starší než 400 dní


def test_relevant_rows_bad_input():
    assert X.relevant_rows({}, TODAY) == []
    assert X.relevant_rows({"filings": {"recent": {"form": ["8-K"]}}}, TODAY) == []


def test_ceo_cfo_heuristics():
    ceo = X.ceo_cfo_change(X.html_text((FX / "8k_502_ceo.htm").read_bytes()))
    assert ceo == {"ceo": True, "cfo": False}
    board = X.ceo_cfo_change(X.html_text((FX / "8k_502_board.htm").read_bytes()))
    assert board == {"ceo": False, "cfo": False}
    assert X.ceo_cfo_change("Item 5.02 ... Mr. X resigned as CFO of the Company.")["cfo"]


def test_classify_and_build():
    rows = X.relevant_rows(sub(), TODAY)
    cache = {"subs": {"AAPL": {"updated": "2026-12-14T06:00:00+00:00", "cik": "0000320193", "rows": rows}},
             "docs": {"0000320193-26-000031": {"ceo": True, "cfo": False},
                      "0000320193-26-000010": {"ceo": False, "cfo": False}}}
    ctx = {"tickers": [{"symbol": "AAPL"}, {"symbol": "VWCE.DE"}], "meta": {}, "sec": {}}
    out = X.build(ctx, cache, TODAY)
    assert set(out) == {"AAPL"}
    ws = out["AAPL"]["warnings"]
    codes = [w["code"] for w in ws]
    assert codes == ["5.02", "4.02", "NT 10-Q", "13D", "4.01"]   # 5.02 z 03/2026 (board) vypadlo
    assert ws[0]["label"] == "Změna CEO"
    assert ws[1]["sev"] == 3 and ws[1]["url"] == \
        "https://www.sec.gov/Archives/edgar/data/320193/000032019326000030/aapl-20261201.htm"
    assert out["AAPL"]["recent"] == 3 and out["AAPL"]["max_sev"] == 3   # 13D (12. 11.) a 4.01 už nejsou v 30 dnech
    assert [e["date"] for e in out["AAPL"]["earnings_8k"]] == ["2026-11-02", "2026-07-30"]
    # neověřený 5.02 = sev 0 → nepočítá se do odznaku
    cache["docs"] = {}
    ws2 = X.build(ctx, cache, TODAY)["AAPL"]["warnings"]
    assert ws2[0]["sev"] == 0 and "neověřeno" in ws2[0]["label"]


EV = {"surprises": [{"date": "2027-01-28", "eps": None, "est": 2.9, "surprise_pct": None},
                    {"date": "2026-12-11", "eps": 1.10, "est": 1.00, "surprise_pct": 10.0},
                    {"date": "2026-09-10", "eps": 0.9, "est": 0.95, "surprise_pct": -5.26}]}


def test_latest_result_yf_only():
    r = X.latest_result(EV, [], TODAY, days=3)
    assert r["eps"] == 1.10 and r["q"] == "2026Q4" and r["url"] is None
    assert "EPS 1,10 vs. odhad 1,00 → překvapení +10,0 %" in X.result_text("ABC", r)
    assert X.latest_result(EV, [], TODAY, days=2) is None          # starší než okno


def test_latest_result_8k_pairing_and_grace():
    ek = [{"date": "2026-12-10", "acc": "a1", "url": "u1"}]
    r = X.latest_result(EV, ek, TODAY, days=5)                     # 8-K o den dřív než yfinance → spárovat
    assert r["date"] == "2026-12-10" and r["eps"] == 1.10 and r["url"] == "u1"
    # 8-K dnes, EPS ještě není → počkat (grace)
    ek2 = [{"date": "2026-12-14", "acc": "a2", "url": "u2"}]
    ev_old = {"surprises": [EV["surprises"][2]]}
    assert X.latest_result(ev_old, ek2, TODAY, days=3) is None
    r = X.latest_result(ev_old, ek2, date(2026, 12, 15), days=3)  # po dni oznámit i bez EPS
    assert r["eps"] is None and "EPS zatím není" in X.result_text("ABC", r)
    # dopočet překvapení při chybějícím surprise_pct, záporný odhad
    r = X.latest_result({"surprises": [{"date": "2026-12-13", "eps": -0.5, "est": -1.0}]}, [], TODAY, 3)
    assert r["surprise_pct"] == 50.0


def test_alerts_keys(monkeypatch):
    rows = X.relevant_rows(sub(), TODAY)
    cache = {"subs": {"AAPL": {"cik": "0000320193", "rows": rows}},
             "docs": {"0000320193-26-000031": {"ceo": True, "cfo": False}}}
    ctx = {"tickers": [{"symbol": "AAPL"}, {"symbol": "CEZ.PR"}], "meta": {}, "sec": {},
           "rows": [{"symbol": "AAPL"}, {"symbol": "CEZ.PR"}],
           "events": {"CEZ.PR": EV, "AAPL": {"surprises": []}}}
    tick = X.build(ctx, cache, TODAY)
    rules = [{"type": "sec_warning", "days": 7}, {"type": "earnings_result", "days": 3}]
    act = X.alerts_for(ctx, tick, TODAY, rules)
    assert set(act) == {"sec_warning:AAPL:0000320193-26-000031:5.02", "earnings_result:CEZ.PR:2026Q4"}
    assert "Změna CEO" in act["sec_warning:AAPL:0000320193-26-000031:5.02"]
    act = X.alerts_for(ctx, tick, TODAY, [{"type": "sec_warning", "days": 30, "min_sev": 3}])
    assert set(act) == {"sec_warning:AAPL:0000320193-26-000030:4.02",
                        "sec_warning:AAPL:0000320193-26-000029:NT 10-Q"}
    assert X.alerts_for(ctx, tick, TODAY, [{"type": "sec_warning", "enabled": False}]) == {}


def test_run_offline_and_network(tmp_path, monkeypatch):
    """run(): stáhne submissions + text 5.02 přes (mockované) sec.*, zapíše cache i výstup, neshodí se."""
    calls = []
    monkeypatch.setattr(X.sec, "submissions", lambda cik: calls.append(cik) or sub())
    monkeypatch.setattr(X.sec, "_get", lambda url: (FX / "8k_502_ceo.htm").read_bytes())
    monkeypatch.setattr(X, "_today", lambda: TODAY)
    monkeypatch.setattr(X.x_eucorp, "_get", lambda url: b"<rss/>")
    import pipeline.alerts as A
    monkeypatch.setattr(A, "load_rules", lambda: [{"type": "sec_warning"}, {"type": "earnings_result"}])
    (tmp_path / "out").mkdir()
    ctx = {"tickers": [{"symbol": "AAPL"}, {"symbol": "MSFT"}], "meta": {"MSFT": {"quote_type": "ETF"}},
           "sec": {"AAPL": {"cik": "0000320193"}}, "rows": [{"symbol": "AAPL"}], "events": {},
           "fast": False, "data": tmp_path, "out": tmp_path / "out", "alerts": {}}
    r = X.run(ctx)
    assert r["ok"] and r["tickers"] == 1 and calls == ["0000320193"]
    assert (tmp_path / "secwarn.json").exists()
    js = json.loads((tmp_path / "out" / "x_secwarn.json").read_text(encoding="utf-8"))
    assert js["tickers"]["AAPL"]["warnings"]
    # druhý běh: cache čerstvá → žádné další stažení
    X.run(ctx)
    assert calls == ["0000320193"]
    # chyba sítě → ok i tak (data z cache), nic nespadne
    monkeypatch.setattr(X.sec, "submissions", lambda cik: (_ for _ in ()).throw(OSError("blocked")))
    ctx["sec"]["AAPL"] = {"cik": "0000320193"}
    (tmp_path / "secwarn.json").write_text("{}", encoding="utf-8")
    r = X.run(ctx)
    assert r["ok"] is False and "blocked" in r["err"]
    assert json.loads((tmp_path / "out" / "x_secwarn.json").read_text(encoding="utf-8"))["tickers"] == {}


def test_fast_mode_no_network(tmp_path, monkeypatch):
    monkeypatch.setattr(X.sec, "submissions", lambda cik: pytest.fail("síť v fast režimu"))
    ctx = {"tickers": [{"symbol": "AAPL"}], "meta": {}, "sec": {}, "rows": [], "events": {},
           "fast": True, "data": tmp_path, "out": tmp_path, "alerts": {}}
    assert X.run(ctx)["ok"]
