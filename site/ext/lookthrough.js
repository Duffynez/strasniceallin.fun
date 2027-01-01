/* Složení ETF a v kterých ETF je firma obsažená.
 * Data: data/x_lookthrough/_index.json + <SYM>.json (generuje pipeline/x_lookthrough.py).
 */
(() => {
  'use strict';
  const U = () => INV.util;
  const BASE = 'data/x_lookthrough/';
  const PAL = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#8b5cf6', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#64748b'];
  const CZ = {
    'United States': 'USA', Japan: 'Japonsko', 'United Kingdom': 'Velká Británie', Canada: 'Kanada', France: 'Francie',
    Germany: 'Německo', Switzerland: 'Švýcarsko', China: 'Čína', Taiwan: 'Tchaj-wan', India: 'Indie', 'South Korea': 'Jižní Korea',
    Australia: 'Austrálie', Netherlands: 'Nizozemsko', Sweden: 'Švédsko', Denmark: 'Dánsko', Italy: 'Itálie', Spain: 'Španělsko',
    'Hong Kong': 'Hongkong', Brazil: 'Brazílie', 'Saudi Arabia': 'Saúdská Arábie', 'South Africa': 'Jihoafrická rep.', Mexico: 'Mexiko',
    Singapore: 'Singapur', Belgium: 'Belgie', Finland: 'Finsko', Norway: 'Norsko', Ireland: 'Irsko', Israel: 'Izrael',
    Indonesia: 'Indonésie', Thailand: 'Thajsko', Malaysia: 'Malajsie', 'United Arab Emirates': 'SAE', Poland: 'Polsko',
    Qatar: 'Katar', Kuwait: 'Kuvajt', Turkey: 'Turecko', Philippines: 'Filipíny', Chile: 'Chile', Greece: 'Řecko',
    Austria: 'Rakousko', 'New Zealand': 'Nový Zéland', Portugal: 'Portugalsko', Hungary: 'Maďarsko', 'Czech Republic': 'Česko',
    Colombia: 'Kolumbie', Peru: 'Peru', Egypt: 'Egypt', Luxembourg: 'Lucembursko', Russia: 'Rusko', Romania: 'Rumunsko',
    'Information Technology': 'IT', Financials: 'Finance', Industrials: 'Průmysl', 'Health Care': 'Zdravotnictví',
    'Consumer Discretionary': 'Zbytná spotřeba', 'Communication Services': 'Komunikace', 'Consumer Staples': 'Základní spotřeba',
    Energy: 'Energie', Materials: 'Materiály', Utilities: 'Utility', 'Real Estate': 'Nemovitosti',
    Other: 'Ostatní / hotovost', Crypto: 'Krypto', Unknown: 'ETF bez dat'
  };
  const cz = k => CZ[k] || k;

  // jediný <style> s prefixem .x-lookthrough
  const css = document.createElement('style');
  css.textContent = `.x-lookthrough .lt-via{font-size:11px;color:var(--muted)}
    .x-lookthrough .lt-hero{font-size:15px;margin:6px 0 12px}
    .x-lookthrough .lt-tabs button{margin-right:6px}
    .x-lookthrough td.num{white-space:nowrap}`;
  document.head.appendChild(css);

  let idxP = null;
  const index = () => idxP ??= U().getJSON(BASE + '_index.json').catch(() => null);
  const fund = sym => U().getJSON(BASE + U().safe(sym) + '.json').catch(() => null);
  async function allFunds(idx) {
    const out = {};
    await Promise.all(Object.keys(idx?.funds || {}).map(async s => { const f = await fund(s); if (f) out[s] = f; }));
    return out;
  }

  /** Vodorovný pruh (třídy alloc + legend-row). pairs = [[klíč, podíl 0–1]] */
  function bars(title, pairs, max = 8) {
    const { esc, pct } = U();
    let arr = pairs.filter(([, v]) => v > 0.0005);
    if (arr.length > max) {
      const rest = arr.slice(max - 1).reduce((s, [, v]) => s + v, 0);
      arr = [...arr.slice(0, max - 1), ['…další', rest]];
    }
    const col = i => PAL[i % PAL.length];
    return `<h3>${title}</h3><div class="alloc">${arr.map(([k, v], i) => `<span style="width:${v * 100}%;background:${col(i)}" title="${esc(cz(k))} ${pct(v, 1, false)}"></span>`).join('')}</div>
      <div class="legend-row">${arr.map(([k, v], i) => `<span><i class="dot" style="background:${col(i)}"></i>${esc(cz(k))} ${pct(v, 1, false)}</span>`).join('')}</div>`;
  }
  const frac = pairs => (pairs || []).map(([k, p]) => [k, p / 100]);
  const srcLine = f => {
    const { esc, dcz, fmt } = U();
    return `zdroj ${esc(f.src)}, složení k ${dcz(f.as_of)}${f.as_of_est ? ' (datum stažení)' : ''}${f.n ? `, ${fmt(f.n, 0)} pozic` : ''}`
      + `${f.partial ? ' · jen top 10 a hlavní země/sektory' : ''}${(f.est || []).includes('currencies') ? ' · měny odhadnuty podle země' : ''}`;
  };

  // ---------- detail tickeru ----------
  INV.addTickerSection(async (d) => {
    const { esc, pct, fmt } = U();
    const idx = await index(); if (!idx) return '';
    if (d.type === 'ETF') {
      if (!idx.funds?.[d.symbol]) return `<div class="x-lookthrough"><h2>Složení fondu</h2><p class="small muted">Složení není k dispozici (chybí ISIN nebo zdroj).</p></div>`;
      const f = await fund(d.symbol); if (!f) return '';
      const top = f.holdings.slice(0, 10);
      return `<div class="x-lookthrough"><h2>Složení fondu <span class="small muted">${srcLine(f)}</span></h2>
        <div class="two"><div><h3>Top 10 pozic (${pct(top.reduce((s, h) => s + h.weight, 0) / 100, 1, false)} fondu)</h3>
          <table class="grid small"><thead><tr><th>#</th><th>Firma</th><th>Váha</th><th class="hide-m">Země</th></tr></thead><tbody>
          ${top.map((h, i) => `<tr><td>${i + 1}</td><td>${esc(h.name)}${h.ticker ? ` <span class="muted">${esc(h.ticker)}</span>` : ''}</td>
            <td class="num">${fmt(h.weight, 2)} %</td><td class="hide-m">${esc(cz(h.country || ''))}</td></tr>`).join('')}</tbody></table></div>
        <div>${bars('Země', frac(f.countries))}${bars('Sektory', frac(f.sectors), 12)}${bars('Měny podkladových akcií', frac(f.currencies))}</div></div></div>`;
    }
    const st = idx.stocks?.[d.symbol]; if (!st) return '';
    const funds = await allFunds(idx), hits = [];
    for (const [s, f] of Object.entries(funds)) {
      const w = f.holdings.filter(h => h.k === st.k).reduce((a, h) => a + h.weight, 0);
      if (w > 0) hits.push([s, w]);
    }
    if (!hits.length) return '';
    return `<div class="x-lookthrough"><h3>Obsaženo v ETF z watchlistu</h3><p>${hits.sort((a, b) => b[1] - a[1]).map(([s, w]) =>
      `<a href="#/t/${encodeURIComponent(s)}"><b>${esc(s)}</b></a> ${fmt(w, 2)} %`).join(' · ')}</p></div>`;
  }, 60);

})();
