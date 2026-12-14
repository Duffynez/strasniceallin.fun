/* Rozšíření „notes“: soukromé poznámky k tickerům + cenové cíle.
 *  - VEŘEJNÉ cíle: buy_below / sell_above / alert_pct_from_target u tickeru ve watchlist.yml (v repu,
 *    vidí je každý, kdo vidí repo) → badge v hlavičce detailu, čára v grafu, zvýraznění v přehledu.
 *  - SOUKROMÉ poznámky: text + vlastní cenové hladiny jen v localStorage tohoto prohlížeče (klíč inv.notes).
 *    Nikam se neposílají; export/import JSON (volitelně šifrovaně AES-GCM jako portfolio).
 */
'use strict';
(() => {
  const INV = window.INV, U = INV.util;
  const KEY = 'inv.notes', NEAR_DEFAULT = 3;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const save = all => localStorage.setItem(KEY, JSON.stringify(all));
  const noteOf = sym => load()[sym] || null;
  const hasNote = n => n && (n.text?.trim() || n.levels?.length);

  // ---------- veřejné cíle (z watchlist.yml přes summary.json / detail) ----------
  const targetsOf = t => {
    const src = t?.targets || t || {};
    const o = {};
    for (const k of ['buy_below', 'sell_above', 'alert_pct_from_target']) if (typeof src[k] === 'number') o[k] = src[k];
    return o;
  };
  /** Stav vůči cílům: [{kind, value, dist, state: 'hit'|'near'|''}], dist = cena/cíl − 1 */
  const targetState = (price, tg) => {
    const near = tg.alert_pct_from_target ?? NEAR_DEFAULT, out = [];
    if (price == null) return out;
    for (const [kind, k] of [['buy', 'buy_below'], ['sell', 'sell_above']]) {
      if (tg[k] == null) continue;
      const v = tg[k], dist = price / v - 1;
      const hit = kind === 'buy' ? price < v : price > v;
      out.push({ kind, value: v, dist, state: hit ? 'hit' : Math.abs(dist) * 100 <= near ? 'near' : '' });
    }
    return out;
  };
  const levelState = (price, levels) => (levels || []).map(l => ({ ...l, dist: price / l.price - 1 }))
    .filter(l => price != null && Math.abs(l.dist) * 100 <= NEAR_DEFAULT);

  // ---------- styly ----------
  const st = document.createElement('style');
  st.textContent = `
  .x-notes textarea{width:100%;min-height:90px;box-sizing:border-box;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
  .x-notes .lv{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0}
  .x-notes .lv input{width:110px;font:inherit;padding:4px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
  .x-notes .lv input.lb{width:180px}
  .x-notes .priv{border-left:3px solid #8b5cf6;padding-left:10px}
  .x-notes-tag{font-size:.75em;padding:1px 6px;border-radius:9px;border:1px solid var(--line);color:var(--muted,#888);white-space:nowrap}
  .x-notes-pub{border-color:#0ea5e9;color:#0ea5e9}.x-notes-prv{border-color:#8b5cf6;color:#8b5cf6}
  .x-notes-tg.hit{outline:2px solid currentColor}
  tr.x-notes-near td:first-child{box-shadow:inset 3px 0 0 #f59e0b}
  tr.x-notes-hit td:first-child{box-shadow:inset 3px 0 0 #ef4444}
  .x-notes-ico{cursor:help;margin-left:4px;font-size:.85em}`;
  document.head.appendChild(st);

  const PUB = '<span class="x-notes-tag x-notes-pub" title="Uloženo ve watchlist.yml v repu – veřejné stejně jako watchlist">🌐 veřejné · watchlist.yml</span>';
  const PRV = '<span class="x-notes-tag x-notes-prv" title="Uloženo jen v tomto prohlížeči (localStorage), nikam se neposílá">🔒 soukromé · jen v tomto prohlížeči</span>';
  const tgLabel = x => `${x.kind === 'buy' ? '🎯 nákup pod' : '🎯 prodej nad'} ${U.fmtPx(x.value)} (${U.pct(x.dist, 1)})`;

  // ---------- graf: čáry cílů a soukromých hladin ----------
  let cur = null;   // {main, sym, priv: [priceLine]}
  const drawPrivate = () => {
    if (!cur) return;
    try {   // po přepnutí do porovnání může být řada už zrušená
      for (const l of cur.priv) cur.main.removePriceLine(l);
      cur.priv = (noteOf(cur.sym)?.levels || []).map(l => cur.main.createPriceLine({
        price: l.price, color: '#8b5cf6', lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: '🔒 ' + (l.label || 'moje hladina')
      }));
    } catch { cur = null; }
  };
  INV.addChartHook && INV.addChartHook(({ main, d }) => {
    const tg = targetsOf(d.targets ? d : INV.S.tickers.find(t => t.symbol === d.symbol));
    if (tg.buy_below != null) main.createPriceLine({ price: tg.buy_below, color: '#16a34a', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'cíl nákup' });
    if (tg.sell_above != null) main.createPriceLine({ price: tg.sell_above, color: '#dc2626', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'cíl prodej' });
    cur = { main, sym: d.symbol, priv: [] };
    drawPrivate();
  });

  // ---------- export / import ----------
  const doExport = async pw => {
    const payload = JSON.stringify({ v: 1, kind: 'inv-notes', exported: new Date().toISOString(), notes: load() });
    if (pw) U.download('poznamky.enc.json', JSON.stringify({ kind: 'inv-notes', ...(await U.encryptText(payload, pw)) }));
    else U.download('poznamky.json', payload);
  };
  const doImport = async (file, pw) => {
    let obj = JSON.parse(await file.text());
    if (obj.ct) {
      if (!pw) throw new Error('soubor je šifrovaný – zadej heslo');
      obj = JSON.parse(await U.decryptBlob(obj, pw));
    }
    const inc = obj.notes || obj;
    if (typeof inc !== 'object') throw new Error('neplatný soubor');
    const all = load(); let n = 0;
    for (const [sym, x] of Object.entries(inc)) {
      if (!x || typeof x !== 'object') continue;
      if (!all[sym] || (x.updated || '') > (all[sym].updated || '')) { all[sym] = x; n++; }   // novější vyhrává
    }
    save(all);
    return n;
  };

  // ---------- detail tickeru ----------
  INV.addTickerSection((d, S) => {
    const sym = d.symbol, price = d.m?.price;
    const tg = targetsOf(d.targets ? d : S.tickers.find(t => t.symbol === sym));
    const ts = targetState(price, tg);
    const lvRow = (l = {}) => `<div class="lv"><input type="number" step="any" class="pr" placeholder="cena" value="${l.price ?? ''}">
      <input class="lb" placeholder="popisek (např. přikoupit)" value="${U.esc(l.label || '')}"><button class="rm" title="odebrat">✕</button></div>`;
    const html = `<div class="x-notes">
      <h2>Moje poznámka ${PRV}</h2>
      <div class="priv">
        <textarea id="xn-text" placeholder="Proč to držím, teze, co sledovat… (vidíš jen ty, v tomto prohlížeči)"></textarea>
        <p class="small muted" id="xn-upd"></p>
        <div class="small"><b>Soukromé cenové hladiny</b> <span class="muted">(v měně tickeru ${U.esc(d.currency || '')}; v grafu fialová tečkovaná čára)</span></div>
        <div id="xn-lv"></div>
        <p class="toolbar"><button id="xn-add">+ hladina</button><button class="primary" id="xn-save">Uložit</button>
          <button id="xn-del">Smazat poznámku</button><span id="xn-msg" class="small muted"></span></p>
      </div>
      <h2>Cenové cíle ${PUB}</h2>
      ${ts.length ? `<p>${ts.map(x => `<span class="badge x-notes-tg ${x.state}">${tgLabel(x)}${x.state === 'hit' ? ' – splněno' : x.state === 'near' ? ' – blízko' : ''}</span>`).join(' ')}</p>
        <p class="small muted">Upozornění (ntfy/issue) při splnění a při přiblížení na ${tg.alert_pct_from_target ?? 'near_pct z alerts.yml'} %. V grafu zelená/červená čárkovaná čára.</p>`
        : `<p class="small muted">Žádné. Přidej k tickeru ve <code>config/watchlist.yml</code> např. <code>buy_below: 120</code>, <code>sell_above: 200</code>, <code>alert_pct_from_target: 3</code>
        – pozor, watchlist je v repu a je veřejný (u public repa).</p>`}
      <details class="small"><summary>Export / import všech poznámek</summary>
        <p class="toolbar"><button id="xn-exp">Export JSON</button>
          <input type="password" id="xn-pw" placeholder="heslo (volitelné)" autocomplete="new-password"><button id="xn-expe">Export šifrovaně</button>
          <label><input type="file" id="xn-imp" accept=".json,application/json" hidden><span class="badge" style="cursor:pointer">Import…</span></label>
          <span id="xn-imsg" class="small"></span></p>
        <p class="muted">Šifrováno AES-GCM + PBKDF2 (stejně jako portfolio.enc.json). Při importu se poznámky sloučí, novější vyhrává.
        Pro šifrovaný import nejdřív vyplň heslo.</p></details></div>`;
    return {
      html, mount(el) {
        const $ = s => el.querySelector(s);
        // badge veřejných cílů do hlavičky
        const head = document.querySelector('.detail-head');
        if (head && ts.length) head.insertAdjacentHTML('beforeend', ts.map(x =>
          `<span class="badge x-notes-tg ${x.state}" title="veřejný cíl z watchlist.yml">${tgLabel(x)}</span>`).join(''));
        if (head && hasNote(noteOf(sym))) head.insertAdjacentHTML('beforeend', '<span class="badge" title="máš soukromou poznámku (níže)">📝</span>');
        const fill = () => {
          const n = noteOf(sym) || {};
          $('#xn-text').value = n.text || '';
          $('#xn-lv').innerHTML = (n.levels || []).map(lvRow).join('');
          $('#xn-upd').textContent = n.updated ? `Upraveno ${new Date(n.updated).toLocaleString('cs-CZ')}` : 'Zatím bez poznámky.';
        };
        fill();
        $('#xn-lv').onclick = e => { if (e.target.classList.contains('rm')) e.target.parentElement.remove(); };
        $('#xn-add').onclick = () => $('#xn-lv').insertAdjacentHTML('beforeend', lvRow());
        $('#xn-save').onclick = () => {
          const levels = [...el.querySelectorAll('#xn-lv .lv')].map(r => ({ price: parseFloat(r.querySelector('.pr').value.replace(',', '.')), label: r.querySelector('.lb').value.trim() }))
            .filter(l => isFinite(l.price) && l.price > 0);
          const all = load(), text = $('#xn-text').value;
          if (!text.trim() && !levels.length) delete all[sym];
          else all[sym] = { text, levels, updated: new Date().toISOString() };
          save(all); fill(); drawPrivate();
          $('#xn-msg').textContent = 'Uloženo v tomto prohlížeči.';
        };
        $('#xn-del').onclick = () => {
          if (!confirm(`Smazat poznámku k ${sym}?`)) return;
          const all = load(); delete all[sym]; save(all); fill(); drawPrivate();
          $('#xn-msg').textContent = 'Smazáno.';
        };
        $('#xn-exp').onclick = () => doExport(null);
        $('#xn-expe').onclick = async () => {
          const pw = $('#xn-pw').value;
          if (pw.length < 8) { $('#xn-imsg').textContent = 'Heslo aspoň 8 znaků.'; return; }
          await doExport(pw); $('#xn-imsg').textContent = 'Staženo (šifrovaně).';
        };
        $('#xn-imp').onchange = async e => {
          const f = e.target.files[0]; if (!f) return;
          try { const n = await doImport(f, $('#xn-pw').value); $('#xn-imsg').textContent = `Importováno/aktualizováno: ${n}.`; fill(); drawPrivate(); }
          catch (err) { $('#xn-imsg').textContent = 'Chyba importu: ' + (err.message || 'špatné heslo?'); }
          e.target.value = '';
        };
      }
    };
  }, 5);

  // ---------- přehled: 📝 a zvýraznění u cíle ----------
  INV.addListHook(async (app, S) => {
    const tbl = app.querySelector('#tbl'); if (!tbl) return;
    const by = Object.fromEntries(S.tickers.map(t => [t.symbol, t]));
    const decorate = () => {
      const notes = load();
      for (const tr of tbl.querySelectorAll('tr.click[data-s]')) {
        if (tr.dataset.xn) continue; tr.dataset.xn = '1';
        const t = by[tr.dataset.s]; if (!t) continue;
        const n = notes[t.symbol], sy = tr.querySelector('.sym');
        if (hasNote(n) && sy) sy.insertAdjacentHTML('afterend', `<span class="x-notes-ico" title="${U.esc('🔒 soukromá poznámka: ' + (n.text || '').slice(0, 200))}">📝</span>`);
        const ts = targetState(t.m?.price, targetsOf(t)).filter(x => x.state);
        const lv = levelState(t.m?.price, n?.levels);
        if (ts.length || lv.length) {
          tr.classList.add(ts.some(x => x.state === 'hit') ? 'x-notes-hit' : 'x-notes-near');
          tr.title = [...ts.map(x => `🌐 ${tgLabel(x)} – ${x.state === 'hit' ? 'splněno' : 'blízko'}`),
                      ...lv.map(l => `🔒 hladina ${U.fmtPx(l.price)} ${l.label || ''} (${U.pct(l.dist, 1)})`)].join('\n');
        }
      }
    };
    decorate();
    // tabulka se při řazení/filtru překresluje → dozdobit znovu
    new MutationObserver(decorate).observe(tbl, { childList: true });
  });
})();
