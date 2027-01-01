/* Moje tickery – statický frontend (bez buildu, bez frameworku).
 * Data: data/summary.json, data/t/<SYMBOL>.json, data/fx.json (generuje pipeline v GitHub Actions).
 */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safe = s => s.replace(/[^A-Za-z0-9.\-]/g, '_');
const LS = { group: 'inv.group', sort: 'inv.sort', cols: 'inv.cols', colsSeen: 'inv.cols.seen', colsMob: 'inv.cols.m' };

// ---------- formátování ----------
const nf = (d = 2) => new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => v == null || isNaN(v) ? '–' : nf(d).format(v);
const fmtPx = v => v == null ? '–' : fmt(v, Math.abs(v) >= 1000 ? 0 : Math.abs(v) < 1 ? 4 : 2);
const pct = (v, d = 1, sign = true) => v == null || isNaN(v) ? '–' : (sign && v > 0 ? '+' : '') + nf(d).format(v * 100) + ' %';
const cls = v => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '';
const pctTd = (v, d = 1, extra = '') => `<td class="num ${cls(v)} ${extra}">${pct(v, d)}</td>`;
const czk = (v, d = 0) => v == null || isNaN(v) ? '–' : `${nf(d).format(v)} Kč`;
const big = v => v == null ? '–' : Math.abs(v) >= 1e12 ? fmt(v / 1e12, 2) + ' bil.' : Math.abs(v) >= 1e9 ? fmt(v / 1e9, 1) + ' mld.' : Math.abs(v) >= 1e6 ? fmt(v / 1e6, 1) + ' mil.' : fmt(v, 0);
const ago = iso => { const h = (Date.now() - new Date(iso)) / 36e5; return h < 1 ? 'před chvílí' : h < 24 ? `před ${Math.round(h)} h` : `před ${Math.round(h / 24)} d`; };
const dcz = s => s ? new Date(s).toLocaleDateString('cs-CZ') : '–';

function spark(vals, w = 90, h = 26, full = 0) {
  if (!vals || vals.length < 2) return '';
  const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
  const n = vals.length - 1, span = Math.max(n, full);   // full = kolik bodů má celé období; kratší historie zabere jen konec
  const pts = vals.map((v, i) => `${((span - n + i) / span * w).toFixed(1)},${(h - 2 - (v - mn) / r * (h - 4)).toFixed(1)}`).join(' ');
  const col = vals.at(-1) >= vals[0] ? 'var(--up)' : 'var(--down)';
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${col}" stroke-width="1.5" points="${pts}"/></svg>`;
}

// ---------- výběr období (INV.util.periodPicker / rangeFrom) ----------
/** 'YYYY-MM-DD' z Date nebo řetězce. Date přesně o půlnoci UTC (výstup rangeFrom) → UTC datum, jinak místní. */
function isoDate(d) {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const x = d instanceof Date ? d : new Date(d); if (isNaN(x)) return null;
  if (!x.getUTCHours() && !x.getUTCMinutes() && !x.getUTCSeconds() && !x.getUTCMilliseconds()) return x.toISOString().slice(0, 10);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
/** ISO datum posunuté zpět o y let, mo měsíců a dd dní (31. 3. − 1 měsíc = 28./29. 2.) */
function isoBack(iso, y = 0, mo = 0, dd = 0) {
  const [Y, M, D] = iso.split('-').map(Number), tm = (Y - y) * 12 + (M - 1) - mo, Y2 = Math.floor(tm / 12), M2 = tm - Y2 * 12;
  const last = new Date(Date.UTC(Y2, M2 + 1, 0)).getUTCDate();
  return new Date(Date.UTC(Y2, M2, Math.min(D, last)) - dd * 864e5).toISOString().slice(0, 10);
}
/** Začátek předvolby ('1T','1M','3M','6M','YTD','1R','3R','5R','10R','Max'; i 1W/1Y/5D) zpět od endIso; Max → null */
function presetFrom(k, endIso) {
  if (!endIso || k === 'Max') return null;
  if (k === 'YTD') return `${endIso.slice(0, 4) - 1}-12-31`;   // základ = poslední cena minulého roku
  const m = /^(\d+)([DTWMRY])$/.exec(k || ''); if (!m) return null;
  const n = +m[1];
  return { D: () => isoBack(endIso, 0, 0, n), T: () => isoBack(endIso, 0, 0, 7 * n), W: () => isoBack(endIso, 0, 0, 7 * n),
    M: () => isoBack(endIso, 0, n), R: () => isoBack(endIso, n), Y: () => isoBack(endIso, n) }[m[2]]();
}
const PERIOD_WORDS = { D: ['den', 'dny', 'dní'], T: ['týden', 'týdny', 'týdnů'], W: ['týden', 'týdny', 'týdnů'], M: ['měsíc', 'měsíce', 'měsíců'], R: ['rok', 'roky', 'let'], Y: ['rok', 'roky', 'let'] };
function periodTitle(k) {
  if (k === 'YTD') return 'Od začátku roku'; if (k === 'Max') return 'Celá historie';
  const m = /^(\d+)([DTWMRY])$/.exec(k || ''); if (!m) return k;
  const n = +m[1], w = PERIOD_WORDS[m[2]]; return `${n} ${n === 1 ? w[0] : n < 5 ? w[1] : w[2]}`;
}
/** Začátek období jako Date (půlnoc UTC). range = {key, from, to} nebo jen klíč předvolby.
 *  Předvolby se počítají zpět od lastDate (Date|'YYYY-MM-DD', výchozí dnes), 'custom' = range.from; Max/neznámé → new Date(0). */
function rangeFrom(range, lastDate) {
  const k = typeof range === 'string' ? range : range?.key;
  const iso = k === 'custom' ? range.from : presetFrom(k, isoDate(lastDate || new Date()));
  return iso ? new Date(iso + 'T00:00:00Z') : new Date(0);
}
/** Volba období: předvolby + „Vlastní…“ (Od/Do). Viz INV.util.periodPicker v brief/contracts.
 *  opt: {presets, value='1R', key (localStorage), onChange(range), min:'YYYY-MM-DD' (nejstarší datum v datech), label}
 *  range = {key, from, to}; u předvoleb from dopočítané ke dnešku (Max → null), to = null (= dnes).
 *  Vrací {el, get(), set(rangeOrKey, silent)}. onChange se volá hned po vykreslení a po každé změně. */
function periodPicker(el, opt = {}) {
  if (typeof el === 'string') el = $(el);
  if (!el) return null;
  const presets = opt.presets?.length ? opt.presets : ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'];
  const today = () => isoDate(new Date());
  const okIso = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const norm = v => {
    if (typeof v === 'string') v = { key: v };
    if (!v || typeof v !== 'object') return null;
    if (v.key === 'custom') return okIso(v.from) && (v.to == null || (okIso(v.to) && v.to > v.from)) ? { key: 'custom', from: v.from, to: v.to || null } : null;
    return presets.includes(v.key) ? { key: v.key, from: presetFrom(v.key, today()), to: null } : null;
  };
  let cur = (opt.key && norm(lsJSON(opt.key, null))) || norm(opt.value) || norm(presets.includes('1R') ? '1R' : presets[0]);
  const fmtD = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('cs-CZ') : 'dnes';
  el.innerHTML = `<span class="pp" role="group" aria-label="Období">${opt.label ? `<span class="small muted">${esc(opt.label)}</span>` : ''}
    ${presets.map(k => `<button type="button" data-pp="${esc(k)}" title="${esc(periodTitle(k))}">${esc(k)}</button>`).join('')}
    <button type="button" data-pp="custom" class="pp-c" title="Zvolit vlastní období (od – do)">Vlastní…</button>
    <span class="pp-form" hidden><label>Od <input type="date" class="pp-from" required></label><label>Do <input type="date" class="pp-to" title="prázdné = dnes"></label><button type="button" class="primary pp-ok">Použít</button><button type="button" class="pp-x" title="Zavřít" aria-label="Zavřít">✕</button><span class="pp-err small down" role="alert"></span></span></span>`;
  const box = el.querySelector('.pp'), form = box.querySelector('.pp-form'), fIn = box.querySelector('.pp-from'), tIn = box.querySelector('.pp-to'), err = box.querySelector('.pp-err');
  const paint = () => {
    box.querySelectorAll('[data-pp]').forEach(b => b.classList.toggle('on', b.dataset.pp === cur.key));
    const c = box.querySelector('.pp-c');
    c.textContent = cur.key === 'custom' ? `${fmtD(cur.from)} – ${fmtD(cur.to)}` : 'Vlastní…';
    c.title = cur.key === 'custom' ? 'Vlastní období – klikni pro změnu' : 'Zvolit vlastní období (od – do)';
  };
  const emit = (silent, save = true) => { paint(); if (opt.key && save) try { localStorage.setItem(opt.key, JSON.stringify(cur)); } catch { } if (!silent && opt.onChange) try { opt.onChange({ ...cur }); } catch (e) { console.error('periodPicker:', e); } };
  const openForm = () => {
    form.hidden = false; err.textContent = '';
    fIn.max = tIn.max = today(); if (opt.min) fIn.min = tIn.min = opt.min;
    fIn.value = cur.from || opt.min || ''; tIn.value = cur.to || '';
    fIn.focus({ preventScroll: true });
  };
  const apply = () => {
    const f = fIn.value, t = tIn.value || null;
    if (!okIso(f)) { err.textContent = 'Vyplň datum „Od“.'; return; }
    if (t && !okIso(t)) { err.textContent = 'Neplatné datum „Do“.'; return; }
    if (f >= (t || today())) { err.textContent = t ? '„Od“ musí být dřív než „Do“.' : '„Od“ musí být v minulosti.'; return; }
    cur = { key: 'custom', from: f, to: t && t < today() ? t : null }; form.hidden = true; emit();
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation();
    if (b.classList.contains('pp-ok')) return apply();
    if (b.classList.contains('pp-x')) { form.hidden = true; return; }
    const k = b.dataset.pp; if (!k) return;
    if (k === 'custom') { form.hidden ? openForm() : (form.hidden = true); return; }
    form.hidden = true; cur = norm(k); emit();
  });
  form.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } else if (e.key === 'Escape') form.hidden = true; });
  emit(false, false);   // výchozí hodnotu neukládat, člověk ji nevybral
  return {
    el: box,
    get: () => ({ ...cur }),
    set(v, silent = false) { const n = norm(v); if (n) { cur = n; form.hidden = true; emit(silent); } return !!n; },
  };
}

