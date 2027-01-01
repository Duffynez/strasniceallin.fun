"""Rozsah zdrojů a rozpočty běhu: které tickery potřebují zprávy / SEC / analytiky a kolik času smí zdroj spotřebovat.

Watchlist má i indexy (^GSPC), kurzy (EURUSD=X), futures (ES=F) a pákové produkty (3LNF.L, TQQQ…).
U nich nemá smysl hledat zprávy, SEC výkazy ani konsenzus analytiků – jen by zdržovaly build
(Google News má mezi dotazy ≥ 2 s) a zatěžovaly zdroje. Páková varianta firmy (`variant_of`)
ukazuje zprávy/fundamenty své firmy na jejím detailu.

Bez sítě, bez závislostí – používá news.py, sec.py a rozšíření x_*.
"""
from __future__ import annotations

import re
import time

# Název pákového / inverzního produktu (emitent nebo „3x“, „Daily … Bull“…). Jen pro typy ≠ EQUITY
# (a londýnské *.L), aby firma se slovem „Daily“ / „Short“ v názvu neztratila zprávy.
LEV_NAME = re.compile(
    r"(?<![\w.])-?[2-9](?:\.\d)?x\b|\bx[2-9]\b|leverag|ultrapro|ultrashort|proshares ultra|\bdaily\b.*\b(bull|bear|long|short)\b|"
    r"\binverse\b|direxion|graniteshares|leverage shares|\bt-rex\b|defiance daily|\btradr\b|microsectors",
    re.I)


def sym_kind(symbol: str) -> str | None:
    """index | fx | future | crypto podle tvaru symbolu Yahoo; jinak None (akcie/ETF)."""
    s = (symbol or "").upper()
    if s.startswith("^"):
        return "index"
    if s.endswith("=X"):
        return "fx"
    if s.endswith("=F"):
        return "future"
    if re.match(r"^[A-Z0-9]+-(USD|EUR|USDT|BTC|GBP|CZK)$", s):
        return "crypto"
    return None


def _qt(meta: dict | None) -> str:
    return str((meta or {}).get("quote_type") or "").upper()


def plain_on_index(t: dict | None) -> bool:
    """Běžné ETF / futures bez páky zařazené pod index (`variant_of` + `leverage: 1`)."""
    t = t or {}
    return bool(t.get("variant_of")) and t.get("leverage") in (1, 1.0, "1")


def cfg_leveraged(t: dict | None) -> bool:
    """Páka označená ve watchlistu: `variant_of`, `tracks` nebo `leverage` ≠ 1 (viz plain_on_index)."""
    t = t or {}
    if plain_on_index(t):
        return False
    if t.get("variant_of") or t.get("tracks"):
        return True
    lev = t.get("leverage")
    try:
        return lev not in (None, "") and float(lev) != 1.0
    except (TypeError, ValueError):
        return False


def is_leveraged(symbol: str, t: dict | None = None, meta: dict | None = None, name: str | None = None) -> bool:
    """Pákový/inverzní produkt – z watchlistu, nebo (u ne-akcií) z názvu produktu."""
    if cfg_leveraged(t):
        return True
    if _qt(meta) == "EQUITY" and not (symbol or "").upper().endswith(".L"):
        return False      # (londýnské ETP Yahoo občas hlásí jako EQUITY)
    names = " | ".join(x for x in ((t or {}).get("name"), name, (meta or {}).get("name"),
                                   (meta or {}).get("short_name")) if x)
    return bool(names and LEV_NAME.search(names))


def wants_news(symbol: str, t: dict | None = None, meta: dict | None = None, name: str | None = None) -> bool:
    """Zprávy jen u akcií, běžných ETF a krypta – ne u indexů, kurzů, futures a pákových produktů."""
    if sym_kind(symbol) in ("index", "fx", "future"):
        return False
    if _qt(meta) in ("INDEX", "CURRENCY", "FUTURE"):
        return False
    return not is_leveraged(symbol, t, meta, name)


def wants_sec(symbol: str, t: dict | None = None, meta: dict | None = None) -> bool:
    """SEC EDGAR jen u US akcií (bez přípony burzy, ne ETF/index/kurz/páka). Prázdný quote_type = nevíme → ano."""
    s = (symbol or "").upper()
    if not s or sym_kind(s) or "." in s or "=" in s or s.startswith("^"):
        return False
    if "-" in s and not s.startswith("BRK"):
        return False
    qt = _qt(meta)
    if qt and qt != "EQUITY":
        return False
    return not cfg_leveraged(t)


def wants_analyst(symbol: str, t: dict | None = None, meta: dict | None = None, row_type: str | None = None) -> bool:
    """Konsenzus analytiků / loga: jen akcie (EQUITY), ne pákové varianty."""
    qt = str(row_type or "").upper() or _qt(meta)
    return qt == "EQUITY" and sym_kind(symbol) is None and not is_leveraged(symbol, t, {**(meta or {}), "quote_type": qt})


class Budget:
    """Rozpočet jednoho zdroje v rámci běhu: max. počet operací a/nebo sekund (od vytvoření).

        b = Budget(seconds=120, count=15)
        for s in todo:
            if not b.take(): break      # vyčerpáno → zbytek příště (nejstarší napřed)
    """

    def __init__(self, seconds: float | None = None, count: int | None = None, clock=time.monotonic):
        self.seconds, self.count, self.clock = seconds, count, clock
        self.t0 = clock()
        self.used = 0

    @property
    def elapsed(self) -> float:
        return self.clock() - self.t0

    def left(self) -> bool:
        if self.count is not None and self.used >= self.count:
            return False
        return self.seconds is None or self.elapsed < self.seconds

    def take(self) -> bool:
        if not self.left():
            return False
        self.used += 1
        return True
