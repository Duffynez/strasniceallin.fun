"""„Teploměr“ tržního rizika: pár transparentních ukazatelů a jejich historický percentil.

Každý ukazatel -> hodnota, percentil v historii (od 2006, kde je k dispozici), „rizikový percentil“
(0 = nejklidnější, 100 = nejvíc stresu), zóna a jedna česká věta. Celkové skóre = průměr rizikových
percentilů ukazatelů s dlouhou historií, zaokrouhlený na 5 bodů. NENÍ to signál k nákupu ani prodeji.

FRED řady se cachují v data/marketcal/fred_<ID>.csv; stahuje se max. 1× denně a jen přírůstek.
"""
from __future__ import annotations

import io
from datetime import datetime, timezone

import pandas as pd

from .util import http_get, log, now_iso, read_json, write_json

UA = {"User-Agent": "invest-dashboard/1.0 (personal, non-commercial)"}
START = "2006-01-01"
ZONES = [(25, "klid"), (75, "normál"), (90, "napětí"), (101, "stres")]
DISCLAIMER = ("Popisuje, jak napjatý je trh dnes ve srovnání s historií. Není to předpověď ani signál "
              "k nákupu nebo prodeji – stres na trhu bývá často i dobou nízkých cen.")

# id, název, FRED řada, jednotka, invert (nižší hodnota = víc rizika), započítat do skóre
INDICATORS = [
    ("vix", "VIX (očekávaná volatilita S&P 500)", "VIXCLS", "", False, True),
    ("credit", "Kreditní přirážka Baa – 10Y", "BAA10Y", "p.b.", False, True),
    ("hy", "HY spread (rizikové dluhopisy)", "BAMLH0A0HYM2", "p.b.", False, False),  # FRED drží jen ~3 roky (licence ICE)
    ("curve", "Výnosová křivka 10Y – 2Y", "T10Y2Y", "p.b.", True, True),
    ("nfci", "Finanční podmínky (NFCI, Chicago Fed)", "NFCI", "", False, True),
    ("dd", "S&P 500: propad od maxima", "SP500", "%", True, True),  # hlubší propad = víc rizika
]


def zone(risk_pct: float | None) -> str | None:
    if risk_pct is None:
        return None
    return next(z for lim, z in ZONES if risk_pct < lim)


def percentile(hist: pd.Series, v: float) -> float:
    """Podíl historie pod hodnotou v (shody se počítají napůl) v %."""
    h = hist.dropna()
    if not len(h):
        return float("nan")
    return float(((h < v).sum() + 0.5 * (h == v).sum()) / len(h) * 100)


STALE_DAYS = 21        # NFCI vychází týdně se zpožděním; cokoli staršího už o dnešku nic neříká
NFCI_CSV = "https://www.chicagofed.org/-/media/publications/nfci/nfci-data-series-csv.csv"


def parse_nfci(raw: bytes) -> pd.Series:
    """CSV z Chicago Fed: první sloupec = pátek, sloupec NFCI = index."""
    df = pd.read_csv(io.BytesIO(raw))
    s = pd.to_numeric(df["NFCI"], errors="coerce")
    s.index = pd.to_datetime(df.iloc[:, 0], errors="coerce")
    return s[s.index.notna()].dropna().sort_index()


def from_publisher(cache_dir, sid: str, s: pd.Series) -> tuple[pd.Series, str | None]:
    """Když FRED neodpovídá: křivka 10Y–2Y z US Treasury (stahuje x_czmacro), NFCI přímo z Chicago Fed."""
    try:
        if sid == "T10Y2Y":
            c = pd.read_csv(cache_dir.parent / "czmacro" / "curve_us.csv", parse_dates=["date"], index_col="date")
            new, src = (c["10Y"] - c["2Y"]).dropna(), "US Treasury"
        elif sid == "NFCI":
            new, src = parse_nfci(http_get(NFCI_CSV, headers=UA, timeout=25, retries=1)), "Chicago Fed"
        else:
            return s, None
        new = new[new.index > s.index[-1]] if len(s) else new
        return (pd.concat([s, new]), src) if len(new) else (s, None)
    except Exception as e:
        log(f"risk {sid} od vydavatele: {e}")
        return s, None


