/* Rozšíření „quotes“: průběžné (zpožděné ~15 min) ceny akcií a ETF bez backendu.
 * Workflow .github/workflows/quotes.yml je každých 5 minut během obchodních hodin uloží do větve
 * `quotes`; tady se každou minutu načtou z raw.githubusercontent.com (CORS povolen) a přepíšou
 * cenu, denní změnu a cenu v Kč v datech stránky. Ostatní metriky (1M, YTD…) zůstávají z plného buildu.
 * Krypto dál běží živě přes rozšíření „live“. Lokálně (bez repa) zkusí data/quotes.json.
 */
(function () {
  const U = INV.util, POLL = 60e3;
  let last = null, at = null, src = 'github';

  const url = () => {
    const repo = INV.S.repo;
    const t = Math.floor(Date.now() / POLL);
    return repo ? `https://raw.githubusercontent.com/${repo}/quotes/quotes.json?t=${t}` : `data/quotes.json?t=${t}`;
  };

  // Cloudflare Worker (settings.quotes_worker): ceny téměř živě, dotaz po max. 40 symbolech
  const worker = () => (INV.S.quotes_worker || localStorage.getItem('inv.qworker') || '').replace(/\/+$/, '');
  async function loadWorker(timeoutMs = 8000) {
    const syms = [...new Set((INV.S.tickers || []).map(t => t.symbol))];
    const parts = []; for (let i = 0; i < syms.length; i += 40) parts.push(syms.slice(i, i + 40));
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const rs = await Promise.all(parts.map(p => fetch(`${worker()}/q?s=${p.map(encodeURIComponent).join(',')}`, { signal: ctl.signal, cache: 'no-store' })
        .then(r => r.ok ? r.json() : null).catch(() => null)));
      const ok = rs.filter(Boolean); if (!ok.length) return null;
      return { generated: ok[0].generated, source: 'worker', quotes: Object.assign({}, ...ok.map(r => r.quotes || {})) };
    } finally { clearTimeout(to); }
  }

  async function load(timeoutMs = 8000) {
    if (worker()) { const w = await loadWorker(timeoutMs); if (w) { src = 'worker'; return w; } }
    src = 'github';
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url(), { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; } finally { clearTimeout(to); }
  }

  function apply(Q) {
    if (!Q || !Q.quotes || Q.generated === last) return false;
    let n = 0;
    for (const t of INV.S.tickers || []) {
      const q = Q.quotes[t.symbol], m = t.m;
      if (!q || !m || !(q.price > 0)) continue;
      if (m.last_date && q.day < m.last_date) continue;  // starší než plný build → nic
      const old = m.price;
      m.price = q.price; m.chg_1d = q.chg; m.last_date = q.day; m.q_time = q.time;
      if (m.price_czk && old > 0) m.price_czk = m.price_czk * q.price / old;
      n++;
    }
    last = Q.generated; at = Q.generated;
    return n > 0;
  }

  const hhmm = iso => iso ? new Date(iso).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : '';
  function badge() {
    if (!at) return '';
    const mins = Math.round((Date.now() - new Date(at)) / 6e4);
    const old = mins > 20;
    if (src === 'worker') return `<span title="Ceny z Yahoo Finance přes vlastní Cloudflare Worker, stránka je obnovuje každou minutu. US akcie skoro živě, některé burzy (např. Londýn, indexy) mohou být zpožděné až 15 min.">⏱ ceny živě · ${U.esc(hhmm(at))}</span>`;
    return `<span title="Ceny z Yahoo Finance jsou zpožděné podle burzy (obvykle ~15 min). Stahují se každých 5 minut v pracovní dny 8–23 h; stránka je kontroluje každou minutu.">⏱ ceny průběžně · stažené ${U.esc(hhmm(at))}${old ? ` (před ${mins} min)` : ''} · zpožděné ~15 min</span>`;
  }

  INV.onInit(async () => { apply(await load(3000)); });

  INV.addListHook(app => {
    const b = badge(); if (!b) return;
    const el = document.createElement('p'); el.className = 'small muted x-quotes'; el.innerHTML = b;
    const cards = app.querySelector('.cards');
    if (cards) cards.after(el); else app.prepend(el);
  });

  // detail tickeru čte vlastní data/t/<SYM>.json → přepsat hlavičku podle průběžné ceny
  INV.addTickerSection(d => {
    const t = (INV.S.tickers || []).find(x => x.symbol === d.symbol), m = t?.m;
    if (!m?.q_time && !(m && d.m && m.last_date > d.m.last_date)) return '';
    const p = document.querySelector('.price'); if (!p) return '';
    const c = p.nextElementSibling, dt = c?.nextElementSibling;
    p.innerHTML = `${U.fmtPx(m.price)} <span class="small muted">${U.esc(U.unitOf(d))}</span>`;
    if (c) { c.className = U.cls(m.chg_1d); c.textContent = U.pct(m.chg_1d, 2); }
    if (dt) dt.innerHTML = `⏱ ${U.esc(m.q_time ? hhmm(m.q_time) : U.dcz(m.last_date))} ${src === 'worker' ? '' : ' · zpožděno ~15 min'}${m.price_czk && !U.isIndex(d) ? ` · ${U.fmt(m.price_czk, 2)} Kč` : ''}`;
    return '';
  }, 1);

  setInterval(async () => {
    if (document.hidden) return;
    const changed = apply(await load());
    const h = location.hash.replace(/^#\/?/, '');
    if (changed && h === '') U.route();
    else document.querySelectorAll('.x-quotes').forEach(e => { e.innerHTML = badge(); });
  }, POLL);

  INV.quotes = { load, apply, get generated() { return at; } };
})();