// ---------- data ----------
const cache = {};
async function getJSON(path) {
  if (cache[path]) return cache[path];
  const r = await fetch(path, { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (cache[path] = await r.json());
}
let S = null; // summary
const repo = () => S?.repo || (location.hostname.endsWith('github.io') ? `${location.hostname.split('.')[0]}/${location.pathname.split('/')[1]}` : null);

// ---------- router ----------
const routes = { '': viewList, t: viewTicker, kalendar: viewCalendar, makro: viewMacro, nastaveni: viewSettings };
// Návrat na stejné místo: každý záznam historie má své číslo (history.state.n) a k němu uloženou výšku posunu.
// Zpět/vpřed ji obnoví; odkaz „← přehled“ (data-back) obnoví poslední posun Přehledu. Nová stránka začíná nahoře.
history.scrollRestoration = 'manual';
const scrollAt = new Map();
let routeNo = 0, navN = Date.now(), curN = null, listY = 0, backToList = false, stopRestore = () => { };
/** Je vykreslení s číslem n pořád aktuální? (Mezitím mohl člověk přejít jinam.) */
const isCur = n => n === routeNo;
addEventListener('scroll', () => {
  if (curN == null) return;
  scrollAt.set(curN, scrollY); if (document.getElementById('tbl')) listY = scrollY;
}, { passive: true });
document.addEventListener('click', e => { if (e.target.closest?.('a[data-back]')) backToList = true; }, true);
function restoreScroll(y) {
  stopRestore();
  const t0 = performance.now(), ev = ['wheel', 'touchstart', 'keydown', 'mousedown']; let on = true;
  stopRestore = () => { on = false; ev.forEach(k => removeEventListener(k, stopRestore)); };
  ev.forEach(k => addEventListener(k, stopRestore, { passive: true }));
  (function step() {   // obsah (banner, sekce rozšíření) se dokresluje postupně
    if (!on) return;
    if (Math.abs(scrollY - y) > 1) window.scrollTo(0, y);
    performance.now() - t0 < 1500 ? setTimeout(step, 60) : stopRestore();
  })();
}
async function route() {
  const my = ++routeNo;
  stopRestore();
  const known = history.state?.n, y = known != null ? scrollAt.get(known) || 0 : backToList ? listY : 0;
  backToList = false;
  if (known == null) history.replaceState({ n: ++navN }, '');
  curN = null;
  const [r, arg] = location.hash.replace(/^#\/?/, '').split('/');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.r === r));
  const app = $('#app');
  const before = app.firstChild;
  const wait = setTimeout(() => { if (isCur(my) && app.firstChild === before) { app.innerHTML = '<p class="muted">Načítám…</p>'; window.scrollTo(0, 0); } }, 400);
  let started = false;
  const start = () => { clearTimeout(wait); if (started || !isCur(my)) return; started = true; curN = history.state?.n ?? null; y ? restoreScroll(y) : window.scrollTo(0, 0); };
  // posun nastavit hned, jak se objeví nový obsah (sekce rozšíření se dokreslují ještě chvíli potom)
  const mo = new MutationObserver(() => { if (app.firstChild !== before && !/^Načítám/.test(app.textContent)) { mo.disconnect(); start(); } });
  mo.observe(app, { childList: true });
  try {
    const p = (routes[r] || viewList)(app, decodeURIComponent(arg || ''), my);
    if (!routes[r] || r === '') {
      await p; start();
      for (const f of INV.listHooks) { if (!isCur(my)) return; try { await f(app, S); } catch (e) { console.error(e); } }
    } else { await p; start(); }
  }
  catch (e) {
    clearTimeout(wait); mo.disconnect(); console.error(e); if (!isCur(my)) return;
    app.innerHTML = errBox(e); $('#retry').onclick = route;
  }
}
// řádky, čipy a záhlaví jdou ovládat i z klávesnice
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('tr.click, .chip, th[data-k]')) { e.preventDefault(); e.target.click(); }
});
const errBox = e => `<div class="banner warn">${navigator.onLine === false ? 'Jsi bez připojení k internetu a tahle stránka ještě není uložená v zařízení.' : 'Data se teď nepodařilo načíst.'}
  <button id="retry">Zkusit znovu</button> <span class="small muted">(${esc(e.message)})</span></div>`;

// ---------- rozšíření (site/ext/*.js) ----------
// Každé rozšíření je samostatný soubor v site/ext/, registruje se přes window.INV.
// Seznam aktivních je v EXT; pro test lze přidat ?ext=jmeno,jmeno2 do URL.
// Načítají se v tomto pořadí (async=false) – glossary_a/_b musí běžet před glossary/terms/tooltip.
const EXT = ['search', 'live', 'lookthrough', 'dividends', 'risk',
  'secwarn', 'fundhist', 'czcorp', 'czmacro', 'etfprofile', 'heatmap', 'analyst', 'gold', 'newsbtc', 'quotes',
  'cols_perf', 'cols_fund', 'cols_events', 'variants', 'paky',
  'glossary_a', 'glossary_b', 'glossary', 'cols_custom', 'tooltip', 'terms'];
