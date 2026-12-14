"""Testy x_czcorp (oznámení a firemní kalendář českých emitentů) – bez sítě."""
from datetime import date
from pathlib import Path

import pytest

from pipeline import x_czcorp as C

FX = Path(__file__).parent / "fixtures" / "czcorp"
TODAY = date(2026, 12, 14)
TICKERS = [{"symbol": "CEZ.PR", "name": "ČEZ"}, {"symbol": "KOMB.PR", "name": "Komerční banka"},
           {"symbol": "AAPL"}, {"symbol": "PRIUA.PR", "name": "Primoco UAV"},
           {"symbol": "COLT.PR", "czcorp": "off"}]


def rd(n):
    return (FX / n).read_text(encoding="utf-8")


def test_classify():
    assert C.classify("Hospodářské výsledky za I.-III. čtvrtletí 2026") == "results"
    assert C.classify("Návrh na rozdělení zisku a výplatu dividendy") == "dividend"
    assert C.classify("Oznámení o změně podílu na hlasovacích právech") == "holders"
    assert C.classify("Pozvánka na řádnou valnou hromadu") == "agm"
    assert C.classify("Oznámení o splacení emise dluhopisů") == "bonds"
    assert C.classify("Vnitřní informace: ČEZ podal žalobu") == "inside"
    assert C.classify("Dozorčí rada zvolila člena představenstva KB") == "management"
    assert C.classify("Transakce osob s řídicí pravomocí") == "mgr_tx"


def test_dates():
    assert C.parse_cz_date("12/11/2026") == "2026-11-12"
    assert C.parse_cz_date("dne 3. srpna 2027") == "2027-08-03"
    assert C.parse_cz_date("4. 6. 2026") == "2026-06-04"
    assert C.parse_cz_date("31/02/2026") is None


def test_companies_mapping():
    cs = C.companies({"tickers": TICKERS, "meta": {}})
    assert set(cs) == {"CEZ.PR", "KOMB.PR", "PRIUA.PR"}           # US ticker pryč, COLT vypnutý
    assert cs["CEZ.PR"]["ir"] == "cez" and cs["KOMB.PR"]["calendar"] == "kb"
    assert cs["PRIUA.PR"]["prefix"] == ["Primoco UAV"]             # obecná firma: prefix z názvu


def test_match_prefix():
    assert C.match_prefix("ČEZ, a.s.: Pozvánka na VH", ["ČEZ, a.s."]) == "Pozvánka na VH"
    assert C.match_prefix("CEZ, a. s.: Pozvánka", ["ČEZ, a.s."]) == "Pozvánka"
    assert C.match_prefix("ČEZ: akcie rostou", ["ČEZ, a.s."]) is None
    assert C.match_prefix("Primoco UAV SE: Výsledky", ["Primoco UAV"]) == "Výsledky"


def test_parse_cez():
    it = C.parse_cez(rd("cez_aktualne.html"))
    assert len(it) == 5
    assert it[0]["date"] == "2026-12-01" and it[0]["id"] == "cez:242788"
    assert it[0]["url"].startswith("https://www.cez.cz/nextcez/cs/pro-investory/informacni-povinnost/")
    assert it[3]["title"].startswith("Hospodářské výsledky") and it[3]["date"] == "2026-11-12"


def test_patria_filter():
    cs = C.companies({"tickers": TICKERS, "meta": {}})
    got = C.rss_announcements(C.parse_rss(rd("patria.xml"), "patria"), cs, "patria")
    by = {(s, a["title"][:20]) for s, a in got}
    assert len(got) == 3                                         # komentář „ČEZ: akcie…“ a podcast vynechány
    assert ("KOMB.PR", "Dozorčí rada zvolila") in by
    cez = next(a for s, a in got if s == "CEZ.PR")
    assert cez["id"] == "patria:7464001" and cez["date"] == "2026-12-14" and "38 Kč" in cez["desc"]


def test_merge_dedupe_and_archive():
    a1 = C.parse_cez(rd("cez_aktualne.html"))
    arch, added = C.merge([], a1, TODAY)
    assert len(added) == 5 and {x["cat"] for x in arch} >= {"results", "bonds"}
    dup = {**a1[3], "id": "patria:1", "src": "Patria"}             # stejný titulek a den z jiného zdroje
    arch2, added2 = C.merge(arch, [dup], TODAY)
    assert added2 == [] and len(arch2) == 5
    old = {**a1[0], "id": "cez:1", "date": "2023-01-01", "title": "Staré"}
    arch3, _ = C.merge(arch2, [old], TODAY)
    assert all(x["id"] != "cez:1" for x in arch3)                 # starší než 2 roky se zahodí


