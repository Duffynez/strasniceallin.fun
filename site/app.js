/* Moje tickery – statický frontend (bez buildu, bez frameworku).
 * Data: data/summary.json, data/t/<SYMBOL>.json, data/fx.json (generuje pipeline v GitHub Actions).
 * Stránky Portfolio a Daně byly z webu odebrány; pomocné funkce (loadTx, computePortfolio, šifrování)
 * zůstávají v INV.util, protože je zatím používají některá rozšíření.
 */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safe = s => s.replace(/[^A-Za-z0-9.\-]/g, '_');
const LS = { tx: 'inv.tx', blur: 'inv.blur', group: 'inv.group', sort: 'inv.sort', cols: 'inv.cols', colsSeen: 'inv.cols.seen', colsMob: 'inv.cols.m' };

// ---------- formátování ----------
const nf = (d = 2) => new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => v == null || isNaN(v) ? '–' : nf(d).format(v);
const fmtPx = v => v == null ? '–' : fmt(v, Math.abs(v) >= 1000 ? 0 : Math.abs(v) < 1 ? 4 : 2);
const pct = (v, d = 1, sign = true) => v == null || isNaN(v) ? '–' : (sign && v > 0 ? '+' : '') + nf(d).format(v * 100) + ' %';
const cls = v => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '';
const pctTd = (v, d = 1, extra = '') => `<td class="num ${cls(v)} ${extra}">${pct(v, d)}</td>`;
const czk = (v, d = 0) => v == null || isNaN(v) ? '–' : `<span class="money">${nf(d).format(v)} Kč</span>`;
const big = v => v == null ? '–' : Math.abs(v) >= 1e12 ? fmt(v / 1e12, 2) + ' bil.' : Math.abs(v) >= 1e9 ? fmt(v / 1e9, 1) + ' mld.' : Math.abs(v) >= 1e6 ? fmt(v / 1e6, 1) + ' mil.' : fmt(v, 0);
const ago = iso => { const h = (Date.now() - new Date(iso)) / 36e5; return h < 1 ? 'před chvílí' : h < 24 ? `před ${Math.round(h)} h` : `před ${Math.round(h / 24)} d`; };
const dcz = s => s ? new Date(s).toLocaleDateString('cs-CZ') : '–';

