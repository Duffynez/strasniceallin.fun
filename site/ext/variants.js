/* Pákové varianty (×2, ×3, short) firem a pákové produkty na index/ETF.
 * – Přehled: řádky s `variant_of` skrývá app.js (viewList); u firmy se ukáže odznak „2× · 3×“ a volitelný sloupec „Páka 1D“.
 * – Detail firmy / podkladu: sekce „Pákové varianty“ / „Pákové produkty na tento podklad“ (tabulka + normalizovaný graf v %).
 * – Detail varianty: banner „Páková varianta ×3 na NVDA → detail firmy“.
 * Data: data/x_variants.json (pipeline, mapa podklad → {underlying, variants[]}); když chybí, počítá se ze summary.json
 * (řádky mají variant_of / tracks / leverage, podklad případně variants / tracked_by). Jen informace, ne doporučení.
 */
(() => {
  'use strict';
  const I = window.INV;
  if (!I) return;
  const U = () => I.util || {};
  const esc = s => (U().esc ? U().esc(s) : String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'));
  const pct = (v, d = 1, sign = true) => (U().pct ? U().pct(v, d, sign) : v == null ? '–' : (v * 100).toFixed(d) + ' %');
  const cls = v => (U().cls ? U().cls(v) : '');
  const fmtPx = v => (U().fmtPx ? U().fmtPx(v) : v == null ? '–' : String(v));
  const isNum = v => typeof v === 'number' && isFinite(v);
  const num = v => (isNum(v) ? v : null);

  // ---------- výběr období (INV.util.periodPicker; bez něj původní tlačítka) ----------
  const PER = (() => {
    const iso = d => d.toISOString().slice(0, 10);
    /** ISO datum začátku období (null = od začátku dat); `last` = poslední datum dat */
    const start = (r, last) => {
      if (!r || r.key === 'Max') return null;
      if (r.key === 'custom') return r.from || null;
      return U().presetFrom(r.key, (last || iso(new Date())).slice(0, 10)) || r.from || null;
    };
    const end = r => (r && r.key === 'custom' && r.to) || null;
    const dcz = x => (U().dcz ? U().dcz(x) : x);
    const label = r => (r && r.key === 'custom' ? `${r.from ? dcz(r.from) : 'od začátku'} – ${r.to ? dcz(r.to) : 'dnes'}` : (r && r.key) || '');
    const picker = (el, o) => {
      const P = U().periodPicker;
      if (typeof P === 'function') { try { return P(el, o); } catch (e) { console.error(e); } }
      let cur = o.value;
      const paint = () => { el.innerHTML = o.presets.map(k => `<button type="button" data-r="${k}"${k === cur ? ' class="on"' : ''}>${k}</button>`).join(''); };
      paint();
      el.onclick = e => { const b = e.target.closest('button[data-r]'); if (!b) return; cur = b.dataset.r; paint(); o.onChange({ key: cur, from: null, to: null }); };
      o.onChange({ key: cur, from: null, to: null });
    };
    /** index základního bodu: poslední datum <= from (jinak první bod) */
    const i0Of = (t, from) => { if (!from) return 0; let k = -1; for (let i = 0; i < t.length && t[i] <= from; i++) k = i; return Math.max(k, 0); };
    const i1Of = (t, to) => { if (!to) return t.length - 1; let k = -1; for (let i = 0; i < t.length && t[i] <= to; i++) k = i; return k; };
    return { start, end, label, picker, i0Of, i1Of };
  })();

  document.head.insertAdjacentHTML('beforeend', `<style id="x-var-css">
    .x-var-badge{display:inline-block;margin-left:6px;padding:0 5px;border-radius:6px;font-size:11px;line-height:16px;font-weight:600;
      background:var(--chip);color:var(--acc);border:1px solid var(--line);vertical-align:1px;white-space:nowrap}
    .x-var-badge.short{color:var(--down)}
    .x-var-l1d{white-space:nowrap;font-size:12px}
    .x-var-l1d span+span{margin-left:6px}
    .x-var-sec h2 .small{font-weight:400}
    .x-var-sec table td.sym a{font-weight:600}
    .x-var-sec tr.base td{background:var(--card)}
    .x-var-lev{font-weight:700;white-space:nowrap}
    .x-var-lev.short{color:var(--down)}
    .x-var-tb{display:flex;gap:6px;align-items:center;margin:10px 0 4px;flex-wrap:wrap}
    .x-var-per{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
    .x-var-tb button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
    .x-var-chart{height:260px;position:relative}
    .x-var-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;margin-top:4px}
    .x-var-legend i{display:inline-block;width:12px;height:3px;border-radius:2px;vertical-align:3px;margin-right:4px}
    .banner.x-var-banner{margin:8px 0}
  </style>`);

  // ---------- data ----------
  let X = null, Xp = null;   // x_variants.json (null = chybí)
  const loadX = () => Xp || (Xp = (U().getJSON ? U().getJSON('data/x_variants.json') : fetch('data/x_variants.json').then(r => (r.ok ? r.json() : null)))
    .then(j => {
      if (!j || typeof j !== 'object') return (X = {});
      const m = j.underlyings || j.by_underlying || j.data || j;   // tolerantní k obalu
      X = {};
      for (const [k, v] of Object.entries(m)) if (v && Array.isArray(v.variants)) X[k] = v;
      return X;
    })
    .catch(() => (X = {})));

  const S = () => I.S || {};
  const rowOf = sym => (S().tickers || []).find(t => t.symbol === sym) || null;
  const levTxt = l => (isNum(l) ? (l < 0 ? '−×' : '×') + Math.abs(l) : '×?');
  const badgeTxt = l => (l < 0 ? '−' : '') + Math.abs(l) + '×';

  /** „2× · 3× · −3×“; od pěti násobků výš jen rozsahy „2–5× · −2 až −5×“, ať odznak neroztáhne řádek */
  const badgeList = levs => {
    if (levs.length < 5) return levs.map(badgeTxt).join(' · ');
    const rng = (l, neg) => (l.length < 2 ? l.map(badgeTxt).join('') : neg ? `${badgeTxt(l[0]).slice(0, -1)} až ${badgeTxt(l.at(-1))}` : `${l[0]}–${l.at(-1)}×`);
    return [rng(levs.filter(l => l > 0)), rng(levs.filter(l => l < 0), true)].filter(Boolean).join(' · ');
  };

  // metriky podkladu: summary/detail doplněné o čísla z x_variants.json
  const baseM = (sym, m) => {
    const o = Object.assign({}, m || {}), xu = X && X[sym] && X[sym].underlying;
    if (xu) for (const [k, v] of Object.entries(xu)) if (isNum(v)) o[k] = v;
    return o;
  };
  /** Varianty podkladu `sym`: [{symbol, leverage, name, price, currency, chg_1d, ret_1m, ret_ytd, ret_1y, vol_1y, mdd, naive_1y, decay_1y, kind}] */
  function variantsOf(sym) {
    const tk = S().tickers || [], base = rowOf(sym), xu = X && X[sym];
    const out = new Map();
    const add = (s, kind, extra) => {
      if (!s || s === sym) return;
      const r = rowOf(s), prev = out.get(s) || {};
      const m = (r && r.m) || {};
      const v = {
        symbol: s, kind: prev.kind || kind,
        leverage: num(prev.leverage) ?? num(extra && extra.leverage) ?? num(r && r.leverage),
        name: prev.name || (extra && extra.name) || (r && r.name) || '',
        currency: prev.currency || (extra && extra.currency) || (r && r.currency) || '',
      };
      for (const k of ['price', 'chg_1d', 'ret_1m', 'ret_ytd', 'ret_1y', 'vol_1y', 'mdd', 'naive_1y', 'decay_1y'])
        v[k] = num(prev[k]) ?? num(extra && extra[k]) ?? num(m[k]);
      out.set(s, v);
    };
    if (xu) for (const v of xu.variants) add(v.symbol, (rowOf(v.symbol) || {}).tracks === sym ? 'tracks' : v.kind || 'variant', v);
    for (const t of tk) {
      if (t.variant_of === sym) add(t.symbol, 'variant');
      else if (t.tracks === sym) add(t.symbol, 'tracks');
    }
    for (const [fld, kind] of [['variants', 'variant'], ['tracked_by', 'tracks']]) {
      const l = base && base[fld];
      if (Array.isArray(l)) for (const v of l) typeof v === 'string' ? add(v, kind) : v && add(v.symbol, kind, v);
    }
    // naivní páka × podklad (1R) a „decay“ = skutečnost − naivní
    const bm = baseM(sym, base && base.m);
    const u1y = num(bm.ret_1y);
    for (const v of out.values()) {
      if (v.naive_1y == null && u1y != null && v.leverage != null) v.naive_1y = Math.max(-1, v.leverage * u1y);   // víc než celý vklad ztratit nejde
      if (v.decay_1y == null && v.naive_1y != null && v.ret_1y != null) v.decay_1y = v.ret_1y - v.naive_1y;
    }
    return [...out.values()].sort((a, b) => (b.leverage === 1) - (a.leverage === 1) || (b.leverage ?? 0) - (a.leverage ?? 0) || a.symbol.localeCompare(b.symbol));
  }
  const underlyingOf = sym => {
    const r = rowOf(sym);
    if (r && (r.variant_of || r.tracks)) return { sym: r.variant_of || r.tracks, lev: num(r.leverage), kind: r.variant_of ? 'variant' : 'tracks' };
    if (X) for (const [u, x] of Object.entries(X)) {
      const v = x.variants.find(y => y.symbol === sym);
      if (v) return { sym: u, lev: num(v.leverage), kind: 'variant' };
    }
    return null;
  };

  // ---------- Přehled: odznak u firmy + sloupec „Páka 1D“ ----------
  I.addColumn && I.addColumn({
    key: 'lev_best', label: 'Páka 1D', group: 'Ostatní', type: 'pct', digits: 1, def: false, order: 125,
    title: 'Dnešní změna pákových variant firmy / pákových produktů na podklad (×2, ×3…); třídí se podle varianty s nejvyšší pákou',
    get: t => { const v = variantsOf(t.symbol).filter(x => x.chg_1d != null && x.leverage !== 1); return v.length ? v[0].chg_1d : null; },
    html: t => {
      const v = variantsOf(t.symbol).filter(x => x.chg_1d != null && x.leverage !== 1);
      return v.length ? `<span class="x-var-l1d">${v.map(x => `<span class="${cls(x.chg_1d)}" title="${esc(x.symbol)}">${levTxt(x.leverage)} ${pct(x.chg_1d, 1)}</span>`).join('')}</span>` : '–';
    },
  });
  I.addListHook && I.addListHook(async app => {
    const tbl = app.querySelector('#tbl'); if (!tbl) return;
    await loadX();
    const paint = () => tbl.querySelectorAll('tr.click[data-s]').forEach(tr => {
      if (tr.querySelector('.x-var-badge')) return;
      const vs = variantsOf(tr.dataset.s).filter(v => v.leverage != null && v.leverage !== 1);
      if (!vs.length) return;
      const levs = [...new Set(vs.map(v => v.leverage))].sort((a, b) => (a < 0) - (b < 0) || Math.abs(a) - Math.abs(b));
      const tip = 'Pákové varianty: ' + vs.map(v => `${v.symbol} ${levTxt(v.leverage)}`).join(', ') + ' – detail na stránce podkladu';
      tr.querySelector('.sym')?.insertAdjacentHTML('afterend',
        `<span class="x-var-badge${levs.every(l => l < 0) ? ' short' : ''}" title="${esc(tip)}">${badgeList(levs)}</span>`);
    });
    paint();
    new MutationObserver(paint).observe(tbl, { childList: true });
    // sloupec „Páka 1D“ mohl být vykreslen před načtením x_variants.json
    if (X && Object.keys(X).length && tbl.querySelector('th[data-k="lev_best"]')) I.redrawList?.();
  });

  // ---------- Detail ----------
  let chart = null;
  async function series(sym) {
    try {
      const d = await U().getJSON(`data/t/${U().safe ? U().safe(sym) : sym}.json`);
      const o = d && d.ohlcv; if (!o || !Array.isArray(o.t)) return null;
      const a = Array.isArray(o.a) && o.a.length === o.t.length ? o.a : o.c;
      const t = [], v = [];
      for (let i = 0; i < o.t.length; i++) if (isNum(a[i]) && a[i] > 0) { t.push(o.t[i]); v.push(a[i]); }
      return t.length > 1 ? { t, v } : null;
    } catch { return null; }
  }
  const COLORS = ['#f59e0b', '#8b5cf6', '#ef4444', '#10b981', '#ec4899', '#14b8a6', '#a3a3a3', '#84cc16', '#d946ef', '#92400e', '#0ea5e9'];

  function mountChart(box, base, list) {
    const el = box.querySelector('.x-var-chart'), leg = box.querySelector('.x-var-legend'), tb = box.querySelector('.x-var-tb');
    if (!el) return;
    const syms = [base, ...list.map(v => v.symbol)];
    let range = { key: '3M', from: null, to: null }, data = null, dataP = null, seq = 0;
    const cells = box.querySelectorAll('td.x-var-p'), pth = box.querySelector('th.x-var-pth');
    const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const draw = async () => {
      const my = ++seq;
      if (!data) data = await (dataP = dataP || Promise.all(syms.map(series)));
      if (!el.isConnected || my !== seq) return;
      const L = window.LightweightCharts;
      const ok = syms.map((s, i) => [s, data[i], i]).filter(x => x[1]);
      if (!L || ok.length < 2) {
        el.innerHTML = '<p class="muted small">Graf není k dispozici (chybí cenová historie variant).</p>'; el.style.height = 'auto'; tb.hidden = true;
        if (pth) pth.hidden = true; cells.forEach(c => { c.hidden = true; }); return;
      }
      const last = ok.map(x => x[1].t.at(-1)).sort().at(-1);
      const from = PER.start(range, last), to = PER.end(range);
      const per = {};
      if (chart) { try { chart.remove(); } catch { } }
      chart = L.createChart(el, {
        autoSize: true,
        layout: { background: { type: 'solid', color: css('--bg') }, textColor: css('--fg'), attributionLogo: true },
        grid: { vertLines: { color: css('--line') }, horzLines: { color: css('--line') } },
        rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false }, localization: { locale: 'cs-CZ' },
      });
      const items = [];
      for (const [s, d, i] of ok) {
        const i0 = PER.i0Of(d.t, from), i1 = PER.i1Of(d.t, to);
        if (i1 <= i0 || (to && d.t[i0] > to)) continue;   // v období nejsou aspoň 2 body
        const b = d.v[i0], col = i === 0 ? css('--acc') : COLORS[(i - 1) % COLORS.length];
        const v = list.find(x => x.symbol === s);
        const ser = chart.addSeries(L.LineSeries, { color: col, lineWidth: i === 0 ? 2.5 : 1.5, priceLineVisible: false,
          priceFormat: { type: 'custom', formatter: x => (U().fmt ? U().fmt(x, 1) : x.toFixed(1)) + ' %' }, title: s });
        ser.setData(d.t.slice(i0, i1 + 1).map((t, j) => ({ time: t, value: (d.v[i0 + j] / b - 1) * 100 })));
        const chg = d.v[i1] / b - 1;
        per[s] = { chg, from: d.t[i0], to: d.t[i1] };
        items.push(`<span><i style="background:${col}"></i>${esc(s)}${v ? ' ' + levTxt(v.leverage) : ''} <b class="${cls(chg)}">${pct(chg, 1)}</b></span>`);
      }
      chart.timeScale().fitContent();
      leg.innerHTML = items.length ? items.join('') : '<span class="muted">Ve zvoleném období nejsou data.</span>';
      // sloupec „Zvolené období“ v tabulce: skutečný výnos a naivní páka × podklad
      if (pth) pth.textContent = PER.label(range);
      const bp = per[base] && per[base].chg;
      cells.forEach(c => {
        const p = per[c.dataset.s], v = list.find(x => x.symbol === c.dataset.s);
        c.className = 'num x-var-p ' + (p ? cls(p.chg) : '');
        c.innerHTML = p ? pct(p.chg, 1) : '–';
        const naive = v && isNum(v.leverage) && isNum(bp) ? Math.max(-1, v.leverage * bp) : null;
        c.title = p ? `${U().dcz ? U().dcz(p.from) : p.from} – ${U().dcz ? U().dcz(p.to) : p.to}` +
          (naive != null ? `; naivně ${levTxt(v.leverage)} × ${base}: ${pct(naive, 1)}, rozdíl ${pct(p.chg - naive, 1)}` : '') : 'bez dat v tomto období';
      });
    };
    const slot = tb.querySelector('.x-var-per');
    PER.picker(slot, { presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '3M', key: 'inv.per.variants',
      onChange: r => { range = r || range; draw(); } });
  }

  function section(d) {
    const sym = d.symbol, list = variantsOf(sym);
    if (!list.length) return '';
    const tracks = list.some(v => v.kind === 'tracks') || ['ETF', 'INDEX', 'MUTUALFUND'].includes(String(d.type || '').toUpperCase());
    const isIdx = !!(U().isIndexRow && U().isIndexRow(d)), plain = v => v.leverage === 1;
    const where = s => (isIdx ? `<td>${U().listingsCell({ listings: rowOf(s)?.listings })}</td>` : '');
    const count = list.length + (d.index_name ? 1 : 0);   // ETF zastupující index je taky produkt
    const title = isIdx ? 'Co se dá na tento index koupit' : tracks ? 'Pákové produkty na tento podklad' : 'Pákové varianty';
    const rm = (rowOf(sym) || {}).m || {}, bm = baseM(sym, d.m || rm);
    if (rm.q_time) for (const k of ['price', 'chg_1d']) bm[k] = num(rm[k]) ?? bm[k];   // stejné průběžné číslo jako v hlavičce
    const td = (v, d2 = 1) => `<td class="num ${cls(v)}">${pct(v, d2)}</td>`;
    const czk1 = s => num(((rowOf(s) || {}).m || {}).ret_1y_czk), ccy = new Set([d.currency, ...list.map(v => v.currency)].filter(Boolean));
    const lev = l => `<span class="x-var-lev${l < 0 ? ' short' : ''}">${levTxt(l)}</span>`;
    const theo = v => (isNum(v.leverage) && isNum(bm.vol_1y) ? (v.leverage * v.leverage - v.leverage) / 2 * bm.vol_1y * bm.vol_1y : null);
    const rows = list.map(v => {
      const th = theo(v);
      const tip = `Naivně ${levTxt(v.leverage)} × ${sym} za 1R: ${pct(v.naive_1y)}; skutečnost ${pct(v.ret_1y)}` +
        (th != null ? `; teoretická ztráta z denního rebalancování ≈ ${pct(-th, 1)} (L·(L−1)/2·σ², σ = ${pct(bm.vol_1y, 0, false)})` : '');
      return `<tr><td class="sym"><a href="#/t/${encodeURIComponent(v.symbol)}">${esc(v.symbol)}</a><div class="nm">${esc(v.name)}</div></td>
        <td>${plain(v) ? 'bez páky' : lev(v.leverage)}</td>${where(v.symbol)}<td class="num">${fmtPx(v.price)} <span class="muted small">${esc(v.currency)}</span></td>
        ${td(v.chg_1d, 2)}${td(v.ret_1m)}${td(v.ret_ytd)}${td(v.ret_1y)}${td(czk1(v.symbol))}
        ${plain(v) ? '<td class="num muted hide-m">–</td><td class="num">–</td>' : `<td class="num muted hide-m">${pct(v.naive_1y)}</td><td class="num ${cls(v.decay_1y)}" title="${esc(tip)}">${pct(v.decay_1y)}</td>`}
        <td class="num x-var-p" data-s="${esc(v.symbol)}">…</td></tr>`;
    }).join('');
    const html = `<section class="x-var-sec"><h2>${title} <span class="small muted">${count} ${count === 1 ? 'produkt' : count < 5 ? 'produkty' : 'produktů'} · srovnání s ${esc(isIdx ? d.index_name || d.name : sym)}</span></h2>
      <div class="scroll"><table class="grid small">
        <tr><th>Ticker</th><th>Páka</th>${isIdx ? '<th>Kde koupit</th>' : ''}<th>Cena</th><th>1D</th><th>1M</th><th>${esc(U().ytdLabel())}</th><th>1R</th><th title="Výnos za 1 rok v korunách (kurz ČNB) – jediné číslo, podle kterého jde porovnat fond v eurech s fondem v dolarech">1R v Kč</th>
          <th class="hide-m" title="páka × výnos podkladu za 1 rok">Naivně 1R</th><th title="skutečný výnos 1R minus naivní páka × podklad (záporné = varianta zaostala)">Rozdíl (decay)</th>
          <th class="x-var-pth" title="Výnos za období zvolené u grafu níže (najeď myší na číslo: naivní páka × podklad a rozdíl)">Období</th></tr>
        <tr class="base"><td class="sym">${esc(sym)}<div class="nm">${esc(d.name || '')}</div></td><td>${isIdx ? (d.index_name ? 'bez páky' : 'index') : lev(1)}</td>${isIdx ? (d.index_name ? where(sym) : '<td class="muted small">přímo nejde</td>') : ''}
          <td class="num">${fmtPx(bm.price)} <span class="muted small">${esc(U().unitOf ? U().unitOf(d) : d.currency || '')}</span></td>
          ${td(bm.chg_1d, 2)}${td(bm.ret_1m)}${td(bm.ret_ytd)}${td(bm.ret_1y)}${td(num(bm.ret_1y_czk))}<td class="num muted hide-m">–</td><td class="num">–</td>
          <td class="num x-var-p" data-s="${esc(sym)}">…</td></tr>
        ${rows}</table></div>
      ${ccy.size > 1 ? `<p class="small muted">Produkty jsou v různých měnách (${esc([...ccy].join(', '))}). Sloupce bez „v Kč“ i graf ukazují výnos v měně produktu, takže část rozdílu dělá jen kurz. Porovnávej podle „1R v Kč“.</p>` : ''}
      <div class="x-var-tb"><span class="small muted">Vývoj v % od začátku období:</span><span class="x-var-per"></span></div>
      <div class="x-var-chart"></div><div class="x-var-legend"></div>
      <details><summary class="small">Proč ×3 produkt za rok neudělá ×3 výnosu podkladu?</summary><p class="small muted">
        Pákové ETP/ETF se <b>rebalancují denně</b>: páka platí pro změnu za jeden den, ne za delší období. Za týdny a měsíce se
        výsledek skládá z denních změn, a proto se liší od prostého „páka × výnos podkladu“. V kolísavém trhu bez trendu
        výsledek typicky zaostává (tzv. <i>volatility decay</i>, přibližně L·(L−1)/2 · σ² ročně, kde σ je volatilita podkladu),
        v silném a klidném trendu může být naopak lepší. Při prudkém propadu může páková varianta ztratit většinu hodnoty
        a z nízké základny se vrací pomaleji. Do rozdílu se promítají i poplatky (TER), náklady financování, swapy a u
        produktů v jiné měně kurz. Short (−×) produkty vydělávají při poklesu podkladu – také jen v denním horizontu.
        Sloupec „Rozdíl“ = skutečný výnos za 1R minus naivní páka × výnos podkladu. Jen informace, ne investiční doporučení.
        Zdroj cen: Yahoo Finance (výpočet z denních zavíracích cen).</p></details></section>`;
    return { html, mount: box => {
      const ch = document.getElementById('chart');   // posunout sekci vysoko – hned pod hlavní graf
      if (ch && ch.parentNode) ch.parentNode.insertBefore(box, ch.nextSibling);
      mountChart(box, sym, list);
    } };
  }

  const mountBanner = box => {
    const h = document.querySelector('.detail-head');
    if (h && h.parentNode) h.parentNode.insertBefore(box, h.nextSibling);
  };
  function banner(d) {
    const u = underlyingOf(d.symbol); if (!u) return '';
    const ur = rowOf(u.sym), short = u.lev != null && u.lev < 0;
    if (ur && U().isIndexRow && U().isIndexRow(ur)) {
      const nm = esc(ur.index_name || ur.name);
      const h = `<div class="banner x-var-banner">${u.lev === 1 ? 'Produkt bez páky' : `Násobený produkt ${levTxt(u.lev)}${short ? ' (short)' : ''}`} na index <b>${nm}</b> → <a href="#/t/${encodeURIComponent(u.sym)}">detail indexu a ostatní produkty</a>${u.lev === 1 ? '' : '\n        <span class="small muted">· násobí jen denní pohyb – za delší dobu se výnos liší</span>'}</div>`;
      return { html: h, mount: mountBanner };
    }
    const what = u.kind === 'tracks' ? `Pákový produkt ${levTxt(u.lev)}${short ? ' (short)' : ''} na ${esc(u.sym)}` : `Páková varianta ${levTxt(u.lev)}${short ? ' (short)' : ''} na ${esc(u.sym)}`;
    const html = `<div class="banner x-var-banner">${what}${ur && ur.name ? ` <span class="muted">(${esc(ur.name)})</span>` : ''} →
      <a href="#/t/${encodeURIComponent(u.sym)}">${u.kind === 'tracks' || (ur && ur.type === 'ETF') ? 'detail podkladu' : 'detail firmy'}</a>
      <span class="small muted">· denně rebalancovaná páka – za delší dobu se výnos liší od ${levTxt(u.lev)} výnosu podkladu</span></div>`;
    return { html, mount: mountBanner };
  }

  I.addTickerSection(async d => {
    if (!d || !d.symbol) return '';
    await loadX();
    const b = banner(d), s = section(d);
    if (b && s) return { html: b.html + s.html, mount: box => {   // varianta může mít i vlastní varianty (vzácné)
      const [bb, ss] = [...box.children]; const w1 = document.createElement('div'), w2 = document.createElement('div');
      w1.className = w2.className = 'ext'; w1.appendChild(bb); w2.appendChild(ss); box.replaceWith(w1, w2);
      b.mount(w1); s.mount(w2);
    } };
    return b || s;
  }, 1);

  // pro ladění v konzoli
  I.variants = { variantsOf, underlyingOf, load: loadX };
})();