def test_kb_calendar():
    ev = C.parse_kb_calendar(rd("kb_calendar.html"))
    k = {(e["date"], e["kind"]) for e in ev}
    assert ("2027-04-22", "agm") in k and ("2027-02-04", "results") in k
    assert ("2026-05-25", "div_pay") in k and ("2026-05-05", "div_record") in k
    assert ("2026-04-16", "agm_record") in k
    assert len(ev) == 9


def test_pse_dividend():
    p = C.parse_pse_dividend(rd("pse_cez.html"))
    assert p == {"dps": 42.0, "currency": "CZK", "ex": "2026-06-04", "record": "2026-06-05"}
    assert C.parse_pse_dividend("<html>nic</html>") is None


def test_extract_dividend():
    d = C.extract_dividend(C._text(rd("cez_dividenda.html")))
    assert d == {"dps": 38.0, "record": "2027-07-01", "ex": "2027-06-30", "pay": "2027-08-03",
                 "agm": "2027-06-24", "status": "navrženo"}
    assert C.extract_dividend("Valná hromada schválila výplatu dividendy ve výši 52,50 Kč na akcii")["status"] == "schváleno"
    assert C.extract_dividend("Valná hromada schválila výplatu dividendy ve výši 52,50 Kč na akcii")["dps"] == 52.5


def _ctx(tmp_path, monkeypatch, fast=False):
    pages = {"cez.cz/cs": rd("cez_aktualne.html"), "patria.cz/rss": rd("patria.xml"),
             "kb.cz/en": rd("kb_calendar.html"), "pse.cz/en/detail/CZ0005112300": rd("pse_cez.html"),
             "patria.cz/zpravodajstvi/7464001": rd("cez_dividenda.html")}
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        for k, v in pages.items():
            if k in url:
                return v.encode("utf-8")
        if "news.google" in url:
            return b"<rss><channel></channel></rss>"
        raise OSError("offline")
    monkeypatch.setattr(C, "http_get", fake_get)
    monkeypatch.setattr(C, "date", type("D", (date,), {"today": classmethod(lambda cls: TODAY)}))
    (tmp_path / "data").mkdir(exist_ok=True)
    (tmp_path / "out").mkdir(exist_ok=True)
    ctx = {"tickers": TICKERS[:2], "meta": {}, "data": tmp_path / "data", "out": tmp_path / "out", "fast": fast}
    return ctx, calls


def test_run_end_to_end(tmp_path, monkeypatch):
    ctx, calls = _ctx(tmp_path, monkeypatch)
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [{"type": "cz_announcement"}])
    r = C.run(ctx)
    assert r["ok"] and r["n"] >= 7
    out = C.read_json(ctx["out"] / "x_czcorp.json")
    cez, kb = out["tickers"]["CEZ.PR"], out["tickers"]["KOMB.PR"]
    p = cez["proposed_dividend"]
    assert p["dps"] == 38 and p["status"] == "navrženo" and p["record"] == "2027-07-01"
    assert cez["pse_dividend"]["dps"] == 42
    assert any(e["kind"] == "agm" and e["date"] == "2027-04-22" for e in kb["upcoming"])
    kinds = {(e["symbol"], e["kind"]) for e in ctx["cal_events"]}
    assert ("CEZ.PR", "div_pay") in kinds and ("KOMB.PR", "earnings") in kinds
    assert all(set(e) == {"date", "title", "symbol", "kind", "url"} for e in ctx["cal_events"])
    al = ctx["alerts"]
    txt = " | ".join(al.values())
    assert "38 Kč" in txt and "hlasovacích" in txt
    assert "Dozorčí rada" not in txt                               # vedení = bez upozornění
    assert "dluhopis" not in txt.lower()
    # druhý běh: síť se kvůli intervalům nevolá, výstup zůstane
    n_calls = len(calls)
    ctx2, calls2 = _ctx(tmp_path, monkeypatch)
    C.run(ctx2)
    assert calls2 == []
    assert C.read_json(ctx2["out"] / "x_czcorp.json")["tickers"]["CEZ.PR"]["proposed_dividend"]["dps"] == 38
    assert n_calls > 0


def test_run_offline_resilient(tmp_path, monkeypatch):
    ctx, _ = _ctx(tmp_path, monkeypatch)
    monkeypatch.setattr(C, "http_get", lambda *a, **k: (_ for _ in ()).throw(OSError("offline")))
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [])
    r = C.run(ctx)
    assert r["ok"] is False and "offline" in r["err"]
    out = C.read_json(ctx["out"] / "x_czcorp.json")
    assert out["tickers"]["CEZ.PR"]["announcements"] == []
    assert "alerts" not in ctx


def test_fast_no_network(tmp_path, monkeypatch):
    ctx, calls = _ctx(tmp_path, monkeypatch, fast=True)
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [])
    assert C.run(ctx)["ok"] and calls == []
