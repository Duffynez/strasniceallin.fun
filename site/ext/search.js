// Rozšíření „search“: pole „➕ Přidat ticker…“ na přehledu.
// - hledá mezi tickery, které už ve watchlistu jsou (symbol, název, ISIN, bez diakritiky) → skok na detail
// - jinak otevře předvyplněný GitHub Issue formulář; workflow „Ticker z Issue“ dotaz vyřeší
//   (pipeline/resolve.py) a ticker přidá. Prohlížeč Yahoo volat nemůže (CORS).
(() => {
  const { esc, repo } = INV.util;
  const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/(\d)×/g, '$1x').trim();

  // běžné názvy, které v názvu titulu nejsou (bez mezer a diakritiky)
  const ALIAS = { google: ['GOOG', 'GOOGL'], youtube: ['GOOG', 'GOOGL'], facebook: ['META'], instagram: ['META'], whatsapp: ['META'], mag7: ['MAGZ.L'], magnificent7: ['MAGZ.L'],
    sp500: ['^GSPC'], snp500: ['^GSPC'], nasdaq100: ['^NDX'], louisvuitton: ['MC.PA'], lvmh: ['MC.PA'], ozempic: ['NVO'], mounjaro: ['LLY'], exxonmobil: ['XOM'], buffett: ['BRK-B'], aws: ['AMZN'], btc: ['BTC-USD'], iphone: ['AAPL'], windows: ['MSFT'] };

  const css = `<style>
    .x-search { position: relative; max-width: 520px; margin: 10px 0 }
    .x-search input { width: 100%; box-sizing: border-box; padding: 8px 10px }
    .x-search ul { position: absolute; z-index: 20; left: 0; right: 0; margin: 2px 0 0; padding: 4px 0; list-style: none;
      background: var(--bg); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 6px 20px rgb(0 0 0 / .15) }
    .x-search li { padding: 6px 10px; cursor: pointer; display: flex; gap: 8px; align-items: baseline }
    .x-search li.on, .x-search li:hover { background: var(--card) }
    .x-search li .nm { flex: 1; max-width: none }
    .x-search li.add { border-top: 1px solid var(--line); color: var(--acc) }
    .x-search .x-search-help { margin-top: 6px }
  </style>`;

  function issueUrl(r, q) {
    const p = new URLSearchParams({ template: 'ticker.yml', title: `ticker: ${q}`, query: q });
    return `https://github.com/${r}/issues/new?${p}`;
  }

  function matches(S, q) {
    const f = fold(q);
    if (!f) return [];
    const score = t => {
      const at = (t.listings?.items || []).map(x => fold(x.ticker));   // pod čím se obchoduje na Xetře, v Londýně…
      if (at.includes(f) || (ALIAS[f.replace(/[\s&.-]/g, '')] || []).includes(t.symbol)) return 0.5;
      const sym = fold(t.symbol), base = sym.split(/[.\-=]/)[0], nm = fold(`${t.index_name || ''} ${t.name}`).trim();
      if (sym === f || base === f || fold(t.isin) === f) return 0;
      if (sym.startsWith(f)) return 1;
      if (nm.startsWith(f) || nm.split(/\s+/).some(w => w.startsWith(f))) return 2;
      if (nm.includes(f) || sym.includes(f) || at.some(a => a.startsWith(f))) return 3;
      const ws = f.split(/\s+/), hay = `${nm} ${sym} ${at.join(' ')} ${fold(t.note)}`;   // víc slov v libovolném pořadí
      if (ws.length > 1 && ws.every(w => hay.includes(w))) return 4;
      return 9;
    };
    return S.tickers.map(t => [score(t), t]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 8).map(x => x[1]);
  }

  INV.addListHook(async (app, S) => {
    const anchor = app.querySelector('#chips');
    if (!anchor || app.querySelector('.x-search')) return;
    const box = document.createElement('div');
    box.className = 'x-search';
    box.innerHTML = css + `<input type="search" id="x-search-q" autocomplete="off" spellcheck="false"
      placeholder="➕ Přidat ticker… nebo hledat (název, ticker)" aria-label="Přidat nebo najít ticker">
      <ul hidden></ul><div class="x-search-help small"></div>`;
    anchor.before(box);
    const inp = box.querySelector('input'), ul = box.querySelector('ul'), help = box.querySelector('.x-search-help');
    let items = [], sel = 0;

    const render = () => {
      const q = inp.value.trim();
      help.innerHTML = '';
      if (!q) { ul.hidden = true; items = []; return; }
      const hits = matches(S, q);
      items = [...hits.map(t => ({ go: t.symbol, html: `<span class="sym">${esc(t.symbol)}</span><span class="nm">${esc([t.index_name, t.name].filter(Boolean).join(' – '))}</span><span class="small muted">${esc(t.group || '')}</span>` })),
        { add: q, html: `➕ Přidat „${esc(q)}“ do watchlistu <span class="small muted">(vyřeší se samo: název, ticker i ISIN)</span>` }];
      sel = Math.min(sel, items.length - 1);
      ul.innerHTML = items.map((it, i) => `<li data-i="${i}" class="${it.add ? 'add' : ''} ${i === sel ? 'on' : ''}">${it.html}</li>`).join('');
      ul.hidden = false;
    };

    const pick = it => {
      if (!it) return;
      if (it.go) { location.hash = '#/t/' + encodeURIComponent(it.go); return; }
      const r = repo();
      ul.hidden = true;
      if (r) {
        window.open(issueUrl(r, it.add), '_blank', 'noopener');
        help.innerHTML = `<span class="muted">Otevřel se formulář na GitHubu – stačí ho odeslat. Bot ticker najde, přidá a za pár minut je na stránce.
          Když dotaz sedí na víc instrumentů, odpoví nabídkou v issue.</span>`;
      } else {
        help.innerHTML = `<div class="banner warn">Lokálně nejde otevřít formulář na GitHubu (neznám repozitář).
          Přidej do <code>config/watchlist.yml</code> řádek <code>- symbol: ${esc(it.add)}</code> a spusť
          <code>python -m pipeline.resolve --apply</code> (přepíše ho na správný Yahoo symbol),
          nebo si ho jen vyhledej: <code>python -m pipeline.resolve "${esc(it.add)}"</code>.</div>`;
      }
    };

    inp.addEventListener('input', () => { sel = 0; render(); });
    inp.addEventListener('focus', render);
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        sel = (sel + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; render();
      } else if (e.key === 'Enter') { e.preventDefault(); pick(items[sel]); }
      else if (e.key === 'Escape') { ul.hidden = true; inp.blur(); }
    });
    ul.addEventListener('mousedown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(items[+li.dataset.i]); } });
    inp.addEventListener('blur', () => setTimeout(() => { ul.hidden = true; }, 150));
  });

  // klávesa „/“ kdekoli na přehledu = skok do pole
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    const inp = document.getElementById('x-search-q');
    if (inp) { e.preventDefault(); inp.focus(); }
  });
})();
