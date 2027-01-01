/* Rozšíření „cols_custom“: výnos za libovolné (vlastní) období.
 * - INV.closes = {load(), ret(sym, from, to), series(sym, from, to), data}: kompaktní historie cen
 *   z data/closes.json (pipeline/x_closes.py; adj. close = vč. dividend, kde je k dispozici).
 * - Sloupec Přehledu „Vlastní období“ (key ret_custom, skupina Výkonnost) + výběr období nad tabulkou
 *   (INV.util.periodPicker, jinak vlastní dvě pole s datem). closes.json se načítá až když je sloupec vidět.
 */
(() => {
  'use strict';
  const INV = window.INV;
  if (!INV) { console.warn('cols_custom: INV chybí'); return; }
  const U = INV.util || {};
  const esc = s => (U.esc ? U.esc(s) : String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const PKEY = 'inv.per.list';
  const DAY = 864e5;
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

  // ---------------- data: INV.closes ----------------
  let data = null, idx = null, loading = null;
  const lowerBound = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; };
  const toIso = v => (v == null ? null : v instanceof Date ? iso(v) : String(v).slice(0, 10));

  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) {
      const get = U.getJSON || (p => fetch(p, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); }));
      loading = get('data/closes.json').then(j => {
        if (!j || !Array.isArray(j.dates) || !j.s) throw new Error('closes.json: neplatný formát');
        data = j; idx = j.dates; return j;
      }).catch(e => { loading = null; throw e; });
    }
    return loading;
  }
  /** Index prvního bodu s cenou na datu ≥ from (nebo −1). */
  function firstAt(v, from) { for (let i = lowerBound(idx, from); i < idx.length; i++) if (v[i] != null) return i; return -1; }
  /** Index posledního bodu s cenou na datu ≤ to (nebo −1). */
  function lastAt(v, to) { for (let i = lowerBound(idx, to + '~') - 1; i >= 0; i--) if (v[i] != null) return i; return -1; }

  /** Výnos sym za období: cena k poslednímu dni ≤ to / cena k poslednímu dni ≤ from (jinak k prvnímu dalšímu) − 1.
   *  from/to: 'YYYY-MM-DD' | Date | null (null = začátek / konec dat). null, když data chybí
   *  nebo historie začíná víc než 14 dní po `from`. Před load() vrací null. */
  function ret(sym, from, to) {
    if (!data) return null;
    const v = data.s[sym]; if (!v || !idx.length) return null;
    const f = toIso(from) || idx[0], t = toIso(to) || idx[idx.length - 1];
    if (f > t) return null;
    let i = toIso(from) ? lastAt(v, f) : -1; if (i < 0) i = firstAt(v, f);   // základ = poslední cena k začátku období
    const j = lastAt(v, t);
    if (i < 0 || j < 0 || j <= i) return null;
    if (toIso(from) && (new Date(idx[i]) - new Date(f)) / DAY > 14) return null;
    return v[j] / v[i] - 1;
  }
  /** Řada [[datum, cena], …] pro graf (bez null). */
  function series(sym, from, to) {
    if (!data || !data.s[sym]) return [];
    const v = data.s[sym], f = toIso(from) || '', t = toIso(to) || '9999';
    const out = [];
    for (let i = lowerBound(idx, f); i < idx.length && idx[i] <= t; i++) if (v[i] != null) out.push([idx[i], v[i]]);
    return out;
  }
  INV.closes = { load, ret, series, get data() { return data; }, get dates() { return idx || []; } };

  // ---------------- období ----------------
  let range = null;   // {key, from, to}
  const lastDate = () => (idx && idx.length ? new Date(idx[idx.length - 1]) : new Date());
  function presetFrom(key, end) {
    const d = new Date(end);
    const m = { '1T': () => d.setDate(d.getDate() - 7), '1M': () => d.setMonth(d.getMonth() - 1), '3M': () => d.setMonth(d.getMonth() - 3),
      '6M': () => d.setMonth(d.getMonth() - 6), '1R': () => d.setFullYear(d.getFullYear() - 1), '2R': () => d.setFullYear(d.getFullYear() - 2),
      '3R': () => d.setFullYear(d.getFullYear() - 3), '5R': () => d.setFullYear(d.getFullYear() - 5), '10R': () => d.setFullYear(d.getFullYear() - 10),
      'YTD': () => { d.setMonth(0, 1); d.setDate(0); } };   // YTD: od posledního dne minulého roku
    if (key === 'Max') return null;
    if (!m[key]) return null;
    m[key](); return d;
  }
  /** Skutečné {from, to} pro výpočet (ISO nebo null). */
  function bounds() {
    if (!range) return { from: null, to: null };
    let from = toIso(range.from), to = toIso(range.to);
    if (!from && range.key && range.key !== 'custom' && range.key !== 'Max') {
      let d = null;
      try { d = U.rangeFrom ? U.rangeFrom(range, lastDate()) : null; } catch { d = null; }
      from = toIso(d || presetFrom(range.key, lastDate()));
    }
    return { from, to };
  }
  const yr = new Date().getFullYear();
  const dShort = (s, withY) => { const d = new Date(s); return `${d.getDate()}. ${d.getMonth() + 1}.${withY ? ' ' + d.getFullYear() : ''}`; };
  function label() {
    if (!range) return 'Vlastní období';
    if (range.key && range.key !== 'custom') return `Vlastní (${range.key})`;
    const { from, to } = bounds();
    if (!from && !to) return 'Vlastní období';
    const fy = from ? new Date(from).getFullYear() : null, ty = to ? new Date(to).getFullYear() : yr;
    const withY = fy !== ty || ty !== yr;
    return `Vlastní (${from ? dShort(from, withY) : 'začátek'}–${to ? dShort(to, withY) : 'dnes'})`;
  }
  function describe() {
    const { from, to } = bounds();
    const dl = s => (U.dcz ? U.dcz(s) : s);
    return `Výnos za vybrané období (${from ? 'od ' + dl(from) : 'od začátku dat'} ${to ? 'do ' + dl(to) : 'do dneška'}), v měně titulu, `
      + 'vč. dividend tam, kde jsou k dispozici. Období vybereš nad tabulkou. Starší data než 2 roky jsou po týdnech.';
  }

  // ---------------- překreslení tabulky ----------------
  function redraw() {
    if (typeof INV.redrawList === 'function') { INV.redrawList(); return; }
    const chip = document.querySelector('#chips .chip.active[data-g]');   // klik na aktivní skupinu = draw()
    if (chip) { chip.click(); return; }
    INV.addColumn(col);   // registrace sloupce po vykreslení překreslí tabulku (jádro)
  }
  let failed = false;
  function ensureLoaded() {
    if (data || failed) return;
    load().then(() => { syncBar(); redraw(); })
      .catch(e => { failed = true; console.warn('cols_custom:', e.message); syncBar(); redraw(); });
  }

  // ---------------- sloupec ----------------
  // s výchozím obdobím 1R by jen opakoval sloupec „1R“ → zapnutý je, jen když si člověk vybral jiné období
  let chosen = false;
  try {
    // dřív se výchozí období (1R, pak 3R) uložilo samo bez volby člověka → jednou ho zapomenout
    const first = !localStorage.getItem('inv.cols.v3');
    if (first && ['1R', '3R'].includes(JSON.parse(localStorage.getItem(PKEY))?.key)) localStorage.removeItem(PKEY);
    const k = JSON.parse(localStorage.getItem(PKEY))?.key; chosen = !!k && k !== '1R';
    const cols = JSON.parse(localStorage.getItem('inv.cols'));
    if (first && Array.isArray(cols) && !chosen) localStorage.setItem('inv.cols', JSON.stringify(cols.filter(c => c !== 'ret_custom')));
    localStorage.removeItem('inv.cols.v2'); localStorage.setItem('inv.cols.v3', '1');
  } catch { }
  const col = {
    key: 'ret_custom', group: 'Výkonnost', type: 'pct', digits: 1, def: chosen, order: 55, mobile: false,
    get label() { return label(); },
    get title() { return describe(); },
    get(t) {
      if (!data) { ensureLoaded(); return null; }
      const { from, to } = bounds();
      return ret(t.symbol, from, to);
    },
    html(t) {
      if (!data) return failed ? '<span class="muted" title="Historie cen (closes.json) se nenačetla">–</span>' : '<span class="muted">…</span>';
      const v = col.get(t);
      return U.pct ? U.pct(v, 1) : (v == null ? '–' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + ' %');
    },
    cls(t) { const v = data ? col.get(t) : null; return v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : ''; }
  };
  INV.addColumn(col);

  // ---------------- výběr období nad tabulkou ----------------
  function css() {
    if (document.getElementById('cols-custom-css')) return;
    const st = document.createElement('style'); st.id = 'cols-custom-css';
    st.textContent = `.retc-bar{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .6rem;margin:.4rem 0 .5rem;padding:.4rem .6rem;border:1px solid var(--line);border-radius:8px;background:var(--card);font-size:.9em}
.retc-bar[hidden]{display:none}.retc-bar .retc-lbl{color:var(--muted)}.retc-bar input[type=date]{font:inherit;padding:.15rem .3rem;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
.retc-bar button{font:inherit;padding:.15rem .6rem;border:1px solid var(--line);border-radius:6px;background:var(--chip);color:var(--fg);cursor:pointer}.retc-bar .retc-err{color:var(--warn)}`;
    document.head.appendChild(st);
  }
  function setRange(r) {
    const prev = JSON.stringify(range);
    range = r ? { key: r.key || 'custom', from: toIso(r.from), to: toIso(r.to) } : null;
    if (JSON.stringify(range) !== prev && data) redraw();
    const l = document.querySelector('#retc-bar .retc-cur'); if (l) l.textContent = label();
  }
  function fallbackPicker(el) {
    let saved = null; try { saved = JSON.parse(localStorage.getItem(PKEY)); } catch { saved = null; }
    const end = new Date(), start = new Date(); start.setFullYear(start.getFullYear() - 1);
    const r0 = saved && saved.key === 'custom' ? saved : { key: 'custom', from: iso(start), to: null };
    el.innerHTML = `<label>Od <input type="date" class="retc-from" value="${esc(r0.from || '')}"></label>
      <label>Do <input type="date" class="retc-to" value="${esc(r0.to || iso(end))}"></label> <button type="button" class="retc-go">Použít</button>`;
    const apply = () => {
      const f = el.querySelector('.retc-from').value || null, t = el.querySelector('.retc-to').value || null;
      const r = { key: 'custom', from: f, to: t && t < iso(new Date()) ? t : null };
      localStorage.setItem(PKEY, JSON.stringify(r)); setRange(r);
    };
    el.querySelector('.retc-go').onclick = apply;
    setRange(r0);
  }
  let obs = null;
  function syncBar() {
    const bar = document.getElementById('retc-bar'), tbl = document.getElementById('tbl');
    if (!bar || !tbl) return;
    const vis = !!tbl.querySelector('th[data-k="ret_custom"]');
    bar.hidden = !vis;
    const err = bar.querySelector('.retc-err');
    if (err) err.textContent = failed ? 'Historie cen se nenačetla – sloupec je prázdný.' : '';
    if (vis) ensureLoaded();
  }
  function mountBar(app) {
    const tbl = (app || document).querySelector('#tbl');
    if (!tbl || document.getElementById('retc-bar')) { syncBar(); return; }
    css();
    const bar = document.createElement('div'); bar.id = 'retc-bar'; bar.className = 'retc-bar'; bar.hidden = true;
    bar.innerHTML = '<span class="retc-lbl">Sloupec „<b class="retc-cur"></b>“ – období:</span><span class="retc-pick"></span><span class="retc-err small"></span>';
    const box = tbl.closest('.scroll') || tbl;
    box.parentNode.insertBefore(bar, box);
    const pick = bar.querySelector('.retc-pick');
    let ok = false;
    if (typeof U.periodPicker === 'function') {
      try {
        U.periodPicker(pick, { presets: ['1M', '3M', '6M', 'YTD', '1R', '3R', '5R', 'Max'], value: '3R', key: PKEY, onChange: setRange });
        ok = true;
      } catch (e) { console.warn('cols_custom: periodPicker', e); }
    }
    if (!ok) fallbackPicker(pick);
    bar.querySelector('.retc-cur').textContent = label();
    if (obs) obs.disconnect();
    obs = new MutationObserver(syncBar);
    obs.observe(tbl, { childList: true });
    syncBar();
  }
  if (typeof INV.addListHook === 'function') INV.addListHook(app => mountBar(app));
  else if (Array.isArray(INV.listHooks)) INV.listHooks.push(app => mountBar(app));
})();
