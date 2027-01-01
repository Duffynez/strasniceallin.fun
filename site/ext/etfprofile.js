/* Profil ETF: TER, velikost fondu, Acc/Dist, domicil, replikace, datum vzniku + náklady v Kč za rok.
 * Data: data/x_etfprofile.json (generuje pipeline/x_etfprofile.py; zdroje Yahoo, iShares, watchlist).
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
      const r = p.ter / 100;
      cost = `<p>Náklady fondu: <b>≈ ${czk(100000 * r)} ročně na každých 100 000 Kč</b> <span class="small muted">(TER ${terTxt(p.ter)}; strhává se průběžně z ceny fondu.)</span></p>`;
    }
    const ch = p.ter_change ? `<p class="small ep-warn">TER se změnilo ${dcz(p.ter_change.date)}: ${terTxt(p.ter_change.from)} → ${terTxt(p.ter_change.to)}</p>` : '';
    return `<div class="x-etfprofile"><h2>Profil fondu ${p.index ? `<span class="small muted">index ${esc(p.index)}</span>` : ''}</h2>
      <div class="ep-grid">${tiles.join('')}</div>${cost}${ch}
      <p class="small muted">Zdroj: údaje emitenta (iShares) a Yahoo Finance, případně ruční hodnoty z watchlistu (<code>ter</code>, <code>dist</code>). Jen informace, ne doporučení. Ověř v KID/factsheetu fondu.</p></div>`;
  }, 55);

})();
