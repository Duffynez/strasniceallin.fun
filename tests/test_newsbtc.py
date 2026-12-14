"""Offline testy archivu zpráv se skóre (pipeline/news.py) a rozšíření newsbtc (pipeline/x_newsbtc.py)."""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from pipeline import news
from pipeline import x_newsbtc as nb

FX = Path(__file__).parent / "fixtures" / "newsbtc"
NOW = datetime(2026, 12, 8, 12, tzinfo=timezone.utc)


def _raw(name):
    return news.parse_rss((FX / name).read_bytes())


# ---------------------------------------------------------------- news.py
def test_parse_rss_strips_source_and_utc():
    it = _raw("google_nvda.xml")
    assert len(it) == 5
    assert it[0]["title"].endswith("Internal Controls") and it[0]["source"] == "Reuters"
    assert it[0]["published"] == "2026-12-04T21:10:00+00:00"
    cz = news.parse_rss((FX / "patria.xml").read_bytes(), "Patria")
    assert cz[0]["source"] == "Patria" and cz[0]["published"].startswith("2026-12-10T16:30")


def test_cluster_counts_outlets_and_scores():
    ign = news._ignore("NVDA", "NVIDIA")
    cl = news.cluster(_raw("google_nvda.xml"), ign)
    assert len(cl) == 3   # 3× stejný příběh o zpoždění zprávy → 1
    big = max(cl, key=lambda c: c["n_src"])
    assert big["n_src"] == 3 and set(big["outlets"]) == {"Reuters", "CNBC", "Bloomberg"}
    assert big["published"] == "2026-12-04T21:10:00+00:00"
    fool = next(c for c in cl if "Motley" in c["source"])
    chip = next(c for c in cl if "robotics" in c["title"])
    assert big["score"] > chip["score"] > fool["score"]
    assert "účetnictví" in news.keywords(big["title"])


def test_keywords_cz_and_no_false_positive():
    assert "dividenda" in news.keywords("ČEZ navrhne dividendu 52 Kč na akcii")
    assert "vedení" in news.keywords("Komerční banka, a.s.: Dozorčí rada zvolila člena představenstva KB")
    assert news.keywords("Financial markets rally on Friday") == []   # „fine“ ≠ „financial“


def test_cz_match_aliases():
    cz = news.parse_rss((FX / "patria.xml").read_bytes(), "Patria")
    kb = news.cz_match(cz, "KOMB.PR", "Komerční banka")
    cez = news.cz_match(cz, "CEZ.PR", "ČEZ")
    assert [x["title"][:15] for x in kb] == ["Komerční banka,"]
    assert len(cez) == 1 and cez[0]["title"].startswith("ČEZ převádí")


def test_archive_merge_prune_and_rerun(tmp_path):
    raw = _raw("google_nvda.xml")
    ign = news._ignore("NVDA", "NVIDIA")
    old = {"title": "Nvidia old story about something", "url": "u", "source": "X", "published": "2026-08-01T00:00:00+00:00"}
    news.update_archive("NVDA", raw[:1] + [old], ign, base=tmp_path, now=NOW)
    a = news.load_archive("NVDA", tmp_path)
    assert len(a) == 1 and a[0]["n_src"] == 1          # starší než 90 dní zahozeno
    news.update_archive("NVDA", raw, ign, base=tmp_path, now=NOW)
    news.update_archive("NVDA", raw, ign, base=tmp_path, now=NOW)   # opakovaný běh nic nezdvojí
    a = news.load_archive("NVDA", tmp_path)
    assert len(a) == 3 and max(c["n_src"] for c in a) == 3
    stored = json.loads((tmp_path / "NVDA.json").read_text(encoding="utf-8"))["items"][0]
    assert set(stored) == {"title", "url", "source", "published", "outlets"}   # žádné texty článků
    top = news.top_stories(a, "2026-11-08", 2)
    assert top[0]["n_src"] == 3 and len(top) == 2


