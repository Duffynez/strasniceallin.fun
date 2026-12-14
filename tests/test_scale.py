"""Škálování na 71+ tickerů: rozsah zdrojů (scope), rozpočty běhu (news, SEC, analytici, fundhist, secwarn),
pákové produkty mimo zprávy/SEC/look-through, czcorp bez pražských tickerů. Bez sítě."""
import json
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from pipeline import news, scope, sec
from pipeline import x_analyst as XA
from pipeline import x_czcorp as XC
from pipeline import x_fundhist as XF
from pipeline import x_lookthrough as XL
from pipeline import x_secwarn as XS
from pipeline.util import load_config

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------- scope
def test_sym_kind_and_leverage():
    assert scope.sym_kind("^GSPC") == "index" and scope.sym_kind("EURCZK=X") == "fx"
    assert scope.sym_kind("ES=F") == "future" and scope.sym_kind("BTC-USD") == "crypto"
    assert scope.sym_kind("NVDA") is None and scope.sym_kind("RHM.DE") is None
    assert scope.cfg_leveraged({"variant_of": "NVDA", "leverage": 3})
    assert scope.cfg_leveraged({"tracks": "SPY", "leverage": 5})
    assert scope.cfg_leveraged({"leverage": -1}) and not scope.cfg_leveraged({"leverage": 1})
    assert not scope.cfg_leveraged({}) and not scope.cfg_leveraged(None)
    # bez označení ve watchlistu: podle názvu produktu (jen u ne-akcií / londýnských ETP)
    etf = {"quote_type": "ETF"}
    for nm in ("Direxion Daily Semiconductor Bull 3X Shares", "ProShares UltraPro QQQ",
               "Leverage Shares 3x Uber ETP", "WisdomTree S&P 500 5x Daily Leveraged",
               "Defiance Daily Target 2X Long MSTR ETF", "Direxion Daily S&P Biotech Bear 3X Shares"):
        assert scope.is_leveraged("X", None, {**etf, "name": nm}), nm
    for nm in ("SPDR S&P 500 ETF Trust", "iShares Core S&P 500 UCITS ETF USD (Acc)", "Invesco QQQ Trust",
               "iShares Semiconductor ETF", "Energy Select Sector SPDR Fund"):
        assert not scope.is_leveraged("X", None, {**etf, "name": nm}), nm
    # akcie s „Daily“/„Short“ v názvu zůstává akcií
    assert not scope.is_leveraged("DLY", None, {"quote_type": "EQUITY", "name": "Daily Journal Short Bull Corp"})
    assert scope.is_leveraged("UBR3.L", None, {"quote_type": "EQUITY", "name": "Leverage Shares 3x Uber"})


def test_wants_news_sec_analyst():
    eq = {"quote_type": "EQUITY"}
    assert scope.wants_news("NVDA", {}, eq) and scope.wants_news("RHM.DE", {}, eq)
    assert scope.wants_news("SPY", {}, {"quote_type": "ETF", "name": "SPDR S&P 500 ETF Trust"})
    assert scope.wants_news("BTC-USD", {}, {"quote_type": "CRYPTOCURRENCY"})
    for s in ("^GSPC", "^ICESEMI", "EURUSD=X", "CZK=X", "ES=F"):
        assert not scope.wants_news(s, {}, {}), s
    assert not scope.wants_news("NVD3.L", {"variant_of": "NVDA", "leverage": 3}, {})
    assert not scope.wants_news("TQQQ", {"tracks": "QQQ", "leverage": 3}, {"quote_type": "ETF"})
    assert not scope.wants_news("LABU", {}, {"quote_type": "ETF"}, "Direxion Daily S&P Biotech Bull 3X Shares")

    assert scope.wants_sec("NVDA", {}, eq) and scope.wants_sec("NVDA") and scope.wants_sec("BRK-B", {}, eq)
    for s, t, m in (("SPY", {}, {"quote_type": "ETF"}), ("RHM.DE", {}, eq), ("BTC-USD", {}, {}),
                    ("^GSPC", {}, {}), ("ES=F", {}, {}), ("ORCU", {"variant_of": "ORCL", "leverage": 2}, {})):
        assert not scope.wants_sec(s, t, m), s

    assert scope.wants_analyst("NVDA", {}, {}, "EQUITY") and scope.wants_analyst("SIE.DE", {}, {}, "equity")
    assert not scope.wants_analyst("SPY", {}, {}, "ETF")
    assert not scope.wants_analyst("NVD3.L", {"variant_of": "NVDA"}, {}, "EQUITY")


