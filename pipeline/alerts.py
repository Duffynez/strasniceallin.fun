"""Vyhodnocení alertů s detekcí přechodu (edge-trigger) a cooldownem.

Stav v data/alerts_state.json: {klíč: {"active": bool, "fired": "YYYY-MM-DD"}}.
Zpráva odejde jen když podmínka PŘEJDE z neplatné na platnou a od posledního
odeslání uplynul cooldown. Stav se uloží až po úspěšném odeslání.
"""
from __future__ import annotations

import json
import os
import urllib.request
from datetime import date, timedelta

from .util import CONFIG, DATA, log, read_json, write_json

STATE = DATA / "alerts_state.json"


def _pct(x):
    return f"{x * 100:+.1f} %"


def _num(x):
    """Číslo česky: 1 234,5 (mezera jako oddělovač tisíců)."""
    return f"{x:,.2f}".replace(",", " ").replace(".", ",") if abs(x) < 1000 else f"{x:,.0f}".replace(",", " ")


def _num1(x):
    return f"{x:.1f}".replace(".", ",")


def ticker_targets(t: dict) -> dict:
    """Veřejné cenové cíle tickeru z watchlist.yml (řádek je má v t["targets"] nebo přímo v t)."""
    src = t.get("targets") or t
    out = {k: float(src[k]) for k in ("buy_below", "sell_above", "alert_pct_from_target")
           if isinstance(src.get(k), (int, float)) and not isinstance(src.get(k), bool)}
    return out


def check_target(sym: str, price: float | None, kind: str, value: float, near_pct: float = 0,
                 currency: str = "") -> dict[str, str]:
    """Jedno cenové pravidlo (kind "below" = nákupní cíl, "above" = prodejní cíl).

    Klíč je stejný jako u starých pravidel price_below/price_above (`price_below:SYM:120`),
    takže stav v alerts_state.json zůstává platný a duplicitní cíl (alerts.yml + watchlist)
    se vyhodnotí jen jednou. Přiblížení má klíč s příponou `:near`.
    """
    if price is None or not value:
        return {}
    key = f"price_{kind}:{sym}:{int(value) if float(value).is_integer() else value}"
    dist = price / value - 1                       # + nad cílem, − pod cílem
    cur = f" {currency}" if currency else ""
    label = "nákupní cíl" if kind == "below" else "prodejní cíl"
    hit = price < value if kind == "below" else price > value
    if hit:
        side = "pod" if kind == "below" else "nad"
        return {key: f"{sym} {side} cílem {_num(value)}{cur} ({label}) – teď {_num(price)}, {_num1(abs(dist) * 100)} % {side} cílem"}
    if near_pct and abs(dist) * 100 <= near_pct:
        return {key + ":near": f"{sym} se blíží k cíli {_num(value)}{cur} ({label}) – teď {_num(price)}, "
                               f"chybí {_num1(abs(dist) * 100)} %"}
    return {}


def _kc(x: float) -> str:
    """Částka v Kč se znaménkem: +1 234 Kč / −12,50 Kč."""
    sign = "+" if x > 0 else "−" if x < 0 else ""
    return f"{sign}{_num(abs(x))} Kč"


def check_move_sigma(t: dict, sigma: float, min_pct: float = 0) -> str | None:
    """Pohyb vůči TYPICKÉ volatilitě tickeru: |chg_1d| ≥ sigma × vol_60d a zároveň ≥ min_pct %.

    BTC s denní volatilitou ~3 % tak nezvoní při každém 5% dni, zatímco u KO (~1 %) se 3% pád ohlásí.
    """
    m = t.get("m") or {}
    chg, vol = m.get("chg_1d"), m.get("vol_60d")
    if chg is None or not vol or abs(chg) * 100 < min_pct:
        return None
    z = chg / vol
    if abs(z) < sigma:
        return None
    s, cur = t["symbol"], t.get("currency") or ""
    pc_txt = f"{chg * 100:+.1f} %".replace(".", ",").replace("-", "−")
    txt = (f"{s} dnes {pc_txt} ({_num1(abs(z))}× typický denní pohyb ±{_num1(vol * 100)} %)"
           f" → {_num(m['price'])} {cur}".rstrip())
    pc = m.get("price_czk")
    if pc and cur != "CZK":
        txt += f"; {_kc(pc * chg / (1 + chg))}/ks"
    elif cur == "CZK" and m.get("price"):
        txt += f"; {_kc(m['price'] * chg / (1 + chg))}/ks"
    return txt


