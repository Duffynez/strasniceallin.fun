/* Rozšíření „realret“ – reálný výnos po české inflaci, stínový spořicí účet a koncentrace portfolia.
 * Vše se počítá jen v prohlížeči (transakce nikam neodcházejí).
 * Data: data/x_czmacro.json (cpi_cz, deposit_rate_cz – generuje pipeline/x_czmacro.py), data/x_lookthrough/*.json.
 * Čisté výpočty jsou v INV.realret (bez DOM a fetch) – INV.realret.selfTest() je ověří na umělých datech.
 */
(() => {
  'use strict';
  const INV = window.INV; if (!INV) return;
  const LS_TAX = 'inv.realret.tax';
  const DAY = 864e5;

  // ---------- čisté funkce ----------
  /** Měsíční řada [["YYYY-MM", v]...] → f(date) = hodnota posledního měsíce ≤ date (před začátkem první, po konci poslední). */
  function monthly(series) {
    const s = (series || []).filter(x => Array.isArray(x) && x[1] != null && isFinite(x[1])).sort((a, b) => a[0].localeCompare(b[0]));
    if (!s.length) return null;
    const keys = s.map(x => x[0]);
    const f = date => {
      const m = String(date).slice(0, 7); let lo = 0, hi = keys.length - 1, k = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (keys[mid] <= m) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      return s[Math.max(k, 0)][1];
    };
    f.first = keys[0]; f.last = keys[keys.length - 1]; f.lastV = s[s.length - 1][1];
    return f;
  }
  const iso = d => d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

  /** XIRR (bisekce) nad [{d, v}] – toky sečtené po dnech. */
  function xirr(flows) {
    const m = new Map();
    for (const x of flows) { const k = +new Date(iso(x.d)); m.set(k, (m.get(k) || 0) + x.v); }
    const ks = [...m.keys()].sort((a, b) => a - b), v = ks.map(k => m.get(k)), y = ks.map(k => (k - ks[0]) / DAY / 365);
    if (ks.length < 2 || !v.some(x => x < 0) || !v.some(x => x > 0)) return null;
    const npv = r => { const l = Math.log1p(r); let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * Math.exp(-l * y[i]); return s; };
    let lo = -0.9999, hi = 10, flo = npv(lo); if (flo * npv(hi) > 0) return null;
    while (hi - lo > 1e-10) { const mid = (lo + hi) / 2, fm = npv(mid); if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
    return (lo + hi) / 2;
  }

  /**
   * Reálný výnos. flows = [{d:'YYYY-MM-DD', v}] (v < 0 vklad, v > 0 výběr/prodej/dividenda), value = hodnota dnes, today.
   * Každý tok se přepočte na dnešní ceny: v · CPI_poslední / CPI(měsíc toku).
   */
  function real({ flows, value, today, cpi }) {
    const C = monthly(cpi); if (!C || !flows.length) return null;
    const fl = [...flows].sort((a, b) => iso(a.d).localeCompare(iso(b.d)));
    const k = d => C.lastV / C(d);
    let depN = 0, depR = 0, outN = 0, outR = 0, pow = 0;
    for (const f of fl) { if (f.v < 0) { depN -= f.v; depR -= f.v * k(f.d); pow -= f.v / k(f.d); } else { outN += f.v; outR += f.v * k(f.d); } }
    const first = iso(fl[0].d);
    const nominal = xirr([...fl, { d: today, v: value }]);
    const realX = xirr([...fl.map(f => ({ d: f.d, v: f.v * k(f.d) })), { d: today, v: value }]);
    return {
      first, cpiFrom: C(first), cpiTo: C.lastV, cpiLast: C.last, inflation: C.lastV / C(first) - 1, beforeStart: first.slice(0, 7) < C.first,
      depN, depR, outN, outR, netN: depN - outN, netR: depR - outR, value,
      gainN: value + outN - depN, gainR: value + outR - depR,
      xirr: nominal, xirrReal: realX,
      /** kupní síla vkladů: kolik by vložené koruny, kdyby ležely v hotovosti, dnes měly hodnotu v cenách z doby vkladu (Σ vklad · CPI_vklad / CPI_dnes) */
      powerOfDeposits: pow,
      deflate: (r, from, to) => r == null ? null : (1 + r) / (C(to) / C(from)) - 1,
    };
  }

  /**
   * Stínový spořicí účet: každý vklad jde na spořák, výběry (prodeje, dividendy) se z něj berou (max. do zůstatku).
   * Úrok se počítá denně ze zůstatku podle sazby daného měsíce (p.a., ACT/365) a připisuje se na konci měsíce,
   * volitelně po srážkové dani `tax`. Na konci (today) se připíše i rozpracovaný měsíc.
   */
  function savings({ flows, today, rates, tax = 0.15 }) {
    const R = monthly(rates); if (!R || !flows.length) return null;
    const byDay = new Map();
    for (const f of flows) { const d = iso(f.d); byDay.set(d, (byDay.get(d) || 0) + f.v); }
    const days = [...byDay.keys()].sort(), end = iso(today);
    let bal = 0, acc = 0, interest = 0, taxPaid = 0, short = 0;
    const sflows = [], yearEnd = {};
    const credit = () => { const t = acc * tax; bal += acc - t; interest += acc - t; taxPaid += t; acc = 0; };
    for (let t = +new Date(days[0]); t <= +new Date(end); t += DAY) {
      const d = new Date(t).toISOString().slice(0, 10), v = byDay.get(d);
      if (v) {
        if (v < 0) { bal -= v; sflows.push({ d, v }); }
        else { const w = Math.min(v, bal); if (w < v - 1e-6) short += v - w; bal -= w; if (w > 0) sflows.push({ d, v: w }); }
      }
      acc += bal * R(d) / 100 / 365;
      const next = new Date(t + DAY).toISOString().slice(0, 10);
      if (next.slice(0, 7) !== d.slice(0, 7)) credit();
      if (next.slice(0, 4) !== d.slice(0, 4) || d === end) yearEnd[d.slice(0, 4)] = bal + acc * (1 - tax);
    }
    credit();
    return { balance: bal, interest, taxPaid, short, xirr: xirr([...sflows, { d: end, v: bal }]), sflows, yearEnd, rateLast: R.lastV, rateMonth: R.last };
  }

  /** Průměry za kalendářní roky: inflace (prosinec/prosinec, u posledního roku od prosince předchozího) a průměrná sazba. */
  function yearly(cpi, rates, from) {
    const C = monthly(cpi), Rr = (rates || []).filter(x => x[1] != null), out = {};
    if (C) for (let y = +from.slice(0, 4); y <= +C.last.slice(0, 4); y++) {
      const a = C(`${y - 1}-12`), b = C(`${y}-12`);
      if (`${y - 1}-12` >= C.first) out[y] = { y, infl: b / a - 1, partial: C.last < `${y}-12` ? C.last : null };
    }
    for (const [m, r] of Rr) {
      const y = +m.slice(0, 4); if (y < +from.slice(0, 4)) continue;
      const o = out[y] ??= { y }; o.rs = (o.rs || 0) + r; o.rn = (o.rn || 0) + 1;
    }
    return Object.values(out).map(o => ({ ...o, rate: o.rn ? o.rs / o.rn : null })).sort((a, b) => a.y - b.y);
  }

  /**
   * Koncentrace přes ETF (look-through). positions = {SYM: Kč}, funds = {SYM: {holdings:[{k,name,weight %}]}},
   * stocks = {SYM: {k, name}}. Firmy mimo top N pozic fondu (zbytek fondu) se berou jako dokonale rozptýlené (do HHI nepřispívají);
   * pozice bez dat (krypto, ETF bez složení) se počítá jako jedna položka.
   */
  function concentration(positions, funds = {}, stocks = {}) {
    const ent = Object.entries(positions).filter(([, v]) => v > 0), total = ent.reduce((s, [, v]) => s + v, 0);
    if (!total) return null;
    const firms = new Map(); let tail = 0;
    const add = (k, name, w, via) => { const x = firms.get(k) || { k, name, w: 0, via: {} }; x.w += w; x.via[via] = (x.via[via] || 0) + w; firms.set(k, x); };
    for (const [sym, v] of ent) {
      const sh = v / total, f = funds[sym], s = stocks[sym];
      if (f?.holdings?.length) {
        let cov = 0;
        for (const h of f.holdings) { const w = sh * h.weight / 100; cov += w; add(h.k || h.isin || h.name, h.name, w, sym); }
        tail += Math.max(0, sh - cov);
      } else if (s) add(s.k, s.name, sh, 'přímo');
      else add('sym:' + sym, sym, sh, 'přímo');
    }
    const list = [...firms.values()].sort((a, b) => b.w - a.w);
    const hhi = list.reduce((s, x) => s + x.w * x.w, 0);
    const hhiPos = ent.reduce((s, [, v]) => s + (v / total) ** 2, 0);
    return {
      total, top: list.slice(0, 10), top1: list[0]?.w || 0, top10: list.slice(0, 10).reduce((s, x) => s + x.w, 0),
      hhi, effN: hhi ? 1 / hhi : null, effNPos: 1 / hhiPos, nPos: ent.length, nFirms: list.length, tail,
    };
  }

  // ---------- self-test ----------
  function selfTest() {
    const res = [], ok = (name, got, exp, tol = 1e-6) => res.push({ name, got, exp, pass: got != null && Math.abs(got - exp) <= tol });
    const cpi = [['2020-01', 100], ['2021-01', 110]];
    // 1000 Kč v lednu 2020, za rok 1210 Kč, inflace 10 % → nominálně 21 %, reálně 10 %
    const r = real({ flows: [{ d: '2020-01-01', v: -1000 }], value: 1210, today: '2020-12-31', cpi });
    ok('XIRR nominální 1000 → 1210 za 365 dní', r.xirr, 0.21, 1e-6);
    ok('XIRR reálný = 1,21/1,1 − 1', r.xirrReal, 0.1, 1e-6);
    ok('vklady v dnešních Kč', r.netR, 1100); ok('kumulativní inflace', r.inflation, 0.1);
    ok('reálný zisk', r.gainR, 110); ok('kupní síla vkladů', r.powerOfDeposits, 1000 / 1.1);
    ok('deflace TWR', r.deflate(0.21, '2020-01', '2021-01'), 0.1);
    // spořák: 1 % p.a. ⇒ 1000 Kč 2023-01-01 → 2023-12-31 (365 dní) = měsíční kapitalizace ≈ 1010,05 bez daně
    const s0 = savings({ flows: [{ d: '2023-01-01', v: -1000 }], today: '2023-12-31', rates: [['2023-01', 1.2]], tax: 0 });
    ok('spořák 1,2 % p.a. měsíčně ≈ 1012,07', s0.balance, 1012.07, 0.02);
    const s1 = savings({ flows: [{ d: '2023-01-01', v: -1000 }], today: '2023-12-31', rates: [['2023-01', 1.2]], tax: 0.15 });
    ok('úrok po 15% dani = 85 %', s1.interest / s0.interest, 0.85, 0.002);
    ok('daň + úrok = hrubý úrok', s1.interest + s1.taxPaid, s0.interest, 0.05);
    const s2 = savings({ flows: [{ d: '2023-01-01', v: -1000 }, { d: '2023-01-02', v: 400 }], today: '2023-01-03', rates: [['2023-01', 0]], tax: 0 });
    ok('výběr snižuje zůstatek', s2.balance, 600);
    // koncentrace: 50 % ETF (A 10 %, B 10 %, zbytek 80 % rozptýlený), 50 % přímo A
    const c = concentration({ E: 500, A: 500 }, { E: { holdings: [{ k: 'a', name: 'A', weight: 10 }, { k: 'b', name: 'B', weight: 10 }] } }, { A: { k: 'a', name: 'A' } });
    ok('top1 = 55 %', c.top1, 0.55); ok('top10 = 60 %', c.top10, 0.6); ok('HHI = 0,55² + 0,05²', c.hhi, 0.305); ok('efektivní počet pozic bez look-through = 2', c.effNPos, 2);
    ok('neznámý zbytek ETF = 40 %', c.tail, 0.4);
    const pass = res.every(x => x.pass);
    return { pass, failed: res.filter(x => !x.pass), n: res.length, results: res };
  }

  INV.realret = { monthly, xirr, real, savings, yearly, concentration, selfTest };

  // ---------- UI ----------
  const css = `.x-realret .cards{margin:.4rem 0}.x-realret td.num{white-space:nowrap}.x-realret label{cursor:pointer}
  .x-realret .rr-bar{height:8px;border-radius:4px;background:var(--acc);display:inline-block;vertical-align:middle;margin-right:6px}`;
  const style = () => { if (!document.getElementById('x-realret-css')) { const st = document.createElement('style'); st.id = 'x-realret-css'; st.textContent = css; document.head.appendChild(st); } };

  let macroP = null;
  const macro = () => macroP ??= INV.util.getJSON('data/x_czmacro.json').catch(() => null);

  /** Peněžní toky v Kč z transakcí – stejně jako computePortfolio v app.js. */
  async function czkFlows(txs, S) {
    const U = INV.util, out = [];
    for (const t of txs) {
      const cur = t.currency || S.tickers.find(x => x.symbol === t.symbol)?.currency || 'CZK';
      const rate = t.fx || await U.fxAt(cur, t.date); if (!rate) continue;
      const type = (t.type || 'BUY').toUpperCase(), fee = t.fee || 0;
      if (type === 'BUY') out.push({ d: t.date, v: -(t.qty * t.price + fee) * rate });
      else if (type === 'SELL') out.push({ d: t.date, v: (t.qty * t.price - fee) * rate });
      else if (type === 'DIV') out.push({ d: t.date, v: t.qty * t.price * rate });
    }
    return out.sort((a, b) => a.d.localeCompare(b.d));
  }

  /** TWR z rozšíření perf (pokud je načtené); ceny se berou z cache getJSON, takže se nestahují znovu. */
  async function twr(txs, S) {
    if (!INV.perf?.compute) return null;
    const U = INV.util, fx = await U.getJSON('data/fx.json');
    const curOf = Object.fromEntries(S.tickers.map(t => [t.symbol, t.currency]));
    const quotes = {};
    await Promise.all([...new Set(txs.map(t => t.symbol))].map(async s => {
      try { const d = await U.getJSON(`data/t/${U.safe(s)}.json`); quotes[s] = { t: d.ohlcv.t, c: d.ohlcv.c, a: d.ohlcv.a, cur: d.currency || curOf[s] }; } catch { }
    }));
    const R = INV.perf.compute({ txs, quotes, fx, bench: null, curOf });
    return R ? { twr: R.twr, from: R.dates[0], to: R.end, days: R.days } : null;
  }

  // (a) + (b) reálný výnos a spořák
  INV.addPortfolioSection(async ({ P, txs, S }) => {
    if (!txs?.length || !P) return '';
    const M = await macro(); if (!M?.cpi_cz?.length) return '';
    const U = INV.util; style();
    const today = new Date().toISOString().slice(0, 10);
    const flows = await czkFlows(txs, S); if (!flows.length) return '';
    const R = real({ flows, value: P.total, today, cpi: M.cpi_cz }); if (!R) return '';
    const Y = yearly(M.cpi_cz, M.deposit_rate_cz, R.first);
    const hasRates = !!monthly(M.deposit_rate_cz);
    const src = M.sample ? '<b>ukázková data</b>' : U.esc(M.src || 'ČSÚ (CPI), ČNB ARAD (sazby vkladů)');
    let tax = localStorage.getItem(LS_TAX) !== '0';
    const f = (v, d = 1) => U.pct(v, d), c = U.cls, pb = (a, b) => a == null || b == null ? '' : `${a - b >= 0 ? '+' : ''}${U.fmt((a - b) * 100, 1)} p.b.`;
    const ym = s => s ? `${+s.slice(5, 7)}/${s.slice(0, 4)}` : '–';

    const html = `<div class="x-realret"><h2>Reálný výnos po inflaci <span class="small muted">CZK, česká inflace (CPI) · počítá se jen v tomto prohlížeči</span></h2>
      ${R.beforeStart ? `<div class="banner warn small">Index cen začíná až ${ym(M.cpi_cz[0][0])} – starší vklady počítám s prvním známým indexem.</div>` : ''}
      <div class="cards">
        <div class="card"><div class="k">XIRR nominálně</div><div class="v ${c(R.xirr)}">${f(R.xirr)}</div><div class="small muted">p.a., v Kč</div></div>
        <div class="card"><div class="k">XIRR reálně</div><div class="v ${c(R.xirrReal)}">${f(R.xirrReal)}</div><div class="small muted">p.a., po inflaci</div></div>
        <div class="card rr-twr"><div class="k">TWR nominálně / reálně</div><div class="v small muted">počítám…</div></div>
        <div class="card"><div class="k">Inflace od 1. vkladu</div><div class="v">${f(R.inflation)}</div><div class="small muted">${U.dcz(R.first)} – ${ym(R.cpiLast)}</div></div>
      </div>
      <div class="cards">
        <div class="card"><div class="k">Vloženo netto</div><div class="v">${U.czk(R.netN)}</div><div class="small muted">nákupy − prodeje − dividendy</div></div>
        <div class="card"><div class="k">Totéž v dnešních cenách</div><div class="v">${U.czk(R.netR)}</div><div class="small muted">tolik musí portfolio mít, aby udrželo kupní sílu</div></div>
        <div class="card"><div class="k">Hodnota dnes</div><div class="v">${U.czk(P.total)}</div><div class="small ${c(P.total - R.netR)}">${U.czk(P.total - R.netR)} nad kupní silou vkladů</div></div>
        <div class="card"><div class="k">Vklady v hotovosti by dnes měly kupní sílu</div><div class="v">${U.czk(R.powerOfDeposits)}</div><div class="small muted">ze ${U.czk(R.depN)} vložených (v cenách doby vkladu)</div></div>
      </div>
      <p class="small muted">Reálný XIRR přepočítá každý vklad i výběr na dnešní ceny podle indexu spotřebitelských cen. Poslední známý index je za ${ym(R.cpiLast)} – inflace za další měsíce zatím není započtená.
      Reálný zisk (hodnota + výběry v dnešních cenách − vklady v dnešních cenách): <span class="${c(R.gainR)}">${U.czk(R.gainR)}</span> (nominálně <span class="${c(R.gainN)}">${U.czk(R.gainN)}</span>).</p>
      ${hasRates ? `<h3>Kolik by to dalo na spořáku</h3>
      <p class="toolbar small"><label><input type="checkbox" id="rr-tax"${tax ? ' checked' : ''}> odečíst 15% srážkovou daň z úroků</label></p>
      <div class="rr-sav"></div>` : ''}
      ${Y.length ? `<h3>Inflace a úroky po letech</h3><div class="scroll"><table class="grid small"><thead><tr><th>Rok</th><th>Inflace</th>${hasRates ? '<th>Ø sazba vkladů</th><th>Reálná sazba</th><th>Spořák ke konci roku</th>' : ''}</tr></thead><tbody class="rr-years"></tbody></table></div>` : ''}
      <p class="small muted">Zdroj: ${src}${M.generated ? `, aktualizováno ${U.dcz(M.generated)}` : ''}. Jen informace, ne investiční doporučení.</p></div>`;

    return {
      html, async mount(el) {
        const years = sv => Y.map(y => `<tr><td>${y.y}${y.partial ? ` <span class="muted">(do ${ym(y.partial)})</span>` : ''}</td><td class="num">${U.pct(y.infl ?? null)}</td>
          ${hasRates ? `<td class="num">${y.rate == null ? '–' : U.fmt(y.rate, 2) + ' %'}</td>${U.pctTd(y.rate != null && y.infl != null ? (1 + y.rate * (tax ? 0.85 : 1) / 100) / (1 + y.infl) - 1 : null)}<td class="num">${U.czk(sv?.yearEnd[y.y])}</td>` : ''}</tr>`).join('');
        const draw = () => {
          let sv = null;
          if (hasRates) {
            sv = savings({ flows, today, rates: M.deposit_rate_cz, tax: tax ? 0.15 : 0 });
            const diff = P.total - sv.balance, svReal = real({ flows: sv.sflows, value: sv.balance, today, cpi: M.cpi_cz })?.xirrReal ?? null;
            el.querySelector('.rr-sav').innerHTML = `<div class="cards">
              <div class="card"><div class="k">Na spořáku by teď bylo</div><div class="v">${U.czk(sv.balance)}</div><div class="small muted">z toho úroky ${U.czk(sv.interest)}${tax ? `, daň ${U.czk(sv.taxPaid)}` : ''}</div></div>
              <div class="card"><div class="k">Portfolio</div><div class="v">${U.czk(P.total)}</div><div class="small muted">poslední ceny</div></div>
              <div class="card"><div class="k">Portfolio − spořák</div><div class="v ${c(diff)}">${U.czk(diff)}</div><div class="small ${c(R.xirr - sv.xirr)}">${pb(R.xirr, sv.xirr)} XIRR</div></div>
              <div class="card"><div class="k">Výnos spořáku</div><div class="v ${c(sv.xirr)}">${f(sv.xirr, 2)}</div><div class="small ${c(svReal)}">reálně ${f(svReal, 2)} p.a.</div></div>
            </div>
            <p class="small muted">Stín: každý nákup jde ve stejný den jako vklad na účet s průměrnou sazbou vkladů domácností za daný měsíc (úrok denně, připisuje se měsíčně),
            prodeje a dividendy se z účtu vybírají${sv.short > 1 ? ` (${U.czk(sv.short)} výběrů nešlo pokrýt – spořák by byl prázdný)` : ''}. Poslední sazba ${U.fmt(sv.rateLast, 2)} % (${ym(sv.rateMonth)}).
            Průměrná sazba zahrnuje i běžné účty; akční spořicí účty dávaly víc.</p>`;
          }
          const tb = el.querySelector('.rr-years'); if (tb) tb.innerHTML = years(sv);
        };
        draw();
        const cb = el.querySelector('#rr-tax'); if (cb) cb.onchange = () => { tax = cb.checked; localStorage.setItem(LS_TAX, tax ? '1' : '0'); draw(); };
        // TWR (z perf) – pomalejší, doplní se dodatečně
        const box = el.querySelector('.rr-twr');
        try {
          const T = await twr(txs, S);
          if (!T) { box.remove(); return; }
          const tr = R.deflate(T.twr, T.from, R.cpiLast), ann = r => r == null || T.days < 365 ? null : Math.pow(1 + r, 365 / T.days) - 1;
          box.innerHTML = `<div class="k">TWR nominálně / reálně</div><div class="v"><span class="${c(T.twr)}">${f(T.twr)}</span> / <span class="${c(tr)}">${f(tr)}</span></div>
            <div class="small muted">${T.days >= 365 ? `p.a. ${f(ann(T.twr))} / ${f(ann(tr))}` : 'celkem; p.a. až po 1 roce'}</div>`;
        } catch (e) { console.error('realret TWR:', e); box.remove(); }
      }
    };
  }, 35);

  // (c) koncentrace
  INV.addPortfolioSection(async ({ P }) => {
    const U = INV.util;
    const positions = {};
    for (const p of P?.pos || []) if (p.qty > 1e-9 && p.value > 0) positions[p.symbol] = (positions[p.symbol] || 0) + p.value;
    if (!Object.keys(positions).length) return '';
    const idx = await U.getJSON('data/x_lookthrough/_index.json').catch(() => null);
    const funds = {};
    if (idx) await Promise.all(Object.keys(positions).filter(s => idx.funds?.[s]).map(async s => {
      const f = await U.getJSON('data/x_lookthrough/' + (idx.funds[s].file || U.safe(s) + '.json')).catch(() => null); if (f) funds[s] = f;
    }));
    const C = concentration(positions, funds, idx?.stocks || {}); if (!C) return '';
    style();
    const noData = Object.keys(positions).filter(s => !funds[s] && !idx?.stocks?.[s]);
    const max = C.top[0]?.w || 1;
    return `<div class="x-realret"><h2>Koncentrace <span class="small muted">napříč portfoliem vč. obsahu ETF</span></h2>
      <div class="cards">
        <div class="card"><div class="k">Největší firma</div><div class="v">${U.pct(C.top1, 1, false)}</div><div class="small muted">${U.esc(C.top[0]?.name || '')}</div></div>
        <div class="card"><div class="k">Top 10 firem</div><div class="v">${U.pct(C.top10, 1, false)}</div><div class="small muted">${U.czk(C.top10 * C.total)}</div></div>
        <div class="card"><div class="k">Efektivní počet firem</div><div class="v">${C.effN == null ? '–' : U.fmt(C.effN, C.effN < 20 ? 1 : 0)}</div><div class="small muted">1 / Herfindahl, vč. obsahu ETF</div></div>
        <div class="card"><div class="k">Efektivní počet pozic</div><div class="v">${U.fmt(C.effNPos, 1)}</div><div class="small muted">bez rozpadu ETF, pozic: ${C.nPos}</div></div>
      </div>
      <div class="scroll"><table class="grid small"><thead><tr><th>#</th><th>Firma</th><th>Podíl</th><th class="hide-m">Kč</th><th class="hide-m">Odkud</th></tr></thead><tbody>
      ${C.top.map((x, i) => `<tr><td>${i + 1}</td><td>${U.esc(x.name)}</td><td class="num"><span class="rr-bar" style="width:${Math.round(60 * x.w / max)}px"></span>${U.pct(x.w, 2, false)}</td>
        <td class="num hide-m">${U.czk(x.w * C.total)}</td><td class="small muted hide-m">${Object.entries(x.via).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${U.esc(k)} ${U.pct(v, 2, false)}`).join(', ')}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="small muted">Efektivní počet = 1 / Σ podíl² (Herfindahlův index): kolik stejně velkých pozic by mělo stejnou koncentraci. Pozice fondů mimo jejich zveřejněné top pozice (${U.pct(C.tail, 1, false)} portfolia) se berou jako dokonale rozptýlené,
      takže skutečný efektivní počet je o něco nižší.${noData.length ? ` Bez rozpadu (počítáno jako jedna položka): ${U.esc(noData.join(', '))}.` : ''} Zdroj složení: správci ETF (viz Co skutečně držím).</p></div>`;
  }, 45);
})();
