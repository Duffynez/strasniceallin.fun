/* Sektorová a regionální mapa na stránce Makro: výkonnost 1D / 1M / YTD.
 * Data: data/x_heatmap.json (generuje pipeline/x_heatmap.py z Yahoo, UCITS ETF z Xetry v EUR, PX v CZK).
 */
(() => {
  'use strict';
  const U = () => INV.util;
  const KEY = 'inv.heatmap.ccy';
  const css = document.createElement('style');
  css.textContent = `.x-heatmap table{border-collapse:separate;border-spacing:2px;width:100%;max-width:640px}
    .x-heatmap td,.x-heatmap th{padding:4px 8px;font-size:13px} .x-heatmap th{text-align:right;color:var(--muted);font-weight:500}
    .x-heatmap th:first-child,.x-heatmap td:first-child{text-align:left}
    .x-heatmap td.hm{text-align:right;border-radius:4px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .x-heatmap .hm-tabs button{margin-right:6px} .x-heatmap .hm-tabs button.on{border-color:var(--acc);color:var(--acc)}
    .x-heatmap details>summary{cursor:pointer}`;
  document.head.appendChild(css);

  // barva: zelená/červená, sytost podle velikosti pohybu vůči typickému rozsahu sloupce
  const SCALE = { d1: 0.02, m1: 0.06, ytd: 0.2 };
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
    const val = (r, k) => mode === 'czk' ? r.czk?.[k] ?? null : r[k];
    const table = (grp, title) => {
      const rows = D.rows.filter(r => r.group === grp);
      if (!rows.length) return '';
      return `<h3>${title}</h3><table><thead><tr><th></th><th>1D</th><th>1M</th><th>YTD</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td title="${esc(r.symbol)} · ${esc(r.ccy)} · ${dcz(r.date)}">${esc(r.label)}${mode === 'loc' && r.ccy !== 'EUR' ? ` <span class="small muted">${esc(r.ccy)}</span>` : ''}</td>
          ${['d1', 'm1', 'ytd'].map(k => { const v = val(r, k); return `<td class="hm" style="${bg(v, k)}">${pct(v, 1)}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table>`;
    };
    const body = () => `<div class="hm-tabs small"><button data-m="loc" class="${mode === 'loc' ? 'on' : ''}">v měně fondu (EUR)</button><button data-m="czk" class="${mode === 'czk' ? 'on' : ''}">v Kč</button></div>
      <div class="two"><div>${table('sector', 'Sektory (MSCI World, Xtrackers/iShares UCITS ETF)')}</div><div>${table('region', 'Regiony')}</div></div>
      <p class="small muted">Celkový výnos UCITS ETF z Xetry (včetně reinvestovaných dividend), stav k ${dcz(D.generated)}. Zdroj: ${esc(D.src || 'Yahoo Finance')}. Jen přehled trhu, ne doporučení.</p>`;
    return {
      html: `<div class="x-heatmap"><details open><summary><b>Sektory a regiony</b> <span class="small muted">1D / 1M / YTD</span></summary><div class="hm-body">${body()}</div></details></div>`,
      mount(el) {
        el.addEventListener('click', e => {
          const m = e.target?.dataset?.m; if (!m) return;
          mode = m; localStorage.setItem(KEY, m);
          el.querySelector('.hm-body').innerHTML = body();
        });
      }
    };
  }, 40);
})();
