/* Rozšíření „Analytici“: fundamenty pro akcie bez SEC (Praha…), konsenzus analytiků a loga firem.
 * Data: data/x_analyst.json (pipeline/x_analyst.py, zdroj Yahoo Finance). Loga jsou stažená při buildu
 * do data/logos/ – prohlížeč nic nenačítá od třetích stran. Jen informace, ne doporučení. */
(() => {
  const { esc, fmt, fmtPx, pct, cls, big, dcz, getJSON, fwdPe } = INV.util;
  const css = `<style>
    .x-analyst-logo{width:20px;height:20px;border-radius:4px;object-fit:contain;vertical-align:-4px;margin-right:6px;background:#fff}
    .detail-head .x-analyst-logo{width:32px;height:32px;vertical-align:-6px;margin-right:10px}
    .x-analyst .hl span:last-child{font-weight:650}
    .x-analyst .rng{position:relative;height:8px;background:var(--line);border-radius:4px;margin:18px 4px 36px;max-width:420px}
    .x-analyst .rng i{position:absolute;top:-4px;width:2px;height:16px;background:var(--fg)}
    .x-analyst .rng i.mean{background:var(--acc)}
    .x-analyst .rng b{position:absolute;font-size:11px;font-weight:500;color:var(--muted);white-space:nowrap;transform:translateX(-50%)}
    .x-analyst .rng b.t{top:-17px} .x-analyst .rng b.u{top:12px} .x-analyst .rng b.p{top:25px}
    .x-analyst .rec{display:flex;height:10px;border-radius:5px;overflow:hidden;max-width:420px;margin:6px 0}
    .x-analyst .rec i{display:block}
  </style>`;
  if (!document.getElementById('x-analyst-css')) document.head.insertAdjacentHTML('beforeend', css.replace('<style>', '<style id="x-analyst-css">'));

  let D = null;
  const load = async () => D ??= await getJSON('data/x_analyst.json').catch(() => ({ tickers: {} }));
  const img = src => `<img class="x-analyst-logo" src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()" onload="INV.logoBg(this)">`;
  /** Bílé logo na průhledném podkladu (IBM, Uber, IREN) by na bílé dlaždici nebylo vidět → tmavá dlaždice. */
  INV.logoBg = im => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 24, 24);
      const p = x.getImageData(0, 0, 24, 24).data; let n = 0, s = 0;
      for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 128) { n++; s += (p[i] + p[i + 1] + p[i + 2]) / 3; }
      if (n && s / n > 235) im.style.background = '#15181d';
    } catch { }
  };
  const kv = pairs => `<div class="kv">${pairs.filter(p => p[1] != null && p[1] !== '–').map(([k, v, h]) => `<div${h ? ' class="hl"' : ''}><span>${k}</span><span class="num">${v}</span></div>`).join('')}</div>`;

  // ---------- přehled: logo před symbolem (i po přetřídění tabulky) ----------
  INV.addListHook(async () => {
    const T = (await load()).tickers || {};
    const tbl = document.getElementById('tbl'); if (!tbl) return;
    const paint = () => tbl.querySelectorAll('tr[data-s]').forEach(tr => {
      const x = T[tr.dataset.s], s = tr.querySelector('.sym');
      if (x?.logo && s && !tr.querySelector('.x-analyst-logo')) s.insertAdjacentHTML('beforebegin', img(x.logo));
    });
    paint();
    new MutationObserver(paint).observe(tbl, { childList: true });
  });

  // ---------- detail ----------
  function fundHtml(f, d) {
    const cur = esc(f.mcap_ccy || d.currency || '');
    const rows = [
      ['P/B', fmt(f.pb, 2), f.bank], ['ROE', f.roe != null ? `<span title="${esc(f.roe_src || '')}">${pct(f.roe, 1, false)}${f.roe_src && !f.roe_src.startsWith('Yahoo') ? '*' : ''}</span>` : null, f.bank],
      ['P/E', f.pe ? fmt(f.pe, 1) : f.loss ? 'ztráta' : null], ['Forward P/E', fwdPe(d)],
      ['Div. výnos', f.div_yield != null ? pct(f.div_yield, 2, false) : null], ['Výplatní poměr', f.payout ? pct(f.payout, 0, false) : null],
      ['Tržní kapitalizace', f.mcap ? `${big(f.mcap)} ${cur}` : null],
    ];
    if (!f.bank) rows.push(rows.shift(), rows.shift()); // u nebank napřed P/E, u bank P/B + ROE
    return `<h2>Fundamenty <span class="small muted">Yahoo Finance${f.asof ? ' · výkazy k ' + dcz(f.asof) : ''}</span></h2>${kv(rows)}
      <p class="small muted">${f.bank ? 'U bank se valuace posuzuje hlavně dvojicí P/B a ROE: trvale vyšší ROE ospravedlňuje vyšší P/B. ' : ''}${f.payout > 1 ? 'Výplatní poměr nad 100 % = dividenda vyšší než zisk za posledních 12 měsíců. ' : ''}${f.roe_src && !f.roe_src.startsWith('Yahoo') ? `* ROE z ročního výkazu (${esc(f.roe_src)}). ` : ''}Data Yahoo bez kontroly auditora; hodnoty mimo věrohodný rozsah jsou vynechané.${f.notes ? ' ' + f.notes.map(esc).join('; ') + '.' : ''}</p>`;
  }

  function consHtml(c, d, upd) {
    const price = d.m?.price, cur = esc(d.currency || ''), t = c.target, r = c.rec, e = c.eps;
    let h = `<h2>Konsenzus analytiků <span class="small muted">Yahoo Finance${upd ? ' · ' + dcz(upd) : ''}</span></h2>`;
    if (t) {
      const lo = Math.min(t.low ?? t.mean, price), hi = Math.max(t.high ?? t.mean, price), w = hi - lo || 1;
      const pos = v => `${((v - lo) / w * 100).toFixed(1)}%`;
      h += `<p>Cílová cena 12M (průměr${c.n_analysts ? ` ${c.n_analysts} analytiků` : ''}): <b>${fmtPx(t.mean)} ${cur}</b>
        = <b class="${cls(t.upside)}">${pct(t.upside, 1)}</b> od ceny ${fmtPx(price)}${t.low != null && t.high != null ? ` <span class="muted">(rozpětí ${fmtPx(t.low)} – ${fmtPx(t.high)})</span>` : ''}</p>
        ${t.low != null && t.high != null ? `<div class="rng" title="rozpětí cílových cen; modře průměr, černě dnešní cena">
          <b class="u" style="left:0;transform:none">${fmtPx(t.low)}</b><b class="u" style="left:100%;transform:translateX(-100%)">${fmtPx(t.high)}</b>
          <i class="mean" style="left:${pos(t.mean)}"></i><b class="t" style="left:clamp(8px, ${pos(t.mean)}, calc(100% - 8px))">cíl</b>
          <i style="left:${pos(price)}"></i><b class="p" style="left:clamp(14px, ${pos(price)}, calc(100% - 14px))">cena</b></div>` : ''}`;
    }
    if (r) {
      const p = v => (v / r.n * 100).toFixed(1) + '%';
      const pr = r.prev3m ? ` <span class="muted small">(před 3 měs. ${r.prev3m.buy}/${r.prev3m.hold}/${r.prev3m.sell})</span>` : '';
      h += `<p>Doporučení (n = ${r.n}): <b class="up">${r.buy}× koupit</b> · <b>${r.hold}× držet</b> · <b class="down">${r.sell}× prodat</b>${pr}</p>
        <div class="rec"><i style="width:${p(r.buy)};background:var(--up)"></i><i style="width:${p(r.hold)};background:var(--muted)"></i><i style="width:${p(r.sell)};background:var(--down)"></i></div>`;
    }
    if (e) {
      const arr = e.chg_90d > 0.005 ? '↑' : e.chg_90d < -0.005 ? '↓' : '→';
      h += `<p>Odhad EPS (${esc(e.label)}) za 90 dní: <b class="${cls(e.chg_90d)}">${arr} ${pct(e.chg_90d, 1)}</b>
        <span class="muted">(${fmt(e.d90, 2)} → ${fmt(e.current, 2)}${e.up30 != null || e.down30 != null ? `; za 30 dní zvýšilo ${e.up30 ?? 0}, snížilo ${e.down30 ?? 0} analytiků` : ''})</span></p>`;
    }
    if (!t && !r && !e) return '';
    return h + `<p class="small muted">Jen informace, <b>ne doporučení</b>. Cílové ceny analytiků bývají v průměru systematicky optimistické;
      užitečnější bývá směr revizí odhadů zisku než samotný cíl. U menších trhů (Praha) pokrývá titul jen pár analytiků.</p>`;
  }

  INV.addTickerSection(async d => {
    const x = (await load()).tickers?.[d.symbol]; if (!x) return '';
    const showFund = x.fund && !d.fundamentals?.m;
    const cons = x.cons ? consHtml(x.cons, d, x.updated) : '';
    return {
      html: `<div class="x-analyst">${showFund ? `<div class="x-analyst-fund">${fundHtml(x.fund, d)}</div>` : ''}${cons}</div>`,
      mount(el) {
        const h1 = document.querySelector('.detail-head h1');
        if (x.logo && h1 && !h1.querySelector('.x-analyst-logo')) h1.insertAdjacentHTML('afterbegin', img(x.logo));
        // fundamenty do levého sloupce na místo, kde u US akcií bývá blok SEC (před „Profil“)
        const fb = el.querySelector('.x-analyst-fund'), col = document.querySelector('#app .two > div');
        if (fb && col) {
          const wrap = document.createElement('div'); wrap.className = 'x-analyst'; wrap.appendChild(fb);
          const prof = [...col.querySelectorAll('h2')].find(h => h.textContent.trim().startsWith('Profil'));
          col.insertBefore(wrap, prof || null);
          document.getElementById('fwdpe-alt')?.closest('.kv > div')?.remove();   // Forward P/E už je ve Fundamentech
        }
        if (!el.querySelector('.x-analyst')?.textContent.trim()) el.remove();
      }
    };
  }, 20);
})();
