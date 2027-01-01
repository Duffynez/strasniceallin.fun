/* Volitelné sloupce Přehledu: Dividendy, Události a zprávy, ETF, Ostatní.
 * Data: summary.json → tickers[].c.dv_* / cz_* / eps_* / sec_* / nw_* / etf_* / lt_* / f13_n / o_*
 * (sloučí pipeline/x_cols_events.py z x_dividends, x_czcorp, x_secwarn, x_newsbtc, x_etfprofile,
 * x_lookthrough, x_fundhist, Yahoo profilu a událostí) + přímo pole řádku (m, events, insider, targets…).
 * Dny do událostí se počítají v prohlížeči. Vše ve výchozím stavu vypnuté. Jen informace, ne doporučení.
 */
(() => {
  'use strict';
  if (!window.INV || typeof INV.addColumn !== 'function') {
    console.warn('cols_events: INV.addColumn není k dispozici – sloupce dividend/událostí/ETF se nepřidají.');
    return;
  }
  const U = () => INV.util || {};
  const e = s => (U().esc ? U().esc(s) : String(s ?? '').replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';'));
  const num = (v, d = 2) => (U().fmt ? U().fmt(v, d) : (v == null ? '–' : Number(v).toFixed(d)));
  const dcz = s => (U().dcz ? U().dcz(s) : s || '–');
  const dash = '–';
  const isNum = v => typeof v === 'number' && isFinite(v);
  const c = (t, k) => { const v = t && t.c ? t.c[k] : null; return v == null ? null : v; };
  // dny od dneška (místní datum) do ISO data; záporné = už proběhlo
  const daysTo = iso => {
    if (!iso || typeof iso !== 'string') return null;
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return null;
    const n = new Date();
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
  };
  const daysTxt = n => n == null ? dash : n === 0 ? 'dnes' : n > 0 ? `za ${n} d` : `před ${-n} d`;
  const today = () => { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())).toISOString().slice(0, 10); };
  const future = iso => (iso && iso >= today() ? iso : null);
  const withCur = (v, cur, d = 2) => isNum(v) ? `${num(v, d)} <span class="muted small">${e(cur === 'CZK' ? 'Kč' : cur || '')}</span>` : dash;
  const safe = f => (t, S) => { try { const v = f(t, S); return v === undefined ? null : v; } catch (_) { return null; } };
  const safeH = f => (t, S) => { try { return f(t, S); } catch (_) { return dash; } };

  const SRC_DIV = 'Zdroj: Yahoo Finance (historie výplat), odhad z rozšíření Dividendy.';
  const SRC_CZ = 'Zdroj: oznámení emitentů / Patria / pse.cz (rozšíření Pražské firmy).';
  const SRC_EV = 'Zdroj: Yahoo Finance (kalendář, výsledky).';
  const SRC_SEC = 'Zdroj: SEC EDGAR.';
  const SRC_NEWS = 'Zdroj: archiv zpráv (Yahoo Finance, Google News RSS).';
  const SRC_ETF = 'Zdroj: emitent (iShares/Vanguard), Yahoo Finance, příp. ruční hodnoty z watchlistu.';
  const SRC_WL = 'Zdroj: watchlist (config/watchlist.yml).';
  const TYPES = { EQUITY: 'akcie', ETF: 'ETF', CRYPTOCURRENCY: 'krypto', MUTUALFUND: 'fond', INDEX: 'index', FUTURE: 'futures', CURRENCY: 'měna' };
  const DIST = { acc: 'akumulační', dist: 'distribuční' };

  const exD = t => c(t, 'dv_ex') || future(t.events?.ex_div);
  const payD = t => c(t, 'dv_pay') || future(t.events?.div_pay);
  const estMark = (iso, known, what) => iso
    ? (known === false ? `<span title="odhad z historie výplat – termín ${e(what)} zatím nebyl oznámen">≈ ${e(dcz(iso))}</span>` : e(dcz(iso)))
    : dash;
  const insNet = t => t.insider && (isNum(t.insider.buy_usd) || isNum(t.insider.sell_usd)) ? (t.insider.buy_usd || 0) - (t.insider.sell_usd || 0) : null;
  const tgtDist = (t, k) => { const x = t.targets?.[k], p = t.m?.price; return isNum(x) && x > 0 && isNum(p) ? p / x - 1 : null; };

  const cols = [
    // ---------------- Dividendy ----------------
    { key: 'dv_yld', label: 'Div. výnos', group: 'Dividendy', type: 'pct_plain', digits: 2,
      title: 'Dividendový výnos za posledních 12 měsíců (vyplacené dividendy / cena). ' + SRC_DIV,
      get: t => isNum(t.m?.div_yield_ttm) ? t.m.div_yield_ttm : c(t, 'dv_yld') },
    { key: 'dv_fwd_yld', label: 'Fwd výnos', group: 'Dividendy', type: 'pct_plain', digits: 2,
      title: 'Odhadovaný dividendový výnos na příštích 12 měsíců (odhad DPS / cena; ne příslib). ' + SRC_DIV,
      get: t => c(t, 'dv_fwd_yld') },
    { key: 'dv_ttm', label: 'DPS 12M', group: 'Dividendy', type: 'num', digits: 2,
      title: 'Dividenda na akcii vyplacená za posledních 12 měsíců (v měně výplaty). ' + SRC_DIV,
      get: t => c(t, 'dv_ttm'), html: t => withCur(c(t, 'dv_ttm'), c(t, 'dv_cur') || t.currency) },
    { key: 'dv_fwd', label: 'DPS fwd', group: 'Dividendy', type: 'num', digits: 2,
      title: 'Odhad dividendy na akcii na příštích 12 měsíců (z posledních výplat a oznámených termínů). ' + SRC_DIV,
      get: t => c(t, 'dv_fwd'), html: t => withCur(c(t, 'dv_fwd'), c(t, 'dv_cur') || t.currency) },
    { key: 'dv_g1', label: 'Růst div. 1R', group: 'Dividendy', type: 'pct', digits: 1,
      title: 'Meziroční růst dividendy na akcii (poslední celý rok vs. předchozí). ' + SRC_DIV, get: t => c(t, 'dv_g1') },
    { key: 'dv_g5', label: 'Růst div. 5R', group: 'Dividendy', type: 'pct', digits: 1,
      title: 'Průměrný roční růst dividendy za 5 let (CAGR). ' + SRC_DIV, get: t => c(t, 'dv_g5') },
    { key: 'dv_freq', label: 'Frekvence', group: 'Dividendy', type: 'text',
      title: 'Jak často titul vyplácí dividendu (řazení podle počtu výplat ročně). ' + SRC_DIV,
      get: t => c(t, 'dv_freq'), html: t => e(c(t, 'dv_freq_l') || dash) },
    { key: 'dv_streak', label: 'Bez snížení', group: 'Dividendy', type: 'num', digits: 0,
      title: 'Počet let po sobě, kdy roční dividenda neklesla (v rámci dostupné historie). ' + SRC_DIV,
      get: t => c(t, 'dv_streak'), html: t => { const n = c(t, 'dv_streak'); return isNum(n) ? `${num(n, 0)} ${n === 1 ? 'rok' : n >= 2 && n <= 4 ? 'roky' : 'let'}` : dash; } },
    { key: 'dv_wht', label: 'Srážk. daň', group: 'Dividendy', type: 'pct_plain', digits: 1,
      title: 'Srážková daň v zemi zdroje dividendy pro českého rezidenta (u US s W-8BEN). Zdroj: tabulka rozšíření Dividendy.',
      get: t => c(t, 'dv_wht') },
    { key: 'dv_ex', label: 'Příští ex-div.', group: 'Dividendy', type: 'date',
      title: 'Příští ex-dividend den (kdo drží akcie den předtím, dostane dividendu). „≈“ = odhad z historie. ' + SRC_DIV,
      get: exD, html: t => estMark(exD(t), c(t, 'dv_ex_k'), 'ex-dividend') },
    { key: 'dv_ex_days', label: 'Do ex-div.', group: 'Dividendy', type: 'days',
      title: 'Počet dní do příštího ex-dividend dne. ' + SRC_DIV, get: t => daysTo(exD(t)), html: t => daysTxt(daysTo(exD(t))) },
    { key: 'dv_next_amt', label: 'Příští div.', group: 'Dividendy', type: 'num', digits: 2,
      title: 'Částka příští dividendy na akcii (oznámená, navržená nebo odhad podle poslední výplaty). ' + SRC_DIV,
      get: t => c(t, 'dv_next_amt'), html: t => withCur(c(t, 'dv_next_amt'), c(t, 'dv_cur') || t.currency) },
    { key: 'dv_pay', label: 'Výplata', group: 'Dividendy', type: 'date',
      title: 'Datum příští výplaty dividendy. „≈“ = odhad. ' + SRC_DIV,
      get: payD, html: t => estMark(payD(t), c(t, 'dv_pay_k'), 'výplaty') },
    { key: 'dv_pay_days', label: 'Do výplaty', group: 'Dividendy', type: 'days',
      title: 'Počet dní do příští výplaty dividendy. ' + SRC_DIV, get: t => daysTo(payD(t)), html: t => daysTxt(daysTo(payD(t))) },
    { key: 'cz_dps', label: 'Navrž. div.', group: 'Dividendy', type: 'num', digits: 2,
      title: 'Navržená / schválená dividenda na akcii u pražských akcií (návrh představenstva, schvaluje valná hromada). ' + SRC_CZ,
      get: t => c(t, 'cz_dps'),
      html: t => isNum(c(t, 'cz_dps')) ? `<span title="${e((c(t, 'cz_dps_st') || '') + (c(t, 'cz_dps_d') ? ' ' + dcz(c(t, 'cz_dps_d')) : ''))}">${withCur(c(t, 'cz_dps'), c(t, 'cz_dps_cur'))}</span>` : dash },
    { key: 'cz_dps_yld', label: 'Výnos návrhu', group: 'Dividendy', type: 'pct_plain', digits: 2,
      title: 'Navržená dividenda / aktuální cena (pražské akcie). ' + SRC_CZ, get: t => c(t, 'cz_dps_yld') },

    // ---------------- Události a zprávy ----------------
    { key: 'ev_earn', label: 'Výsledky', group: 'Události a zprávy', type: 'date',
      title: 'Datum příštího zveřejnění hospodářských výsledků. ' + SRC_EV, get: t => t.events?.earnings || null },
    { key: 'ev_earn_days', label: 'Do výsledků', group: 'Události a zprávy', type: 'days',
      title: 'Počet dní do příštích výsledků. ' + SRC_EV, get: t => daysTo(t.events?.earnings), html: t => daysTxt(daysTo(t.events?.earnings)) },
    { key: 'eps_sur', label: 'EPS překv.', group: 'Události a zprávy', type: 'pct', digits: 1,
      title: 'Překvapení posledních výsledků: skutečný zisk na akcii vs. odhad analytiků. ' + SRC_EV,
      get: t => c(t, 'eps_sur') },
    { key: 'eps_beats', label: 'Nad odhadem', group: 'Události a zprávy', type: 'text',
      title: 'Kolikrát z posledních 4 čtvrtletí byl zisk na akcii nad odhadem analytiků. ' + SRC_EV,
      get: t => { const s = c(t, 'eps_beats'); if (!s) return null; const [a, b] = s.split('/').map(Number); return b ? a / b + a / 1000 : null; },
      html: t => e(c(t, 'eps_beats') || dash) },
    { key: 'eps_est', label: 'Odhad EPS', group: 'Události a zprávy', type: 'num', digits: 2,
      title: 'Konsenzuální odhad zisku na akcii pro příští výsledky. ' + SRC_EV, get: t => c(t, 'eps_est') },
    { key: 'ins_buys', label: 'Insider nák.', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet nákupů akcií manažery/insidery za posledních 120 dní (Form 4). ' + SRC_SEC, get: t => t.insider ? t.insider.buys ?? null : null },
    { key: 'ins_sells', label: 'Insider prod.', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet prodejů akcií manažery/insidery za posledních 120 dní (Form 4; často plánované prodeje nebo daně z odměn). ' + SRC_SEC,
      get: t => t.insider ? t.insider.sells ?? null : null },
    { key: 'ins_net', label: 'Insider saldo', group: 'Události a zprávy', type: 'big',
      title: 'Nákupy − prodeje insiderů za 120 dní v USD. ' + SRC_SEC, get: insNet,
      html: t => { const v = insNet(t); return v == null ? dash : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${e(U().big ? U().big(v) : v)} $</span>`; } },
    { key: 'sec_n12', label: 'Varování 12M', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet varovných událostí za 12 měsíců (např. odchod auditora, opravy výkazů, pozdní výkaz, horší výhled, vyřazení z burzy). Zdroj: SEC a evropské registry.',
      get: t => c(t, 'sec_n12'), html: t => { const n = c(t, 'sec_n12'); return n == null ? dash : n ? `<span class="badge warn" title="${e(c(t, 'sec_last') ? 'poslední ' + dcz(c(t, 'sec_last')) : '')}">${n}</span>` : '0'; } },
    { key: 'sec_n30', label: 'Varování 30D', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet varovných událostí za posledních 30 dní. Zdroj: SEC a evropské registry.', get: t => c(t, 'sec_n30') },
    { key: 'nw_7', label: 'Zprávy 7D', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet zpráv o titulu za posledních 7 dní. ' + SRC_NEWS, get: t => c(t, 'nw_7') },
    { key: 'nw_30', label: 'Zprávy 30D', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Počet zpráv o titulu za posledních 30 dní. ' + SRC_NEWS, get: t => c(t, 'nw_30') },
    { key: 'nw_top', label: 'Top zpráva', group: 'Události a zprávy', type: 'num', digits: 1,
      title: 'Nejvyšší skóre důležitosti zprávy za 30 dní (klíčová slova jako výsledky, dividenda, žaloba, převzetí + počet médií). ' + SRC_NEWS,
      get: t => c(t, 'nw_top') },
    { key: 'nw_att', label: 'Pozornost', group: 'Události a zprávy', type: 'num', digits: 0,
      title: 'Pokrytí v médiích za 48 h (počet zdrojů); 🔥 = neobvykle vysoká pozornost spolu s výrazným pohybem ceny. ' + SRC_NEWS,
      get: t => c(t, 'nw_cov48'),
      html: t => { const v = c(t, 'nw_cov48'); return v == null ? dash : `${num(v, 0)}${c(t, 'nw_hot') ? ' <span title="neobvyklá pozornost médií">🔥</span>' : ''}`; } },

    // ---------------- ETF ----------------
    { key: 'etf_ter', label: 'TER', group: 'ETF', type: 'pct_plain', digits: 2,
      title: 'Celková roční nákladovost fondu (TER / průběžné náklady). ' + SRC_ETF, get: t => c(t, 'etf_ter') },
    { key: 'etf_aum', label: 'Velikost fondu', group: 'ETF', type: 'big',
      title: 'Spravovaná aktiva fondu (AUM). ' + SRC_ETF, get: t => c(t, 'etf_aum'),
      html: t => isNum(c(t, 'etf_aum')) ? `${e(U().big ? U().big(c(t, 'etf_aum')) : c(t, 'etf_aum'))} <span class="muted small">${e(c(t, 'etf_aum_ccy') || '')}</span>` : dash },
    { key: 'etf_dist', label: 'Acc/Dist', group: 'ETF', type: 'text',
      title: 'Akumulační (dividendy reinvestuje) nebo distribuční (vyplácí) fond. ' + SRC_ETF,
      get: t => c(t, 'etf_dist') ? DIST[c(t, 'etf_dist')] || c(t, 'etf_dist') : null },
    { key: 'etf_dom', label: 'Domicil', group: 'ETF', type: 'text', title: 'Země sídla fondu (ovlivňuje zdanění dividend uvnitř fondu). ' + SRC_ETF, get: t => c(t, 'etf_dom') },
    { key: 'etf_rep', label: 'Replikace', group: 'ETF', type: 'text', title: 'Způsob sledování indexu (fyzická / syntetická, úplná / výběrová). ' + SRC_ETF, get: t => c(t, 'etf_rep') },
    { key: 'etf_fam', label: 'Správce', group: 'ETF', type: 'text', title: 'Správce / emitent fondu. ' + SRC_ETF, get: t => c(t, 'etf_fam') },
    { key: 'lt_n', label: 'Pozic', group: 'ETF', type: 'num', digits: 0,
      title: 'Počet titulů v portfoliu fondu. Zdroj: soubory holdingů emitenta (rozšíření Look-through).', get: t => c(t, 'lt_n') },
    { key: 'lt_top10', label: 'Top 10', group: 'ETF', type: 'pct_plain', digits: 1,
      title: 'Váha 10 největších pozic fondu (koncentrace). Zdroj: soubory holdingů emitenta (rozšíření Look-through).', get: t => c(t, 'lt_top10') },

    // ---------------- Ostatní ----------------
    { key: 'o_sector', label: 'Sektor', group: 'Ostatní', type: 'text', title: 'Sektor firmy. Zdroj: Yahoo Finance.', get: t => t.sector || null },
    { key: 'o_industry', label: 'Odvětví', group: 'Ostatní', type: 'text', title: 'Odvětví firmy. Zdroj: Yahoo Finance.', get: t => c(t, 'o_industry') },
    { key: 'o_country', label: 'Země', group: 'Ostatní', type: 'text', title: 'Země sídla firmy. Zdroj: Yahoo Finance.', get: t => c(t, 'o_country') },
    { key: 'o_exchange', label: 'Burza', group: 'Ostatní', type: 'text', title: 'Burza kotace (kód Yahoo).', get: t => t.exchange || null },
    { key: 'o_currency', label: 'Měna', group: 'Ostatní', type: 'text', title: 'Měna kotace.', get: t => t.currency || null },
    { key: 'o_isin', label: 'ISIN', group: 'Ostatní', type: 'text', title: 'Mezinárodní identifikační kód cenného papíru. ' + SRC_WL, get: t => t.isin || null,
      html: t => t.isin ? `<code class="small">${e(t.isin)}</code>` : dash },
    { key: 'o_type', label: 'Typ', group: 'Ostatní', type: 'text', title: 'Typ instrumentu (akcie, ETF, krypto…). Zdroj: Yahoo Finance.',
      get: t => t.type ? TYPES[t.type] || String(t.type).toLowerCase() : null },
    { key: 'o_group', label: 'Skupina', group: 'Ostatní', type: 'text', title: 'Skupina z watchlistu. ' + SRC_WL, get: t => t.group || null },
    { key: 'o_note', label: 'Poznámka', group: 'Ostatní', type: 'text', title: 'Poznámka z watchlistu. ' + SRC_WL, get: t => t.note || null,
      html: t => t.note ? `<span class="small" title="${e(t.note)}">${e(String(t.note).length > 40 ? String(t.note).slice(0, 39) + '…' : t.note)}</span>` : dash },
    { key: 'o_buy', label: 'Kupní cíl', group: 'Ostatní', type: 'px', title: 'Cena „kupovat pod“ (buy_below) z watchlistu. ' + SRC_WL, get: t => t.targets?.buy_below ?? null },
    { key: 'o_buy_d', label: 'Od kup. cíle', group: 'Ostatní', type: 'pct', digits: 1,
      title: 'Cena / kupní cíl − 1: záporné = cena je pod hladinou „kupovat pod“. ' + SRC_WL, get: t => tgtDist(t, 'buy_below') },
    { key: 'o_sell', label: 'Prodejní cíl', group: 'Ostatní', type: 'px', title: 'Cena „prodat nad“ (sell_above) z watchlistu. ' + SRC_WL, get: t => t.targets?.sell_above ?? null },
    { key: 'o_sell_d', label: 'Od prod. cíle', group: 'Ostatní', type: 'pct', digits: 1,
      title: 'Cena / prodejní cíl − 1: kladné = cena je nad hladinou „prodat nad“. ' + SRC_WL, get: t => tgtDist(t, 'sell_above') },
    { key: 'f13_n', label: '13F fondů', group: 'Ostatní', type: 'num', digits: 0,
      title: 'Kolik ze sledovaných velkých fondů (13F) drží titul podle posledního čtvrtletního hlášení. ' + SRC_SEC, get: t => c(t, 'f13_n') },
    { key: 'o_warn', label: 'Varování dat', group: 'Ostatní', type: 'num', digits: 0,
      title: 'Počet varování ke kvalitě cenových dat (chybějící dny, záložní zdroj…).', get: t => t.warn?.length || 0,
      html: t => t.warn?.length ? `<span class="badge warn" title="${e(t.warn.join('; '))}">⚠ ${t.warn.length}</span>` : '' },
  ];

  const base = { 'Dividendy': 600, 'Události a zprávy': 700, 'ETF': 800, 'Ostatní': 900 };
  const seen = {};
  // sloupce, pro které teď žádný titul nemá údaj (české návrhy dividend, cenové cíle), se nenabízejí; s daty se vrátí samy
  const onlyWithData = new Set(['cz_dps', 'cz_dps_yld', 'o_buy', 'o_buy_d', 'o_sell', 'o_sell_d']);
  for (const col of cols) {
    if (onlyWithData.has(col.key) && !(INV.S?.tickers || []).some(t => safe(col.get)(t) != null)) continue;
    const order = base[col.group] + (seen[col.group] = (seen[col.group] || 0) + 1);
    const def = { ...col, get: safe(col.get), def: false, order, mobile: false };
    if (col.html) def.html = safeH(col.html);
    try { INV.addColumn(def); } catch (err) { console.warn('cols_events: sloupec', col.key, err); }
  }
})();
