/* Záložka „Indexy“ (#/indexy): čisté indexy (symboly ^…, Yahoo type INDEX) mimo Přehled.
 * – dlaždice po regionech (USA, Evropa, Asie a Pacifik, Volatilita a ostatní) s 1D změnou a minigrafem,
 * – tabulka výkonnosti s řazením a sloupcem „Vlastní období“ (INV.closes, pokud existuje),
 * – srovnávací graf vybraných indexů normalizovaný na 0 % od začátku zvoleného období,
 * – odznaky pákových produktů (tracked_by), klik → detail #/t/<SYM>.
 * Data: summary.json (INV.S), data/t/<safe>.json (ohlcv.t + ohlcv.c – indexy nemají dividendy).
 */
(() => {
  'use strict';
  const I = window.INV;
  if (!I) return;
  const U = () => I.util || {};
  const LSK = { sel: 'inv.idx.sel', sort: 'inv.idx.sort' };

  // ---------- znalosti o indexech ----------
  const REGIONS = ['USA', 'Evropa', 'Asie a Pacifik', 'Volatilita a ostatní'];
  // symbol → [region, český název, krátký popis]
  const KNOWN = {
    '^GSPC': ['USA', 'S&P 500', '500 největších amerických firem – nejsledovanější akciový index světa.'],
    '^SPX': ['USA', 'S&P 500', '500 největších amerických firem.'],
    '^DJI': ['USA', 'Dow Jones', '30 velkých amerických firem, nejstarší index (váhy podle ceny akcie).'],
    '^IXIC': ['USA', 'Nasdaq Composite', 'Všechny akcie na burze Nasdaq, hodně technologií.'],
    '^NDX': ['USA', 'Nasdaq 100', '100 největších nefinančních firem z Nasdaqu (Apple, Microsoft, Nvidia…).'],
    '^RUT': ['USA', 'Russell 2000', '2000 menších amerických firem (small caps).'],
    '^ICESEMI': ['USA', 'NYSE Semiconductor', '30 největších firem vyrábějících čipy (polovodiče).'],
    '^SOX': ['USA', 'PHLX Semiconductor', '30 firem z oboru polovodičů.'],
    '^NYA': ['USA', 'NYSE Composite', 'Všechny akcie na newyorské burze.'],
    '^W5000': ['USA', 'Wilshire 5000', 'Prakticky celý americký akciový trh.'],
    '^MID': ['USA', 'S&P MidCap 400', '400 středně velkých amerických firem.'],
    '^SP600': ['USA', 'S&P SmallCap 600', '600 menších amerických firem.'],
    '^STOXX50E': ['Evropa', 'Euro Stoxx 50', '50 největších firem eurozóny.'],
    '^STOXX': ['Evropa', 'Stoxx Europe 600', '600 firem z celé Evropy.'],
    '^N100': ['Evropa', 'Euronext 100', '100 největších firem na burzách Euronext (Paříž, Amsterdam…).'],
    '^GDAXI': ['Evropa', 'DAX', '40 největších německých firem (počítá se i s dividendami).'],
    '^FTSE': ['Evropa', 'FTSE 100', '100 největších firem na londýnské burze.'],
    '^FCHI': ['Evropa', 'CAC 40', '40 největších francouzských firem.'],
    '^AEX': ['Evropa', 'AEX', 'Největší nizozemské firmy.'],
    '^IBEX': ['Evropa', 'IBEX 35', '35 největších španělských firem.'],
    'FTSEMIB.MI': ['Evropa', 'FTSE MIB', '40 největších italských firem.'],
    '^SSMI': ['Evropa', 'SMI', 'Největší švýcarské firmy.'],
    '^PX': ['Evropa', 'PX', 'Pražská burza.'],
    '^ATX': ['Evropa', 'ATX', 'Vídeňská burza.'],
    '^OMX': ['Evropa', 'OMX Stockholm 30', '30 největších švédských firem.'],
    '^BFX': ['Evropa', 'BEL 20', 'Belgické firmy.'],
    '^N225': ['Asie a Pacifik', 'Nikkei 225', '225 velkých japonských firem.'],
    '^HSI': ['Asie a Pacifik', 'Hang Seng', 'Největší firmy na burze v Hongkongu (hodně čínských).'],
    '000001.SS': ['Asie a Pacifik', 'SSE Composite', 'Šanghajská burza (pevninská Čína).'],
    '^KS11': ['Asie a Pacifik', 'KOSPI', 'Jihokorejská burza (Samsung…).'],
    '^TWII': ['Asie a Pacifik', 'TAIEX', 'Tchajwanská burza (TSMC…).'],
    '^BSESN': ['Asie a Pacifik', 'Sensex', '30 velkých indických firem.'],
    '^NSEI': ['Asie a Pacifik', 'Nifty 50', '50 velkých indických firem.'],
    '^STI': ['Asie a Pacifik', 'Straits Times', 'Singapurská burza.'],
    '^AXJO': ['Asie a Pacifik', 'ASX 200', '200 největších australských firem.'],
    '^VIX': ['Volatilita a ostatní', 'VIX', '„Index strachu“ – jak velké výkyvy S&P 500 trh čeká v příštích 30 dnech. Vysoký = nervozita.'],
    '^VXN': ['Volatilita a ostatní', 'VXN', 'Očekávaná kolísavost Nasdaqu 100.'],
    '^V2TX': ['Volatilita a ostatní', 'VSTOXX', 'Očekávaná kolísavost Euro Stoxx 50.'],
    '^MOVE': ['Volatilita a ostatní', 'MOVE', 'Očekávaná kolísavost amerických dluhopisů.'],
    '^TNX': ['Volatilita a ostatní', 'Výnos 10letých US dluhopisů', 'Úrok, který dostanete z 10letého amerického státního dluhopisu (v %).'],
    '^GSPTSE': ['Volatilita a ostatní', 'S&P/TSX', 'Kanadská burza.'],
    '^BVSP': ['Volatilita a ostatní', 'Bovespa', 'Brazilská burza.'],
  };
  const regionOf = sym => {
    if (KNOWN[sym]) return KNOWN[sym][0];
    if (/^\^(VIX|VX|V2T|VSTOXX|MOVE|OVX|GVZ)/.test(sym)) return 'Volatilita a ostatní';
    return 'Volatilita a ostatní';
  };
  const nameOf = t => (KNOWN[t.symbol] || [])[1] || t.name || t.symbol;
  const descOf = t => (KNOWN[t.symbol] || [])[2] || '';
  const DEF_SEL = ['^GSPC', '^NDX', '^STOXX50E', '^N225'];
  const COLORS = ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#64748b', '#14b8a6', '#a855f7', '#eab308', '#0ea5e9'];

  const isIndex = t => (U().isIndex ? U().isIndex(t) : (String(t.symbol || '').startsWith('^') || String(t.type || '').toUpperCase() === 'INDEX'));
  const levTxt = l => l == null || isNaN(l) ? '' : (l < 0 ? '−' : '') + String(Math.abs(l)).replace('.', ',') + '×';
  const ptsFmt = v => { const f = U().fmt; return v == null || isNaN(v) ? '–' : f(v, Math.abs(v) >= 1000 ? 0 : 2); };
  const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };

  // ---------- výběr období (kontrakt INV.util.periodPicker; záložní implementace, kdyby jádro chybělo) ----------
  const iso = d => d.toISOString().slice(0, 10);
  function rangeFromLocal(r, lastDate) {
    if (!r) return null;
    if (r.from) return new Date(r.from);
    const end = lastDate ? new Date(lastDate) : new Date(), d = new Date(end);
    switch (r.key) {
      case '1T': d.setDate(d.getDate() - 7); break;
      case '1M': d.setMonth(d.getMonth() - 1); break;
      case '3M': d.setMonth(d.getMonth() - 3); break;
      case '6M': d.setMonth(d.getMonth() - 6); break;
      case 'YTD': return new Date(end.getFullYear() + '-01-01');
      case '1R': d.setFullYear(d.getFullYear() - 1); break;
      case '3R': d.setFullYear(d.getFullYear() - 3); break;
      case '5R': d.setFullYear(d.getFullYear() - 5); break;
      case '10R': d.setFullYear(d.getFullYear() - 10); break;
      default: return null;   // Max
    }
    return d;
  }
  const rangeFrom = (r, last) => (U().rangeFrom ? U().rangeFrom(r, last) : rangeFromLocal(r, last));
  function periodPickerLocal(el, o) {
    const presets = o.presets || ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'];
    let cur = lsGet(o.key, null) || { key: o.value || '1R', from: null, to: null };
    const calc = c => c.key === 'custom' ? c : { key: c.key, from: (rangeFromLocal(c) && iso(rangeFromLocal(c))) || null, to: null };
    const esc = U().esc;
    const draw = () => {
      el.innerHTML = `<span class="toolbar x-idx-pp">${presets.map(p => `<button type="button" data-p="${p}" class="${cur.key === p ? 'on' : ''}">${p}</button>`).join('')}
        <button type="button" data-p="custom" class="${cur.key === 'custom' ? 'on' : ''}">Vlastní…</button></span>
        <span class="x-idx-cust" ${cur.key === 'custom' ? '' : 'hidden'}><label>Od <input type="date" data-f value="${esc(cur.from || '')}"></label>
        <label>Do <input type="date" data-t value="${esc(cur.to || '')}"></label> <button type="button" data-apply>Použít</button></span>`;
    };
    const fire = () => { lsSet(o.key, cur); o.onChange && o.onChange(calc(cur)); };
    el.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.p === 'custom') { cur = { ...cur, key: 'custom' }; draw(); return; }
      if (b.dataset.p) { cur = { key: b.dataset.p, from: null, to: null }; draw(); fire(); return; }
      if (b.hasAttribute('data-apply')) {
        const f = el.querySelector('[data-f]').value || null, t = el.querySelector('[data-t]').value || null;
        if (!f) return; cur = { key: 'custom', from: f, to: t }; draw(); fire();
      }
    };
    draw(); fire();
  }
  const periodPicker = (el, o) => (U().periodPicker ? U().periodPicker(el, o) : periodPickerLocal(el, o));
  const rangeLabel = r => {
    if (!r) return '';
    if (r.key !== 'custom') return r.key;
    const d = U().dcz; return `${r.from ? d(r.from) : '…'} – ${r.to ? d(r.to) : 'dnes'}`;
  };

  // ---------- styly ----------
  function css() {
    if (document.getElementById('x-idx-css')) return;
    const st = document.createElement('style'); st.id = 'x-idx-css';
    st.textContent = `
.x-idx-intro { max-width: 820px; margin: 4px 0 12px }
.x-idx-reg h2 { margin: 16px 0 8px }
.x-idx-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px }
.x-idx-card { background: var(--card); border-radius: 10px; padding: 10px 12px; cursor: pointer; border: 1px solid transparent; display: flex; flex-direction: column; gap: 2px; color: var(--fg) }
.x-idx-card:hover, .x-idx-card:focus-visible { border-color: var(--line) }
.x-idx-card .top { display: flex; justify-content: space-between; align-items: baseline; gap: 6px }
.x-idx-card .nmx { font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.x-idx-card .sy { font-size: 11px; color: var(--muted); white-space: nowrap }
.x-idx-card .row { display: flex; justify-content: space-between; align-items: flex-end; gap: 6px }
.x-idx-card .val { font-size: 19px; font-weight: 700; font-variant-numeric: tabular-nums }
.x-idx-card .chg { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums }
.x-idx-card .ds { font-size: 11px; color: var(--muted); line-height: 1.3 }
.x-idx-lev { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 4px; margin: 2px 4px 0 0; background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); font-weight: 600; white-space: nowrap }
a.x-idx-lev:hover { text-decoration: none; outline: 1px solid var(--warn) }
.x-idx-pp-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 6px 0 }
.x-idx-pp-wrap .x-idx-ppl { font-size: 12px; color: var(--muted) }
.x-idx-cust { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px }
.x-idx-cust[hidden] { display: none }
.x-idx-cust input { padding: 3px 6px }
.x-idx-tbl td.nmcell { min-width: 150px }
.x-idx-tbl td:first-child, .x-idx-tbl th:first-child { position: sticky; left: 0; background: var(--bg); z-index: 1 }
.x-idx-tbl th:first-child { z-index: 2 }
.x-idx-tbl tr.click:hover td:first-child { background: var(--card) }
#x-idx-chart { height: 420px; position: relative }
.x-idx-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; margin: 6px 0 }
.x-idx-legend i { display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 5px; vertical-align: middle }
.x-idx-chips .chip i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: middle; opacity: .35 }
.x-idx-chips .chip.active i { opacity: 1 }
@media (max-width: 760px) {
  .x-idx-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px }
  .x-idx-card { padding: 8px 9px }
  .x-idx-card .val { font-size: 16px }
  .x-idx-card .ds { display: none }
  .x-idx-card svg.spark { width: 100%; }
  #x-idx-chart { height: 300px }
  .x-idx-tbl td.nmcell { min-width: 110px }
  .x-idx-tbl td.nmcell .nm { max-width: 120px }
}`;
    document.head.appendChild(st);
  }

  // ---------- data ----------
  async function summary() {
    if (I.S) return I.S;
    return U().getJSON('data/summary.json');
  }
  const series = async sym => {
    try {
      const d = await U().getJSON(`data/t/${U().safe(sym)}.json`), o = d && d.ohlcv;
      if (!o || !o.t || !o.c) return null;
      const t = [], c = [];
      for (let i = 0; i < o.t.length; i++) if (o.c[i] != null && !isNaN(o.c[i])) { t.push(o.t[i]); c.push(o.c[i]); }
      return t.length > 1 ? { t, c } : null;
    } catch { return null; }
  };

  // ---------- stránka ----------
  async function view(app) {
    css();
    const { esc, pct, cls, spark, dcz } = U();
    const S = await summary();
    const idx = (S && S.tickers || []).filter(isIndex);
    const stale = typeof U().staleBanner === 'function' ? U().staleBanner() : '';
    const intro = `<p class="x-idx-intro">Index je „teploměr“ trhu: průměrná cena vybraného koše akcií (třeba 500 největších amerických firem) vyjádřená v bodech.
      Do indexu samotného investovat nejde, ale dá se koupit ETF, které ho kopíruje.</p>`;
    if (!idx.length) {
      app.innerHTML = stale + `<h1>Indexy</h1>${intro}<div class="banner">Ve watchlistu zatím nejsou žádné indexy (symboly začínající ^, např. ^GSPC). Přidej je do <code>config/watchlist.yml</code>.</div>`;
      return;
    }
    const by = new Map(idx.map(t => [t.symbol, t]));
    const colorOf = new Map(idx.map((t, i) => [t.symbol, COLORS[i % COLORS.length]]));
    const levBadges = (t, max = 3) => {
      const tb = (t.tracked_by || []).filter(v => v && v.symbol);
      if (!tb.length) return '';
      const shown = tb.slice(0, max).map(v => `<a class="x-idx-lev" href="#/t/${encodeURIComponent(v.symbol)}" title="Pákový produkt na tento index: ${esc(v.name || v.symbol)}">${esc(v.symbol)}${v.leverage != null ? ' ' + levTxt(v.leverage) : ''}</a>`);
      if (tb.length > max) shown.push(`<span class="x-idx-lev" title="${esc(tb.slice(max).map(v => v.symbol + ' ' + levTxt(v.leverage)).join(', '))}">+${tb.length - max}</span>`);
      return shown.join('');
    };

    // dlaždice
    const card = t => {
      const m = t.m || {};
      return `<div class="x-idx-card" role="link" tabindex="0" data-s="${esc(t.symbol)}" title="${esc(descOf(t) || t.name || '')}">
        <div class="top"><span class="nmx">${esc(nameOf(t))}</span><span class="sy">${esc(t.symbol)}</span></div>
        <div class="row"><span class="val">${ptsFmt(m.price)}</span><span class="chg ${cls(m.chg_1d)}">${pct(m.chg_1d, 2)}</span></div>
        ${spark(m.spark, 176, 30)}
        ${descOf(t) ? `<span class="ds">${esc(descOf(t))}</span>` : ''}
        ${t.tracked_by && t.tracked_by.length ? `<div>${levBadges(t)}</div>` : ''}
      </div>`;
    };
    const regionsHtml = REGIONS.map(r => {
      const list = idx.filter(t => regionOf(t.symbol) === r);
      return list.length ? `<section class="x-idx-reg"><h2>${esc(r)}</h2><div class="x-idx-cards">${list.map(card).join('')}</div></section>` : '';
    }).join('');
    const lastDate = idx.map(t => t.m && t.m.last_date).filter(Boolean).sort().at(-1);

    app.innerHTML = stale + `<h1>Indexy</h1>${intro}
      ${regionsHtml}
      <p class="small muted">Hodnota indexu je v bodech (není to cena v měně). Data k ${dcz(lastDate)}. Ťukni na index pro detail s grafem.</p>
      <h2>Výkonnost</h2>
      <div class="x-idx-pp-wrap" id="x-idx-tpp-wrap" hidden><span class="x-idx-ppl">Vlastní období:</span><span id="x-idx-tpp"></span></div>
      <div class="scroll"><table class="grid x-idx-tbl" id="x-idx-tbl"></table></div>
      <h2>Srovnání v grafu</h2>
      <p class="small muted">Všechny vybrané indexy začínají na 0 % – vidíš, který za zvolené období vyrostl víc. Body různých indexů se přímo porovnat nedají, procenta ano.</p>
      <div class="chips x-idx-chips" id="x-idx-chips"></div>
      <div class="x-idx-pp-wrap"><span id="x-idx-cpp"></span></div>
      <div id="x-idx-chart"></div>
      <div class="x-idx-legend" id="x-idx-leg"></div>
      <p class="small muted">Indexy jsou cenové – nepočítají s dividendami (kromě např. DAX). Skutečné ETF na stejný index proto vydělá o dividendy víc.</p>`;

    const goCard = e => {
      if (e.target.closest('a')) return;
      const c = e.target.closest('.x-idx-card[data-s]');
      if (c && (e.type === 'click' || e.key === 'Enter')) location.hash = `#/t/${encodeURIComponent(c.dataset.s)}`;
    };
    app.querySelectorAll('.x-idx-cards').forEach(el => { el.addEventListener('click', goCard); el.addEventListener('keydown', goCard); });

    // ---------- tabulka ----------
    let custRange = null, closesOk = false;
    const cols = [
      { k: 'name', l: 'Index', get: t => nameOf(t).toLowerCase() },
      { k: 'price', l: 'Hodnota', get: t => t.m && t.m.price, title: 'Hodnota indexu v bodech' },
      { k: 'chg_1d', l: '1D', p: 1, title: 'Změna za poslední obchodní den' },
      { k: 'ret_1w', l: '1T', p: 1, title: 'Změna za 1 týden', opt: true },
      { k: 'ret_1m', l: '1M', p: 1, title: 'Změna za 1 měsíc' },
      { k: 'ret_ytd', l: 'YTD', p: 1, title: 'Od začátku roku' },
      { k: 'ret_1y', l: '1R', p: 1, title: 'Změna za 1 rok' },
      { k: 'cagr_5y', l: '5R p.a.', p: 1, title: 'Průměrný roční růst za 5 let' },
      { k: 'dd_from_ath', l: 'Od max.', p: 1, title: 'Kolik chybí k historickému maximu' },
      { k: 'ret_custom', l: 'Vlastní', title: 'Změna za vlastní období (vyber nad tabulkou)', cust: true },
    ];
    const valOf = (c, t) => c.cust ? (custRange && I.closes ? I.closes.ret(t.symbol, custRange.from, custRange.to) : null)
      : c.get ? c.get(t) : t.m ? t.m[c.k] : null;
    let sort = lsGet(LSK.sort, { k: 'ret_ytd', asc: false });
    const drawTable = () => {
      const tbl = document.getElementById('x-idx-tbl'); if (!tbl) return;
      const vis = cols.filter(c => (!c.opt || idx.some(t => t.m && t.m[c.k] != null)) && (!c.cust || closesOk));
      if (!vis.some(c => c.k === sort.k)) sort = { k: 'name', asc: true };
      const sc = vis.find(c => c.k === sort.k);
      const rows = [...idx].sort((a, b) => {
        const va = valOf(sc, a), vb = valOf(sc, b);
        if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
        const r = typeof va === 'string' ? va.localeCompare(vb, 'cs') : va - vb;
        return sort.asc ? r : -r;
      });
      const head = c => c.cust ? `Vlastní <span class="small">(${esc(rangeLabel(custRange))})</span>` : esc(c.l);
      tbl.innerHTML = `<thead><tr>${vis.map(c => `<th data-k="${c.k}" title="${esc(c.title || '')}" class="${c.k === sort.k ? 'sorted' + (sort.asc ? ' asc' : '') : ''}">${head(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(t => `<tr class="click" data-s="${esc(t.symbol)}">${vis.map(c => {
          if (c.k === 'name') return `<td class="nmcell"><span class="sym">${esc(nameOf(t))}</span><div class="nm">${esc(t.symbol)}${t.tracked_by && t.tracked_by.length ? ' ' + levBadges(t, 2) : ''}</div></td>`;
          if (c.k === 'price') return `<td class="num">${ptsFmt(t.m && t.m.price)}</td>`;
          const v = valOf(c, t);
          return `<td class="num ${c.k === 'dd_from_ath' ? '' : cls(v)}">${c.k === 'dd_from_ath' ? pct(v, 1, false) : pct(v, 1)}</td>`;
        }).join('')}</tr>`).join('')}</tbody>`;
    };
    document.getElementById('x-idx-tbl').addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const th = e.target.closest('th[data-k]');
      if (th) { const k = th.dataset.k; sort = sort.k === k ? { k, asc: !sort.asc } : { k, asc: k === 'name' }; lsSet(LSK.sort, sort); drawTable(); return; }
      const tr = e.target.closest('tr[data-s]'); if (tr) location.hash = `#/t/${encodeURIComponent(tr.dataset.s)}`;
    });
    drawTable();
    if (I.closes && typeof I.closes.load === 'function' && typeof I.closes.ret === 'function') {
      try {
        await I.closes.load();
        closesOk = true;
        document.getElementById('x-idx-tpp-wrap').hidden = false;
        periodPicker(document.getElementById('x-idx-tpp'), {
          presets: ['1T', '1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '3M', key: 'inv.per.indexy_tbl',
          onChange(r) { custRange = r; drawTable(); },
        });
      } catch (e) { console.warn('indexy: closes nedostupné', e); closesOk = false; drawTable(); }
    }

    // ---------- graf ----------
    let sel = lsGet(LSK.sel, null);
    if (!Array.isArray(sel)) sel = DEF_SEL.filter(s => by.has(s));
    sel = sel.filter(s => by.has(s));
    if (!sel.length) sel = idx.slice(0, 4).map(t => t.symbol);
    const chipsEl = document.getElementById('x-idx-chips');
    const drawChips = () => {
      chipsEl.innerHTML = idx.map(t => `<span class="chip ${sel.includes(t.symbol) ? 'active' : ''}" role="checkbox" aria-checked="${sel.includes(t.symbol)}" tabindex="0" data-s="${esc(t.symbol)}"><i style="background:${colorOf.get(t.symbol)}"></i>${esc(nameOf(t))}</span>`).join('');
    };
    drawChips();
    let range = null, chart = null, gen = 0;
    const css2 = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const drawChart = async () => {
      const my = ++gen;
      const el = document.getElementById('x-idx-chart'), leg = document.getElementById('x-idx-leg');
      if (!el) return;
      const data = await Promise.all(sel.map(s => series(s).then(d => [s, d])));
      if (my !== gen || !el.isConnected) return;
      const L = window.LightweightCharts;
      if (chart) { try { chart.remove(); } catch { } chart = null; }
      el.innerHTML = '';
      const ok = data.filter(x => x[1]);
      if (!L) { el.innerHTML = '<p class="muted small">Knihovna grafů se nenačetla.</p>'; leg.innerHTML = ''; return; }
      if (!ok.length) { el.innerHTML = `<p class="muted small">${sel.length ? 'Pro vybrané indexy chybí historie cen.' : 'Vyber nahoře aspoň jeden index.'}</p>`; leg.innerHTML = ''; return; }
      const last = ok.map(x => x[1].t.at(-1)).sort().at(-1);
      const fd = range && rangeFrom(range, last);
      const from = fd && !isNaN(fd) ? iso(fd) : null;
      const to = range && range.to ? range.to : null;
      chart = L.createChart(el, {
        autoSize: true,
        layout: { background: { type: 'solid', color: css2('--bg') }, textColor: css2('--fg'), attributionLogo: true },
        grid: { vertLines: { color: css2('--line') }, horzLines: { color: css2('--line') } },
        rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false }, localization: { locale: 'cs-CZ' },
        crosshair: { mode: L.CrosshairMode.Normal },
      });
      const items = [];
      for (const [s, d] of ok) {
        let i0 = from ? d.t.findIndex(x => x >= from) : 0; if (i0 < 0) continue;
        let i1 = d.t.length - 1; if (to) { while (i1 > i0 && d.t[i1] > to) i1--; }
        if (i1 <= i0) continue;
        const b = d.c[i0], col = colorOf.get(s);
        const ser = chart.addSeries(L.LineSeries, { color: col, lineWidth: 2, priceLineVisible: false,
          priceFormat: { type: 'custom', formatter: x => U().fmt(x, 1) + ' %' }, title: by.get(s) ? nameOf(by.get(s)) : s });
        ser.setData(d.t.slice(i0, i1 + 1).map((t, j) => ({ time: t, value: (d.c[i0 + j] / b - 1) * 100 })));
        const chg = d.c[i1] / b - 1;
        const late = from && (new Date(d.t[i0]) - new Date(from)) > 7 * 864e5 ? ` <span class="muted" title="data až od ${dcz(d.t[i0])}">(od ${dcz(d.t[i0])})</span>` : '';
        items.push([chg, `<span><i style="background:${col}"></i>${esc(by.get(s) ? nameOf(by.get(s)) : s)} <b class="${cls(chg)}">${pct(chg, 1)}</b>${late}</span>`]);
      }
      chart.timeScale().fitContent();
      leg.innerHTML = items.length ? items.sort((a, b) => b[0] - a[0]).map(x => x[1]).join('') + `<span class="muted">${esc(rangeLabel(range))}</span>` : '<span class="muted">Ve zvoleném období nejsou data.</span>';
    };
    const toggle = s => {
      sel = sel.includes(s) ? sel.filter(x => x !== s) : [...sel, s];
      lsSet(LSK.sel, sel); drawChips(); drawChart();
    };
    chipsEl.addEventListener('click', e => { const c = e.target.closest('.chip[data-s]'); if (c) toggle(c.dataset.s); });
    chipsEl.addEventListener('keydown', e => { const c = e.target.closest('.chip[data-s]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(c.dataset.s); } });
    periodPicker(document.getElementById('x-idx-cpp'), {
      presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '1R', key: 'inv.per.indexy_graf',
      onChange(r) { range = r; drawChart(); },
    });
  }

  I.addView('indexy', 'Indexy', view);
  I.indices = { regionOf, nameOf, isIndex };
})();
