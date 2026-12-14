/* Rozšíření „České firmy“: oficiální oznámení emitentů a firemní kalendář (data/x_czcorp.json z pipeline/x_czcorp.py).
 * Na detailu tickeru *.PR: navržená/schválená dividenda, nejbližší termíny (VH, rozhodný den, výplata, výsledky)
 * a seznam oznámení s filtrem kategorií. Data jsou jen veřejné titulky a odkazy. */
(() => {
  const { esc, fmt, dcz, getJSON } = INV.util;
  const IMPORTANT = new Set(['dividend', 'results', 'inside', 'holders']);
  const HIDE = new Set(['bonds']); // dluhopisy = šum, skryté pod „vše“
  const css = `<style>
    .x-czcorp .cat{display:inline-block;font-size:11px;padding:1px 6px;border-radius:8px;background:var(--line,#8883);white-space:nowrap}
    .x-czcorp .cat.imp{background:color-mix(in srgb,var(--acc) 22%,transparent);font-weight:600}
    .x-czcorp table td:first-child{white-space:nowrap}
    .x-czcorp .prop{font-size:1.15em}
    .x-czcorp tr.hid{display:none}
    .x-czcorp.all tr.hid{display:table-row}
  </style>`;
  let D;
  const load = async () => D ??= await getJSON('data/x_czcorp.json');
  const today = () => new Date().toISOString().slice(0, 10);
  const KL = { agm: 'Valná hromada', agm_record: 'Rozhodný den pro VH', div_record: 'Rozhodný den dividendy',
    ex_div: 'Ex-dividend', div_pay: 'Výplata dividendy', results: 'Výsledky' };

  INV.addTickerSection(async d => {
    if (!/\.PR$/.test(d.symbol || '')) return '';
    let r; try { r = (await load()).tickers?.[d.symbol]; } catch { return ''; }
    if (!r) return '';
    const anns = r.announcements || [], up = (r.upcoming || []).filter(e => e.date >= today());
    const p = r.proposed_dividend, pse = r.pse_dividend;
    if (!anns.length && !up.length && !p && !pse) return '';
    const cats = D.cats || {};
    const nHid = anns.filter(a => HIDE.has(a.cat)).length;
    const link = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>` : esc(t);

    const divHtml = p ? `<p class="prop">Dividenda <b class="num">${fmt(p.dps, 2)} Kč</b> na akcii
        <span class="badge ${p.status === 'schváleno' ? 'b-up' : ''}">${esc(p.status === 'schváleno' ? 'schváleno' : 'navrženo představenstvem')}</span></p>
        <div class="kv">${[['Rozhodný den', p.record], ['Ex-dividend', p.ex], ['Výplata', p.pay], ['Valná hromada', p.agm]]
          .filter(x => x[1]).map(([k, v]) => `<div><span>${k}</span><span class="num">${dcz(v)}</span></div>`).join('')}</div>
        <p class="small muted">Zdroj: ${link(p.url, `${p.src}, ${dcz(p.date)}`)}. Před schválením valnou hromadou se částka může změnit.</p>`
      : pse ? `<p>Poslední dividenda podle BCPP: <b class="num">${fmt(pse.dps, 2)} ${esc(pse.currency || 'CZK')}</b>
        ${pse.ex ? `<span class="small muted">(ex ${dcz(pse.ex)}${pse.record ? `, rozhodný den ${dcz(pse.record)}` : ''})</span>` : ''}</p>
        <p class="small muted">Zdroj: ${link(pse.url, 'pse.cz')}. Návrh nové dividendy zatím nebyl zveřejněn.</p>` : '';

    const calHtml = up.length ? `<table class="grid small"><tbody>${up.map(e =>
      `<tr><td>${dcz(e.date)}</td><td>${esc(e.title || KL[e.kind] || e.kind)}</td><td class="muted">${esc(e.src || '')}</td></tr>`).join('')}</tbody></table>`
      : '<p class="small muted">Žádné známé termíny.</p>';

    const rows = anns.map(a => `<tr class="${HIDE.has(a.cat) ? 'hid' : ''}"><td>${dcz(a.date)}</td>
      <td><span class="cat ${IMPORTANT.has(a.cat) ? 'imp' : ''}">${esc(cats[a.cat] || a.cat)}</span></td>
      <td>${link(a.url, a.title)} <span class="muted small">${esc(a.src || '')}</span></td></tr>`).join('');

    return {
      html: `${css}<div class="x-czcorp"><h2>Oznámení firmy</h2>
        <div class="two"><div><h3>Dividenda</h3>${divHtml || '<p class="small muted">Bez údajů.</p>'}</div>
        <div><h3>Firemní kalendář ${r.calendar_url ? `<span class="small muted">${link(r.calendar_url, 'web firmy →')}</span>` : ''}</h3>${calHtml}</div></div>
        ${anns.length ? `<h3>Oznámení emitenta ${nHid ? `<label class="small muted"><input type="checkbox" class="x-cz-all"> vč. dluhopisů (${nHid})</label>` : ''}</h3>
        <div class="scroll" style="max-height:340px"><table class="grid small"><tbody>${rows}</tbody></table></div>` : ''}
        <p class="small muted">Zdroj: ${r.ir_url ? link(r.ir_url, 'investorská stránka') + ', ' : ''}Patria RSS, pse.cz. Jen titulky a odkazy, plné znění u emitenta. Nejde o investiční doporučení.</p></div>`,
      mount(el) {
        const cb = el.querySelector('.x-cz-all'), box = el.querySelector('.x-czcorp');
        if (cb) cb.onchange = () => box.classList.toggle('all', cb.checked);
      },
    };
  }, 32);
})();
