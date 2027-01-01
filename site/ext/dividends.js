/* Rozšíření „Dividendy“: sekce na detailu tickeru a v portfoliu (data/x_dividends.json z pipeline/x_dividends.py).
 * Soubor s daty obsahuje jen údaje o tickerech; kusy se berou z lokálního portfolia a nikam neodcházejí. */
(() => {
  const { esc, fmt, pct, cls, czk, dcz, getJSON, fxAt } = INV.util;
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
    return { start, end, picker, i0Of, i1Of };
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
  const MES = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  const NEAR = 14; // dní: upozornění na blízkou ex-date
  const css = `<style>
    .x-dividends svg text{fill:var(--muted);font-size:10px}
    .x-dividends .x-dv-per{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}
    .x-dividends .x-dv-per button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
  </style>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const days = iso => Math.round((new Date(iso) - new Date(today())) / 864e5);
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

  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);

  // ---------- sekce v portfoliu ----------
  INV.addPortfolioSection(async ({ P, txs }) => {
    const rows = await income(P, txs); if (!rows.length) return '';
    const last = months12()[11], in12 = rows.filter(x => x.pay.slice(0, 7) <= last);
    return `${css}<div class="x-dividends"><h2>Dividendy</h2>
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
    const html = `${css}<div class="x-dividends"><h2>Dividendy</h2>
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