# obecná pravidla (bez `symbol`), která platí i pro pákové varianty – cíle si majitelka nastavuje
# u konkrétního tickeru sama. Ostatní (move, move_sigma, drawdown, new_high_52w, sma200_cross, …)
# varianty přeskočí, pokud pravidlo nemá `include_variants: true`.
PER_TICKER_ALL = {"targets"}


def evaluate(rules: list[dict], tickers: list[dict]) -> dict[str, str]:
    """Vrátí {klíč: text} pro všechny AKTUÁLNĚ platné podmínky."""
    by = {t["symbol"]: t for t in tickers}
    today = date.today()
    active: dict[str, str] = {}
    # cíle z watchlistu se vyhodnocují vždy; pravidlo {type: targets} jen mění výchozí near_pct,
    # {type: targets, enabled: false} je vypne
    if not any(r.get("type") == "targets" for r in rules):
        rules = [*rules, {"type": "targets"}]
    for r in rules:
        typ = r.get("type")
        if r.get("symbol"):
            targets = [by[r["symbol"]]] if r["symbol"] in by else []
        elif typ in PER_TICKER_ALL or r.get("include_variants"):
            targets = tickers
        else:
            # pákové varianty firmy (variant_of) by jen zdvojily upozornění podkladu (NVDA −5 % = NVD3.L −15 %)
            targets = [t for t in tickers if not t.get("variant_of")]
        for t in targets:
            s, m, ev = t["symbol"], t.get("m") or {}, t.get("events") or {}
            price = m.get("price")
            key = f"{typ}:{s}:{r.get('pct', r.get('value', ''))}"
            if typ == "move" and m.get("chg_1d") is not None and abs(m["chg_1d"]) * 100 >= r["pct"]:
                key += ":up" if m["chg_1d"] > 0 else ":down"
                active[key] = f"{s} dnes {_pct(m['chg_1d'])} → {price:,.2f} {t.get('currency', '')}"
            elif typ == "move_sigma":
                txt = check_move_sigma(t, float(r.get("sigma", 2.5)), float(r.get("min_pct", 0)))
                if txt:
                    key = f"move_sigma:{s}:{r.get('sigma', 2.5)}:" + ("up" if m["chg_1d"] > 0 else "down")
                    active[key] = txt
            elif typ == "drawdown" and m.get("dd_from_ath") is not None and -m["dd_from_ath"] * 100 >= r["pct"]:
                active[key] = f"{s} je {_pct(m['dd_from_ath'])} pod maximem ({m.get('ath_date')})"
            elif typ == "new_high_52w" and price and m.get("hi_52w") and price >= m["hi_52w"] * 0.9999:
                active[key] = f"{s} na novém 52T maximu {price:,.2f}"
            elif typ == "sma200_cross" and m.get("above_sma200") is not None:
                key += ":above" if m["above_sma200"] else ":below"
                active[key] = f"{s} je {'NAD' if m['above_sma200'] else 'POD'} 200denním průměrem ({m.get('sma200', 0):,.2f})"
            elif typ in ("price_below", "price_above"):
                # stará pravidla z alerts.yml = totéž co buy_below/sell_above ve watchlistu
                active.update(check_target(s, price, typ[6:], float(r["value"]), r.get("near_pct", 0),
                                           t.get("currency") or ""))
            elif typ == "targets" and r.get("enabled", True):
                tg = ticker_targets(t)
                near = tg.get("alert_pct_from_target", r.get("near_pct", 0))
                for kind, fld in (("below", "buy_below"), ("above", "sell_above")):
                    if fld in tg:
                        active.update(check_target(s, price, kind, tg[fld], near, t.get("currency") or ""))
            elif typ in ("earnings_soon", "ex_div_soon"):
                d = ev.get("earnings" if typ == "earnings_soon" else "ex_div")
                if d and today.isoformat() <= d <= (today + timedelta(days=r.get("days", 2))).isoformat():
                    key += f":{d}"
                    active[key] = f"{s}: {'výsledky' if typ == 'earnings_soon' else 'ex-dividend'} {d}"
            elif typ == "insider_buy":
                ins = t.get("insiders") or {}
                recent = [x for x in ins.get("tx", []) if x["code"] == "P"
                          and x["date"] and x["date"] >= (today - timedelta(days=7)).isoformat()]
                if recent:
                    usd = sum(x["shares"] * x["price"] for x in recent)
                    key += f":{recent[0]['date']}"
                    active[key] = f"{s}: insider nákup {len(recent)}× za ${usd:,.0f} ({recent[0]['owner']})"
    return active