def test_budget():
    t = [0.0]
    b = scope.Budget(seconds=10, count=3, clock=lambda: t[0])
    assert b.take() and b.take() and b.take() and not b.take() and b.used == 3
    b = scope.Budget(seconds=10, clock=lambda: t[0])
    assert b.take()
    t[0] = 11
    assert not b.left() and not b.take() and b.elapsed == 11


def test_real_watchlist_scope():
    """Skutečný watchlist: zprávy/SEC jen tam, kde dávají smysl, a vejdou se do rozpočtu jednoho běhu."""
    tick = load_config()["tickers"]
    if len(tick) < 20:
        pytest.skip("malý watchlist")
    news_ok = [t["symbol"] for t in tick if scope.wants_news(t["symbol"], t, {})]
    sec_ok = [t["symbol"] for t in tick if scope.wants_sec(t["symbol"], t, {})]
    for t in tick:
        s = t["symbol"]
        if scope.cfg_leveraged(t) or s.startswith("^") or "=" in s:
            assert s not in news_ok and s not in sec_ok
    assert all("." not in s for s in sec_ok)
    # odhad: zprávy (bez pákových produktů neoznačených ve watchlistu – ty odfiltruje meta název) ≤ ~1,5× rozpočet
    assert len(news_ok) <= 1.5 * news.MAX_FETCH


# ---------------------------------------------------------------- news: plán, rotace, rozpočet
def _arch(base: Path, sym: str, updated: str | None, items=()):
    base.mkdir(parents=True, exist_ok=True)
    js = {"symbol": sym, "items": list(items)}
    if updated:
        js["updated"] = updated
    (base / f"{sym}.json").write_text(json.dumps(js), encoding="utf-8")


def test_make_plan_rotation(tmp_path):
    iso = lambda h: (NOW - timedelta(hours=h)).isoformat()
    _arch(tmp_path, "AAPL", iso(30))
    _arch(tmp_path, "MSFT", iso(10))
    _arch(tmp_path, "NVDA", iso(1))         # čerstvé → nestahovat
    tick = [{"symbol": s} for s in ("AAPL", "MSFT", "NVDA", "NFLX", "^GSPC", "EURUSD=X")] + \
           [{"symbol": "NVD3.L", "variant_of": "NVDA", "leverage": 3}, {"symbol": "LABU"}]
    meta = {"LABU": {"quote_type": "ETF", "name": "Direxion Daily S&P Biotech Bull 3X Shares"}}
    plan = news.make_plan(tick, meta, base=tmp_path, now=NOW, max_fetch=10)
    assert plan == {"AAPL", "MSFT", "NFLX"}
    # rozpočet 2: nikdy nestažené (NFLX) a nejstarší (AAPL) napřed
    assert news.make_plan(tick, meta, base=tmp_path, now=NOW, max_fetch=2) == {"NFLX", "AAPL"}


