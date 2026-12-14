/* Rozšíření „cols_portfolio“: volitelné sloupce skupiny „Portfolio“ v tabulce Přehled (#/).
 * Vše se počítá jen v prohlížeči z transakcí v localStorage (INV.util.loadTx + computePortfolio,
 * vč. přepočtu splitů) – portfolio nikdy neopouští zařízení. Soukromé poznámky/hladiny z ext „notes“
 * (localStorage inv.notes). Portfolio se počítá jednou (cache podle transakcí + summary.generated_at),
 * gettery sloupců jen sahají do předpočítané mapy symbol → údaje.
 * Částky se obalují <span class="money"> → rozmazání tlačítkem 👁 (body.blur .money) jako v app.js.
 */
(() => {
  'use strict';
  const INV = window.INV;
  if (!INV || typeof INV.addColumn !== 'function') { console.warn('cols_portfolio: INV.addColumn chybí – sloupce Portfolio se nepřidají'); return; }
  const U = INV.util;
  const NOTES = 'inv.notes';
  const txKey = () => (U.LS?.tx) || 'inv.tx';
  const HINT = 'vyplní se po vložení transakcí v Portfoliu';
  const DAY = 864e5;

  // ---------- cache portfolia ----------
  let cacheKey = null, byS = null, busy = null;
  const keyNow = () => { const raw = localStorage.getItem(txKey()); return raw ? raw + '|' + (INV.S?.generated_at || '') : null; };

  /** Z výsledku computePortfolio sestaví mapu symbol → hodnoty pro sloupce (čistá funkce). */
  function build(P, today = new Date()) {
    const iso = today.toISOString().slice(0, 10), year = iso.slice(0, 4);
    const ago365 = new Date(today - 365 * DAY).toISOString().slice(0, 10);
    const out = {};
    for (const p of P.pos) {
      const open = p.lots.filter(l => l.qty > 1e-9);
      const qty = p.qty, held = qty > 1e-9;
      const pxQ = held ? open.reduce((s, l) => s + l.qty * l.price, 0) / qty : null;
      const first = open.length ? open.reduce((a, l) => (l.date < a ? l.date : a), open[0].date) : null;
      const lots = P.lots.filter(l => l.symbol === p.symbol);
      const freeQty = lots.filter(l => l.days <= 0).reduce((s, l) => s + l.qty, 0);
      const next = lots.filter(l => l.days > 0).map(l => l.free).sort()[0] || null;
      const chg = p.chg1d;
      out[p.symbol] = {
        qty: held ? qty : null,
        cur: p.currency || p.tick?.currency || '',
        avgQ: pxQ,
        avgCzk: held ? p.cost / qty : null,
        value: held ? p.value : null,
        weight: held && p.value != null && P.total ? p.value / P.total : null,
        pl: held ? p.pl : null,
        plPct: held && p.pl != null && p.cost ? p.pl / p.cost : null,
        today: held && p.value != null && chg != null ? p.value * chg / (1 + chg) : null,
        realYr: P.sales.filter(s => s.symbol === p.symbol && s.date.startsWith(year)).reduce((s, x) => s + x.gain, 0),
        realYrAny: P.sales.some(s => s.symbol === p.symbol && s.date.startsWith(year)),
        div12: P.divs.filter(d => d.symbol === p.symbol && d.date > ago365).reduce((s, d) => s + d.czk, 0),
        div12Any: P.divs.some(d => d.symbol === p.symbol && d.date > ago365),
        first,
        holdDays: first ? Math.floor((today - new Date(first)) / DAY) : null,
        nextFree: held ? next : null,
        freeShare: held ? freeQty / qty : null,
      };
    }
    // dividendy / prodeje u symbolů, které už nedržím (computePortfolio je z pos vyřadí, pokud realized = 0)
    const extra = {};
    for (const d of P.divs) if (d.date > ago365 && (extra[d.symbol] || !out[d.symbol])) (out[d.symbol] = extra[d.symbol] ??= { div12: 0, div12Any: true }).div12 += d.czk;
    return out;
  }

  /** Přepočítá portfolio, pokud se změnily transakce nebo summary. Vrací true, když se data změnila. */
  async function refresh() {
    const k = keyNow();
    if (k === cacheKey) return false;
    if (busy) return busy;
    busy = (async () => {
      try {
        const txs = k ? await U.loadTx() : null;
        byS = txs?.length && INV.S ? build(await U.computePortfolio(txs)) : null;
      } catch (e) { console.error('cols_portfolio:', e); byS = null; }
      cacheKey = k; busy = null; return true;
    })();
    return busy;
  }
  const row = t => byS?.[t.symbol] || null;
  const v = f => t => { const r = row(t); return r ? f(r, t) ?? null : null; };

  // ---------- soukromé poznámky (ext notes) – cache podle surového řetězce ----------
  let nRaw, nObj = {};
  const notes = () => { const raw = localStorage.getItem(NOTES); if (raw !== nRaw) { nRaw = raw; try { nObj = JSON.parse(raw) || {}; } catch { nObj = {}; } } return nObj; };
  const noteOf = t => { const n = notes()[t.symbol]; return n && (n.text?.trim() || n.levels?.length) ? n : null; };
  const nearestLevel = t => {
    const px = t.m?.price, lv = noteOf(t)?.levels;
    if (px == null || !lv?.length) return null;
    let best = null;
    for (const l of lv) if (l.price > 0) { const d = px / l.price - 1; if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, l }; }
    return best;
  };

  // ---------- formátování ----------
  const money = s => `<span class="money">${s}</span>`;
  const signed = (x, d = 0) => x == null || isNaN(x) ? '–' : `<span class="${U.cls(x)}">${money((x > 0 ? '+' : '') + U.fmt(x, d) + ' Kč')}</span>`;
  const qtyFmt = q => U.fmt(q, Math.abs(q % 1) > 1e-9 ? 4 : 0);
  const dash = '–';
  const yrs = d => d == null ? dash : d < 31 ? `${d} d` : d < 365 ? `${Math.floor(d / 30.44)} m.` : `${U.fmt(d / 365.25, 1)} r.`;

  // ---------- registrace sloupců ----------
  const pf = () => !!localStorage.getItem(txKey());
  const col = c => {
    const base = c.title;
    INV.addColumn(Object.defineProperty({ group: 'Portfolio', def: false, mobile: false, ...c }, 'title', {
      get: () => base + (c.noHint || pf() ? '' : ` – ${HINT}`), enumerable: true, configurable: true,
    }));
  };
  // nedržený titul s cílem = váha 0 (jen když portfolio existuje)
  const dev = t => t.target_weight && byS ? (row(t)?.weight ?? 0) * 100 - t.target_weight : null;
  let o = 300;
  col({ key: 'pf_qty', label: 'Kusy', title: 'Držené kusy (po přepočtu splitů)', type: 'num', order: o++,
    get: v(r => r.qty), html: t => { const q = row(t)?.qty; return q == null ? dash : money(qtyFmt(q)); } });
  col({ key: 'pf_avg', label: 'Prům. nákup', title: 'Průměrná nákupní cena otevřených lotů (FIFO) v měně titulu, bez poplatků', type: 'px', order: o++,
    get: v(r => r.avgQ), html: t => { const r = row(t); return r?.avgQ == null ? dash : money(`${U.fmtPx(r.avgQ)} <span class="muted small">${U.esc(r.cur)}</span>`); } });
  col({ key: 'pf_avg_czk', label: 'Prům. nákup Kč', title: 'Průměrná nákupní cena v Kč za kus (kurz ČNB ke dni nákupu, vč. poplatků)', type: 'czk', order: o++,
    get: v(r => r.avgCzk), html: t => { const x = row(t)?.avgCzk; return x == null ? dash : U.czk(x, x < 100 ? 2 : 0); } });
  col({ key: 'pf_value', label: 'Hodnota', title: 'Hodnota pozice v Kč (dnešní cena × kusy, kurz ČNB)', type: 'czk', order: o++,
    get: v(r => r.value), html: t => U.czk(row(t)?.value) });
  col({ key: 'pf_weight', label: 'Váha', title: 'Podíl pozice na hodnotě portfolia', type: 'pct_plain', digits: 1, order: o++, get: v(r => r.weight) });
  col({ key: 'pf_target', label: 'Cíl. váha', title: 'Cílová váha z watchlistu (target_weight)', noHint: true, type: 'pct_plain', digits: 1, order: o++,
    get: t => t.target_weight ? t.target_weight / 100 : null });
  col({ key: 'pf_dev', label: 'Odch. od cíle', title: 'Odchylka skutečné váhy od cílové (procentní body)', type: 'num', order: o++,
    get: t => dev(t),
    html: t => { const d = dev(t); return d == null ? dash : `${d > 0 ? '+' : ''}${U.fmt(d, 1)} p.b.`; } });
  col({ key: 'pf_pl', label: 'Nereal. Kč', title: 'Nerealizovaný zisk/ztráta v Kč (hodnota − nákupní cena otevřených lotů vč. poplatků)', type: 'czk', order: o++,
    get: v(r => r.pl), html: t => signed(row(t)?.pl) });
  col({ key: 'pf_pl_pct', label: 'Nereal. %', title: 'Nerealizovaný zisk/ztráta v % z nákupní ceny (v Kč, vč. kurzu)', type: 'pct', digits: 1, order: o++, get: v(r => r.plPct) });
  col({ key: 'pf_today', label: 'Dnes Kč', title: 'Dnešní změna hodnoty pozice v Kč (podle 1D změny ceny; bez vlivu dnešního pohybu kurzu)', type: 'czk', order: o++,
    get: v(r => r.today), html: t => signed(row(t)?.today) });
  col({ key: 'pf_real_ytd', label: 'Realiz. letos', title: 'Realizovaný zisk/ztráta z prodejů v tomto roce (FIFO, v Kč)', type: 'czk', order: o++,
    get: v(r => r.realYrAny ? r.realYr : null), html: t => { const r = row(t); return r?.realYrAny ? signed(r.realYr) : dash; } });
  col({ key: 'pf_div12', label: 'Divid. 12M', title: 'Přijaté dividendy za posledních 12 měsíců v Kč (čisté, podle transakcí DIV)', type: 'czk', order: o++,
    get: v(r => r.div12Any ? r.div12 : null), html: t => { const r = row(t); return r?.div12Any ? U.czk(r.div12) : dash; } });
  col({ key: 'pf_hold', label: 'Držím', title: 'Doba držení od nejstaršího otevřeného nákupu (FIFO)', type: 'days', order: o++,
    get: v(r => r.holdDays), html: t => { const r = row(t); return r?.holdDays == null ? dash : `<span title="od ${U.dcz(r.first)}">${yrs(r.holdDays)}</span>`; } });
  col({ key: 'pf_taxfree_date', label: 'Čas. test', title: 'Kdy další (nejstarší dosud zdanitelný) lot splní 3letý časový test – prodej od tohoto dne je osvobozen', type: 'date', order: o++,
    get: v(r => r.nextFree), html: t => { const r = row(t); if (!r || r.qty == null) return dash; return r.nextFree ? U.dcz(r.nextFree) : '<span class="up" title="všechny loty splňují časový test">✔ vše</span>'; } });
  col({ key: 'pf_taxfree_pct', label: 'Osvob. %', title: 'Podíl držených kusů, které už splňují 3letý časový test (prodej osvobozen od daně)', type: 'pct_plain', digits: 0, order: o++, get: v(r => r.freeShare) });
  col({ key: 'pf_note', label: '📝', title: 'Soukromá poznámka nebo cenové hladiny (jen v tomto prohlížeči)', noHint: true, type: 'html', order: o++,
    get: t => noteOf(t) ? 1 : null,
    html: t => { const n = noteOf(t); if (!n) return ''; const tip = (n.text || '').trim().slice(0, 200) + (n.levels?.length ? ` [hladin: ${n.levels.length}]` : ''); return `<span title="${U.esc(tip)}">📝</span>`; } });
  col({ key: 'pf_level', label: 'K hladině', title: 'Vzdálenost ceny od nejbližší soukromé cenové hladiny (cena / hladina − 1)', noHint: true, type: 'pct_plain', digits: 1, order: o++,
    get: t => nearestLevel(t)?.d ?? null,
    html: t => { const b = nearestLevel(t); return b ? `<span title="${U.esc((b.l.label || 'hladina') + ' ' + U.fmtPx(b.l.price))}">${U.pct(b.d, 1)}</span>` : dash; } });

  // ---------- přepočet: před prvním vykreslením + po změně transakcí ----------
  const onList = () => { const r = location.hash.replace(/^#\/?/, '').split('/')[0]; return r === ''; };
  INV.onInit && INV.onInit(() => refresh());
  INV.addListHook && INV.addListHook(async () => { if (await refresh() && onList()) U.route(); });
  window.addEventListener('storage', e => { if (e.key === txKey() || e.key === NOTES) refresh().then(ch => { if ((ch || e.key === NOTES) && onList()) U.route(); }); });
  INV.colsPortfolio = { build, refresh, get data() { return byS; } };   // pro ladění / testy
})();
