/* Rozšíření „cols_perf“: volitelné sloupce skupin „Výkonnost“ a „Riziko a technika“ v tabulce Přehled (#/).
 * Zdroj: summary.json → tickers[].m (metriky z build.py) a tickers[].c (doplňky z pipeline/x_cols_perf.py).
 * Vše je jen informace z historických cen (Yahoo), žádné doporučení. Všechny sloupce jsou ve výchozím stavu vypnuté.
 */
(() => {
  'use strict';
  const INV = window.INV;
  if (!INV || typeof INV.addColumn !== 'function') { console.warn('cols_perf: INV.addColumn chybí – sloupce Výkonnost/Riziko se nepřidají'); return; }
  const U = INV.util || {};
  const esc = U.esc || (s => String(s ?? ''));
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const nf = d => new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });
  const f = (v, d) => (v == null ? '–' : nf(d).format(v));
  const sgn = (v, d) => (v == null ? '–' : (v > 0 ? '+' : '') + nf(d).format(v));
  const cl = v => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');
  const m = t => t?.m || {};
  const c = t => t?.c || {};
  const bench = INV.S?.benchmark || 'benchmark';
  const DAY = 864e5;
  /** Poměr ceny k referenci − 1 (např. vzdálenost od SMA), null při chybějících datech. */
  const dist = (p, ref) => (num(p) != null && num(ref) ? p / ref - 1 : null);
  const daysBetween = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / DAY) : null);

  // klíče, které už registroval někdo jiný (jádro), přeskočíme – žádné dvojité sloupce
  const taken = k => {
    const L = INV.columns || INV.cols;
    if (!L) return false;
    if (L instanceof Map) return L.has(k);
    if (Array.isArray(L)) return L.some(x => x && x.key === k);
    return typeof L === 'object' && Object.prototype.hasOwnProperty.call(L, k);
  };
  let order = 0;
  const add = (group, base, list) => list.forEach((d, i) => {
    if (taken(d.key)) return;
    try { INV.addColumn({ group, def: false, mobile: false, order: base + i, ...d }); }
    catch (e) { console.warn('cols_perf: sloupec', d.key, e); }
    order++;
  });

  // ---------------- Výkonnost ----------------
  add('Výkonnost', 200, [
    { key: 'ret_1w', order: 25, label: '1T', title: 'Výnos za 1 týden (vč. dividend, v měně titulu)', type: 'pct', digits: 1, get: t => num(m(t).ret_1w) },
    { key: 'ret_3m', order: 33, label: '3M', title: 'Výnos za 3 měsíce (vč. dividend, v měně titulu)', type: 'pct', digits: 1, get: t => num(m(t).ret_3m) },
    { key: 'ret_6m', order: 36, label: '6M', title: 'Výnos za 6 měsíců (vč. dividend, v měně titulu)', type: 'pct', digits: 1, get: t => num(c(t).ret_6m) },
    { key: 'ret_2y', order: 52, label: '2R', title: 'Celkový výnos za 2 roky (vč. dividend, v měně titulu, ne ročně)', type: 'pct', digits: 0, get: t => num(c(t).ret_2y) },
    { key: 'ret_3y', order: 54, label: '3R', title: 'Celkový výnos za 3 roky (vč. dividend, v měně titulu, ne ročně)', type: 'pct', digits: 0, get: t => num(c(t).ret_3y) },
    { key: 'ret_5y', order: 56, label: '5R', title: 'Celkový výnos za 5 let (vč. dividend, v měně titulu, ne ročně)', type: 'pct', digits: 0, get: t => num(c(t).ret_5y) },
    { key: 'cagr_3y', order: 68, label: '3R p.a.', title: 'Průměrný roční výnos (CAGR) za 3 roky, vč. dividend', type: 'pct', digits: 1, get: t => num(m(t).cagr_3y) },
    { key: 'cagr_10y', order: 75, label: '10R p.a.', title: 'Průměrný roční výnos (CAGR) za 10 let, vč. dividend (jen při dost dlouhé historii)', type: 'pct', digits: 1, get: t => num(m(t).cagr_10y) },
    { key: 'ret_1m_czk', order: 61, label: '1M v Kč', title: 'Výnos za 1 měsíc přepočtený do Kč (vč. vlivu kurzu, ČNB)', type: 'pct', digits: 1, get: t => num(c(t).ret_1m_czk) },
    { key: 'ret_3m_czk', order: 62, label: '3M v Kč', title: 'Výnos za 3 měsíce přepočtený do Kč (vč. vlivu kurzu, ČNB)', type: 'pct', digits: 1, get: t => num(c(t).ret_3m_czk) },
    { key: 'ret_ytd_czk', order: 63, get label() { return `${U.ytdLabel()} v Kč`; }, title: 'Výnos od začátku roku (na začátku ledna ještě za celý minulý rok) přepočtený do Kč (vč. vlivu kurzu, ČNB)', type: 'pct', digits: 1, get: t => num(m(t).ret_ytd_czk) },
    { key: 'ret_5y_czk', order: 64, label: '5R v Kč', title: 'Celkový výnos za 5 let přepočtený do Kč (vč. vlivu kurzu, ČNB)', type: 'pct', digits: 0, get: t => num(c(t).ret_5y_czk) },
    {
      key: 'rel_ytd', order: 66, get label() { return `${U.ytdLabel()} vs. bench.`; }, title: `Výnos od začátku roku minus výnos benchmarku ${bench} za stejné období (procentní body; každý ve své měně)`,
      type: 'pct', digits: 1, get: t => num(c(t).rel_ytd),
      html: t => { const v = num(c(t).rel_ytd); return `<span class="${cl(v)}">${v == null ? '–' : sgn(v * 100, 1) + ' p.b.'}</span>`; }
    },
    {
      key: 'rel_1y', order: 67, label: '1R vs. bench.', title: `Výnos za 1 rok minus výnos benchmarku ${bench} za stejné období (procentní body; každý ve své měně)`,
      type: 'pct', digits: 1, get: t => num(c(t).rel_1y),
      html: t => { const v = num(c(t).rel_1y); return `<span class="${cl(v)}">${v == null ? '–' : sgn(v * 100, 1) + ' p.b.'}</span>`; }
    },
    { key: 'best_1d_1y', label: 'Nejlepší den', title: 'Největší denní růst za poslední rok', type: 'pct', digits: 1, get: t => num(c(t).best_1d_1y) },
    { key: 'worst_1d_1y', label: 'Nejhorší den', title: 'Největší denní pokles za poslední rok', type: 'pct', digits: 1, get: t => num(c(t).worst_1d_1y) },
    { key: 'up_days_1y', label: 'Dny ↑', title: 'Podíl rostoucích dní za poslední rok (dny beze změny se nepočítají)', type: 'pct_plain', digits: 0, get: t => num(c(t).up_days_1y) },
    {
      key: 'streak', label: 'Série', title: 'Kolik obchodních dní v řadě cena roste (↑) nebo klesá (↓) až do posledního dne',
      type: 'num', digits: 0, get: t => num(c(t).streak),
      html: t => { const v = num(c(t).streak); return v == null ? '–' : v === 0 ? '0' : `<span class="${cl(v)}">${Math.abs(v)}× ${v > 0 ? '↑' : '↓'}</span>`; }
    },
  ]);

  // ---------------- Riziko a technika ----------------
  add('Riziko a technika', 300, [
    { key: 'vol_1y', label: 'Volatilita', title: 'Roční volatilita (směrodatná odchylka denních výnosů za 1 rok, anualizovaná)', type: 'pct_plain', digits: 0, get: t => num(m(t).vol_1y) },
    { key: 'downvol_1y', label: 'Vol. poklesů', title: 'Downside volatilita za 1 rok – započítává jen poklesové dny (semi-odchylka, anualizovaná)', type: 'pct_plain', digits: 0, get: t => num(c(t).downvol_1y) },
    { key: 'vol_60d', label: 'Denní σ', title: 'Typický denní pohyb: směrodatná odchylka denních změn za posledních 60 obchodních dní (bez dneška)', type: 'pct_plain', digits: 2, get: t => num(m(t).vol_60d) },
    {
      key: 'chg_1d_sigma', label: 'Dnes v σ', title: 'Dnešní pohyb jako násobek typického denního pohybu (σ za 60 dní). |σ| ≥ 2 je neobvyklý pohyb.',
      type: 'num', digits: 1, get: t => num(m(t).chg_1d_sigma),
      html: t => { const v = num(m(t).chg_1d_sigma); return v == null ? '–' : `<span class="${Math.abs(v) >= 2 ? cl(v) : ''}">${sgn(v, 1)} σ</span>`; }
    },
    { key: 'sharpe_1y', label: 'Sharpe', title: 'Sharpeho poměr za 1 rok: výnos / volatilita (bez bezrizikové sazby – zjednodušeno)', type: 'num', digits: 2, get: t => num(m(t).sharpe_1y) },
    { key: 'sortino_1y', label: 'Sortino', title: 'Sortinův poměr za 1 rok: výnos / volatilita poklesů', type: 'num', digits: 2, get: t => num(m(t).sortino_1y) },
    { key: 'calmar_3y', label: 'Calmar', title: 'Calmarův poměr: průměrný roční výnos za 3 roky / největší propad za 3 roky', type: 'num', digits: 2, get: t => num(c(t).calmar_3y) },
    { key: 'mdd', label: 'Max. propad', title: 'Největší propad od maxima v celé dostupné historii (vč. dividend)', type: 'pct', digits: 0, get: t => num(m(t).mdd) },
    { key: 'mdd_1y', label: 'Propad 1R', title: 'Největší propad od maxima za poslední rok (vč. dividend)', type: 'pct', digits: 0, get: t => num(c(t).mdd_1y) },
    {
      key: 'ath_days', label: 'Dní od ATH', title: 'Kolik kalendářních dní uplynulo od historického maxima (ATH, vč. dividend); 0 = maximum je dnes',
      type: 'days', get: t => daysBetween(m(t).ath_date, m(t).last_date),
      html: t => { const d = daysBetween(m(t).ath_date, m(t).last_date); return d == null ? '–' : `<span title="ATH ${esc(U.dcz ? U.dcz(m(t).ath_date) : m(t).ath_date)}">${f(d, 0)} d</span>`; }
    },
    { key: 'ath_date', label: 'Datum ATH', title: 'Datum historického maxima (vč. dividend)', type: 'date', get: t => m(t).ath_date || null },
    { key: 'beta_3y', label: 'Beta', title: `Beta vůči benchmarku ${bench} z týdenních výnosů za 3 roky (1 = hýbe se jako trh)`, type: 'num', digits: 2, get: t => num(m(t).beta_3y) },
    { key: 'corr_3y', label: 'Korelace', title: `Korelace s benchmarkem ${bench} z týdenních výnosů za 3 roky (−1 až 1)`, type: 'num', digits: 2, get: t => num(m(t).corr_3y) },
    { key: 'rsi14', label: 'RSI', title: 'RSI 14 dní (technický ukazatel 0–100; nad 70 „překoupeno“, pod 30 „přeprodáno“) – krátkodobý šum', type: 'num', digits: 0, get: t => num(m(t).rsi14) },
    { key: 'dist_sma50', label: 'vs. SMA50', title: 'O kolik je cena nad (+) / pod (−) 50denním klouzavým průměrem', type: 'pct', digits: 1, get: t => dist(m(t).price, m(t).sma50) },
    { key: 'dist_sma200', label: 'vs. SMA200', title: 'O kolik je cena nad (+) / pod (−) 200denním klouzavým průměrem', type: 'pct', digits: 1, get: t => dist(m(t).price, m(t).sma200) },
    { key: 'sma200', label: 'SMA200', title: '200denní klouzavý průměr ceny (v měně titulu)', type: 'px', get: t => num(m(t).sma200) },
    {
      key: 'last_cross', label: 'Křížení', title: 'Poslední křížení SMA50 a SMA200: „zlatý kříž“ (SMA50 nad SMA200) nebo „kříž smrti“ (pod) – technický šum, ne signál',
      type: 'date', get: t => m(t).last_cross?.date || null,
      html: t => { const x = m(t).last_cross; if (!x?.date) return '–'; const g = x.type === 'golden'; return `<span class="${g ? 'up' : 'down'}" title="${g ? 'zlatý kříž' : 'kříž smrti'}">${g ? '↗' : '↘'} ${esc(U.dcz ? U.dcz(x.date) : x.date)}</span>`; }
    },
    { key: 'hi_52w', label: '52T max.', title: 'Nejvyšší uzávěr za 52 týdnů (v měně titulu)', type: 'px', get: t => num(m(t).hi_52w) },
    { key: 'lo_52w', label: '52T min.', title: 'Nejnižší uzávěr za 52 týdnů (v měně titulu)', type: 'px', get: t => num(m(t).lo_52w) },
    { key: 'dist_hi52', label: 'Od 52T max.', title: 'O kolik je cena pod 52týdenním maximem (0 % = na maximu)', type: 'pct', digits: 1, get: t => dist(m(t).price, m(t).hi_52w) },
    { key: 'dist_lo52', label: 'Nad 52T min.', title: 'O kolik je cena nad 52týdenním minimem (0 % = na minimu)', type: 'pct', digits: 1, get: t => dist(m(t).price, m(t).lo_52w) },
    { key: 'adv_3m', label: 'Objem 3M', title: 'Průměrný denní objem obchodů za 3 měsíce (kusy; jen na hlavní burze dle Yahoo)', type: 'big', get: t => num(c(t).adv_3m) },
    {
      key: 'adv_3m_val', label: 'Obrat 3M', title: 'Průměrný denní obrat za 3 měsíce v měně titulu (objem × cena) – ukazatel likvidity',
      type: 'big', get: t => num(c(t).adv_3m_val),
      html: t => { const v = num(c(t).adv_3m_val); return v == null ? '–' : `${esc(U.big ? U.big(v) : f(v, 0))} <span class="muted small">${esc(t.currency || '')}</span>`; }
    },
    { key: 'adv_3m_czk', label: 'Obrat 3M v Kč', title: 'Průměrný denní obrat za 3 měsíce přepočtený do Kč (srovnatelný mezi tituly)', type: 'big', get: t => num(c(t).adv_3m_czk),
      html: t => { const v = num(c(t).adv_3m_czk); return v == null ? '–' : `${esc(U.big ? U.big(v) : f(v, 0))} Kč`; } },
  ]);
  INV.colsPerf = { count: order };
})();
