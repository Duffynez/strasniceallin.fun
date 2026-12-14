"""Týdenní souhrn na mobil (ntfy, volitelně GitHub issue) + archiv na webu (stránka „Týden“).

Spouští se z build.py ve fázi `post(ctx, summary)`, ale report se sestaví jen:
  * v sobotu/neděli (UTC; cron „41 10 * * 6“), nebo
  * když je env WEEKLY_REPORT=1 (workflow_dispatch). WEEKLY_REPORT=force pošle znovu i v témže týdnu.
Idempotence: data/weekly/state.json = {"sent": "2026-W50", ...} → za ISO týden max 1 zpráva.
Dry-run (WEEKLY_DRY_RUN=1 nebo ctx["dry_run"]): nic neposílá, zprávu vypíše, stav neukládá.

Výstupy (BEZ portfolia): data/weekly/<týden>.json (archiv, commituje se), site/data/x_weekly.json.
Portfolio (secret PORTFOLIO_PASSWORD + site/portfolio.enc.json) jde JEN do textu notifikace:
nikdy do souborů, do návratové hodnoty (→ summary.json) ani do logu.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import os
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from . import fx, news, prices
from .alerts import _send_issue
from .util import SITE, log, read_json, write_json

KEEP_WEEKS = 12
EV_LABEL = {"earnings": "výsledky", "ex_div": "ex-dividend", "div_pay": "výplata dividendy"}
DNY = ["po", "út", "st", "čt", "pá", "so", "ne"]


# ---------------------------------------------------------------- pomocné
def _pct(x, d=1):
    return "–" if x is None else f"{x * 100:+.{d}f} %".replace(".", ",").replace("-", "−")


def _num(x, d=2):
    return "–" if x is None else f"{x:,.{d}f}".replace(",", " ").replace(".", ",").replace("-", "−")


def _dcz(iso: str) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{DNY[d.weekday()]} {d.day}. {d.month}."


def _now(ctx) -> datetime:
    try:
        return datetime.fromisoformat(str(ctx.get("now")).replace("Z", "+00:00"))
    except Exception:
        return datetime.now(timezone.utc)


def week_key(d: date) -> str:
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"


def _wdir(ctx) -> Path:
    return Path(ctx["data"]) / "weekly"


def _ret_since(s: pd.Series, days: int = 7):
    s = s.dropna()
    if len(s) < 2:
        return None
    base = s[s.index <= s.index[-1] - pd.Timedelta(days=days)]
    return None if base.empty or not base.iloc[-1] else float(s.iloc[-1] / base.iloc[-1] - 1)


# ---------------------------------------------------------------- obsah
def _movers(rows):
    r = [x for x in rows if (x.get("m") or {}).get("ret_1w") is not None]
    r.sort(key=lambda x: x["m"]["ret_1w"], reverse=True)
    one = lambda x: {"symbol": x["symbol"], "name": x.get("name"), "ret_1w": x["m"]["ret_1w"]}
    best = [one(x) for x in r[:3]]
    worst = [one(x) for x in r[::-1][:3] if one(x) not in best] if len(r) > 3 else []
    return best, worst


def _bench(ctx):
    b = ctx.get("benchmark")
    if not b:
        return None
    for r in ctx.get("rows") or []:
        if r["symbol"] == b:
            return {"symbol": b, "ret_1w": (r.get("m") or {}).get("ret_1w")}
    try:
        df = prices.load(b)
        return {"symbol": b, "ret_1w": _ret_since(df["adj_close"]) if df is not None else None}
    except Exception:
        return {"symbol": b, "ret_1w": None}


def _fx(ctx):
    df = ctx.get("fxdf")
    out = {}
    for c in ("USD", "EUR"):
        try:
            s = df[c].dropna()
            out[c] = {"czk": float(s.iloc[-1]), "chg_1w": _ret_since(s)}
        except Exception:
            pass
    return out


def _upcoming(ctx, today: date):
    """Události od zítřka do konce příštího týdne (neděle)."""
    end = today + timedelta(days=13 - today.weekday()) if today.weekday() >= 4 else today + timedelta(days=7)
    lo, hi = (today + timedelta(days=1)).isoformat(), end.isoformat()
    ev_all = ctx.get("events") or {}
    out = []
    for r in ctx.get("rows") or []:
        ev = {**(ev_all.get(r["symbol"]) or {}), **(r.get("events") or {})}
        for k, lbl in EV_LABEL.items():
            d = ev.get(k)
            if isinstance(d, str) and lo <= d[:10] <= hi:
                out.append({"date": d[:10], "symbol": r["symbol"], "kind": k, "label": lbl})
    return sorted(out, key=lambda e: (e["date"], e["symbol"])), (lo, hi)


def _insider_buys(ctx, today: date):
    since = (today - timedelta(days=7)).isoformat()
    out = []
    for sym, v in (ctx.get("sec") or {}).items():
        for t in ((v or {}).get("insiders") or {}).get("tx") or []:
            if t.get("code") == "P" and (t.get("date") or "") >= since:
                out.append({"symbol": sym, "date": t["date"], "owner": t.get("owner"), "title": t.get("title"),
                            "usd": round((t.get("shares") or 0) * (t.get("price") or 0))})
    return sorted(out, key=lambda x: -x["usd"])[:8]


def alert_text(key: str) -> str:
    """'move:NVDA:5:down' → 'NVDA: denní pohyb ≥ 5 % dolů'."""
    p = key.split(":")
    typ, sym, par, rest = p[0], (p[1] if len(p) > 1 else ""), (p[2] if len(p) > 2 else ""), p[3:]
    suf = rest[0] if rest else ""
    t = {"move": f"denní pohyb ≥ {par} % {'nahoru' if suf == 'up' else 'dolů'}",
         "drawdown": f"propad přes {par} % od maxima",
         "new_high_52w": "nové 52týdenní maximum",
         "sma200_cross": f"{'nad' if suf == 'above' else 'pod'} 200denním průměrem",
         "price_below": f"cena pod {par}", "price_above": f"cena nad {par}",
         "earnings_soon": f"blíží se výsledky ({suf})", "ex_div_soon": f"blíží se ex-dividend ({suf})",
         "insider_buy": "insider nákup",
         "btc_extreme": {"mvrv_low": "MVRV pod 1", "mvrv_high": "MVRV v přehřátém pásmu",
                         "fng_low": "Fear & Greed – extrémní strach",
                         "fng_high": "Fear & Greed – extrémní chamtivost"}.get(par, "extrém ukazatele")}.get(typ, typ)
    return f"{sym}: {t}" if sym else t


def _alerts(ctx, today: date):
    st = read_json(Path(ctx["data"]) / "alerts_state.json", {}) or {}
    since = (today - timedelta(days=6)).isoformat()
    hits = sorted(((v.get("fired"), k) for k, v in st.items()
                   if isinstance(v, dict) and (v.get("fired") or "") >= since), reverse=True)
    return [{"date": d, "text": alert_text(k)} for d, k in hits][:12]


def _news_week(ctx, today: date, per_ticker: int = 2, n: int = 10, min_score: float = 2.0):
    """Zprávy týdne bez LLM: u každého tickeru max 2 příběhy s nejvyšším skóre (archiv news.py)."""
    since = (today - timedelta(days=7)).isoformat()
    base = Path(ctx["data"]) / "news_archive"
    out = []
    for r in ctx.get("rows") or []:
        try:
            top = news.top_stories(news.load_archive(r["symbol"], base), since, per_ticker, min_score)
        except Exception:
            continue
        out += [{"symbol": r["symbol"], "title": x["title"], "url": x["url"], "source": x["source"],
                 "date": (x.get("published") or "")[:10] or None, "score": x["score"], "n_src": x["n_src"]}
                for x in top]
    return sorted(out, key=lambda x: (-x["score"], x["symbol"]))[:n]


def _macro(ctx):
    by = {m.get("symbol"): m for m in ctx.get("macro") or []}
    parts = []
    sp = by.get("^GSPC")
    if sp and len(sp.get("spark") or []) >= 2 and sp["spark"][-2]:
        parts.append(f"S&P 500 za týden {_pct(sp['spark'][-1] / sp['spark'][-2] - 1)}")
    vix = by.get("^VIX")
    if vix and vix.get("value") is not None:
        v = vix["value"]
        mood = "klid" if v < 15 else "normál" if v < 20 else "zvýšená nervozita" if v < 30 else "strach"
        parts.append(f"VIX {_num(v, 1)} ({mood})")
    return ", ".join(parts) + "." if parts else None


def build_report(ctx) -> dict:
    """Veřejná část reportu (bez portfolia) – jde do archivu i na web."""
    now = _now(ctx)
    today = now.date()
    best, worst = _movers(ctx.get("rows") or [])
    up, (lo, hi) = _upcoming(ctx, today)
    return {"week": week_key(today), "generated_at": now.replace(microsecond=0).isoformat(),
            "from": (today - timedelta(days=today.weekday())).isoformat(), "to": today.isoformat(),
            "best": best, "worst": worst, "benchmark": _bench(ctx), "fx": _fx(ctx),
            "upcoming": up, "upcoming_range": [lo, hi], "insider_buys": _insider_buys(ctx, today),
            "alerts": _alerts(ctx, today), "macro": _macro(ctx), "news": _news_week(ctx, today),
            "url": ctx.get("site_url")}


def format_message(rep: dict, pf_lines: list[str] | None = None) -> tuple[str, str]:
    """(titulek, Markdown text). Krátké, čitelné i bez vykreslení Markdownu."""
    wk = rep["week"].split("-W")[1].lstrip("0")
    title = f"📊 Týden {wk}: {_dcz(rep['from'])}–{_dcz(rep['to'])}"
    mv = lambda xs: ", ".join(f"{x['symbol']} {_pct(x['ret_1w'])}" for x in xs) or "–"
    L = [f"**📈 Nejlepší:** {mv(rep['best'])}"]
    if rep["worst"]:
        L.append(f"**📉 Nejhorší:** {mv(rep['worst'])}")
    b, f = rep.get("benchmark"), rep.get("fx") or {}
    extra = ([f"{b['symbol']} {_pct(b['ret_1w'])}"] if b else []) + \
            [f"{c} {_num(v['czk'], 2)} Kč ({_pct(v['chg_1w'])})" for c, v in f.items()]
    if extra:
        L.append(" · ".join(extra))
    if rep.get("macro"):
        L.append(f"🌍 {rep['macro']}")
    if pf_lines:
        L += ["", "**💼 Portfolio**"] + pf_lines
    L += ["", "**🗓 Příští týden**"]
    L += [f"- {_dcz(e['date'])} {e['symbol']} – {e['label']}" for e in rep["upcoming"][:10]] or ["- nic v kalendáři"]
    if rep.get("news"):  # bez odkazů – Google News URL jsou dlouhé a ntfy má limit 4 kB
        L += ["", "**📰 Zprávy týdne**"]
        L += [f"- {x['symbol']}: {x['title'][:110]}" + (f" ({x['n_src']} médií)" if x.get("n_src", 1) > 1 else "")
              for x in rep["news"][:6]]
    if rep["insider_buys"]:
        L += ["", "**🕴 Insider nákupy**"]
        L += [f"- {x['symbol']} {x['owner'] or ''} ${x['usd']:,.0f}".replace(",", " ") for x in rep["insider_buys"][:5]]
    if rep["alerts"]:
        L += ["", f"**🔔 Alerty ({len(rep['alerts'])})**"] + [f"- {a['text']}" for a in rep["alerts"][:8]]
    if rep.get("url"):
        L += ["", f"[Otevřít dashboard]({rep['url']}#/tyden)"]
    return title, "\n".join(L)


# ---------------------------------------------------------------- portfolio (jen do notifikace)
def decrypt(blob: dict, password: str) -> bytes:
    """Kompatibilní s tools/encrypt_portfolio.py i WebCrypto v app.js."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    d = base64.b64decode
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=d(blob["salt"]),
                     iterations=int(blob["iter"])).derive(password.encode("utf-8"))
    return AESGCM(key).decrypt(d(blob["iv"]), d(blob["ct"]), None)


