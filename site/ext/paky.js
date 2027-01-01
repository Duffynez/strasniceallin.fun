/* Násobené produkty: úplný seznam (config/paky.yml → data/x_paky.json).
 * – Stránka #/nasobene: všechny produkty podle podkladu, hledání a filtr směru a burzy.
 * – Detail podkladu: rozbalovací seznam všech produktů na něj (i těch, u kterých web nesleduje cenu).
 */
(() => {
  'use strict';
  const I = window.INV;
  if (!I) return;
  const { esc, getJSON } = I.util;
  const EX = ['Londýn', 'Xetra', 'NYSE Arca'];
  let P = null;
  const load = () => P || (P = getJSON('data/x_paky.json').then(j => j.underlyings || {}).catch(e => { P = null; throw e; }));
  const row = s => (I.S.tickers || []).find(t => t.symbol === s);
  const nameOf = s => { const t = row(s); return t ? t.index_name || t.name : s; };
  const lev = l => `<b class="x-pk-l${l < 0 ? ' short' : ''}">${l < 0 ? '−' : ''}${String(Math.abs(l)).replace('.', ',')}×</b>`;
  const count = n => `${n} ${n === 1 ? 'produkt' : n > 1 && n < 5 ? 'produkty' : 'produktů'}`;
  const at = (p, ex) => p.items.filter(x => x.exchange === ex);

  document.head.insertAdjacentHTML('beforeend', `<style>
    .x-pk-l{white-space:nowrap}.x-pk-l.short{color:var(--down)}
    .x-pk-f{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}
    .x-pk-f input{flex:1 1 200px;max-width:320px}
    table.grid.x-pk tr th,table.grid.x-pk tr td{text-align:left;vertical-align:top}.x-pk td:first-child{width:56px}.x-pk .nm{white-space:normal;min-width:190px}
    .x-pk tr.u th{text-align:left;padding-top:16px;font-size:15px}
    .x-pk .t{white-space:nowrap}
    .x-pk-d{margin:10px 0}
  </style>`);

  const cell = (p, ex) => `<td>${at(p, ex).map(x => `<div class="t">${esc(x.ticker)} <span class="muted small">${esc(x.currency)}</span></div>`).join('') || '<span class="muted">–</span>'}</td>`;
  const tr = p => `<tr><td>${lev(p.lev)}</td><td class="nm">${p.symbol ? `<a href="#/t/${encodeURIComponent(p.symbol)}">${esc(p.name)}</a>` : esc(p.name)}
      ${p.isin ? `<div class="muted small">${esc(p.isin)}</div>` : ''}${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}${p.items.length ? '' : '<div class="muted small">jen na Nasdaqu, na těchto třech burzách ne</div>'}</td>
      ${EX.map(ex => cell(p, ex)).join('')}</tr>`;
  const head = `<tr><th>Páka</th><th>Produkt</th>${EX.map(x => `<th>${x}</th>`).join('')}</tr>`;

  I.addView('nasobene', 'Násobené', async app => {
    const all = await load(), und = Object.keys(all), none = und.filter(u => !all[u].length);
    const n = und.reduce((a, u) => a + all[u].length, 0);
    app.innerHTML = `<h1>Násobené produkty</h1>
      <p class="muted">Všechny produkty s pákou na tituly z Přehledu, které se dají koupit v Londýně, na Xetře nebo na NYSE. Kladná páka vydělává při růstu, záporná při poklesu.
        Odkaz mají ty, u kterých web sleduje cenu: pro každý násobek jeden, přednost má Londýn.</p>
      <div class="x-pk-f"><input type="search" placeholder="Hledat název, ticker nebo ISIN" aria-label="Hledat">
        <select aria-label="Směr"><option value="">růst i pokles</option><option value="1">jen na růst</option><option value="-1">jen na pokles</option></select>
        <select aria-label="Burza"><option value="">všechny burzy</option>${EX.map(x => `<option>${x}</option>`).join('')}</select>
        <span class="muted small" role="status"></span></div>
      <div class="scroll"><table class="grid small x-pk"></table></div>
      ${none.length ? `<p class="small muted">Bez násobeného produktu na těchto burzách: ${none.map(u => `<a href="#/t/${encodeURIComponent(u)}">${esc(nameOf(u))}</a>`).join(', ')}.</p>` : ''}
      <p class="small muted">Seznam je ověřený k 1. 1. 2027 a sám se neaktualizuje. Produkty s pákou 1× a −1×, certifikáty a warranty v něm nejsou. Jen informace, ne investiční doporučení.</p>`;
    const q = app.querySelector('input'), [dir, ex] = app.querySelectorAll('select'), tbl = app.querySelector('table'), st = app.querySelector('[role=status]');
    const draw = () => {
      const s = q.value.trim().toLowerCase(); let k = 0;
      const body = und.map(u => {
        const hit = `${u} ${nameOf(u)}`.toLowerCase().includes(s);
        const ps = all[u].filter(p => (!dir.value || p.lev * dir.value > 0) && (!ex.value || at(p, ex.value).length) &&
          (!s || hit || [p.name, p.isin, p.note, p.symbol, ...p.items.map(x => x.ticker)].join(' ').toLowerCase().includes(s)));
        k += ps.length;
        return ps.length ? `<tr class="u"><th colspan="5"><a href="#/t/${encodeURIComponent(u)}">${esc(nameOf(u))}</a> <span class="muted small">${count(ps.length)}</span></th></tr>${ps.map(tr).join('')}` : '';
      }).join('');
      tbl.innerHTML = body ? head + body : '<tr><td class="muted">Nic neodpovídá hledání.</td></tr>';
      st.textContent = k === n ? count(n) : `${k} z ${n}`;
    };
    q.oninput = dir.onchange = ex.onchange = draw;
    draw();
  });

  I.addTickerSection(async d => {
    let ps; try { ps = (await load())[d.symbol]; } catch { return ''; }
    if (!ps || !ps.length) return '';
    return { html: `<details class="x-pk-d"><summary>Všechny násobené produkty na ${esc(d.index_name || d.name || d.symbol)} v Londýně, na Xetře a na NYSE (${ps.length})</summary>
      <div class="scroll"><table class="grid small x-pk">${head}${ps.map(tr).join('')}</table></div>
      <p class="small"><a href="#/nasobene">Seznam pro všechny tituly</a></p></details>`,
      mount: box => { const v = document.querySelector('.x-var-sec'); if (v) v.appendChild(box); } };
  }, 2);
})();