def step(state: dict, active: dict[str, str], today: date, cooldown: int,
         first_run: bool = False) -> tuple[list[tuple[str, str]], dict]:
    """Edge-trigger + cooldown: co odeslat a nový stav (fired doplní volající po odeslání)."""
    fire = []
    for k, text in active.items():
        st = state.get(k, {})
        last = st.get("fired")
        cool_ok = not last or (today - date.fromisoformat(last)).days >= cooldown
        if not st.get("active") and cool_ok and not first_run:
            fire.append((k, text))
    new_state = {k: {"active": k in active, "fired": v.get("fired")} for k, v in state.items()
                 if k in active or v.get("fired") and (today - date.fromisoformat(v["fired"])).days < 30}
    for k in active:
        new_state.setdefault(k, {"active": True, "fired": None})
        new_state[k]["active"] = True
    return fire, new_state


def _send_ntfy(topic: str, title: str, body: str, click: str | None):
    payload = {"topic": topic, "title": title, "message": body[:3900], "tags": ["chart_with_upwards_trend"]}
    if click:
        payload["click"] = click
    req = urllib.request.Request("https://ntfy.sh/", data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json"}, method="POST")
    urllib.request.urlopen(req, timeout=20).read()


def _send_issue(title: str, body: str):
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    if not (repo and token):
        raise RuntimeError("chybí GITHUB_REPOSITORY/GITHUB_TOKEN")
    owner = repo.split("/")[0]
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/issues",
        data=json.dumps({"title": title, "body": body, "labels": ["alert"], "assignees": [owner]}).encode(),
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}, method="POST")
    urllib.request.urlopen(req, timeout=20).read()


def load_rules() -> list[dict]:
    """Pravidla z alerts.yml (pro rozšíření, která sama vyhodnocují svá upozornění)."""
    import yaml
    p = CONFIG / "alerts.yml"
    if not p.exists():
        return []
    return (yaml.safe_load(p.read_text(encoding="utf-8")) or {}).get("rules", []) or []


def rule(rules: list[dict], typ: str) -> dict | None:
    """První zapnuté pravidlo daného typu, jinak None."""
    for r in rules:
        if r.get("type") == typ and r.get("enabled", True):
            return r
    return None


def run(tickers: list[dict], site_url: str | None = None, dry_run: bool = False,
        extra: dict[str, str] | None = None) -> list[str]:
    """extra = {klíč: text} – aktuálně platné podmínky z rozšíření (ctx["alerts"]); platí pro ně
    stejný edge-trigger a cooldown jako pro pravidla z alerts.yml. Klíč musí být stabilní
    (např. "sec_warn:NVDA:0001045810-26-000123")."""
    import yaml
    p = CONFIG / "alerts.yml"
    if not p.exists():
        return []
    cfg = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    notify = cfg.get("notify", {})
    cooldown = int(notify.get("cooldown_days", 3))
    state = read_json(STATE, {}) or {}
    first_run = not state
    active = evaluate(cfg.get("rules", []), tickers)
    active.update(extra or {})
    today = date.today()

    fire, new_state = step(state, active, today, cooldown, first_run)

    if fire and not dry_run:
        title = f"📈 {len(fire)} upozornění – {today:%d.%m.}"
        body = "\n".join("• " + t for _, t in fire)
        errors = []
        if notify.get("ntfy") and os.environ.get("NTFY_TOPIC"):
            try:
                _send_ntfy(os.environ["NTFY_TOPIC"], title, body, site_url)
            except Exception as e:
                errors.append(f"ntfy: {e}")
        if notify.get("github_issue"):
            try:
                _send_issue(title, body + (f"\n\n[Otevřít dashboard]({site_url})" if site_url else ""))
            except Exception as e:
                errors.append(f"issue: {e}")
        if errors:
            log("ALERT odeslání selhalo:", errors)
            raise RuntimeError("; ".join(errors))  # stav neukládáme -> zkusí se znovu
        for k, _ in fire:
            new_state[k]["fired"] = today.isoformat()
    if not dry_run:
        write_json(STATE, new_state, compact=False)
    if first_run:
        log("alerty: první běh – jen uložen stav, nic se neposílá")
    return [t for _, t in fire]
