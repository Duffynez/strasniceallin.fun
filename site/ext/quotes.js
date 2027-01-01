/* Rozšíření „quotes“: průběžné (zpožděné ~15 min) ceny akcií a ETF bez backendu.
 * Workflow .github/workflows/quotes.yml je každých 5 minut během obchodních hodin uloží do větve
 * `quotes`; tady se každou minutu načtou z raw.githubusercontent.com (CORS povolen) a přepíšou
 * cenu, denní změnu a cenu v Kč v datech stránky. Ostatní metriky (1M, YTD…) zůstávají z plného buildu.
 * Krypto dál běží živě přes rozšíření „live“. Lokálně (bez repa) zkusí data/quotes.json.
 */
(function () {
  const U = INV.util, POLL = 60e3, BATCH = 15;
  let at = null, src = 'github';

  const url = () => {
    const repo = INV.S.repo;
    const t = Math.floor(Date.now() / POLL);
    return repo ? `https://raw.githubusercontent.com/${repo}/quotes/quotes.json?t=${t}` : `data/quotes.json?t=${t}`;
  };

  // Cloudflare Worker (settings.quotes_worker): ceny téměř živě, dotaz po 15 symbolech: víc jich worker na bezplatném plánu v jednom
  // dotazu nestihne (strop 50 vnitřních požadavků) a zbytek by tiše chyběl
  const worker = () => (INV.S.quotes_worker || localStorage.getItem('inv.qworker') || '').replace(/\/+$/, '');
  async function loadWorker(timeoutMs = 8000) {
    const syms = [...new Set((INV.S.tickers || []).map(t => t.symbol))];
    const parts = []; for (let i = 0; i < syms.length; i += BATCH) parts.push(syms.slice(i, i + BATCH));
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const rs = await Promise.all(parts.map(p => fetch(`${worker()}/q?s=${p.map(encodeURIComponent).join(',')}`, { signal: ctl.signal, cache: 'no-store' })
        .then(r => r.ok ? r.json() : null).catch(() => null)));
      const ok = rs.filter(Boolean); if (!ok.length) return null;
      return { generated: ok[0].generated, source: 'worker', quotes: Object.assign({}, ...ok.map(r => r.quotes || {})) };
    } finally { clearTimeout(to); }
  }

  async function loadGithub(timeoutMs) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url(), { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; } finally { clearTimeout(to); }
  }
  /** Worker; tituly, které v jeho odpovědi chybí, se doplní z větve quotes. Bez workeru jen větev quotes. */
  async function load(timeoutMs = 8000) {
    const w = worker() ? await loadWorker(timeoutMs) : null;
    if (!w) { const g = await loadGithub(timeoutMs); if (g) src = 'github'; return g; }
    src = 'worker';
    if ((INV.S.tickers || []).some(t => !w.quotes[t.symbol])) {
      const g = await loadGithub(timeoutMs);
      if (g?.quotes) w.quotes = { ...g.quotes, ...w.quotes };
    }
    return w;
  }

  /** Přepíše ceny v datech stránky; vrací true, jen když se některá opravdu změnila. */
  function apply(Q) {
    if (!Q || !Q.quotes) return false;
    let n = 0;
    for (const t of INV.S.tickers || []) {
      const q = Q.quotes[t.symbol], m = t.m;
      if (!q || !m || !(q.price > 0)) continue;
      if (m.last_date && q.day < m.last_date) continue;  // starší než plný build → nic
      if (m.q_time && q.time && q.time < m.q_time) continue;
      if (m.price !== q.price || m.chg_1d !== q.chg || m.last_date !== q.day) n++;
      const old = m.price;
      m.price = q.price; m.chg_1d = q.chg; m.last_date = q.day; m.q_time = q.time;
      if (m.price_czk && old > 0) m.price_czk = m.price_czk * q.price / old;
    }
    at = Q.generated;
    return n > 0;
  }

  const hhmm = iso => iso ? new Date(iso).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : '';
  function badge() {
    if (!at) return '';
    // obchoduje se teď? podle nejnovější ceny mimo krypto a měny (ty běží i o víkendu)
    const T = (INV.S.tickers || []).filter(t => !/^(CRYPTOCURRENCY|CURRENCY|FUTURE)$/.test(t.type || '')), newest = T.map(t => t.m?.q_time).filter(Boolean).sort().at(-1);
    if (newest && Date.now() - new Date(newest) > 45 * 6e4) {
      const d = new Date(newest);
      return `<span title="Ceny z Yahoo Finance. Jakmile burzy otevřou, začnou se tu samy obnovovat každou minutu.">⏱ burzy teď nejsou otevřené · poslední ceny z ${U.esc(d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' }))} ${U.esc(hhmm(newest))}</span>`;
    }
    const mins = Math.round((Date.now() - new Date(at)) / 6e4);
    const old = mins > 20;
    if (src === 'worker') return `<span title="Ceny z Yahoo Finance přes vlastní Cloudflare Worker, stránka je obnovuje každou minutu. US akcie skoro živě, některé burzy (např. Londýn, indexy) mohou být zpožděné až 15 min.">⏱ ceny živě · ${U.esc(hhmm(at))}</span>`;
    return `<span title="Ceny z Yahoo Finance jsou zpožděné podle burzy (obvykle ~15 min). Stahují se několikrát za den; stránka je kontroluje každou minutu.">⏱ ceny průběžně · stažené ${U.esc(hhmm(at))}${old ? ` (před ${mins} min)` : ''} · zpožděné ~15 min</span>`;
  }

  const paintBadge = () => document.querySelectorAll('.x-quotes').forEach(e => { e.innerHTML = badge(); });
  /** Nová data → překreslit jen čísla na místě (ne celou stránku: nesmí odskočit ani smazat hledání). */
  async function refresh() {
    const changed = apply(await load());
    if (changed) { INV.redrawList?.(); paintHead?.(); }
    paintBadge();
  }
  // první vykreslení na ceny nečeká; doplní se, jakmile dorazí
  INV.onInit(() => { refresh(); });

  INV.addListHook(app => {
    const el = document.createElement('p'); el.className = 'small muted x-quotes'; el.innerHTML = badge();
    const cards = app.querySelector('.cards');
    if (cards) cards.after(el); else app.prepend(el);
  });

  // detail tickeru čte vlastní data/t/<SYM>.json → přepsat hlavičku podle průběžné ceny
  let paintHead = null;
  INV.addTickerSection(d => { paintHead = () => head(d); return head(d); }, 1);
  addEventListener('hashchange', () => { paintHead = null; });
  function head(d) {
    const t = (INV.S.tickers || []).find(x => x.symbol === d.symbol), m = t?.m;
    if (!m?.q_time && !(m && d.m && m.last_date > d.m.last_date)) return '';
    const p = document.querySelector('.price'); if (!p) return '';
    const c = p.nextElementSibling, dt = c?.nextElementSibling;
    p.innerHTML = `${U.fmtPx(m.price)} <span class="small muted">${U.esc(U.unitOf(d))}</span>`;
    if (c) { c.className = U.cls(m.chg_1d); c.textContent = U.pct(m.chg_1d, 2); }
    if (dt) dt.innerHTML = `⏱ ${U.esc(m.q_time ? hhmm(m.q_time) : U.dcz(m.last_date))} ${src === 'worker' ? '' : ' · zpožděno ~15 min'}${m.price_czk && !U.isIndex(d) ? ` · ${U.fmt(m.price_czk, 2)} Kč` : ''}`;
    return '';
  }

  setInterval(() => { if (!document.hidden) refresh(); }, POLL);

  INV.quotes = { load, apply, get generated() { return at; } };
})();