function spark(vals, w = 90, h = 26) {
  if (!vals || vals.length < 2) return '';
  const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / r * (h - 4)).toFixed(1)}`).join(' ');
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
  if (k === 'YTD') return endIso.slice(0, 4) + '-01-01';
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
  const emit = silent => { paint(); if (opt.key) try { localStorage.setItem(opt.key, JSON.stringify(cur)); } catch { } if (!silent && opt.onChange) try { opt.onChange({ ...cur }); } catch (e) { console.error('periodPicker:', e); } };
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
  emit();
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
const errBox = e => `<div class="banner warn">${navigator.onLine === false ? 'Jsi bez připojení k internetu a tahle stránka ještě není uložená v zařízení.' : 'Data se teď nepodařilo načíst.'}
  <button id="retry">Zkusit znovu</button> <span class="small muted">(${esc(e.message)})</span></div>`;

// ---------- rozšíření (site/ext/*.js) ----------
// Každé rozšíření je samostatný soubor v site/ext/, registruje se přes window.INV.
// Seznam aktivních je v EXT; pro test lze přidat ?ext=jmeno,jmeno2 do URL.
// Načítají se v tomto pořadí (async=false) – glossary_a/_b musí běžet před glossary/terms/tooltip.
const EXT = ['search', 'live', 'lookthrough', 'dividends', 'risk',
  'secwarn', 'fundhist', 'czcorp', 'czmacro', 'etfprofile', 'heatmap', 'analyst', 'gold', 'newsbtc', 'quotes',
  'cols_perf', 'cols_fund', 'cols_events', 'variants',
  'glossary_a', 'glossary_b', 'glossary', 'cols_custom', 'tooltip', 'terms'];
// Pořadí odkazů v menu (INV.addView vkládá podle něj); neznámé stránky jdou před Učebnici.
const NAV_ORDER = { '': 0, kalendar: 20, makro: 30, ucebnice: 90, nastaveni: 100 };
// ---------- registr sloupců tabulky na Přehledu (INV.addColumn) ----------
const COLGROUPS = ['Základ', 'Výkonnost', 'Riziko a technika', 'Ocenění', 'Fundamenty', 'Dividendy', 'Události a zprávy', 'Analytici', 'ETF', 'Ostatní'];
const COLTYPES = ['pct', 'pct_plain', 'num', 'px', 'czk', 'big', 'date', 'days', 'text', 'html'];
const COLMAP = new Map();   // key → definice sloupce
let listRedraw = null, listRedrawT = 0;
function colsSorted() { return [...COLMAP.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)); }
const INV = window.INV = {
  tickerSections: [], portfolioSections: [], chartHooks: [], listHooks: [], macroSections: [], initHooks: [],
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
  /** Zastaralé: stránka Portfolio byla odebrána, sekce se už nikde nevykreslují (API zůstává kvůli starším rozšířením). */
  addPortfolioSection(fn, order = 50) { this.portfolioSections.push({ fn, order }); },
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
      const r = await fn(...args); if (!r) continue;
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
  document.body.classList.toggle('blur', localStorage.getItem(LS.blur) === '1');
  $('#blur').onclick = () => { const b = document.body.classList.toggle('blur'); localStorage.setItem(LS.blur, b ? '1' : '0'); };
  Object.assign(INV.util, { $, esc, safe, fmt, fmtPx, pct, cls, pctTd, czk, big, ago, dcz, spark, getJSON, fwdPe, repo, route, fxAt, xirr, addYears, addDays, download, computePortfolio, splitAdjust, loadTx, staleBanner, LS, encryptText, decryptBlob, isIndex, isIndexRow, unitOf, listingsCell, periodPicker, rangeFrom, isoDate });
  await loadExt();
  for (const f of INV.initHooks) { try { await f(S); } catch (e) { console.error(e); } }
  window.addEventListener('hashchange', route);
  route();
}

// zdroje dat česky (Nastavení, banner o výpadku)
const SRC_NAMES = { prices: 'Ceny', fx: 'Kurzy ČNB', sec: 'Výkazy a insideři (SEC)', events: 'Termíny výsledků a dividend', variants: 'Násobené produkty', macro: 'Dlaždice v Makru',
  lookthrough: 'Složení fondů', dividends: 'Dividendy', risk: 'Teploměr rizika', marketcal: 'Svátky burz a centrální banky', secwarn: 'Varování z podání SEC', fundhist: 'Historie hospodaření a fondy',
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
  if (h > 36) out += `<div class="banner warn">⚠ Data jsou ${Math.round(h / 24)} dní stará – automatická aktualizace asi neběží. Spustíš ji v ⚙ Nastavení → Aktualizovat.</div>`;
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
  { key: 'ret_ytd', label: 'YTD', title: 'Výnos od začátku roku (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_ytd, def: true, order: 40, mobile: true },
  { key: 'ret_1y', label: '1R', title: 'Výnos za 1 rok (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_1y, def: true, order: 50 },
  { key: 'ret_1y_czk', label: '1R v Kč', title: 'Výnos za 1 rok v Kč – zahrnuje i vliv kurzu (ČNB)', group: 'Výkonnost', type: 'pct', get: t => t.m.ret_1y_czk, def: true, order: 60 },
  { key: 'cagr_5y', label: '5R p.a.', title: 'Průměrný roční výnos za 5 let (vč. dividend)', group: 'Výkonnost', type: 'pct', get: t => t.m.cagr_5y, def: true, order: 70 },
  { key: 'dd', label: 'Od max.', title: 'Propad od historického maxima', group: 'Riziko a technika', type: 'pct_plain', digits: 0, get: t => t.m.dd_from_ath,
    cls: t => t.m.dd_from_ath < -0.2 ? 'down' : '', def: true, order: 80 },
  { key: 'pos', label: '52T rozpětí', title: 'Kde je cena v rozpětí 52 týdnů (vlevo minimum, vpravo maximum)', group: 'Riziko a technika', type: 'num', get: t => t.m.pos_52w,
    html: t => `<span class="bar52"><i style="left:calc(${(t.m.pos_52w ?? 0) * 100}% - 1px)"></i></span>`, tip: t => `52T: ${fmtPx(t.m.lo_52w)} – ${fmtPx(t.m.hi_52w)}`, def: true, order: 90 },
  { key: 'spark', label: '1 rok', title: 'Minigraf ceny za 1 rok', group: 'Výkonnost', type: 'html', get: t => t.m.ret_1y, html: t => spark(t.m.spark), sort: false, def: true, order: 100 },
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
      body.push(`<tr class="click" data-s="${esc(t.symbol)}">${vis.map(c => colTd(c, t, mob.get(c.key))).join('')}</tr>`);
    }
    const tbl = $('#tbl');
    tbl.innerHTML = `<thead><tr>${vis.map(c => `<th data-k="${c.key}" class="${mob.get(c.key) ? '' : 'hide-m'} ${sk === c.key ? 'sorted' + (sd > 0 ? ' asc' : '') : ''} ${c.sort === false ? 'nosort' : ''}" title="${esc(c.title)}">${esc(c.label)}${c.key === 'symbol' ? '' : '<span class="colx" title="Skrýt sloupec">×</span>'}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody>`;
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
    <div class="chips" id="chips">${['Vše', ...groups].map(x => `<span class="chip ${x === g ? 'active' : ''}" data-g="${esc(x)}">${esc(x)}</span>`).join('')}
      <span class="chip ${sk === 'group' ? 'active' : ''}" id="bygroup" title="seskupit podle skupin">⇅ skupiny</span>
      <span class="chip" id="colbtn" title="vybrat a seřadit sloupce tabulky">⚙ Sloupce</span></div>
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
  const d = await getJSON(`data/t/${safe(sym)}.json`);
  if (!isCur(my)) return;
  const m = d.m, f = d.fundamentals?.m, ins = d.insiders, ev = d.events_full || {};
  const kv = pairs => {
    const ok = pairs.filter(p => p[1] != null && p[1] !== '–' && p[1] !== '');
    return ok.length ? `<div class="kv">${ok.map(([k, v]) => `<div><span>${k}</span><span class="num">${v}</span></div>`).join('')}</div>` : '';
  };
  const foreign = d.type === 'EQUITY' && d.currency === 'USD' && d.profile?.country && d.profile.country !== 'United States';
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
    <div class="toolbar" id="rng"><span id="rngp"></span>
      <span style="width:12px"></span><button id="mode">Svíčky</button>${S.benchmark && S.benchmark !== d.symbol ? `<button id="cmp" title="porovnání s benchmarkem v %">vs ${esc(S.benchmark)}</button>` : ''}
      <button id="smab" class="on">SMA 50/200</button></div>
    <div id="chart"><div id="legend"></div></div>
    <div class="two">
      <div><h2>Výkonnost a riziko</h2>
      <div class="kv"><div class="kv-wide" title="Výnos (vč. dividend) za období zvolené nad grafem – předvolba nebo „Vlastní…“"><span>Vlastní období <span class="small" id="custdates"></span></span><span class="num" id="custret">–</span></div></div>
      ${kv([
        ['1 týden', pct(m.ret_1w)], ['1 měsíc', pct(m.ret_1m)], ['3 měsíce', pct(m.ret_3m)], ['YTD', pct(m.ret_ytd)], ['YTD v Kč', pct(m.ret_ytd_czk)],
        ['1 rok', pct(m.ret_1y)], ['1 rok v Kč', pct(m.ret_1y_czk)], ['3 roky p.a.', pct(m.cagr_3y)], ['5 let p.a.', pct(m.cagr_5y)], ['10 let p.a.', pct(m.cagr_10y)],
        ['Volatilita 1R', pct(m.vol_1y, 1, false)], ['Sharpe 1R', fmt(m.sharpe_1y, 2)], ['Max. propad', `${pct(m.mdd, 0, false)} <span class="muted small">(${dcz(m.mdd_trough)})</span>`],
        ['Od maxima', `${pct(m.dd_from_ath, 1, false)} <span class="muted small">(max ${dcz(m.ath_date)})</span>`],
        ['52T min / max', `${fmtPx(m.lo_52w)} / ${fmtPx(m.hi_52w)}`], [`Beta vs ${esc(S.benchmark)}`, fmt(m.beta_3y, 2)], ['Korelace 3R', fmt(m.corr_3y, 2)],
        ['Dividenda 12M', m.div_ttm ? `${fmt(m.div_ttm, 2)} (${pct(m.div_yield_ttm, 2, false)})` : null],
        f ? [] : ['Forward P/E', `<span id="fwdpe-alt">${fwdPe(d)}</span>`],   // bez bloku Fundamenty
      ])}
      <p class="small muted">Technické: ${m.sma200 != null ? `SMA200 ${fmtPx(m.sma200)} (${m.above_sma200 ? 'cena NAD' : 'cena POD'}),` : ''}
        RSI14 ${fmt(m.rsi14, 0)}${m.last_cross ? `, poslední ${m.last_cross.type === 'golden' ? 'golden' : 'death'} cross ${dcz(m.last_cross.date)}` : ''}. Pro dlouhodobé investování spíš šum.</p>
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
          ${ins.tx.length ? `<details><summary>Transakce (${ins.tx.length})</summary><table class="grid small"><tr><th>Datum</th><th>Osoba</th><th></th><th>Kusů</th><th>Cena</th></tr>${ins.tx.map(x => `<tr><td>${dcz(x.date)}</td><td>${esc(x.owner)}<div class="nm">${esc(x.title)}</div></td><td class="${x.code === 'P' ? 'up' : 'down'}">${esc(x.kind)}${x.plan ? ' <span class="badge" title="předem naplánovaný prodej">10b5-1</span>' : ''}</td><td class="num">${fmt(x.shares, 0)}</td><td class="num"><a href="${esc(x.url)}" rel="noopener">${fmt(x.price, 2)}</a></td></tr>`).join('')}</table></details>` : ''}
          <p class="small muted">Nákup insidera z vlastních peněz je silnější signál než prodej (prodeje bývají kvůli daním, diverzifikaci, plánu 10b5-1).</p>` : ''}
        ${d.news?.length ? `<h2>Zprávy</h2><ul class="news">${d.news.map(n => `<li><a href="${esc(n.url)}" rel="noopener noreferrer" target="_blank">${esc(n.title)}</a><br><span class="pill-time">${esc(n.source)} · ${n.published ? ago(n.published) : ''}</span></li>`).join('')}</ul>` : ''}
        ${d.filings?.length ? `<h2>Filingy SEC</h2><table class="grid small">${d.filings.map(x => `<tr><td>${dcz(x.date)}</td><td><a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.form)}</a></td><td>${esc(x.desc)}</td></tr>`).join('')}</table>` : ''}
        ${d.dividends?.length ? `<h2>Dividendy</h2><details><summary>Historie (${d.dividends.length})</summary><table class="grid small">${[...d.dividends].reverse().map(([t, v]) => `<tr><td>${dcz(t)}</td><td class="num">${fmt(v, 4)} ${esc(d.currency || '')}</td></tr>`).join('')}</table></details>` : ''}
        ${d.splits?.length ? `<p class="small muted">Splity: ${d.splits.map(([t, v]) => `${dcz(t)} ${v}:1`).join(', ')}</p>` : ''}
        <p class="small"><a href="https://finance.yahoo.com/quote/${encodeURIComponent(d.symbol)}" rel="noopener" target="_blank">Yahoo</a> ·
          <a href="https://www.google.com/finance/quote/${encodeURIComponent(d.symbol)}" rel="noopener" target="_blank">Google Finance</a>
          ${d.isin ? ` · <a href="https://www.justetf.com/cz/etf-profile.html?isin=${encodeURIComponent(d.isin)}" rel="noopener" target="_blank">justETF</a>` : ''}</p>
      </div>
    </div>
    <div id="ext-ticker"></div>`;
  // období grafu (předvolby i vlastní) → rozsah grafu + karta „Vlastní období“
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

/** Výnos z ohlcv (adj. close, tj. vč. dividend) za období range; předvolby zpět od posledního data. → {ret, from, to, years} | null */
function periodRet(o, r) {
  const t = o?.t || [], A = o?.a?.length ? o.a : o?.c || [], n = t.length; if (n < 2 || !r) return null;
  const last = t[n - 1];
  const f = (r.key === 'custom' ? r.from : presetFrom(r.key, last)) || t[0], to = r.key === 'custom' && r.to && r.to < last ? r.to : last;
  let i = t.findIndex((x, k) => x >= f && A[k] != null), j = n - 1;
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

// =============== POMOCNÉ FUNKCE (dřív stránka Portfolio) ===============
// Stránka Portfolio/Daně je z webu odebraná. Funkce níže zůstávají v INV.util, protože je volají rozšíření
// (dividends, etfprofile; realret/perf/tax/cols_portfolio už nejsou v EXT).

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

function xirr(flows) { // flows: [{d:Date, v:number}] ; v<0 vklad, v>0 hodnota/výběr
  if (flows.length < 2 || !flows.some(f => f.v < 0) || !flows.some(f => f.v > 0)) return null;
  const t0 = flows[0].d, yr = f => (f.d - t0) / 864e5 / 365;
  const npv = r => flows.reduce((s, f) => s + f.v / Math.pow(1 + r, yr(f)), 0);
  let lo = -0.9999, hi = 10;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid; }
  return (lo + hi) / 2;
}

function addYears(iso, y) { // 29. 2. + 1 rok = 28. 2. (ne 1. 3.)
  const [Y, M, D] = iso.slice(0, 10).split('-').map(Number), last = new Date(Date.UTC(Y + y, M, 0)).getUTCDate();
  return `${Y + y}-${String(M).padStart(2, '0')}-${String(Math.min(D, last)).padStart(2, '0')}`;
}
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// Splity: ceny z Yahoo jsou zpětně upravené o splity, proto se BUY/SELL zadané před splitem přepočítají
// na dnešní kusy (kusy × poměr, cena / poměr; náklad v Kč se nemění). Zdroj: x_calendar.json, jinak data/t/<SYM>.json.
async function loadSplits(syms) {
  let all = null; try { all = (await getJSON('data/x_calendar.json')).splits || null; } catch { }
  const out = {};
  for (const s of syms) {
    if (all) out[s] = all[s] || [];
    else if (S.tickers.some(x => x.symbol === s)) { try { out[s] = (await getJSON(`data/t/${safe(s)}.json`)).splits || []; } catch { out[s] = []; } }
  }
  return out;
}
function splitAdjust(txs, splits) { // čistá funkce -> {txs, notes}; DIV (částka celkem) se nemění
  const notes = {};
  const out = txs.map(t => {
    if (t.type !== 'BUY' && t.type !== 'SELL') return t;
    const sp = (splits[t.symbol] || []).filter(([d, r]) => t.date < d && r > 0 && r !== 1);
    if (!sp.length) return t;
    const f = sp.reduce((a, [, r]) => a * r, 1);
    (notes[t.symbol] ??= { n: 0, sp: sp.map(([d, r]) => `${r >= 1 ? fmt(r, 0) + ':1' : '1:' + fmt(1 / r, 0)} (${dcz(d)})`) }).n++;
    return { ...t, qty: t.qty * f, price: t.price / f, qty0: t.qty, price0: t.price, splitF: f };
  });
  return { txs: out, notes };
}

async function computePortfolio(txs) {
  const bySym = {}, flows = [], sales = [], divs = [], warn = [];
  const adj = splitAdjust(txs, await loadSplits([...new Set(txs.map(t => t.symbol))]));
  txs = adj.txs;
  for (const [s, n] of Object.entries(adj.notes)) warn.push(`${s}: transakce před splitem (${n.n}×) ${n.sp.join(', ')} přepočteno na dnešní kusy (ceny jsou zpětně upravené o split)`);
  const year = new Date().getFullYear().toString();
  for (const t of txs) {
    const tick = S.tickers.find(x => x.symbol === t.symbol);
    const cur = t.currency || tick?.currency;
    if (!cur) warn.push(`${t.symbol}: neznámá měna (ticker není ve watchlistu a CSV nemá sloupec mena) – počítám jako CZK`);
    let rate = t.fx || await fxAt(cur || 'CZK', t.date);
    if (!rate) { warn.push(`${t.symbol} ${t.date}: chybí kurz ${cur} – transakce je započtena nulou, doplň sloupec kurz`); rate = 0; }
    const p = bySym[t.symbol] ??= { symbol: t.symbol, lots: [], realized: 0, currency: cur };
    if (t.type === 'BUY') {
      const costCzk = (t.qty * t.price + t.fee) * rate;
      p.lots.push({ date: t.date, qty: t.qty, price: t.price, costCzk, perCzk: costCzk / t.qty });
      flows.push({ d: new Date(t.date), v: -costCzk });
    } else if (t.type === 'SELL') {
      let left = t.qty; const gross = t.qty * t.price * rate, proceeds = gross - t.fee * rate, ppu = proceeds / t.qty;
      let basis = 0, exemptQty = 0, taxGain = 0;
      while (left > 1e-9 && p.lots.length) {          // FIFO
        const l = p.lots[0], take = Math.min(left, l.qty);
        basis += take * l.perCzk;
        if (t.date > addYears(l.date, 3)) exemptQty += take;   // časový test: víc než 3 roky
        else taxGain += take * (ppu - l.perCzk);
        l.qty -= take; l.costCzk -= take * l.perCzk; left -= take;
        if (l.qty <= 1e-9) p.lots.shift();
      }
      if (left > 1e-9) warn.push(`${t.symbol} ${t.date}: prodáno o ${fmt(left, 4)} ks víc, než bylo nakoupeno – chybí nákup v CSV?`);
      p.realized += proceeds - basis;
      sales.push({ date: t.date, symbol: t.symbol, gross, proceeds, gain: proceeds - basis, taxGain, exemptShare: exemptQty / t.qty });
      flows.push({ d: new Date(t.date), v: proceeds });
    } else if (t.type === 'DIV') {
      const v = t.qty * t.price * rate; divs.push({ date: t.date, symbol: t.symbol, czk: v }); flows.push({ d: new Date(t.date), v });
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  let total = 0, cost = 0;
  const pos = Object.values(bySym).map(p => {
    const tick = S.tickers.find(x => x.symbol === p.symbol);
    const qty = p.lots.reduce((s, l) => s + l.qty, 0), c = p.lots.reduce((s, l) => s + l.costCzk, 0);
    const px = tick?.m.price_czk ?? null, val = px != null ? qty * px : null;
    if (val != null) total += val; cost += c;
    return { ...p, tick, qty, cost: c, value: val, pl: val != null ? val - c : null, chg1d: tick?.m.chg_1d };
  }).filter(p => p.qty > 1e-9 || p.realized);
  const allFlows = [...flows, { d: new Date(), v: total }].sort((a, b) => a.d - b.d);
  const lots = pos.flatMap(p => p.lots.filter(l => l.qty > 1e-9).map(l => {
    const free = addDays(addYears(l.date, 3), 1), val = p.tick?.m.price_czk ? l.qty * p.tick.m.price_czk : null;
    return { symbol: p.symbol, ...l, free, days: Math.ceil((new Date(free) - new Date(today)) / 864e5), val, gain: val != null ? val - l.costCzk : null };
  })).sort((a, b) => a.free.localeCompare(b.free));
  const yrSales = sales.filter(s => s.date.startsWith(year));
  return { pos, total, cost, xirr: xirr(allFlows), lots, sales, divs, warn, txsAdj: txs, yr: { proceeds: yrSales.reduce((s, x) => s + x.gross, 0), gainTaxable: yrSales.reduce((s, x) => s + x.taxGain, 0), divs: divs.filter(x => x.date.startsWith(year)).reduce((s, x) => s + x.czk, 0) } };
}

async function loadTx() {
  const raw = localStorage.getItem(LS.tx);
  return raw ? JSON.parse(raw) : null;
}

// --- šifrování (kompatibilní s pipeline/encrypt_portfolio.py) ---
const b64 = { enc: b => btoa(String.fromCharCode(...new Uint8Array(b))), dec: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)) };
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptText(text, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 600000;
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(pw, salt, iter), new TextEncoder().encode(text));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(ct) };
}
async function decryptBlob(blob, pw) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(blob.iv) }, await deriveKey(pw, b64.dec(blob.salt), blob.iter), b64.dec(blob.ct));
  return new TextDecoder().decode(pt);
}
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); }