def drawdown(s: pd.Series) -> pd.Series:
    return s / s.cummax() - 1


# ---------------- FRED cache ----------------
def _parse(raw: bytes) -> pd.Series:
    df = pd.read_csv(io.BytesIO(raw))
    df.columns = ["date", "value"]
    df["date"] = pd.to_datetime(df["date"])
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    return df.dropna().set_index("date")["value"]


def load_cached(cache_dir, sid: str) -> pd.Series:
    p = cache_dir / f"fred_{sid}.csv"
    if not p.exists():
        return pd.Series(dtype=float)
    return _parse(p.read_bytes())


def update_series(cache_dir, sid: str, fast: bool, meta: dict, today: str) -> pd.Series:
    s = load_cached(cache_dir, sid)
    if fast or meta.get(sid) == today:
        return s
    start = (s.index[-1] - pd.Timedelta(days=30)).strftime("%Y-%m-%d") if len(s) else START
    try:
        raw = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}",
                       headers=UA, timeout=25, retries=2)
        new = _parse(raw)
        if len(new):
            s = pd.concat([s[s.index < new.index[0]], new]) if len(s) else new
        cache_dir.mkdir(parents=True, exist_ok=True)
        s.rename("value").rename_axis("date").to_csv(cache_dir / f"fred_{sid}.csv", float_format="%.6g")
        meta[sid] = today
    except Exception as e:
        log(f"risk FRED {sid}: {e}")
    return s


# FRED má den zpoždění; pokud už máme novější close z Yahoo (makro panel), doplní se jen v paměti
FRESH = {"VIXCLS": "^VIX", "SP500": "^GSPC"}


def with_yahoo(s: pd.Series, sym: str | None, load=None) -> tuple[pd.Series, bool]:
    if not sym or not len(s):
        return s, False
    try:
        if load is None:
            from .prices import load
        df = load(sym)
        c = df["close"].dropna() if df is not None else pd.Series(dtype=float)
        c.index = pd.to_datetime(c.index)
        new = c[c.index > s.index[-1]]
        return (pd.concat([s, new.astype(float)]), True) if len(new) else (s, False)
    except Exception as e:
        log(f"risk yahoo {sym}: {e}")
        return s, False


# ---------------- šíře trhu z watchlistu ----------------
def breadth_history(rows: list[dict], load=None) -> pd.Series:
    """% tickerů nad SMA200 v čase (z data/prices). Krátká historie (~1 rok), proto jen informativně."""
    if load is None:
        from .prices import load
    flags = {}
    for r in rows:
        try:
            df = load(r["symbol"])
        except Exception:
            df = None
        if df is None or len(df) < 220:
            continue
        c = df["close"].astype(float)
        sma = c.rolling(200).mean()
        flags[r["symbol"]] = (c > sma).astype(float).where(sma.notna())
    if not flags:
        return pd.Series(dtype=float)
    f = pd.DataFrame(flags).sort_index().ffill(limit=5).astype(float)
    n = f.notna().sum(axis=1)
    ok = n >= 3
    return f.sum(axis=1)[ok] / n[ok] * 100


# ---------------- texty ----------------
def _fmt(v: float, d: int = 1) -> str:
    return f"{v:.{d}f}".replace(".", ",").replace("-", "−")


