/* Rozšíření „tooltip“: vysvětlivka u kurzoru.
 *  - Najetí myší na prvek s [data-term] (nebo jeho potomka) → po ~250 ms okénko u kurzoru:
 *    tučně pojem, krátké vysvětlení z Učebnice (INV.glossary.get(id).short), případně
 *    title prvku (např. vysvětlení konkrétního sloupce) a drobně „Klikni pro víc v Učebnici“.
 *  - Nahrazuje i nativní title="" na celém webu stejným okénkem (rychlejší, čitelnější, funguje
 *    jednotně; prohlížečová bublina se neukazuje dvakrát). Vypnutí: INV.tooltip.titles = false.
 *  - Dotyk: 1. tap na pojem ukáže okénko (a zastaví prokliknutí/řazení), 2. tap do 3 s proklikne,
 *    tap jinam zavře. Klávesnice: fokus (Tab) na pojem ukáže okénko, Esc zavře.
 *  API: INV.tooltip = {show(html, x, y), hide(), titles: true}
 */
'use strict';
(() => {
  const INV = window.INV = window.INV || {};
  const DELAY = 250, GAP = 14, TAP_MS = 3000;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- styly ----------
  if (!document.getElementById('x-tt-css')) {
    const st = document.createElement('style'); st.id = 'x-tt-css';
    st.textContent = `
#x-tt{position:fixed;left:0;top:0;z-index:2147483000;max-width:min(320px,calc(100vw - 16px));pointer-events:none;
  background:var(--bg,#fff);color:var(--fg,#15181d);border:1px solid var(--line,#e7e9ee);border-radius:10px;
  box-shadow:0 6px 24px rgba(0,0,0,.18);padding:8px 11px;font-size:13px;line-height:1.4;
  opacity:0;transform:translateY(4px) scale(.98);transition:opacity .14s ease,transform .14s ease;visibility:hidden;
  overflow-wrap:anywhere;text-align:left;font-weight:normal;white-space:normal}
#x-tt.on{opacity:1;transform:none;visibility:visible}
#x-tt b.x-tt-h{display:block;margin-bottom:2px;font-size:13.5px}
#x-tt .x-tt-t{white-space:pre-line}
#x-tt .x-tt-s + .x-tt-t{margin-top:6px;padding-top:6px;border-top:1px solid var(--line,#e7e9ee);color:var(--muted,#6b7280)}
#x-tt .x-tt-f{margin-top:6px;font-size:11.5px;color:var(--acc,#2563eb)}
@media (prefers-reduced-motion: reduce){#x-tt{transition:none;transform:none}}`;
    document.head.appendChild(st);
  }

  // ---------- okénko ----------
  let tip = null;
  const box = () => {
    if (!tip) {
      tip = document.createElement('div'); tip.id = 'x-tt'; tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    return tip;
  };
  let cur = null;          // prvek, ke kterému okénko patří (term nebo prvek s title)
  let stash = null;        // prvek, kterému jsme dočasně sebrali title
  let lastTouch = 0, armed = null, armedAt = 0, tx = 0, ty = 0;   // dotyk: 1. tap „nabije“ prvek
  let timer = 0, raf = 0, mx = 0, my = 0, anchor = null;   // anchor = {x,y} pevná pozice (dotyk/klávesnice)

  const gloss = id => {
    if (!id) return null;
    try { if (INV.glossary?.get) return INV.glossary.get(id) || null; } catch { /* nic */ }
    const all = window.INV_GLOSSARY || [], k = String(id).toLowerCase();
    return all.find(g => g.id === id) || all.find(g => String(g.term).toLowerCase() === k ||
      (g.aliases || []).some(a => String(a).toLowerCase() === k)) || null;
  };
  const titleOf = el => el ? (el.getAttribute('title') ?? el.dataset.title ?? '') : '';
  // title dočasně odebrat (aby prohlížeč neukázal druhou bublinu), uložit do data-title
  const takeTitle = el => {
    if (!el || !el.hasAttribute('title')) return;
    el.dataset.title = el.getAttribute('title'); el.removeAttribute('title'); el.dataset.ttStash = '1';
    stash = el;
  };
  const giveTitle = () => {
    const el = stash; stash = null;
    if (!el || !el.dataset.ttStash) return;
    delete el.dataset.ttStash;
    if (!el.hasAttribute('title') && el.dataset.title != null) el.setAttribute('title', el.dataset.title);
    delete el.dataset.title;   // pokud kód mezitím nastavil nový title, platí ten nový
  };

  /** Najde k cíli události: term (prvek s data-term) a prvek s title (nejbližší, který s termem souvisí). */
  function resolve(target) {
    if (!(target instanceof Element)) return null;
    const term = target.closest('[data-term]');
    let tEl = target.closest('[title],[data-tt-stash]');
    if (tEl && term && !(tEl.contains(term) || term.contains(tEl))) tEl = null;
    if (tEl && tEl.closest('svg') && tEl.namespaceURI === 'http://www.w3.org/2000/svg') tEl = null;
    if (term) return { el: term, term, tEl };
    if (tEl && INV.tooltip.titles && titleOf(tEl).trim()) return { el: tEl, term: null, tEl };
    return null;
  }

  function content(r, touch) {
    let h = '';
    const g = r.term ? gloss(r.term.dataset.term) : null;
    const ttl = titleOf(r.tEl).trim();
    if (g) {
      h += `<b class="x-tt-h">${esc(g.term)}</b><div class="x-tt-s">${esc(g.short || '')}</div>`;
      const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
      // title přidat, jen když říká něco jiného než pojem/vysvětlivka
      if (ttl && norm(ttl) !== norm(g.short || '') && norm(ttl) !== norm(g.term || '') && ttl.length > 3)
        h += `<div class="x-tt-t">${esc(ttl)}</div>`;
      h += `<div class="x-tt-f">${touch ? 'Klepni znovu pro víc v Učebnici' : 'Klikni pro víc v Učebnici'}</div>`;
    } else if (ttl) {
      h += `<div class="x-tt-t">${esc(ttl)}</div>`;
    }
    return h;
  }

  function place() {
    if (!tip || !cur) return;
    if (!cur.isConnected) { hide(); return; }
    const x = anchor ? anchor.x : mx, y = anchor ? anchor.y : my;
    const w = tip.offsetWidth, h = tip.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let l = x + GAP, t = y + GAP + (anchor ? 4 : 6);
    if (l + w > vw - 6) l = x - GAP - w;              // překlopit vlevo
    if (t + h > vh - 6) t = y - GAP - h;              // překlopit nahoru
    l = Math.max(6, Math.min(l, vw - w - 6)); t = Math.max(6, Math.min(t, vh - h - 6));
    tip.style.transform = ''; tip.style.left = l + 'px'; tip.style.top = t + 'px';
  }
  const loop = () => { raf = 0; place(); if (cur && !anchor) raf = requestAnimationFrame(loop); };

  function show(r, opts = {}) {
    const html = content(r, opts.touch);
    if (!html) return false;
    cur = r.el;
    if (r.tEl) takeTitle(r.tEl);
    anchor = opts.anchor || null;
    const b = box(); b.innerHTML = html;
    if (r.term) r.term.setAttribute('aria-describedby', 'x-tt');
    place(); b.classList.add('on');
    if (!raf && !anchor) raf = requestAnimationFrame(loop);
    return true;
  }
  function hide() {
    clearTimeout(timer); timer = 0;
    if (raf) cancelAnimationFrame(raf); raf = 0;
    if (cur?.getAttribute?.('aria-describedby') === 'x-tt') cur.removeAttribute('aria-describedby');
    cur = null; anchor = null; armed = null;
    giveTitle();
    tip?.classList.remove('on');
  }

  // ---------- myš ----------
  let pending = null;
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    mx = e.clientX; my = e.clientY;
    const r = resolve(e.target);
    if (r && (r.el === cur || r.el === pending?.el)) return;
    if (cur && anchor) return;                       // okénko z dotyku/klávesnice nech být
    if (cur) hide(); else { clearTimeout(timer); giveTitle(); }
    pending = r;
    if (!r) return;
    if (r.tEl) takeTitle(r.tEl);                     // nativní bublina se mezitím nesmí ukázat
    timer = setTimeout(() => { pending = null; if (r.el.isConnected && !show(r)) giveTitle(); }, DELAY);
  }, true);
  document.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') { mx = e.clientX; my = e.clientY; } }, { passive: true, capture: true });
  document.addEventListener('pointerout', e => {
    if (e.pointerType === 'touch') return;
    const el = cur && !anchor ? cur : pending?.el;
    if (!el) return;
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    pending = null; hide();
  }, true);
  document.addEventListener('mouseleave', () => { if (!anchor) { pending = null; hide(); } });
  document.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch' && cur && !anchor) hide(); }, true);

  // ---------- dotyk ----------
  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') { lastTouch = Date.now(); tx = e.clientX; ty = e.clientY; }
  }, true);
  // window + capture: musí běžet dřív než proklik do Učebnice v ext/terms.js (ten se načítá až po tomto souboru)
  const TAP_TITLE = '.x-secwarn-ico,.x-var-badge,.x-nb-hot,.badge';   // značky, jejichž vysvětlení je jen v title
  window.addEventListener('click', e => {
    if (Date.now() - lastTouch > 800) return;      // jen kliky z dotyku
    const r = resolve(e.target);
    if (r && !r.term && r.tEl?.matches(TAP_TITLE) && cur !== r.el) {
      e.preventDefault(); e.stopImmediatePropagation();
      hide(); show(r, { touch: true, anchor: { x: tx, y: ty } });
      return;
    }
    // čip, odkaz, tlačítko nebo záhlaví tabulky dělá při klepnutí svou práci; vysvětluje jen podtržený pojem a ikonka ⓘ
    if (r?.term && (r.term.matches('.term-i') || (r.term.matches('.term') && !e.target.closest('a,button,input,select,textarea,label')))) {
      if (armed === r.term && Date.now() - armedAt < TAP_MS) { hide(); return; }   // 2. tap → nechat proklik
      e.preventDefault(); e.stopImmediatePropagation();
      hide();
      if (show(r, { touch: true, anchor: { x: tx, y: ty } })) { armed = r.term; armedAt = Date.now(); }
      return;
    }
    if (cur) hide();                                // tap jinam zavře
  }, true);
  addEventListener('scroll', () => { if (anchor && Date.now() - lastTouch > 400) hide(); }, { passive: true, capture: true });

  // ---------- klávesnice ----------
  document.addEventListener('focusin', e => {
    const el = e.target instanceof Element ? e.target.closest('[data-term]') : null;
    if (!el) return;
    let vis = true; try { vis = el.matches(':focus-visible') || e.target.matches(':focus-visible'); } catch { /* starší prohlížeč */ }
    if (!vis) return;
    const r = resolve(e.target); if (!r) return;
    hide();
    const b = el.getBoundingClientRect();
    show(r, { anchor: { x: b.left, y: b.bottom - 6 } });
  });
  document.addEventListener('focusout', e => { if (anchor && cur && e.target instanceof Node && cur.contains(e.target)) hide(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && cur) hide(); });
  addEventListener('hashchange', hide);
  addEventListener('blur', hide);

  INV.tooltip = {
    titles: true,
    /** Ruční zobrazení libovolného HTML u bodu (x,y) – pro jiná rozšíření. */
    show(html, x, y) { hide(); cur = document.body; anchor = { x, y }; const b = box(); b.innerHTML = html; place(); b.classList.add('on'); },
    hide
  };
})();