@pytest.fixture
def news_env(tmp_path, monkeypatch):
    news.reset_run()
    monkeypatch.setattr(news, "ARCHIVE", tmp_path / "arch")
    cfg = {s: {"symbol": s} for s in ("AAPL", "MSFT", "NFLX", "^GSPC")}
    cfg["NVD3.L"] = {"symbol": "NVD3.L", "variant_of": "NVDA", "leverage": 3}
    monkeypatch.setattr(news, "_wl", (cfg, {}))
    calls = []
    monkeypatch.setattr(news, "_rss", lambda url, src="": calls.append(url) or [
        {"title": "Apple reports record quarterly results", "url": "https://x/1", "source": "Reuters",
         "published": (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()}])
    yield calls
    news.reset_run()


def test_fetch_skips_irrelevant_without_network(news_env):
    assert news.fetch("^GSPC", "S&P 500") == []
    assert news.fetch("NVD3.L", "Leverage Shares 3x NVIDIA") == []
    assert news.fetch("EURUSD=X", None) == []
    assert news_env == []


def test_fetch_budget_serves_archive(news_env, monkeypatch):
    monkeypatch.setattr(news, "_plan", {"AAPL"})       # tento běh smí jen AAPL
    out = news.fetch("AAPL", "Apple")
    assert out and len(news_env) == 2                  # Google + Yahoo RSS
    assert (news.ARCHIVE / "AAPL.json").exists()
    news_env.clear()
    assert news.fetch("MSFT", "Microsoft") == [] and news_env == []   # mimo plán, prázdný archiv
    # mimo plán s archivem → položky z archivu, bez sítě
    _arch(news.ARCHIVE, "NFLX", NOW.isoformat(), [
        {"title": "Netflix raises guidance", "url": "u", "source": "CNBC",
         "published": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()},
        {"title": "Old story", "url": "o", "source": "CNBC", "published": "2020-01-01T00:00:00+00:00"}])
    got = news.fetch("NFLX", "Netflix")
    assert [x["title"] for x in got] == ["Netflix raises guidance"] and news_env == []


def test_fetch_time_cap(news_env, monkeypatch):
    t = [0.0]
    monkeypatch.setattr(news, "_plan", {"AAPL", "MSFT", "NFLX"})
    monkeypatch.setattr(news, "_budget", scope.Budget(seconds=news.TIME_CAP, clock=lambda: t[0]))
    news.fetch("AAPL", "Apple")
    t[0] = news.TIME_CAP + 1
    n = len(news_env)
    news.fetch("MSFT", "Microsoft")
    assert len(news_env) == n                          # po stropu už žádná síť


def test_google_429_stops_google(monkeypatch):
    news.reset_run()
    calls = []

    def boom(url, **kw):
        calls.append(url)
        raise urllib.error.HTTPError(url, 429, "Too Many", {}, None)
    monkeypatch.setattr(news, "http_get", boom)
    monkeypatch.setattr(news, "_last", 0.0)
    assert news._rss("https://news.google.com/rss/search?q=a") == []
    assert news._google_off and len(calls) == 1
    assert news._rss("https://news.google.com/rss/search?q=b") == [] and len(calls) == 1
    assert not news.may_fetch("AAPL")
    news.reset_run()
    assert not news._google_off


# ---------------------------------------------------------------- SEC: jistič a strop běhu
def test_sec_breaker_and_budget(monkeypatch):
    sec.reset_run()
    monkeypatch.setattr(sec, "_last_call", 0.0)
    calls = []

    def down(req, timeout=30):
        calls.append(req.full_url)
        raise urllib.error.URLError("timed out")
    monkeypatch.setattr(sec.urllib.request, "urlopen", down)
    for _ in range(sec.DEAD_AFTER):
        with pytest.raises(urllib.error.URLError):
            sec._get("https://data.sec.gov/x")
    with pytest.raises(sec.SecUnavailable):
        sec._get("https://data.sec.gov/y")
    assert len(calls) == sec.DEAD_AFTER
    # 403 (SEC blokuje) → hned konec
    sec.reset_run()

    def forbidden(req, timeout=30):
        calls.append(req.full_url)
        raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)
    monkeypatch.setattr(sec.urllib.request, "urlopen", forbidden)
    with pytest.raises(urllib.error.HTTPError):
        sec._get("https://data.sec.gov/z")
    with pytest.raises(sec.SecUnavailable):
        sec._get("https://data.sec.gov/z")
    # vyčerpaný čas
    sec.reset_run()
    monkeypatch.setattr(sec, "_t0", sec.time.monotonic() - sec.RUN_BUDGET_S - 1)
    with pytest.raises(sec.SecUnavailable, match="strop"):
        sec._get("https://data.sec.gov/w")
    sec.reset_run()


