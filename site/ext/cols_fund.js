/* Volitelné sloupce Přehledu: Ocenění, Fundamenty, Analytici.
 * Data: summary.json → tickers[].c.f_* / a_* (pipeline/x_cols_fund.py slučuje SEC EDGAR, x_fundhist a x_analyst/Yahoo).
 * Všechny sloupce jsou ve výchozím stavu vypnuté – zapínají se ve výběru sloupců. Není to investiční doporučení.
 */
(() => {
  'use strict';
  if (!window.INV || typeof INV.addColumn !== 'function') {
    console.warn('cols_fund: INV.addColumn není k dispozici – sloupce fundamentů se nepřidají.');
    return;
  }
  const c = (t, k) => { const v = t && t.c ? t.c[k] : null; return v == null ? null : v; };
  const U = () => INV.util || {};
  const SRC_SEC = 'Zdroj: SEC EDGAR (výkazy 10-K/10-Q, TTM).';
  const SRC_HIST = 'Zdroj: SEC EDGAR (roční výkazy 10-K).';
  const SRC_Y = 'Zdroj: Yahoo Finance (konsenzus analytiků).';
  const SRC_MIX = 'Zdroj: SEC EDGAR (US akcie), jinak Yahoo Finance.';

  // [key, label, title, group, type, digits, order]
  const defs = [
    // ---- Ocenění ----
    ['f_mcap_czk', 'Kap. v Kč', 'Tržní kapitalizace přepočtená kurzem ČNB na Kč. ' + SRC_MIX, 'Ocenění', 'big', 1, 301],
    ['f_pe', 'P/E', 'Cena / zisk na akcii za posledních 12 měsíců (ztrátové firmy bez hodnoty). ' + SRC_MIX, 'Ocenění', 'num', 1, 302],
    ['f_pe_fwd', 'Fwd P/E', 'Cena / odhad zisku na akcii na příští fiskální rok (konsenzus analytiků). Zdroj: Yahoo Finance.', 'Ocenění', 'num', 1, 303],
    ['f_peg', 'PEG', 'P/E děleno růstem EPS v % (CAGR 5 let, jinak 3 roky; jen při kladném růstu). Kolem 1 = ocenění odpovídá růstu. ' + SRC_HIST, 'Ocenění', 'num', 2, 304],
    ['f_ps', 'P/S', 'Tržní kapitalizace / tržby za 12 měsíců. ' + SRC_SEC, 'Ocenění', 'num', 1, 305],
    ['f_pb', 'P/B', 'Tržní kapitalizace / vlastní kapitál (účetní hodnota). ' + SRC_MIX, 'Ocenění', 'num', 1, 306],
    ['f_ev_ebitda', 'EV/EBITDA', 'Hodnota firmy (kapitalizace + dluh − hotovost) / EBITDA za 12 měsíců. ' + SRC_SEC, 'Ocenění', 'num', 1, 307],
    ['f_fcf_yield', 'FCF yield', 'Volné peněžní toky za 12 měsíců / tržní kapitalizace. ' + SRC_SEC, 'Ocenění', 'pct_plain', 1, 308],
    ['f_ey', 'Zisk. výnos', 'Ziskový výnos = EPS / cena (převrácené P/E; záporný = ztráta). ' + SRC_MIX, 'Ocenění', 'pct', 1, 309],
    ['f_shy', 'Shareh. yield', 'Výnos pro akcionáře = (vyplacené dividendy + čisté zpětné odkupy) za 12 měsíců / tržní kapitalizace. ' + SRC_HIST, 'Ocenění', 'pct', 1, 310],
    ['f_bby', 'Buyback yield', 'Čisté zpětné odkupy (odkupy − emise akcií) za 12 měsíců / tržní kapitalizace. ' + SRC_HIST, 'Ocenění', 'pct', 1, 311],
    // ---- Fundamenty ----
    ['f_rev', 'Tržby', 'Tržby za posledních 12 měsíců (USD). ' + SRC_SEC, 'Fundamenty', 'big', 1, 400],
    ['f_ni', 'Čistý zisk', 'Čistý zisk za posledních 12 měsíců (USD). ' + SRC_SEC, 'Fundamenty', 'big', 1, 401],
    ['f_fcf', 'FCF', 'Volné peněžní toky (provozní CF − investice) za 12 měsíců (USD). ' + SRC_SEC, 'Fundamenty', 'big', 1, 402],
    ['f_gm', 'Hrubá marže', 'Hrubý zisk / tržby (12 měsíců). ' + SRC_SEC, 'Fundamenty', 'pct_plain', 1, 403],
    ['f_om', 'Prov. marže', 'Provozní zisk / tržby (12 měsíců). ' + SRC_SEC, 'Fundamenty', 'pct', 1, 404],
    ['f_nm', 'Čistá marže', 'Čistý zisk / tržby (12 měsíců). ' + SRC_SEC, 'Fundamenty', 'pct', 1, 405],
    ['f_fcf_m', 'FCF marže', 'Volné peněžní toky / tržby (12 měsíců). ' + SRC_SEC, 'Fundamenty', 'pct', 1, 406],
    ['f_roe', 'ROE', 'Rentabilita vlastního kapitálu = čistý zisk / vlastní kapitál (při malém kapitálu kvůli odkupům může být extrémní). ' + SRC_MIX, 'Fundamenty', 'pct', 1, 407],
    ['f_de', 'Dluh/VK', 'Celkový dluh / vlastní kapitál. ' + SRC_SEC, 'Fundamenty', 'num', 2, 408],
    ['f_nd_ebitda', 'Č. dluh/EBITDA', 'Čistý dluh (dluh − hotovost) / EBITDA; záporné = víc hotovosti než dluhu. ' + SRC_SEC, 'Fundamenty', 'num', 1, 409],
    ['f_rev_yoy', 'Tržby r/r', 'Meziroční růst tržeb (poslední dva fiskální roky). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 410],
    ['f_eps_yoy', 'EPS r/r', 'Meziroční růst zředěného EPS (poslední dva fiskální roky). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 411],
    ['f_rev_c3', 'Tržby 3R', 'Průměrný roční růst tržeb za 3 roky (CAGR). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 412],
    ['f_rev_c5', 'Tržby 5R', 'Průměrný roční růst tržeb za 5 let (CAGR). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 413],
    ['f_rev_c10', 'Tržby 10R', 'Průměrný roční růst tržeb za 10 let (CAGR). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 414],
    ['f_eps_c3', 'EPS 3R', 'Průměrný roční růst EPS za 3 roky (CAGR; jen při kladném EPS). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 415],
    ['f_eps_c5', 'EPS 5R', 'Průměrný roční růst EPS za 5 let (CAGR; jen při kladném EPS). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 416],
    ['f_eps_c10', 'EPS 10R', 'Průměrný roční růst EPS za 10 let (CAGR; jen při kladném EPS). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 417],
    ['f_fcf_c5', 'FCF 5R', 'Průměrný roční růst volných peněžních toků za 5 let (CAGR). ' + SRC_HIST, 'Fundamenty', 'pct', 1, 418],
    ['f_sh_1y', 'Akcie 1R', 'Změna počtu akcií v oběhu za rok (záporná = zpětné odkupy snižují počet akcií). ' + SRC_HIST, 'Fundamenty', 'pct_plain', 1, 419],
    ['f_sh_5y', 'Akcie 5R p.a.', 'Průměrná roční změna počtu akcií za 5 let. ' + SRC_HIST, 'Fundamenty', 'pct_plain', 1, 420],
    // ---- Analytici ----
    ['a_up', 'Cíl analytiků', 'Potenciál k průměrné cílové ceně analytiků na 12 měsíců (vůči poslední ceně). ' + SRC_Y, 'Analytici', 'pct', 1, 500],
    ['a_tgt', 'Cílová cena', 'Průměrná cílová cena analytiků na 12 měsíců (v měně kotace). ' + SRC_Y, 'Analytici', 'px', 2, 501],
    ['a_n', 'Analytiků', 'Počet analytiků, kteří titul pokrývají. ' + SRC_Y, 'Analytici', 'num', 0, 502],
    ['a_eps90', 'Revize EPS 90D', 'Změna konsenzuálního odhadu EPS (příští, příp. letošní fiskální rok) za posledních 90 dní. ' + SRC_Y, 'Analytici', 'pct', 1, 504],
  ];
  for (const [key, label, title, group, type, digits, order] of defs) {
    try { INV.addColumn({ key, label, title, group, type, digits, order, def: false, mobile: false, get: t => c(t, key) }); }
    catch (e) { console.error('cols_fund:', key, e); }
  }

  // Tržní kapitalizace v měně kotace (s kódem měny). Třídí se podle hodnoty v Kč, aby se daly porovnat různé měny.
  try {
    INV.addColumn({
      key: 'f_mcap', label: 'Tržní kap.', group: 'Ocenění', type: 'big', order: 300, def: false, mobile: false,
      title: 'Tržní kapitalizace v měně kotace (třídí se podle přepočtu na Kč). ' + SRC_MIX,
      get: t => c(t, 'f_mcap_czk') ?? c(t, 'f_mcap'),
      html: t => {
        const v = c(t, 'f_mcap'); if (v == null) return '–';
        const u = U(), esc = u.esc || (x => String(x)), big = u.big || (x => String(x));
        return `${esc(big(v))} <span class="muted small">${esc(c(t, 'f_mcap_ccy') || '')}</span>`;
      },
    });
  } catch (e) { console.error('cols_fund: f_mcap', e); }

  // Doporučení: koupit / držet / prodat (třídí se podle podílu „koupit“)
  try {
    INV.addColumn({
      key: 'a_rec', label: 'Koupit/Držet/Prodat', group: 'Analytici', type: 'html', order: 503, def: false, mobile: false,
      title: 'Počty doporučení analytiků (koupit / držet / prodat), třídí se podle podílu „koupit“. ' + SRC_Y,
      get: t => c(t, 'a_buy_pct'),
      html: t => {
        const b = c(t, 'a_buy'), h = c(t, 'a_hold'), s = c(t, 'a_sell');
        if (b == null && h == null && s == null) return '–';
        const n = (b || 0) + (h || 0) + (s || 0) || 1, w = v => ((v || 0) / n * 100).toFixed(1);
        const esc = U().esc || (x => String(x));
        return `<span class="cf-rec" title="${esc(`koupit ${b || 0} · držet ${h || 0} · prodat ${s || 0}`)}">`
          + `<span class="cf-bar"><i class="b" style="width:${w(b)}%"></i><i class="h" style="width:${w(h)}%"></i><i class="s" style="width:${w(s)}%"></i></span>`
          + `<span class="small">${b || 0}/${h || 0}/${s || 0}</span></span>`;
      },
    });
  } catch (e) { console.error('cols_fund: a_rec', e); }

  // předvolby výběru sloupců (neznámé klíče core ignoruje)
  if (INV.colPresets && typeof INV.colPresets === 'object') {
    INV.colPresets['Ocenění'] = ['symbol', 'price', 'chg_1d', 'f_mcap', 'f_pe', 'f_pe_fwd', 'f_peg', 'f_ev_ebitda', 'f_fcf_yield', 'f_shy', 'a_up'];
    INV.colPresets['Fundamenty'] = ['symbol', 'price', 'f_mcap', 'f_rev_c5', 'f_eps_c5', 'f_om', 'f_nm', 'f_roe', 'f_nd_ebitda', 'f_sh_1y'];
  }

  const st = document.createElement('style');
  st.textContent = `.cf-rec{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.cf-bar{display:inline-flex;width:54px;height:7px;border-radius:4px;overflow:hidden;background:var(--line,#ddd)}
.cf-bar i{display:block;height:100%}.cf-bar .b{background:var(--up,#16a34a)}.cf-bar .h{background:#9ca3af}.cf-bar .s{background:var(--down,#dc2626)}`;
  document.head.appendChild(st);
})();
