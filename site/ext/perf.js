/* Rozšíření „perf“ – výkonnost portfolia (vše v prohlížeči, nic neodchází ze zařízení).
 * Graf hodnoty vs. vložené peníze, TWR vs. XIRR, stínové portfolio v benchmarku,
 * rozklad výnosu na trh × měnu, výkonnost podle let.
 * Čisté výpočty jsou v INV.perf (bez DOM a fetch) – INV.perf.selfTest() je ověří na umělých datech.
 */
(() => {
  'use strict';
  const INV = window.INV; if (!INV) return;
  const LSB = 'inv.perf.bench';
  const EPS = 1e-9;

  // ---------- čisté funkce ----------
  /** Lookup kurzu: fx = {t:[], CUR:[]} (CZK za jednotku). Vrací f(date) → kurz ≤ date, GBp = GBP/100. */
  function fxLookup(fx, cur) {
    if (!cur || cur === 'CZK') return () => 1;
    let mult = 1; if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; mult = 0.01; }
    const a = fx?.[cur]; if (!a) return () => null;
    return date => {
      let lo = 0, hi = fx.t.length - 1, k = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (fx.t[m] <= date) { k = m; lo = m + 1; } else hi = m - 1; }
      for (let i = k; i >= 0; i--) if (a[i] != null) return a[i] * mult;
      for (let i = k + 1; i < a.length; i++) if (a[i] != null) return a[i] * mult;   // před začátkem řady: první známý
      return null;
    };
  }
  /** Zarovná řadu (t, v) na dny `dates` s forward-fill; před prvním bodem první známá hodnota. O(n). */
  function align(dates, t, v) {
    const out = new Array(dates.length); let j = 0, last = null;
    const first = v.find(x => x != null) ?? null;
    for (let i = 0; i < dates.length; i++) {
      while (j < t.length && t[j] <= dates[i]) { if (v[j] != null) last = v[j]; j++; }
      out[i] = last ?? first;
    }
    return out;
  }
  /** Zarovnaný kurz měny na dny (pro GBp ×0.01). */
  function alignFx(dates, fx, cur) {
    if (!cur || cur === 'CZK') return dates.map(() => 1);
    let mult = 1; if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; mult = 0.01; }
    if (!fx?.[cur]) return dates.map(() => null);
    return align(dates, fx.t, fx[cur]).map(x => x == null ? null : x * mult);
  }
  /** XIRR – stejná metoda jako app.js (bisekce). flows [{d:'YYYY-MM-DD'|Date, v}] */
  function xirr(flows) {
    // toky sečtené po dnech + předpočítané roky → rychlé i pro tisíce transakcí
    const m = new Map();
    for (const x of flows) { const k = +(x.d instanceof Date ? x.d : new Date(x.d)); m.set(k, (m.get(k) || 0) + x.v); }
    const ks = [...m.keys()].sort((a, b) => a - b), v = ks.map(k => m.get(k)), y = ks.map(k => (k - ks[0]) / 864e5 / 365);
    if (ks.length < 2 || !v.some(x => x < 0) || !v.some(x => x > 0)) return null;
    const npv = r => { const l = Math.log1p(r); let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * Math.exp(-l * y[i]); return s; };
    let lo = -0.9999, hi = 10, flo = npv(lo); if (flo * npv(hi) > 0) return null;
    while (hi - lo > 1e-10) { const mid = (lo + hi) / 2, fm = npv(mid); if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
    return (lo + hi) / 2;
  }
  const annualize = (r, days) => r == null || days < 365 ? null : Math.pow(1 + r, 365 / days) - 1;

  /** Kurz transakce (CZK za jednotku měny transakce): zadaný fx, jinak ČNB ke dni. */
  const txRate = (tx, cur, fx) => tx.fx || fxLookup(fx, cur)(tx.date);

  /**
   * Hlavní výpočet. in = {txs, quotes:{SYM:{t,c,a,cur}}, fx:{t,CUR..}, bench:'SYM'|null, curOf:{SYM:měna tickeru}}
   * Vrací denní řady (dates, value, invested, shadow, ret, divCum), TWR, XIRR, roky, varování.
   */
  function compute(inp) {
    const { quotes = {}, fx = {}, bench = null } = inp;
    const txs = [...inp.txs].filter(t => t.date && t.symbol).sort((a, b) => a.date.localeCompare(b.date));
    const warn = [];
    if (!txs.length) return null;
    const start = txs[0].date;
    const syms = [...new Set(txs.map(t => t.symbol))];
    const curOf = s => quotes[s]?.cur || inp.curOf?.[s] || 'CZK';
    // časová osa: všechny obchodní dny portfolia + benchmarku od první transakce (+ dny transakcí)
    const set = new Set(txs.map(t => t.date));
    for (const s of [...syms, bench]) { const q = s && quotes[s]; if (q) for (const d of q.t) if (d >= start) set.add(d); }
    const dates = [...set].sort(), n = dates.length;
    // zarovnané ceny a kurzy
    const P = {}, F = {};
    for (const s of syms) {
      const q = quotes[s];
      if (!q) warn.push(`${s}: chybí cenová data – oceňuji poslední transakční cenou.`);
      P[s] = q ? align(dates, q.t, q.c) : null;
      F[s] = alignFx(dates, fx, curOf(s));
      if (F[s][n - 1] == null) warn.push(`${s}: chybí kurz ${curOf(s)} – pozice se neoceňuje.`);
    }
    const B = bench && quotes[bench] ? (() => {
      const a = align(dates, quotes[bench].t, quotes[bench].a || quotes[bench].c), f = alignFx(dates, fx, quotes[bench].cur);
      if (quotes[bench].t[0] > start) warn.push(`Benchmark ${bench} má data až od ${quotes[bench].t[0]} – dřívější nákupy počítám první známou cenou.`);
      return a.map((x, i) => x != null && f[i] != null ? x * f[i] : null);
    })() : null;
    if (bench && !B) warn.push(`Benchmark ${bench}: chybí data.`);
    // transakce po dnech (den = první den osy ≥ datum transakce)
    const byDay = new Map(); let k = 0;
    for (const t of txs) { while (k < n - 1 && dates[k] < t.date) k++; (byDay.get(k) || byDay.set(k, []).get(k)).push(t); }

    const qty = Object.fromEntries(syms.map(s => [s, 0])), lastPx = {};
    const value = new Array(n), invested = new Array(n), shadow = B ? new Array(n) : null, ret = new Array(n), divCum = new Array(n);
    const flows = [], sflows = [];
    let inv = 0, divs = 0, prevV = 0, units = 0, prevS = 0, sret = B ? new Array(n) : null;
    for (let i = 0; i < n; i++) {
      let inF = 0, outF = 0, sIn = 0, sOut = 0;
      for (const t of byDay.get(i) || []) {
        const cur = t.currency || curOf(t.symbol), rate = txRate(t, cur, fx);
        if (rate == null) { warn.push(`${t.date} ${t.symbol}: neznámý kurz ${cur} – transakce vynechána.`); continue; }
        const fee = t.fee || 0, type = (t.type || 'BUY').toUpperCase();
        // cena v měně tickeru (pro záložní ocenění)
        const fT = F[t.symbol][i]; lastPx[t.symbol] = fT ? t.price * rate / fT : t.price;
        if (type === 'BUY') {
          const c = (t.qty * t.price + fee) * rate; qty[t.symbol] += t.qty; inF += c; inv += c; flows.push({ d: t.date, v: -c });
          if (B) { units += c / B[i]; sIn += c; sflows.push({ d: t.date, v: -c }); }
        } else if (type === 'SELL') {
          const p = (t.qty * t.price - fee) * rate; qty[t.symbol] -= t.qty; outF += p; inv -= p; flows.push({ d: t.date, v: p });
          if (B) { const u = Math.min(units, p / B[i]); units -= u; sOut += u * B[i]; sflows.push({ d: t.date, v: u * B[i] }); }
        } else if (type === 'DIV') {
          const v = t.qty * t.price * rate; outF += v; divs += v; flows.push({ d: t.date, v });
        }
      }
      let V = 0;
      for (const s of syms) {
        if (Math.abs(qty[s]) < EPS) continue;
        const px = P[s]?.[i] ?? lastPx[s], f = F[s][i];
        if (px != null && f != null) V += qty[s] * px * f;
      }
      value[i] = V; invested[i] = inv; divCum[i] = divs;
      // denní výnos (toky na konci dne; po nule se počítá od nákupní částky)
      const den = prevV > EPS ? prevV : inF;
      ret[i] = den > EPS ? (V + outF - (prevV > EPS ? inF : 0)) / den - 1 : 0;
      prevV = V;
      if (B) {
        const S = units * B[i]; shadow[i] = S;
        const d2 = prevS > EPS ? prevS : sIn;
        sret[i] = d2 > EPS ? (S + sOut - (prevS > EPS ? sIn : 0)) / d2 - 1 : 0;
        prevS = S;
      }
    }
    const end = dates[n - 1], days = (new Date(end) - new Date(start)) / 864e5;
    const chain = (r, a = 0, b = n - 1) => { let p = 1; for (let i = a; i <= b; i++) p *= 1 + r[i]; return p - 1; };
    const twr = chain(ret);
    const benchRet = B ? B[n - 1] / B[0] - 1 : null;     // čistý výnos benchmarku od 1. transakce (CZK, vč. dividend)
    // podle let
    const years = [];
    for (let i = 0; i < n;) {
      const y = dates[i].slice(0, 4); let j = i; while (j + 1 < n && dates[j + 1].startsWith(y)) j++;
      years.push({ year: +y, from: dates[i], to: dates[j], twr: chain(ret, i, j),
        bench: B ? B[j] / (i === 0 ? B[0] : B[i - 1]) - 1 : null, partial: i === 0 || j === n - 1 });
      i = j + 1;
    }
    years.forEach(y => y.diff = y.bench == null ? null : y.twr - y.bench);
    const xP = xirr([...flows, { d: end, v: value[n - 1] }]);
    const xS = B ? xirr([...sflows, { d: end, v: shadow[n - 1] }]) : null;
    return { dates, value, invested, shadow, ret, divCum, twr, twrPa: annualize(twr, days), days, benchRet, benchPa: annualize(benchRet, days),
      xirr: xP, shadowXirr: xS, shadowTwr: B ? chain(sret) : null, years, warn: [...new Set(warn)],
      end, now: { value: value[n - 1], invested: inv, divs, shadow: B ? shadow[n - 1] : null,
        diff: B ? value[n - 1] + divs - shadow[n - 1] : null } };
  }

  /**
   * Rozklad zisku otevřených lotů (FIFO) na trh (lokální měna) a kurz CZK.
   * trh = q·(P_dnes − P_nákup)·FX_nákup,  kurz = q·P_dnes·(FX_dnes − FX_nákup)  → součet = celý zisk v Kč (bez poplatků).
   */
  function decompose(inp) {
    const { quotes = {}, fx = {} } = inp;
    const txs = [...inp.txs].sort((a, b) => a.date.localeCompare(b.date));
    const curOf = s => quotes[s]?.cur || inp.curOf?.[s] || 'CZK';
    const lots = {};
    for (const t of txs) {
      const type = (t.type || 'BUY').toUpperCase(), L = lots[t.symbol] ??= [];
      if (type === 'BUY') {
        const cT = curOf(t.symbol), cX = t.currency || cT, rate = txRate(t, cX, fx);
        if (rate == null) continue;
        const sameCur = cX === cT || (!t.currency);
        const fT = sameCur ? rate : fxLookup(fx, cT)(t.date);
        if (fT == null) continue;
        L.push({ qty: t.qty, p: sameCur ? t.price : t.price * rate / fT, f: fT });
      } else if (type === 'SELL') {
        let left = t.qty;
        while (left > EPS && L.length) { const l = L[0], take = Math.min(left, l.qty); l.qty -= take; left -= take; if (l.qty <= EPS) L.shift(); }
      }
    }
    const rows = [];
    for (const [s, L] of Object.entries(lots)) {
      const open = L.filter(l => l.qty > EPS); if (!open.length) continue;
      const q = quotes[s], cur = curOf(s);
      const pNow = q ? q.c.findLast(x => x != null) : null, fNow = fxLookup(fx, cur)(q ? q.t.at(-1) : '9999');
      if (pNow == null || fNow == null) continue;
      const r = { symbol: s, cur, qty: 0, cost: 0, mid: 0, value: 0, market: 0, fxEff: 0 };
      for (const l of open) {
        r.qty += l.qty; r.cost += l.qty * l.p * l.f; r.mid += l.qty * pNow * l.f; r.value += l.qty * pNow * fNow;
        r.market += l.qty * (pNow - l.p) * l.f; r.fxEff += l.qty * pNow * (fNow - l.f);
      }
      rows.push(r);
    }
    const tot = rows.reduce((a, r) => ({ cost: a.cost + r.cost, mid: a.mid + r.mid, value: a.value + r.value, market: a.market + r.market, fxEff: a.fxEff + r.fxEff }),
      { cost: 0, mid: 0, value: 0, market: 0, fxEff: 0 });
    const fin = r => Object.assign(r, { rLoc: r.mid / r.cost - 1, rFx: r.value / r.mid - 1, rTot: r.value / r.cost - 1 });
    rows.forEach(fin); fin(tot); tot.symbol = 'Celkem';
    return { rows: rows.sort((a, b) => b.value - a.value), total: tot };
  }

  // ---------- self-test na umělých datech ----------
  function selfTest() {
    const res = [], ok = (name, got, exp, tol = 1e-6) => res.push({ name, got, exp, pass: got != null && Math.abs(got - exp) <= tol });
    const fx = { t: ['2020-01-01'], USD: [20], EUR: [25] };
    // 1) dva nákupy: 10 ks @100, za půl roku +10 % a dokup 10 ks @110, třetí den −10 % → TWR = 1,1·0,9 − 1 = −1 %
    const q1 = { X: { t: ['2023-01-02', '2023-07-03', '2024-01-02'], c: [100, 110, 99], a: [100, 110, 99], cur: 'CZK' } };
    const tx1 = [{ date: '2023-01-02', symbol: 'X', type: 'BUY', qty: 10, price: 100, fee: 0 }, { date: '2023-07-03', symbol: 'X', type: 'BUY', qty: 10, price: 110, fee: 0 }];
    const r1 = compute({ txs: tx1, quotes: q1, fx, bench: 'X' });
    ok('TWR 2 nákupy = −1 %', r1.twr, -0.01);
    ok('hodnota = 20 × 99', r1.now.value, 1980);
    ok('vloženo = 2100', r1.now.invested, 2100);
    ok('stín ve stejném tickeru = hodnota', r1.now.shadow, 1980);
    ok('XIRR 2 nákupy ≈ −7,68 % (ověřeno dosazením)', r1.xirr, -0.0768, 1e-4);
    ok('XIRR stínu = XIRR portfolia', r1.shadowXirr, r1.xirr ?? NaN);
    // 2) XIRR: −1000 a za 365 dní +1100 → 10 % p.a.
    ok('XIRR jednoduchý', xirr([{ d: '2023-01-01', v: -1000 }, { d: '2024-01-01', v: 1100 }]), 0.1, 1e-6);
    // 3) prodej: 10 @100, den 2 cena 120 prodej 5, den 3 cena 60 → TWR = 1,2·0,5 − 1 = −40 %
    const q3 = { Y: { t: ['2024-01-02', '2024-01-03', '2024-01-04'], c: [100, 120, 60], a: [100, 120, 60], cur: 'CZK' } };
    const r3 = compute({ txs: [{ date: '2024-01-02', symbol: 'Y', type: 'BUY', qty: 10, price: 100 }, { date: '2024-01-03', symbol: 'Y', type: 'SELL', qty: 5, price: 120 }], quotes: q3, fx, bench: null });
    ok('TWR s prodejem = −40 %', r3.twr, -0.4);
    ok('vloženo po prodeji = 400', r3.now.invested, 400);
    // 4) USD akcie: 10 @100 USD při 20 Kč, dnes 110 USD při 22 Kč → trh +10 %, kurz +10 %, celkem +21 %; Kč: 2000 + 2200 = 4200
    const q4 = { U: { t: ['2024-01-02', '2025-01-02'], c: [100, 110], a: [100, 110], cur: 'USD' } };
    const fx4 = { t: ['2024-01-02', '2025-01-02'], USD: [20, 22] };
    const tx4 = [{ date: '2024-01-02', symbol: 'U', type: 'BUY', qty: 10, price: 100, currency: 'USD' }];
    const d4 = decompose({ txs: tx4, quotes: q4, fx: fx4 });
    ok('rozklad: trh +10 %', d4.total.rLoc, 0.10); ok('rozklad: kurz +10 %', d4.total.rFx, 0.10); ok('rozklad: celkem +21 %', d4.total.rTot, 0.21);
    ok('rozklad: efekt trhu 2000 Kč', d4.total.market, 2000); ok('rozklad: efekt kurzu 2200 Kč', d4.total.fxEff, 2200);
    const r4 = compute({ txs: tx4, quotes: q4, fx: fx4, bench: 'U' });
    ok('TWR v Kč = rozklad celkem', r4.twr, 0.21); ok('rok 2025 = +21 %', r4.years.find(y => y.year === 2025)?.twr, 0.21);
    // 5) GBp: 1 ks za 5000 p, GBP = 30 Kč → 1500 Kč
    const r5 = compute({ txs: [{ date: '2024-01-02', symbol: 'G', type: 'BUY', qty: 1, price: 5000 }], quotes: { G: { t: ['2024-01-02'], c: [5000], a: [5000], cur: 'GBp' } }, fx: { t: ['2024-01-01'], GBP: [30] } });
    ok('GBp = GBP/100', r5.now.value, 1500);
    // 6) dividenda: zůstává v TWR (10 @100, cena beze změny, DIV 50 Kč → +5 %)
    const r6 = compute({ txs: [{ date: '2024-01-02', symbol: 'X', type: 'BUY', qty: 10, price: 100 }, { date: '2024-01-03', symbol: 'X', type: 'DIV', qty: 1, price: 50 }],
      quotes: { X: { t: ['2024-01-02', '2024-01-03'], c: [100, 100], a: [100, 100], cur: 'CZK' } }, fx });
    ok('TWR s dividendou = +5 %', r6.twr, 0.05);
    const pass = res.every(r => r.pass);
    return { pass, failed: res.filter(r => !r.pass), n: res.length, results: res };
  }

  INV.perf = { fxLookup, align, alignFx, xirr, annualize, compute, decompose, selfTest };

  // ---------- UI ----------
  const css = `.x-perf .ch{height:320px;margin:.5rem 0}.x-perf .lg{display:flex;gap:1rem;flex-wrap:wrap;font-size:.85em}
  .x-perf .lg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:4px}.x-perf td.sum{font-weight:600}
  .x-perf select{max-width:14rem}`;
  const COL = { val: null, inv: '#94a3b8', sh: '#f59e0b' };
  const CURNAME = { USD: 'dolar', EUR: 'euro', GBP: 'libra', GBp: 'libra', CHF: 'frank', CZK: 'koruna' };

  INV.addPortfolioSection(async ({ txs, S }) => {
    const U = INV.util;
    if (!txs?.length) return '';
    if (!document.getElementById('x-perf-css')) { const st = document.createElement('style'); st.id = 'x-perf-css'; st.textContent = css; document.head.appendChild(st); }
    const opts = [...new Set([S.benchmark || 'VWCE.DE', ...S.tickers.map(t => t.symbol)])];
    let bench = localStorage.getItem(LSB); if (!opts.includes(bench)) bench = opts[0];
    return {
      html: `<div class="x-perf"><h2>Výkonnost</h2>
        <div class="toolbar">Benchmark (stínové portfolio): <select id="xp-b">${opts.map(o => `<option${o === bench ? ' selected' : ''}>${U.esc(o)}</option>`).join('')}</select></div>
        <div id="xp-body"><p class="muted small">Počítám…</p></div></div>`,
      async mount(el) {
        const fx = await U.getJSON('data/fx.json');
        const curOf = Object.fromEntries(S.tickers.map(t => [t.symbol, t.currency]));
        const load = async s => { try { const d = await U.getJSON(`data/t/${U.safe(s)}.json`); return [s, { t: d.ohlcv.t, c: d.ohlcv.c, a: d.ohlcv.a, cur: d.currency || curOf[s] }]; } catch { return [s, null]; } };
        const quotes = Object.fromEntries((await Promise.all([...new Set(txs.map(t => t.symbol))].map(load))).filter(x => x[1]));
        const dec = decompose({ txs, quotes, fx, curOf });
        let chart = null;
        const draw = async () => {
          if (!quotes[bench]) { const [, q] = await load(bench); if (q) quotes[bench] = q; }
          const t0 = performance.now();
          const R = compute({ txs, quotes, fx, bench, curOf });
          const ms = performance.now() - t0;
          if (!R) { el.querySelector('#xp-body').innerHTML = '<p class="muted">Žádné transakce.</p>'; return; }
          el.querySelector('#xp-body').innerHTML = body(R, U, ms);
          drawChart(el.querySelector('.ch'), R, U).then(c => { if (chart) try { chart.remove(); } catch { } chart = c; });
        };
        const body = (R, U, ms) => {
          const N = R.now, f = (v, d = 1) => U.pct(v, d), c = U.cls;
          const split = r => `${f(r.rLoc)} ${r.cur === 'CZK' ? 'trh' : 'akcie'}${r.cur === 'CZK' ? '' : `, ${f(r.rFx)} ${CURNAME[r.cur] || r.cur}`}`;
          return `${R.warn.length ? `<div class="banner warn small">${R.warn.map(U.esc).join('<br>')}</div>` : ''}
          <div class="cards">
            <div class="card"><div class="k">Hodnota (poslední close)</div><div class="v">${U.czk(N.value)}</div><div class="small muted">vloženo netto ${U.czk(N.invested)}</div></div>
            <div class="card"><div class="k">TWR celkem</div><div class="v ${c(R.twr)}">${f(R.twr)}</div><div class="small muted">${R.twrPa != null ? `${f(R.twrPa)} p.a.` : 'p.a. až po 1 roce'}</div></div>
            <div class="card"><div class="k">XIRR</div><div class="v ${c(R.xirr)}">${f(R.xirr)}</div><div class="small muted">peněžně vážený, p.a.</div></div>
            ${N.shadow != null ? `<div class="card"><div class="k">Stínové ${U.esc(bench)}</div><div class="v">${U.czk(N.shadow)}</div><div class="small ${c(R.shadowXirr)}">XIRR ${f(R.shadowXirr)}</div></div>
            <div class="card"><div class="k">Ty vs. ${U.esc(bench)}</div><div class="v ${c(N.diff)}">${U.czk(N.diff)}</div><div class="small ${c(R.xirr - R.shadowXirr)}">${R.xirr != null && R.shadowXirr != null ? (R.xirr - R.shadowXirr >= 0 ? '+' : '') + U.fmt((R.xirr - R.shadowXirr) * 100, 1) + ' p.b. XIRR' : ''}</div></div>` : ''}
          </div>
          <div class="ch money" title="v režimu 👁 rozmazané"></div>
          <div class="lg"><span><i style="background:var(--acc)"></i>Hodnota portfolia</span><span><i style="background:${COL.inv}"></i>Vloženo netto (nákupy − prodeje)</span>${N.shadow != null ? `<span><i style="background:${COL.sh}"></i>Stínové portfolio ${U.esc(bench)}</span>` : ''}</div>
          <p class="small muted"><b>TWR</b> měří jen výkon investic (eliminuje vliv toho, kdy a kolik jsi vložil – srovnatelné s fondy a indexy), <b>XIRR</b> je tvůj skutečný roční výnos včetně načasování vkladů.
          <b>Stínové portfolio</b> = stejné částky v Kč ve stejné dny (nákupy i prodeje) do ${U.esc(bench)}; dividendy benchmarku jsou reinvestované (adj. close), tvoje přijaté dividendy (DIV) jsou vyplacené – proto „Ty vs.“ = hodnota + přijaté dividendy (${U.czk(N.divs)}) − stín.
          XIRR obou zahrnuje dividendy, takže je srovnatelné přímo. Poplatky benchmark neplatí (jsou v nakoupené částce).</p>
          <h3>Výnos: trh vs. měna <span class="small muted">otevřené pozice, FIFO, bez poplatků</span></h3>
          ${dec.rows.length ? `<div class="scroll"><table class="grid"><thead><tr><th>Ticker</th><th>Nákup (Kč)</th><th>Hodnota</th><th>Trh (lok.)</th><th>Kurz CZK</th><th>Celkem v Kč</th><th class="hide-m">Efekt trhu</th><th class="hide-m">Efekt kurzu</th><th class="hide-m">Shrnutí</th></tr></thead><tbody>
            ${[...dec.rows, dec.total].map(r => `<tr><td class="${r === dec.total ? 'sum' : ''}">${U.esc(r.symbol)} <span class="small muted">${r === dec.total ? '' : U.esc(r.cur)}</span></td>
              <td class="num">${U.czk(r.cost)}</td><td class="num">${U.czk(r.value)}</td>${U.pctTd(r.rLoc)}${U.pctTd(r.cur === 'CZK' ? null : r.rFx)}${U.pctTd(r.rTot)}
              <td class="num hide-m ${c(r.market)}">${U.czk(r.market)}</td><td class="num hide-m ${c(r.fxEff)}">${U.czk(r.fxEff)}</td><td class="hide-m small">${r === dec.total ? `${f(r.rLoc)} trh, ${f(r.rFx)} měny` : split(r)}</td></tr>`).join('')}
          </tbody></table></div>
          <p class="small muted">Trh = změna ceny v měně titulu (nákupní cena vs. poslední close), kurz = změna CZK kurzu od nákupu (kurz z transakce, jinak ČNB ke dni). Celkem = (1 + trh)·(1 + kurz) − 1; efekty v Kč se sčítají přesně na celý zisk.</p>` : '<p class="muted">Žádné otevřené pozice s cenou.</p>'}
          <h3>Výkonnost podle let (TWR, CZK)</h3>
          <table class="grid"><thead><tr><th>Rok</th><th>Portfolio</th><th>${U.esc(bench)}</th><th>Rozdíl</th></tr></thead><tbody>
            ${[...R.years].reverse().map(y => `<tr><td>${y.year}${y.partial ? ` <span class="small muted">(${U.dcz(y.from)} – ${U.dcz(y.to)})</span>` : ''}</td>${U.pctTd(y.twr)}${U.pctTd(y.bench)}<td class="num ${c(y.diff)}">${y.diff == null ? '–' : (y.diff >= 0 ? '+' : '') + U.fmt(y.diff * 100, 1) + ' p.b.'}</td></tr>`).join('')}
            <tr><td class="sum">Celkem</td>${U.pctTd(R.twr)}${U.pctTd(R.benchRet)}<td class="num ${c(R.benchRet == null ? null : R.twr - R.benchRet)}">${R.benchRet == null ? '–' : (R.twr >= R.benchRet ? '+' : '') + U.fmt((R.twr - R.benchRet) * 100, 1) + ' p.b.'}</td></tr>
          </tbody></table>
          <p class="small muted">Benchmark v Kč vč. reinvestovaných dividend, od dne první transakce. Výpočet ${U.fmt(R.dates.length, 0)} dní za ${U.fmt(ms, 0)} ms.</p>`;
        };
        el.querySelector('#xp-b').onchange = e => { bench = e.target.value; localStorage.setItem(LSB, bench); draw(); };
        await draw();
      }
    };
  }, 30);

  async function drawChart(box, R, U) {
    for (let i = 0; i < 30 && !window.LightweightCharts; i++) await new Promise(r => setTimeout(r, 100));
    if (!window.LightweightCharts || !box) return null;
    const L = LightweightCharts, v = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const chart = L.createChart(box, {
      autoSize: true, layout: { background: { type: 'solid', color: v('--bg') }, textColor: v('--fg'), attributionLogo: true },
      grid: { vertLines: { color: v('--line') }, horzLines: { color: v('--line') } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false }, localization: { locale: 'cs-CZ', priceFormatter: x => U.fmt(x, 0) + ' Kč' },
    });
    const line = (arr, o) => { const s = chart.addSeries(L.LineSeries, { lineWidth: 2, priceLineVisible: false, ...o }); s.setData(R.dates.map((t, i) => ({ time: t, value: arr[i] }))); return s; };
    line(R.invested, { color: COL.inv, lineWidth: 1, lineType: L.LineType.WithSteps, lastValueVisible: false });
    if (R.shadow) line(R.shadow, { color: COL.sh, lineWidth: 1 });
    line(R.value, { color: v('--acc') });
    chart.timeScale().fitContent();
    return chart;
  }
})();
