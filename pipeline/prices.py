"""Denní ceny přes yfinance (Yahoo) – hromadně, inkrementálně, s validací.

Ukládá data/prices/<SYMBOL>.csv se sloupci:
    date, open, high, low, close, adj_close, volume, dividend, split
`close` je cena upravená jen o splity (tak ji dává Yahoo), `adj_close` i o dividendy
(total return). Když se v novém okně objeví split nebo dividenda, stáhne se celá
historie znovu, protože Yahoo zpětně přepočítá i starší řádky.
Když Yahoo selže nebo je pozadu, doplní poslední dny pipeline/fallback.py (pse.cz,
Coinbase/Binance, EODHD…); takové řádky jsou v data/fallback.json a Yahoo je později přepíše.
"""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pandas as pd

from .util import DATA, log, read_json, safe_name, write_json, now_iso

PRICES = DATA / "prices"
META = DATA / "meta.json"
BACKFILL = "backfill.json"           # vedle složky prices: {symbol: kdy se stahovala celá historie}
REFRESH_DAYS, REFRESH_MAX = 45, 25   # celou historii občas znovu: Yahoo některé dividendy a dny doplní až později
META_V = 2                         # zvýšit, když přibude pole z Yahoo info -> jednorázová obnova
COLS = ["open", "high", "low", "close", "adj_close", "volume", "dividend", "split"]


def _csv(symbol: str) -> Path:
    return PRICES / f"{safe_name(symbol)}.csv"


def load(symbol: str) -> pd.DataFrame | None:
    p = _csv(symbol)
    if not p.exists():
        return None
    df = pd.read_csv(p, parse_dates=["date"], index_col="date")
    return df if len(df) else None


def _normalize(raw: pd.DataFrame) -> pd.DataFrame:
    m = {"Open": "open", "High": "high", "Low": "low", "Close": "close",
         "Adj Close": "adj_close", "Volume": "volume", "Dividends": "dividend",
         "Stock Splits": "split"}
    df = raw.rename(columns=m)
    for c in COLS:
        if c not in df:
            df[c] = 0.0 if c in ("dividend", "split", "volume") else float("nan")
    df = df[COLS].copy()
    df.index = pd.to_datetime(df.index).tz_localize(None).normalize()
    df.index.name = "date"
    df = df[~df.index.duplicated(keep="last")]
    df["adj_close"] = df["adj_close"].fillna(df["close"])
    # validace: bez ceny / nekladná cena = pryč
    df = df[df["close"].notna() & (df["close"] > 0)]
    for c in ("open", "high", "low"):
        df[c] = df[c].where(df[c] > 0, df["close"])
    return df


