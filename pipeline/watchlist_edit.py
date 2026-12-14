"""Přidání / odebrání tickeru ve watchlist.yml se zachováním komentářů (textová úprava).

    python -m pipeline.watchlist_edit add VWCE.DE --group ETF --name "Vanguard All-World"
    python -m pipeline.watchlist_edit remove KO
    BODY="..." python -m pipeline.watchlist_edit --issue-body     # z GitHub Issue Formu (jen přesný symbol)
Volný text (název, ISIN, ticker bez přípony) řeší `pipeline.resolve`, který volá add()/remove().
Vypisuje `msg=...` (pro $GITHUB_OUTPUT).
"""
from __future__ import annotations

import argparse
import os
import re
import sys

import yaml

from .util import CONFIG

PATH = CONFIG / "watchlist.yml"
SYM_RE = re.compile(r"^[A-Z0-9^][A-Z0-9.\-=^]{0,19}$")
TEXT_RE = re.compile(r"^[\w .,&()'/+\-–ěščřžýáíéúůťďňóĚŠČŘŽÝÁÍÉÚŮŤĎŇÓ]{0,60}$")


def parse_issue(body: str) -> dict:
    """Issue Form vyrenderuje '### Popisek\n\nhodnota'."""
    out, key = {}, None
    labels = {"akce": "action", "co ": "query", "symbol": "symbol", "skupina": "group", "název": "name", "cílová": "target"}
    for line in body.splitlines():
        if line.startswith("### "):
            lab = line[4:].strip().lower()
            key = next((v for k, v in labels.items() if lab.startswith(k)), None)
        elif key and line.strip() and line.strip() != "_No response_":
            out[key] = line.strip()
            key = None
    return out


def _q(s: str) -> str:
    return '"' + s.replace('"', "'") + '"'


def add(symbol: str, group: str | None = None, name: str | None = None, target: float | None = None,
        isin: str | None = None) -> str:
    text = PATH.read_text(encoding="utf-8")
    cfg = yaml.safe_load(text)
    if any(str(t.get("symbol", "")).upper() == symbol for t in cfg.get("tickers", [])):
        return f"{symbol} už ve watchlistu je"
    entry = f"  - symbol: {_q(symbol)}\n    group: {_q(group or 'Sledované')}\n"
    if name:
        entry += f"    name: {_q(name)}\n"
    if isin and re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", isin):
        entry += f"    isin: {isin}\n"
    if target:
        entry += f"    target_weight: {target:g}\n"
    lines = text.splitlines(keepends=True)
    # vložit na konec sekce tickers: před první top-level klíč po ní (a před jeho komentáře)
    start = next(i for i, l in enumerate(lines) if l.startswith("tickers:"))
    end = len(lines)
    for i in range(start + 1, len(lines)):
        if re.match(r"^[A-Za-z_]+:", lines[i]):
            end = i
            while end > start + 1 and (lines[end - 1].startswith("#") or not lines[end - 1].strip()):
                end -= 1
            break
    if end and not lines[end - 1].endswith("\n"):
        lines[end - 1] += "\n"
    lines.insert(end, entry)
    new = "".join(lines)
    yaml.safe_load(new)  # kontrola, že YAML je validní
    PATH.write_text(new, encoding="utf-8", newline="\n")
    return f"přidán {symbol}"


def remove(symbol: str) -> str:
    lines = PATH.read_text(encoding="utf-8").splitlines(keepends=True)
    out, i, found = [], 0, False
    pat = re.compile(r"^\s*-\s*(\{\s*)?symbol:\s*['\"]?" + re.escape(symbol) + r"['\"]?\s*[,}\n]", re.I)
    while i < len(lines):
        if pat.match(lines[i]):
            found = True
            i += 1
            while i < len(lines) and re.match(r"^\s{4,}\w", lines[i]):  # pokračující klíče položky
                i += 1
            continue
        out.append(lines[i])
        i += 1
    if not found:
        return f"{symbol} ve watchlistu není"
    new = "".join(out)
    yaml.safe_load(new)
    PATH.write_text(new, encoding="utf-8", newline="\n")
    return f"odebrán {symbol}"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", nargs="?", choices=["add", "remove"])
    ap.add_argument("symbol", nargs="?")
    ap.add_argument("--group"); ap.add_argument("--name"); ap.add_argument("--target", type=float)
    ap.add_argument("--issue-body", action="store_true")
    a = ap.parse_args(argv)
    if a.issue_body:
        f = parse_issue(os.environ.get("BODY", ""))
        a.action = "remove" if f.get("action", "").startswith("odebrat") else "add"
        a.symbol, a.group, a.name = f.get("symbol") or f.get("query"), f.get("group"), f.get("name")
        a.target = float(f["target"].replace(",", ".").rstrip(" %")) if f.get("target") else None
    sym = (a.symbol or "").strip().upper()
    if not SYM_RE.match(sym):
        print(f"Neplatný symbol: {sym!r}", file=sys.stderr)
        return 1
    for v in (a.group, a.name):
        if v and not TEXT_RE.match(v):
            print(f"Neplatný text: {v!r}", file=sys.stderr)
            return 1
    msg = add(sym, a.group, a.name, a.target) if a.action == "add" else remove(sym)
    print(f"msg={msg}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
