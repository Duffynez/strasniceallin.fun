"""Kde titul koupit: config/burzy.yml (Xetra, Londýn, NYSE)."""
import re

from pipeline.util import is_index, load_config, load_listings


def test_config_covers_watchlist():
    syms = [t["symbol"] for t in load_config()["tickers"]]
    got = load_listings()
    assert set(got) <= set(syms), "burzy.yml má symbol, který ve watchlistu není"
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
