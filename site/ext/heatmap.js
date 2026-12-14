/* Sektorová a regionální mapa na stránce Makro: výkonnost 1D / 1M / YTD (+ sloupec „Období“ s vlastním výběrem).
 * Data: data/x_heatmap.json (generuje pipeline/x_heatmap.py z Yahoo, UCITS ETF z Xetry v EUR, PX v CZK).
 * Sloupec „Období“ se ukáže jen když JSON obsahuje časové řady: hist = {dates: ['YYYY-MM-DD'…],
 * c: {SYM: [cena|null…]}, czk: {SYM: [cena v Kč|null…]}} (zarovnané na dates).
 */
(() => {
  'use strict';
  const U = () => INV.util;
  // ---------- výběr období (INV.util.periodPicker; bez něj původní tlačítka) ----------
  const PER = (() => {
    const iso = d => d.toISOString().slice(0, 10);
    /** ISO datum začátku období (null = od začátku dat); `last` = poslední datum dat */
    const start = (r, last) => {
      if (!r || r.key === 'Max') return null;
      if (r.key === 'custom') return r.from || null;
      const d = new Date((last || iso(new Date())).slice(0, 10) + 'T00:00:00Z');
      if (r.key === 'YTD') return `${d.getUTCFullYear() - 1}-12-31`;
      const m = /^(\d+)([MR])$/.exec(r.key || '');
      if (!m) return r.from || null;
      if (m[2] === 'R') d.setUTCFullYear(d.getUTCFullYear() - +m[1]); else d.setUTCMonth(d.getUTCMonth() - +m[1]);
      return iso(d);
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
  const KEY = 'inv.heatmap.ccy';
  const css = document.createElement('style');
  css.textContent = `.x-heatmap table{border-collapse:separate;border-spacing:2px;width:100%;max-width:640px}
    .x-heatmap td,.x-heatmap th{padding:4px 8px;font-size:13px} .x-heatmap th{text-align:right;color:var(--muted);font-weight:500}
    .x-heatmap th:first-child,.x-heatmap td:first-child{text-align:left}
    .x-heatmap td.hm{text-align:right;border-radius:4px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .x-heatmap .hm-tabs button{margin-right:6px} .x-heatmap .hm-per{display:inline-flex;gap:6px;flex-wrap:wrap;vertical-align:middle}
    .x-heatmap .hm-per button.on{background:var(--acc);color:#fff;border-color:var(--acc)} .x-heatmap .hm-mode button.on{border-color:var(--acc);color:var(--acc)}
    .x-heatmap details>summary{cursor:pointer}`;
  document.head.appendChild(css);

  // barva: zelená/červená, sytost podle velikosti pohybu vůči typickému rozsahu sloupce
  const SCALE = { d1: 0.02, m1: 0.06, ytd: 0.2, per: 0.2 };
  function bg(v, k) {
    if (v == null) return '';
    const a = Math.min(Math.abs(v) / SCALE[k], 1) * 0.55 + 0.06;
    return `background:${v >= 0 ? `rgba(22,163,74,${a.toFixed(2)})` : `rgba(220,38,38,${a.toFixed(2)})`}`;
  }

  INV.addMacroSection(async () => {
    const D = await U().getJSON('data/x_heatmap.json').catch(() => null);
    if (!D?.rows?.length) return '';
    const { esc, pct, dcz } = U();
    let mode = localStorage.getItem(KEY) === 'czk' ? 'czk' : 'loc';
    const H = D.hist && Array.isArray(D.hist.dates) && D.hist.dates.length > 1 ? D.hist : null;
    let range = null;
    // výnos za zvolené období z časové řady hist (poslední bod <= začátek → poslední bod <= konec)
    const perRet = r => {
      const a = (mode === 'czk' ? H.czk : H.c)?.[r.symbol]; if (!a || !range) return null;
      const t = H.dates, from = PER.start(range, t[t.length - 1]), to = PER.end(range);
      let i0 = PER.i0Of(t, from), i1 = PER.i1Of(t, to);
      while (i0 < t.length && !(a[i0] > 0)) i0++;
      while (i1 >= 0 && !(a[i1] > 0)) i1--;
      return i1 > i0 && (!to || t[i0] <= to) ? a[i1] / a[i0] - 1 : null;
    };
    const val = (r, k) => k === 'per' ? perRet(r) : mode === 'czk' ? r.czk?.[k] ?? null : r[k];
    const KS = () => H && range ? ['d1', 'm1', 'ytd', 'per'] : ['d1', 'm1', 'ytd'];
    const table = (grp, title) => {
      const rows = D.rows.filter(r => r.group === grp);
      if (!rows.length) return '';
      return `<h3>${title}</h3><table><thead><tr><th></th><th>1D</th><th>1M</th><th>YTD</th>${H && range ? `<th title="výnos za období zvolené nahoře">${esc(PER.label(range))}</th>` : ''}</tr></thead><tbody>
        ${rows.map(r => `<tr><td title="${esc(r.symbol)} · ${esc(r.ccy)} · ${dcz(r.date)}">${esc(r.label)}${mode === 'loc' && r.ccy !== 'EUR' ? ` <span class="small muted">${esc(r.ccy)}</span>` : ''}</td>
          ${KS().map(k => { const v = val(r, k); return `<td class="hm" style="${bg(v, k)}">${pct(v, 1)}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table>`;
    };
    const tabs = () => `<button data-m="loc" class="${mode === 'loc' ? 'on' : ''}">v měně fondu (EUR)</button><button data-m="czk" class="${mode === 'czk' ? 'on' : ''}">v Kč</button>`;
    const body = () => `<div class="two"><div>${table('sector', 'Sektory (MSCI World, Xtrackers/iShares UCITS ETF)')}</div><div>${table('region', 'Regiony')}</div></div>
      <p class="small muted">Celkový výnos UCITS ETF z Xetry (včetně reinvestovaných dividend), stav k ${dcz(D.generated)}. Zdroj: ${esc(D.src || 'Yahoo Finance')}. Jen přehled trhu, ne doporučení.</p>`;
    return {
      html: `<div class="x-heatmap"><details open><summary><b>Sektory a regiony</b> <span class="small muted">1D / 1M / YTD${H ? ' / vlastní období' : ''}</span></summary>
        <div class="hm-tabs small"><span class="hm-mode">${tabs()}</span>${H ? ' <span class="muted">· Období:</span> <span class="hm-per"></span>' : ''}</div>
        <div class="hm-body">${body()}</div></details></div>`,
      mount(el) {
        el.querySelector('.hm-mode').addEventListener('click', e => {
          const m = e.target?.dataset?.m; if (!m) return;
          mode = m; localStorage.setItem(KEY, m);
          el.querySelector('.hm-mode').innerHTML = tabs();
          el.querySelector('.hm-body').innerHTML = body();
        });
        const slot = el.querySelector('.hm-per');
        if (slot) PER.picker(slot, { presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '3M', key: 'inv.per.heatmap', min: H.dates[0], onChange: r => {
          if (!r) return; range = r; el.querySelector('.hm-body').innerHTML = body();
        } });
      }
    };
  }, 40);
})();
