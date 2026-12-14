/* Rozšíření „tax“: podklad k daňovému přiznání FO (ČR) z investic – stránka #/dane.
 * § 10 prodej CP (FIFO, časový test 3 roky, limit 100 000 Kč) → Příloha 2, DAP ř. 40.
 * Zahraniční dividendy (§ 8, samostatný základ § 16a, zápočet § 38f) → Příloha 4, DAP ř. 74a.
 * Kurz: denní ČNB, nebo jednotný kurz (data/x_tax_rates.json: oficiální GFŘ, jinak výpočet).
 * Vše se počítá jen v prohlížeči. Logiku zrcadlí pipeline/x_tax.py (tax_report) – kvůli testům.
 */
(() => {
  'use strict';
  const { $, esc, fmt, czk, dcz, getJSON, fxAt, loadTx, LS, download } = INV.util;
  const LIMIT = 100000, NOTICE = 5e6, CZ = 0.15, TREATY = { US: 0.15 };
  const K = { mode: 'inv.tax.mode', lim: 'inv.tax.limall', est: 'inv.tax.est' };

  // ---------- CSV (vlastní parser kvůli volitelným sloupcům hruba / srazka / zeme) ----------
  const num = v => v == null || v === '' ? null : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  const isoDate = s => { const m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(s || ''); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s; };
  function parseTx(text) {
    const lines = text.trim().split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
    if (!lines.length) return [];
    const sep = lines[0].includes(';') ? ';' : ',';
    const head = lines[0].toLowerCase().split(sep).map(s => s.trim());
    const idx = k => head.findIndex(h => k.includes(h));
    const I = { d: idx(['datum', 'date']), s: idx(['symbol', 'ticker']), t: idx(['typ', 'type']), q: idx(['kusy', 'qty', 'quantity', 'mnozstvi']),
      p: idx(['cena', 'price']), c: idx(['mena', 'měna', 'currency']), f: idx(['poplatek', 'fee']), x: idx(['kurz', 'fx']),
      g: idx(['hruba', 'hrubá', 'gross']), w: idx(['srazka', 'srážka', 'wht', 'withholding']), z: idx(['zeme', 'země', 'country']) };
    if (I.d < 0 || I.s < 0 || I.q < 0 || I.p < 0) return null;
    const col = (c, i) => i >= 0 ? c[i] : null;
    return lines.slice(1).map(l => {
      const c = l.split(sep).map(s => s.trim());
      return { date: isoDate(c[I.d]), symbol: (c[I.s] || '').toUpperCase(), type: ((col(c, I.t) || 'BUY').toUpperCase()) || 'BUY', qty: num(c[I.q]), price: num(c[I.p]),
        currency: col(c, I.c) || null, fee: num(col(c, I.f)) || 0, fx: num(col(c, I.x)), gross: num(col(c, I.g)), wht: num(col(c, I.w)), country: (col(c, I.z) || '').toUpperCase() || null };
    }).filter(t => t.date && t.symbol && t.qty != null).sort((a, b) => a.date.localeCompare(b.date));
  }

  // ---------- pomůcky ----------
  /** Lhůta v letech: 29. 2. + n let → 28. 2. (poslední den měsíce). */
  const addY = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
    return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`; };
  /** § 4/1/u: doba mezi nabytím a převodem musí PŘESÁHNOUT 3 roky → v den výročí ještě zdanitelné. */
  const timeTest = (buy, sell) => sell > addY(buy, 3);
  const EXCH = { NMS: 'US', NYQ: 'US', NGM: 'US', NCM: 'US', ASE: 'US', PCX: 'US', BTS: 'US', PRA: 'CZ', GER: 'DE', FRA: 'DE', ETR: 'DE', LSE: 'GB', AMS: 'NL', PAR: 'FR', EBS: 'CH', MIL: 'IT' };
  const SUFF = { PR: 'CZ', DE: 'DE', F: 'DE', L: 'GB', AS: 'NL', PA: 'FR', SW: 'CH', MI: 'IT', MC: 'ES', VI: 'AT', WA: 'PL' };
  function country(t, S) {
    if (t.country) return t.country;
    const tk = S.tickers.find(x => x.symbol === t.symbol);
    if (tk?.isin) return tk.isin.slice(0, 2).toUpperCase();
    if (tk?.exchange && EXCH[tk.exchange]) return EXCH[tk.exchange];
    const suf = t.symbol.includes('.') ? SUFF[t.symbol.split('.').pop()] : null;
    if (suf) return suf;
    const cur = t.currency || tk?.currency;
    return cur === 'CZK' ? 'CZ' : cur === 'USD' && !t.symbol.includes('.') ? 'US' : '?';
  }
  const curOf = (t, S) => t.currency || S.tickers.find(x => x.symbol === t.symbol)?.currency || 'CZK';

  async function rateFn(mode, R) {
    const miss = new Set();
    const f = async (cur, date, explicit) => {
      if (!cur || cur === 'CZK') return 1;
      let mult = 1, c = cur; if (c === 'GBp' || c === 'GBX') { c = 'GBP'; mult = 0.01; }
      if (mode === 'jednotny') {
        const v = R?.years?.[date.slice(0, 4)]?.rates?.[c];
        if (v == null) { miss.add(`${c} ${date.slice(0, 4)}`); return null; }
        return v * mult;
      }
      if (explicit) return explicit;
      const v = await fxAt(cur, date); if (v == null) miss.add(`${c} ${date}`); return v;
    };
    f.miss = miss; return f;
  }

  // ---------- výpočet (zrcadlo pipeline/x_tax.py: fifo + tax_report) ----------
  function fifo(txs, S) {
    const lots = {}, parts = [], warn = [];
    for (const t of txs) {
      const q = lots[t.symbol] ??= [];
      if (t.type === 'BUY') q.push({ ...t, cur: curOf(t, S), left: t.qty });
      else if (t.type === 'SELL') {
        let left = t.qty;
        while (left > 1e-9 && q.length) {
          const l = q[0], take = Math.min(left, l.left);
          parts.push({ symbol: t.symbol, sell: t.date, buy: l.date, qty: take, cur: curOf(t, S), sellPx: t.price, sellFee: (t.fee || 0) * take / t.qty, sellFx: t.fx,
            buyCur: l.cur, buyPx: l.price, buyFee: (l.fee || 0) * take / l.qty, buyFx: l.fx });
          l.left -= take; left -= take; if (l.left <= 1e-9) q.shift();
        }
        if (left > 1e-9) warn.push(`${t.symbol} ${dcz(t.date)}: prodej ${fmt(left, 4)} ks nemá odpovídající nákup – chybí historie, výdaje jsou podhodnocené.`);
      }
    }
    return { parts, warn };
  }

  async function compute(txs, S, year, opt, R) {
    const rate = await rateFn(opt.mode, R), Y = String(year);
    const { parts, warn } = fifo(txs, S);
    const rows = [];
    for (const p of parts.filter(p => p.sell.startsWith(Y))) {
      const rs = await rate(p.cur, p.sell, p.sellFx), rb = await rate(p.buyCur, p.buy, p.buyFx);
      const income = p.qty * p.sellPx * (rs ?? NaN), expense = (p.qty * p.buyPx + p.buyFee) * (rb ?? NaN) + p.sellFee * (rs ?? NaN);
      rows.push({ ...p, rs, rb, income, expense, exempt: timeTest(p.buy, p.sell) });
    }
    const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
    const grossAll = sum(rows, r => r.income), grossLim = sum(rows.filter(r => opt.limAll || !r.exempt), r => r.income);
    const tax = rows.filter(r => !r.exempt), over = grossLim > LIMIT;
    const inc = over ? sum(tax, r => r.income) : 0, exp = over ? sum(tax, r => r.expense) : 0;
    const r207 = Math.round(inc), r208 = Math.round(Math.min(exp, inc));
    // podle jednotlivých prodejů (pro 5 mil. oznámení: osvobozený příjem posuzovaný jednotlivě)
    const bySale = {}; rows.forEach(r => { const k = `${r.symbol} ${dcz(r.sell)}`; bySale[k] = (bySale[k] || 0) + (r.exempt || !over ? r.income : 0); });
    const s10 = { grossAll, grossLim, over, r207, r208, r209: r207 - r208, diff: inc - exp, taxable: tax.length, exemptN: rows.length - tax.length,
      notice: Object.entries(bySale).filter(([, v]) => v > NOTICE) };
    // dividendy
    const divs = [], czDivs = [];
    for (const t of txs.filter(t => t.type === 'DIV' && t.date.startsWith(Y))) {
      const cur = curOf(t, S), ctry = country(t, S), net = t.qty * t.price;
      let gross = t.gross, wht = t.wht, est = false;
      if (gross != null && wht == null) wht = Math.max(0, gross - net);
      if (gross == null && wht != null) gross = net + wht;
      if (gross == null) {                       // starý formát: jen čistá částka
        const r = opt.est ? (TREATY[ctry] || 0) : 0;
        gross = net / (1 - r); wht = gross - net; est = r > 0;
      }
      const d = { date: t.date, symbol: t.symbol, cur, ctry, net, grossCur: gross, whtCur: wht, est };
      if (ctry === 'CZ') { czDivs.push(d); continue; }
      const r = await rate(cur, t.date, t.fx);
      d.rate = r; d.gross = gross * (r ?? NaN); d.wht = wht * (r ?? NaN);
      d.credit = Math.min(wht, (TREATY[ctry] ?? CZ) * gross) * (r ?? NaN);
      d.whtPct = gross ? wht / gross : 0;
      divs.push(d);
    }
    const g = sum(divs, d => d.gross), gCr = sum(divs.filter(d => d.wht > 0), d => d.gross);
    // řádky se vyplňují v celých Kč; mezivýpočty na 2 des. místa (pokyny k Příloze 4)
    const r406 = Math.round(g), r409 = Math.floor(r406 / 100) * 100, r410 = Math.round(r409 * CZ * 100) / 100;
    const r411 = Math.round(gCr), r412 = Math.round(sum(divs, d => d.credit)), r413 = Math.min(r412, Math.round(CZ * r411 * 100) / 100);
    const p4 = { r401a: r406, r406, r409, r410, r411, r412, r413, r414: Math.max(0, Math.ceil(Math.round((r410 - r413) * 100) / 100)) };
    return { rows, s10, divs, czDivs, p4, warn, miss: [...rate.miss] };
  }

  // ---------- export ----------
  const n2 = (v, d = 2) => v == null || isNaN(v) ? '' : v.toFixed(d).replace('.', ',');
  function toCSV(res, year, opt) {
    const L = [`# Podklad k DAP ${year}; kurz: ${opt.mode === 'jednotny' ? 'jednotný' : 'denní ČNB'}; FIFO; NEJDE O DAŇOVÉ PORADENSTVÍ`,
      'typ;datum;symbol;datum_nakupu;kusy;mena;cena_prodej;kurz_prodej;cena_nakup;kurz_nakup;poplatek_nakup;poplatek_prodej;prijem_czk;vydaj_czk;zisk_czk;casovy_test;zeme;hruba_mena;srazka_mena;hruba_czk;srazka_czk;zapocet_czk'];
    for (const r of res.rows) L.push(['PRODEJ', r.sell, r.symbol, r.buy, n2(r.qty, 6), r.cur, n2(r.sellPx, 4), n2(r.rs, 4), n2(r.buyPx, 4), n2(r.rb, 4), n2(r.buyFee, 4), n2(r.sellFee, 4),
      n2(r.income), n2(r.expense), n2(r.income - r.expense), r.exempt ? 'splněn' : 'nesplněn', '', '', '', '', '', ''].join(';'));
    for (const d of [...res.divs, ...res.czDivs]) L.push(['DIVIDENDA', d.date, d.symbol, '', '', d.cur, '', n2(d.rate, 4), '', '', '', '', '', '', '', '', d.ctry,
      n2(d.grossCur, 4), n2(d.whtCur, 4), d.ctry === 'CZ' ? 'srážková daň CZ – neuvádí se' : n2(d.gross), n2(d.wht), n2(d.credit)].join(';'));
    return '﻿' + L.join('\r\n') + '\r\n';
  }

  // ---------- UI ----------
  const CSS = `<style>
    .x-tax .alarm{background:color-mix(in srgb,var(--down) 14%,transparent);border-left:4px solid var(--down)}
    .x-tax table.form td:first-child{white-space:nowrap;font-weight:600;width:4.5em}
    .x-tax table.form td.num{font-variant-numeric:tabular-nums;white-space:nowrap}
    .x-tax .toolbar label{display:inline-flex;align-items:center;gap:4px;margin-right:10px}
    .x-tax tr.ok td{color:var(--muted)}
    @media print{header.top,footer.foot,.x-tax .noprint{display:none!important}.blur .money{filter:none!important}
      .x-tax table{font-size:10px}body{background:#fff;color:#000}}
  </style>`;
  const row = (r, label, v, note = '') => `<tr><td>${r}</td><td>${label}${note ? `<div class="small muted">${note}</div>` : ''}</td><td class="num">${v}</td></tr>`;

  async function view(app, arg) {
    const S = INV.S;
    const raw = localStorage.getItem(LS.tx + '.csv');
    const txs = (raw && parseTx(raw)) || await loadTx();
    if (!txs?.length) { app.innerHTML = `<h1>Daně</h1><p>Nejdřív vlož transakce v <a href="#/portfolio">Portfoliu</a> (nebo tam zkus ukázku).</p>`; return; }
    let R = null; try { R = await getJSON('data/x_tax_rates.json'); } catch (e) { console.warn('x_tax_rates.json chybí', e); }
    const nowY = new Date().getFullYear();
    const years = [...new Set(txs.filter(t => t.type !== 'BUY').map(t => +t.date.slice(0, 4)))].filter(y => y <= nowY).sort((a, b) => b - a);
    if (!years.length) years.push(nowY);
    const def = years.find(y => y < nowY) ?? years[0];
    const st = { year: +(arg || def), mode: localStorage.getItem(K.mode) || 'denni', limAll: localStorage.getItem(K.lim) !== '0', est: localStorage.getItem(K.est) !== '0' };
    if (!years.includes(st.year)) years.unshift(st.year);
    if (!R) st.mode = 'denni';

    const draw = async () => {
      const res = await compute(txs, S, st.year, st, R), s = res.s10, p = res.p4, Y = st.year;
      const yr = R?.years?.[Y];
      const usedCur = [...new Set([...res.rows.flatMap(r => [r.cur, r.buyCur]), ...res.divs.map(d => d.cur)])].filter(c => c && c !== 'CZK').map(c => c === 'GBp' || c === 'GBX' ? 'GBP' : c);
      const buyYears = [...new Set(res.rows.map(r => r.buy.slice(0, 4)))].filter(y => y !== String(Y));
      app.innerHTML = CSS + `<div class="x-tax"><h1>Daně ${Y} <span class="small muted">podklad k přiznání FO</span></h1>
      <div class="banner alarm">⚠ <b>Nejde o daňové poradenství.</b> Orientační výpočet podle ZDP (zák. č. 586/1992 Sb.) ve znění k 12/2026 z tebou zadaných transakcí.
        Za správnost přiznání odpovídáš ty – čísla zkontroluj s výpisy brokera, v nejasných případech se obrať na daňového poradce.</div>
      <div class="toolbar noprint">
        <label>Rok <select id="xt-y">${years.map(y => `<option ${y === Y ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
        <label><input type="radio" name="xt-m" value="denni" ${st.mode === 'denni' ? 'checked' : ''}> denní kurz ČNB</label>
        <label title="${R ? '' : 'chybí data/x_tax_rates.json'}"><input type="radio" name="xt-m" value="jednotny" ${st.mode === 'jednotny' ? 'checked' : ''} ${R ? '' : 'disabled'}> jednotný kurz</label>
        <label><input type="checkbox" id="xt-l" ${st.limAll ? 'checked' : ''}> do limitu 100k počítat i prodeje po časovém testu</label>
        <label><input type="checkbox" id="xt-e" ${st.est ? 'checked' : ''}> chybí-li srážka, odhadnout (US 15 %)</label>
        <button id="xt-csv">Export CSV</button> <button id="xt-print">Tisk</button></div>
      <p class="small muted">Kurz: ${st.mode === 'jednotny'
        ? `<b>jednotný kurz ${Y}</b> – ${yr ? `${esc(yr.status)}, ${esc(yr.src)}: ${usedCur.map(c => `${c} ${fmt(yr.quoted?.[c], 2)}${R.quote?.[c] ? '/' + R.quote[c] : ''}`).join(', ') || '–'}` : 'pro tento rok není k dispozici'}.
           ${yr && yr.status !== 'oficiální' ? '<b class="warn">Není to oficiální hodnota GFŘ</b> – po zveřejnění pokynu (leden) zkontroluj.' : ''}
           ${buyYears.length ? `Nákupy z let ${buyYears.join(', ')} přepočteny jednotným kurzem roku nákupu.` : ''}`
        : 'denní kurz ČNB ke dni obchodu / výplaty (případně tvůj sloupec <code>kurz</code>).'}
        Zvolený způsob musíš použít pro <b>všechny</b> příjmy a výdaje roku (§ 38 ZDP).</p>
      ${res.miss.length ? `<div class="banner warn">Chybí kurz pro: ${esc(res.miss.slice(0, 8).join(', '))}${res.miss.length > 8 ? '…' : ''} – částky jsou neúplné.</div>` : ''}
      ${res.warn.map(w => `<div class="banner warn">${esc(w)}</div>`).join('')}

      <h2>§ 10 – prodej cenných papírů <span class="small muted">Příloha č. 2, oddíl 2 → DAP ř. 40</span></h2>
      <div class="cards">
        <div class="card"><div class="k">Hrubé příjmy z prodejů (vše)</div><div class="v">${czk(s.grossAll)}</div><div class="small muted">částí lotů: bez testu ${s.taxable}, po testu ${s.exemptN}</div></div>
        <div class="card"><div class="k">Úhrn pro limit 100 000 Kč</div><div class="v">${czk(s.grossLim)}</div><div class="small ${s.over ? 'down' : 'up'}">${s.over ? 'limit překročen → zdaňují se všechny prodeje bez časového testu' : 'nepřekročen → osvobozeno (§ 4/1/t)'}</div></div>
        <div class="card"><div class="k">Dílčí základ § 10 (ř. 209)</div><div class="v">${czk(s.r209)}</div><div class="small muted">${s.over && s.diff < 0 ? `ztráta ${czk(s.diff)} se nepřenáší` : `daň ~ ${czk(s.r209 * CZ)} (15 %)`}</div></div>
      </div>
      ${s.over ? `<table class="grid form"><thead><tr><th>Řádek</th><th>Co vyplnit</th><th>Kč</th></tr></thead><tbody>
        ${row('tab.', 'Druh příjmu: <b>D – prodej cenných papírů</b>; sl. 2 příjmy / sl. 3 výdaje / sl. 4 rozdíl', `${czk(s.r207)} / ${czk(s.r208)} / ${czk(s.r209)}`, 'sl. 5 kód „z“, pokud jde o příjem ze zdrojů v zahraničí (posuď sám); výdaje max. do výše příjmů')}
        ${row('207', 'Příjmy podle § 10', czk(s.r207), 'hrubá tržba z prodejů bez splněného časového testu')}
        ${row('208', 'Výdaje podle § 10 (max. do výše příjmů)', czk(s.r208), 'FIFO nabývací cena + poplatky za nákup i prodej')}
        ${row('209', 'Dílčí základ daně § 10 (ř. 207 − ř. 208) → přenes na DAP ř. 40', czk(s.r209))}
      </tbody></table>` : `<p>Do přiznání se prodeje cenných papírů za rok ${Y} <b>neuvádějí</b> (osvobozeno – limit 100 000 Kč${s.exemptN ? ' a/nebo časový test' : ''}).</p>`}
      ${s.notice.length ? `<div class="banner warn">Osvobozený příjem nad 5 000 000 Kč (${s.notice.map(([k, v]) => esc(k) + ' ' + czk(v)).join(', ')}) → <b>oznámení o osvobozených příjmech</b> (§ 38v) ve lhůtě pro přiznání, jinak hrozí pokuta.</div>` : ''}

      <h2>Zahraniční dividendy <span class="small muted">§ 8, samostatný základ § 16a – Příloha č. 4 → DAP ř. 74a</span></h2>
      ${res.divs.length ? `<table class="grid form"><thead><tr><th>Řádek</th><th>Co vyplnit</th><th>Kč</th></tr></thead><tbody>
        ${row('401a', 'Příjmy podle § 8 odst. 1 písm. a)–f) a i) ze zahraničí (hrubé dividendy)', czk(p.r401a))}
        ${row('406', 'Úhrn dílčího samostatného základu (ř. 401 + ř. 401a)', czk(p.r406))}
        ${row('409', 'Součet dílčích základů zaokrouhlený na stovky dolů', czk(p.r409))}
        ${row('410', 'Daň 15 % z ř. 409', czk(p.r410, 2))}
        ${row('411', 'Úhrn příjmů, u nichž se uplatní zápočet', czk(p.r411))}
        ${row('412', 'Daň zaplacená v zahraničí (max. do sazby dle smlouvy)', czk(p.r412), 'doložit potvrzením zahraničního správce / výpisem brokera (§ 38f odst. 5)')}
        ${row('413', 'Daň uznaná k zápočtu (max. 15 % z ř. 411)', czk(p.r413, 2))}
        ${row('414', 'Daň ze samostatného základu (ř. 410 − ř. 413, zaokr. nahoru) → DAP ř. 74a', czk(p.r414))}
      </tbody></table>
      <p class="small muted">Alternativa: dividendy zahrnout do obecného základu (DAP ř. 38) a zápočet v Příloze č. 3 – vyplatí se výjimečně. Zvolíš-li § 16a, zahrnují se do něj všechny tyto příjmy.
        Srážka nad smluvní sazbu (např. US 30 % bez W-8BEN) se v ČR nezapočte – reklamuje se v zahraničí.</p>`
        : `<p class="muted">Žádné zahraniční dividendy v roce ${Y}.</p>`}
      ${res.czDivs.length ? `<p class="small muted">České dividendy (${res.czDivs.map(d => esc(d.symbol)).join(', ')}) jsou zdaněné srážkou 15 % u zdroje a do přiznání se neuvádějí.</p>` : ''}
      ${res.divs.some(d => d.est) ? '<div class="banner warn">U některých dividend chybí hrubá částka/srážka – dopočteno odhadem (US 15 %). Doplň sloupce <code>hruba</code> a <code>srazka</code> z výpisu brokera.</div>' : ''}
      ${res.divs.some(d => d.whtPct > 0.151 && TREATY[d.ctry]) ? '<div class="banner warn">Některá srážka je vyšší než smluvních 15 % (chybí W-8BEN?) – započíst lze jen 15 %.</div>' : ''}

      <details open><summary>Prodeje – párování lotů FIFO (${res.rows.length})</summary><div class="scroll"><table class="grid small"><thead><tr>
        <th>Prodej</th><th>Ticker</th><th>Nákup</th><th>Kusy</th><th>Kurz prod./nák.</th><th>Příjem</th><th>Výdaj</th><th>Zisk</th><th>Časový test</th></tr></thead><tbody>
        ${res.rows.map(r => `<tr class="${r.exempt ? 'ok' : ''}"><td>${dcz(r.sell)}</td><td>${esc(r.symbol)}</td><td>${dcz(r.buy)}</td><td class="num money">${fmt(r.qty, r.qty % 1 ? 4 : 0)}</td>
          <td class="num">${fmt(r.rs, 3)} / ${fmt(r.rb, 3)}</td><td class="num">${czk(r.income)}</td><td class="num">${czk(r.expense)}</td>
          <td class="num ${r.income - r.expense >= 0 ? 'up' : 'down'}">${czk(r.income - r.expense)}</td><td>${r.exempt ? '✔ splněn (osvobozeno)' : 'nesplněn'}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">žádné prodeje</td></tr>'}
      </tbody></table></div></details>
      <details open><summary>Dividendy (${res.divs.length + res.czDivs.length})</summary><div class="scroll"><table class="grid small"><thead><tr>
        <th>Datum</th><th>Ticker</th><th>Země</th><th>Hrubá</th><th>Srážka</th><th>Kurz</th><th>Hrubá Kč</th><th>Srážka Kč</th><th>Zápočet Kč</th></tr></thead><tbody>
        ${[...res.divs, ...res.czDivs].sort((a, b) => a.date.localeCompare(b.date)).map(d => `<tr class="${d.ctry === 'CZ' ? 'ok' : ''}"><td>${dcz(d.date)}</td><td>${esc(d.symbol)}</td><td>${esc(d.ctry)}</td>
          <td class="num money">${fmt(d.grossCur, 2)} ${esc(d.cur)}${d.est ? ' <span class="badge">odhad</span>' : ''}</td><td class="num money">${fmt(d.whtCur, 2)} (${fmt((d.grossCur ? d.whtCur / d.grossCur : 0) * 100, 0)} %)</td>
          <td class="num">${d.ctry === 'CZ' ? '' : fmt(d.rate, 3)}</td>${d.ctry === 'CZ' ? '<td colspan="3" class="small">srážková daň CZ – neuvádí se</td>' : `<td class="num">${czk(d.gross)}</td><td class="num">${czk(d.wht)}</td><td class="num">${czk(d.credit)}</td>`}</tr>`).join('') || '<tr><td colspan="9" class="muted">žádné dividendy</td></tr>'}
      </tbody></table></div></details>

      <h3>Jak to počítám</h3><ul class="small muted">
        <li><b>FIFO:</b> prodej se páruje s nejstaršími nákupy téhož symbolu. Výdaj = nákupní cena + poplatek za nákup (poměrně) + poplatek za prodej. Příjem = kusy × prodejní cena (hrubě).</li>
        <li><b>Časový test</b> (§ 4/1/u): osvobozeno, pokud mezi nabytím a prodejem uplyne <b>víc než</b> 3 roky – v den 3. výročí ještě ne. Počítá se od data obchodu ze CSV; pokud tvůj broker vypořádává T+1/T+2 a máš hraniční případ, prodej raději o pár dní později. Strop 40 mil. Kč pro CP od 1. 1. 2026 neplatí (§ 4 odst. 3 se týká jen kryptoaktiv).</li>
        <li><b>Limit 100 000 Kč</b> (§ 4/1/t): úhrn <b>hrubých</b> příjmů z prodeje CP za rok. Po překročení se zdaňují všechny prodeje bez časového testu, ne jen přebytek. Zda do limitu patří i prodeje po časovém testu, zákon výslovně neřeší – výchozí volba je konzervativní (počítat).</li>
        <li><b>Ztráty</b> z prodeje CP se započtou proti ziskům z CP v tomtéž roce; čistá ztráta se nepřihlíží a nepřenáší (§ 10 odst. 4).</li>
        <li><b>Jednotný kurz</b> = průměr kurzů ČNB pro poslední den každého měsíce roku (§ 38 ZDP), zveřejňuje GFŘ v lednu. Výdaj (nákup) z dřívějšího roku se přepočte kurzem roku, kdy byl vynaložen.</li>
        <li><b>Rozšíření CSV</b> (nepovinné, zpětně kompatibilní): u řádku DIV sloupce <code>hruba</code> (hrubá dividenda v měně), <code>srazka</code> (sražená daň v měně) a <code>zeme</code> (ISO kód státu zdroje, např. US). Cena u DIV zůstává čistá částka. Příklad: <code>2025-05-15,AAPL,DIV,1,3.23,USD,0,,3.80,0.57,US</code>.</li>
        <li>Povinnost podat přiznání (§ 38g) a 23% sazbu nad 36násobek průměrné mzdy posuď sám – tady se neřeší.</li>
      </ul></div>`;
      $('#xt-y').onchange = e => { location.hash = `#/dane/${e.target.value}`; };
      app.querySelectorAll('input[name="xt-m"]').forEach(i => i.onchange = () => { st.mode = i.value; localStorage.setItem(K.mode, i.value); draw(); });
      $('#xt-l').onchange = e => { st.limAll = e.target.checked; localStorage.setItem(K.lim, st.limAll ? '1' : '0'); draw(); };
      $('#xt-e').onchange = e => { st.est = e.target.checked; localStorage.setItem(K.est, st.est ? '1' : '0'); draw(); };
      $('#xt-csv').onclick = () => download(`dane-${Y}.csv`, toCSV(res, Y, st));
      $('#xt-print').onclick = () => window.print();
    };
    await draw();
  }

  INV.addView('dane', 'Daně', view);
  INV.addPortfolioSection(() => `<p class="small"><a href="#/dane">🧾 Podklad k daňovému přiznání (§ 10 prodeje, dividendy, jednotný kurz, export CSV) →</a></p>`, 10);
  INV._tax = { parseTx, timeTest, addY, compute, fifo, toCSV };   // pro ruční ověření v konzoli
})();
