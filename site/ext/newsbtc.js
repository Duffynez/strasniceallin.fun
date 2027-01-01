/* Rozšíření „newsbtc“: nejdůležitější zprávy za 30 dní (Detail), ikona 🔥 „neobvyklá pozornost“ (Přehled)
 * a ukazatele Bitcoinu – MVRV, Crypto Fear & Greed, stav sítě (Detail BTC + Makro).
 * Data: data/x_newsbtc.json (pipeline/x_newsbtc.py, archiv zpráv z pipeline/news.py). */
(() => {
  'use strict';
  const I = window.INV, U = I.util, { esc, fmt, dcz, getJSON } = U;
  const load = () => getJSON('data/x_newsbtc.json');

  const css = document.createElement('style');
  css.textContent = `
  .x-newsbtc ul.news li{margin-bottom:.45em}
  .x-newsbtc .x-nb-sc{display:inline-block;min-width:2.2em;text-align:center;padding:0 5px;border-radius:8px;font-size:11px;background:var(--line);margin-right:4px}
  .x-newsbtc .x-nb-sc.hi{background:var(--acc,#2563eb);color:#fff}
  .x-newsbtc .x-nb-kw{font-size:11px;color:var(--muted);margin-left:4px}
  .x-nb-hot{margin-left:4px;cursor:help}
  .x-newsbtc .x-nb-bar{position:relative;height:10px;border-radius:5px;background:linear-gradient(90deg,var(--acc,#2563eb),var(--line) 45%,var(--warn,#d97706));margin:6px 0 2px}
  .x-newsbtc .x-nb-bar b{position:absolute;top:-3px;width:3px;height:16px;background:var(--fg);transform:translateX(-50%)}
  .x-newsbtc .x-nb-scale{display:flex;justify-content:space-between;font-size:11px;color:var(--muted)}`;
  document.head.appendChild(css);

  const isBTC = s => /^BTC-/.test(s || '');
  function spark(vals, w = 120, h = 26) { // neutrální barva
    if (!vals || vals.length < 2) return '';
    const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / r * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="var(--muted)" stroke-width="1.4" points="${pts}"/></svg>`;
  }
  const hotTitle = n => `Neobvyklá pozornost: za 48 h ${n.cov48}× zmínka v médiích (obvykle ~${fmt(n.base48, 0)}) a zároveň pohyb ceny ${fmt(n.z, 1)}× běžná denní volatilita.`;

  // ---------- Detail: nejdůležitější zprávy ----------
  I.addTickerSection(async d => {
    let X; try { X = await load(); } catch { return ''; }
    const n = X.news?.[d.symbol];
    if (!n?.top?.length) return '';
    const html = `<div class="x-newsbtc"><h2>Zprávy <span class="small muted">nejdůležitější za 30 dní</span></h2>
      ${n.hot ? `<div class="banner">🔥 ${esc(hotTitle(n))}</div>` : ''}
      <ul class="news">${n.top.map(x => `<li><span class="x-nb-sc ${x.score >= 4 ? 'hi' : ''}" title="skóre důležitosti">${fmt(x.score, 1)}</span>
        <a href="${esc(x.url)}" rel="noopener noreferrer" target="_blank">${esc(x.title)}</a>${x.kw?.length ? `<span class="x-nb-kw">${esc(x.kw.join(', '))}</span>` : ''}<br>
        <span class="pill-time">${esc(x.source || '')}${x.n_src > 1 ? ` · <span title="${esc((x.outlets || []).join(', '))}">píše o tom ${x.n_src} ${x.n_src < 5 ? 'média' : 'médií'}</span>` : ''} · ${dcz(x.published)}</span></li>`).join('')}</ul>
      <p class="small muted">Skóre bez AI: počet médií se stejným příběhem, klíčová slova (výsledky, dividenda, akvizice, žaloba, vedení…) a váha zdroje. Archiv ${n.n30} ${n.n30 === 1 ? 'zprávy' : 'zpráv'} za 30 dní (Google News, Yahoo, u pražských titulů Patria a E15).</p></div>`;
    return { html, mount(el) {   // jeden blok zpráv: důležité nahoře, zbytek rozbalovací
      const old = document.getElementById('d-news'); if (!old) return;
      const ul = old.querySelector('ul.news'), seen = new Set([...el.querySelectorAll('ul.news a')].map(a => a.href));
      ul?.querySelectorAll('li').forEach(li => { if (seen.has(li.querySelector('a')?.href)) li.remove(); });
      old.replaceWith(el);
      if (ul?.children.length) { const dt = document.createElement('details'); dt.innerHTML = `<summary>Další zprávy (${ul.children.length})</summary>`; dt.append(ul); el.append(dt); }
    } };
  }, 3);

  // ---------- Detail BTC + Makro: ukazatele ----------
  function btcHtml(b, compact) {
    const mv = b.mvrv, fg = b.fng, net = b.net;
    const parts = [];
    if (mv) {
      const pos = Math.min(100, Math.max(0, (mv.value - 0.5) / (4 - 0.5) * 100));
      parts.push(`<div class="card"><div class="k">MVRV <span class="small muted">(tržní / realizovaná kapitalizace)</span></div>
        <div class="v">${fmt(mv.value, 2)}</div><div class="small">${esc(mv.zone)}</div>
        <div class="x-nb-bar"><b style="left:${pos}%"></b></div><div class="x-nb-scale"><span>0,5</span><span>1</span><span>2,4</span><span>3,5</span><span>4+</span></div>
        <div class="small muted">Nižší hodnota se vyskytla v ${fmt(mv.pct, 0)} % dní od r. 2010 · 1 rok: ${fmt(mv.min_1y, 2)}–${fmt(mv.max_1y, 2)} ${compact ? '' : spark(mv.spark)}</div></div>`);
    }
    if (fg) parts.push(`<div class="card"><div class="k">Crypto Fear &amp; Greed</div>
        <div class="v">${fg.value} <span class="small">${esc(fg.label)}</span></div>
        <div class="small muted">průměr 30 dní ${fmt(fg.avg30, 0)} · ${dcz(fg.date)} ${compact ? '' : spark(fg.hist)}</div></div>`);
    if (net) {
      const df = net.difficulty, h = net.halving, f = net.fees || {};
      parts.push(`<div class="card"><div class="k">Síť Bitcoin</div>
        <div>Blok ${fmt(net.height, 0)}</div>
        ${h ? `<div class="small">Halving (blok ${fmt(h.height, 0)}): odhad ${dcz(h.date)}, zbývá ${fmt(h.blocks_left, 0)} bloků</div>` : ''}
        ${df ? `<div class="small">Úprava obtížnosti ${dcz(df.date)}: odhad ${df.change != null ? (df.change > 0 ? '+' : '') + fmt(df.change, 1) + ' %' : '–'} (hotovo ${fmt(df.progress, 0)} %, blok ~${fmt(df.block_min, 1)} min)</div>` : ''}
        ${f.halfHourFee != null ? `<div class="small muted">Poplatky: rychle ${f.fastestFee}, do 30 min ${f.halfHourFee}, do hodiny ${f.hourFee} sat/vB</div>` : ''}</div>`);
    }
    if (!parts.length) return '';
    return `<div class="cards">${parts.join('')}</div>
      <p class="small muted">Zdroje: MVRV – <a href="https://coinmetrics.io/community-network-data/" rel="noopener" target="_blank">Coin Metrics Community Data</a>;
      Fear &amp; Greed – <a href="https://alternative.me/crypto/fear-and-greed-index/" rel="noopener" target="_blank">alternative.me</a>;
      síť – <a href="https://mempool.space/" rel="noopener" target="_blank">mempool.space</a>. Aktualizace ${b.fetched_at ? dcz(b.fetched_at) : '–'}. Jen informace, ne doporučení.</p>`;
  }

  I.addTickerSection(async d => {
    if (!isBTC(d.symbol)) return '';
    let X; try { X = await load(); } catch { return ''; }
    const h = X.btc ? btcHtml(X.btc, false) : '';
    return h ? `<div class="x-newsbtc"><h2>Bitcoin: ocenění, nálada a síť</h2>${h}</div>` : '';
  }, 40);

  I.addMacroSection(async () => {
    let X; try { X = await load(); } catch { return ''; }
    const h = X.btc ? btcHtml(X.btc, true) : '';
    return h ? `<div class="x-newsbtc"><h2>Bitcoin</h2>${h}</div>` : '';
  }, 70);

  // ---------- Přehled: 🔥 jen při vysokém pokrytí + velkém pohybu ----------
  I.addListHook(async app => {
    const tbl = app.querySelector('#tbl'); if (!tbl) return;
    let X; try { X = await load(); } catch { return; }
    const hot = Object.fromEntries(Object.entries(X.news || {}).filter(([, n]) => n.hot));
    if (!Object.keys(hot).length) return;
    const decorate = () => {
      for (const tr of tbl.querySelectorAll('tr.click[data-s]')) {
        const n = hot[tr.dataset.s];
        if (!n || tr.querySelector('.x-nb-hot')) continue;
        tr.querySelector('.sym')?.insertAdjacentHTML('afterend', `<span class="x-nb-hot" title="${esc(hotTitle(n))}">🔥</span>`);
      }
    };
    decorate();
    new MutationObserver(decorate).observe(tbl, { childList: true });
  });
})();
