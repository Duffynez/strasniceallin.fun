"""Evropské a doplňkové zdroje událostí (x_eucorp) + nové druhy událostí SEC – bez sítě."""
import json
from datetime import date, datetime, timezone

import pytest

from pipeline import x_eucorp as E
from pipeline import x_secwarn as X

TODAY = date(2027, 1, 1)
NOW = datetime(2027, 1, 1, 15, tzinfo=timezone.utc)


@pytest.mark.parametrize("title,code", [
    ("Full-year guidance revised following likely delays in the award of the Boxer contract", "vyhled_zmena"),
    ("Novo Nordisk lowers 2026 outlook", "vyhled_dolu"),
    ("Company raises full-year guidance", "vyhled_nahoru"),
    ("Rheinmetall signs agreement to sell its automotive business", "akvizice"),
    ("Q2 significantly exceeds market expectations with record revenue growth and earnings", "vysledky"),
    ("Novo Nordisk A/S – Share repurchase programme", None),
    ("TSMC November 2026 Monthly Revenue Report", None),
    ("LVMH : Information relative au nombre total de droits de vote", None),
    ("Update on 2026 guidance following supply chain disruption", "vyhled_zmena"),
    ("Financial report for the period 1 January 2026 to 30 September 2026 Novo raises full-year outlook on continued GLP-1 "
     "momentum, with third-quarter adjusted operating profit increasing 27%", "vyhled_nahoru"),
    ("Q3 2026 Update October 22nd, 2026 Product & Platform Outlook Financial Statements Executive Summary", "vysledky"),
    ("CSG Q1 2026 Trading Statement: Strong Start to the Year in Q1. FY 2026 Guidance Reaffirmed", "vysledky"),
    ("FDA approves Novo's Glemway, the first dual GLP-1 and amylin peptide combination treatment", "studie"),
    ("Spotify announced organizational changes including a reduction of its workforce by approximately 400", "propousteni"),
    ("Full-year outlook confirmed as sales increase", None),
    ("TSMC Announces Plan to Build and Operate an Advanced Semiconductor Fab in Texas", "investice"),
    ("Statement Regarding the Unauthorized Access of Employee Personal Data", "utok"),
    ("Hello world", None)])
def test_topic(title, code):
    assert E.topic(title) == code


def test_iso():
    assert E.iso("04/11/2026") == "2026-11-04" and E.iso("31 dec 2026 - 11:23") == "2026-12-31"
    assert E.iso("2026-12-31T10:00:00+00:00") == "2026-12-31" and E.iso("x") is None and E.iso("31/31/2026") is None


@pytest.mark.parametrize("delim,enc", [(";", "utf-8-sig"), (",", "utf-8"), ("\t", "utf-16")])
def test_afm(delim, enc):
    rows = [["Publication date", "Statutory name", "Title"], ["31 dec 2026 - 11:23", "Shell Plc", "Own shares"],
            ["30 dec 2026 - 09:00", "CSG N.V.", "CSG wins contract"]]
    raw = "\n".join(delim.join(f'"{c}"' for c in r) for r in rows).encode(enc)
    assert E.parse_afm(raw, r"\bCSG\b") == [{"date": "2026-12-30", "title": "CSG wins contract", "url": E.AFM_PAGE}]
    with pytest.raises(ValueError):
        E.parse_afm(b"<html>blocked</html>", "CSG")


def test_rhm_all_layouts():
    a = lambda n, t: f'<a class="x" href="/en/ir-data/rheinmetall_ag__{n}/1">{t}</a>'
    before = f'<p>04/11/2026</p>{a("guidance_revised_after_delays", "Read more")}<p>29/07/2026</p>{a("q2", "Q2 significantly exceeds expectations")}'
    after = f'{a("g", "Full-year guidance revised")}<i>04/11/2026</i>{a("q2", "Q2 significantly exceeds")}<i>29/07/2026</i>'
    inside = a("g", "<i>04/11/2026</i> Full-year guidance revised") + a("q2", "<i>29/07/2026</i> Q2 significantly exceeds")
    for s in (before, after, inside):
        r = E.parse_rhm(s.encode())
        assert [x["date"] for x in r] == ["2026-11-04", "2026-07-29"]
        assert "uidance revised" in r[0]["title"] and r[0]["url"].startswith("https://www.rheinmetall.com/en/ir-data/")
    with pytest.raises(ValueError):
        E.parse_rhm(b"<html></html>")
    split = '<i>04<!-- -->/<!-- -->11<!-- -->/2026</i>' + a("g", "Full-year guidance revised")
    assert E.parse_rhm(("<p>x</p>" + split).encode())[0]["date"] == "2026-11-04"
    with pytest.raises(ValueError):          # jediné datum v hlavičce stránky nesmí dostat všechna oznámení
        E.parse_rhm(("01/03/2026" + "".join(a(f"n{i}", "Full-year guidance revised") for i in range(4))).encode())


def test_fr():
    f = E.fr_fields({"fields": [{"name": "identificationsociete_iso_url_irg", "type": "text"}, {"name": "identificationsociete_iso_cd_isi", "type": "text"}, {"name": "informationdeposee_inf_tit_inf", "type": "text"},
                                {"name": "uin_dat_amf", "type": "datetime"}, {"name": "url_de_recuperation", "type": "text"}]})
    r = E.parse_fr({"results": [{"uin_dat_amf": "2026-12-01T08:00:00+00:00", "informationdeposee_inf_tit_inf": "LVMH acquisition",
                                 "url_de_recuperation": "https://x/y.pdf"}]}, f)
    assert r == [{"date": "2026-12-01", "title": "LVMH acquisition", "url": "https://x/y.pdf"}]
    with pytest.raises(ValueError):
        E.fr_fields({"fields": [{"name": "a", "type": "text"}]})


