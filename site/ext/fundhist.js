/* Rozšíření „Historie fundamentů“: 10 let tržeb, EPS, FCF a dividendy na akcii (CAGR 3/5/10 let),
 * výnos pro akcionáře (dividendy + čisté zpětné odkupy vůči tržní kapitalizaci), vývoj počtu akcií
 * a pozice známých fondů ze 13F. Data: data/x_fundhist.json (pipeline/x_fundhist.py, zdroj SEC EDGAR).
 * Jen informace, žádné doporučení. */
(() => {
  'use strict';
  const U = () => INV.util;
  const cls = v => U().cls(v);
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
  const st = document.createElement('style');
  st.textContent = `
    .x-fundhist .fh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin:8px 0}
    .x-fundhist .fh-card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
    .x-fundhist .fh-card h3{margin:0 0 2px;font-size:13px;font-weight:600}
    .x-fundhist .fh-last{font-size:15px;font-weight:600}
    .x-fundhist svg{display:block;width:100%;height:auto;overflow:visible}
    .x-fundhist svg text{fill:var(--muted);font-size:9px}
    .x-fundhist .fh-line svg text{font-size:11px}
    .x-fundhist .fh-cagr{display:flex;gap:10px;font-size:12px;margin-top:2px;flex-wrap:wrap}
    .x-fundhist .fh-cagr span b{font-weight:600}
    .x-fundhist .fh-yield{display:flex;gap:18px;flex-wrap:wrap;margin:6px 0}
    .x-fundhist .fh-yield div{min-width:120px}
    .x-fundhist .fh-yield .k{font-size:12px;color:var(--muted)}
    .x-fundhist .fh-yield .v{font-size:18px;font-weight:600}
    .x-fundhist .fh-chg{white-space:nowrap}
    .x-fundhist .fh-per{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0 2px}
    .x-fundhist .fh-per button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
    .x-fundhist .fh-cagr .fh-pc{color:var(--fg)}`;
  document.head.appendChild(st);

  let D;
  const load = async () => {
    if (D === undefined) { try { D = await U().getJSON('data/x_fundhist.json'); } catch (e) { D = null; } }
    return D;
  };

  // ---------- malý sloupcový graf (SVG) ----------
  function bars(years, vals, fmtV) {
    const { esc } = U();
    const W = 220, H = 70, n = years.length, gap = 2, bw = (W - gap * (n - 1)) / Math.max(n, 1);
    const ok = vals.filter(v => v != null);
    if (!ok.length) return '<p class="small muted">Bez dat.</p>';
    const mx = Math.max(0, ...ok), mn = Math.min(0, ...ok), span = (mx - mn) || 1;
    const y0 = H * mx / span;  // nulová osa
    const r = vals.map((v, i) => {
      const x = i * (bw + gap);
      if (v == null) return `<rect x="${x.toFixed(1)}" y="${(y0 - 1).toFixed(1)}" width="${bw.toFixed(1)}" height="1" fill="var(--line)"><title>${years[i]}: bez dat</title></rect>`;
      const h = Math.max(Math.abs(v) / span * H, 0.8), y = v >= 0 ? y0 - h : y0;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"
        fill="${v >= 0 ? 'var(--acc)' : 'var(--down)'}" opacity="${i === n - 1 ? 1 : 0.75}"><title>FY${years[i]}: ${esc(fmtV(v))}</title></rect>`;
    }).join('');
    return `<svg viewBox="0 -2 ${W} ${H + 14}" role="img"><line x1="0" x2="${W}" y1="${y0}" y2="${y0}" stroke="var(--line)"/>${r}
      <text x="0" y="${H + 11}">${years[0]}</text><text x="${W}" y="${H + 11}" text-anchor="end">${years[n - 1]}</text></svg>`;
  }

  // ---------- čárový graf počtu akcií ----------
  function line(pts) {
    const { fmt, dcz } = U();
    const W = 500, H = 80, t = pts.map(p => +new Date(p[0])), v = pts.map(p => p[1]);
    const t0 = Math.min(...t), t1 = Math.max(...t), mn = Math.min(...v), mx = Math.max(...v), sp = (mx - mn) || 1;
    const xy = pts.map((p, i) => `${((t[i] - t0) / ((t1 - t0) || 1) * W).toFixed(1)},${(H - (v[i] - mn) / sp * H).toFixed(1)}`);
    const col = v[v.length - 1] <= v[0] ? 'var(--up)' : 'var(--down)';
    return `<div class="small muted">nyní ${fmt(v[v.length - 1] / 1e6, 0)} mil. · rozpětí ${fmt(mn / 1e6, 0)}–${fmt(mx / 1e6, 0)} mil.</div>
      <svg viewBox="0 -4 ${W} ${H + 18}" role="img"><polyline points="${xy.join(' ')}" fill="none" stroke="${col}" stroke-width="2"/>
      <text x="0" y="${H + 13}">${dcz(pts[0][0])}</text><text x="${W}" y="${H + 13}" text-anchor="end">${dcz(pts[pts.length - 1][0])}</text></svg>`;
  }

  const cagrRow = c => c ? `<div class="fh-cagr">${['3', '5', '10'].map(n =>
    `<span title="průměrný roční růst za ${n} let">${n}R: <b class="${U().cls(c[n])}">${U().pct(c[n], 1)}</b></span>`).join('')}</div>` : '';

  // výběr let podle období (konec fiskálního roku v rozsahu); vrací indexy do t.years
  function yearIdx(t, range) {
    const fe = t.fy_end || t.years.map(y => `${y}-12-31`);
    const from = PER.start(range, fe[fe.length - 1]), to = PER.end(range);
    const ix = fe.map((d, i) => i).filter(i => (!from || fe[i] >= from) && (!to || fe[i] <= to));
    return ix.length ? ix : null;
  }
  // průměrný roční růst mezi první a poslední kladnou hodnotou výběru
  function cagrSel(years, vals) {
    const ok = vals.map((v, i) => [years[i], v]).filter(([, v]) => v != null);
    if (ok.length < 2) return null;
    const [y0, v0] = ok[0], [y1, v1] = ok[ok.length - 1];
    if (!(v0 > 0 && v1 > 0) || y1 <= y0) return null;
    return { g: Math.pow(v1 / v0, 1 / (y1 - y0)) - 1, y0, y1 };
  }

  function histCards(t, range) {
    const { fmt, big } = U();
    const ix = range ? yearIdx(t, range) : t.years.map((y, i) => i);
    if (!ix) return '<p class="small muted">Ve zvoleném období nejsou žádné fiskální roky.</p>';
    const ys = ix.map(i => t.years[i]);
    const usd = v => '$' + big(v), ps = v => '$' + fmt(v, 2);
    const items = [['Tržby', 'revenue', usd], ['EPS (zředěný)', 'eps', ps], ['Free cash flow', 'fcf', usd],
      ['Dividenda na akcii' + (t.dps_est ? '*' : ''), 'dps', ps]];
    const has = k => (t.s[k] || []).some(v => v != null);
    const cards = items.filter(([, k]) => has(k)).map(([lab, k, f]) => {
      const vals = ix.map(i => t.s[k][i]), last = [...vals].reverse().find(v => v != null);
      const c = cagrSel(ys, vals);
      const sel = range && c ? `<div class="fh-cagr"><span class="fh-pc" title="průměrný roční růst FY${c.y0}–FY${c.y1} (zvolené období)">FY${c.y0}–${c.y1}: <b class="${cls(c.g)}">${U().pct(c.g, 1)}/rok</b></span></div>` : '';
      return `<div class="fh-card"><h3>${lab}</h3><div class="fh-last">${last != null ? `${f(last)} <span class="small muted">FY${ys[vals.lastIndexOf(last)]}</span>` : '<span class="small muted">bez dat v období</span>'}</div>
        ${bars(ys, vals, f)}${sel}${cagrRow(t.cagr?.[k])}</div>`;
    });
    return cards.join('');
  }

  function histHtml(t) {
    const has = k => (t.s[k] || []).some(v => v != null);
    if (!['revenue', 'eps', 'fcf', 'dps'].some(has)) return '';
    return `<h2>Historie fundamentů <span class="small muted">fiskální roky · SEC EDGAR (10-K)</span></h2>
      <div class="fh-per small"><span class="muted">Období:</span><span class="fh-per-slot"></span></div>
      <div class="fh-grid">${histCards(t, null)}</div>
      <p class="small muted">FCF = provozní cash flow − investice do majetku (capex). Hodnoty na akcii jsou přepočtené na dnešní počet akcií po splitech.
      CAGR = průměrný roční růst (jen když jsou obě krajní hodnoty kladné).${t.dps_est ? ' * Kde firma DPS nevykazuje, je odhad = vyplacené dividendy / zředěný počet akcií.' : ''}</p>`;
  }

  function yieldHtml(t) {
    const { pct, big, cls } = U();
    const y = t.yield || {}, sc = t.shares_cagr || {};
    const shares = t.shares?.length >= 2 ? t.shares : null;
    if (y.total == null && !shares) return '';
    const tile = (k, v, sub, c = '') => `<div><div class="k">${k}</div><div class="v ${c}">${v}</div>${sub ? `<div class="small muted">${sub}</div>` : ''}</div>`;
    return `<h2>Výnos pro akcionáře <span class="small muted">TTM${t.ttm_end ? ' do ' + U().dcz(t.ttm_end) : ''} · SEC EDGAR</span></h2>
      ${y.total != null ? `<div class="fh-yield">
        ${tile('Dividendy', pct(y.div_yield, 2, false), y.div != null ? '$' + big(y.div) : '')}
        ${tile('Čisté zpětné odkupy', pct(y.bb_yield, 2, false), y.net_buyback != null ? `$${big(y.net_buyback)} (odkupy $${big(y.buyback)} − emise $${big(y.issuance)})` : '', cls(y.bb_yield) === 'down' ? 'down' : '')}
        ${tile('Shareholder yield', pct(y.total, 2, false), y.mcap ? 'z tržní kapitalizace $' + big(y.mcap) : '', cls(y.total))}
      </div>` : ''}
      ${shares ? `<div class="fh-card fh-line" style="max-width:520px"><h3>Počet akcií v oběhu</h3><div class="fh-shares">${line(shares)}</div>
        <div class="fh-cagr">${[['1', '1 rok'], ['5', '5 let'], ['10', '10 let']].filter(([k]) => sc[k] != null).map(([k, l]) =>
          `<span title="průměrná roční změna počtu akcií za ${l}">${l}: <b class="${cls(-sc[k])}">${pct(sc[k], 1)}/rok</b></span>`).join('')}</div></div>` : ''}
      <p class="small muted">Klesající počet akcií = každá akcie vlastní větší kus firmy (odkupy); rostoucí = ředění (např. akciové odměny).
      Čisté odkupy = výdaje na zpětný odkup − příjmy z vydání akcií. Ke kapitalizaci podle poslední ceny.</p>`;
  }

  const CHG = {
    new: ['nová pozice', 'up'], sold: ['prodáno vše', 'down'], up: ['navýšeno', 'up'], down: ['sníženo', 'down'], same: ['beze změny', 'muted'],
  };
  function fundsHtml(t) {
    const { esc, fmt, pct, big, dcz } = U();
    const f = t.funds || [];
    const per = (D.funds || []).map(x => x.period).filter(Boolean).sort().pop();
    const names = (D.funds || []).map(x => esc(x.name)).join(', ');
    if (!f.length) return names ? `<h2>Známé fondy (13F)</h2><p class="small muted">Žádný ze sledovaných fondů (${names}) tuto akcii ve 13F${per ? ` k ${dcz(per)}` : ''} nevykázal.</p>` : '';
    const rows = f.sort((a, b) => (b.value || 0) - (a.value || 0)).map(x => {
      const [lab, c] = x.chg ? CHG[x.chg] : ['–', 'muted'];
      const det = (x.chg === 'up' || x.chg === 'down') && x.chg_pct != null ? ` ${pct(x.chg_pct, 0)}` : '';
      return `<tr><td>${x.url ? `<a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.fund)}</a>` : esc(x.fund)}</td>
        <td class="num">${x.shares ? fmt(x.shares, 0) : '0'}</td><td class="num hide-m">${x.value ? '$' + big(x.value) : '–'}</td>
        <td class="num hide-m">${x.weight != null && x.shares ? pct(x.weight, 1, false) : '–'}</td>
        <td class="fh-chg ${c}">${lab}${det}</td><td class="small muted hide-m">${dcz(x.period)}</td></tr>`;
    }).join('');
    return `<h2>Známé fondy (13F) <span class="small muted">SEC EDGAR · zpoždění až 45 dní po konci čtvrtletí</span></h2>
      <div class="scroll"><table class="grid small"><thead><tr><th>Fond</th><th>Kusů</th><th class="hide-m">Hodnota</th><th class="hide-m">Váha ve fondu</th><th>Změna q/q</th><th class="hide-m">K datu</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="small muted">Sledované fondy: ${names}. Změna menší než ${fmt((D.min_change ?? 0.1) * 100, 0)} % = „beze změny“. 13F ukazuje jen dlouhé pozice v US akciích, ne shorty ani
      důvěrné pozice; je to pohled do minulosti, ne signál.</p>`;
  }

  // počet akcií za zvolené období + průměrná roční změna
  function sharesSel(t, range) {
    const { pct } = U();
    const pts = t.shares, from = PER.start(range, pts[pts.length - 1][0]), to = PER.end(range);
    const sel = pts.filter(p => (!from || p[0] >= from) && (!to || p[0] <= to));
    if (sel.length < 2) return '<p class="small muted">Ve zvoleném období nejsou aspoň 2 údaje o počtu akcií.</p>';
    const [d0, v0] = sel[0], [d1, v1] = sel[sel.length - 1], yrs = (new Date(d1) - new Date(d0)) / 31557600000;
    const g = yrs > 0.25 && v0 > 0 ? Math.pow(v1 / v0, 1 / yrs) - 1 : null;
    return line(sel) + (g != null ? `<div class="fh-cagr"><span class="fh-pc" title="průměrná roční změna počtu akcií ve zvoleném období">zvolené období: <b class="${cls(-g)}">${pct(g, 1)}/rok</b></span></div>` : '');
  }

  INV.addTickerSection(async d => {
    const data = await load();
    const t = data?.tickers?.[d.symbol];
    if (!t) return '';
    const html = [yieldHtml(t), histHtml(t), fundsHtml(t)].filter(Boolean).join('');
    if (!html) return '';
    return { html: `<div class="x-fundhist">${html}</div>`, mount: box => {
      const slot = box.querySelector('.fh-per-slot'), grid = box.querySelector('.fh-grid'), sh = box.querySelector('.fh-shares');
      if (!slot || !grid) return;
      PER.picker(slot, { presets: ['3R', '5R', '10R', 'Max'], value: 'Max', key: 'inv.per.fundhist', min: (t.fy_end || [])[0], onChange: r => {
        if (!r) return;
        grid.innerHTML = histCards(t, r);
        if (sh && t.shares?.length >= 2) sh.innerHTML = sharesSel(t, r);
      } });
    } };
  }, 30);
})();
