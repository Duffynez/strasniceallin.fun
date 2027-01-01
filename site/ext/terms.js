/* Pojmy na stránce → Učebnice.
 * Po každém vykreslení (#app, menu) označí známé pojmy ve „štítkových“ prvcích: hlavičky tabulek (th),
 * štítky karet (.card .k), labely metrik v detailu (.kv), nadpisy (h1–h3, summary, legend),
 * labely ve výběru sloupců a čipy. Běžný text se nehledá, aby z webu nebyl les odkazů.
 * Označený prvek dostane data-term="<id>" (vysvětlivku u myši dělá ext/tooltip.js).
 *  - neinteraktivní prvek: třída .term (tečkované podtržení) a klik → #/ucebnice/<id>
 *  - prvek, který už na klik něco dělá (řaditelné th, odkaz, tlačítko, label, čip, summary):
 *    jen data-term + malá ikonka „ⓘ“ (span.term-i), která vede do Učebnice a nic jiného nespustí.
 * Pojmy hledá INV.glossary.find(text) (ext/glossary.js). Vypínač v Nastavení (localStorage inv.terms).
 */
(() => {
  'use strict';
  const KEY = 'inv.terms';
  const enabled = () => localStorage.getItem(KEY) !== '0';

  const css = document.createElement('style');
  css.id = 'x-terms-css';
  css.textContent = `
    .term{text-decoration:underline dotted color-mix(in srgb,var(--muted) 70%,transparent);text-underline-offset:3px;
      text-decoration-thickness:1px;cursor:help}
    .term:hover{text-decoration-color:var(--acc)}
    a.card .k.term,.term-own{cursor:inherit}
    .term-i{display:inline-block;margin-left:3px;font-size:.85em;line-height:1;color:var(--muted);opacity:.65;
      cursor:help;font-weight:400;font-style:normal;text-decoration:none;vertical-align:baseline}
    .term-i:hover{opacity:1;color:var(--acc)}
    th .term-i{margin-left:2px}
    @media (hover:none){.term-i{opacity:.8;padding:0 2px}}
    @media print{.term-i{display:none}.term{text-decoration:none}}`;
  document.head.appendChild(css);

  // „štítkové“ prvky v obsahu stránky
  const SEL = ['th', '.card .k', '.kv > div > span:first-child', 'h1', 'h2', 'h3', 'summary', 'legend',
    '.tl', '#colpanel .lab', '#colpanel label > b', '.chip'].join(',');
  // části štítku, které do názvu pojmu nepatří (počty, zdroje, ikonky řazení/skrytí…)
  const SKIP_CHILD = '.colx,.term-i,.small,.muted,.badge,.nm,input,button,select,svg,canvas,img,code,.pill-time';
  // časové zkratky, které se zkusí odtrhnout („Volatilita 1R“ → „Volatilita“)
  const TIME = /^(?:\d+\s?[DTMRL]|YTD|MTD|QTD|Max\.?|TTM|p\.\s?a\.|5L|10L|52T|52W|\d+d|\d+M|dnes|týden|měsíc|rok|roky|let)$/i;
  const MAXLEN = 60;

  // výsledky hledání (text → id|null); vyprázdní se, když přibudou pojmy
  const memo = new Map(); let memoN = -1;
  function lookup(s) {
    const g = window.INV?.glossary; if (!g?.find) return null;
    const n = (window.INV_GLOSSARY || []).length;
    if (n !== memoN) { memo.clear(); memoN = n; }
    if (memo.has(s)) return memo.get(s);
    let id = null; try { id = g.find(s) || null; } catch (e) { id = null; }
    memo.set(s, id); return id;
  }

  // text štítku bez vedlejších částí
  function labelText(el) {
    let s = '';
    for (const n of el.childNodes) {
      if (n.nodeType === 3) s += n.nodeValue;
      else if (n.nodeType === 1 && !n.matches(SKIP_CHILD)) s += n.textContent;
    }
    s = s.replace(/\s+/g, ' ').trim();
    return s || el.textContent.replace(/\s+/g, ' ').trim();
  }

  // kandidáti: celý text, bez závorek/počtů, bez časové zkratky, pak kratší prefixy
  function candidates(raw) {
    const out = [];
    const add = s => { s = s.replace(/[\s:,;·–—-]+$/, '').trim(); if (s && !out.includes(s)) out.push(s); };
    let s = raw.replace(/^[^\p{L}\p{N}^$€%]+/u, '').replace(/[▾▴↑↓⇅…]+/g, '').trim();
    if (!s || s.length > MAXLEN) return out;
    add(s);
    const noPar = s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim(); add(noPar);
    const head = noPar.split(/\s[·–—|]\s/)[0]; add(head);
    const words = head.split(' ');
    const noTime = words.filter(w => !TIME.test(w)); add(noTime.join(' '));
    for (const ws of [words, noTime]) for (let k = ws.length - 1; k >= 1; k--) {
      const p = ws.slice(0, k).join(' '); if (k > 1 || p.length >= 3) add(p);
    }
    return out;
  }

  function findTerm(el) {
    const txt = labelText(el);
    if (!txt || /^[\d\s.,+\-–%]+$/.test(txt)) return [txt, null];
    for (const c of candidates(txt)) { const id = lookup(c); if (id) return [txt, id]; }
    return [txt, null];
  }

  // řadí se klikem na tohle th? (tabulka na Přehledu a jiné s posluchačem na thead/table/th)
  const sortableTh = th => !!(th.onclick || th.closest('thead')?.onclick || th.closest('table')?.onclick || th.dataset.k);
  const interactive = el => el.matches('th') ? sortableTh(el)
    : !!el.closest('a,button,label,summary,select,.chip,[onclick],[role=button],[data-k],tr.click');

  function unmark(el) {
    el.removeAttribute('data-term'); el.classList.remove('term');
    el.querySelectorAll(':scope > .term-i').forEach(i => i.remove());
  }

  function mark(el) {
    const [txt, id] = findTerm(el);
    el.dataset.tchk = txt;
    const had = el.dataset.term;
    if (had === id || (!had && !id)) return;
    unmark(el);
    if (!id) return;
    el.dataset.term = id;
    if (interactive(el)) {
      const i = document.createElement('span');
      i.className = 'term-i'; i.dataset.term = id; i.textContent = 'ⓘ';
      i.setAttribute('role', 'link'); i.setAttribute('aria-label', 'Vysvětlení v Učebnici'); i.tabIndex = 0;
      const x = el.matches('th') && el.querySelector(':scope > .colx');
      el.insertBefore(i, x || null);
    } else el.classList.add('term');
  }

  const onGlossary = () => /^#\/?ucebnice(\/|$)/.test(location.hash);
  let lastMs = 0, lastN = 0;

  function scan() {
    const t0 = performance.now(); let n = 0;
    const app = document.getElementById('app');
    if (!enabled()) { clearAll(); return; }
    if (app && !onGlossary()) {
      for (const el of app.querySelectorAll(SEL)) {
        if (el.closest('.no-terms,[data-no-terms]')) continue;
        if (el.dataset.tchk != null && el.dataset.tchk === labelText(el)) continue;   // beze změny
        mark(el); n++;
      }
    }
    // záhlaví: odkazy v menu jen data-term (vysvětlivka u myši), klik dál otevírá záložku
    document.querySelectorAll('#nav a').forEach(a => {
      if (a.dataset.tchk === a.textContent) return;
      a.dataset.tchk = a.textContent;
      const [, id] = findTerm(a);
      if (id) a.dataset.term = id; else a.removeAttribute('data-term');
    });
    settingsToggle();
    lastMs = performance.now() - t0; lastN = n;
  }

  function clearAll() {
    document.querySelectorAll('[data-tchk]').forEach(el => { unmark(el); el.removeAttribute('data-tchk'); });
    settingsToggle();
  }

  // ---------- přepínač v Nastavení ----------
  function settingsToggle() {
    if (!/^#\/?nastaveni/.test(location.hash) || document.getElementById('terms-toggle')) return;
    const app = document.getElementById('app'); if (!app?.querySelector('h1')) return;
    const p = document.createElement('p'); p.className = 'no-terms';
    p.innerHTML = `<label><input type="checkbox" id="terms-toggle" ${enabled() ? 'checked' : ''}> Zvýrazňovat pojmy
      <span class="small muted">– tečkovaně podtržené pojmy a ikonka ⓘ vedou do Učebnice</span></label>`;
    const h = [...app.querySelectorAll('h2')].find(x => /prohlížeč/i.test(x.textContent));
    if (h) { let a = h.nextElementSibling; if (a?.tagName === 'P') a = a.nextElementSibling ?? null; h.parentNode.insertBefore(p, a); }
    else app.appendChild(p);
    p.querySelector('input').onchange = e => { localStorage.setItem(KEY, e.target.checked ? '1' : '0'); scan(); };
  }

  // ---------- klik → Učebnice ----------
  const go = id => { location.hash = '#/ucebnice/' + encodeURIComponent(id); };
  // capture: ikonka ⓘ nesmí spustit řazení, odkaz karty, zaškrtnutí labelu ani rozbalení summary
  window.addEventListener('click', e => {
    if (!enabled() || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const i = e.target.closest?.('.term-i[data-term]');
    if (i) { e.preventDefault(); e.stopPropagation(); go(i.dataset.term); return; }
    const t = e.target.closest?.('.term[data-term]');
    if (t && !onGlossary() && !e.target.closest('a,button,input,select,textarea,label')) { e.preventDefault(); go(t.dataset.term); }
  }, true);
  window.addEventListener('keydown', e => {
    const i = e.target.closest?.('.term-i[data-term]');
    if (i && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); go(i.dataset.term); }
  }, true);

  // ---------- spouštění: MutationObserver s debounce ----------
  let timer = 0;
  const schedule = (ms = 120) => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; scan(); }, ms); };
  function start() {
    const app = document.getElementById('app');
    const mo = new MutationObserver(recs => {
      // vlastní změny (ikonky, atributy) nepřeplánovávají sken
      if (recs.every(r => [...r.addedNodes].every(n => n.nodeType === 1 && n.classList?.contains('term-i'))
        && [...r.removedNodes].every(n => n.nodeType === 1 && n.classList?.contains('term-i')))) return;
      schedule();
    });
    if (app) mo.observe(app, { childList: true, subtree: true, characterData: true });
    const nav = document.getElementById('nav'); if (nav) mo.observe(nav, { childList: true, subtree: true });
    window.addEventListener('hashchange', () => schedule(60));
    // glosář se může načíst až po tomto souboru (skripty rozšíření jsou asynchronní)
    let tries = 0;
    const wait = () => { if (window.INV?.glossary?.find) schedule(0); else if (++tries < 50) setTimeout(wait, 200); };
    wait();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.INV = window.INV || {};
  INV.terms = { scan, enabled, set(on) { localStorage.setItem(KEY, on ? '1' : '0'); scan(); }, stats: () => ({ ms: lastMs, n: lastN }) };
})();