def parse_csv(text: str) -> list[dict]:
    """Stejná pravidla jako parseCSV v app.js (oddělovač , nebo ;, české i anglické hlavičky)."""
    lines = [l for l in text.strip().splitlines() if l.strip() and not l.strip().startswith("#")]
    if not lines:
        return []
    sep = ";" if ";" in lines[0] else ","
    rows = list(csv.reader(io.StringIO("\n".join(lines)), delimiter=sep))
    head = [h.strip().lower() for h in rows[0]]
    idx = lambda ks: next((i for i, h in enumerate(head) if h in ks), -1)
    I = {"d": idx(["datum", "date"]), "s": idx(["symbol", "ticker"]), "t": idx(["typ", "type"]),
         "q": idx(["kusy", "qty", "quantity", "mnozstvi"]), "p": idx(["cena", "price"])}
    num = lambda v: float(v.replace(" ", "").replace(",", ".")) if v and v.strip() else None
    out = []
    for c in rows[1:]:
        c = [x.strip() for x in c]
        try:
            t = {"date": c[I["d"]], "symbol": c[I["s"]].upper(),
                 "type": (c[I["t"]] if I["t"] >= 0 else "BUY").upper() or "BUY", "qty": num(c[I["q"]])}
        except (IndexError, ValueError):
            continue
        if t["date"] and t["symbol"] and t["qty"] is not None:
            out.append(t)
    return sorted(out, key=lambda t: t["date"])


