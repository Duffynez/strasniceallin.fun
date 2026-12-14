"""Cenové cíle (buy_below / sell_above / alert_pct_from_target) a jejich alerty – bez sítě."""
from datetime import date, timedelta

import yaml

from pipeline import alerts
from pipeline.util import CONFIG


def _t(price, **kw):
    return {"symbol": "X", "currency": "USD", "m": {"price": price}, **kw}


def test_buy_target_hit_and_near():
    tg = {"buy_below": 100, "alert_pct_from_target": 3}
    a = alerts.evaluate([], [_t(98, targets=tg)])
    assert list(a) == ["price_below:X:100"]
    assert "pod cílem" in a["price_below:X:100"] and "2,0 %" in a["price_below:X:100"]
    a = alerts.evaluate([], [_t(102.5, targets=tg)])
    assert list(a) == ["price_below:X:100:near"] and "chybí 2,5 %" in a["price_below:X:100:near"]
    assert alerts.evaluate([], [_t(104, targets=tg)]) == {}


def test_sell_target_and_flat_fields():
    # pole přímo v řádku (bez "targets") taky funguje
    a = alerts.evaluate([{"type": "targets", "near_pct": 5}], [_t(195, sell_above=200)])
    assert list(a) == ["price_above:X:200:near"]
    a = alerts.evaluate([], [_t(210, sell_above=200)])
    assert list(a) == ["price_above:X:200"] and "nad cílem" in a["price_above:X:200"]


def test_near_default_off_and_disable():
    assert alerts.evaluate([], [_t(101, targets={"buy_below": 100})]) == {}   # near_pct výchozí 0
    off = [{"type": "targets", "enabled": False}]
    assert alerts.evaluate(off, [_t(90, targets={"buy_below": 100})]) == {}
    # per-ticker alert_pct_from_target přebije near_pct z pravidla
    r = [{"type": "targets", "near_pct": 1}]
    assert alerts.evaluate(r, [_t(102, targets={"buy_below": 100, "alert_pct_from_target": 3})])


def test_backward_compat_price_rules():
    """Stará pravidla price_below/price_above: stejný klíč jako dřív, near_pct je volitelné."""
    rules = [{"type": "price_below", "symbol": "X", "value": 120},
             {"type": "price_above", "symbol": "X", "value": 150000}]
    assert list(alerts.evaluate(rules, [_t(119)])) == ["price_below:X:120"]
    assert list(alerts.evaluate(rules, [_t(150001)])) == ["price_above:X:150000"]
    assert alerts.evaluate(rules, [_t(121)]) == {}                          # bez near_pct nic
    r2 = [{**rules[0], "near_pct": 2}]
    assert list(alerts.evaluate(r2, [_t(121)])) == ["price_below:X:120:near"]
    # stejný cíl v alerts.yml i ve watchlistu = jeden alert
    a = alerts.evaluate(rules[:1], [_t(119, targets={"buy_below": 120})])
    assert list(a) == ["price_below:X:120"]


def test_edge_trigger_and_cooldown():
    tg = {"buy_below": 100, "alert_pct_from_target": 3}
    d0 = date(2026, 12, 1)
    ev = lambda p: alerts.evaluate([], [_t(p, targets=tg)])
    # první běh: jen uloží stav
    fire, st = alerts.step({}, ev(110), d0, 3, first_run=True)
    assert fire == []
    # přiblížení -> jednou zazvoní
    fire, st = alerts.step(st, ev(102), d0 + timedelta(1), 3)
    assert [k for k, _ in fire] == ["price_below:X:100:near"]
    for k, _ in fire:
        st[k]["fired"] = (d0 + timedelta(1)).isoformat()
    # trvá -> nic (edge-trigger)
    fire, st = alerts.step(st, ev(101), d0 + timedelta(2), 3)
    assert fire == []
    # průraz cíle -> nový klíč, zazvoní
    fire, st = alerts.step(st, ev(99), d0 + timedelta(3), 3)
    assert [k for k, _ in fire] == ["price_below:X:100"]
    # zpět do pásma přiblížení po 1 dni -> cooldown (vystřeleno před 2 dny < 3) brání
    fire, st = alerts.step(st, ev(102), d0 + timedelta(3), 3)
    assert fire == []
    # odejde z pásma a vrátí se po cooldownu -> zazvoní znovu
    fire, st = alerts.step(st, ev(110), d0 + timedelta(5), 3)
    fire, st = alerts.step(st, ev(102), d0 + timedelta(6), 3)
    assert [k for k, _ in fire] == ["price_below:X:100:near"]


def test_run_dry(tmp_path, monkeypatch):
    """run() se stavem v tmp: první běh nic, pak přechod přes cíl zazvoní; dry_run nic nepíše."""
    (tmp_path / "alerts.yml").write_text(yaml.safe_dump(
        {"notify": {"ntfy": False, "cooldown_days": 3}, "rules": [{"type": "targets", "near_pct": 3}]}),
        encoding="utf-8")
    monkeypatch.setattr(alerts, "CONFIG", tmp_path)
    monkeypatch.setattr(alerts, "STATE", tmp_path / "state.json")
    assert alerts.run([_t(102, targets={"buy_below": 100})]) == []
    assert (tmp_path / "state.json").exists()
    out = alerts.run([_t(99, targets={"buy_below": 100})], dry_run=True)
    assert len(out) == 1 and "X pod cílem" in out[0]


def test_repo_alerts_yml_parses():
    cfg = yaml.safe_load((CONFIG / "alerts.yml").read_text(encoding="utf-8"))
    types = {r["type"] for r in cfg["rules"]}
    assert {"targets", "price_below", "price_above"} <= types
