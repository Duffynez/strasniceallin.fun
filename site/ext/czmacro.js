/* Rozšíření „czmacro“: Makro → Česko a eurozóna (sazby ČNB/ECB/Fed, €STR, inflace, 10Y ČR, vklady),
 * výnosové křivky USA a eurozóny (dnes vs. před rokem), ocenění trhu USA (CAPE) a volitelně
 * pravděpodobnosti rozhodnutí Fedu (Kalshi). Data: data/x_czmacro.json (pipeline/x_czmacro.py). */
(() => {
  'use strict';
  const I = window.INV, U = I.util, { esc, fmt, getJSON, dcz } = U;
  const MES = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

  const css = document.createElement('style');
  css.textContent = `
  .x-czmacro .card .k{min-height:2.4em}
  .x-czmacro-curves{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}
  .x-czmacro-curves svg{width:100%;height:auto;display:block}
  .x-czmacro-curves text{font-size:10px;fill:var(--muted)}
  .x-czmacro-leg{display:flex;gap:14px;font-size:12px;color:var(--muted);margin:4px 0}
  .x-czmacro-leg i{display:inline-block;width:16px;height:0;border-top:2px solid;vertical-align:middle;margin-right:5px}
  .x-czmacro-bar{position:relative;height:8px;background:var(--line);border-radius:4px;margin:6px 0 2px}
  .x-czmacro-bar b{position:absolute;top:-3px;width:3px;height:14px;background:var(--fg);border-radius:1px;transform:translateX(-50%)}
  .x-czmacro-odds td{padding:2px 8px 2px 0;white-space:nowrap}
  .x-czmacro .x-czmacro-oc{grid-column:span 2}
  @media (max-width:760px){.x-czmacro .x-czmacro-oc{grid-column:1/-1}}
  .x-czmacro .card{min-width:0} .x-czmacro .card svg.spark{max-width:100%}
  .x-czmacro-pb{display:inline-block;height:8px;background:var(--acc);border-radius:2px;vertical-align:middle;opacity:.7}`;
  document.head.appendChild(css);

  const pb = v => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v), 2) + ' p.b.';
  const when = t => t.freq === 'M' ? (() => { const [y, m] = t.date.split('-'); return `${MES[+m - 1]} ${y}`; })() : dcz(t.date);
  const sign = () => ''; // změny sazeb/výnosů nebarvíme zeleně/červeně – nejsou „dobré“ ani „špatné“
  function spark(vals, w = 140, h = 30) { // neutrální barva – vyšší sazba není „dobře“ ani „špatně“
    if (!vals || vals.length < 2) return '';
    const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / r * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="var(--muted)" stroke-width="1.5" points="${pts}"/></svg>`;
  }

  function tileHtml(t) {
    const pol = t.freq === 'change';
    const line = pol
      ? (t.changed ? `poslední změna ${dcz(t.changed)}: <span class="${sign(t.chg)}">${pb(t.chg)}</span>` : 'beze změny')
      : `${t.freq === 'M' ? 'proti min. měsíci' : 'denně'} <span class="${sign(t.chg)}">${pb(t.chg)}</span>`;
    return `<div class="card" title="Zdroj: ${esc(t.src || '')}"><div class="k">${esc(t.name)}</div>
      <div class="v">${fmt(t.value, 2)} %</div>
      <div class="small">${line}</div>
      <div class="small muted">1 rok: ${pb(t.chg_1y)}</div>
      ${spark(t.spark)}<div class="small muted">${pol ? 'stav k ' + dcz(t.date) : esc(when(t))}</div></div>`;
  }

  // jednoduchý graf křivky: x = splatnosti rovnoměrně, y = výnos v %
  function curveSvg(c) {
    const W = 560, H = 230, L = 30, R = 10, T = 10, B = 22, n = c.tenors.length;
    const all = [...c.now, ...(c.ago || [])].filter(v => v != null);
    if (!all.length) return '';
    let mn = Math.floor(Math.min(...all) * 2) / 2, mx = Math.ceil(Math.max(...all) * 2) / 2;
    if (mx - mn < 1) mx = mn + 1;
    const x = i => L + i / (n - 1) * (W - L - R), y = v => T + (mx - v) / (mx - mn) * (H - T - B);
    const path = arr => arr.map((v, i) => v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(' ');
    const ticks = []; for (let v = mn; v <= mx + 1e-9; v += (mx - mn) > 3 ? 1 : 0.5) ticks.push(v);
    const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${fmt(v, v % 1 ? 1 : 0)}</text>`).join('');
    const xl = c.tenors.map((t, i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(t)}</text>`).join('');
    const dots = (arr, col, lab) => arr.map((v, i) => v == null ? '' : `<circle cx="${x(i)}" cy="${y(v)}" r="7" fill="transparent"><title>${esc(lab)} · ${esc(c.tenors[i])}: ${fmt(v, 2)} %</title></circle><circle cx="${x(i)}" cy="${y(v)}" r="2.2" fill="${col}" pointer-events="none"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.name)}">${grid}${xl}
      ${c.ago ? `<polyline fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="4 3" points="${path(c.ago)}"/>` : ''}
      <polyline fill="none" stroke="var(--acc)" stroke-width="2" points="${path(c.now)}"/>
      ${c.ago ? dots(c.ago, 'var(--muted)', dcz(c.ago_date)) : ''}${dots(c.now, 'var(--acc)', dcz(c.date))}</svg>`;
  }

  function curveCard(c) {
    const tbl = c.tenors.map((t, i) => `<tr><td>${esc(t)}</td><td class="num">${c.now[i] == null ? '–' : fmt(c.now[i], 2)}</td><td class="num">${c.ago?.[i] == null ? '–' : fmt(c.ago[i], 2)}</td></tr>`).join('');
    return `<div class="card"><div class="k">${esc(c.name)}</div>
      <div class="x-czmacro-leg"><span><i style="border-color:var(--acc)"></i>${dcz(c.date)}</span>${c.ago ? `<span><i style="border-color:var(--muted);border-top-style:dashed"></i>${dcz(c.ago_date)}</span>` : ''}</div>
      ${curveSvg(c)}
      <div class="small">${c.shape ? `Tvar: <b>${esc(c.shape)}</b> (10Y − 2Y ${pb(c.slope_10_2)})` : ''}</div>
      <details class="small"><summary>Tabulka (výnos v %)</summary><table class="grid"><thead><tr><th>Splatnost</th><th class="num">${dcz(c.date)}</th><th class="num">${c.ago_date ? dcz(c.ago_date) : 'před rokem'}</th></tr></thead><tbody>${tbl}</tbody></table></details>
      <div class="small muted">Zdroj: ${esc(c.src)}</div></div>`;
  }

  function capeCard(c) {
    const [y, m] = c.date.split('-');
    return `<div class="card"><div class="k">Shiller CAPE (S&amp;P 500, cena / průměrný reálný zisk 10 let)</div>
      <div class="v">${fmt(c.value, 1)}</div>
      <div class="x-czmacro-bar" title="percentil v historii od ${c.since}"><b style="left:${Math.min(99, Math.max(1, c.pct))}%"></b></div>
      <div class="small">vyšší než v <b>${c.pct} %</b> měsíců od roku ${c.since} · medián ${fmt(c.median, 1)} · maximum ${fmt(c.max, 1)}</div>
      ${spark(c.spark, 200, 34)}<div class="small muted">10 let, ${MES[+m - 1]} ${y}</div></div>
    <div class="card"><div class="k">Výnos ze zisků (1 / CAPE) vs. dluhopisy USA</div>
      <div class="v">${fmt(c.ey, 2)} %</div>
      ${c.ey_minus_10y != null ? `<div class="small">minus 10Y Treasury (${fmt(c.us10, 2)} %): <b class="${sign(c.ey_minus_10y)}">${pb(c.ey_minus_10y)}</b></div>` : ''}
      ${c.ey_minus_real10 != null ? `<div class="small">minus reálný 10Y TIPS (${fmt(c.real10, 2)} %): <b class="${sign(c.ey_minus_real10)}">${pb(c.ey_minus_real10)}</b></div>` : ''}
      <div class="small muted" style="margin-top:6px">Kolik „vydělávají“ akcie na svou cenu proti bezpečnému dluhopisu. Čím menší rozdíl, tím menší odměna za riziko akcií.</div></div>`;
  }

  function oddsCard(o) {
    const rows = o.outcomes.map(x => `<tr><td>${esc(x.label)}</td><td class="num">${fmt(x.p, 0)} %</td><td><span class="x-czmacro-pb" style="width:${Math.round(x.p * 0.8)}px"></span></td></tr>`).join('');
    return `<div class="card x-czmacro-oc"><div class="k">Fed ${dcz(o.date)}: co čeká trh s predikcemi</div>
      <table class="x-czmacro-odds small">${rows}</table>
      <div class="small muted">${esc(o.src)}. Jen orientačně – odhad sázkařů, ne prognóza.</div></div>`;
  }

  I.addMacroSection(async () => {
    let D;
    try { D = await getJSON('data/x_czmacro.json'); } catch { return ''; }
    const tiles = D.tiles || [], cv = D.curves || {};
    if (!tiles.length && !cv.us && !cv.ea && !D.cape) return '';
    let h = '<div class="x-czmacro">';
    if (tiles.length) h += `<h2>Česko a eurozóna: sazby a inflace</h2><div class="cards">${tiles.map(tileHtml).join('')}${D.fed_odds ? oddsCard(D.fed_odds) : ''}</div>
      <p class="small muted">Zdroje: ČNB, ECB Data Portal, ČSÚ, Eurostat, FRED (OECD, Federal Reserve). Měsíční údaje mají uvedený měsíc, ke kterému patří. Najetím myši na dlaždici uvidíš přesný zdroj.</p>`;
    if (cv.us || cv.ea) h += `<h2>Výnosové křivky</h2><div class="x-czmacro-curves">${[cv.us, cv.ea].filter(Boolean).map(curveCard).join('')}</div>
      <p class="small muted">Plná čára = poslední den, čárkovaná = zhruba před rokem. Normální křivka roste (dlouhé půjčky jsou dražší); inverzní (krátké sazby nad dlouhými) v minulosti předcházela recesím, ale s velkým a nejistým zpožděním.</p>`;
    if (D.cape) h += `<h2>Ocenění akciového trhu USA</h2><div class="cards">${capeCard(D.cape)}</div>
      <p class="small muted">${esc(D.cape.note)} Zdroj: ${esc(D.cape.src)}.</p>`;
    h += `<p class="small muted">${esc(D.disclaimer || '')}</p></div>`;
    return h;
  }, 20);
})();