def open_lots(txs: list[dict]) -> list[dict]:
    """FIFO loty, které jsou po prodejích pořád otevřené: [{symbol, date, qty}]."""
    by: dict[str, list[dict]] = {}
    for t in txs:
        lots = by.setdefault(t["symbol"], [])
        if t["type"] == "BUY":
            lots.append({"symbol": t["symbol"], "date": t["date"], "qty": t["qty"]})
        elif t["type"] == "SELL":
            left = t["qty"]
            while left > 1e-9 and lots:
                take = min(left, lots[0]["qty"])
                lots[0]["qty"] -= take
                left -= take
                if lots[0]["qty"] <= 1e-9:
                    lots.pop(0)
    return [l for ls in by.values() for l in ls if l["qty"] > 1e-9]


def _free_date(iso: str) -> date:
    d = date.fromisoformat(iso[:10])
    try:
        d3 = d.replace(year=d.year + 3)
    except ValueError:  # 29. 2.
        d3 = d.replace(year=d.year + 3, day=28)
    return d3 + timedelta(days=1)


def portfolio_week(lots: list[dict], ctx, today: date) -> dict:
    """Hodnota současných pozic v Kč teď a před týdnem (jen tržní pohyb + kurz, bez vkladů)."""
    cur = {r["symbol"]: r.get("currency") for r in ctx.get("rows") or []}
    meta = ctx.get("meta") or {}
    now_v = prev_v = 0.0
    missing = []
    qty: dict[str, float] = {}
    for l in lots:
        qty[l["symbol"]] = qty.get(l["symbol"], 0) + l["qty"]
    for s, q in qty.items():
        df = prices.load(s)
        c = cur.get(s) or (meta.get(s) or {}).get("currency")
        if df is None or df.empty:
            missing.append(s)
            continue
        k = fx.series_czk(ctx["fxdf"], c, df.index)
        czk = (df["close"] * k).dropna()
        base = czk[czk.index <= czk.index[-1] - pd.Timedelta(days=7)]
        now_v += q * float(czk.iloc[-1])
        prev_v += q * float((base if len(base) else czk).iloc[-1])
    soon = []
    for l in lots:
        fd = _free_date(l["date"])
        if 0 <= (fd - today).days <= 30:
            soon.append({"symbol": l["symbol"], "bought": l["date"][:10], "free": fd.isoformat(),
                         "days": (fd - today).days})
    return {"value": now_v, "prev": prev_v, "chg": (now_v / prev_v - 1) if prev_v else None,
            "missing": missing, "soon": sorted(soon, key=lambda x: x["free"])}


