import urllib.request

import pytest

from pipeline import util


def test_dead_host_skipped(monkeypatch):
    calls = []

    def boom(req, timeout=0):
        calls.append(req.full_url)
        raise TimeoutError("timed out")

    monkeypatch.setattr(urllib.request, "urlopen", boom)
    monkeypatch.setattr(util.time, "sleep", lambda s: None)
    util._DEAD_HOSTS.clear()
    for _ in range(util.DEAD_AFTER):
        with pytest.raises(TimeoutError):
            util.http_get("https://slow.example/a", retries=2)
    n = len(calls)
    with pytest.raises(TimeoutError):
        util.http_get("https://slow.example/b", retries=2)
    assert len(calls) == n  # další dotaz na stejný host už se neposlal
    util._DEAD_HOSTS.clear()