def _download(symbols: list[str], period: str) -> dict[str, pd.DataFrame]:
    import yfinance as yf
    if not symbols:
        return {}
    get = lambda syms, threads: _split(yf.download(
        syms, period=period, interval="1d", auto_adjust=False, actions=True, group_by="ticker",
        threads=threads, progress=False, timeout=30), syms)
    out = get(symbols, True)
    # yfinance si při souběžném stahování občas zamkne vlastní cache („database is locked“) a náhodný
    # ticker vynechá -> pár chybějících zkusit ještě jednou po jednom; při výpadku Yahoo ne
    miss = [s for s in symbols if s not in out]
    if miss and len(miss) <= max(5, len(symbols) // 5):
        for s in miss:
            try:
                out.update(get([s], False))
            except Exception as e:
                log(f"ceny {s}: {e}")
    return out


def _split(raw: pd.DataFrame, symbols: list[str]) -> dict[str, pd.DataFrame]:
    out = {}
    meta = read_json(META, {}) or {}
    for s in symbols:
        try:
            sub = raw[s] if isinstance(raw.columns, pd.MultiIndex) else raw
            df = _normalize(sub.dropna(how="all"))
            if s.upper().endswith(".L"):
                if (meta.get(s) or {}).get("currency") in (None, "GBp", "GBP"):   # řady v USD a EUR pence nemají
                    df = fix_pence(df)
                df = fix_pence_dividends(df)
            if len(df):
                out[s] = df
        except KeyError:
            pass
    return out


def fix_pence(df: pd.DataFrame) -> pd.DataFrame:
    """Londýn: Yahoo občas kotuje některé dny v librách místo pencí (GBp) nebo naopak → skok ~100×.

    Najde denní skoky blízké 100× / 0,01× a přepočítá dotčené úseky na jednotku VĚTŠINY řádků
    (jednotka posledního dne může být sama chybná). Skutečný pád o 98 % za den je u ETP prakticky
    jen ukončení produktu, proto je hranice ±0,35 řádu kolem 100×. Když nová úroveň trvá už dva týdny, není to
    chyba, ale sloučení akcií (až 200:1) nebo nový produkt: aktuální ceny se nechají a opravuje se jen starší úsek.
    """
    if df is None or len(df) < 2:
        return df
    lg = np.log10(df["close"].astype(float))
    d = lg.diff().fillna(0)
    step = np.where((d - 2).abs() < 0.35, -2, np.where((d + 2).abs() < 0.35, 2, 0))
    if not step.any():
        return df
    cum = pd.Series(step, index=df.index).cumsum()
    k = int(np.flatnonzero(step)[-1])
    if len(df) - k >= 10 and cum.iloc[-1] != cum.mode().iloc[0]:
        return pd.concat([fix_pence(df.iloc[:k]), df.iloc[k:]])
    cum = cum - cum.mode().iloc[0]
    if not (cum != 0).any():
        return df
    f = 10.0 ** cum
    df = df.copy()
    for c in ("open", "high", "low", "close", "adj_close", "dividend"):
        if c in df:
            df[c] = df[c] * f
    return df


def fix_pence_dividends(df: pd.DataFrame) -> pd.DataFrame:
    """Londýnské akcie v pencích: Yahoo u nich odečítá dividendu v librách, tj. 100× menší, a výnos „vč. dividend“
    je pak skoro bez dividend. Když to u většiny výplat platí, spočítá se adj_close znovu z ceny a dividend."""
    if df is None or len(df) < 2 or "dividend" not in df:
        return df
    c, a = df["close"].to_numpy(float), df["adj_close"].to_numpy(float)
    dv = df["dividend"].fillna(0).to_numpy(float)
    at = [i for i in range(1, len(df)) if dv[i] > 0 and c[i - 1] > 0 and 0.002 < dv[i] / c[i - 1] < 0.5]
    bad = [i for i in at if 1 - (a[i - 1] / c[i - 1]) / (a[i] / c[i]) < 0.1 * dv[i] / c[i - 1]]
    if not at or len(bad) * 2 <= len(at):
        return df
    f = np.ones(len(df))
    for i in at:
        f[:i] *= 1 - dv[i] / c[i - 1]
    df = df.copy()
    df["adj_close"] = c * f
    return df


def keep_older(new: pd.DataFrame, old: pd.DataFrame | None) -> pd.DataFrame:
    """Zdroj vrátil nápadně kratší historii, než už máme (index PX: Yahoo dává jediný den) -> starší dny ponechat.
    Ceny se na novou řadu napojí poměrem ze společného dne, aby seděly i po splitu."""
    if old is None or not len(old) or not len(new) or len(new) >= 0.9 * len(old) or new.index[0] <= old.index[0]:
        return new
    head = old[old.index < new.index[0]].copy()
    both = new.index.intersection(old.index)
    if len(both):
        d = both[0]
        for cols, k in ((["open", "high", "low", "close", "dividend"], "close"), (["adj_close"], "adj_close")):
            r = float(new.at[d, k]) / float(old.at[d, k])
            if abs(r - 1) > 1e-4:
                head[cols] = head[cols].astype(float) * r
    return pd.concat([head, new]).sort_index()


# Typ a měna podle tvaru symbolu – jen když Yahoo meta chybí (bez sítě, nový ticker, výpadek).
def guess_type(symbol: str) -> str | None:
    s = (symbol or "").upper()
    if s.startswith("^"):
        return "INDEX"
    if s.endswith("=F"):
        return "FUTURE"
    if s.endswith("=X"):
        return "CURRENCY"
    if re.match(r"^[A-Z0-9]+-(USD|EUR|USDT|BTC|GBP|CZK)$", s):
        return "CRYPTOCURRENCY"
    return None


def with_guesses(meta: dict, symbols: list[str]) -> dict:
    """Kopie meta doplněná o odhad `currency` / `quote_type` tam, kde Yahoo nic nevrátilo.
    Odhadnutá měna má příznak `currency_guess: True`; quote_type je vždy VELKÝMI písmeny
    (EQUITY, ETF, INDEX, FUTURE, CURRENCY, CRYPTOCURRENCY, MUTUALFUND)."""
    from .fx import guess_currency
    out = {k: dict(v) for k, v in (meta or {}).items()}
    for s in symbols:
        m = out.setdefault(s, {})
        if not m.get("currency"):
            g = guess_currency(s)
            if g:
                m["currency"], m["currency_guess"] = g, True
        qt = m.get("quote_type") or guess_type(s)
        if qt:
            m["quote_type"] = str(qt).upper()
        if m.get("quote_type") == "EQUITY" and "UCITS ETF" in f"{m.get('name')} {m.get('short_name')}":
            m["quote_type"] = "ETF"            # Yahoo některé londýnské fondy vede jako akcie (MAGZ.L)
    return out


def _validate(symbol: str, df: pd.DataFrame) -> list[str]:
    """Varování (neblokují): skok > 40 % bez splitu, stará data."""
    warn = []
    if len(df) >= 2:
        r = df["close"].iloc[-1] / df["close"].iloc[-2] - 1
        if abs(r) > 0.4 and df["split"].iloc[-1] in (0, 1) and "-USD" not in symbol:
            ratio = df["close"].iloc[-2] / df["close"].iloc[-1]
            warn.append(f"skok {r:+.0%} – možný split ~{ratio:.1f}:1?")
    age = (pd.Timestamp.now().normalize() - df.index[-1]).days
    if age > 6:
        warn.append(f"poslední cena je {age} dní stará")
    return warn


# Sloučení akcií podle oznámení emitenta, která Yahoo nehlásí a která jsou větší než pojistka 200× ve fix_jumps:
# symbol -> (první den s novou cenou, kolik starých za jeden nový). CON3: oznámení Leverage Shares ze 17. 12. 2026.
CONSOLIDATIONS = {"CON3.L": ("2026-12-23", 1811)}


def apply_consolidation(symbol: str, df: pd.DataFrame) -> pd.DataFrame:
    """Přepočítá ceny před sloučením z CONSOLIDATIONS; už přepočtenou řadu vrátí beze změny."""
    if symbol not in CONSOLIDATIONS:
        return df
    day, n = CONSOLIDATIONS[symbol]
    before, after = df.index < day, df.index >= day
    if not before.any() or not after.any():
        return df
    ref = float(df["close"][after].iloc[0])
    if float(df["close"][before].iloc[-1]) * 200 > ref:
        return df
    # v posledním týdnu před sloučením může mít Yahoo některý den už v nové ceně
    new = (df.index >= pd.Timestamp(day) - pd.Timedelta(days=7)) & (df["close"] * 200 > ref).to_numpy()
    df = df.copy()
    cols = ["open", "high", "low", "close", "adj_close", "dividend"]
    df[cols] = df[cols].astype(float)
    df.loc[before & ~new, cols] *= n
    return df


def fix_jumps(df: pd.DataFrame, und: pd.Series | None, lev: float) -> pd.DataFrame:
    """Neoznámené sloučení/rozdělení akcií u pákového produktu (Yahoo split nepošle a starší ceny nepřepočítá).

    Skok, který nejde vysvětlit pákou × pohybem podkladu, se bere jako sloučení N:1 (nebo split 1:N) a starší
    ceny se přepočítají celým N. Skok víc než 200× = jiný (předchozí) produkt pod stejným tickerem → starší
    historie se zahodí. Skok, který nesedí na žádné celé N, zůstane beze změny.
    Předtím se opraví split, který Yahoo ohlásí, ale starší ceny nepřepočítá, a vyřadí den s chybnou cenou
    (skok tam a hned zpět, který podklad neudělal)."""
    c = df["close"].astype(float)
    r = c / c.shift()

    def expected(a: int, b: int) -> float:
        """Kolikrát se měla cena změnit mezi řádky a → b podle podkladu."""
        if und is None:
            return 1.0
        u0, u1 = und[und.index <= df.index[a]], und[und.index <= df.index[b]]
        return 1 + lev * float(u1.iloc[-1] / u0.iloc[-1] - 1) if len(u0) and len(u1) else 1.0

    near = lambda x, tol: 1 / (1 + tol) < x < 1 + tol
    # první den bez obchodů s cenou úplně mimo (emisní cena v jiné výši než první kotace) -> historie začne až druhým dnem
    if len(df) > 5 and not float(df["volume"].iloc[0] or 0) and not near(float(r.iloc[1]) / max(expected(0, 1), 0.01), 0.6):
        return fix_jumps(df.iloc[1:].copy(), und, lev)
    for i in np.flatnonzero((r > 1.9) | (r < 0.5)):
        n = float(df["split"].iloc[i] or 0)
        if n > 0 and n != 1 and near(float(r.iloc[i]) * n / max(expected(i - 1, i), 0.01), 0.25):
            df = df.copy()
            cols = ["open", "high", "low", "close", "adj_close", "dividend"]
            df[cols] = df[cols].astype(float)
            df.iloc[:i, [df.columns.get_loc(x) for x in cols]] /= n
            return fix_jumps(df, und, lev)
        if i + 1 < len(df) and not near(float(r.iloc[i]) / max(expected(i - 1, i), 0.01), 0.7) and \
                not near(float(r.iloc[i + 1]), 0.9) and near(float(r.iloc[i] * r.iloc[i + 1]) / max(expected(i - 1, i + 1), 0.01), 0.25):
            return fix_jumps(df.drop(df.index[i]), und, lev)
    for d in df.index[((r > 2.5) | (r < 0.4)) & df["split"].fillna(0).isin([0, 1])]:
        i = df.index.get_loc(d)
        exp = 1.0
        if und is not None:
            u0, u1 = und[und.index <= df.index[i - 1]], und[und.index <= d]
            if len(u0) and len(u1):
                exp = 1 + lev * float(u1.iloc[-1] / u0.iloc[-1] - 1)
            # velký skutečný pohyb podkladu v těch dnech (burzy zavírají v jinou dobu) -> skok je nejspíš pravý
            if (und.pct_change()[und.index <= d].tail(3).abs() * abs(lev)).max() > 0.3:
                continue
        f = float(r.iloc[i]) / exp
        if f > 200 or f < 1 / 200:
            return fix_jumps(df.iloc[i:].copy(), und, lev)
        n = round(f if f > 1 else 1 / f)
        if n < 2 or abs((f if f > 1 else 1 / f) / n - 1) > 0.2:
            continue
        df = df.copy()
        cols = ["open", "high", "low", "close", "adj_close", "dividend"]
        df[cols] = df[cols].astype(float)
        df.iloc[:i, [df.columns.get_loc(x) for x in cols]] *= n if f > 1 else 1 / n
    return df


def repair_leveraged(tick: list[dict]) -> list[str]:
    """Projde pákové produkty watchlistu a opraví skoky v historii (viz fix_jumps). Vrací opravené symboly."""
    done = []
    for t in tick:
        lev = t.get("leverage")
        if not isinstance(lev, (int, float)) or lev in (0, 1):
            continue
        df = load(t["symbol"])
        if df is None or len(df) < 2:
            continue
        u = load(t.get("variant_of") or t.get("tracks") or "")
        new = fix_jumps(apply_consolidation(t["symbol"], df), u["close"] if u is not None else None, float(lev))
        if new is not df:
            _save(t["symbol"], new)
            done.append(t["symbol"])
    if done:
        log(f"opraven skok v historii: {', '.join(done)}")
    return done


def _save(symbol: str, df: pd.DataFrame) -> None:
    df.to_csv(_csv(symbol), float_format="%.6g")


def update(symbols: list[str], years: int = 10, use_fallback: bool = True) -> dict:
    """Stáhne/aktualizuje ceny. Vrací {symbol: {"ok":bool, "src":"yahoo|pse|…", "warn":[...], "rows":n}}.

    Řádky doplněné záložním zdrojem (data/fallback.json) se při úspěšném Yahoo přepíšou;
    když v nich byla dividenda/split nebo jsou starší než okno 1mo, stáhne se celá historie.
    """
    from . import fallback
    PRICES.mkdir(parents=True, exist_ok=True)
    have = {s: load(s) for s in symbols}
    for s, df in have.items():
        if s.upper().endswith(".L") and (new := fix_pence_dividends(df)) is not df:
            have[s] = new
            _save(s, new)
    full = [s for s, df in have.items() if df is None]
    incr = [s for s, df in have.items() if df is not None]
    # kratší historie, než chceme (např. kdysi stažená jen pro makro panel) -> jednou zkusit celou
    tried = read_json(PRICES.parent / BACKFILL, {}) or {}
    want = pd.Timestamp.now().normalize() - pd.DateOffset(years=years) + pd.Timedelta(days=30)
    short = [s for s in incr if years > 2 and have[s].index[0] > want and s not in tried]
    old_lim = (pd.Timestamp.now() - pd.Timedelta(days=REFRESH_DAYS)).strftime("%Y-%m-%d")
    due = sorted((s for s in incr if years > 2 and (tried.get(s) or "") < old_lim), key=lambda s: tried.get(s) or "")
    short += [s for s in due if s not in short][:REFRESH_MAX]
    status: dict[str, dict] = {}
    fbm = fallback.fb_meta()

    new_incr = _download(incr, "1mo")
    refetch = []
    for s in incr:
        new = new_incr.get(s)
        if new is None:
            status[s] = {"ok": False, "src": "yahoo", "warn": ["zdroj nevrátil data – ponechána stará"]}
            continue
        old = have[s]
        fbd = set((fbm.get(s) or {}).get("dates", []))
        yidx = old.index[~old.index.strftime("%Y-%m-%d").isin(fbd)]   # řádky opravdu z Yahoo
        overlap = new.index[new.index.isin(yidx)]
        add = new.loc[new.index.difference(yidx)]      # jen nové dny; split už jednou zpracovaný znovu nestahovat
        events = ((add["split"].fillna(0) > 0) & (add["split"] != 1)).any() or (add["dividend"].fillna(0) > 0).any()
        # Yahoo zpětně upravil ceny (split/dividenda) -> celá historie znovu
        drift = False
        if len(overlap):
            d0 = overlap[0]
            drift = abs(new.at[d0, "adj_close"] / old.at[d0, "adj_close"] - 1) > 0.002
        # fallback řádky starší než okno 1mo by jinak zůstaly s adj_close bez dividend
        gap = bool(fbd) and pd.Timestamp(min(fbd)) < new.index[0]
        if events or drift or gap or s in short:
            refetch.append(s)
            continue
        merged = pd.concat([old[~old.index.isin(new.index)], new]).sort_index()
        fallback.clear_dates(fbm, s, new.index)
        status[s] = {"ok": True, "src": "yahoo", "warn": _validate(s, merged), "rows": len(merged)}
        _save(s, merged)

    todo = full + refetch
    if todo:
        log(f"plná historie ({years}y): {', '.join(todo)}")
        got = _download(todo, f"{years}y" if years < 30 else "max")
        for s in todo:
            df = got.get(s)
            if df is None:
                status[s] = {"ok": have[s] is not None, "src": "yahoo",
                             "warn": ["zdroj nevrátil data" + (" – ponechána stará" if have[s] is not None else "")]}
                continue
            df = keep_older(df, have[s])
            fallback.clear_dates(fbm, s, df.index)
            tried[s] = now_iso()[:10]
            left = set((fbm.get(s) or {}).get("dates", []))
            if left and have[s] is not None:      # fallback má novější dny než Yahoo -> ponech je
                df, kept = fallback.splice(df, have[s][have[s].index > df.index[-1]], set())
                fbm[s]["dates"] = kept
            status[s] = {"ok": True, "src": "yahoo", "warn": _validate(s, df), "rows": len(df)}
            _save(s, df)
    fallback.save_meta(fbm)
    write_json(PRICES.parent / BACKFILL, tried, compact=False)

    if use_fallback:
        try:
            fallback.run(symbols, status, load, _save)
            for s, st in status.items():           # stará data -> nové varování po doplnění
                df = load(s)
                if st.get("src") != "yahoo" and df is not None:
                    st["warn"] = [w for w in st["warn"] if "dní stará" not in w] + \
                                 [w for w in _validate(s, df) if "dní stará" in w]
        except Exception as e:                     # fallback nikdy neshodí ceny
            log(f"fallback: {e}")
    return status


def update_meta(symbols: list[str], max_age_days: int = 7) -> dict:
    """Název, měna, typ, sektor – z yfinance, cache v data/meta.json (obnova 1× týdně)."""
    import yfinance as yf
    meta = read_json(META, {}) or {}
    today = pd.Timestamp.now(tz="UTC")
    for s in symbols:
        m = meta.get(s, {})
        fresh = m.get("updated") and (today - pd.Timestamp(m["updated"])).days < max_age_days
        if fresh and m.get("currency") and m.get("v") == META_V:
            continue
        try:
            t = yf.Ticker(s)
            fi = t.fast_info
            m["currency"] = fi.get("currency") or m.get("currency")
            m["exchange"] = fi.get("exchange") or m.get("exchange")
            m["quote_type"] = fi.get("quoteType") or m.get("quote_type")
            try:
                info = t.info or {}
            except Exception:
                info = {}
            for k_src, k in (("longName", "name"), ("shortName", "short_name"),
                             ("sector", "sector"), ("industry", "industry"),
                             ("country", "country"), ("website", "website"),
                             ("longBusinessSummary", "summary"), ("quoteType", "quote_type"),
                             ("fundFamily", "fund_family"), ("category", "category"),
                             ("netExpenseRatio", "ter"), ("totalAssets", "fund_aum"),
                             ("impliedSharesOutstanding", "shares"), ("totalDebt", "total_debt"),
                             ("financialCurrency", "fin_ccy")):
                if info.get(k_src) not in (None, ""):
                    m[k] = info[k_src]
            if info:
                m["v"] = META_V
            m["updated"] = now_iso()
        except Exception as e:  # meta nejsou kritická
            log(f"meta {s}: {e}")
        meta[s] = m
    write_json(META, meta, compact=False)
    return meta