def _mask(*vals):
    """V GitHub Actions skryje hodnoty v logu (kdyby je cokoli později vypsalo)."""
    if os.environ.get("GITHUB_ACTIONS") == "true":
        for v in vals:
            if v:
                print(f"::add-mask::{v}", flush=True)


def portfolio_lines(ctx, today: date, include_amounts: bool) -> list[str] | None:
    """Řádky do notifikace, nebo None. Nikdy nevyhazuje výjimku s obsahem portfolia."""
    pw = os.environ.get("PORTFOLIO_PASSWORD")
    path = Path(ctx.get("portfolio_file") or SITE / "portfolio.enc.json")
    if not pw or not path.exists():
        return None
    try:
        txt = decrypt(json.loads(path.read_text(encoding="utf-8")), pw).decode("utf-8")
        p = portfolio_week(open_lots(parse_csv(txt)), ctx, today)
    except Exception as e:  # jen typ chyby – text by mohl obsahovat řádek CSV
        log(f"weekly: portfolio nelze zpracovat ({type(e).__name__})")
        return None
    val, diff = _num(p["value"], 0), _num(p["value"] - p["prev"], 0)
    _mask(val, diff, _num(p["prev"], 0), diff.lstrip("-−"))
    L = [f"Za týden {_pct(p['chg'])}" + (f" ({diff} Kč, hodnota {val} Kč)" if include_amounts else "")]
    for s in p["soon"][:6]:
        L.append(f"- ⏳ {s['symbol']} (nákup {s['bought']}) splní 3letý test {_dcz(s['free'])} – za {s['days']} d")
    if p["missing"]:
        L.append(f"- bez ceny: {', '.join(p['missing'])}")
    return L