// =============== KALENDÁŘ ===============
async function viewCalendar(app, _, my = routeNo) {
  const today = new Date().toISOString().slice(0, 10);
  const ev = [];
  for (const t of S.tickers) for (const [k, lbl] of [['earnings', '📊 výsledky'], ['ex_div', '💰 ex-dividenda'], ['div_pay', '💵 výplata dividendy']])
    if (t.events?.[k] && t.events[k] >= today) ev.push({ d: t.events[k], t, lbl });
  // sloučené události (splity, Dluhopisy Republiky, další rozšíření) – pipeline/x_calendar.py
  let X = null; try { X = await getJSON('data/x_calendar.json'); } catch { }
  if (!isCur(my)) return;
  const KIND = { split: '✂️ split', bond: '🇨🇿 Dluhopisy Republiky', '13f': '🏛️ nákupy velkých fondů', btc_halving: '₿ halving Bitcoinu' };
  for (const e of X?.events || []) if (e.date >= today) {
    const t = S.tickers.find(x => x.symbol === e.symbol) || (e.symbol ? { symbol: e.symbol, name: '' } : null);
    ev.push({ d: e.date, t, lbl: KIND[e.kind] || '📌 událost', title: e.title, note: e.note, url: e.url });
  }
  ev.sort((a, b) => a.d.localeCompare(b.d));
  const B = X?.bonds, ow = B?.open;
  const ics = new URL('data/calendar.ics', location.href).href;
  const row = e => `<tr${e.t?.name !== undefined && e.t.name !== '' ? ` class="click" onclick="location.hash='#/t/${encodeURIComponent(e.t.symbol)}'"` : ''}><td>${new Date(e.d).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })}</td>
    <td>${e.lbl}${e.title ? `<div class="small">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(e.title)}</a>` : esc(e.title)}</div>` : ''}</td>
    <td class="sym">${esc(e.t?.symbol || '')}</td><td class="hide-m muted">${esc(e.t?.name || (e.note || '').replace(/\b(\d{4}-\d\d-\d\d)\b/g, x => dcz(x)))}</td></tr>`;
  app.innerHTML = `<h1>Kalendář</h1>
    <div class="banner">📅 Odebírej v Google / Apple kalendáři: <code>${esc(ics)}</code> <button id="cp">Kopírovat</button>
      <a class="btn" href="${esc(ics.replace(/^https?:/, 'webcal:'))}">Otevřít v kalendáři</a>
      <br><span class="small muted">Google: Další kalendáře → Přidat z URL (obnovuje se zhruba 1× denně).</span></div>
    ${ow ? `<div class="banner">🇨🇿 <b>Dluhopisy Republiky:</b> upisovací období běží do ${dcz(ow.end)} (emise ${dcz(ow.issue)}) – ${esc((ow.products || []).join(', '))}.
      <a href="${esc(B.info)}" target="_blank" rel="noopener">dluhopisy.gov.cz</a></div>` : ''}
    ${ev.length ? `<table class="grid txt"><thead><tr><th>Datum</th><th>Událost</th><th>Ticker</th><th class="hide-m">Název</th></tr></thead><tbody>
      ${ev.map(row).join('')}</tbody></table>`
      : '<p class="muted">Žádné známé události (u ETF a evropských titulů Yahoo termíny často nemá).</p>'}
    ${B ? `<p class="small muted">Dluhopisy Republiky: termíny z emisních kalendářů MF ČR (ručně ověřeno ${dcz(B.verified)}${B.checked ? `, stránka kontrolována ${dcz(B.checked)}` : ''}${B.changed_at ? `, <b>změna stránky ${dcz(B.changed_at)}</b>` : ''}). Emitent může období ukončit dříve.
      Splity: Yahoo Finance. Informace, ne doporučení.</p>` : ''}
    <div id="ext-cal"></div>`;
  $('#cp').onclick = () => navigator.clipboard.writeText(ics);
  if (INV.marketCal) INV.marketCal($('#ext-cal'), S);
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
    let i = T.findIndex((x, k) => x >= f && a[k] != null), e = j;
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
  const srcRows = Object.entries(S.sources || {}).map(([k, v]) => `<tr><td title="${esc(k)}">${esc(srcName(k))}</td><td>${!v.ok && !(k === 'prices' && (v.failed || []).length < 10) ? '❌ nefunguje' : v.failed?.length ? '🟡 částečně' : '✅'}</td><td class="small">${esc(v.src || v.err || '')}${v.failed?.length ? ' – selhalo: ' + esc(v.failed.join(', ')) : ''}${v.date ? ' (' + dcz(v.date) + ')' : ''}${v.fired != null ? ' – odesláno ' + v.fired : ''}${v.fallback && Object.keys(v.fallback).length ? ' – záloha: ' + esc(Object.entries(v.fallback).map(([s, z]) => s + ' → ' + z).join(', ')) : ''}${v.sec != null ? ` <span class="muted">(${v.sec} s)</span>` : ''}</td></tr>`).join('');
  app.innerHTML = `<h1>Nastavení a ovládání</h1>
    ${r ? '' : '<div class="banner warn">Neznám adresu repozitáře (lokální běh) – odkazy níže fungují až na GitHub Pages.</div>'}
    <div class="cards">
      <a class="card" href="${gh('edit/main/config/watchlist.yml')}" target="_blank" rel="noopener"><div class="v">✏️ Watchlist</div><div class="small muted">upravit tickery, skupiny, makro</div></a>
      <a class="card" href="${gh('issues/new?template=ticker.yml')}" target="_blank" rel="noopener"><div class="v">➕ Přidat ticker</div><div class="small muted">formulář (Issue) – pohodlné z mobilu</div></a>
      <a class="card" href="${gh('edit/main/config/alerts.yml')}" target="_blank" rel="noopener"><div class="v">🔔 Alerty</div><div class="small muted">pravidla upozornění</div></a>
      <a class="card" href="${gh('actions/workflows/update.yml')}" target="_blank" rel="noopener"><div class="v">🔄 Aktualizovat</div><div class="small muted">Run workflow = data hned</div></a>
    </div>
    <h2>Stav zdrojů při poslední aktualizaci</h2><table class="grid"><tbody>${srcRows}</tbody></table>
    <p class="small muted">Vygenerováno ${new Date(S.generated_at).toLocaleString('cs-CZ')} za ${S.build_seconds} s. Tickerů: ${S.tickers.length}.</p>
    <h2>Tento prohlížeč</h2>
    <p><button id="reset">Vymazat uložené preference</button></p>
    <p class="small muted">Instalace jako aplikace: v mobilu „Přidat na plochu“, v Chrome/Edge ikona instalace v adresním řádku.</p>`;
  $('#reset').onclick = () => { Object.keys(localStorage).filter(k => k.startsWith('inv.') && k !== LS.tx).forEach(k => localStorage.removeItem(k)); alert('Hotovo'); };
}

init();
