"""Pro vývoj rozšíření: sestaví `ctx` jako v build.py z už stažených dat, bez sítě.

    from pipeline.devctx import make_ctx
    ctx = make_ctx(out_dir)          # out_dir = dočasná složka místo site/data
    r = x_moje.run(ctx)

`rows` = řádky tickerů ze site/data/summary.json (stejný tvar jako v build.py),
`data` zůstává skutečná složka data/ (čti z ní; zapisuj jen do vlastních souborů/podsložek).
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

from . import fx
from .util import DATA, OUT, load_config, read_json


def make_ctx(out_dir: Path | str | None = None) -> dict:
    cfg = load_config()
    st = cfg["settings"]
    summ = read_json(OUT / "summary.json", {}) or {}
    fxdf = pd.read_csv(fx.FX_CSV, parse_dates=["date"], index_col="date")
    out = Path(out_dir) if out_dir else OUT
    out.mkdir(parents=True, exist_ok=True)
    return {"cfg": cfg, "settings": st, "tickers": cfg["tickers"], "rows": summ.get("tickers", []),
            "meta": read_json(DATA / "meta.json", {}) or {}, "fxdf": fxdf, "fx_now": summ.get("fx", {}),
            "sources": {}, "fast": False, "out": out, "data": DATA, "site_url": None,
            "benchmark": st.get("benchmark"), "events": read_json(DATA / "events.json", {}) or {},
            "sec": read_json(DATA / "sec_cache.json", {}) or {}, "macro": summ.get("macro", []),
            "extra": {}, "now": summ.get("generated_at")}