# ---------------------------------------------------------------- odeslání
def send_ntfy(topic: str, title: str, body: str, click: str | None):
    """JSON publish (UTF-8 v titulku) s Markdownem. Tělo max ~3,9 kB (limit ntfy je 4096 B)."""
    b = body.encode("utf-8")
    if len(b) > 3900:
        body = b[:3880].decode("utf-8", "ignore") + "\n…"
    payload = {"topic": topic, "title": title, "message": body, "markdown": True,
               "tags": ["calendar"], "priority": 3}
    if click:
        payload["click"] = click
    req = urllib.request.Request("https://ntfy.sh/", data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json"}, method="POST")
    urllib.request.urlopen(req, timeout=20).read()


def _should_run(ctx, state: dict, wk: str) -> str | None:
    """Vrátí důvod přeskočení, nebo None = poslat."""
    flag = os.environ.get("WEEKLY_REPORT", "").strip().lower()
    if flag == "force":
        return None
    if flag not in ("1", "true", "yes") and _now(ctx).weekday() not in (5, 6):
        return "není víkend"
    if state.get("sent") == wk:
        return f"týden {wk} už odeslán"
    return None


def _publish(ctx, rep: dict):
    """Archiv (data/weekly/) a web (site/data/x_weekly.json) – bez portfolia."""
    wd = _wdir(ctx)
    write_json(wd / f"{rep['week']}.json", rep, compact=False)
    arch = []
    for p in sorted(wd.glob("*-W*.json"), reverse=True)[:KEEP_WEEKS]:
        r = read_json(p)
        if r:
            arch.append(r)
    write_json(Path(ctx["out"]) / "x_weekly.json", {"latest": rep, "archive": arch})


def post(ctx, summary=None) -> dict | None:
    st_cfg = (ctx.get("settings") or {}).get("weekly") or {}
    if st_cfg.get("enabled") is False:
        return {"ok": True, "skipped": "vypnuto"}
    wd = _wdir(ctx)
    state = read_json(wd / "state.json", {}) or {}
    rep = build_report(ctx)
    why = _should_run(ctx, state, rep["week"])
    if why:
        # web má i mimo víkend aspoň poslední archiv
        if not (Path(ctx["out"]) / "x_weekly.json").exists():
            last = sorted(wd.glob("*-W*.json"), reverse=True)
            if last:
                arch = [read_json(p) for p in last[:KEEP_WEEKS]]
                write_json(Path(ctx["out"]) / "x_weekly.json", {"latest": arch[0], "archive": arch})
        return {"ok": True, "skipped": why}

    _publish(ctx, rep)
    pf = portfolio_lines(ctx, _now(ctx).date(), bool(st_cfg.get("include_portfolio", False)))
    title, body = format_message(rep, pf)
    dry = bool(ctx.get("dry_run")) or os.environ.get("WEEKLY_DRY_RUN", "") in ("1", "true")
    res = {"ok": True, "week": rep["week"], "portfolio": pf is not None, "sent": []}
    if dry:
        shown = body if os.environ.get("GITHUB_ACTIONS") != "true" else format_message(rep, ["[skryto]"] if pf else None)[1]
        print(f"--- týdenní souhrn (dry-run) ---\n{title}\n{shown}\n---", flush=True)
        res["dry_run"] = True
        return res

    errors = []
    click = f"{rep['url']}#/tyden" if rep.get("url") else None
    if st_cfg.get("ntfy", True) and os.environ.get("NTFY_TOPIC"):
        try:
            send_ntfy(os.environ["NTFY_TOPIC"], title, body, click)
            res["sent"].append("ntfy")
        except Exception as e:
            errors.append(f"ntfy: {type(e).__name__}")
    if st_cfg.get("github_issue"):
        try:  # issue je ve veřejném repu veřejné → NIKDY s portfoliem
            _send_issue(title, format_message(rep, None)[1])
            res["sent"].append("issue")
        except Exception as e:
            errors.append(f"issue: {type(e).__name__}")
    if errors and not res["sent"]:
        return {**res, "ok": False, "err": "; ".join(errors)}  # stav neukládáme → zkusí se znovu
    write_json(wd / "state.json", {"sent": rep["week"], "at": rep["generated_at"], "channels": res["sent"]},
               compact=False)
    if errors:
        res["err"] = "; ".join(errors)
    return res
