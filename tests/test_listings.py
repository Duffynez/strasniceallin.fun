"""Kde titul koupit: config/burzy.yml (Xetra, Londýn, NYSE)."""
import re

from pipeline.build import place_orphans
from pipeline.util import ORPHAN_GROUP, is_index, load_config, load_listings


def test_config_format():
    got = load_listings()
    assert {t["symbol"] for t in load_config()["tickers"]} & set(got)
    # každý titul ze tří burz, který je ve watchlistu přímo pod svým tickerem, se musí shodovat
    for s in got:
        items = {(x["exchange"], x["ticker"].rstrip(".")) for x in got[s]["items"]}
        if s.endswith(".DE"):
            assert ("Xetra", s[:-3]) in items, s
        elif s.endswith(".L"):
            assert ("Londýn", s[:-2]) in items, s
    for s, d in got.items():
        assert not is_index(s)
        for x in d["items"]:
            assert re.fullmatch(r"[A-Z0-9]+\.?", x["ticker"]), (s, x)
            assert x["currency"] in {"EUR", "USD", "GBP", "GBX"}, (s, x)
            assert not (x["exchange"] == "Londýn" and x["ticker"].startswith("0")), (s, x)


def test_parse_and_bad_entries(tmp_path):
    p = tmp_path / "b.yml"
    p.write_text("aaa: {xetra: X1 EUR, lse: [L1 USD, L2 GBP], note: pozn}\nBBB: {}\nCCC: {nasdaq: C USD}\n"
                 "DDD: {nyse: D}\nEEE: text\nZZZ: {nyse_arca: Z USD}\n", encoding="utf-8")
    r = load_listings(["AAA", "BBB", "CCC", "DDD", "EEE"], p)
    assert set(r) == {"AAA", "BBB"}
    assert [(x["exchange"], x["ticker"], x["currency"]) for x in r["AAA"]["items"]] == [
        ("Xetra", "X1", "EUR"), ("Londýn", "L1", "USD"), ("Londýn", "L2", "GBP")]
    assert r["AAA"]["note"] == "pozn" and r["BBB"] == {"items": [], "note": None}
    assert load_listings(path=tmp_path / "neni.yml") == {}
    p.write_text("a: [", encoding="utf-8")
    assert load_listings(path=p) == {}


def test_orphans_go_last():
    x = {"items": [{"exchange": "Xetra", "ticker": "U", "currency": "EUR"}], "note": None}
    tick = [{"symbol": "L0", "group": "A", "leverage": 2}, {"symbol": "U", "group": "A"},
            {"symbol": "L1", "group": "A", "leverage": 3, "variant_of": "U"},
            {"symbol": "N", "group": "B"}, {"symbol": "L2", "group": "B", "leverage": -3, "variant_of": "N"},
            {"symbol": "NEW", "group": "B"}, {"symbol": "L3", "group": "B", "leverage": 2, "variant_of": "NEW"},
            {"symbol": "L4", "group": "B", "leverage": 2, "variant_of": "PRYC"}]
    out = place_orphans(tick, {"U": x, "N": {"items": [], "note": None}})
    assert [t["symbol"] for t in out] == ["U", "L1", "N", "NEW", "L3", "L0", "L2", "L4"]
    assert [t["symbol"] for t in out if t["group"] == ORPHAN_GROUP] == ["L0", "L2", "L4"]
    assert out[-2]["tracks"] == "N" and "variant_of" not in out[-2]


def test_watchlist_leveraged_have_buyable_underlying():
    """Ve watchlistu nesmí být pákový produkt v běžné skupině bez podkladu, který se dá koupit."""
    tick = load_config()["tickers"]
    before = {t["symbol"]: t["group"] for t in tick}
    out = place_orphans(tick, load_listings())
    moved = [t["symbol"] for t in out if t["group"] != before[t["symbol"]]]
    assert all(t.get("variant_of") for t in out if t.get("leverage") and t["group"] != ORPHAN_GROUP), moved