def test_fetch_offline(monkeypatch, tmp_path):
    monkeypatch.setattr(news, "ARCHIVE", tmp_path)
    monkeypatch.setattr(news, "_rss", lambda url, src="": _raw("google_nvda.xml") if "google" in url else [])
    monkeypatch.setattr(news, "datetime", type("D", (datetime,), {"now": staticmethod(lambda tz=None: NOW)}))
    out = news.fetch("NVDA", "NVIDIA", n=8)
    assert len(out) == 3 and out[0]["title"].startswith("Nvidia unveils")
    assert {"score", "n_src"} <= set(out[0]) and (tmp_path / "NVDA.json").exists()


# ---------------------------------------------------------------- x_newsbtc: zprávy
def _px(n=300, last_ret=0.0):
    idx = pd.bdate_range(end="2026-12-08", periods=n)
    rng = np.random.default_rng(1)
    r = rng.normal(0, 0.01, n)
    r[-1] = last_ret
    c = 100 * np.cumprod(1 + r)
    return pd.DataFrame({"adj_close": c, "close": c}, index=idx)


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    data, out = tmp_path / "data", tmp_path / "out"
    (data / "news_archive").mkdir(parents=True)
    out.mkdir()
    monkeypatch.setattr(nb, "_get_json", lambda url: pytest.fail("síť v testu"))
    monkeypatch.setattr("pipeline.alerts.load_rules", lambda: [{"type": "btc_extreme"}])
    return {"data": data, "out": out, "now": NOW.isoformat(), "fast": False,
            "rows": [{"symbol": "NVDA", "m": {"chg_1d": -0.08}}, {"symbol": "KO", "m": {"chg_1d": 0.001}}]}


def _story(i, hours_ago, n_src=1, base=NOW):
    t = (base - timedelta(hours=hours_ago)).isoformat()
    return {"title": f"Unique story number {i} about topic{i} zeta{i}", "url": f"u{i}", "source": "Reuters",
            "published": t, "n_src": n_src,
            "outlets": ["Reuters"] + [f"S{k}" for k in range(n_src - 1)]}


def test_attention_hot_needs_coverage_and_move(ctx, monkeypatch):
    items = [_story(i, 24 * (3 + 2 * i)) for i in range(10)] + [_story(100 + i, 5, n_src=3) for i in range(3)]
    for s in ("NVDA", "KO"):
        (ctx["data"] / "news_archive" / f"{s}.json").write_text(json.dumps({"items": items}), encoding="utf-8")
    monkeypatch.setattr(nb.prices, "load", lambda s: _px(last_ret=-0.08 if s == "NVDA" else 0.001))
    res = nb.run(ctx)
    X = json.loads((ctx["out"] / "x_newsbtc.json").read_text(encoding="utf-8"))
    assert X["news"]["NVDA"]["hot"] is True and X["news"]["NVDA"]["cov48"] == 9
    assert X["news"]["KO"]["hot"] is False and X["news"]["KO"]["high"] is True   # pozornost bez pohybu = šum
    assert res["hot"] == ["NVDA"] and "btc" not in X
    assert X["news"]["NVDA"]["top"][0]["n_src"] == 3


# ---------------------------------------------------------------- x_newsbtc: bitcoin
def test_parsers():
    mv = nb.parse_coinmetrics(json.loads((FX / "coinmetrics.json").read_text()))
    assert mv[-1] == ("2026-12-13", 0.937312)
    fg = nb.parse_fng(json.loads((FX / "fng.json").read_text()))
    assert fg[-1] == {"date": "2026-12-14", "value": 6, "label": "Extreme Fear"}
    net = nb.parse_network(json.loads((FX / "difficulty.json").read_text()), json.loads((FX / "fees.json").read_text()),
                           980132, NOW)
    assert net["halving"]["height"] == 1_050_000 and net["halving"]["blocks_left"] == 69868
    assert net["halving"]["date"].startswith("2028")
    assert net["difficulty"]["change"] == 5.17 and net["difficulty"]["date"] == "2026-12-25"


