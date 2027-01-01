"""Makro „Česko a eurozóna“: sazby ČNB/ECB/Fed, inflace ČR a eurozóny, 10Y výnosy, výnosové křivky,
CAPE (Shiller) a volitelně pravděpodobnosti rozhodnutí Fedu (Kalshi).

Zdroje (vše bez klíče):
- ČNB 2T repo: https://www.cnb.cz/cs/casto-kladene-dotazy/.galleries/vyvoj_repo_historie.txt (YYYYMMDD|sazba)
- ECB depozitní sazba (FM/B.U2.EUR.4F.KR.DFR.LEV), €STR (EST/B.EU000A2X2A25.WT), výnosová křivka AAA (YC),
  sazby vkladů domácností v CZK (MIR) – ECB Data Portal (data-api.ecb.europa.eu, csvdata)
- inflace ČR: ČSÚ DataStat, výběr CEN0101HT02 (y/y i m/m, od 2003); index CPI = řetězení m/m (aproximace)
- HICP eurozóny: Eurostat prc_hicp_minr (RCH_A)
- 10Y ČR: FRED IRLTLT01CZM156N (OECD, měsíčně); Fed horní mez: FRED DFEDTARU; US 10Y DGS10, reálný DFII10
- US Treasury par yield curve (home.treasury.gov CSV)
- CAPE: ie_data.xls z www.shillerdata.com (odkaz se hledá v HTML), čte se přes xlrd (volitelná závislost)
- Kalshi KXFEDDECISION (veřejné API bez klíče) – zobrazí se jen při věrohodných cenách

Cache: data/czmacro/*.csv + meta.json (každý zdroj max. 1× denně, CAPE 1× týdně). Při chybě se použije cache.
Výstup: site/data/x_czmacro.json.
"""
from __future__ import annotations

import csv
import io
import json
import re
from datetime import datetime, timedelta, timezone

import pandas as pd

from .macro import nyfed_effr
from .util import http_get, log, now_iso, read_json, write_json

UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"}
ECB = "https://data-api.ecb.europa.eu/service/data/"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}"
CNB_REPO = "https://www.cnb.cz/cs/casto-kladene-dotazy/.galleries/vyvoj_repo_historie.txt"
CSU_CPI = "https://data.csu.gov.cz/api/dotaz/v1/data/vybery/CEN0101HT02?format=CSV"
EUROSTAT = ("https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr"
            "?geo={geo}&unit={unit}&coicop18=TOTAL&sinceTimePeriod={since}&format=JSON")
UST = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/"
       "{y}/all?type=daily_treasury_yield_curve&field_tdr_date_value={y}&page&_format=csv")
SHILLER = "https://www.shillerdata.com/"
KALSHI = "https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=KXFEDDECISION&status=open&limit=200"

# vklady domácností v CZK, nové obchody: 1) s dohodnutou splatností do 1 roku, 2) jednodenní (spořicí účty)
MIR_KEYS = [("M.CZ.B.L22.F.R.A.2250.CZK.N", "vklady domácností s dohodnutou splatností do 1 roku, nové obchody"),
            ("M.CZ.B.L21.A.R.A.2250.CZK.N", "jednodenní vklady domácností")]
YC_TENORS = ["3M", "6M", "1Y", "2Y", "3Y", "5Y", "7Y", "10Y", "20Y", "30Y"]
UST_COLS = {"1 Mo": "1M", "3 Mo": "3M", "6 Mo": "6M", "1 Yr": "1Y", "2 Yr": "2Y", "3 Yr": "3Y",
            "5 Yr": "5Y", "7 Yr": "7Y", "10 Yr": "10Y", "20 Yr": "20Y", "30 Yr": "30Y"}
