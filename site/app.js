/* Moje tickery – statický frontend (bez buildu, bez frameworku).
 * Data: data/summary.json, data/t/<SYMBOL>.json, data/fx.json (generuje pipeline v GitHub Actions).
 * Portfolio (kusy, nákupy) NIKDY neodchází ze zařízení: localStorage nebo šifrovaný soubor
 * portfolio.enc.json v repu (AES-GCM, heslo zná jen majitel).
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

// ---------- data ----------
const cache = {};
async function getJSON(path) {
  if (cache[path]) return cache[path];
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (cache[path] = await r.json());
}
let S = null; // summary
const repo = () => S?.repo || (location.hostname.endsWith('github.io') ? `${location.hostname.split('.')[0]}/${location.pathname.split('/')[1]}` : null);

// ---------- router ----------
const routes = { '': viewList, t: viewTicker, portfolio: viewPortfolio, kalendar: viewCalendar, makro: viewMacro, nastaveni: viewSettings };
async function route() {
  const [r, arg] = location.hash.replace(/^#\/?/, '').split('/');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.r === r));
  const app = $('#app');
  try {
    await (routes[r] || viewList)(app, decodeURIComponent(arg || ''));
    if (!routes[r] || r === '') for (const f of INV.listHooks) { try { await f(app, S); } catch (e) { console.error(e); } }
  }
  catch (e) { app.innerHTML = `<div class="banner warn">Chyba: ${esc(e.message)}</div>`; console.error(e); }
  window.scrollTo(0, 0);
}

// ---------- rozšíření (site/ext/*.js) ----------
// Každé rozšíření je samostatný soubor v site/ext/, registruje se přes window.INV.
// Seznam aktivních je v EXT; pro test lze přidat ?ext=jmeno,jmeno2 do URL.
const EXT = ['search', 'live', 'notes', 'perf', 'realret', 'lookthrough', 'dividends', 'tax', 'risk', 'weekly',
  'secwarn', 'fundhist', 'czcorp', 'czmacro', 'etfprofile', 'heatmap', 'analyst', 'gold', 'newsbtc', 'quotes',
  'cols_perf', 'cols_fund', 'cols_events', 'cols_portfolio', 'variants'];
// ---------- registr sloupců tabulky na Přehledu (INV.addColumn) ----------
const COLGROUPS = ['Základ', 'Výkonnost', 'Riziko a technika', 'Ocenění', 'Fundamenty', 'Dividendy', 'Události a zprávy', 'Analytici', 'ETF', 'Portfolio', 'Ostatní'];
const COLTYPES = ['pct', 'pct_plain', 'num', 'px', 'czk', 'big', 'date', 'days', 'text', 'html'];
const COLMAP = new Map();   // key → definice sloupce
let listRedraw = null, listRedrawT = 0;
function colsSorted() { return [...COLMAP.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)); }
const INV = window.INV = {
  tickerSections: [], portfolioSections: [], chartHooks: [], listHooks: [], macroSections: [], initHooks: [],
  /** Nová stránka #/key, volitelně odkaz v menu (před ⚙). fn(app, arg) */
  addView(key, label, fn, nav = true) {
    routes[key] = fn;
    if (nav && label && !document.querySelector(`#nav a[data-r="${key}"]`)) {
      const a = document.createElement('a'); a.href = `#/${key}`; a.dataset.r = key; a.textContent = label;
      $('#nav').insertBefore(a, $('#nav a[data-r="nastaveni"]'));
    }
  },
  /** Sekce na detailu tickeru: fn(d, S) → html | {html, mount(el)} | Promise toho; vrátit '' = nic */
  addTickerSection(fn, order = 50) { this.tickerSections.push({ fn, order }); },
  /** Sekce v portfoliu (před „Správa dat“): fn({P, txs, S}) → html | {html, mount(el)} */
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
    const sc = document.createElement('script'); sc.src = `ext/${n}.js`; sc.onload = res;
    sc.onerror = () => { console.warn('rozšíření nenalezeno:', n); res(); }; document.head.appendChild(sc);
  })));
}

async function init() {
  try { S = await getJSON('data/summary.json'); }
  catch (e) {
    $('#app').innerHTML = `<div class="banner warn">Data zatím nejsou vygenerovaná (${esc(e.message)}). Spusť workflow „Aktualizace dat“ v záložce Actions, nebo lokálně <code>python -m pipeline.build</code>.</div>`;
    return;
  }
  const fx = S.fx || {};
  $('#fxbar').innerHTML = ['EUR', 'USD'].filter(c => fx[c]).map(c => `${c} ${fmt(fx[c], 3)}`).join(' · ') + (S.fx_date ? ` <span title="kurz ČNB">(ČNB ${dcz(S.fx_date)})</span>` : '');
  $('#gen').textContent = `Aktualizováno ${new Date(S.generated_at).toLocaleString('cs-CZ')} (${ago(S.generated_at)}).`;
  document.body.classList.toggle('blur', localStorage.getItem(LS.blur) === '1');
  $('#blur').onclick = () => { const b = document.body.classList.toggle('blur'); localStorage.setItem(LS.blur, b ? '1' : '0'); };
  Object.assign(INV.util, { $, esc, safe, fmt, fmtPx, pct, cls, pctTd, czk, big, ago, dcz, spark, getJSON, repo, route, fxAt, xirr, addYears, addDays, download, computePortfolio, splitAdjust, loadTx, staleBanner, LS, encryptText, decryptBlob });
  await loadExt();
  for (const f of INV.initHooks) { try { await f(S); } catch (e) { console.error(e); } }
  window.addEventListener('hashchange', route);
  route();
}

