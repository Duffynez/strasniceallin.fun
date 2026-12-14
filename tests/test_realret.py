"""Self-test čistých výpočtů z site/ext/realret.js (reálný výnos, spořák, koncentrace).
Spouští se přes Node.js; když Node není k dispozici, test se přeskočí."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[1] / "site" / "ext" / "realret.js"
NODE = shutil.which("node")


@pytest.mark.skipif(not NODE, reason="Node.js není nainstalovaný")
def test_realret_selftest():
    code = (
        "global.window={INV:{addPortfolioSection(){},util:{}}};"
        f"require({json.dumps(str(JS))});"
        "const r=window.INV.realret.selfTest();"
        "console.log(JSON.stringify({pass:r.pass,n:r.n,failed:r.failed}));"
    )
    out = subprocess.run([NODE, "-e", code], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    res = json.loads(out.stdout.strip().splitlines()[-1])
    assert res["n"] >= 10
    assert res["pass"], res["failed"]
