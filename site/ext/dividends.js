/* Rozšíření „Dividendy“: kalendář a odhad příjmu v Kč (data/x_dividends.json z pipeline/x_dividends.py).
 * Soubor s daty obsahuje jen údaje o tickerech; kusy se berou z lokálního portfolia a nikam neodcházejí. */
(() => {
  const { esc, fmt, pct, cls, pctTd, czk, dcz, getJSON, fxAt, computePortfolio, loadTx } = INV.util;
  const U = () => INV.util;
  // ---------- výběr období (INV.util.periodPicker; bez něj původní tlačítka) ----------
  const PER = (() => {
    const iso = d => d.toISOString().slice(0, 10);
    /** ISO datum začátku období (null = od začátku dat); `last` = poslední datum dat */
    const start = (r, last) => {
      if (!r || r.key === 'Max') return null;
      if (r.key === 'custom') return r.from || null;
      const d = new Date((last || iso(new Date())).slice(0, 10) + 'T00:00:00Z');
      if (r.key === 'YTD') return `${d.getUTCFullYear() - 1}-12-31`;
      const m = /^(\d+)([MR])$/.exec(r.key || '');
      if (!m) return r.from || null;
      if (m[2] === 'R') d.setUTCFullYear(d.getUTCFullYear() - +m[1]); else d.setUTCMonth(d.getUTCMonth() - +m[1]);
      return iso(d);
    };
    const end = r => (r && r.key === 'custom' && r.to) || null;
    const dcz = x => (U().dcz ? U().dcz(x) : x);
    const label = r => (r && r.key === 'custom' ? `${r.from ? dcz(r.from) : 'od začátku'} – ${r.to ? dcz(r.to) : 'dnes'}` : (r && r.key) || '');
    const picker = (el, o) => {
      const P = U().periodPicker;
      if (typeof P === 'function') { try { return P(el, o); } catch (e) { console.error(e); } }
      let cur = o.value;
      const paint = () => { el.innerHTML = o.presets.map(k => `<button type="button" data-r="${k}"${k === cur ? ' class="on"' : ''}>${k}</button>`).join(''); };
      paint();
      el.onclick = e => { const b = e.target.closest('button[data-r]'); if (!b) return; cur = b.dataset.r; paint(); o.onChange({ key: cur, from: null, to: null }); };
      o.onChange({ key: cur, from: null, to: null });
    };
    /** index základního bodu: poslední datum <= from (jinak první bod) */
    const i0Of = (t, from) => { if (!from) return 0; let k = -1; for (let i = 0; i < t.length && t[i] <= from; i++) k = i; return Math.max(k, 0); };
    const i1Of = (t, to) => { if (!to) return t.length - 1; let k = -1; for (let i = 0; i < t.length && t[i] <= to; i++) k = i; return k; };
    return { start, end, label, picker, i0Of, i1Of };
  })();
  // roky (úplné) ve zvoleném období: [rokOd, rokDo]
  const yearSpan = (r, range) => {
    const full = (r.years || []).filter(y => !y[2]);
    const lastY = full.length ? full[full.length - 1][0] : new Date().getFullYear();
    const f = PER.start(range, `${lastY}-12-31`), t = PER.end(range);
    return [f ? +f.slice(0, 4) : -Infinity, t ? +t.slice(0, 4) : Infinity];
  };
  /** průměrný roční růst dividendy mezi prvním a posledním úplným rokem období */
  function growthSel(r, range) {
    const [y0, y1] = yearSpan(r, range);
    const ys = (r.years || []).filter(y => !y[2] && y[0] >= y0 && y[0] <= y1);
    if (ys.length < 2) return null;
    const a = ys[0], b = ys[ys.length - 1];
    if (!(a[1] > 0 && b[1] > 0)) return null;
    return { g: Math.pow(b[1] / a[1], 1 / (b[0] - a[0])) - 1, y0: a[0], y1: b[0] };
  }
  const gTd = (r, range, c = '') => {
    const x = growthSel(r, range);
    return x ? `<td class="num ${c} ${cls(x.g)}" title="průměrný roční růst ${x.y0}–${x.y1}">${pct(x.g)}</td>` : `<td class="num ${c} muted">–</td>`;
  };
  const MES = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  const NEAR = 14; // dní: upozornění na blízkou ex-date
  const css = `<style>
    .x-dividends .bars{display:grid;grid-template-columns:repeat(12,1fr);gap:4px;align-items:end;height:170px;margin:8px 0 2px}
    .x-dividends .bar{display:flex;flex-direction:column;justify-content:flex-end;height:100%;position:relative}
    .x-dividends .bar i{display:block;border-radius:3px 3px 0 0;min-height:0}
    .x-dividends .bar i.net{background:var(--acc);border-radius:0}
    .x-dividends .bar i.tax{background:color-mix(in srgb,var(--acc) 35%,transparent)}
    .x-dividends .bar b{font-size:10px;font-weight:500;text-align:center;color:var(--muted);white-space:nowrap;overflow:hidden}
    .x-dividends .mlab{display:grid;grid-template-columns:repeat(12,1fr);gap:4px;font-size:11px;color:var(--muted);text-align:center;white-space:nowrap}
    .x-dividends .near{color:var(--warn);font-weight:600}
    .x-dividends svg text{fill:var(--muted);font-size:10px}
    .x-dividends .x-dv-per{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}
    .x-dividends .x-dv-per button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
  </style>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const days = iso => Math.round((new Date(iso) - new Date(today())) / 864e5);
  const mon = ym => `${MES[+ym.slice(5, 7) - 1]} ${ym.slice(2, 4)}`;
  const sym = s => `<a href="#/t/${encodeURIComponent(s)}">${esc(s)}</a>`;
  const status = it => it.past ? '<span class="badge" title="ex-date proběhla, čeká se na výplatu">vyhlášeno</span>'
    : it.ex_k ? '<span class="badge b-up" title="termín z kalendáře Yahoo">potvrzeno</span>' : '<span class="badge" title="odhad z historie">odhad</span>';
  const taxTxt = r => r.wht == null ? '?' : pct(r.wht, r.wht * 1000 % 10 ? 3 : 0, false) + (r.cz_topup ? ` + ${pct(r.cz_topup, 0, false)} v ČR` : '');

  let D = null;
  const load = async () => D ??= await getJSON('data/x_dividends.json');

  // CZK za 1 jednotku měny: S.fx (aktuální ČNB), jinak data/fx.json; GBp = GBP/100
  async function rate(cur) {
    if (!cur || cur === 'CZK') return 1;
    const S = INV.S, pence = cur === 'GBp' || cur === 'GBX', c = pence ? 'GBP' : cur;
    if (S?.fx?.[c]) return S.fx[c] * (pence ? 0.01 : 1);
    return await fxAt(cur, today());
  }
  // kusy držené na konci dne před ex-date (nárok na dividendu)
  const qtyBefore = (txs, s, ex) => txs.filter(t => t.symbol === s && t.date < ex)
    .reduce((q, t) => q + (t.type === 'BUY' ? t.qty : t.type === 'SELL' ? -t.qty : 0), 0);

  /** Očekávané výplaty pro portfolio: [{s, ex, pay, amt, q, gross, net, netCz, it}] v Kč */
  async function income(P, txs) {
    await load();
    const out = [], t0 = today();
    for (const p of P.pos) {
      const r = D.tickers[p.symbol]; if (!r?.items?.length) continue;
      const fx = await rate(r.cur || p.currency); if (!fx) continue;
      for (const it of r.items) {
        const q = it.past ? qtyBefore(txs, p.symbol, it.ex) : p.qty;
        if (!(q > 1e-9) || it.pay < t0) continue;
        const gross = q * it.amt * fx;
        out.push({ s: p.symbol, ex: it.ex, pay: it.pay, amt: it.amt, cur: r.cur, q, gross,
          net: gross * (1 - (r.wht ?? 0)), netCz: gross * (1 - (r.wht ?? 0) - (r.cz_topup ?? 0)), it, r });
      }
    }
    return out.sort((a, b) => a.pay.localeCompare(b.pay));
  }
  const months12 = () => { const d = new Date(), a = []; for (let i = 0; i < 12; i++) { const x = new Date(d.getFullYear(), d.getMonth() + i, 1); a.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } return a; };

  function barsHtml(rows) {
    const ms = months12(), by = Object.fromEntries(ms.map(m => [m, { g: 0, n: 0 }]));
    for (const x of rows) { const b = by[x.pay.slice(0, 7)]; if (b) { b.g += x.gross; b.n += x.net; } }
    const mx = Math.max(1, ...ms.map(m => by[m].g));
    return `<div class="bars">${ms.map(m => { const b = by[m]; return `<div class="bar" title="${mon(m)}: hrubě ${fmt(b.g, 0)} Kč, po srážce ${fmt(b.n, 0)} Kč">
        <b class="money">${b.g ? fmt(b.g, 0) : ''}</b><i class="tax" style="height:${(b.g - b.n) / mx * 140}px"></i><i class="net" style="height:${b.n / mx * 140}px"></i></div>`; }).join('')}</div>
      <div class="mlab">${ms.map((m, i) => `<span>${MES[+m.slice(5, 7) - 1]}${i === 0 || m.endsWith('-01') ? `<br>${m.slice(0, 4)}` : ''}</span>`).join('')}</div>
      <div class="legend-row small"><span><i class="dot" style="background:var(--acc)"></i>čistě po srážce</span><span><i class="dot" style="background:color-mix(in srgb,var(--acc) 35%,transparent)"></i>srážková daň</span></div>`;
  }
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);

  function tickerTable(range) {
    const all = Object.entries(D.tickers), pay = all.filter(([, r]) => r.status === 'ok' || r.status === 'stopped');
    const rest = all.filter(([, r]) => !(r.status === 'ok' || r.status === 'stopped'));
    pay.sort((a, b) => (b[1].fwd_yld ?? b[1].yld ?? 0) - (a[1].fwd_yld ?? a[1].yld ?? 0));
    return `<div class="scroll"><table class="grid"><thead><tr><th>Ticker</th><th>Výnos 12M</th><th class="hide-m">Odhad 12M</th><th>Frekvence</th>
      <th class="hide-m">Výplaty</th><th>Růst 1R</th><th class="hide-m">5R p.a.</th><th title="průměrný roční růst dividendy v období zvoleném nad tabulkou (celé kalendářní roky)">Růst p.a. ${esc(PER.label(range || { key: '5R' }))}</th><th class="hide-m">Bez snížení</th><th>Další ex-date</th><th class="hide-m">Srážka</th><th class="hide-m">Jistota</th></tr></thead><tbody>
      ${pay.map(([s, r]) => { const n = r.next, d = n ? days(n.ex) : null; return `<tr>
        <td>${sym(s)}</td><td class="num">${pct(r.yld, 2, false)}</td><td class="num hide-m">${pct(r.fwd_yld, 2, false)}</td>
        <td>${esc(r.status === 'stopped' ? 'pozastaveno?' : r.freq_label)}${r.etf === 'dist' ? ' <span class="badge">ETF dist.</span>' : ''}</td>
        <td class="hide-m small">${(r.months_pay || []).map(m => MES[m - 1]).join(', ')}</td>
        ${pctTd(r.g1)}${pctTd(r.g5, 1, 'hide-m')}${gTd(r, range || { key: '5R' })}
        <td class="num hide-m">${r.streak != null ? (r.streak_from_start ? '≥ ' : '') + r.streak + ' let' : '–'}</td>
        <td class="${d != null && d <= NEAR ? 'near' : ''}">${n ? `${dcz(n.ex)} ${status(n)}<div class="small muted">${fmt(n.amt, 4)} ${esc(r.cur || '')}${d <= NEAR ? ` · za ${d} d` : ''}</div>` : '–'}</td>
        <td class="num hide-m" title="${esc(r.tax_note)}">${taxTxt(r)}</td><td class="hide-m small">${esc(r.conf || '')}</td></tr>`; }).join('')}
      </tbody></table></div>
      ${rest.length ? `<p class="small muted">Bez výplat: ${rest.map(([s, r]) => `${sym(s)} (${esc(r.freq_label)})`).join(', ')}.</p>` : ''}`;
  }
  const NOTE = `<p class="small muted">Nárok na dividendu má, kdo akcie drží na konci obchodního dne <b>před ex-date</b> – nákup v den ex-date už nárok nedává, prodej v den ex-date ho neztratí.
    Odhad = loňské termíny posunuté o rok, částka = poslední výplata (u ETF stejné období loni); termíny z kalendáře Yahoo mají přednost. Výplata ±dny podle brokera.
    Srážka u zdroje podle země emitenta (US 15 % jen s W-8BEN). Kurz ČNB dnes. Orientačně, nejde o daňové poradenství.</p>`;

  // ---------- stránka #/dividendy ----------
  INV.addView('dividendy', 'Dividendy', async app => {
    await load();
    const txs = null;   // portfolio se zatím vede mimo web
    let top = '';
    if (txs?.length) {
      const P = await computePortfolio(txs), rows = await income(P, txs);
      const ms = months12(), in12 = rows.filter(x => x.pay.slice(0, 7) <= ms[11]);
      const held = new Set(P.pos.filter(p => p.qty > 1e-9).map(p => p.symbol));
      const near = Object.entries(D.tickers).filter(([s, r]) => held.has(s) && r.next && days(r.next.ex) >= 0 && days(r.next.ex) <= NEAR);
      top = `${near.map(([s, r]) => `<div class="banner warn">⏰ ${sym(s)}: ex-date ${dcz(r.next.ex)} (za ${days(r.next.ex)} d${r.next.ex_k ? '' : ', odhad'}) – pro nárok na ${fmt(r.next.amt, 4)} ${esc(r.cur)}/akcii je musíš držet do konce dne před ex-date; neprodávej dřív.</div>`).join('')}
        <div class="cards">
          <div class="card"><div class="k">Odhad příštích 12 měsíců (hrubě)</div><div class="v">${czk(sum(in12, 'gross'))}</div><div class="small muted">${in12.length} výplat</div></div>
          <div class="card"><div class="k">Čistě po srážce u zdroje</div><div class="v">${czk(sum(in12, 'net'))}</div></div>
          <div class="card"><div class="k">Čistě po dani v ČR</div><div class="v">${czk(sum(in12, 'netCz'))}</div><div class="small muted">vč. doplatku 15 % u UK/IE</div></div>
          <div class="card"><div class="k">Nejbližší výplata</div><div class="v">${in12[0] ? czk(in12[0].net) : '–'}</div><div class="small muted">${in12[0] ? `${esc(in12[0].s)} · ${dcz(in12[0].pay)}` : ''}</div></div>
        </div>
        <h2>Kalendář příjmů <span class="small muted">podle data výplaty, Kč</span></h2>${barsHtml(in12)}
        ${in12.length ? `<details ${in12.length <= 12 ? 'open' : ''}><summary>Výplaty (${in12.length})</summary><div class="scroll"><table class="grid small"><thead><tr><th>Výplata</th><th>Ticker</th><th>Ex-date</th><th>Kusy</th><th>Na akcii</th><th>Hrubě</th><th>Čistě</th><th></th></tr></thead><tbody>
          ${in12.map(x => `<tr><td>${dcz(x.pay)}${x.it.pay_k ? '' : ' <span class="muted">~</span>'}</td><td>${sym(x.s)}</td><td class="${days(x.ex) >= 0 && days(x.ex) <= NEAR ? 'near' : ''}">${dcz(x.ex)}</td>
            <td class="num money">${fmt(x.q, x.q % 1 ? 3 : 0)}</td><td class="num">${fmt(x.amt, 4)} ${esc(x.cur || '')}</td><td class="num">${czk(x.gross)}</td><td class="num">${czk(x.net)}</td><td>${status(x.it)}</td></tr>`).join('')}
          </tbody></table></div></details>` : '<p class="muted">V portfoliu nejsou žádné dividendové tituly (akumulační ETF nevyplácejí).</p>'}`;
    } else top = '';
    app.innerHTML = `${css}<div class="x-dividends"><h1>Dividendy</h1>${top}<h2>Tickery</h2>
      <div class="x-dv-per small"><span class="muted">Růst dividendy za období:</span><span class="x-dv-slot"></span></div>
      <div class="x-dv-tbl">${tickerTable()}</div>${NOTE}
      <p class="small muted">Data k ${dcz(D.asof)}.</p></div>`;
    const slot = app.querySelector('.x-dv-slot'), tb = app.querySelector('.x-dv-tbl');
    if (slot && tb) PER.picker(slot, { presets: ['1R', '3R', '5R', 'Max'], value: '5R', key: 'inv.per.dividends',
      onChange: r => { if (r && tb.isConnected) tb.innerHTML = tickerTable(r); } });
  });

  // ---------- sekce v portfoliu ----------
  INV.addPortfolioSection(async ({ P, txs }) => {
    const rows = await income(P, txs); if (!rows.length) return '';
    const last = months12()[11], in12 = rows.filter(x => x.pay.slice(0, 7) <= last);
    return `${css}<div class="x-dividends"><h2>Dividendy <span class="small muted"><a href="#/dividendy">kalendář →</a></span></h2>
      <div class="cards"><div class="card"><div class="k">Očekávaný příjem 12M</div><div class="v">${czk(sum(in12, 'net'))}</div><div class="small muted">čistě po srážce · hrubě ${czk(sum(in12, 'gross'))}</div></div>
      ${in12.slice(0, 3).map(x => `<div class="card"><div class="k">${esc(x.s)} · ${dcz(x.pay)}${x.it.pay_k ? '' : ' (odhad)'}</div><div class="v">${czk(x.net)}</div>
        <div class="small ${days(x.ex) >= 0 && days(x.ex) <= NEAR ? 'warn' : 'muted'}">ex-date ${dcz(x.ex)}</div></div>`).join('')}</div></div>`;
  }, 40);

  // ---------- sekce na detailu tickeru ----------
  function yearsSvg(r, range) {
    let ys = (r.years || []).slice(-10), withFwd = true;
    if (range) {
      const [y0, y1] = yearSpan(r, range);
      ys = (r.years || []).filter(y => y[0] >= y0 && y[0] <= y1);
      withFwd = y1 === Infinity;
    }
    if (!ys.length) return '<p class="small muted">Ve zvoleném období nejsou žádné výplaty.</p>';
    const fwdY = r.fwd && withFwd ? [['12M', r.fwd, 2]] : [], all = [...ys, ...fwdY];
    const W = 520, H = 140, bw = W / all.length, mx = Math.max(...all.map(y => y[1])) || 1;
    return `<svg viewBox="0 0 ${W} ${H + 28}" width="100%" style="max-width:${W}px" role="img" aria-label="roční dividendy">${all.map(([y, v, part], i) => {
      const h = v / mx * H, x = i * bw + 4;
      return `<rect x="${x}" y="${H - h + 12}" width="${bw - 8}" height="${h}" rx="2" fill="var(--acc)" opacity="${part === 2 ? 0.35 : part ? 0.6 : 1}"><title>${y}: ${fmt(v, 4)} ${esc(r.cur || '')}${part === 2 ? ' (odhad 12M)' : part ? ' (neúplný rok)' : ''}</title></rect>
        <text x="${x + (bw - 8) / 2}" y="${H - h + 9}" text-anchor="middle">${fmt(v, v < 10 ? 2 : 0)}</text><text x="${x + (bw - 8) / 2}" y="${H + 25}" text-anchor="middle">${y}</text>`; }).join('')}</svg>`;
  }
  INV.addTickerSection(async d => {
    let r; try { await load(); r = D.tickers[d.symbol]; } catch { return ''; }
    if (!r || r.status === 'none') return '';
    if (r.status === 'acc') return `${css}<div class="x-dividends"><h2>Dividendy</h2><p class="small muted">Akumulační ETF – výnosy reinvestuje, nic nevyplácí (bez srážkové daně i bez daně z dividend v ČR).</p></div>`;
    const n = r.next, dn = n ? days(n.ex) : null;
    const kv = pairs => `<div class="kv">${pairs.filter(p => p[1] != null).map(([k, v]) => `<div><span>${k}</span><span class="num">${v}</span></div>`).join('')}</div>`;
    const html = `${css}<div class="x-dividends"><h2>Dividendy <span class="small muted"><a href="#/dividendy">kalendář →</a></span></h2>
      ${n && dn >= 0 && dn <= NEAR ? `<div class="banner warn">⏰ Ex-date ${dcz(n.ex)} za ${dn} d${n.ex_k ? '' : ' (odhad)'} – nárok má, kdo drží akcie do konce dne před ex-date.</div>` : ''}
      <div class="two"><div>${kv([
        ['Frekvence', esc(r.status === 'stopped' ? 'pozastaveno?' : r.freq_label) + (r.etf === 'dist' ? ' (distribuční ETF)' : '')],
        ['Měsíce ex-date', (r.months_ex || []).map(m => MES[m - 1]).join(', ') || null], ['Měsíce výplat', (r.months_pay || []).map(m => MES[m - 1]).join(', ') || null],
        ['Poslední', r.last ? `${fmt(r.last.amt, 4)} ${esc(r.cur || '')} <span class="muted small">(${dcz(r.last.ex)})</span>` : null],
        ['Za 12 měsíců', `${fmt(r.ttm, 4)} (${pct(r.yld, 2, false)})`], ['Odhad příštích 12M', `${fmt(r.fwd, 4)} (${pct(r.fwd_yld, 2, false)})`],
        ['Růst 1R', `<span class="${cls(r.g1)}">${pct(r.g1)}</span>`], ['Růst 5R p.a.', `<span class="${cls(r.g5)}">${pct(r.g5)}</span>`],
        ['Růst p.a. za zvolené období', '<span class="x-dv-gsel">–</span>'],
        ['Let bez snížení', r.streak != null ? (r.streak_from_start ? '≥ ' : '') + r.streak : null],
        ['Srážková daň', `<span title="${esc(r.tax_note)}">${taxTxt(r)}</span>`], ['Jistota odhadu', esc(r.conf || '')],
      ])}
      ${r.specials?.length ? `<p class="small muted">Mimořádné výplaty (v odhadu vynechány): ${r.specials.map(([t, v]) => `${dcz(t)} ${fmt(v, 2)}`).join(', ')}.</p>` : ''}
      <p class="small muted">${esc(r.tax_note)}. Let bez snížení a růst z celých kalendářních roků v dostupné historii („≥“ = od začátku dat).</p></div>
      <div><h3>Roční dividendy <span class="small muted">${esc(r.cur || '')} na akcii, světlý sloupec = odhad 12M</span></h3>
      <div class="x-dv-per small"><span class="muted">Období:</span><span class="x-dv-slot"></span></div><div class="x-dv-years">${yearsSvg(r)}</div>
      ${r.items?.length ? `<table class="grid small"><thead><tr><th>Ex-date</th><th>Výplata</th><th>Částka</th><th></th></tr></thead><tbody>${r.items.map(it =>
        `<tr><td>${dcz(it.ex)}</td><td>${dcz(it.pay)}${it.pay_k ? '' : ' <span class="muted">~</span>'}</td><td class="num">${fmt(it.amt, 4)} ${esc(r.cur || '')}</td><td>${status(it)}</td></tr>`).join('')}</tbody></table>` : ''}
      </div></div></div>`;
    return { html, mount: box => {
      const slot = box.querySelector('.x-dv-slot'), yb = box.querySelector('.x-dv-years'), gs = box.querySelector('.x-dv-gsel');
      if (!slot || !yb) return;
      PER.picker(slot, { presets: ['1R', '3R', '5R', 'Max'], value: 'Max', key: 'inv.per.dividends.detail', onChange: rg => {
        if (!rg) return;
        yb.innerHTML = yearsSvg(r, rg);
        const x = growthSel(r, rg);
        if (gs) { gs.className = 'x-dv-gsel ' + (x ? cls(x.g) : ''); gs.textContent = x ? `${pct(x.g)} (${x.y0}–${x.y1})` : '– (málo celých let)'; }
      } });
    } };
  }, 30);
})();