def sentence(iid: str, v: float, z: str, pct: float) -> str:
    p = f"{round(pct):d}"
    if iid == "vix":
        mo = v / 12 ** 0.5
        return f"Trh čeká pohyb S&P 500 zhruba ±{_fmt(mo, 0)} % za měsíc; vyšší VIX než dnes byl v {100 - int(p)} % dní."
    if iid == "credit":
        return f"Kolik si věřitelé řeknou navíc za půjčku firmám se slabším ratingem; dnes víc než v {p} % dní od 2006."
    if iid == "hy":
        return f"Přirážka u nejrizikovějších firemních dluhopisů; FRED dává jen ~3 roky historie, proto se do skóre nepočítá."
    if iid == "curve":
        if v < 0:
            return "Krátké sazby jsou nad dlouhými (inverze) – v minulosti to předcházelo recesím, ale s ročním i delším zpožděním."
        return f"Křivka je {'plochá' if v < 0.5 else 'normálně rostoucí'}; čím plošší nebo invertovaná, tím větší opatrnost trhu dluhopisů."
    if iid == "nfci":
        return ("Financování je " + ("volnější" if v < 0 else "napjatější") + " než dlouhodobý průměr (0); "
                f"utaženější podmínky byly v {100 - int(p)} % týdnů.")
    if iid == "dd":
        return ("S&P 500 je na historickém maximu nebo těsně pod ním." if v > -2 else
                f"S&P 500 je {_fmt(-v, 1)} % pod svým maximem; hlubší propad byl jen v {p} % dní za 10 let.")
    if iid == "breadth":
        return f"Nad 200denním průměrem je {_fmt(v, 0)} % tvých tickerů – čím méně, tím širší je pokles napříč trhem."
    return ""


def indicator(iid, name, s: pd.Series, unit: str, invert: bool, in_score: bool, src: str,
              years: int = 20, value: float | None = None) -> dict | None:
    s = s.dropna()
    if len(s) < 20:
        return None
    last = s.index[-1]
    hist = s[s.index >= last - pd.DateOffset(years=years)]
    v = float(s.iloc[-1]) if value is None else float(value)
    pct = percentile(hist, v)
    risk = 100 - pct if invert else pct
    short = (hist.index[-1] - hist.index[0]).days < 365 * 5
    sp = s[s.index >= last - pd.DateOffset(years=1)].resample("W").last().dropna()
    return {"id": iid, "name": name, "value": round(v, 3), "unit": unit, "date": str(last.date()),
            "pct": round(pct), "risk_pct": round(risk), "zone": None if short else zone(risk),
            "text": sentence(iid, v, zone(risk), pct),
            "window": f"{hist.index[0].year}–{last.year}", "short_history": short,
            "in_score": in_score and not short, "src": src,
            "spark": [round(float(x), 3) for x in sp]}


def score(ind: list[dict]) -> dict:
    used = [i["risk_pct"] for i in ind if i.get("in_score")]
    if len(used) < 3:
        return {"score": None, "zone": None, "n": len(used)}
    sc = sum(used) / len(used)
    return {"score": int(5 * round(sc / 5)), "zone": zone(sc), "n": len(used)}


ZONE_ORDER = [z for _, z in ZONES]


def risk_alert(sc: dict, rule_cfg: dict | None = "load") -> dict[str, str]:
    """Upozornění {klíč: text}, když teploměr dosáhne zóny z pravidla `{type: risk_zone, zone: stres}`.

    Klíč je stabilní (`risk_zone:<prah>`), edge-trigger a cooldown zařídí alerts.run – zpráva tedy
    přijde při VSTUPU do zóny, ne každý den, kdy v ní trh je.
    """
    if rule_cfg == "load":
        from .alerts import load_rules, rule
        rule_cfg = rule(load_rules(), "risk_zone")
    if not rule_cfg or sc.get("zone") not in ZONE_ORDER:
        return {}
    thr = str(rule_cfg.get("zone", "stres"))
    if thr not in ZONE_ORDER:
        log(f"risk alert: neznámá zóna {thr!r} (povolené: {', '.join(ZONE_ORDER)})")
        return {}
    if ZONE_ORDER.index(sc["zone"]) < ZONE_ORDER.index(thr):
        return {}
    return {f"risk_zone:{thr}": (f"Teploměr rizika: {sc['zone'].upper()} (skóre {sc['score']}/100) – trh je napjatější "
                                 f"než obvykle. Jen informace, ne signál k nákupu/prodeji.")}