def test_btc_run_with_mocked_network(ctx, monkeypatch):
    ctx["rows"].append({"symbol": "BTC-USD", "m": {}})
    hist = {"t": [f"2026-{m:02d}-01" for m in range(1, 12)], "v": [2.0, 1.8, 1.5, 1.4, 1.2, 1.1, 1.05, 1.0, 0.98, 0.95, 0.93]}
    (ctx["data"] / "newsbtc").mkdir()
    (ctx["data"] / "newsbtc" / "mvrv.json").write_text(json.dumps(hist), encoding="utf-8")
    calls = []

    def fake(url):
        calls.append(url)
        if "coinmetrics" in url:
            assert "start_time=2026-11-01" in url
            js = json.loads((FX / "coinmetrics.json").read_text())
            js.pop("next_page_url")
            return js
        if "fng" in url:
            return json.loads((FX / "fng.json").read_text())
        if "difficulty" in url:
            return json.loads((FX / "difficulty.json").read_text())
        return json.loads((FX / "fees.json").read_text())
    monkeypatch.setattr(nb, "_get_json", fake)
    monkeypatch.setattr(nb, "http_get", lambda *a, **k: b"980132")
    monkeypatch.setattr(nb.prices, "load", lambda s: None)
    res = nb.run(ctx)
    X = json.loads((ctx["out"] / "x_newsbtc.json").read_text(encoding="utf-8"))
    b = X["btc"]
    assert b["mvrv"]["value"] == 0.937 and b["mvrv"]["date"] == "2026-12-13" and "pod" in b["mvrv"]["zone"]
    assert b["fng"]["value"] == 6 and b["fng"]["label"] == "extrémní strach"
    assert b["net"]["halving"]["height"] == 1_050_000 and not b["errors"] and "btc_err" not in res
    assert set(ctx["alerts"]) == {"btc_extreme:BTC-USD:mvrv_low", "btc_extreme:BTC-USD:fng_low"}
    assert "0,94" in ctx["alerts"]["btc_extreme:BTC-USD:mvrv_low"]
    assert ctx["cal_events"][0]["kind"] == "btc_halving"
    # druhý běh do 12 h jen z cache
    n = len(calls)
    ctx.pop("alerts")
    nb.run(ctx)
    assert len(calls) == n and "btc_extreme:BTC-USD:fng_low" in ctx["alerts"]


def test_btc_alert_hysteresis_and_disabled():
    b = {"mvrv": {"value": 1.05}, "fng": {"value": 15}}
    a, st = nb.btc_alerts(b, {"type": "btc_extreme"}, {"mvrv_low": True, "fng_low": True})
    assert set(a) == {"btc_extreme:BTC-USD:mvrv_low", "btc_extreme:BTC-USD:fng_low"}   # ještě v pásmu
    a, st = nb.btc_alerts(b, {"type": "btc_extreme"}, {})
    assert a == {} and st["mvrv_low"] is False
    a, _ = nb.btc_alerts({"mvrv": {"value": 3.9}, "fng": {"value": 92}}, {"type": "btc_extreme", "mvrv_high": 4}, {})
    assert set(a) == {"btc_extreme:BTC-USD:fng_high"}
    assert nb.btc_alerts(b, None, {}) == ({}, {})


def test_btc_network_failure_is_soft(ctx, monkeypatch):
    ctx["rows"].append({"symbol": "BTC-USD", "m": {}})

    def boom(url):
        raise OSError("blocked")
    monkeypatch.setattr(nb, "_get_json", boom)
    monkeypatch.setattr(nb, "http_get", lambda *a, **k: (_ for _ in ()).throw(OSError("x")))
    monkeypatch.setattr(nb.prices, "load", lambda s: None)
    res = nb.run(ctx)
    assert res["ok"] and "coinmetrics" in res["btc_err"]
    X = json.loads((ctx["out"] / "x_newsbtc.json").read_text(encoding="utf-8"))
    assert "mvrv" not in X["btc"] and not ctx.get("alerts")


def test_fast_mode_skips_network(ctx):
    ctx["fast"] = True
    ctx["rows"].append({"symbol": "BTC-USD", "m": {}})
    nb.run(ctx)   # _get_json v fixture selže, kdyby se volal


def test_attention_needs_history():
    items = [_story(i, 5, n_src=3) for i in range(3)]
    a = nb.attention(items, NOW)
    assert a["cov48"] == 9 and a["high"] is False   # archiv kratší než 20 dní