function staleBanner() {
  const h = (Date.now() - new Date(S.generated_at)) / 36e5;
  const bad = Object.entries(S.sources || {}).filter(([, v]) => !v.ok).map(([k, v]) => `${k}${v.failed?.length ? ' (' + v.failed.join(', ') + ')' : ''}`);
  let out = '';
  if (h > 36) out += `<div class="banner warn">⚠ Data jsou ${Math.round(h / 24)} dní stará – workflow možná neběží (GitHub vypíná cron po 60 dnech nečinnosti repa). Zkontroluj záložku Actions.</div>`;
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
// základní sloupce (výchozí tabulka)
[
  { key: 'symbol', label: 'Ticker', title: 'Ticker a název (vždy zobrazen)', group: 'Základ', type: 'text', get: t => t.symbol,
    html: t => `<span class="sym">${esc(t.symbol)}</span><div class="nm">${esc(t.name)}</div>`, def: true, order: 0, mobile: true },
  { key: 'price', label: 'Cena', title: 'Poslední cena v měně titulu', group: 'Základ', type: 'px', get: t => t.m.price,
    html: t => `${fmtPx(t.m.price)} <span class="muted small">${esc(t.currency || '')}</span>`, def: true, order: 10, mobile: true },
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
  { key: 'ev', label: 'Události', title: 'Nejbližší výsledky 📊, ex-dividend 💰, nákupy insiderů 👤, varování ⚠', group: 'Události a zprávy', type: 'html',
    get: t => t.events?.earnings || t.events?.ex_div || '9999', html: evBadges, def: true, order: 120 },
].forEach(c => INV.addColumn(c));
Object.assign(INV.colPresets, {   // klíče ze sloupců rozšíření cols_*; chybějící se ignorují
  'Základ': ['symbol', 'price', 'chg_1d', 'ret_ytd', 'ret_1y', 'spark', 'ev'],
  'Výkonnost': ['symbol', 'price', 'chg_1d', 'ret_1w', 'ret_1m', 'ret_3m', 'ret_6m', 'ret_ytd', 'ret_1y', 'ret_1y_czk', 'cagr_3y', 'cagr_5y', 'cagr_10y', 'spark'],
  'Riziko': ['symbol', 'price', 'chg_1d', 'vol_1y', 'sharpe_1y', 'mdd', 'dd', 'beta_3y', 'rsi14', 'dist_sma200', 'pos'],
  'Ocenění': ['symbol', 'price', 'f_mcap', 'pe', 'f_pe_fwd', 'f_peg', 'f_ps', 'f_pb', 'f_ev_ebitda', 'f_fcf_yield', 'a_up', 'dd'],
  'Dividendy': ['symbol', 'price', 'dv_yld', 'dv_fwd_yld', 'dv_ttm', 'dv_g1', 'dv_g5', 'dv_streak', 'dv_freq', 'dv_ex', 'dv_pay', 'dv_wht', 'cz_dps_yld'],
  'Portfolio': ['symbol', 'price', 'chg_1d', 'pf_qty', 'pf_value', 'pf_weight', 'pf_target', 'pf_pl', 'pf_pl_pct', 'pf_today'],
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
function viewList(app) {
  const listed = S.tickers.filter(isListed);
  const groups = [...new Set(listed.map(t => t.group || 'Ostatní'))];
  let g = localStorage.getItem(LS.group) || 'Vše';
  if (g !== 'Vše' && !groups.includes(g)) g = 'Vše';
  let [sk, sd] = (localStorage.getItem(LS.sort) || 'group:1').split(':');
  sd = +sd < 0 ? -1 : 1;
  let panelOpen = false;
  const syncChips = () => $('#chips').querySelectorAll('.chip').forEach(c => c.classList.toggle('active',
    c.dataset.g === g || (c.id === 'bygroup' && sk === 'group') || (c.id === 'colbtn' && panelOpen)));
  const draw = () => {
    const vis = colsVisible().map(k => COLMAP.get(k));
    const mob = new Map(vis.map(c => [c.key, colMob(c)]));
    if (sk !== 'group' && !vis.some(c => c.key === sk && c.sort !== false)) {   // třídicí sloupec je skrytý → podle skupin
      sk = 'group'; sd = 1; localStorage.setItem(LS.sort, 'group:1'); syncChips();
    }
    let rows = listed.filter(t => g === 'Vše' || t.group === g);
    const gi = t => groups.indexOf(t.group || 'Ostatní');   // pořadí skupin jako ve watchlistu
    const sc = COLMAP.get(sk), key = new Map(rows.map(t => [t, sk === 'group' ? gi(t) * 1000 + S.tickers.indexOf(t) : colVal(sc, t)]));
    rows = [...rows].sort((a, b) => {
      const x = key.get(a), y = key.get(b);
      return (x == null) - (y == null) || (x == null ? 0 : (typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'cs') : x - y) * sd);
    });
    const body = [];
    let lastG = null;
    for (const t of rows) {
      if (sk === 'group' && g === 'Vše' && t.group !== lastG) { body.push(`<tr class="grp"><td colspan="${vis.length}">${esc(t.group)}</td></tr>`); lastG = t.group; }
      body.push(`<tr class="click" data-s="${esc(t.symbol)}">${vis.map(c => colTd(c, t, mob.get(c.key))).join('')}</tr>`);
    }
    const tbl = $('#tbl');
    tbl.innerHTML = `<thead><tr>${vis.map(c => `<th data-k="${c.key}" class="${mob.get(c.key) ? '' : 'hide-m'} ${sk === c.key ? 'sorted' + (sd > 0 ? ' asc' : '') : ''} ${c.sort === false ? 'nosort' : ''}" title="${esc(c.title)}">${esc(c.label)}${c.key === 'symbol' ? '' : '<span class="colx" title="Skrýt sloupec">×</span>'}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody>`;
    tbl.tHead.onclick = e => {
      const th = e.target.closest('th'), k = th?.dataset.k, c = COLMAP.get(k); if (!c) return;
      if (e.target.classList.contains('colx')) { setVis(colsVisible().filter(x => x !== k)); return; }
      if (c.sort === false) return;
      if (sk === k) sd = -sd; else { sk = k; sd = k === 'symbol' || c.type === 'text' ? 1 : -1; }
      localStorage.setItem(LS.sort, `${sk}:${sd}`); syncChips(); draw();
    };
    tbl.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => location.hash = '#/t/' + encodeURIComponent(tr.dataset.s));
    $('#colnote').innerHTML = `Výnosy jsou celkové (vč. dividend) v měně titulu${vis.some(c => c.key === 'ret_1y_czk') ? '; „1R v Kč“ zahrnuje i vliv kurzu (ČNB)' : ''}.
      Klikni na řádek pro detail, na záhlaví pro třídění; sloupce vybereš v „⚙ Sloupce“ (popis sloupce ukáže najetí myší na záhlaví). Ticker přidáš v ⚙ Nastavení.`;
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
  const movers = listed.filter(t => t.m.chg_1d != null).sort((a, b) => Math.abs(b.m.chg_1d) - Math.abs(a.m.chg_1d)).slice(0, 4);
  app.innerHTML = staleBanner() + `
    <div class="cards">${movers.map(t => `<a class="card" href="#/t/${encodeURIComponent(t.symbol)}"><div class="k">${esc(t.symbol)} · dnes</div><div class="v ${cls(t.m.chg_1d)}">${pct(t.m.chg_1d, 2)}</div><div class="small muted">${fmtPx(t.m.price)} ${esc(t.currency || '')}</div></a>`).join('')}
      ${S.macro.slice(0, 2).map(x => `<a class="card" href="#/makro"><div class="k">${esc(x.name)}</div><div class="v">${fmt(x.value, x.unit === '%' ? 2 : 0)}${x.unit === '%' ? ' %' : ''}</div><div class="small ${cls(x.chg)}">${x.unit === '%' ? fmt(x.chg, 2) + ' p.b.' : pct(x.chg, 2)}</div></a>`).join('')}</div>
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
  draw();
}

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
async function viewTicker(app, sym) {
  const d = await getJSON(`data/t/${safe(sym)}.json`);
  const m = d.m, f = d.fundamentals?.m, ins = d.insiders, ev = d.events_full || {};
  const kv = pairs => `<div class="kv">${pairs.filter(p => p[1] != null && p[1] !== '–').map(([k, v]) => `<div><span>${k}</span><span class="num">${v}</span></div>`).join('')}</div>`;
  app.innerHTML = staleBanner() + `
    <p class="small"><a href="#/">← přehled</a></p>
    <div class="detail-head"><h1>${esc(d.symbol)}</h1><span class="muted">${esc(d.name)}</span>
      <span class="price">${fmtPx(m.price)} <span class="small muted">${esc(d.currency || '')}</span></span>
      <span class="${cls(m.chg_1d)}">${pct(m.chg_1d, 2)}</span>
      <span class="small muted">k ${dcz(m.last_date)}${m.price_czk ? ` · ${fmt(m.price_czk, 2)} Kč` : ''}</span>
      ${(d.warn || []).map(w => `<span class="badge warn">⚠ ${esc(w)}</span>`).join('')}
      ${d.src && d.src !== 'yahoo' ? `<span class="badge" title="poslední ceny ze záložního zdroje (Yahoo nedodalo data)">zdroj: ${esc(d.src)}</span>` : ''}</div>
    <div class="toolbar" id="rng">${['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'].map(r => `<button data-r="${r}" ${r === '1R' ? 'class="on"' : ''}>${r}</button>`).join('')}
      <span style="width:12px"></span><button id="mode">Svíčky</button><button id="cmp" title="porovnání s benchmarkem v %">vs ${esc(S.benchmark || '')}</button>
      <button id="smab" class="on">SMA 50/200</button></div>
    <div id="chart"><div id="legend"></div></div>
    <div class="two">
      <div><h2>Výkonnost a riziko</h2>${kv([
        ['1 týden', pct(m.ret_1w)], ['1 měsíc', pct(m.ret_1m)], ['3 měsíce', pct(m.ret_3m)], ['YTD', pct(m.ret_ytd)], ['YTD v Kč', pct(m.ret_ytd_czk)],
        ['1 rok', pct(m.ret_1y)], ['1 rok v Kč', pct(m.ret_1y_czk)], ['3 roky p.a.', pct(m.cagr_3y)], ['5 let p.a.', pct(m.cagr_5y)], ['10 let p.a.', pct(m.cagr_10y)],
        ['Volatilita 1R', pct(m.vol_1y, 1, false)], ['Sharpe 1R', fmt(m.sharpe_1y, 2)], ['Max. propad', `${pct(m.mdd, 0, false)} <span class="muted small">(${dcz(m.mdd_trough)})</span>`],
        ['Od maxima', `${pct(m.dd_from_ath, 1, false)} <span class="muted small">(max ${dcz(m.ath_date)})</span>`],
        ['52T min / max', `${fmtPx(m.lo_52w)} / ${fmtPx(m.hi_52w)}`], [`Beta vs ${esc(S.benchmark)}`, fmt(m.beta_3y, 2)], ['Korelace 3R', fmt(m.corr_3y, 2)],
        ['Dividenda 12M', m.div_ttm ? `${fmt(m.div_ttm, 2)} (${pct(m.div_yield_ttm, 2, false)})` : null],
      ])}
      <p class="small muted">Technické: SMA200 ${fmtPx(m.sma200)} (${m.above_sma200 ? 'cena NAD' : 'cena POD'}),
        RSI14 ${fmt(m.rsi14, 0)}${m.last_cross ? `, poslední ${m.last_cross.type === 'golden' ? 'golden' : 'death'} cross ${dcz(m.last_cross.date)}` : ''}. Pro dlouhodobé investování spíš šum.</p>
      ${f ? `<h2>Fundamenty <span class="small muted">TTM · SEC EDGAR · ${esc(d.fundamentals.last_10x || '')}</span></h2>${kv([
        ['Tržní kapitalizace', big(f.market_cap)], ['Tržby', big(f.revenue)], ['Čistý zisk', big(f.net_income)], ['Free cash flow', big(f.fcf)],
        ['P/E', fmt(f.pe, 1)], ['P/S', fmt(f.ps, 1)], ['P/B', fmt(f.pb, 1)], ['EV/EBITDA', fmt(f.ev_ebitda, 1)], ['FCF yield', pct(f.fcf_yield, 1, false)],
        ['Hrubá marže', pct(f.gross_margin, 1, false)], ['Provozní marže', pct(f.operating_margin, 1, false)], ['Čistá marže', pct(f.net_margin, 1, false)],
        ['EPS (zředěný)', fmt(f.eps_diluted, 2)], ['Dluh', big(f.total_debt)], ['Hotovost + inv.', big(f.cash_and_st_inv)],
      ])}<p class="small muted">Vypočteno z XBRL výkazů 10-K/10-Q (GAAP). Jednorázové položky mohou P/E zkreslit.</p>` : ''}
      ${d.profile?.summary || d.profile?.category ? `<h2>Profil</h2>${kv([['Sektor', esc(d.sector)], ['Odvětví', esc(d.profile.industry)], ['Země', esc(d.profile.country)], ['Kategorie', esc(d.profile.category)], ['Emitent', esc(d.profile.fund_family)], ['TER', d.profile.ter ? fmt(d.profile.ter, 2) + ' %' : null], ['Velikost fondu', big(d.profile.fund_aum)], ['ISIN', esc(d.isin)]])}
        ${d.profile.summary ? `<details><summary>Popis</summary><p class="small">${esc(d.profile.summary)}</p></details>` : ''}${d.profile.website ? `<p class="small"><a href="${esc(d.profile.website)}" rel="noopener">${esc(d.profile.website)}</a></p>` : ''}` : ''}
      </div>
      <div>
        <h2>Události</h2>${kv([['Výsledky', ev.earnings ? dcz(ev.earnings) : null], ['Odhad EPS', ev.eps_est != null ? fmt(ev.eps_est, 2) : null], ['Ex-dividend', ev.ex_div ? dcz(ev.ex_div) : null], ['Výplata dividendy', ev.div_pay ? dcz(ev.div_pay) : null]]) || '<p class="muted small">Žádné známé.</p>'}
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
  drawChart(d);
  renderExt(INV.tickerSections, $('#ext-ticker'), d, S);
}

async function drawChart(d) {
  if (!window.LightweightCharts) { await new Promise(r => setTimeout(r, 100)); if (!window.LightweightCharts) return; }
  const L = LightweightCharts, el = $('#chart');
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const o = d.ohlcv, n = o.t.length;
  const bars = o.t.map((t, i) => ({ time: t, open: o.o[i], high: o.h[i], low: o.l[i], close: o.c[i] }));
  const line = o.t.map((t, i) => ({ time: t, value: o.c[i] }));
  const sma = k => o.c.map((_, i) => i < k - 1 ? null : { time: o.t[i], value: o.c.slice(i - k + 1, i + 1).reduce((a, b) => a + b, 0) / k }).filter(Boolean);
  let mode = 'line', cmp = false, showSma = true, series = [], rangeKey = '1R';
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
  const visibleFrom = () => {
    const last = o.t[n - 1], dt = new Date(last);
    const back = { '1M': [0, 1], '3M': [0, 3], '1R': [1, 0], '3R': [3, 0], '5R': [5, 0] }[rangeKey];
    if (rangeKey === 'YTD') return last.slice(0, 4) + '-01-01';
    if (!back) return o.t[0];
    dt.setFullYear(dt.getFullYear() - back[0]); dt.setMonth(dt.getMonth() - back[1]);
    return dt.toISOString().slice(0, 10);
  };
  const setRange = () => chart.timeScale().setVisibleRange({ from: visibleFrom() < o.t[0] ? o.t[0] : visibleFrom(), to: o.t[n - 1] });
  await build(); setRange();
  $('#rng').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.r) { rangeKey = b.dataset.r; $('#rng').querySelectorAll('[data-r]').forEach(x => x.classList.toggle('on', x === b)); if (cmp) await build(); setRange(); return; }
    if (b.id === 'mode') { mode = mode === 'line' ? 'candle' : 'line'; b.textContent = mode === 'line' ? 'Svíčky' : 'Čára'; cmp = false; $('#cmp').classList.remove('on'); }
    if (b.id === 'cmp') { cmp = !cmp; b.classList.toggle('on', cmp); }
    if (b.id === 'smab') { showSma = !showSma; b.classList.toggle('on', showSma); }
    await build(); setRange();
  };
}

// =============== PORTFOLIO (lokálně / šifrovaně) ===============
const TX_HELP = `datum,symbol,typ,kusy,cena,mena,poplatek,kurz
2023-03-15,SXR8.DE,BUY,2,370.00,EUR,1.00,
2024-01-10,NVDA,BUY,20,54.35,USD,0,
2024-03-12,MSFT,BUY,3,415.28,USD,0,
2024-06-03,AAPL,BUY,5,194.03,USD,0,
2024-09-16,RHM.DE,BUY,2,510.00,EUR,1.00,
2025-02-10,AAPL,SELL,2,227.65,USD,0,
2025-04-02,BTC-USD,BUY,0.01,82485.70,USD,0,
2025-05-15,AAPL,DIV,3,0.26,USD,0,`;

function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].toLowerCase().split(sep).map(s => s.trim());
  const idx = k => head.findIndex(h => k.includes(h));
  const I = { d: idx(['datum', 'date']), s: idx(['symbol', 'ticker']), t: idx(['typ', 'type']), q: idx(['kusy', 'qty', 'quantity', 'mnozstvi']), p: idx(['cena', 'price']),
    c: idx(['mena', 'měna', 'currency']), f: idx(['poplatek', 'fee']), x: idx(['kurz', 'fx']) };
  if (I.d < 0 || I.s < 0 || I.q < 0 || I.p < 0) throw new Error('CSV musí mít sloupce aspoň: datum, symbol, kusy, cena');
  const num = v => v == null || v === '' ? null : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  const iso = v => { const m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(v || ''); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; };
  return lines.slice(1).map(l => {
    const c = l.split(sep).map(s => s.trim());
    return { date: iso(c[I.d]), symbol: c[I.s].toUpperCase(), type: (I.t >= 0 ? c[I.t] : 'BUY').toUpperCase() || 'BUY', qty: num(c[I.q]), price: num(c[I.p]),
      currency: I.c >= 0 ? c[I.c] : null, fee: I.f >= 0 ? num(c[I.f]) || 0 : 0, fx: I.x >= 0 ? num(c[I.x]) : null };
  }).filter(t => t.date && t.symbol && t.qty != null).sort((a, b) => a.date.localeCompare(b.date));
}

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

async function viewPortfolio(app) {
  let txs = await loadTx();
  let encAvail = false;
  try { const r = await fetch('portfolio.enc.json', { cache: 'no-cache' }); encAvail = r.ok; } catch { }
  if (!txs) {
    app.innerHTML = `<h1>Portfolio</h1>
      <div class="banner">🔒 Tvé pozice se <b>nikdy neposílají na server</b> ani do veřejného repa v čitelné podobě. Ukládají se jen v tomto prohlížeči
        (localStorage), případně jako <b>šifrovaný</b> soubor <code>portfolio.enc.json</code>, který otevřeš heslem na libovolném zařízení.</div>
      ${encAvail ? `<h2>Odemknout šifrované portfolio</h2><p><input type="password" id="pw" placeholder="heslo" autocomplete="current-password"> <button class="primary" id="unlock">Odemknout</button> <span id="err" class="down"></span></p>` : ''}
      <h2>Vložit transakce (CSV)</h2>
      <p class="small muted">Sloupce: <code>datum,symbol,typ,kusy,cena,mena,poplatek,kurz</code>. Typ = BUY / SELL / DIV (u DIV: kusy=1, cena=čistá částka).
        Kurz je nepovinný – jinak se použije kurz ČNB ke dni obchodu. Symbol musí být ve watchlistu (kvůli ceně). Oddělovač čárka nebo středník.</p>
      <textarea id="csv" rows="10" placeholder="${esc(TX_HELP)}"></textarea>
      <p><button class="primary" id="save">Uložit do prohlížeče</button> <label class="btn">Načíst soubor <input type="file" id="file" accept=".csv,.txt" hidden></label>
        <button id="demo">Vyzkoušet ukázku</button> <span id="err2" class="down"></span></p>`;
    const accept = text => { try { const t = parseCSV(text); if (!t.length) throw new Error('žádné řádky'); localStorage.setItem(LS.tx, JSON.stringify(t)); localStorage.setItem(LS.tx + '.csv', text); route(); } catch (e) { $('#err2').textContent = e.message; } };
    $('#save').onclick = () => accept($('#csv').value);
    $('#demo').onclick = () => accept(TX_HELP);
    $('#file').onchange = async e => accept(await e.target.files[0].text());
    if (encAvail) $('#unlock').onclick = async () => {
      try { const blob = await (await fetch('portfolio.enc.json', { cache: 'no-cache' })).json(); accept(await decryptBlob(blob, $('#pw').value)); }
      catch { $('#err').textContent = 'Špatné heslo nebo poškozený soubor.'; }
    };
    return;
  }
  const P = await computePortfolio(txs);
  const pl = P.total - P.cost;
  const palette = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#8b5cf6', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#64748b'];
  const alloc = key => { const m = {}; P.pos.forEach(p => { if (p.value) { const k = key(p) || '?'; m[k] = (m[k] || 0) + p.value; } }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const allocBar = (title, arr) => `<h3>${title}</h3><div class="alloc">${arr.map(([k, v], i) => `<span style="width:${v / P.total * 100}%;background:${palette[i % 10]}" title="${esc(k)} ${pct(v / P.total, 1, false)}"></span>`).join('')}</div>
    <div class="legend-row">${arr.map(([k, v], i) => `<span><i class="dot" style="background:${palette[i % 10]}"></i>${esc(k)} ${pct(v / P.total, 1, false)}</span>`).join('')}</div>`;
  const withTarget = P.pos.filter(p => p.tick?.target_weight);
  const tgtSum = withTarget.reduce((s, p) => s + p.tick.target_weight, 0);
  const soon = P.lots.filter(l => l.days > 0 && l.days <= 90);
  const freeNow = P.lots.filter(l => l.days <= 0);
  const left100 = Math.max(0, 100000 - P.yr.proceeds);
  app.innerHTML = staleBanner() + `<h1>Portfolio</h1>
    ${P.warn.length ? `<div class="banner warn">⚠ ${P.warn.map(esc).join('<br>⚠ ')}</div>` : ''}
    <div class="cards">
      <div class="card"><div class="k">Hodnota</div><div class="v">${czk(P.total)}</div></div>
      <div class="card"><div class="k">Nákupní cena (FIFO)</div><div class="v">${czk(P.cost)}</div></div>
      <div class="card"><div class="k">Nerealizovaný zisk</div><div class="v ${cls(pl)}">${czk(pl)}</div><div class="small ${cls(pl)}">${pct(pl / P.cost)}</div></div>
      <div class="card"><div class="k">Roční výnos (XIRR)</div><div class="v ${cls(P.xirr)}">${pct(P.xirr)}</div><div class="small muted">peněžně vážený, p.a.</div></div>
      <div class="card"><div class="k">Dnes</div><div class="v ${cls(P.pos.reduce((s, p) => s + (p.value && p.chg1d ? p.value * p.chg1d / (1 + p.chg1d) : 0), 0))}">${czk(P.pos.reduce((s, p) => s + (p.value && p.chg1d ? p.value * p.chg1d / (1 + p.chg1d) : 0), 0))}</div></div>
    </div>
    <h2>Pozice</h2><div class="scroll"><table class="grid"><thead><tr><th>Ticker</th><th>Kusy</th><th>Ø nákup (Kč)</th><th>Hodnota</th><th>Zisk</th><th>%</th><th>Dnes</th><th>Váha</th><th class="hide-m">Cíl</th></tr></thead><tbody>
      ${P.pos.filter(p => p.qty > 1e-9).sort((a, b) => (b.value || 0) - (a.value || 0)).map(p => `<tr class="click" onclick="location.hash='#/t/${encodeURIComponent(p.symbol)}'">
        <td><span class="sym">${esc(p.symbol)}</span><div class="nm">${esc(p.tick?.name || 'není ve watchlistu!')}</div></td>
        <td class="num money">${fmt(p.qty, p.qty % 1 ? 3 : 0)}</td><td class="num">${fmt(p.cost / p.qty, 2)}</td><td class="num">${czk(p.value)}</td>
        <td class="num ${cls(p.pl)}">${czk(p.pl)}</td>${pctTd(p.pl / p.cost)}${pctTd(p.chg1d, 2)}
        <td class="num">${pct(p.value / P.total, 1, false)}</td><td class="num hide-m">${p.tick?.target_weight ? p.tick.target_weight + ' %' : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="two"><div>${allocBar('Podle skupiny', alloc(p => p.tick?.group))}${allocBar('Podle měny', alloc(p => p.currency))}</div>
    <div>${tgtSum ? `<h3>Dorovnání novým vkladem (bez prodeje)</h3>
      <p>Vklad <input id="dep" type="number" value="10000" step="1000" style="width:110px"> Kč → <span id="rebal" class="small"></span></p>
      <p class="small muted">Cíle (target_weight) nastavíš ve watchlist.yml. Nakupuje se jen podváženému – žádný prodej, žádná daň.</p>` : ''}</div></div>

    <h2>Daně (ČR) <span class="small muted">orientačně – nejde o daňové poradenství</span></h2>
    <div class="cards">
      <div class="card"><div class="k">Letos prodáno (hrubý příjem)</div><div class="v">${czk(P.yr.proceeds)}</div><div class="small ${left100 > 0 ? 'up' : 'down'}">do limitu 100 000 Kč zbývá ${czk(left100)}</div></div>
      <div class="card"><div class="k">Letos zdanitelný zisk z prodejů</div><div class="v">${czk(P.yr.proceeds <= 100000 ? 0 : Math.max(0, P.yr.gainTaxable))}</div><div class="small muted">${P.yr.proceeds <= 100000 ? 'pod limitem 100k → osvobozeno' : P.yr.gainTaxable < 0 ? `ztráta ${fmt(-P.yr.gainTaxable, 0)} Kč – započte se jen proti letošním ziskům, nepřenáší se` : 'jen loty bez splněného časového testu'}</div></div>
      <div class="card"><div class="k">Letos dividendy (čistě)</div><div class="v">${czk(P.yr.divs)}</div><div class="small muted">US: 15 % srážka s W-8BEN</div></div>
      <div class="card"><div class="k">Po časovém testu</div><div class="v">${czk(freeNow.reduce((s, l) => s + (l.val || 0), 0))}</div><div class="small muted">lze prodat bez daně (${freeNow.length} lotů)</div></div>
    </div>
    ${soon.length ? `<div class="banner">⏳ Do 90 dní splní časový test: ${soon.map(l => `<b>${esc(l.symbol)}</b> ${fmt(l.qty, 2)} ks (${dcz(l.free)}, za ${l.days} d)`).join(', ')}. Neprodávej dřív, pokud nechceš danit zisk.</div>` : ''}
    <details><summary>Loty a časový test (${P.lots.length})</summary><table class="grid small"><thead><tr><th>Ticker</th><th>Nákup</th><th>Kusy</th><th>Nákup (Kč)</th><th>Hodnota</th><th>Zisk</th><th>Osvobozeno od</th></tr></thead><tbody>
      ${P.lots.map(l => `<tr><td>${esc(l.symbol)}</td><td>${dcz(l.date)}</td><td class="num money">${fmt(l.qty, 2)}</td><td class="num">${czk(l.costCzk)}</td><td class="num">${czk(l.val)}</td><td class="num ${cls(l.gain)}">${czk(l.gain)}</td>
        <td class="num ${l.days <= 0 ? 'up' : l.days <= 90 ? 'warn' : ''}">${l.days <= 0 ? '✔ ' : ''}${dcz(l.free)}${l.days > 0 ? ` (${l.days} d)` : ''}</td></tr>`).join('')}</tbody></table>
      <p class="small muted">Časový test u cenných papírů = 3 roky mezi nabytím a prodejem (§ 4 odst. 1 písm. u) ZDP); počítáme od data obchodu, pro jistotu prodávej až pár dní po uvedeném datu (vypořádání T+2).
      Limit 100 000 Kč (§ 4/1/t) se počítá z hrubých příjmů z prodejů za rok – zde konzervativně ze všech prodejů. Od 1. 1. 2026 už pro cenné papíry neplatí strop 40 mil. Kč. Kurz ČNB ke dni obchodu (nebo jednotný kurz GFŘ).</p></details>

    <div id="ext-portfolio"></div>
    <h2>Správa dat</h2>
    <p><button id="edit">Upravit transakce</button> <button id="enc">Stáhnout šifrovaně (portfolio.enc.json)</button> <button id="csvdl">Stáhnout CSV</button> <button id="clear">Smazat z prohlížeče</button></p>
    <p class="small muted">Šifrovaný soubor nahraj do kořene repa (složka <code>site/</code>) – pak portfolio otevřeš heslem z mobilu i jiného PC. Šifra AES-256-GCM, klíč z hesla PBKDF2 (600 000 iterací). Použij silné heslo – soubor je veřejně ke stažení.</p>`;
  if (tgtSum) {
    const rebal = () => {
      const dep = +$('#dep').value || 0, tot = P.total + dep;
      const needs = withTarget.map(p => ({ s: p.symbol, need: Math.max(0, p.tick.target_weight / tgtSum * tot - (p.value || 0)), px: p.tick.m.price_czk }));
      const sumNeed = needs.reduce((s, x) => s + x.need, 0) || 1;
      $('#rebal').innerHTML = needs.filter(x => x.need > 0).map(x => { const amt = dep * x.need / sumNeed; return `<b>${esc(x.s)}</b> ${czk(amt)} (~${fmt(amt / x.px, 2)} ks)`; }).join(' · ') || 'vše v cíli';
    };
    $('#dep').oninput = rebal; rebal();
  }
  renderExt(INV.portfolioSections, $('#ext-portfolio'), { P, txs, S });
  $('#edit').onclick = () => { const csv = localStorage.getItem(LS.tx + '.csv') || ''; localStorage.removeItem(LS.tx); route().then(() => { $('#csv').value = csv; }); };
  $('#clear').onclick = () => { if (confirm('Smazat portfolio z tohoto prohlížeče? (soubor portfolio.enc.json v repu zůstane)')) { localStorage.removeItem(LS.tx); localStorage.removeItem(LS.tx + '.csv'); route(); } };
  $('#csvdl').onclick = () => download('transakce.csv', localStorage.getItem(LS.tx + '.csv') || '');
  $('#enc').onclick = async () => {
    const pw = prompt('Heslo pro šifrování (min. 12 znaků):'); if (!pw) return;
    if (pw.length < 12) return alert('Heslo je moc krátké.');
    if (prompt('Zopakuj heslo:') !== pw) return alert('Hesla se neshodují.');
    download('portfolio.enc.json', JSON.stringify(await encryptText(localStorage.getItem(LS.tx + '.csv') || '', pw)));
  };
}

// =============== KALENDÁŘ ===============
async function viewCalendar(app) {
  const today = new Date().toISOString().slice(0, 10);
  const ev = [];
  for (const t of S.tickers) for (const [k, lbl] of [['earnings', '📊 výsledky'], ['ex_div', '💰 ex-dividenda'], ['div_pay', '💵 výplata dividendy']])
    if (t.events?.[k] && t.events[k] >= today) ev.push({ d: t.events[k], t, lbl });
  // sloučené události (splity, Dluhopisy Republiky, další rozšíření) – pipeline/x_calendar.py
  let X = null; try { X = await getJSON('data/x_calendar.json'); } catch { }
  const KIND = { split: '✂️ split', bond: '🇨🇿 Dluhopisy Republiky' };
  for (const e of X?.events || []) if (e.date >= today) {
    const t = S.tickers.find(x => x.symbol === e.symbol) || (e.symbol ? { symbol: e.symbol, name: '' } : null);
    ev.push({ d: e.date, t, lbl: KIND[e.kind] || '📌 ' + esc(e.kind || 'událost'), title: e.title, note: e.note, url: e.url });
  }
  ev.sort((a, b) => a.d.localeCompare(b.d));
  const B = X?.bonds, ow = B?.open;
  const ics = new URL('data/calendar.ics', location.href).href;
  const row = e => `<tr${e.t?.name !== undefined && e.t.name !== '' ? ` class="click" onclick="location.hash='#/t/${encodeURIComponent(e.t.symbol)}'"` : ''}><td>${new Date(e.d).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })}</td>
    <td>${e.lbl}${e.title ? `<div class="small">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(e.title)}</a>` : esc(e.title)}</div>` : ''}</td>
    <td class="sym">${esc(e.t?.symbol || '')}</td><td class="hide-m muted">${esc(e.t?.name || e.note || '')}</td></tr>`;
  app.innerHTML = `<h1>Kalendář</h1>
    <div class="banner">📅 Odebírej v Google / Apple kalendáři: <code>${esc(ics)}</code> <button id="cp">Kopírovat</button>
      <a class="btn" href="${esc(ics.replace(/^https?:/, 'webcal:'))}">Otevřít v kalendáři</a>
      <br><span class="small muted">Google: Další kalendáře → Přidat z URL (obnovuje se zhruba 1× denně).</span></div>
    ${ow ? `<div class="banner">🇨🇿 <b>Dluhopisy Republiky:</b> upisovací období běží do ${dcz(ow.end)} (emise ${dcz(ow.issue)}) – ${esc((ow.products || []).join(', '))}.
      <a href="${esc(B.info)}" target="_blank" rel="noopener">dluhopisy.gov.cz</a></div>` : ''}
    ${ev.length ? `<table class="grid"><thead><tr><th>Datum</th><th>Událost</th><th>Ticker</th><th class="hide-m">Název</th></tr></thead><tbody>
      ${ev.map(row).join('')}</tbody></table>`
      : '<p class="muted">Žádné známé události (u ETF a evropských titulů Yahoo termíny často nemá).</p>'}
    ${B ? `<p class="small muted">Dluhopisy Republiky: termíny z emisních kalendářů MF ČR (ručně ověřeno ${dcz(B.verified)}${B.checked ? `, stránka kontrolována ${dcz(B.checked)}` : ''}${B.changed_at ? `, <b>změna stránky ${dcz(B.changed_at)}</b>` : ''}). Emitent může období ukončit dříve.
      Splity: Yahoo Finance. Informace, ne doporučení.</p>` : ''}
    <div id="ext-cal"></div>`;
  $('#cp').onclick = () => navigator.clipboard.writeText(ics);
  if (INV.marketCal) INV.marketCal($('#ext-cal'), S);
}

// =============== MAKRO ===============
async function viewMacro(app) {
  const fx = await getJSON('data/fx.json');
  const fxTiles = Object.keys(fx).filter(k => !['t', 'src'].includes(k)).map(c => {
    const a = fx[c], last = a.at(-1), i1 = Math.max(0, a.length - 253), wk = a.slice(-260).filter((_, i) => i % 5 === 0);
    return `<div class="card"><div class="k">${c}/CZK (ČNB)</div><div class="v">${fmt(last, 3)}</div><div class="small ${cls(last / a.at(-2) - 1)}">${pct(last / a.at(-2) - 1, 2)} · 1R ${pct(last / a[i1] - 1, 1)}</div>${spark(wk, 140, 30)}</div>`;
  }).join('');
  app.innerHTML = `<h1>Makro</h1><div id="ext-macro"></div><div class="cards">${S.macro.map(x => `<div class="card"><div class="k">${esc(x.name)}</div>
    <div class="v">${fmt(x.value, x.unit === '%' ? 2 : x.value > 1000 ? 0 : 2)}${x.unit === '%' ? ' %' : ''}</div>
    <div class="small ${cls(x.chg)}">${x.unit === '%' ? (x.chg != null ? (x.chg > 0 ? '+' : '') + fmt(x.chg, 2) + ' p.b.' : '') : pct(x.chg, 2)} · 1R ${x.unit === '%' ? (x.chg_1y != null ? (x.chg_1y > 0 ? '+' : '') + fmt(x.chg_1y, 2) + ' p.b.' : '–') : pct(x.chg_1y, 1)}</div>
    ${spark(x.spark, 140, 30)}<div class="small muted">${dcz(x.date)}</div></div>`).join('')}</div>
    <h2>Kurzy</h2><div class="cards">${fxTiles}</div>
    <p class="small muted">Panel upravíš v <code>config/watchlist.yml → macro</code> (Yahoo symboly nebo <code>fred:ID</code> z fred.stlouisfed.org).</p>`;
  await renderExt(INV.macroSections, $('#ext-macro'), S);
}

// =============== NASTAVENÍ / OVLÁDÁNÍ ===============
function viewSettings(app) {
  const r = repo();
  const gh = p => r ? `https://github.com/${r}/${p}` : '#';
  const srcRows = Object.entries(S.sources || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.ok ? '✅' : '❌'}</td><td class="small">${esc(v.src || v.err || '')}${v.failed?.length ? ' – selhalo: ' + esc(v.failed.join(', ')) : ''}${v.date ? ' (' + dcz(v.date) + ')' : ''}${v.fired != null ? ' – odesláno ' + v.fired : ''}${v.fallback && Object.keys(v.fallback).length ? ' – záloha: ' + esc(Object.entries(v.fallback).map(([s, z]) => s + ' → ' + z).join(', ')) : ''}${v.sec != null ? ` <span class="muted">(${v.sec} s)</span>` : ''}</td></tr>`).join('');
  app.innerHTML = `<h1>Nastavení a ovládání</h1>
    ${r ? '' : '<div class="banner warn">Neznám adresu repozitáře (lokální běh) – odkazy níže fungují až na GitHub Pages.</div>'}
    <div class="cards">
      <a class="card" href="${gh('edit/main/config/watchlist.yml')}" target="_blank" rel="noopener"><div class="v">✏️ Watchlist</div><div class="small muted">upravit tickery, skupiny, cílové váhy, makro</div></a>
      <a class="card" href="${gh('issues/new?template=ticker.yml')}" target="_blank" rel="noopener"><div class="v">➕ Přidat ticker</div><div class="small muted">formulář (Issue) – pohodlné z mobilu</div></a>
      <a class="card" href="${gh('edit/main/config/alerts.yml')}" target="_blank" rel="noopener"><div class="v">🔔 Alerty</div><div class="small muted">pravidla upozornění</div></a>
      <a class="card" href="${gh('actions/workflows/update.yml')}" target="_blank" rel="noopener"><div class="v">🔄 Aktualizovat</div><div class="small muted">Run workflow = data hned</div></a>
    </div>
    <h2>Stav zdrojů při poslední aktualizaci</h2><table class="grid"><tbody>${srcRows}</tbody></table>
    <p class="small muted">Vygenerováno ${new Date(S.generated_at).toLocaleString('cs-CZ')} za ${S.build_seconds} s. Tickerů: ${S.tickers.length}.</p>
    <h2>Tento prohlížeč</h2>
    <p><button id="reset">Vymazat uložené preference</button></p>
    <p class="small muted">Instalace jako aplikace: v mobilu „Přidat na plochu“, v Chrome/Edge ikona instalace v adresním řádku.</p>`;
  $('#reset').onclick = () => { [LS.group, LS.sort, LS.blur, LS.cols, LS.colsSeen, LS.colsMob].forEach(k => localStorage.removeItem(k)); alert('Hotovo'); };
}

init();