def run(ctx: dict) -> dict:
    cache_dir = ctx["data"] / "marketcal"
    meta_p = cache_dir / "fred_meta.json"
    meta = read_json(meta_p, {}) or {}
    today = datetime.now(timezone.utc).date().isoformat()
    fast = ctx.get("fast", False)
    ind, failed = [], []
    for iid, name, sid, unit, inv, in_sc in INDICATORS:
        s = update_series(cache_dir, sid, fast, meta, today)
        if not len(s):
            failed.append(sid)
            continue
        src = f"FRED {sid}"
        if not fast and (pd.Timestamp(today) - s.index[-1]).days > 5:
            s, pub = from_publisher(cache_dir, sid, s)
            if pub:
                src += f" + {pub} (poslední dny)"
        s, fresher = with_yahoo(s, FRESH.get(sid))
        if fresher:
            src += f" + Yahoo {FRESH[sid]} (poslední den)"
        if iid == "dd":
            s = drawdown(s) * 100
            src += " (FRED drží 10 let)"
        it = indicator(iid, name, s, unit, inv, in_sc, src)
        if it:
            if (pd.Timestamp(today) - s.index[-1]).days > STALE_DAYS:
                it["stale"], it["in_score"] = True, False      # starý údaj do dnešního skóre nepatří
                failed.append(sid)
            ind.append(it)
    if not fast or meta:
        write_json(meta_p, meta, compact=False)
    # šíře trhu: dnešek z ctx["rows"] (m.above_sma200), historie z cen ve watchlistu
    # bez násobených produktů (opakují podklad), VIX, měn a krypta – ty o šíři akciového trhu nic neříkají
    rows = [r for r in ctx.get("rows", []) if (r.get("m") or {}).get("above_sma200") is not None
            and r.get("leverage") in (None, "", 1) and r.get("symbol") != "^VIX"
            and (r.get("type") or "").upper() not in ("CURRENCY", "CRYPTOCURRENCY", "FUTURE")]
    if len(rows) >= 3:
        now_v = 100 * sum(bool(r["m"]["above_sma200"]) for r in rows) / len(rows)
        try:
            bh = breadth_history(rows)
        except Exception as e:
            log(f"risk breadth: {e}")
            bh = pd.Series(dtype=float)
        if len(bh) >= 20:
            it = indicator("breadth", f"Šíře: tickery nad SMA200 ({len(rows)})", bh, "%", True, False,
                           "watchlist (data/prices)", value=now_v)
        else:
            it = {"id": "breadth", "name": f"Šíře: tickery nad SMA200 ({len(rows)})", "value": now_v, "unit": "%",
                  "pct": None, "risk_pct": None, "zone": None, "in_score": False, "window": None, "src": "watchlist", "spark": [],
                  "text": sentence("breadth", now_v, "", 50)}
        ind.append(it)
    sc = score(ind)
    try:
        ctx.setdefault("alerts", {}).update(risk_alert(sc))
    except Exception as e:  # alert nikdy neshodí teploměr
        log(f"risk alert: {e}")
    out = {"generated": now_iso(), **sc, "indicators": ind, "zones": [[0, 25, "klid"], [25, 75, "normál"],
           [75, 90, "napětí"], [90, 100, "stres"]], "disclaimer": DISCLAIMER,
           "method": ("Percentil = kolik procent dní v historii (od 2006, S&P 500 10 let) mělo nižší hodnotu. "
                      "Rizikový percentil je u výnosové křivky a šíře trhu obrácený (méně = víc stresu). "
                      "Skóre = průměr rizikových percentilů ukazatelů s dlouhou historií, zaokrouhleno na 5.")}
    write_json(ctx["out"] / "x_risk.json", out)
    return {"ok": not failed or len(ind) >= 3, "src": "FRED, US Treasury, Chicago Fed (VIXCLS, BAA10Y, BAMLH0A0HYM2, T10Y2Y, NFCI, SP500) + watchlist",
            "score": sc["score"], "zone": sc["zone"], "failed": failed}
