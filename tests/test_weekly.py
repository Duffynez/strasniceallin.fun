"""Offline testy týdenního souhrnu (pipeline/x_weekly.py). Žádná síť, odesílání je mockované."""
import json

import numpy as np
import pandas as pd
import pytest

from pipeline import x_weekly as w

SAT = "2026-12-12T10:41:00+00:00"   # sobota, ISO týden 2026-W50


def _px(end_val):
    idx = pd.bdate_range(end="2026-12-11", periods=30)
    c = np.linspace(100, end_val, len(idx))
    return pd.DataFrame({"open": c, "high": c, "low": c, "close": c, "adj_close": c, "volume": 1,
                         "dividend": 0.0, "split": 0.0}, index=idx)


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    for k in ("WEEKLY_REPORT", "WEEKLY_DRY_RUN", "NTFY_TOPIC", "GITHUB_ACTIONS"):
        monkeypatch.delenv(k, raising=False)
    data, out = tmp_path / "data", tmp_path / "site" / "data"
    data.mkdir()
    out.mkdir(parents=True)
    (data / "alerts_state.json").write_text(json.dumps({
        "move:NVDA:5:down": {"active": True, "fired": "2026-12-09"},
        "drawdown:BTC-USD:20": {"active": True, "fired": "2026-11-01"},   # starý → nepatří do týdne
        "sma200_cross:KO::above": {"active": True, "fired": None}}), encoding="utf-8")
    rows = [{"symbol": s, "name": s, "currency": "USD", "m": {"ret_1w": r}, "events": ev}
            for s, r, ev in [("AAA", 0.05, {"earnings": "2026-12-15"}), ("BBB", -0.08, {}),
                             ("CCC", 0.01, {"ex_div": "2026-12-30"}), ("DDD", -0.02, {"div_pay": "2026-12-20"}),
                             ("EEE", 0.10, {}), ("FFF", None, {"earnings": "2026-12-13"})]]
    rows[1]["currency"] = "CZK"
    fxi = pd.date_range("2026-11-01", "2026-12-11")
    fxdf = pd.DataFrame({"USD": np.linspace(22, 23, len(fxi)), "EUR": 24.5}, index=fxi)
    prices = {"AAA": _px(110), "BBB": _px(100)}
    monkeypatch.setattr(w.prices, "load", lambda s: prices.get(s))
    return {"rows": rows, "settings": {}, "data": data, "out": out, "now": SAT, "benchmark": "EEE",
            "fxdf": fxdf, "meta": {}, "site_url": "https://x.github.io/r/",
            "events": {}, "macro": [{"symbol": "^VIX", "value": 31.0, "spark": [1]}],
            "sec": {"AAA": {"insiders": {"tx": [
                {"code": "P", "date": "2026-12-08", "owner": "Jan Novák", "shares": 100, "price": 50},
                {"code": "S", "date": "2026-12-08", "owner": "X", "shares": 1, "price": 1},
                {"code": "P", "date": "2026-10-01", "owner": "Starý", "shares": 1, "price": 1}]}}}}


def test_obsah(ctx):
    r = w.build_report(ctx)
    assert r["week"] == "2026-W50"
    assert [x["symbol"] for x in r["best"]] == ["EEE", "AAA", "CCC"]
    assert [x["symbol"] for x in r["worst"]] == ["BBB", "DDD"]
    assert r["benchmark"] == {"symbol": "EEE", "ret_1w": 0.10}
    assert set(r["fx"]) == {"USD", "EUR"} and r["fx"]["USD"]["chg_1w"] > 0
    # příští týden = 13. 12. (zítra) … 20. 12. (neděle); 30. 12. mimo
    assert [(e["symbol"], e["kind"]) for e in r["upcoming"]] == [("FFF", "earnings"), ("AAA", "earnings"), ("DDD", "div_pay")]
    assert [x["owner"] for x in r["insider_buys"]] == ["Jan Novák"] and r["insider_buys"][0]["usd"] == 5000
    assert [a["text"] for a in r["alerts"]] == ["NVDA: denní pohyb ≥ 5 % dolů"]
    assert "strach" in r["macro"]
    title, body = w.format_message(r)
    assert "Týden 50" in title and "EEE +10,0 %" in body and "#/tyden" in body
    assert len(body.encode()) < 3900


