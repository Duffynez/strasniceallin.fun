"""Titulky zpráv k tickeru z RSS (bez klíče). Ukládáme jen titulek + odkaz + zdroj + čas.

Zdroje: Google News RSS (EN pro všechny, CS pro pražské tituly), Yahoo Finance RSS (US).
Deduplikace podle normalizovaného titulku. Google při rychlém sledu vrací 429 -> pauza 2 s.
"""
from __future__ import annotations

import re
import time
import unicodedata
import urllib.parse as up
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

from .util import http_get

_last = 0.0


def _rss(url: str) -> list[dict]:
    global _last
    if "news.google" in url:
        wait = 2.0 - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
    try:
        root = ET.fromstring(http_get(url, timeout=20, retries=2))
    except Exception:
        return []
    out = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        src_el = it.find("source")
        src = src_el.text.strip() if src_el is not None and src_el.text else ""
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        try:
            pub = parsedate_to_datetime(it.findtext("pubDate")).isoformat()
        except Exception:
            pub = None
        out.append({"title": title, "url": (it.findtext("link") or "").strip().replace("?.tsrc=rss", ""),
                    "source": src or ("Yahoo Finance" if "yahoo" in url else ""), "published": pub})
    return out


def _fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s)).strip()


def _dedupe(items: list[dict]) -> list[dict]:
    seen: list[set] = []
    out = []
    for x in sorted(items, key=lambda x: x["published"] or "", reverse=True):
        words = set(_fold(x["title"]).split())
        if not words or any(len(words & s) / len(words | s) >= 0.7 for s in seen):
            continue
        seen.append(words)
        out.append(x)
    return out


def fetch(symbol: str, name: str | None, n: int = 8, days: int = 10) -> list[dict]:
    base = symbol.split(".")[0].split("-")[0]
    if symbol.endswith(".PR"):
        days = 30  # malé české firmy mají za týden 0–2 zprávy
    is_us = "." not in symbol and "-" not in symbol and not symbol.startswith("^")
    items = []
    # Google News: firma + ticker (u ETF stačí název)
    q = f'"{name}"' if name else base
    if is_us:
        q = f'{base} stock' if not name else f'"{name}" OR "{base} stock"'
    items += _rss(f"https://news.google.com/rss/search?q={up.quote_plus(q + f' when:{days}d')}"
                  "&hl=en-US&gl=US&ceid=US:en")
    if symbol.endswith(".PR") and name:
        items += _rss(f"https://news.google.com/rss/search?q={up.quote_plus(name + f' when:{days}d')}"
                      "&hl=cs&gl=CZ&ceid=CZ:cs")
    if is_us:
        items += _rss(f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={up.quote(symbol)}&region=US&lang=en-US")
    return _dedupe(items)[:n]
