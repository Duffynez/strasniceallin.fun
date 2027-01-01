"""Kde titul koupit: config/burzy.yml (Xetra, Londýn, NYSE)."""
import re

from pipeline import scope
from pipeline.build import build_leveraged, place_orphans
from pipeline.util import ORPHAN_GROUP, is_index, load_config, load_leveraged, load_listings, product_symbols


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
            assert re.fullmatch(r"[A-Z0-9]+(\.[A-Z]?)?", x["ticker"]), (s, x)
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
    assert [t["symbol"] for t in out] == ["U", "L1", "NEW", "L3", "L0", "N", "L2", "L4"]
    assert [t["symbol"] for t in out if t["group"] == ORPHAN_GROUP] == ["L0", "N", "L2", "L4"]
    assert out[-2]["variant_of"] == "N"   # varianta zůstává u podkladu


def test_watchlist_leveraged_grouped_with_underlying():
    """Každý pákový produkt ve watchlistu má podklad a skupiny v souboru odpovídají tomu, co udělá build."""
    tick = load_config()["tickers"]
    before = {t["symbol"]: t["group"] for t in tick}
    assert not [t["symbol"] for t in tick if t.get("leverage") and not t.get("variant_of")]
    out = place_orphans(tick, load_listings())
    assert {t["symbol"]: t["group"] for t in out} == before


def test_index_products_stay_with_index():
    no = {"items": [], "note": None}
    tick = [{"symbol": "^X", "group": "Indexy"}, {"symbol": "E", "group": "Indexy", "variant_of": "^X", "leverage": 1},
            {"symbol": "L", "group": "Indexy", "variant_of": "^X", "leverage": 3},
            {"symbol": "T", "group": "Indexy", "index_name": "Téma"},
            {"symbol": "TL", "group": "Indexy", "variant_of": "T", "leverage": 2}, {"symbol": "Z", "group": "B"}]
    out = place_orphans(tick, {"E": no, "L": no, "T": no, "TL": no})
    assert [t["symbol"] for t in out] == ["^X", "E", "L", "T", "TL", "Z"]
    assert {t["group"] for t in out} == {"Indexy", "B"}
    assert scope.plain_on_index(tick[1]) and not scope.cfg_leveraged(tick[1])   # běžné ETF má dál zprávy a události
    assert scope.cfg_leveraged(tick[2]) and not scope.plain_on_index(tick[3])


def test_leveraged_catalog():
    """config/paky.yml: každý podklad je ve watchlistu a sledované produkty sedí na podklad, páku i burzy."""
    cat, tick = load_leveraged(), load_config()["tickers"]
    wl = {t["symbol"]: t for t in tick}
    assert set(cat) <= set(wl) and sum(map(len, cat.values())) > 150
    isins = [p["isin"] for ps in cat.values() for p in ps if p["isin"]]
    assert len(isins) == len(set(isins))
    lst = load_listings(wl)
    for und, ps in cat.items():
        for p in ps:
            for s in product_symbols(p):
                if s in wl:
                    assert (wl[s].get("variant_of"), wl[s].get("leverage")) == (und, p["lev"]), s
                    assert {x["ticker"] for x in lst[s]["items"]} == {x["ticker"] for x in p["items"]}, s
        # každý násobek s londýnským produktem má mezi sledovanými aspoň jeden z Londýna
        for lev in {p["lev"] for p in ps if any(x["exchange"] == "Londýn" for x in p["items"])}:
            assert any(s.endswith(".L") and t.get("variant_of") == und and t.get("leverage") == lev for s, t in wl.items()), (und, lev)


def test_leveraged_bad_rows_and_build(tmp_path):
    p = tmp_path / "p.yml"
    p.write_text("aaa:\n  - {lev: 3, name: A3, lse: [A3 USD], xetra: [A3X EUR]}\n  - {lev: 1, name: A1, lse: [A1 USD]}\n"
                 "  - {lev: 2, name: A2}\n  - {lev: -2, name: S2, nyse_arca: [S2 USD]}\n", encoding="utf-8")
    cat = load_leveraged(p)
    assert [x["name"] for x in cat["AAA"]] == ["A3", "S2"]
    rows = [{"symbol": "AAA", "name": "A"}, {"symbol": "A3.L", "name": "A3", "variant_of": "AAA", "leverage": 3},
            {"symbol": "NQ", "name": "N", "variant_of": "AAA", "leverage": 2}, {"symbol": "B", "name": "B"}]
    out = build_leveraged(rows, cat)["underlyings"]
    assert [(x["lev"], x["symbol"]) for x in out["AAA"]] == [(2, "NQ"), (3, "A3.L"), (-2, None)] and out["B"] == []
    assert load_leveraged(tmp_path / "neni.yml") == {}