def test_ticker_to_cik_skips_without_network(monkeypatch):
    monkeypatch.setattr(sec, "_TICKERS", {"NVDA": 1045810, "SPY": 884394})
    monkeypatch.setattr(sec, "get_json", lambda url: pytest.fail("síť"))
    assert sec.ticker_to_cik("NVDA") == "0001045810"
    for s in ("^GSPC", "EURUSD=X", "ES=F", "BTC-USD"):
        assert sec.ticker_to_cik(s) is None
    monkeypatch.setattr(sec, "_leveraged_in_watchlist", lambda s: s == "SPY")
    assert sec.ticker_to_cik("SPY") is None


def test_secwarn_scope_and_cap(tmp_path, monkeypatch):
    tick = [{"symbol": s} for s in ("AAPL", "MSFT", "NVDA", "SPY", "^GSPC", "RHM.DE")] + \
           [{"symbol": "NVDU", "variant_of": "NVDA", "leverage": 2}]
    ctx = {"tickers": tick, "meta": {"SPY": {"quote_type": "ETF"}}, "sec": {}}
    assert set(XS._us_symbols(ctx)) == {"AAPL", "MSFT", "NVDA"}
    # časový strop: po prvním tickeru vyčerpáno
    t = [0.0]
    real = scope.Budget
    monkeypatch.setattr(XS.scope, "Budget", lambda seconds=None, count=None: real(seconds, count, clock=lambda: t[0]))
    monkeypatch.setattr(XS.sec, "ticker_to_cik", lambda s: "1")

    def sub(cik):
        t[0] += XS.TIME_CAP + 1
        return {"filings": {"recent": {"form": [], "filingDate": [], "accessionNumber": [], "items": [],
                                       "primaryDocument": []}}}
    monkeypatch.setattr(XS.sec, "submissions", sub)
    cache: dict = {}
    errs = XS.refresh(ctx, cache, NOW, NOW.date())
    assert len(cache["subs"]) == 1 and any("strop" in e for e in errs)