MONTHS_CZ = {m: i + 1 for i, m in enumerate(
    ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"])}
FED_LABEL = {"Hold": "beze změny", "Fed maintains rate": "beze změny", "Cut 25bps": "snížení o 0,25 p.b.", "Cut >25bps": "snížení o víc než 0,25",
             "Hike 25bps": "zvýšení o 0,25 p.b.", "Hike >25bps": "zvýšení o víc než 0,25"}
POLICY = {"cnb": "ČNB (2T repo)", "ecb": "ECB (depozitní)", "fed": "Fed (horní mez)"}


# ======================= parsery (čisté funkce, testují se na fixtures) =======================
def empty() -> pd.Series:
    return pd.Series(dtype=float, index=pd.DatetimeIndex([]))


def _ser(pairs) -> pd.Series:
    d = {pd.Timestamp(d): float(v) for d, v in pairs}
    if not d:
        return empty()
    s = pd.Series(d, dtype=float).sort_index()
    return s[~s.index.duplicated(keep="last")]


def parse_cnb_repo(raw: bytes) -> pd.Series:
    """`YYYYMMDD|4,00` -> řada platná od data (jen dny změn)."""
    txt = raw.decode("utf-8", errors="replace")
    pairs = [(f"{m[1]}-{m[2]}-{m[3]}", m[4].replace(",", "."))
             for m in re.finditer(r"^\s*(\d{4})(\d{2})(\d{2})\s*\|\s*(-?\d+(?:[.,]\d+)?)", txt, re.M)]
    return _ser(pairs)


def parse_ecb_csv(raw: bytes) -> dict[str, pd.Series]:
    """ECB csvdata -> {KEY: řada}. TIME_PERIOD může být den nebo měsíc."""
    out: dict[str, list] = {}
    for r in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        v = r.get("OBS_VALUE")
        if not v:
            continue
        out.setdefault(r.get("KEY", ""), []).append((r["TIME_PERIOD"], v))
    return {k: _ser(p) for k, p in out.items()}


def parse_fred(raw: bytes) -> pd.Series:
    df = pd.read_csv(io.BytesIO(raw))
    df.columns = ["date", "value"]
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    df = df.dropna()
    return _ser(zip(df["date"], df["value"]))


def parse_csu_cpi(raw: bytes) -> tuple[pd.Series, pd.Series]:
    """ČSÚ CEN0101HT02 (CSV) -> (y/y %, m/m %) podle měsíce („listopad 2026“)."""
    yy, mm = [], []
    for r in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        ind, mon, v = r.get("Ukazatel", ""), (r.get("Měsíce") or "").strip().lower(), r.get("Hodnota")
        m = re.match(r"(\S+)\s+(\d{4})$", mon)
        if not m or m[1] not in MONTHS_CZ or v in (None, ""):
            continue
        if "Česko" not in (r.get("Území") or "Česko") or "průměrn" in ind:
            continue
        d = f"{m[2]}-{MONTHS_CZ[m[1]]:02d}-01"
        if "stejnému měsíci" in ind:
            yy.append((d, v))
        elif "předchozímu měsíci" in ind:
            mm.append((d, v))
    return _ser(yy), _ser(mm)


def parse_eurostat(raw: bytes) -> pd.Series:
    """JSON-stat s jednou zemí: value = {str(index času): hodnota}."""
    j = json.loads(raw)
    idx = j["dimension"]["time"]["category"]["index"]
    vals = j.get("value", {})
    get = (lambda i: vals.get(str(i))) if isinstance(vals, dict) else (lambda i: vals[i] if i < len(vals) else None)
    return _ser((f"{t}-01" if len(t) == 7 else t, get(i)) for t, i in idx.items() if get(i) is not None)


def parse_ust(raw: bytes) -> pd.DataFrame:
    """US Treasury CSV -> DataFrame (index datum, sloupce 1M…30Y)."""
    df = pd.read_csv(io.BytesIO(raw))
    df["Date"] = pd.to_datetime(df["Date"], format="%m/%d/%Y")
    df = df.set_index("Date").rename(columns=lambda c: UST_COLS.get(c.replace(" YR", " Yr"), c))
    cols = [c for c in UST_COLS.values() if c in df.columns]
    return df[cols].apply(pd.to_numeric, errors="coerce").sort_index()


def ecb_curve(series: dict[str, pd.Series]) -> pd.DataFrame:
    cols = {}
    for k, s in series.items():
        m = re.search(r"SR_(\d+[MY])$", k)
        if m:
            cols[m[1]] = s
    return pd.DataFrame(cols)[[t for t in YC_TENORS if t in cols]].sort_index() if cols else pd.DataFrame()


def shiller_link(html: str) -> str | None:
    m = re.search(r"""(?:https?:)?//[^"'\s<>]+?ie_data\.xls[^"'\s<>]*""", html)
    if not m:
        return None
    u = m[0].replace("&amp;", "&")
    return "https:" + u if u.startswith("//") else u


def parse_shiller(df: pd.DataFrame) -> pd.DataFrame:
    """List „Data“ z ie_data.xls (bez hlavičky) -> DataFrame (index měsíc, sloupce cape, gs10)."""
    head = df.head(12).apply(lambda c: " ".join(str(x) for x in c if not pd.isna(x)))
    cape = next((i for i, h in head.items() if "CAPE" in h and "TR" not in h and "Yield" not in h), None)
    gs10 = next((i for i, h in head.items() if "GS10" in h), None)
    if cape is None:
        raise ValueError("Shiller: sloupec CAPE nenalezen")
    rows = []
    for _, r in df.iterrows():
        try:
            x = float(r.iloc[0]); v = float(r[cape])
        except (TypeError, ValueError):
            continue
        if not 1800 < x < 2200 or v != v:
            continue
        y = int(x); mo = int(round((x - y) * 100))
        if 1 <= mo <= 12:
            g = pd.to_numeric(r[gs10], errors="coerce") if gs10 is not None else None
            rows.append((pd.Timestamp(y, mo, 1), v, g))
    out = pd.DataFrame(rows, columns=["date", "cape", "gs10"]).set_index("date")
    return out[~out.index.duplicated(keep="last")].sort_index()


def parse_kalshi(j: dict, now: datetime | None = None) -> dict | None:
    """Nejbližší zasedání Fedu z KXFEDDECISION; None, pokud ceny nejsou věrohodné."""
    now = now or datetime.now(timezone.utc)
    ev: dict[str, list] = {}
    for m in j.get("markets", []):
        try:
            ct = datetime.fromisoformat(m["close_time"].replace("Z", "+00:00"))
        except Exception:
            continue
        if ct > now:
            ev.setdefault(m["event_ticker"], []).append((ct, m))
    if not ev:
        return None
    et = min(ev, key=lambda e: min(c for c, _ in ev[e]))
    out, total = [], 0.0
    for ct, m in ev[et]:
        def f(k):
            try:
                return float(m.get(k + "_dollars") if m.get(k + "_dollars") is not None else m[k] / 100)
            except Exception:
                return None
        b, a, last = f("yes_bid"), f("yes_ask"), f("last_price")
        p = (a + b) / 2 if a is not None and b is not None and a - b <= 0.10 else last
        if p is None:
            return None
        lab = m.get("yes_sub_title") or m.get("subtitle") or m.get("ticker")
        out.append({"label": FED_LABEL.get(lab, lab), "p": p})
        total += p
    if len(out) < 3 or not 0.8 <= total <= 1.25:  # nelikvidní / nesmyslné ceny -> nezobrazovat
        return None
    for o in out:
        o["p"] = round(100 * o["p"] / total, 1)
    out.sort(key=lambda o: -o["p"])
    meet = min(c for c, _ in ev[et])
    return {"event": et, "date": meet.date().isoformat(), "outcomes": out,
            "src": "Kalshi (trh s predikcemi, střed nabídky a poptávky, normalizováno na 100 %)"}


# ======================= odvozené výpočty =======================
def cpi_index(mm: pd.Series, start: str = "2015-01-01") -> pd.Series:
    """Řetězení m/m přírůstků (v %) do indexu (start = 100). Zaokrouhlení ČSÚ na 0,1 % -> drobná odchylka."""
    mm = mm[mm.index >= pd.Timestamp(start)].sort_index()
    if not len(mm):
        return empty()
    idx = (1 + mm / 100).cumprod() * 100
    base = pd.Series([100.0], index=[mm.index[0] - pd.offsets.MonthBegin(1)])
    return pd.concat([base, idx])


def monthly_pairs(s: pd.Series, d: int = 3) -> list:
    return [[t.strftime("%Y-%m"), round(float(v), d)] for t, v in s.dropna().items()]


def step_daily(s: pd.Series, until: pd.Timestamp) -> pd.Series:
    """Řada jen v dnech změn -> denní schod do `until`."""
    s = s.sort_index()
    return s.reindex(pd.date_range(s.index[0], max(until, s.index[-1]), freq="D")).ffill()


def last_change(s: pd.Series) -> tuple[str | None, float | None]:
    """Datum poslední změny hodnoty a předchozí hodnota (u řad jen v dnech změn i u denních)."""
    s = s.dropna()
    ch = s[s.diff().fillna(0).abs() > 1e-9]
    if not len(ch):
        return None, None
    d = ch.index[-1]
    return str(d.date()), float(s[s.index < d].iloc[-1])


def tile(tid: str, name: str, s: pd.Series, src: str, freq: str, policy: bool = False,
         today: pd.Timestamp | None = None) -> dict | None:
    s = s.dropna().sort_index()
    if not len(s):
        return None
    today = today or pd.Timestamp.now().normalize()
    v, last = float(s.iloc[-1]), s.index[-1]
    full = step_daily(s, today) if policy else s
    y1 = full[full.index <= full.index[-1] - pd.DateOffset(years=1)]
    t = {"id": tid, "name": name, "value": v, "date": str(last.date()), "unit": "%", "src": src, "freq": freq,
         "chg": None if len(s) < 2 else v - float(s.iloc[-2]),
         "chg_1y": None if not len(y1) else v - float(y1.iloc[-1])}
    if policy:
        t["changed"], t["prev"] = last_change(s)
        t["chg"] = None if t["prev"] is None else v - t["prev"]
    sp = full[full.index >= full.index[-1] - pd.DateOffset(years=1)]
    if freq == "D" or policy:
        sp = sp.resample("W").last().dropna()
    t["spark"] = [round(float(x), 3) for x in sp]
    return t


def curve_snapshot(df: pd.DataFrame) -> dict | None:
    df = df.dropna(how="all")
    if not len(df):
        return None
    d = df.index[-1]
    prev = df[df.index <= d - pd.DateOffset(years=1)].dropna(how="all")
    now = df.iloc[-1]
    out = {"date": str(d.date()), "tenors": list(df.columns), "now": [None if pd.isna(x) else round(float(x), 3) for x in now]}
    if len(prev):
        out["ago_date"] = str(prev.index[-1].date())
        out["ago"] = [None if pd.isna(x) else round(float(x), 3) for x in prev.iloc[-1]]
    if "10Y" in df.columns and "2Y" in df.columns and pd.notna(now["10Y"]) and pd.notna(now["2Y"]):
        sl = float(now["10Y"] - now["2Y"])
        out["slope_10_2"] = round(sl, 3)
        out["shape"] = "inverzní" if sl < -0.1 else "plochá" if sl < 0.25 else "rostoucí (normální)"
    return out


def cape_summary(sh: pd.DataFrame, us10: float | None, real10: float | None) -> dict | None:
    c = sh["cape"].dropna()
    c = c[c.index >= pd.Timestamp("1881-01-01")]
    if len(c) < 120:
        return None
    v = float(c.iloc[-1])
    pct = float(((c < v).sum() + 0.5 * (c == v).sum()) / len(c) * 100)
    ey = 100 / v
    sp = c[c.index >= c.index[-1] - pd.DateOffset(years=10)]
    out = {"value": round(v, 2), "date": c.index[-1].strftime("%Y-%m"), "pct": round(pct), "median": round(float(c.median()), 1),
           "max": round(float(c.max()), 1), "ey": round(ey, 2), "since": c.index[0].year,
           "spark": [round(float(x), 2) for x in sp.iloc[::3]],
           "src": "Robert J. Shiller, ie_data.xls (shillerdata.com); US 10Y a reálný 10Y: US Treasury",
           "note": ("Vysoké CAPE historicky souviselo s nižšími výnosy akcií v dalších ~10 letech. "
                    "Není to časovač trhu – drahý trh může zdražovat roky. Jen USA (S&P 500).")}
    if us10 is not None:
        out["us10"], out["ey_minus_10y"] = us10, round(ey - us10, 2)
    if real10 is not None:
        out["real10"], out["ey_minus_real10"] = real10, round(ey - real10, 2)
    return out


# ======================= cache + síť =======================
class Store:
    """CSV cache v data/czmacro/ + meta (kdy se co naposledy stahovalo)."""

    def __init__(self, d, fast: bool, today: str):
        self.d, self.fast, self.today = d, fast, today
        self.meta = read_json(d / "meta.json", {}) or {}
        self.err: dict[str, str] = {}

    def due(self, key: str, days: int = 1) -> bool:
        if self.fast:
            return False
        last = self.meta.get(key)
        return not last or (datetime.fromisoformat(self.today) - datetime.fromisoformat(last)).days >= days

    def load(self, key: str) -> pd.Series:
        p = self.d / f"{key}.csv"
        if not p.exists():
            return empty()
        df = pd.read_csv(p, parse_dates=["date"])
        return df.set_index("date")["value"].astype(float)

    def save(self, key: str, s: pd.Series):
        self.d.mkdir(parents=True, exist_ok=True)
        s.rename("value").rename_axis("date").to_csv(self.d / f"{key}.csv", float_format="%.6g")

    def series(self, key: str, fetch, days: int = 1) -> pd.Series:
        """fetch() -> nová řada; sloučí se s cache (nová data mají přednost)."""
        old = self.load(key)
        if not self.due(key, days):
            return old
        try:
            new = fetch().dropna()
            if not len(new):
                raise ValueError("prázdná data")
            s = pd.concat([old[old.index < new.index[0]], new]) if len(old) else new
            self.save(key, s)
            self.meta[key] = self.today
            return s
        except Exception as e:
            log(f"czmacro {key}: {e}")
            self.err[key] = str(e)[:200]
            return old

    def frame(self, key: str, fetch, days: int = 1) -> pd.DataFrame:
        p = self.d / f"{key}.csv"
        old = pd.read_csv(p, parse_dates=["date"], index_col="date") if p.exists() else pd.DataFrame()
        if not self.due(key, days):
            return old
        try:
            new = fetch().dropna(how="all")
            if not len(new):
                raise ValueError("prázdná data")
            df = pd.concat([old[old.index < new.index[0]], new]) if len(old) else new
            df = df[df.index >= df.index[-1] - pd.DateOffset(years=4)]  # křivky stačí 4 roky
            self.d.mkdir(parents=True, exist_ok=True)
            df.rename_axis("date").to_csv(p, float_format="%.6g")
            self.meta[key] = self.today
            return df
        except Exception as e:
            log(f"czmacro {key}: {e}")
            self.err[key] = str(e)[:200]
            return old


def _get(url: str, timeout: int = 30) -> bytes:
    return http_get(url, headers=UA, timeout=timeout, retries=2)


def _ecb(key: str, start: str) -> bytes:
    return _get(f"{ECB}{key}?startPeriod={start}&format=csvdata&detail=dataonly", timeout=40)


def _fred(sid: str, start: str) -> pd.Series:
    return parse_fred(_get(FRED.format(sid=sid, start=start)))


def fetch_ust(years: list[int], kind: str = "daily_treasury_yield_curve") -> pd.DataFrame:
    got, err = [], None
    for y in years:
        try:
            got.append(parse_ust(_get(UST.format(y=y).replace("daily_treasury_yield_curve", kind))))
        except Exception as e:          # začátkem ledna soubor nového roku ještě není
            err = e
    if not got:
        raise err or ValueError("prázdná data")
    return pd.concat(got).sort_index()


def first(*fetchers) -> pd.Series:
    """První zdroj, který vrátí data (vydavatel, pak FRED – ten z GitHub Actions většinou neodpovídá)."""
    err = None
    for f in fetchers:
        try:
            s = f().dropna()
            if len(s):
                return s
        except Exception as e:
            err = e
    raise err or ValueError("prázdná data")


def fetch_shiller() -> pd.Series:
    import xlrd  # noqa: F401  (volitelná závislost pro .xls; bez ní CAPE prostě chybí)
    link = shiller_link(_get(SHILLER).decode("utf-8", errors="replace"))
    if not link:
        raise ValueError("odkaz na ie_data.xls nenalezen")
    raw = _get(link, timeout=60)
    df = pd.read_excel(io.BytesIO(raw), sheet_name="Data", header=None, engine="xlrd")
    return parse_shiller(df)


# ======================= alerty =======================
def cb_alerts(tiles: list[dict], today: pd.Timestamp, days: int = 7) -> dict[str, str]:
    out = {}
    for t in tiles:
        if t["id"] not in POLICY or not t.get("changed") or t.get("prev") is None:
            continue
        d = pd.Timestamp(t["changed"])
        if timedelta(0) <= today - d <= timedelta(days=days) or d > today:
            f = lambda x: f"{x:.2f}".replace(".", ",")
            smer = "zvýšila" if t["value"] > t["prev"] else "snížila"
            out[f"cb_rate:{t['id']}:{t['changed']}"] = (
                f"{POLICY[t['id']]} {smer} sazbu: {f(t['prev'])} % → {f(t['value'])} % (platí od {d.day}. {d.month}. {d.year})")
    return out


# ======================= run =======================
def run(ctx: dict) -> dict:
    today_ts = pd.Timestamp(datetime.now(timezone.utc).date())
    st = Store(ctx["data"] / "czmacro", ctx.get("fast", False), str(today_ts.date()))
    y5 = str(today_ts.year - 5)
    tiles, out = [], {"generated": now_iso()}

    def add(*a, **k):
        try:
            t = tile(*a, today=today_ts, **k)
            if t:
                tiles.append(t)
        except Exception as e:
            log(f"czmacro tile {a[0]}: {e}")
            st.err[a[0]] = str(e)[:200]

    # --- sazby ---
    cnb = st.series("cnb_repo", lambda: parse_cnb_repo(_get(CNB_REPO)))
    add("cnb", "Repo sazba ČNB (2T)", cnb, "ČNB – vývoj 2T repo sazby", "change", policy=True)
    dfr = st.series("ecb_dfr", lambda: parse_ecb_csv(_ecb("FM/B.U2.EUR.4F.KR.DFR.LEV", "1999-01")).popitem()[1])
    add("ecb", "Depozitní sazba ECB", dfr, "ECB Data Portal FM.B.U2.EUR.4F.KR.DFR.LEV", "change", policy=True)
    fed = st.series("fed_upper", lambda: first(lambda: nyfed_effr(y5 + "-01-01")["upper"],
                                                 lambda: _fred("DFEDTARU", y5 + "-01-01")))
    add("fed", "Fed – horní mez sazby", fed, "New York Fed (EFFR, cílové pásmo), záloha FRED DFEDTARU", "change", policy=True)
    estr = st.series("estr", lambda: parse_ecb_csv(_ecb("EST/B.EU000A2X2A25.WT", y5)).popitem()[1])
    add("estr", "€STR (přes noc, EUR)", estr, "ECB Data Portal EST.B.EU000A2X2A25.WT", "D")

    # --- inflace ---
    def csu():
        yy, mm = parse_csu_cpi(_get(CSU_CPI, timeout=60))
        if len(mm):
            st.save("cpi_cz_mm", mm)
        return yy
    cz_yy = st.series("cpi_cz_yy", csu)
    add("cpi_cz", "Inflace ČR (CPI, meziročně)", cz_yy, "ČSÚ DataStat CEN0101HT02", "M")
    ea = st.series("hicp_ea", lambda: parse_eurostat(_get(EUROSTAT.format(geo="EA", unit="RCH_A", since=str(today_ts.year - 3) + "-01"))))
    add("hicp_ea", "Inflace eurozóny (HICP, meziročně)", ea, "Eurostat prc_hicp_minr (EA, RCH_A)", "M")
    cz10 = st.series("cz10y", lambda: first(
        lambda: parse_ecb_csv(_ecb("IRS/M.CZ.L.L40.CI.0000.CZK.N.Z", "2010-01")).popitem()[1],
        lambda: _fred("IRLTLT01CZM156N", "2010-01-01")))
    add("cz10y", "Výnos 10Y dluhopisu ČR", cz10, "ECB Data Portal IRS (měsíční průměr), záloha FRED", "M")

    # --- vklady domácností ---
    dep, dep_src = empty(), None
    for key, label in MIR_KEYS:
        dep = st.series("mir_" + key.split(".")[3].lower(), lambda key=key: parse_ecb_csv(_ecb("MIR/" + key, "2015-01")).popitem()[1])
        if len(dep):
            dep_src = f"ECB Data Portal MIR.{key} – {label} (CZK, % p.a.)"
            break
    if len(dep):
        add("dep_cz", "Sazba nových vkladů domácností (CZK)", dep, dep_src, "M")

    out["tiles"] = tiles
    cmm = st.load("cpi_cz_mm")
    if not len(cmm):  # záloha: Eurostat HICP CZ m/m
        cmm = st.series("hicp_cz_mm", lambda: parse_eurostat(_get(EUROSTAT.format(geo="CZ", unit="RCH_M", since="2015-01"))))
    out["cpi_cz"] = monthly_pairs(cpi_index(cmm))
    out["cpi_cz_src"] = "ČSÚ DataStat CEN0101HT02 – řetězené meziměsíční přírůstky, prosinec 2014 = 100 (aproximace)"
    out["deposit_rate_cz"] = monthly_pairs(dep[dep.index >= pd.Timestamp("2015-01-01")])
    out["deposit_rate_cz_src"] = dep_src

    # --- výnosové křivky ---
    curves, ust = {}, pd.DataFrame()
    try:
        ust = st.frame("curve_us", lambda: fetch_ust(
            [today_ts.year - 1, today_ts.year] if today_ts.month == 1 or not (st.d / "curve_us.csv").exists() else [today_ts.year]))
        c = curve_snapshot(ust) if not ust.empty else None
        if c:
            curves["us"] = {**c, "name": "USA – Treasury (par yield)", "src": "U.S. Department of the Treasury"}
    except Exception as e:
        st.err["curve_us"] = str(e)[:200]
    try:
        key = "YC/B.U2.EUR.4F.G_N_A.SV_C_YM." + "+".join("SR_" + t for t in YC_TENORS)
        eac = st.frame("curve_ea", lambda: ecb_curve(parse_ecb_csv(_ecb(key, str(today_ts.year - 1) + "-" + f"{today_ts.month:02d}"))))
        c = curve_snapshot(eac) if not eac.empty else None
        if c:
            curves["ea"] = {**c, "name": "Eurozóna – AAA státní dluhopisy (spot)", "src": "ECB Data Portal YC (G_N_A, SV_C_YM)"}
    except Exception as e:
        st.err["curve_ea"] = str(e)[:200]
    out["curves"] = curves

    # --- CAPE (1× týdně; Shiller aktualizuje zhruba měsíčně) ---
    try:
        cp = ctx["data"] / "czmacro" / "shiller.csv"
        sh = pd.read_csv(cp, parse_dates=["date"], index_col="date") if cp.exists() else pd.DataFrame()
        if st.due("shiller", 7):
            try:
                sh = fetch_shiller()
                st.d.mkdir(parents=True, exist_ok=True)
                sh.rename_axis("date").to_csv(cp, float_format="%.6g")
                st.meta["shiller"] = st.today
            except Exception as e:
                log(f"czmacro shiller: {e}")
                st.err["shiller"] = str(e)[:200]
                st.meta["shiller"] = st.today  # neopakovat každý build; zkusí se za týden
        us10 = st.series("us10y", lambda: ust["10Y"] if not ust.empty else _fred("DGS10", y5 + "-01-01"))
        r10 = st.series("us10y_real", lambda: first(
            lambda: fetch_ust([today_ts.year - 1, today_ts.year], "daily_treasury_real_yield_curve")["10Y"],
            lambda: _fred("DFII10", y5 + "-01-01")))
        if len(sh):
            out["cape"] = cape_summary(sh, float(us10.iloc[-1]) if len(us10) else None,
                                       float(r10.iloc[-1]) if len(r10) else None)
    except Exception as e:
        st.err["cape"] = str(e)[:200]

    # --- Fed: pravděpodobnosti z Kalshi (volitelné, jen 1× denně, jinak z cache) ---
    kp = ctx["data"] / "czmacro" / "fed_odds.json"
    odds = read_json(kp, None)
    if st.due("kalshi"):
        try:
            odds = parse_kalshi(json.loads(_get(KALSHI, timeout=20)))
            write_json(kp, odds or {}, compact=False)
            st.meta["kalshi"] = st.today
        except Exception as e:
            st.err["kalshi"] = str(e)[:200]
    if odds and odds.get("date", "") >= str(today_ts.date()):
        out["fed_odds"] = odds

    # --- alerty ---
    try:
        from .alerts import load_rules, rule
        r = rule(load_rules(), "cb_rate_change")
        if r:
            ctx.setdefault("alerts", {}).update(cb_alerts(tiles, today_ts, int(r.get("days", 7))))
    except Exception as e:
        log(f"czmacro alerts: {e}")

    out["errors"] = st.err
    out["disclaimer"] = "Jen informace, ne investiční doporučení. Měsíční ukazatele mají datum posledního zveřejněného měsíce."
    write_json(ctx["out"] / "x_czmacro.json", out)
    if not ctx.get("fast"):
        write_json(st.d / "meta.json", st.meta, compact=False)
    return {"ok": len(tiles) >= 3, "src": "ČNB, ECB, ČSÚ, Eurostat, FRED, US Treasury, Shiller, Kalshi",
            "failed": sorted(st.err), "tiles": len(tiles)}