// Pořadí odkazů v menu (INV.addView vkládá podle něj); neznámé stránky jdou před Učebnici.
const NAV_ORDER = { '': 0, kalendar: 20, makro: 30, nasobene: 40, ucebnice: 90, nastaveni: 100 };
// ---------- registr sloupců tabulky na Přehledu (INV.addColumn) ----------
const COLGROUPS = ['Základ', 'Výkonnost', 'Riziko a technika', 'Ocenění', 'Fundamenty', 'Dividendy', 'Události a zprávy', 'Analytici', 'ETF', 'Ostatní'];
const COLTYPES = ['pct', 'pct_plain', 'num', 'px', 'czk', 'big', 'date', 'days', 'text', 'html'];
const COLMAP = new Map();   // key → definice sloupce
let listRedraw = null, listRedrawT = 0;
function colsSorted() { return [...COLMAP.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)); }
const INV = window.INV = {
  tickerSections: [], chartHooks: [], listHooks: [], macroSections: [], initHooks: [],
  /** Nová stránka #/key, volitelně odkaz v menu. fn(app, arg).
   *  Pozice v menu: pos (číslo) nebo NAV_ORDER[key], jinak 60 (za Makro, před Učebnici a ⚙). */
  addView(key, label, fn, nav = true, pos) {
    routes[key] = fn;
    if (nav && label && !document.querySelector(`#nav a[data-r="${key}"]`)) {
      const rank = k => NAV_ORDER[k] ?? 60;
      if (pos != null) NAV_ORDER[key] = +pos;
      const a = document.createElement('a'); a.href = `#/${key}`; a.dataset.r = key; a.textContent = label;
      const next = [...document.querySelectorAll('#nav a')].find(x => rank(x.dataset.r) > rank(key));
      $('#nav').insertBefore(a, next || null);
      const r = location.hash.replace(/^#\/?/, '').split('/')[0];
      a.classList.toggle('active', r === key);
    }
  },
  /** Sekce na detailu tickeru: fn(d, S) → html | {html, mount(el)} | Promise toho; vrátit '' = nic */
  addTickerSection(fn, order = 50) { this.tickerSections.push({ fn, order }); },
  /** Sekce na stránce Makro (nad dlaždicemi): fn(S) → html | {html, mount(el)} */
  addMacroSection(fn, order = 50) { this.macroSections.push({ fn, order }); },
  /** Po vykreslení přehledu: fn(app, S) – např. banner nahoře */
  addListHook(fn) { this.listHooks.push(fn); },
  /** Po každém sestavení grafu tickeru (ne v režimu porovnání): fn({chart, main, d, L, mode}) – např. main.createPriceLine(...) */
  addChartHook(fn) { this.chartHooks.push(fn); },
  /** Po načtení summary.json (před prvním vykreslením): fn(S) */
  onInit(fn) { this.initHooks.push(fn); },
  /** Sloupec tabulky na Přehledu (výběr „⚙ Sloupce“): {key, label, title, group, type, digits, get(t,S), html(t,S), def, order, mobile}.
   *  Navíc volitelně: cls(t,S) → třída buňky, tip(t,S) → tooltip buňky, sort:false = podle sloupce nejde třídit. */
  addColumn(def) {
    if (!def || !/^[a-z0-9_]+$/.test(def.key || '')) { console.warn('addColumn: neplatný key', def?.key); return; }
    if (COLMAP.has(def.key)) console.warn('addColumn: sloupec už existuje, přepisuji:', def.key);
    const dflt = { label: def.key, title: '', group: 'Ostatní', type: 'text', def: false, order: 50, mobile: false };
    for (const k in dflt) if (def[k] == null) def[k] = dflt[k];   // mutujeme objekt (zachová případné gettery, např. title)
    if (!COLGROUPS.includes(def.group)) def.group = 'Ostatní';
    if (!COLTYPES.includes(def.type)) def.type = 'text';
    COLMAP.set(def.key, def);
    if (listRedraw) { clearTimeout(listRedrawT); listRedrawT = setTimeout(() => listRedraw?.(), 0); }   // registrace po vykreslení
  },
  /** Všechny registrované sloupce (seřazené podle výchozího pořadí) */
  get columns() { return colsSorted(); },
  /** Předvolby výběru sloupců: název → seznam klíčů (neznámé klíče se ignorují); rozšíření mohou přidat vlastní */
  colPresets: {},
  get S() { return S; },
  util: {}
};
async function renderExt(list, el, ...args) {
  if (!el) return;
  for (const { fn } of [...list].sort((a, b) => a.order - b.order)) {
    try {
      const r = await fn(...args); if (!el.isConnected) return;   // mezitím otevřená jiná stránka → nic na ni nepsat
      if (!r) continue;
      const box = document.createElement('div'); box.className = 'ext';
      box.innerHTML = typeof r === 'string' ? r : r.html || ''; el.appendChild(box);
      if (r.mount) await r.mount(box);
    } catch (e) { console.error('rozšíření:', e); }
  }
}
function loadExt() {
  const extra = (new URLSearchParams(location.search).get('ext') || '').split(',').filter(x => /^[a-z0-9_-]+$/.test(x));
  return Promise.all([...new Set([...EXT, ...extra])].map(n => new Promise(res => {
    const sc = document.createElement('script'); sc.src = `ext/${n}.js`; sc.async = false; sc.onload = res;   // async=false → spouští se v pořadí EXT
    sc.onerror = () => { console.warn('rozšíření nenalezeno:', n); res(); }; document.head.appendChild(sc);
  })));
}

async function init() {
  try { S = await getJSON('data/summary.json'); }
  catch (e) {
    console.error(e); $('#app').innerHTML = errBox(e); $('#retry').onclick = () => location.reload();
    return;
  }
  const fx = S.fx || {};
  $('#fxbar').innerHTML = ['EUR', 'USD'].filter(c => fx[c]).map(c => `${c} ${fmt(fx[c], 3)}`).join(' · ') + (S.fx_date ? ` <span title="kurz ČNB">(ČNB ${dcz(S.fx_date)})</span>` : '');
  $('#gen').textContent = `Aktualizováno ${new Date(S.generated_at).toLocaleString('cs-CZ')} (${ago(S.generated_at)}).`;
  Object.assign(INV.util, { $, esc, safe, fmt, fmtPx, pct, cls, pctTd, czk, big, ago, dcz, spark, getJSON, fwdPe, repo, route, fxAt, staleBanner, LS, isIndex, isIndexRow, unitOf, listingsCell, periodPicker, rangeFrom, isoDate, presetFrom, ytdLabel });
  await loadExt();
  for (const f of INV.initHooks) { try { await f(S); } catch (e) { console.error(e); } }
  window.addEventListener('hashchange', route);
  route();
}

// zdroje dat česky (Nastavení, banner o výpadku)
const SRC_NAMES = { prices: 'Ceny', fx: 'Kurzy ČNB', sec: 'Výkazy a insideři (SEC)', events: 'Termíny výsledků a dividend', variants: 'Násobené produkty', macro: 'Dlaždice v Makru',
  lookthrough: 'Složení fondů', dividends: 'Dividendy', risk: 'Teploměr rizika', marketcal: 'Svátky burz a centrální banky', secwarn: 'Důležité události u firem', fundhist: 'Historie hospodaření a fondy',
  czcorp: 'Oznámení českých firem', czmacro: 'Česko, eurozóna a výnosové křivky', smartalerts: 'Hlídané události', etfprofile: 'Profily fondů', heatmap: 'Mapa sektorů', analyst: 'Odhady analytiků a loga',
  newsbtc: 'Důležité zprávy a Bitcoin', gold: 'Zlato v korunách', cols_perf: 'Sloupce: výkonnost', cols_fund: 'Sloupce: hospodaření', cols_events: 'Sloupce: události', closes: 'Ceny pro vlastní období', calendar: 'Kalendář', alerts: 'Vyhodnocení událostí' };
const srcName = k => SRC_NAMES[k.replace(/\.post$/, '')] || k;
function staleBanner() {
  const h = (Date.now() - new Date(S.generated_at)) / 36e5;
  // ceny hlásit, jen když jsou opravdu staré (jeden nepovedený pokus u jinak čerstvého titulu nikoho nezajímá)
  const old = s => { const m = S.tickers.find(t => t.symbol === s)?.m; return !m?.last_date || (Date.now() - new Date(m.last_date)) / 864e5 > 5; };
  const bad = Object.entries(S.sources || {}).filter(([, v]) => !v.ok).map(([k, v]) => [k, k === 'prices' ? (v.failed || []).filter(old) : v.failed || []])
    .filter(([k, f]) => k !== 'prices' || f.length).map(([k, f]) => srcName(k) + (f.length ? ` (${f.join(', ')})` : ''));
  let out = '';
  const wd = new Date().getDay();   // od soboty do pondělí se data aktualizují jen jednou
  if (h > (wd === 0 || wd === 1 || wd === 6 ? 66 : 36)) out += `<div class="banner warn">⚠ Data jsou ${Math.round(h / 24)} dní stará – automatická aktualizace asi neběží. Spustíš ji v ⚙ Nastavení → Aktualizovat.</div>`;
  if (bad.length) out += `<div class="banner warn">⚠ Při poslední aktualizaci selhalo: ${esc(bad.join('; '))}. Zobrazena poslední dobrá data.</div>`;
  return out;
}

// =============== PŘEHLED (watchlist) ===============
// Sloupce tabulky jsou v registru (INV.addColumn výše); uživatel je vybírá v panelu „⚙ Sloupce“.
// localStorage: inv.cols = viditelné klíče v pořadí (chybí = výchozí sloupce def:true podle order),
//   inv.cols.seen = klíče, které už tento prohlížeč viděl (nový sloupec s def:true se zapne jen jednou, pak ho lze skrýt),
//   inv.cols.m = ruční volba „ukazovat i na mobilu“ {key: true|false}.
// Mobil (< 760 px): sloupec dostane hide-m, pokud nemá mobile:true – ledaže ho uživatel zapnul zaškrtnutím přímo
// na úzkém displeji (pak se uloží „i na mobilu“). Ručně jde přepnout ikonou 📱 v panelu. Ticker je vždy první a vždy vidět.
const COL_NUM = new Set(['pct', 'pct_plain', 'num', 'px', 'czk', 'big', 'days']);
const lsJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const colVal = (c, t) => { try { const v = c.get ? c.get(t, S) : null; return v == null || (typeof v === 'number' && isNaN(v)) ? null : v; } catch { return null; } };
function colFmt(c, v) {
  if (v == null) return '–';
  const d = c.digits;
  switch (c.type) {
    case 'pct': case 'pct_plain': return pct(v, d ?? 1, c.type === 'pct');
    case 'px': return fmtPx(v);
    case 'czk': return czk(v, d ?? 0);
    case 'big': return big(v);
    case 'date': return dcz(v);
    case 'days': return fmt(v, d ?? 0) + ' d';
    case 'num': return fmt(v, d ?? 2);
    default: return esc(v);
  }
}
function colTd(c, t, mob) {
  const v = colVal(c, t), k = [COL_NUM.has(c.type) ? 'num' : '', mob ? '' : 'hide-m'];
  let inner, tip = '';
  try { inner = c.html ? c.html(t, S) : colFmt(c, v); } catch (e) { inner = '–'; console.error('sloupec', c.key, e); }
  if (c.type === 'pct' && !c.html) k.push(cls(v));
  try { if (c.cls) k.push(c.cls(t, S) || ''); if (c.tip) tip = c.tip(t, S) || ''; } catch { }
  return `<td class="${k.join(' ').trim()}"${tip ? ` title="${esc(tip)}"` : ''}>${inner ?? '–'}</td>`;
}
function evBadges(t) {
  const ev = t.events || {}, today = new Date().toISOString().slice(0, 10), evs = [];
  if (ev.earnings) evs.push(`<span class="badge" title="výsledky">📊 ${dcz(ev.earnings)}</span>`);
  if (ev.ex_div && ev.ex_div >= today) evs.push(`<span class="badge" title="ex-dividend">💰 ${dcz(ev.ex_div)}</span>`);
  if (t.insider?.buys) evs.push(`<span class="badge b-up" title="insider nákupy za 120 dní">👤 ${t.insider.buys}× nákup</span>`);
  if (t.warn?.length) evs.push(`<span class="badge warn" title="${esc(t.warn.join('; '))}">⚠</span>`);
  return evs.join('');
}
// Kde titul koupit: Xetra, Londýn, NYSE (config/burzy.yml). t.listings chybí = nedohledáno, prázdné items = na žádné z nich není.
function listingsByExchange(t) {
  const by = new Map();
  for (const x of t.listings?.items || []) by.set(x.exchange, [...(by.get(x.exchange) || []), x]);
  return [...by];
}
/** Index sám koupit nejde → burzy běžných ETF na něj; když žádné koupit nejde, tak násobených (lev: true). */
function indexListings(t) {
  if (!isIndexRow(t)) return { t };
  const items = xs => xs.flatMap(x => x.listings?.items || []), all = productsOf(t);
  const plain = items([...(t.index_name ? [t] : []), ...all.filter(x => x.leverage === 1)]), lev = items(all.filter(x => x.leverage !== 1));
  if (!all.length && isIndex(t)) return { t: {} };
  return { t: { listings: { items: plain.length ? plain : lev } }, lev: !plain.length && !!lev.length };
}
const listingsText = t => listingsByExchange(indexListings(t).t).map(([ex, xs]) => `${ex} ${xs.map(x => x.ticker).join(', ')}`).join('; ');
function listingsCell(row) {
  const { t, lev } = indexListings(row);
  if (!t.listings) return '–';
  if (!t.listings.items.length) return '<span class="muted small" title="Neobchoduje se na Xetře, v Londýně ani na NYSE">na žádné z nich</span>';
  return `<div class="lst">${lev ? '<div class="muted" title="Běžné ETF na tento index se na Xetře, v Londýně ani na NYSE neprodává">jen násobené:</div>' : ''}${listingsByExchange(t).map(([ex, xs]) => `<div><span class="muted">${esc(ex)}</span> ${xs.map(x => `<b title="${esc(`${ex}, ${x.currency}`)}">${esc(x.ticker)}</b>`).join(', ')}</div>`).join('')}</div>`;
}
function listingsDetail(t) {
  if (!t.listings) return '';
  const rows = listingsByExchange(t).map(([ex, xs]) => `<span><span class="muted">${esc(ex)}:</span> ${xs.map(x => `<b>${esc(x.ticker)}</b> <span class="muted small">${esc(x.currency)}</span>`).join(', ')}</span>`);
  return `<p class="lst-d"><span class="muted">Kde koupit</span> ${rows.length ? rows.join('') : '<span>Na Xetře, v Londýně ani na NYSE se neobchoduje.</span>'}${t.listings.note ? `<span class="small muted">${esc(t.listings.note)}</span>` : ''}</p>`;
}
/** „YTD“, na začátku ledna ještě „Rok 2026“ (pipeline drží ve všech řádcích jeden rok – summary.ytd_year). */
const ytdLabel = iso => { const y = iso ? +String(iso).slice(0, 4) : S?.ytd_year; return y && y !== new Date().getFullYear() ? `Rok ${y}` : 'YTD'; };
// základní sloupce (výchozí tabulka)
[
  { key: 'symbol', label: 'Ticker', title: 'Ticker a název (vždy zobrazen)', group: 'Základ', type: 'text', get: t => isIndexRow(t) ? t.index_name || t.name : t.symbol,
    html: t => isIndexRow(t)
      ? `<span class="sym" title="${esc(t.note || '')}">${esc(t.index_name || t.name)}</span><div class="nm">${isIndex(t) ? esc(t.symbol) : `kurz podle ETF ${esc(t.symbol)}`}</div>`
      : `<span class="sym">${esc(t.symbol)}</span><div class="nm">${esc(t.name)}</div>`, def: true, order: 0, mobile: true },
  { key: 'price', label: 'Cena', title: 'Poslední cena v měně titulu', group: 'Základ', type: 'px', get: t => t.m.price,
    html: t => `${fmtPx(t.m.price)} <span class="muted small">${esc(unitOf(t))}</span>`, def: true, order: 10, mobile: true },
  { key: 'listings', label: 'Kde koupit', title: 'Pod jakým tickerem se titul obchoduje na Xetře, v Londýně a na NYSE (včetně NYSE Arca)', group: 'Základ', type: 'text',
    get: t => listingsText(t) || null, html: listingsCell, def: true, order: 15 },
  { key: 'chg_1d', label: '1D', title: 'Změna za poslední obchodní den', group: 'Výkonnost', type: 'pct', digits: 2, get: t => t.m.chg_1d, def: true, order: 20, mobile: true },
  { key: 'ret_1m', label: '1M', title: 'Výnos za 1 měsíc (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_1m, def: true, order: 30 },
  { key: 'ret_ytd', get label() { return ytdLabel(); }, get title() { return `Výnos za rok ${S?.ytd_year || new Date().getFullYear()} (vč. dividend). Všechny řádky ukazují stejný rok; na nový se tabulka přepne, až se v něm začne obchodovat.`; }, group: 'Výkonnost', type: 'pct', get: t => t.m.ret_ytd, def: true, order: 40, mobile: true },
  { key: 'ret_1y', label: '1R', title: 'Výnos za 1 rok (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_1y, def: true, order: 50 },
  { key: 'ret_1y_czk', label: '1R v Kč', title: 'Výnos za 1 rok v Kč – zahrnuje i vliv kurzu (ČNB)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_1y_czk, def: true, order: 60 },
  { key: 'cagr_5y', label: '5R p.a.', title: 'Průměrný roční výnos za 5 let (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.cagr_5y, def: true, order: 70 },
  { key: 'dd', label: 'Od max.', title: 'Propad od historického maxima', group: 'Riziko a technika', type: 'pct_plain', digits: 0, get: t => t.m.dd_from_ath,
    cls: t => t.m.dd_from_ath < -0.2 ? 'down' : '', def: true, order: 80 },
  { key: 'pos', label: '52T rozpětí', title: 'Kde je cena v rozpětí 52 týdnů (vlevo minimum, vpravo maximum)', group: 'Riziko a technika', type: 'num', get: t => t.m.pos_52w,
    html: t => `<span class="bar52"><i style="left:calc(${(t.m.pos_52w ?? 0) * 100}% - 1px)"></i></span>`, tip: t => `52T: ${fmtPx(t.m.lo_52w)} – ${fmtPx(t.m.hi_52w)}`, def: true, order: 90 },
  { key: 'spark', label: '1 rok', title: 'Minigraf ceny za 1 rok', group: 'Výkonnost', type: 'html', get: t => t.m.ret_1y, html: t => spark(t.m.spark, 90, 26, 50), sort: false, def: true, order: 100 },
  { key: 'pe', label: 'P/E', title: 'Poměr cena / zisk', group: 'Ocenění', type: 'num', digits: 1, get: t => t.pe || null, def: true, order: 110 },
  { key: 'ev', label: 'Události', title: 'Nejbližší výsledky 📊, ex-dividend 💰, nákupy insiderů 👤, varování ⚠', group: 'Události a zprávy', type: 'html', asc: true,
    get: t => { const d0 = isoDate(new Date()); return [t.events?.earnings, t.events?.ex_div].filter(x => x && x >= d0).sort()[0] || null; }, html: evBadges, def: true, order: 120 },
].forEach(c => INV.addColumn(c));
Object.assign(INV.colPresets, {   // klíče ze sloupců rozšíření cols_*; chybějící se ignorují
  'Základ': ['symbol', 'price', 'chg_1d', 'ret_ytd', 'ret_1y', 'spark', 'ev'],
  'Výkonnost': ['symbol', 'price', 'chg_1d', 'ret_1w', 'ret_1m', 'ret_3m', 'ret_6m', 'ret_ytd', 'ret_1y', 'ret_1y_czk', 'cagr_3y', 'cagr_5y', 'cagr_10y', 'spark'],
  'Riziko': ['symbol', 'price', 'chg_1d', 'vol_1y', 'sharpe_1y', 'mdd', 'dd', 'beta_3y', 'rsi14', 'dist_sma200', 'pos'],
  'Ocenění': ['symbol', 'price', 'f_mcap', 'pe', 'f_pe_fwd', 'f_peg', 'f_ps', 'f_pb', 'f_ev_ebitda', 'f_fcf_yield', 'a_up', 'dd'],
  'Dividendy': ['symbol', 'price', 'dv_yld', 'dv_fwd_yld', 'dv_ttm', 'dv_g1', 'dv_g5', 'dv_streak', 'dv_freq', 'dv_ex', 'dv_pay', 'dv_wht', 'cz_dps_yld'],
});
const colsDefault = () => colsSorted().filter(c => c.def).map(c => c.key);
function colInsert(list, key) {   // vloží klíč podle výchozího pořadí (za poslední sloupec s menším/stejným order)
  const o = COLMAP.get(key).order; let i = list.length;
  while (i > 1 && (COLMAP.get(list[i - 1])?.order ?? -1e9) > o) i--;
  list.splice(i, 0, key); return list;
}
/** Viditelné sloupce (klíče v pořadí, jen registrované); Ticker vždy první. Doplní nové výchozí sloupce rozšíření. */
function colsVisible() {
  const saved = lsJSON(LS.cols, null);
  let vis;
  if (!Array.isArray(saved)) vis = colsDefault();
  else {
    const seen = new Set(lsJSON(LS.colsSeen, []));
    vis = saved.filter(k => COLMAP.has(k));
    const fresh = colsSorted().filter(c => !seen.has(c.key));
    if (fresh.length) { fresh.forEach(c => { if (c.def && !vis.includes(c.key)) colInsert(vis, c.key); }); colsSave(vis); }
  }
  return ['symbol', ...vis.filter((k, i) => k !== 'symbol' && vis.indexOf(k) === i)];
}
function colsSave(vis) {   // klíče rozšíření, které teď nejsou načtené, v uloženém seznamu zůstanou
  const saved = lsJSON(LS.cols, []);
  const absent = Array.isArray(saved) ? saved.filter(k => !COLMAP.has(k)) : [];
  localStorage.setItem(LS.cols, JSON.stringify([...new Set(['symbol', ...vis, ...absent])]));
  localStorage.setItem(LS.colsSeen, JSON.stringify([...new Set([...lsJSON(LS.colsSeen, []), ...COLMAP.keys()])]));
}
const colMob = c => c.key === 'symbol' || (lsJSON(LS.colsMob, {})[c.key] ?? !!c.mobile);
const narrow = () => matchMedia('(max-width: 760px)').matches;

// Páková varianta firmy z watchlistu (variant_of) není řádkem Přehledu – ukáže se na detailu firmy (ext/variants.js).
const isListed = t => !t.variant_of || !S.tickers.some(x => x.symbol === t.variant_of);
/** Čistý index (^GSPC…, Yahoo type INDEX) – hodnota je v bodech, ne v penězích. */
const isIndex = t => !!t && (String(t.symbol || '').startsWith('^') || String(t.type).toUpperCase() === 'INDEX');
const grpOf = t => t.group || 'Ostatní';
/** Řádek „index v širším smyslu“: čistý index, nebo ETF, které index či téma zastupuje (index_name ve watchlistu). */
const isIndexRow = t => isIndex(t) || !!t?.index_name;
const unitOf = t => isIndex(t) ? 'bodů' : t.currency || '';
const productsOf = t => S.tickers.filter(x => x.variant_of === t.symbol);
function viewList(app) {
  const listed = S.tickers.filter(isListed);
  const groups = [...new Set(listed.map(grpOf))];   // jen skupiny, které mají na Přehledu aspoň jeden řádek
  let g = localStorage.getItem(LS.group) || 'Vše';
  if (g !== 'Vše' && !groups.includes(g)) g = 'Vše';
  let [sk, sd] = (localStorage.getItem(LS.sort) || 'group:1').split(':');
  sd = +sd < 0 ? -1 : 1;
  let panelOpen = false;
  const syncChips = () => $('#chips').querySelectorAll('.chip').forEach(c => c.classList.toggle('active',
    c.dataset.g === g || (c.id === 'bygroup' && sk === 'group') || (c.id === 'colbtn' && panelOpen)));
  const draw = () => {
    const all = colsVisible().map(k => COLMAP.get(k)), vis = narrow() ? all.filter(colMob) : all;   // na mobilu se skryté sloupce ani nepočítají
    const mob = new Map(vis.map(c => [c.key, colMob(c)]));
    if (sk !== 'group' && !all.some(c => c.key === sk && c.sort !== false)) {   // třídicí sloupec je skrytý → podle skupin
      sk = 'group'; sd = 1; localStorage.setItem(LS.sort, 'group:1'); syncChips();
    }
    let rows = listed.filter(t => g === 'Vše' || grpOf(t) === g);
    const gi = t => groups.indexOf(grpOf(t));   // pořadí skupin jako ve watchlistu
    const sc = COLMAP.get(sk), key = new Map(rows.map(t => [t, sk === 'group' ? gi(t) * 1000 + S.tickers.indexOf(t) : colVal(sc, t)]));
    rows = [...rows].sort((a, b) => {
      const x = key.get(a), y = key.get(b);
      return (x == null) - (y == null) || (x == null ? 0 : (typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'cs') : x - y) * sd);
    });
    const body = [];
    let lastG = null;
    for (const t of rows) {
      if (sk === 'group' && g === 'Vše' && grpOf(t) !== lastG) { lastG = grpOf(t); body.push(`<tr class="grp"><td colspan="${vis.length}">${esc(lastG)}</td></tr>`); }
      body.push(`<tr class="click" tabindex="0" data-s="${esc(t.symbol)}">${vis.map(c => colTd(c, t, mob.get(c.key))).join('')}</tr>`);
    }
    const tbl = $('#tbl'), act = tbl.contains(document.activeElement) ? document.activeElement : null;   // fokus klávesnice přežije překreslení
    tbl.innerHTML = `<thead><tr>${vis.map(c => `<th data-k="${c.key}" ${c.sort === false ? '' : 'tabindex="0"'} class="${mob.get(c.key) ? '' : 'hide-m'} ${sk === c.key ? 'sorted' + (sd > 0 ? ' asc' : '') : ''} ${c.sort === false ? 'nosort' : ''}" title="${esc(c.title)}">${esc(c.label)}${c.key === 'symbol' ? '' : '<span class="colx" title="Skrýt sloupec">×</span>'}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody>`;
    if (act) [...tbl.querySelectorAll('th[data-k],tr.click')].find(x => x.tagName === act.tagName && x.dataset.k === act.dataset.k && x.dataset.s === act.dataset.s)?.focus({ preventScroll: true });
    fitTable();
    tbl.tHead.onclick = e => {
      const th = e.target.closest('th'), k = th?.dataset.k, c = COLMAP.get(k); if (!c) return;
      if (e.target.classList.contains('colx')) { setVis(colsVisible().filter(x => x !== k)); return; }
      if (c.sort === false) return;
      if (sk === k) sd = -sd; else { sk = k; sd = k === 'symbol' || c.type === 'text' || c.asc ? 1 : -1; }
      localStorage.setItem(LS.sort, `${sk}:${sd}`); syncChips(); draw();
    };
    tbl.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => location.hash = '#/t/' + encodeURIComponent(tr.dataset.s));
    $('#colnote').innerHTML = `Výnosy jsou celkové (vč. dividend) v měně titulu${vis.some(c => c.key === 'ret_1y_czk') ? '; „1R v Kč“ zahrnuje i vliv kurzu (ČNB)' : ''}.
      Klikni na řádek pro detail, na záhlaví pro třídění; sloupce vybereš v „⚙ Sloupce“ (popis sloupce ukáže najetí myší na záhlaví). Ticker přidáš v poli nad tabulkou.`;
  };
  const setVis = keys => { colsSave(keys.filter(k => k !== 'symbol')); draw(); panel(); };
  // ---------- panel výběru sloupců ----------
  const panel = () => {
    const el = $('#colpanel'); if (!el) return;
    el.hidden = !panelOpen; if (!panelOpen) return;
    if (!el.firstChild) {
      el.innerHTML = `<div class="colbar"><input id="colq" type="search" placeholder="Hledat sloupec…" aria-label="Hledat sloupec">
        <span class="small muted">Předvolby:</span> <button data-preset="" title="Výchozí sloupce">Výchozí</button>
        ${Object.keys(INV.colPresets).map(n => `<button data-preset="${esc(n)}">${esc(n)}</button>`).join('')}
        <button id="colclose" class="primary">Hotovo</button></div><div id="colbody"></div>`;
      $('#colq', el).oninput = panel;
      el.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.id === 'colclose') { panelOpen = false; syncChips(); panel(); return; }
        if (b.dataset.preset === '') { [LS.cols, LS.colsSeen, LS.colsMob].forEach(k => localStorage.removeItem(k)); draw(); panel(); return; }
        if (b.dataset.preset) { setVis((INV.colPresets[b.dataset.preset] || []).filter(k => COLMAP.has(k))); return; }
        const k = b.dataset.k, vis = colsVisible(), i = vis.indexOf(k);
        if (b.dataset.act === 'rm') setVis(vis.filter(x => x !== k));
        else if (b.dataset.act === 'up' && i > 1) { vis.splice(i, 1); vis.splice(i - 1, 0, k); setVis(vis); }
        else if (b.dataset.act === 'down' && i > 0 && i < vis.length - 1) { vis.splice(i, 1); vis.splice(i + 1, 0, k); setVis(vis); }
        else if (b.dataset.act === 'mob') { const o = lsJSON(LS.colsMob, {}); o[k] = !colMob(COLMAP.get(k)); localStorage.setItem(LS.colsMob, JSON.stringify(o)); draw(); panel(); }
      };
      el.onchange = e => {
        const k = e.target.dataset?.k; if (!k || e.target.type !== 'checkbox') return;
        const vis = colsVisible().filter(x => x !== k);
        if (e.target.checked && narrow()) { const o = lsJSON(LS.colsMob, {}); o[k] = true; localStorage.setItem(LS.colsMob, JSON.stringify(o)); }
        setVis(e.target.checked ? colInsert(vis, k) : vis);
      };
      let drag = null;   // přetažení v seznamu zobrazených (desktop)
      el.ondragstart = e => { drag = e.target.closest('li[data-k]')?.dataset.k; e.dataTransfer.effectAllowed = 'move'; };
      el.ondragover = e => { if (drag && e.target.closest('li[data-k]')) e.preventDefault(); };
      el.ondrop = e => {
        const li = e.target.closest('li[data-k]'); if (!drag || !li) return; e.preventDefault();
        const vis = colsVisible().filter(x => x !== drag), r = li.getBoundingClientRect();
        let i = vis.indexOf(li.dataset.k); if (i < 0) i = vis.length - 1;
        if (e.clientY > r.top + r.height / 2) i++;
        vis.splice(Math.max(1, i), 0, drag); drag = null; setVis(vis);
      };
    }
    const vis = colsVisible(), q = $('#colq', el).value.trim().toLowerCase();
    const all = colsSorted().filter(c => !q || `${c.key} ${c.label} ${c.title} ${c.group}`.toLowerCase().includes(q));
    const li = (c, i) => `<li data-k="${c.key}" ${i ? 'draggable="true"' : 'class="fixed"'}><span class="grip" aria-hidden="true">${i ? '≡' : ''}</span>
      <span class="lab" title="${esc(c.title)}">${esc(c.label)} <span class="muted small">${esc(c.group)}</span></span>
      ${i ? `<button data-act="up" data-k="${c.key}" title="Posunout doleva" ${i < 2 ? 'disabled' : ''}>↑</button><button data-act="down" data-k="${c.key}" title="Posunout doprava" ${i === vis.length - 1 ? 'disabled' : ''}>↓</button>
      <button data-act="mob" data-k="${c.key}" class="${colMob(c) ? 'on' : 'off'}" title="${colMob(c) ? 'Ukazuje se i na mobilu – kliknutím skrýt na úzkém displeji' : 'Na mobilu skrytý – kliknutím ukazovat i na mobilu'}">📱</button>
      <button data-act="rm" data-k="${c.key}" title="Skrýt sloupec">✕</button>` : '<span class="small muted">vždy</span>'}</li>`;
    $('#colbody', el).innerHTML = `<div class="colcols"><div><h3>Zobrazené (${vis.length}) – pořadí zleva doprava</h3><ol class="colvis">${vis.map((k, i) => li(COLMAP.get(k), i)).join('')}</ol></div>
      <div><h3>Všechny sloupce (${COLMAP.size})</h3><div class="colgrp">${COLGROUPS.map(gr => {
        const cs = all.filter(c => c.group === gr); if (!cs.length) return '';
        return `<fieldset><legend>${esc(gr)}</legend>${cs.map(c => `<label title="${esc(c.title)}"><input type="checkbox" data-k="${c.key}" ${vis.includes(c.key) ? 'checked' : ''} ${c.key === 'symbol' ? 'disabled' : ''}>
          <b>${esc(c.label)}</b> <span class="muted small">${esc(c.title)}</span></label>`).join('')}</fieldset>`;
      }).join('') || '<p class="muted">Nic nenalezeno.</p>'}</div></div></div>`;
  };
  const cards = () => {
    const movers = listed.filter(t => t.m.chg_1d != null && !isIndexRow(t)).sort((a, b) => Math.abs(b.m.chg_1d) - Math.abs(a.m.chg_1d)).slice(0, 4), d0 = isoDate(new Date());
    const day = d => d === d0 ? 'dnes' : d ? new Date(d + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' }) : '';
    return movers.map(t => `<a class="card" href="#/t/${encodeURIComponent(t.symbol)}"><div class="k">${esc(t.symbol)} · ${day(t.m.last_date)}</div><div class="v ${cls(t.m.chg_1d)}">${pct(t.m.chg_1d, 2)}</div><div class="small muted">${fmtPx(t.m.price)} ${esc(t.currency || '')}</div></a>`).join('')
      + S.macro.slice(0, 2).map(x => { const t = S.tickers.find(y => y.symbol === x.symbol)?.m, v = t?.price ?? x.value, c = t?.chg_1d ?? x.chg;
        return `<a class="card" href="#/makro"><div class="k">${esc(x.name)}</div><div class="v">${fmt(v, x.unit === '%' ? 2 : 0)}${x.unit === '%' ? ' %' : ''}</div><div class="small ${cls(c)}">${x.unit === '%' ? fmt(c, 2) + ' p.b.' : pct(c, 2)}</div></a>`; }).join('');
  };
  app.innerHTML = staleBanner() + `
    <div class="cards" id="movers">${cards()}</div>
    <div class="chips" id="chips">${['Vše', ...groups].map(x => `<span role="button" tabindex="0" class="chip ${x === g ? 'active' : ''}" data-g="${esc(x)}">${esc(x)}</span>`).join('')}
      <span role="button" tabindex="0" class="chip ${sk === 'group' ? 'active' : ''}" id="bygroup" title="seskupit podle skupin">⇅ skupiny</span>
      <span role="button" tabindex="0" class="chip" id="colbtn" title="vybrat a seřadit sloupce tabulky">⚙ Sloupce</span></div>
    <div class="colpanel" id="colpanel" hidden></div>
    <div class="scroll"><table class="grid" id="tbl"></table></div>
    <p class="small muted" id="colnote"></p>`;
  $('#chips').onclick = e => {
    if (e.target.id === 'colbtn') { panelOpen = !panelOpen; syncChips(); panel(); if (panelOpen) $('#colq')?.focus({ preventScroll: true }); return; }
    if (e.target.id === 'bygroup') { sk = 'group'; sd = 1; localStorage.setItem(LS.sort, 'group:1'); }
    else if (e.target.dataset.g) { g = e.target.dataset.g; localStorage.setItem(LS.group, g); }
    else return;
    syncChips();
    draw();
  };
  listRedraw = () => { if ($('#tbl') && $('#colpanel')) { draw(); panel(); } };
  /** Překreslí jen čísla (karty a tabulku) – beze změny posunu, hledání a otevřených panelů. */
  INV.redrawList = () => { if (!$('#tbl') || !$('#movers')) return; $('#movers').innerHTML = cards(); draw(); };
  draw();
}
/** Tabulka, která se vejde na šířku, nepotřebuje vodorovný posuvník → záhlaví pak může zůstat nahoře při posunu. */
function fitTable() {
  const t = $('#tbl'), box = t?.closest('.scroll'); if (!box) return;
  box.classList.remove('fit'); box.classList.toggle('fit', t.offsetWidth <= box.clientWidth + 1);
}
addEventListener('resize', fitTable);
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--hh', Math.round(e.target.offsetHeight) + 'px')).observe($('header.top'));
matchMedia('(max-width: 760px)').addEventListener('change', () => INV.redrawList?.());

/** Samotest registru sloupců (konzole: INV.columnsSelfTest()) → {ok, fails}. localStorage vrátí do původního stavu. */
INV.columnsSelfTest = () => {
  const fails = [], keep = [LS.cols, LS.colsSeen, LS.colsMob].map(k => [k, localStorage.getItem(k)]);
  const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
  const lr = listRedraw; listRedraw = null;
  try {
    keep.forEach(([k]) => localStorage.removeItem(k));
    const d = colsDefault();
    eq(colsVisible(), d, 'výchozí');
    const base = ['symbol', 'price', 'chg_1d', 'ret_1m', 'ret_ytd', 'ret_1y', 'ret_1y_czk', 'cagr_5y', 'dd', 'pos', 'spark', 'pe', 'ev'];
    eq(d.filter(k => base.includes(k)), base, 'pořadí základních');
    colsSave(['pe', 'price', 'nezname_x']);
    eq(colsVisible(), ['symbol', 'pe', 'price'], 'uložené pořadí, Ticker první');
    eq(lsJSON(LS.cols).includes('nezname_x'), true, 'neznámý klíč zůstane uložen');
    INV.addColumn({ key: 'zz_selftest', label: 'T', def: true, order: 105, get: () => 1 });
    eq(colsVisible(), ['symbol', 'pe', 'price', 'zz_selftest'], 'nový výchozí sloupec rozšíření se zapne');
    colsSave(['pe', 'price']);
    eq(colsVisible(), ['symbol', 'pe', 'price'], 'skrytý zůstane skrytý');
    INV.addColumn({ key: 'zz_selftest2', label: 'T2', def: false, get: () => 1 });
    eq(colsVisible().includes('zz_selftest2'), false, 'nový nevýchozí sloupec skrytý');
    eq(colFmt({ type: 'pct' }, 0.05), '+5,0 %', 'pct'); eq(colFmt({ type: 'pct_plain' }, 0.13), '13,0 %', 'pct_plain');
    eq(colFmt({ type: 'big' }, 2e9), '2,0 mld.', 'big'); eq(colFmt({ type: 'num' }, null), '–', 'null'); eq(colFmt({ type: 'text' }, '<b>'), '&lt;b&gt;', 'escape');
    eq(colVal({ get: () => { throw new Error('x'); } }, {}), null, 'get s chybou');
  } catch (e) { fails.push('výjimka: ' + e.message); }
  finally {
    COLMAP.delete('zz_selftest'); COLMAP.delete('zz_selftest2'); listRedraw = lr;
    keep.forEach(([k, v]) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v));
  }
  return { ok: !fails.length, fails };
};

// =============== DETAIL TICKERU ===============
let chart = null;
/** Forward P/E tickeru jako text do detailu. Stejné číslo jako sloupec „Fwd P/E“ na Přehledu (summary.json → c.f_pe_fwd). */
function fwdPe(d) {
  const c = S.tickers.find(t => t.symbol === d.symbol)?.c || {};
  if (c.f_pe_fwd != null) return fmt(c.f_pe_fwd, 1);
  const why = c.f_pe_fwd_st === 'loss' ? ['čeká se ztráta', 'Analytici čekají na příští fiskální rok ztrátu, P/E pak nedává smysl.']
    : c.f_pe_fwd_st === 'high' ? ['přes 300', 'Očekávaný zisk je skoro nulový, přesné číslo nic neříká.']
    : d.type === 'EQUITY' ? ['bez odhadu', 'Yahoo u tohoto titulu odhad zisku nemá.']
    : d.type === 'ETF' ? ['u ETF není', 'Forward P/E se počítá z odhadu zisku jedné firmy, u fondů ho zdroj nemá.']
    : ['není', 'Forward P/E mají jen akcie.'];
  return `<span class="muted" title="${esc(why[1])}">${why[0]}</span>`;
}
async function viewTicker(app, sym, my = routeNo) {
  const known = S.tickers.find(t => t.symbol.toUpperCase() === sym.toUpperCase())?.symbol;
  const d = await getJSON(`data/t/${safe(known || sym)}.json`).catch(e => { if (!known && /HTTP 404/.test(e.message)) return null; throw e; });
  if (!d) {
    if (isCur(my)) app.innerHTML = `<h1>Tenhle titul tu není</h1><p>„${esc(sym)}“ na webu nesledujeme. <a href="#/">Zpět na přehled</a>, kde jde titul najít nebo přidat.</p>`;
    return;
  }
  if (!isCur(my)) return;
  const m = d.m, f = d.fundamentals?.m, ins = d.insiders, ev = d.events_full || {};
  const kv = pairs => {
    const ok = pairs.filter(p => p[1] != null && p[1] !== '–' && p[1] !== '');
    return ok.length ? `<div class="kv">${ok.map(([k, v]) => `<div><span>${k}</span><span class="num">${v}</span></div>`).join('')}</div>` : '';
  };
  // odhad EPS v jiné měně než cena: DKK, TWD… poznáme i podle velikosti (u TSMC dává Yahoo odhad už v dolarech)
  const fc = d.profile?.fin_ccy, foreign = d.type === 'EQUITY' && d.currency === 'USD' && fc && fc !== 'USD'
    && (['EUR', 'GBP', 'CHF', 'CAD'].includes(fc) || Math.abs(ev.eps_est || 0) * 4 / m.price > 0.2);
  app.innerHTML = staleBanner() + `
    <p class="small"><a href="#/" data-back>← přehled</a></p>
    <div class="detail-head"><h1>${esc(isIndexRow(d) ? d.index_name || d.name : d.symbol)}</h1><span class="muted">${isIndex(d) ? `index ${esc(d.symbol)}` : d.index_name ? `kurz podle ETF ${esc(d.symbol)} (${esc(d.name)})` : esc(d.name)}</span>
      <span class="price">${fmtPx(m.price)} <span class="small muted">${esc(unitOf(d))}</span></span>
      <span class="${cls(m.chg_1d)}">${pct(m.chg_1d, 2)}</span>
      <span class="small muted">k ${dcz(m.last_date)}${m.price_czk && !isIndex(d) ? ` · ${fmt(m.price_czk, 2)} Kč` : ''}</span>
      ${(d.warn || []).map(w => `<span class="badge warn">⚠ ${esc(w)}</span>`).join('')}
      ${d.src && d.src !== 'yahoo' ? `<span class="badge" title="poslední ceny ze záložního zdroje (Yahoo nedodalo data)">zdroj: ${esc(d.src)}</span>` : ''}</div>
    ${d.note && (isIndexRow(d) || d.variant_of) ? `<p class="small muted">${esc(d.note)}</p>` : ''}
    ${listingsDetail(d)}
    <div id="d-top"></div>
    <div class="toolbar" id="rng"><span id="rngp"></span>
      <span style="width:12px"></span><button id="mode">Svíčky</button>${S.benchmark && S.benchmark !== d.symbol ? `<button id="cmp" title="porovnání s benchmarkem v %">vs ${esc(S.benchmark)}</button>` : ''}
      <button id="smab" class="on">SMA 50/200</button></div>
    <div id="chart"><div id="legend"></div></div>
    <div class="two">
      <div><h2>Výkonnost a riziko</h2>
      <div class="kv"><div class="kv-wide" title="Výnos (vč. dividend) za období zvolené nad grafem – předvolba nebo „Vlastní…“"><span>Zvolené období <span class="small" id="custdates"></span></span><span class="num" id="custret">–</span></div></div>
      ${kv([
        ['1 týden', pct(m.ret_1w)], ['1 měsíc', pct(m.ret_1m)], ['3 měsíce', pct(m.ret_3m)], [ytdLabel(), pct(m.ret_ytd)], [`${ytdLabel()} v Kč`, pct(m.ret_ytd_czk)],
        ['1 rok', pct(m.ret_1y)], ['1 rok v Kč', pct(m.ret_1y_czk)], ['3 roky p.a.', pct(m.cagr_3y)], ['5 let p.a.', pct(m.cagr_5y)], ['10 let p.a.', pct(m.cagr_10y)],
        ['Volatilita 1R', pct(m.vol_1y, 1, false)], ['Sharpe 1R', fmt(m.sharpe_1y, 2)], ['Max. propad', `${pct(m.mdd, 0, false)} <span class="muted small">(${dcz(m.mdd_trough)})</span>`],
        ['Od maxima', `${pct(m.dd_from_ath, 1, false)} <span class="muted small">(max ${dcz(m.ath_date)})</span>`],
        ['52T min / max', `${fmtPx(m.lo_52w)} / ${fmtPx(m.hi_52w)}`], [`Beta vs ${esc(S.benchmark)}`, fmt(m.beta_3y, 2)], ['Korelace 3R', fmt(m.corr_3y, 2)],
        ['Dividenda 12M', m.div_ttm ? `${fmt(m.div_ttm, 2)} (${pct(m.div_yield_ttm, 2, false)})` : null],
        f ? [] : ['Forward P/E', `<span id="fwdpe-alt">${fwdPe(d)}</span>`],   // bez bloku Fundamenty
      ])}
      <p class="small muted">Technické: ${m.sma200 != null ? `SMA200 ${fmtPx(m.sma200)} (${m.above_sma200 ? 'cena NAD' : 'cena POD'}),` : ''}
        RSI14 ${fmt(m.rsi14, 0)}${m.last_cross ? `, poslední ${m.last_cross.type === 'golden' ? 'golden' : 'death'} cross ${dcz(m.last_cross.date)}` : ''}. Pro dlouhodobé investování spíš šum.</p>
      ${(new Date(m.last_date) - new Date(d.ohlcv?.t?.[0])) / 864e5 < 365 * 9.5 ? `<p class="small muted">Historie cen začíná ${dcz(d.ohlcv.t[0])}, delší období proto chybí a maximum i největší propad platí jen od té doby.</p>` : ''}
      ${f ? `<h2>Fundamenty <span class="small muted">TTM · SEC EDGAR · ${esc(d.fundamentals.last_10x || '')}</span></h2>${kv([
        ['Tržní kapitalizace', big(f.market_cap)], ['Tržby', big(f.revenue)], ['Čistý zisk', big(f.net_income)], ['Free cash flow', big(f.fcf)],
        ['P/E', fmt(f.pe, 1)], ['Forward P/E', fwdPe(d)], ['P/S', fmt(f.ps, 1)], ['P/B', fmt(f.pb, 1)], ['EV/EBITDA', fmt(f.ev_ebitda, 1)], ['FCF yield', pct(f.fcf_yield, 1, false)],
        ['Hrubá marže', pct(f.gross_margin, 1, false)], ['Provozní marže', pct(f.operating_margin, 1, false)], ['Čistá marže', pct(f.net_margin, 1, false)],
        ['EPS (zředěný)', fmt(f.eps_diluted, 2)], ['Dluh', big(f.total_debt)], ['Hotovost + inv.', big(f.cash_and_st_inv)],
      ])}<p class="small muted">Vypočteno z XBRL výkazů 10-K/10-Q (GAAP). Jednorázové položky mohou P/E zkreslit. Forward P/E: odhad analytiků na příští fiskální rok (Yahoo Finance).</p>` : ''}
      ${d.profile?.summary || d.profile?.category ? `<h2>Profil</h2>${kv([['Sektor', esc(d.sector)], ['Odvětví', esc(d.profile.industry)], ['Země', esc(d.profile.country)], ['Kategorie', esc(d.profile.category)], ['Emitent', esc(d.profile.fund_family)], ['TER', d.profile.ter ? fmt(d.profile.ter, 2) + ' %' : null], ['Velikost fondu', big(d.profile.fund_aum)], ['ISIN', esc(d.isin)]])}
        ${d.profile.summary ? `<details><summary>Popis</summary><p class="small">${esc(d.profile.summary)}</p></details>` : ''}${d.profile.website ? `<p class="small"><a href="${esc(d.profile.website)}" rel="noopener">${esc(d.profile.website)}</a></p>` : ''}` : ''}
      </div>
      <div>
        <h2>Události</h2>${kv([['Výsledky', ev.earnings ? dcz(ev.earnings) : null], ['Odhad EPS', ev.eps_est != null ? fmt(ev.eps_est, 2) + (foreign ? ' <span class="muted small" title="Firma vykazuje v jiné měně než v dolarech, odhad proto nejde porovnat s cenou akcie.">v měně výkazů</span>' : '') : null], ['Ex-dividend', ev.ex_div ? dcz(ev.ex_div) : null], ['Výplata dividendy', ev.div_pay ? dcz(ev.div_pay) : null]]) || '<p class="muted small">Žádné známé.</p>'}
        ${d.surprises?.length ? `<h3>Minulé výsledky (EPS)</h3><table class="grid"><tr><th>Datum</th><th>Odhad</th><th>Skutečnost</th><th>Překvapení</th></tr>${d.surprises.map(s => `<tr><td>${dcz(s.date)}</td><td class="num">${fmt(s.est, 2)}</td><td class="num">${fmt(s.eps, 2)}</td><td class="num ${cls(s.surprise_pct)}">${s.surprise_pct != null ? fmt(s.surprise_pct, 1) + ' %' : '–'}</td></tr>`).join('')}</table>` : ''}
        ${ins ? `<h2>Insideři <span class="small muted">tržní obchody, ${ins.days} dní</span></h2>
          <p>Nákupy: <b class="up">${ins.buys}×</b> ($${big(ins.buy_usd)}) · Prodeje: <b class="down">${ins.sells}×</b> ($${big(ins.sell_usd)})${ins.sells ? `, z toho ${ins.sells_10b5_1} plánovaných (10b5-1)` : ''}</p>
          ${ins.tx.length ? `<details><summary>Transakce (${ins.tx.length})</summary><div class="scroll"><table class="grid small"><tr><th>Datum</th><th>Osoba</th><th></th><th>Kusů</th><th>Cena</th></tr>${ins.tx.map(x => `<tr><td>${dcz(x.date)}</td><td>${esc(x.owner)}<div class="nm">${esc(x.title)}</div></td><td class="${x.code === 'P' ? 'up' : 'down'}">${esc(x.kind)}${x.plan ? ' <span class="badge" title="předem naplánovaný prodej">10b5-1</span>' : ''}</td><td class="num">${fmt(x.shares, 0)}</td><td class="num"><a href="${esc(x.url)}" rel="noopener">${fmt(x.price, 2)}</a></td></tr>`).join('')}</table></div></details>` : ''}
          <p class="small muted">Nákup insidera z vlastních peněz je silnější signál než prodej (prodeje bývají kvůli daním, diverzifikaci, plánu 10b5-1).</p>` : ''}
        <div id="d-news">${d.news?.length ? `<h2>Zprávy</h2><ul class="news">${d.news.map(n => `<li><a href="${esc(n.url)}" rel="noopener noreferrer" target="_blank">${esc(n.title)}</a><br><span class="pill-time">${esc(n.source)} · ${n.published ? ago(n.published) : ''}</span></li>`).join('')}</ul>` : ''}</div>
        ${d.filings?.length ? `<details><summary>Úřední hlášení firmy (SEC, ${d.filings.length})</summary><div class="scroll"><table class="grid small">${d.filings.map(x => `<tr><td>${dcz(x.date)}</td><td><a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.form)}</a></td><td>${esc(x.desc)}</td></tr>`).join('')}</table></div></details>` : ''}
        ${d.dividends?.length ? `<details id="d-divs"><summary>Historie dividend (${d.dividends.length})</summary><table class="grid small">${[...d.dividends].reverse().map(([t, v]) => `<tr><td>${dcz(t)}</td><td class="num">${fmt(v, 4)} ${esc(d.currency || '')}</td></tr>`).join('')}</table></details>` : ''}
        ${d.splits?.length ? `<p class="small muted">Splity: ${d.splits.map(([t, v]) => `${dcz(t)} ${v}:1`).join(', ')}</p>` : ''}
        <p class="small"><a href="https://finance.yahoo.com/quote/${encodeURIComponent(d.symbol)}" rel="noopener" target="_blank">Yahoo</a> ·
          <a href="https://www.google.com/finance/quote/${encodeURIComponent(d.symbol)}" rel="noopener" target="_blank">Google Finance</a>
          ${d.isin ? ` · <a href="https://www.justetf.com/cz/etf-profile.html?isin=${encodeURIComponent(d.isin)}" rel="noopener" target="_blank">justETF</a>` : ''}</p>
      </div>
    </div>
    <div id="ext-ticker"></div>`;
  // období grafu (předvolby i vlastní) → rozsah grafu + karta „Zvolené období“
  let ctl = null;
  const showRet = r => {
    const el = $('#custret'), dt = $('#custdates'); if (!el) return;
    const x = periodRet(d.ohlcv, r);
    el.className = 'num ' + (x ? cls(x.ret) : '');
    el.innerHTML = !x ? '–' : pct(x.ret) + (x.years >= 1.5 && x.ret > -1 ? ` <small>(${pct(Math.pow(1 + x.ret, 1 / x.years) - 1)} p.a.)</small>` : '');
    if (dt) dt.textContent = x ? `(${dcz(x.from)} – ${dcz(x.to)})` : '';
  };
  const pick = periodPicker($('#rngp'), { presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '1R', key: 'inv.per.detail', min: d.ohlcv?.t?.[0],
    onChange: r => { showRet(r); ctl?.update(); } });
  drawChart(d, () => pick?.get() || { key: '1R' }).then(c => { ctl = c; });
  renderExt(INV.tickerSections, $('#ext-ticker'), d, S);
}

/** Základ období: poslední bod ≤ from (výnos tak zahrne i první den), jinak první bod v datech. */
function baseIdx(t, v, from) {
  let i = -1; for (let k = 0; k < t.length && (t[k] <= from || i < 0); k++) if (v[k] != null) i = k;
  return i;
}
/** Výnos z ohlcv (adj. close, tj. vč. dividend) za období range; předvolby zpět od posledního data. → {ret, from, to, years} | null */
function periodRet(o, r) {
  const t = o?.t || [], A = o?.a?.length ? o.a : o?.c || [], n = t.length; if (n < 2 || !r) return null;
  const last = t[n - 1];
  const f = (r.key === 'custom' ? r.from : presetFrom(r.key, last)) || t[0], to = r.key === 'custom' && r.to && r.to < last ? r.to : last;
  let i = baseIdx(t, A, f), j = n - 1;
  while (j >= 0 && (t[j] > to || A[j] == null)) j--;
  if (i < 0 || j <= i) return null;
  return { ret: A[j] / A[i] - 1, from: t[i], to: t[j], years: (new Date(t[j]) - new Date(t[i])) / 864e5 / 365.25 };
}

async function drawChart(d, getRange = () => ({ key: '1R' })) {
  if (!window.LightweightCharts) { await new Promise(r => setTimeout(r, 100)); if (!window.LightweightCharts) return; }
  const L = LightweightCharts, el = $('#chart');
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const o = d.ohlcv, n = o.t.length;
  const bars = o.t.map((t, i) => ({ time: t, open: o.o[i], high: o.h[i], low: o.l[i], close: o.c[i] }));
  const line = o.t.map((t, i) => ({ time: t, value: o.c[i] }));
  const sma = k => o.c.map((_, i) => i < k - 1 ? null : { time: o.t[i], value: o.c.slice(i - k + 1, i + 1).reduce((a, b) => a + b, 0) / k }).filter(Boolean);
  let mode = 'line', cmp = false, showSma = true, series = [];
  const up = css('--up'), dn = css('--down');
  let bench = null;
  const build = async () => {
    // graf se staví vždy znovu (odebrání všech řad z panelu 0 by panel zrušilo a objem by „přeskočil“)
    if (chart) { try { chart.remove(); } catch { } }
    $('#legend').textContent = '';
    chart = L.createChart(el, {
      autoSize: true,
      layout: { background: { type: 'solid', color: css('--bg') }, textColor: css('--fg'), attributionLogo: true, panes: { separatorColor: css('--line') } },
      grid: { vertLines: { color: css('--line') }, horzLines: { color: css('--line') } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false },
      localization: { locale: 'cs-CZ' }, crosshair: { mode: L.CrosshairMode.Normal },
    });
    series = [];
    if (cmp) {
      if (!bench && S.benchmark) try { bench = await getJSON(`data/t/${safe(S.benchmark)}.json`); } catch { bench = null; }
      const from = visibleFrom();
      const norm = (t, a) => { const i0 = t.findIndex(x => x >= from); const b = a[Math.max(0, i0)]; return t.slice(Math.max(0, i0)).map((x, j) => ({ time: x, value: (a[Math.max(0, i0) + j] / b - 1) * 100 })); };
      const s1 = chart.addSeries(L.LineSeries, { color: css('--acc'), lineWidth: 2, priceFormat: { type: 'custom', formatter: v => fmt(v, 1) + ' %' }, title: d.symbol });
      s1.setData(norm(o.t, o.a)); series.push(s1);
      if (bench) { const s2 = chart.addSeries(L.LineSeries, { color: '#f59e0b', lineWidth: 1, priceFormat: { type: 'custom', formatter: v => fmt(v, 1) + ' %' }, title: S.benchmark }); s2.setData(norm(bench.ohlcv.t, bench.ohlcv.a)); series.push(s2); }
      return;
    }
    const main = mode === 'candle'
      ? chart.addSeries(L.CandlestickSeries, { upColor: up, downColor: dn, wickUpColor: up, wickDownColor: dn, borderVisible: false })
      : chart.addSeries(L.AreaSeries, { lineColor: css('--acc'), topColor: css('--acc') + '40', bottomColor: css('--acc') + '05', lineWidth: 2 });
    main.setData(mode === 'candle' ? bars : line); series.push(main);
    if (showSma) for (const [k, c] of [[50, '#8b5cf6'], [200, '#f59e0b']]) {
      if (n < k) continue; const s = chart.addSeries(L.LineSeries, { color: c, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); s.setData(sma(k)); series.push(s);
    }
    const vol = chart.addSeries(L.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
    vol.setData(o.t.map((t, i) => ({ time: t, value: o.v[i], color: (o.c[i] >= o.o[i] ? up : dn) + '70' })));
    chart.panes()[1]?.setHeight(70);
    for (const h of INV.chartHooks) { try { h({ chart, main, d, L, mode }); } catch (e) { console.error(e); } }
    chart.subscribeCrosshairMove(p => {
      const b = p.seriesData?.get(main); const L2 = $('#legend'); if (!L2) return;
      L2.textContent = !b ? '' : b.open != null ? `${p.time}  O ${fmtPx(b.open)} H ${fmtPx(b.high)} L ${fmtPx(b.low)} C ${fmtPx(b.close)}` : `${p.time}  ${fmtPx(b.value)}`;
    });
  };
  // období: předvolby zpět od posledního data v grafu, vlastní = from–to (to = null → konec dat)
  const visibleFrom = () => { const r = getRange(); const f = (r.key === 'custom' ? r.from : presetFrom(r.key, o.t[n - 1])) || o.t[0]; return f < o.t[0] ? o.t[0] : f; };
  const visibleTo = () => { const r = getRange(), last = o.t[n - 1]; return r.key === 'custom' && r.to && r.to < last && r.to > visibleFrom() ? r.to : last; };
  const setRange = () => { try { chart.timeScale().setVisibleRange({ from: visibleFrom(), to: visibleTo() }); } catch (e) { console.error(e); } };
  await build(); setRange();
  $('#rng').onclick = async e => {
    if (e.target.closest('.pp')) return;   // výběr období obsluhuje periodPicker
    const b = e.target.closest('button'); if (!b || !['mode', 'cmp', 'smab'].includes(b.id)) return;
    if (b.id === 'mode') { mode = mode === 'line' ? 'candle' : 'line'; b.textContent = mode === 'line' ? 'Svíčky' : 'Čára'; cmp = false; $('#cmp')?.classList.remove('on'); }
    if (b.id === 'cmp') { cmp = !cmp; b.classList.toggle('on', cmp); }
    if (b.id === 'smab') { showSma = !showSma; b.classList.toggle('on', showSma); }
    await build(); setRange();
  };
  return { update: async () => { if (!$('#chart') || !chart) return; if (cmp) await build(); setRange(); } };
}

// =============== KURZ ČNB K DATU ===============
async function fxAt(cur, date) {
  if (!cur || cur === 'CZK') return 1;
  let mult = 1; if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; mult = 0.01; }
  const fx = await getJSON('data/fx.json');
  const a = fx[cur]; if (!a) return null;
  let lo = 0, hi = fx.t.length - 1, k = -1;           // poslední kurz <= date (víkend -> pátek)
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fx.t[mid] <= date) { k = mid; lo = mid + 1; } else hi = mid - 1; }
  for (let i = k; i >= 0; i--) if (a[i] != null) return a[i] * mult;
  return null;
}

// =============== KALENDÁŘ ===============
const calDay = iso => new Date(iso + 'T12:00:00');
async function viewCalendar(app, _, my = routeNo) {
  const today = isoDate(new Date()), get = p => getJSON(p).catch(() => null);
  const [X, C] = await Promise.all([get('data/x_calendar.json'), get('data/x_marketcal.json')]);
  if (!isCur(my)) return;
  const ev = [], by = new Map(S.tickers.map(t => [t.symbol, t]));
  for (const t of S.tickers) for (const [k, lbl, cat] of [['earnings', '📊 výsledky', 'res'], ['ex_div', '💰 ex-dividenda', 'div'], ['div_pay', '💵 výplata dividendy', 'div']])
    if (t.events?.[k] >= today) ev.push({ d: t.events[k], t, lbl, cat });
  // splity, Dluhopisy Republiky a další – pipeline/x_calendar.py
  const KIND = { split: '✂️ split', bond: '🇨🇿 Dluhopisy Republiky', '13f': '🏛️ nákupy velkých fondů', btc_halving: '₿ halving Bitcoinu' };
  for (const e of X?.events || []) if (e.date >= today)
    ev.push({ d: e.date, t: by.get(e.symbol), lbl: KIND[e.kind] || '📌 událost', cat: 'oth', title: e.title, url: e.url, note: (e.note || '').replace(/\b\d{4}-\d\d-\d\d\b/g, dcz) });
  // svátky burz (stejný den = jeden řádek), centrální banky a data z USA – pipeline/x_marketcal.py
  const mine = {}, hol = new Map(), PLACE = { US: 'New York', XETRA: 'Xetra', LSE: 'Londýn', EURONEXT: 'Amsterdam a Paříž', PSE: 'Praha' };
  for (const [s, m] of Object.entries(C?.tickers || {})) if (by.has(s)) (mine[m] ??= []).push(s);
  const hm = iso => new Date(iso.replace(/Z$/, ':00Z')).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' });
  for (const e of C?.events || []) if (e.date >= today) {
    if (e.kind === 'closed' || e.kind === 'early') {
      const k = e.date + e.kind; if (!hol.has(k)) { hol.set(k, { d: e.date, cat: 'hol', kind: e.kind, xs: [] }); ev.push(hol.get(k)); }
      hol.get(k).xs.push(e);
    } else ev.push({ d: e.date, cat: 'cb', lbl: e.kind === 'cb' ? '🏦 centrální banka' : '📈 data z USA', title: e.title, url: e.url, note: `${e.time_utc ? `v ${hm(e.time_utc)} našeho času` : ''}${e.note ? ` · ${e.note}` : ''}` });
  }
  ev.sort((a, b) => a.d.localeCompare(b.d));
  const CATS = [['all', 'Vše'], ['res', 'Výsledky firem'], ['div', 'Dividendy'], ['cb', 'Centrální banky a data'], ['hol', 'Zavřené burzy'], ['oth', 'Ostatní']];
  let cat = localStorage.getItem('inv.cal') || 'all', allEx = false;
  if (!CATS.some(c => c[0] === cat)) cat = 'all';
  const inDays = d => { const n = Math.round((calDay(d) - calDay(today)) / 864e5); return n === 0 ? 'dnes' : n === 1 ? 'zítra' : `za ${n} ${n < 5 ? 'dny' : 'dní'}`; };
  const body = e => {
    if (e.cat === 'hol') {
      const xs = e.xs.filter(x => allEx || mine[x.market]); if (!xs.length) return null;
      const n = xs.flatMap(x => mine[x.market] || []), why = [...new Set(xs.map(x => x.note.replace(/ \(náhradní den\)/, '')))];
      return `<td>${e.kind === 'closed' ? '🚫 zavřeno' : '⏱️ kratší den'}</td><td>${esc(xs.map(x => PLACE[x.market] || x.market).join(', '))} <span class="muted small">(${esc(why.join(', '))})</span>
        ${n.length ? `<details class="small"><summary>${n.length} ${n.length === 1 ? 'tvůj titul' : n.length < 5 ? 'tvoje tituly' : 'tvých titulů'}</summary>${esc(n.join(', '))}</details>` : ''}</td>`;
    }
    const nm = e.t ? (isIndexRow(e.t) ? esc(e.t.index_name || e.t.name) : `<b>${esc(e.t.symbol)}</b> ${esc(e.t.name)}`) : '';
    const ttl = e.title ? (/^https:/.test(e.url || '') ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : esc(e.title)) : '';
    return `<td>${e.lbl}</td><td>${[nm, ttl].filter(Boolean).join(' · ')}${e.note ? `<div class="small muted">${esc(e.note)}</div>` : ''}</td>`;
  };
  const draw = () => {
    let month = '', out = '';
    for (const e of ev) {
      if (cat !== 'all' && e.cat !== cat) continue;
      const b = body(e); if (!b) continue;
      const m = calDay(e.d).toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' });
      if (m !== month) out += `<tr class="grp"><td colspan="3">${esc((month = m).replace(/^./, x => x.toUpperCase()))}</td></tr>`;
      out += `<tr${e.t ? ` class="click" tabindex="0" data-s="${esc(e.t.symbol)}"` : ''}><td class="cal-d">${calDay(e.d).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}<div class="small muted">${inDays(e.d)}</div></td>${b}</tr>`;
    }
    $('#cal tbody').innerHTML = out || '<tr><td colspan="3" class="muted">Nic v nejbližších měsících.</td></tr>';
    document.querySelectorAll('#calcat .chip').forEach(c => c.classList.toggle('active', c.dataset.c === cat));
    $('#calex').hidden = cat !== 'hol';
  };
  const B = X?.bonds, ow = B?.open, href = f => new URL(`data/${f}.ics`, location.href).href;
  const feed = (f, t) => `<p>${t}: <button data-cp="${esc(href(f))}">Kopírovat adresu</button> <a class="btn" href="${esc(href(f).replace(/^https?:/, 'webcal:'))}">Otevřít v kalendáři</a></p>`;
  app.innerHTML = `<h1>Kalendář</h1>
    ${ow ? `<div class="banner">🇨🇿 <b>Dluhopisy Republiky:</b> upisovací období běží do ${dcz(ow.end)} (emise ${dcz(ow.issue)}) – ${esc((ow.products || []).join(', '))}.
      <a href="${esc(B.info)}" target="_blank" rel="noopener">dluhopisy.gov.cz</a></div>` : ''}
    <div class="chips" id="calcat">${CATS.map(([k, t]) => `<span class="chip" role="button" tabindex="0" data-c="${k}">${t}</span>`).join('')}</div>
    <label class="small muted" id="calex" hidden><input type="checkbox"> i burzy, kde nic nesleduješ</label>
    ${C ? '' : '<p class="small warn">Svátky burz a termíny centrálních bank se teď nepodařilo načíst.</p>'}
    <table class="grid txt" id="cal"><thead><tr><th>Datum</th><th class="no-terms">Co</th><th class="no-terms">Koho se to týká</th></tr></thead><tbody></tbody></table>
    <p class="small muted">Co to znamená: ${['ex-dividenda', 'FOMC', 'CPI', 'NFP', '13F', 'split'].map(x => `<span class="tl">${x}</span>`).join(', ')}.</p>
    <details><summary>Přidat do vlastního kalendáře (Google, Apple)</summary>${feed('calendar', 'Výsledky a dividendy')}${feed('market', 'Svátky burz a centrální banky')}
      <p class="small muted">Google: Další kalendáře → Přidat z adresy URL. Obnovuje se zhruba jednou denně.</p></details>
    <p class="small muted">U fondů a evropských firem zdroj termíny často nemá. Svátky burz se počítají podle pravidel burz, mimořádné uzavírky se mohou lišit.${C ? ` Termíny Fedu, ECB, ČNB a dat z USA ověřeny ${dcz(C.verified)}${C.live_fetched ? `, Fed a ECB naposledy staženy ${dcz(C.live_fetched)}` : ''}.` : ''}
      ${B ? `Dluhopisy Republiky podle kalendářů MF ČR (ověřeno ${dcz(B.verified)}), období může skončit dříve.` : ''} ${(C?.warnings || []).length ? '⚠ ' + esc(C.warnings.join('; ')) : ''}</p>`;
  app.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(b.dataset.cp); b.textContent = 'Zkopírováno'; });
  $('#calcat').onclick = e => { const k = e.target.closest('[data-c]')?.dataset.c; if (k) { cat = k; localStorage.setItem('inv.cal', k); draw(); } };
  $('#calex input').onchange = e => { allEx = e.target.checked; draw(); };
  $('#cal').onclick = e => { const tr = e.target.closest('tr.click'); if (tr && !e.target.closest('a,summary,details')) location.hash = '#/t/' + encodeURIComponent(tr.dataset.s); };
  draw();
}

// =============== MAKRO ===============
async function viewMacro(app, _, my = routeNo) {
  let fx = null; try { fx = await getJSON('data/fx.json'); } catch (e) { console.error(e); }
  if (!isCur(my)) return;
  // dlaždice kurzů: denní změna + změna a minigraf za zvolené období (předvolby / vlastní)
  const fxTiles = r => Object.keys(fx).filter(k => !['t', 'src'].includes(k) && Array.isArray(fx[k])).map(c => {
    const a = fx[c], T = fx.t || [];
    let j = a.length - 1; while (j > 0 && a[j] == null) j--;
    let p = j - 1; while (p > 0 && a[p] == null) p--;
    const last = a[j], lastD = T[j];
    const f = (r.key === 'custom' ? r.from : presetFrom(r.key, lastD)) || T[0], to = r.key === 'custom' && r.to && r.to < lastD ? r.to : lastD;
    let i = baseIdx(T, a, f), e = j;
    while (e > 0 && (T[e] > to || a[e] == null)) e--;
    const ok = i >= 0 && e > i, seg = ok ? a.slice(i, e + 1).filter(v => v != null) : [], step = Math.max(1, Math.ceil(seg.length / 80));
    const ch = ok ? a[e] / a[i] - 1 : null, lbl = r.key === 'custom' ? 'období' : r.key;
    return `<div class="card"><div class="k">${c}/CZK (ČNB)</div><div class="v">${fmt(last, 3)}</div><div class="small ${cls(last / a[p] - 1)}">${pct(last / a[p] - 1, 2)} · <span class="${cls(ch)}" title="${ok ? `${dcz(T[i])} – ${dcz(T[e])}` : ''}">${lbl} ${pct(ch, 1)}</span></div>${spark(seg.filter((_, k) => k % step === 0 || k === seg.length - 1), 140, 30)}</div>`;
  }).join('');
  app.innerHTML = `<h1>Makro</h1><div id="ext-macro"></div><div class="cards">${S.macro.map(x => `<div class="card"><div class="k">${esc(x.name)}</div>
    <div class="v">${fmt(x.value, x.unit === '%' ? 2 : x.value > 1000 ? 0 : 2)}${x.unit === '%' ? ' %' : ''}</div>
    <div class="small ${cls(x.chg)}">${x.unit === '%' ? (x.chg != null ? (x.chg > 0 ? '+' : '') + fmt(x.chg, 2) + ' p.b.' : '') : pct(x.chg, 2)} · 1R ${x.unit === '%' ? (x.chg_1y != null ? (x.chg_1y > 0 ? '+' : '') + fmt(x.chg_1y, 2) + ' p.b.' : '–') : pct(x.chg_1y, 1)}</div>
    ${spark(x.spark, 140, 30)}<div class="small muted">${dcz(x.date)}</div></div>`).join('')}</div>
    <h2>Kurzy</h2><div class="toolbar" id="fxper"></div><div class="cards" id="fxcards"></div>
    <p class="small muted">Panel upravíš v <code>config/watchlist.yml → macro</code> (Yahoo symboly nebo <code>fred:ID</code> z fred.stlouisfed.org).</p>`;
  if (!fx) $('#fxcards').innerHTML = '<p class="muted small">Kurzy se teď nepodařilo načíst.</p>';
  else periodPicker($('#fxper'), { presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '1R', key: 'inv.per.makro.fx', min: fx.t?.[0],
    onChange: r => { const el = $('#fxcards'); if (el) el.innerHTML = fxTiles(r); } });
  await renderExt(INV.macroSections, $('#ext-macro'), S);
}

// =============== NASTAVENÍ / OVLÁDÁNÍ ===============
function viewSettings(app) {
  const r = repo();
  const gh = p => r ? `https://github.com/${r}/${p}` : '#';
  const srcRows = Object.entries(S.sources || {}).map(([k, v]) => `<tr><td title="${esc(k)}">${esc(srcName(k))}</td><td>${!v.ok && !(k === 'prices' && (v.failed || []).length < 10) ? '❌ nefunguje' : v.failed?.length ? '🟡 částečně' : '✅'}</td><td class="small">${esc(v.src || v.err || '')}${v.failed?.length ? ' – selhalo: ' + esc(v.failed.join(', ')) : ''}${v.date ? ' (' + dcz(v.date) + ')' : ''}${v.fallback && Object.keys(v.fallback).length ? ' – záloha: ' + esc(Object.entries(v.fallback).map(([s, z]) => s + ' → ' + z).join(', ')) : ''}${v.sec != null ? ` <span class="muted">(${v.sec} s)</span>` : ''}</td></tr>`).join('');
  app.innerHTML = `<h1>Nastavení a ovládání</h1>
    ${r ? '' : '<div class="banner warn">Neznám adresu repozitáře (lokální běh) – odkazy níže fungují až na GitHub Pages.</div>'}
    <div class="cards">
      <a class="card" href="${gh('edit/main/config/watchlist.yml')}" target="_blank" rel="noopener"><div class="v">✏️ Watchlist</div><div class="small muted">upravit tickery, skupiny, makro</div></a>
      <a class="card" href="${gh('issues/new?template=ticker.yml')}" target="_blank" rel="noopener"><div class="v">➕ Přidat ticker</div><div class="small muted">formulář (Issue) – pohodlné z mobilu</div></a>
      <a class="card" href="${gh('actions/workflows/update.yml')}" target="_blank" rel="noopener"><div class="v">🔄 Aktualizovat</div><div class="small muted">Run workflow = data hned</div></a>
    </div>
    <h2>Stav zdrojů při poslední aktualizaci</h2><table class="grid"><tbody>${srcRows}</tbody></table>
    <p class="small muted">Vygenerováno ${new Date(S.generated_at).toLocaleString('cs-CZ')} za ${S.build_seconds} s. Tickerů: ${S.tickers.length}.</p>
    <h2>Tento prohlížeč</h2>
    <p><button id="reset">Vymazat uložené preference</button></p>
    <p class="small muted">Instalace jako aplikace: v mobilu „Přidat na plochu“, v Chrome/Edge ikona instalace v adresním řádku.</p>`;
  $('#reset').onclick = () => { Object.keys(localStorage).filter(k => k.startsWith('inv.') && k !== 'inv.tx').forEach(k => localStorage.removeItem(k)); alert('Hotovo'); };
}

// aplikace nechaná dlouho otevřená na pozadí: po návratu načíst čerstvá data (pozice na stránce zůstane)
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 3 * 36e5 && navigator.onLine) location.reload();
});
init();
