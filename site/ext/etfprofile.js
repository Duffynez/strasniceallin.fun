/* Profil ETF: TER, velikost fondu, Acc/Dist, domicil, replikace, datum vzniku + náklady v Kč za rok.
 * Data: data/x_etfprofile.json (generuje pipeline/x_etfprofile.py; zdroje Yahoo, iShares, watchlist).
 * Hodnota pozice se počítá jen v prohlížeči z portfolia (localStorage) – nikam se neposílá.
 */
(() => {
  'use strict';
  const U = () => INV.util;
  const css = document.createElement('style');
  css.textContent = `.x-etfprofile .ep-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:6px 0}
    .x-etfprofile .ep-grid>div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px}
    .x-etfprofile .ep-k{font-size:12px;color:var(--muted)} .x-etfprofile .ep-v{font-size:15px;font-weight:600}
    .x-etfprofile .ep-warn{color:var(--warn)}`;
  document.head.appendChild(css);

  let dataP = null;
  const data = () => dataP ??= U().getJSON('data/x_etfprofile.json').catch(() => null);
  const DIST = { acc: 'akumulační', dist: 'distribuční' };
  const SRC = { ISIN: 'podle ISIN', Yahoo: 'Yahoo', iShares: 'iShares (emitent)', watchlist: 'ručně ve watchlistu' };
  const terTxt = t => t == null ? '–' : U().fmt(t, 2) + ' %';

  async function posValue(sym) {
    const { loadTx, computePortfolio } = U();
    try {
      const txs = await loadTx(); if (!txs || !txs.length) return null;
      const P = await computePortfolio(txs);
      const p = P.pos.find(x => x.symbol === sym);
      return p && p.value > 0 ? p.value : null;
    } catch (e) { return null; }
  }

  // ---------- detail tickeru ----------
  INV.addTickerSection(async d => {
    if (d.type !== 'ETF') return '';
    const D = await data(), p = D?.funds?.[d.symbol]; if (!p) return '';
    const { esc, fmt, czk, big, dcz } = U();
    const src = p.src || {};
    const tile = (k, v, f) => `<div><div class="ep-k">${k}</div><div class="ep-v">${v}</div>${f && src[f] ? `<div class="small muted">${esc(SRC[src[f]] || src[f])}</div>` : ''}</div>`;
    const aum = p.aum == null ? '–' : `${big(p.aum)} ${esc(p.aum_ccy || '')}`.trim();
    const tiles = [
      tile('TER (roční náklady)', terTxt(p.ter), 'ter'),
      tile('Velikost fondu', aum + (p.aum != null && !p.aum_ccy ? ' <span class="small muted">(měna neuvedena)</span>' : '')
        + (p.small ? ' <span class="ep-warn" title="pod 100 mil. EUR – vyšší riziko zrušení nebo sloučení fondu">⚠ malý fond</span>' : ''), 'aum'),
      tile('Výnosy', p.dist ? esc(DIST[p.dist] || p.dist) : '–', 'dist'),
      tile('Domicil', esc(p.domicile || '–'), 'domicile'),
      tile('Replikace', esc(p.replication || '–'), 'replication'),
      tile('Datum vzniku', p.inception ? dcz(p.inception) : '–', 'inception'),
    ];
    let cost = '';
    if (p.ter != null) {
      const v = await posValue(d.symbol), r = p.ter / 100;
      cost = v != null
        ? `<p>Náklady fondu na tvou pozici: <b>≈ ${czk(v * r)} ročně</b> <span class="small muted">(TER ${terTxt(p.ter)} × hodnota pozice ${czk(v)}; strhává se průběžně z ceny fondu, nic se neplatí zvlášť)</span></p>`
        : `<p>Náklady fondu: <b>≈ ${czk(100000 * r)} ročně na každých 100 000 Kč</b> <span class="small muted">(TER ${terTxt(p.ter)}; strhává se průběžně z ceny fondu. S portfoliem v prohlížeči se spočítá pro tvou pozici.)</span></p>`;
    }
    const ch = p.ter_change ? `<p class="small ep-warn">TER se změnilo ${dcz(p.ter_change.date)}: ${terTxt(p.ter_change.from)} → ${terTxt(p.ter_change.to)}</p>` : '';
    return `<div class="x-etfprofile"><h2>Profil fondu ${p.index ? `<span class="small muted">index ${esc(p.index)}</span>` : ''}</h2>
      <div class="ep-grid">${tiles.join('')}</div>${cost}${ch}
      <p class="small muted">Zdroj: údaje emitenta (iShares) a Yahoo Finance, případně ruční hodnoty z watchlistu (<code>ter</code>, <code>dist</code>). Jen informace, ne doporučení. Ověř v KID/factsheetu fondu.</p></div>`;
  }, 55);

  // ---------- portfolio: vážené TER a náklady fondů ----------
  INV.addPortfolioSection(async ({ P }) => {
    const D = await data(); if (!D?.funds || !P?.pos) return '';
    const { esc, czk, fmt } = U();
    const rows = P.pos.filter(p => p.value > 0 && D.funds[p.symbol]?.ter != null)
      .map(p => ({ s: p.symbol, v: p.value, ter: D.funds[p.symbol].ter, c: p.value * D.funds[p.symbol].ter / 100 }))
      .sort((a, b) => b.c - a.c);
    if (!rows.length) return '';
    const etfV = rows.reduce((s, r) => s + r.v, 0), cost = rows.reduce((s, r) => s + r.c, 0);
    const missing = P.pos.filter(p => p.value > 0 && p.tick?.type === 'ETF' && D.funds[p.symbol]?.ter == null).map(p => p.symbol);
    return `<div class="x-etfprofile"><h2>Náklady ETF</h2>
      <p>Vážené TER tvých ETF: <b>${fmt(cost / etfV * 100, 3)} %</b> · náklady fondů ≈ <b>${czk(cost)} ročně</b>
        <span class="small muted">(${czk(etfV)} v ETF)</span></p>
      <table class="grid small"><thead><tr><th>ETF</th><th>TER</th><th>Hodnota</th><th>Náklady / rok</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><a href="#/t/${encodeURIComponent(r.s)}">${esc(r.s)}</a></td><td class="num">${terTxt(r.ter)}</td><td class="num">${czk(r.v)}</td><td class="num">${czk(r.c)}</td></tr>`).join('')}
      </tbody></table>
      ${missing.length ? `<p class="small muted">Bez TER: ${missing.map(esc).join(', ')} – doplň <code>ter:</code> do watchlistu.</p>` : ''}
      <p class="small muted">TER se strhává průběžně z ceny fondu; skutečné náklady mohou být jiné (poplatky brokera, spready, tracking difference).</p></div>`;
  }, 65);
})();