def test_halts():
    it = lambda s, c: f"<item><n:IssueSymbol>{s}</n:IssueSymbol><n:ReasonCode>{c}</n:ReasonCode><n:HaltDate>12/31/2026</n:HaltDate></item>"
    raw = f'<rss xmlns:n="http://x"><channel>{it("NVDA", "LUDP")}{it("NVDA", "T12")}{it("ZZZ", "T12")}</channel></rss>'
    assert E.parse_halts(raw.encode(), {"NVDA"}) == [{"symbol": "NVDA", "code": "T12", "date": "2026-12-31"}]


def test_news_events():
    n = lambda t, outs, d="2026-12-28": {"title": t, "url": "https://a", "published": d + "T10:00:00+00:00", "outlets": outs}
    items = [n("NHTSA expands Tesla door probe", ["A", "B"]), n("Tesla probe widened by regulator", ["C"], "2026-12-29"),
             n("TikTok fined by the EU", list("ABCD")), n("Tesla could be sued, analyst says", list("ABCD")),
             n("Tesla names new CFO", ["A"]), n("Tesla sued", list("ABC"), "2026-11-01")]
    ev = E.news_events(items, TODAY, "TSLA", "Tesla")
    assert [(e["code"], e["n_src"], e["sev"], e["info"]) for e in ev] == [("soud", 3, 0, True)]


def test_one_source_failure_does_not_stop_others(tmp_path, monkeypatch):
    def boom():
        raise OSError("blocked")
    ok = lambda: [{"date": "2026-12-30", "title": "Something unusual", "url": "https://x"}]
    monkeypatch.setattr(E, "SOURCES", {"MC.PA": (boom, "FR", False), "RHM.DE": (ok, "RHM", True)})
    monkeypatch.setattr(E, "_get", lambda url: b"not xml")
    ctx = {"tickers": [{"symbol": "MC.PA"}, {"symbol": "RHM.DE"}], "meta": {}, "data": tmp_path, "fast": False}
    ev, errs = E.collect(ctx, NOW, TODAY, {"NVDA"})
    assert ev["RHM.DE"][0]["code"] == "oznameni" and "MC.PA" not in ev and len(errs) == 2
    tick: dict = {}
    X.merge_events(tick, ev, TODAY)
    assert tick["RHM.DE"]["recent"] == 0 and tick["RHM.DE"]["warnings"][0]["why"]


def test_6k_and_new_8k_items(monkeypatch):
    sub = {"filings": {"recent": {"form": ["6-K", "8-K", "424B5", "424B5", "6-K"], "filingDate": ["2026-12-20", "2026-12-19", "2026-12-18", "2026-12-02", "2026-06-01"],
                                  "accessionNumber": ["a-1", "a-2", "a-3", "a-4", "a-5"], "primaryDocument": ["m.htm"] * 5, "items": ["", "2.05,9.01", "", "", ""]}}}
    rows = X.relevant_rows(sub, TODAY)
    assert [r["acc"] for r in rows] == ["a-1", "a-2", "a-3", "a-4"]
    cover = "<p>Form 20-F X Form 40-F</p>"
    monkeypatch.setattr(X.sec, "_get", lambda u: b"<p>Novo Nordisk lowers 2026 outlook</p>" if "ex99" in u else cover.encode())
    monkeypatch.setattr(X.sec, "get_json", lambda u: {"directory": {"item": [{"name": "m.htm"}, {"name": "ex99-1.htm"}]}})
    head = X.k6_head("1", rows[0])
    monkeypatch.setattr(X.sec, "get_json", lambda u: {"directory": {"item": []}})
    assert X.k6_title("Form 20-F [X] Form 40-F [ ] Novo Nordisk raises outlook").startswith("Novo Nordisk")
    docs = {"a-1": {"head": head}}
    ws = X.dedupe_offers([w for r in rows for w in X.classify(r, "1", docs)])
    assert [w["code"] for w in ws] == ["vyhled_dolu", "2.05", "424B5"] and all(w["why"] for w in ws)
    assert ws[0]["url"].endswith("m.htm") and json.dumps(ws)


def test_sending_is_off():
    """Majitelka nechce, aby web cokoli posílal."""
    import yaml
    from pipeline.util import CONFIG
    n = yaml.safe_load((CONFIG / "alerts.yml").read_text(encoding="utf-8"))["notify"]
    assert not n["ntfy"] and not n["github_issue"]


def test_6k_titles():
    t = X.k6_title("Form 40-F o Rule 101(b)(7): o SIGNATURES Pursuant to the requirements of the Securities Exchange Act of 1934 ... "
                   "Date: December 10, 2026 By /s/ Wendell Huang Wendell Huang Senior Vice President and Chief Financial Officer TSMC to acquire a plant")
    assert t == "TSMC to acquire a plant"
    assert X.short_title("FDA approves Glemway · It works") == "FDA approves Glemway"
    assert X.short_title("Novo lowers outlook Bagsværd, Denmark, 1 May") == "Novo lowers outlook"
    assert X.short_title("Novo Nordisk A/S Investor Relations Company announcement No 65 / 2026 Company Announcement Financial report") == "Financial report"
    assert X.short_title("EX-99.1 2 ef_ex99-1.htm EXHIBIT 99.1 Exhibit 99.1 Q3 2026 Update") == "Q3 2026 Update"
