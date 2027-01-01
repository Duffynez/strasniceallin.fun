/* Rozšíření „live“: živé ceny přímo v prohlížeči (bez backendu, bez klíčů).
 * Krypto: WebSocket Binance (data-stream.binance.vision, miniTicker) → při výpadku REST polling
 *         (Binance data-api → Coinbase Exchange). Denní změna = vůči ceně před 24 h.
 * Akcie/ETF: zdarma, bez klíče a v souladu s podmínkami zdroje živě nejde (viz research/impl/07-live.md),
 *         zůstávají na denních datech z pipeline.
 * Do třetích stran jde jen seznam symbolů z watchlistu, nikdy portfolio.
 */
(() => {
  'use strict';
  const INV = window.INV; if (!INV) return;
  const U = INV.util;
  const KEY = 'inv.live';
  const cfg = () => { try { return { crypto: true, ...JSON.parse(localStorage.getItem(KEY) || '{}'), stocks: false }; } catch { return { crypto: true, stocks: false }; } };
  const setCfg = p => {
    localStorage.setItem(KEY, JSON.stringify({ ...cfg(), ...p }));
    if (Object.values(p).some(v => !v)) { stopAll(); for (const k in Q) delete Q[k]; U.route(); }   // vypnutí → překreslit s daty z pipeline
    else restart();
  };

  // ---------- symboly ----------
  const isCrypto = t => t.type === 'CRYPTOCURRENCY' || /^[A-Z0-9]{2,10}-(USD|EUR|USDT|USDC|BTC)$/.test(t.symbol);
  const binPair = sym => { const [b, q] = sym.split('-'); return (b + (q === 'USD' ? 'USDT' : q)).toUpperCase(); };  // USDT ≈ USD

  // ---------- stav ----------
  const Q = {};          // sym → {px, chg, hi, lo, t, src, ref}
  let want = { crypto: [], stocks: [] }, ws = null, wsTry = 0, wsTimer = 0, pollC = 0, pollS = 0, active = false, chartRef = null;
  const stat = { crypto: '', stocks: '' };
  const tickers = () => INV.S?.tickers || [];

  function put(sym, q) {
    const old = Q[sym];
    const base = tickers().find(t => t.symbol === sym);
    // pojistka proti jiné jednotce (GBp vs GBP, USDT apod.): odchylka > 50 % od EOD = ignorovat
    if (base?.m?.price && (q.px / base.m.price > 2 || q.px / base.m.price < 0.5)) return;
    Q[sym] = { ...q, dir: old ? Math.sign(q.px - old.px) : 0 };
    paint(sym);
  }

  // ---------- krypto: WebSocket ----------
  function openWS() {
    clearTimeout(wsTimer);
    if (!active || !want.crypto.length || document.hidden) return;
    const map = Object.fromEntries(want.crypto.map(s => [binPair(s), s]));
    const streams = Object.keys(map).map(p => p.toLowerCase() + '@miniTicker').join('/');
    try { ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`); }
    catch { return scheduleWS(); }
    const me = ws;
    ws.onmessage = e => {
      if (me !== ws) return;
      wsTry = 0; stopPollC();
      try {
        const d = JSON.parse(e.data).data, s = map[d?.s]; if (!s) return;
        const px = +d.c, o = +d.o;
        put(s, { px, chg: o ? px / o - 1 : null, hi: +d.h, lo: +d.l, t: d.E, src: 'Binance WS', ref: '24h' });
        stat.crypto = 'Binance WebSocket';
      } catch { }
    };
    ws.onclose = () => { if (me !== ws) return; ws = null; if (active) { startPollC(); scheduleWS(); } };
    ws.onerror = () => { try { me.close(); } catch { } };
  }
  function scheduleWS() {
    clearTimeout(wsTimer);
    const delay = Math.min(60000, 1000 * 2 ** wsTry++) * (0.8 + Math.random() * 0.4);
    stat.crypto = `WebSocket nedostupný, nový pokus za ${Math.round(delay / 1000)} s (zatím REST)`;
    wsTimer = setTimeout(openWS, delay);
  }
  function closeWS() { clearTimeout(wsTimer); if (ws) { const w = ws; ws = null; try { w.close(1000); } catch { } } }

  // ---------- krypto: REST fallback ----------
  const getJ = async (url, ms = 8000) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms), cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return r.json(); };
  async function restCrypto() {
    for (const s of want.crypto) {
      try {
        const d = await getJ(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${binPair(s)}`);
        put(s, { px: +d.lastPrice, chg: +d.openPrice ? +d.lastPrice / +d.openPrice - 1 : null, hi: +d.highPrice, lo: +d.lowPrice, t: d.closeTime, src: 'Binance REST', ref: '24h' });
        stat.crypto = 'Binance REST (záloha)';
      } catch {
        try {
          const d = await getJ(`https://api.exchange.coinbase.com/products/${encodeURIComponent(s)}/stats`);
          put(s, { px: +d.last, chg: +d.open ? +d.last / +d.open - 1 : null, hi: +d.high, lo: +d.low, t: Date.now(), src: 'Coinbase REST', ref: '24h' });
          stat.crypto = 'Coinbase REST (záloha)';
        } catch { stat.crypto = 'krypto zdroje nedostupné'; }
      }
    }
  }
  function startPollC() { if (pollC || !active) return; restCrypto(); pollC = setInterval(restCrypto, 15000); }
  function stopPollC() { clearInterval(pollC); pollC = 0; }

  // ---------- řízení ----------
  function stopAll() { active = false; closeWS(); stopPollC(); clearInterval(pollS); pollS = 0; stat.crypto = stat.stocks = ''; paintBar(); }
  function startAll() {
    stopAll();
    const c = cfg();
    want = { crypto: c.crypto ? want.crypto : [], stocks: [] };
    if (document.hidden || (!want.crypto.length && !want.stocks.length)) return;
    active = true;
    if (want.crypto.length) openWS();
    paintBar();
  }
  let lastSyms = [];
  function use(syms) { lastSyms = syms; const ts = tickers().filter(t => syms.includes(t.symbol)); want = { crypto: ts.filter(isCrypto).map(t => t.symbol), stocks: ts.filter(t => !isCrypto(t)).map(t => t.symbol) }; startAll(); }
  function restart() { use(lastSyms); paintBar(); }

  addEventListener('hashchange', () => { stopAll(); lastSyms = []; chartRef = null; mo?.disconnect(); });
  addEventListener('pagehide', stopAll);
  document.addEventListener('visibilitychange', () => document.hidden ? stopAll() : lastSyms.length && use(lastSyms));

  // ---------- vykreslení ----------
  const hhmm = t => new Date(t).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const refTxt = q => q.ref === '24h' ? 'změna za 24 h (vůči ceně před 24 h)' : 'změna vůči předchozí uzávěrce';
  const badge = q => q.delay ? `● ~${q.delay} min zpožd.` : `● živě ${hhmm(q.t)}`;
  const tip = q => `${refTxt(q)} · ${q.src} · ${hhmm(q.t)}`;
  function flash(el, dir) { if (!el || !dir) return; el.classList.remove('x-live-up', 'x-live-dn'); void el.offsetWidth; el.classList.add(dir > 0 ? 'x-live-up' : 'x-live-dn'); }

  function paint(sym) {
    const q = Q[sym]; if (!q) return;
    const t = tickers().find(x => x.symbol === sym), cur = U.esc(t?.currency || '');
    // přehled: řádek tabulky
    const tr = document.querySelector(`#tbl tr[data-s="${CSS.escape(sym)}"]`);
    if (tr) {
      const ks = [...document.querySelectorAll('#tbl thead th')].map(th => th.dataset.k), at = k => tr.children[ks.indexOf(k)];
      const tp = at('price'), tc = at('chg_1d');   // podle klíče: pořadí sloupců si člověk mění
      if (tp) { tp.innerHTML = `${U.fmtPx(q.px)} <span class="muted small">${cur}</span><div class="x-live-b" title="${U.esc(tip(q))}">${badge(q)}</div>`; flash(tp, q.dir); }
      if (tc && q.chg != null) { tc.className = `num ${U.cls(q.chg)}`; tc.innerHTML = U.pct(q.chg, 2) + (q.ref === '24h' ? ' <span class="muted small">24h</span>' : ''); tc.title = tip(q); }
    }
    // přehled: karty „dnes“
    const card = document.querySelector(`a.card[href="#/t/${CSS.escape(encodeURIComponent(sym))}"]`);
    if (card) {
      const v = card.querySelector('.v'), s = card.querySelector('.small');
      if (v && q.chg != null) { v.className = `v ${U.cls(q.chg)}`; v.textContent = U.pct(q.chg, 2); v.title = tip(q); }
      if (s) s.innerHTML = `${U.fmtPx(q.px)} ${cur} <span class="x-live-b">${q.delay ? '●' : '● živě'}</span>`;
    }
    // detail tickeru
    const head = document.querySelector('.detail-head');
    const [r, a] = location.hash.replace(/^#\/?/, '').split('/');
    if (head && r === 't' && decodeURIComponent(a || '') === sym) {
      const p = head.querySelector('.price'), c = p?.nextElementSibling, dt = c?.nextElementSibling;
      if (p) { p.innerHTML = `${U.fmtPx(q.px)} <span class="small muted">${cur}</span>`; flash(p, q.dir); }
      if (c && q.chg != null) { c.className = U.cls(q.chg); c.textContent = U.pct(q.chg, 2); c.title = tip(q); }
      if (dt) { dt.innerHTML = `<span class="x-live-b" title="${U.esc(tip(q))}">${badge(q)}</span> <span class="muted">${q.ref === '24h' ? 'změna za 24 h' : 'vs. včerejší uzávěrka'} · ${U.esc(q.src)}</span>`; dt.title = tip(q); }
      const box = document.getElementById('x-live-info');
      if (box) box.innerHTML = `${U.esc(q.src)} · ${hhmm(q.t)}${q.hi ? ` · ${q.ref === '24h' ? '24h' : 'dnes'} min/max ${U.fmtPx(q.lo)} / ${U.fmtPx(q.hi)}` : ''}${q.status && q.status !== 'REG_MKT' ? ` · trh: ${U.esc(q.status)}` : ''}`;
      liveBar(sym, q);
    }
    paintBar();
  }

  // živý poslední bod v grafu (přes INV.addChartHook, app.js beze změny)
  INV.addChartHook(({ main, d, mode }) => { chartRef = { main, d, mode, bar: null }; const q = Q[d.symbol]; if (q) liveBar(d.symbol, q); });
  function liveBar(sym, q) {
    const c = chartRef; if (!c || c.d.symbol !== sym) return;
    const o = c.d.ohlcv, n = o.t.length - 1;
    const today = q.ref === '24h' ? new Date().toISOString().slice(0, 10) : new Date(q.t).toLocaleDateString('sv-SE');
    if (today < o.t[n]) return;
    if (!c.bar) c.bar = today === o.t[n] ? { time: today, open: o.o[n], high: o.h[n], low: o.l[n] } : { time: today, open: o.c[n], high: q.px, low: q.px };
    const b = c.bar; b.high = Math.max(b.high, q.px); b.low = Math.min(b.low, q.px);
    try { c.main.update(c.mode === 'candle' ? { ...b, close: q.px } : { time: today, value: q.px }); } catch { }
  }

  // ---------- přepínače ----------
  const CSS_TXT = `
.x-live-b { font-size: 10px; color: var(--up); white-space: nowrap; font-weight: 400 }
.x-live-bar { display: flex; gap: 6px 14px; flex-wrap: wrap; align-items: center; margin: 4px 0 8px }
.x-live-bar label { cursor: pointer; display: inline-flex; gap: 4px; align-items: center }
@keyframes x-live-up { from { background: color-mix(in srgb, var(--up) 30%, transparent) } to { background: transparent } }
@keyframes x-live-dn { from { background: color-mix(in srgb, var(--down) 30%, transparent) } to { background: transparent } }
.x-live-up { animation: x-live-up .9s ease-out } .x-live-dn { animation: x-live-dn .9s ease-out }`;
  const st = document.createElement('style'); st.textContent = CSS_TXT; document.head.appendChild(st);

  const barHtml = () => {
    const c = cfg();
    return `<label><input type="checkbox" data-k="crypto" ${c.crypto ? 'checked' : ''}> krypto</label>
      <span class="x-live-st">${U.esc(status())}</span>`;
  };
  const status = () => {
    const parts = [];
    if (want.crypto.length) parts.push('krypto: ' + (stat.crypto || 'připojuji…'));
    return active ? parts.join(' · ') : (document.hidden ? 'pozastaveno (skrytá stránka)' : 'vypnuto');
  };
  function paintBar() { document.querySelectorAll('.x-live-st').forEach(e => e.textContent = status()); }
  function wireBar(el) {
    el.querySelectorAll('input[data-k]').forEach(i => i.onchange = () => setCfg({ [i.dataset.k]: i.checked }));
  }

  // ---------- přehled ----------
  let mo = null;
  INV.addListHook(async app => {
    const bar = document.createElement('div'); bar.className = 'x-live-bar small muted';
    bar.innerHTML = `<b>Živé ceny:</b> ${barHtml()}`;
    const chips = app.querySelector('#chips'); chips ? chips.before(bar) : app.prepend(bar);
    wireBar(bar);
    // tabulka se při řazení/filtru překreslí → znovu doplnit poslední známé živé hodnoty
    const tbl = app.querySelector('#tbl');
    if (tbl) { mo?.disconnect(); mo = new MutationObserver(() => Object.keys(Q).forEach(paint)); mo.observe(tbl, { childList: true }); }
    use(tickers().map(t => t.symbol));
    Object.keys(Q).forEach(paint);
  });

  // ---------- detail tickeru ----------
  INV.addTickerSection(async d => {
    const t = tickers().find(x => x.symbol === d.symbol) || d, cr = isCrypto(t);
    if (!cr) return '';
    return {
      html: `<div class="x-live-bar small muted"><b>Živá cena:</b> ${barHtml()}</div>
        <p class="small muted" id="x-live-info">Krypto: denní změna = vůči ceně před 24 h (Binance, pár USDT ≈ USD), ne vůči uzávěrce z pipeline.</p>`,
      mount(el) { wireBar(el); use([d.symbol]); if (Q[d.symbol]) paint(d.symbol); },
    };
  }, 1);

  INV.live = { Q, cfg, binPair, isCrypto, stop: stopAll, get ws() { return ws; }, get active() { return active; } };
})();