# ---------------------------------------------------------------- fundhist: max. companyfacts za běh
def test_fundhist_fetch_cap(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(XF.sec, "get_json", lambda url: calls.append(url) or {"facts": {}})
    monkeypatch.setattr(XF, "_splits", lambda s: [])
    monkeypatch.setattr(XF, "MAX_FETCH", 2)
    syms = ["A", "B", "C", "D"]
    ctx = {"settings": {"fundhist": {"funds_13f": False}}, "rows": [{"symbol": s, "m": {}} for s in syms],
           "sec": {s: {"cik": str(i + 1)} for i, s in enumerate(syms)}, "data": tmp_path, "out": tmp_path,
           "fast": False, "now": "2026-12-14T06:00:00+00:00"}
    XF.run(ctx)
    assert len(calls) == 2
    XF.run(ctx)                                        # další běh: zbylé dva (rotace)
    assert len(calls) == 4 and len(set(calls)) == 4


# ---------------------------------------------------------------- analytici: jen akcie, ne pákové varianty
def test_analyst_skips_variants(tmp_path, monkeypatch):
    got = []
    monkeypatch.setattr(XA, "fetch_raw", lambda s: got.append(s) or {"info": {"x": 1}})
    monkeypatch.setattr(XA, "fetch_logo", lambda s, w: None)
    monkeypatch.setattr(XA, "_alerts", lambda ctx, res: None)
    rows = [{"symbol": "NVDA", "type": "EQUITY", "m": {}}, {"symbol": "NVD3.L", "type": "EQUITY", "m": {}},
            {"symbol": "TQQQ", "type": "ETF", "m": {}}, {"symbol": "^GSPC", "type": "INDEX", "m": {}}]
    ctx = {"rows": rows, "tickers": [{"symbol": "NVDA"}, {"symbol": "NVD3.L", "variant_of": "NVDA", "leverage": 3}],
           "data": tmp_path / "d", "out": tmp_path / "o", "fast": False, "meta": {}, "fx_now": {}, "sec": {}}
    XA.run(ctx)
    assert got == ["NVDA"]


# ---------------------------------------------------------------- look-through / ETF profil
def test_lookthrough_leveraged_and_known_isin(tmp_path, monkeypatch):
    fetched = []
    monkeypatch.setattr(XL, "load_fund", lambda d, isin, steps, fast, now: fetched.append((isin, steps)) or (None, None))
    ctx = {"data": tmp_path / "d", "out": tmp_path / "o", "fast": False,
           "tickers": [{"symbol": "SXR8.DE"}, {"symbol": "SP5Y.L", "tracks": "SPY", "leverage": 5},
                       {"symbol": "SPY"}, {"symbol": "SOXL"}],
           "rows": [{"symbol": "SXR8.DE", "type": "ETF"}, {"symbol": "SP5Y.L", "type": "ETF"},
                    {"symbol": "SPY", "type": "ETF"},
                    {"symbol": "SOXL", "type": "ETF", "name": "Direxion Daily Semiconductor Bull 3X Shares"}],
           "meta": {}}
    XL.run(ctx)
    assert fetched == [("IE00B5BMR087", [("ishares", XL.ISHARES["IE00B5BMR087"])])]
    idx = json.loads((tmp_path / "o" / "x_lookthrough" / "_index.json").read_text(encoding="utf-8"))
    assert idx["other"] == {"SXR8.DE": "Unknown", "SP5Y.L": "Pákový produkt", "SPY": "Unknown",
                            "SOXL": "Pákový produkt"}   # SXR8: mock bez dat
    assert XL.isin_of("QDVE.DE") == "IE00B3WJKG14" and XL.isin_of("SPY") is None


def test_etfprofile_known_isin():
    from pipeline import x_etfprofile as XE
    assert XE._known_isin("QDVE.DE") == "IE00B3WJKG14"
    assert XE.ishares_pid(XE._known_isin("SXR8.DE")) == XL.ISHARES["IE00B5BMR087"]


# ---------------------------------------------------------------- czcorp bez pražských tickerů
def test_czcorp_noop_without_prague(tmp_path, monkeypatch):
    monkeypatch.setattr(XC, "http_get", lambda *a, **k: pytest.fail("síť"))
    ctx = {"tickers": [{"symbol": "NVDA"}, {"symbol": "RHM.DE"}], "meta": {}, "data": tmp_path / "d",
           "out": tmp_path, "fast": False}
    r = XC.run(ctx)
    assert r["ok"] and r["n"] == 0 and "cal_events" not in ctx
    assert json.loads((tmp_path / "x_czcorp.json").read_text(encoding="utf-8"))["tickers"] == {}
    assert not (tmp_path / "d").exists()               # žádná cache se nezakládá


def test_secwarn_survives_bad_cache(monkeypatch):
    from datetime import date, datetime, timezone
    from pipeline import x_secwarn
    cache = {"subs": ["AAPL"], "docs": []}
    monkeypatch.setattr(x_secwarn, "_us_symbols", lambda ctx: {})
    assert x_secwarn.refresh({}, cache, datetime.now(timezone.utc), date.today()) == []
    assert cache["subs"] == {} and cache["docs"] == {}