def test_alert_text():
    assert w.alert_text("sma200_cross:KO::above") == "KO: nad 200denním průměrem"
    assert w.alert_text("earnings_soon:AAPL:2:2027-01-28") == "AAPL: blíží se výsledky (2027-01-28)"


def test_jen_o_vikendu(ctx, monkeypatch):
    ctx["now"] = "2026-12-10T21:23:00+00:00"   # čtvrtek
    assert w.post(ctx)["skipped"] == "není víkend"
    assert not (ctx["data"] / "weekly" / "state.json").exists()
    monkeypatch.setenv("WEEKLY_REPORT", "1")   # workflow_dispatch
    monkeypatch.setenv("WEEKLY_DRY_RUN", "1")
    assert w.post(ctx)["dry_run"]


def test_idempotence(ctx, monkeypatch):
    sent = []
    monkeypatch.setattr(w, "send_ntfy", lambda *a: sent.append(a))
    monkeypatch.setenv("NTFY_TOPIC", "tema")
    r1 = w.post(ctx)
    assert r1["sent"] == ["ntfy"] and len(sent) == 1
    assert json.loads((ctx["data"] / "weekly" / "state.json").read_text())["sent"] == "2026-W50"
    assert "už odeslán" in w.post(ctx)["skipped"]                 # druhý běh v sobotu
    ctx["now"] = "2026-12-13T09:00:00+00:00"
    assert "už odeslán" in w.post(ctx)["skipped"]                 # neděle stejného týdne
    monkeypatch.setenv("WEEKLY_REPORT", "1")
    assert "už odeslán" in w.post(ctx)["skipped"]                 # ruční běh taky ne
    monkeypatch.setenv("WEEKLY_REPORT", "force")
    assert w.post(ctx)["sent"] == ["ntfy"] and len(sent) == 2
    monkeypatch.delenv("WEEKLY_REPORT")
    ctx["now"] = "2026-12-19T10:41:00+00:00"                     # další sobota
    assert w.post(ctx)["week"] == "2026-W51" and len(sent) == 3
    x = json.loads((ctx["out"] / "x_weekly.json").read_text(encoding="utf-8"))
    assert x["latest"]["week"] == "2026-W51" and [a["week"] for a in x["archive"]] == ["2026-W51", "2026-W50"]


def test_selhani_neulozi_stav(ctx, monkeypatch):
    def boom(*a):
        raise OSError("síť")
    monkeypatch.setattr(w, "send_ntfy", boom)
    monkeypatch.setenv("NTFY_TOPIC", "tema")
    r = w.post(ctx)
    assert not r["ok"] and not (ctx["data"] / "weekly" / "state.json").exists()


def test_zpravy_tydne(ctx):
    """Zprávy týdne z archivu news.py: max 2 na ticker, jen skóre ≥ 2, jen posledních 7 dní."""
    arch = ctx["data"] / "news_archive"
    arch.mkdir()
    it = lambda t, d, out: {"title": t, "url": "https://x/" + t[:5], "source": out[0], "published": d, "outlets": out}
    (arch / "AAA.json").write_text(json.dumps({"items": [
        it("AAA raises quarterly dividend by 10%", "2026-12-10T10:00:00+00:00", ["Reuters", "CNBC", "WSJ"]),
        it("AAA CEO steps down", "2026-12-09T10:00:00+00:00", ["Reuters"]),
        it("AAA faces antitrust lawsuit", "2026-12-08T10:00:00+00:00", ["Reuters"]),     # 3. na tickeru → ven
        it("AAA acquisition of ZZZ completed", "2026-11-20T10:00:00+00:00", ["Reuters"]),  # starší než týden
        it("Is AAA a buy now? price prediction", "2026-12-10T10:00:00+00:00", ["Motley Fool"])]}), encoding="utf-8")
    r = w.build_report(ctx)
    assert [x["title"] for x in r["news"]] == ["AAA raises quarterly dividend by 10%", "AAA faces antitrust lawsuit"]
    assert r["news"][0]["n_src"] == 3
    _, body = w.format_message(r)
    assert "Zprávy týdne" in body and "AAA: AAA raises quarterly dividend by 10% (3 médií)" in body


def test_alert_text_btc():
    assert w.alert_text("btc_extreme:BTC-USD:fng_low") == "BTC-USD: Fear & Greed – extrémní strach"
