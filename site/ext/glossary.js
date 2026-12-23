/* Rozšíření „glossary“: záložka Učebnice (#/ucebnice, #/ucebnice/<id>) + API INV.glossary.
 * Data: window.INV_GLOSSARY = [{id, term, aliases, short, long, cat, see}] – plní ext/glossary_a.js a glossary_b.js.
 * Skripty rozšíření se načítají paralelně, proto se index staví líně a přestaví se, kdykoli se pole změní
 * (INV.glossary je k dispozici hned po načtení tohoto souboru, pro terms.js a tooltip.js).
 */
'use strict';
(() => {
  const INV = window.INV;
  const G = () => (window.INV_GLOSSARY = window.INV_GLOSSARY || []);
  const CATS = ['Základy', 'Výkonnost', 'Riziko', 'Ocenění', 'Fundamenty', 'Dividendy', 'ETF a fondy', 'Páka a deriváty',
    'Makro', 'Události a zprávy', 'Technická analýza', 'Měny a krypto'];
  const coll = new Intl.Collator('cs', { sensitivity: 'base', numeric: true });
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- normalizace a index ----------
  /** bez diakritiky, malá písmena, sjednocené (i nezlomitelné) mezery */
  const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[   \s]+/g, ' ').trim().toLowerCase();
  /** pro find(): navíc bez koncových dvojteček, ⓘ, šipek řazení a závorek s jednotkami „(%)“, „(Kč)“, „(USD, 1R)“ */
  const strip = s => {
    let x = s, prev;
    do { prev = x; x = x.replace(/[\s:：ⓘ▾▴↑↓*]+$/u, '').replace(/\s*\([^()]{0,14}\)$/, '').trim(); } while (x !== prev && x);
    return x;
  };

  let idx = null, idxLen = -1, idxRef = null;
  function build() {
    const arr = G();
    if (idx && idxLen === arr.length && idxRef === arr) return idx;
    const byId = new Map(), seen = new Set();
    for (const e of arr) {
      if (!e || !e.id || !e.term) { console.warn('glossary: pojem bez id/term', e); continue; }
      if (byId.has(e.id) && !seen.has(e.id)) { console.warn('glossary: duplicitní id, platí poslední:', e.id); seen.add(e.id); }
      byId.set(e.id, e);
    }
    const key = new Map();   // normalizovaný term/alias → id (term má přednost před aliasem)
    const put = (k, id, strong) => { k = norm(k); if (!k) return; if (strong || !key.has(k)) key.set(k, id); };
    for (const e of byId.values()) for (const a of e.aliases || []) put(a, e.id, false);
    for (const e of byId.values()) put(e.term, e.id, true);
    const ids = new Map([...byId.keys()].map(id => [norm(id), id]));
    const list = [...byId.values()].sort((a, b) => coll.compare(a.term, b.term));
    for (const e of list) {
      const miss = (e.see || []).filter(id => !byId.has(id) && !key.has(norm(id)));
      if (miss.length) console.warn('glossary: „see“ odkazuje na neznámé pojmy', e.id, miss);
    }
    idx = { byId, key, ids, list }; idxLen = arr.length; idxRef = arr;
    return idx;
  }

  const glossary = {
    /** všechny pojmy (seřazené abecedně, bez duplicit) */
    all: () => build().list.slice(),
    /** pojem podle id nebo podle termu/aliasu */
    get(q) {
      if (q == null) return null;
      const I = build();
      if (I.byId.has(q)) return I.byId.get(q);
      const n = norm(q);
      const id = I.ids.get(n) || I.key.get(n) || I.key.get(norm(strip(n)));
      return id ? I.byId.get(id) : null;
    },
    /** text z webu (hlavička sloupce, štítek…) → id | null; přesná shoda s term/alias po normalizaci */
    find(text) {
      if (text == null) return null;
      const I = build();
      let n = norm(text);
      if (!n) return null;
      if (I.key.has(n)) return I.key.get(n);
      n = strip(n);
      return (n && I.key.get(n)) || null;
    },
    /** pro ladění */
    norm
  };
  INV.glossary = glossary;

  // ---------- styly ----------
  const st = document.createElement('style'); st.id = 'x-gloss-css';
  st.textContent = `
  .x-gl .intro{color:var(--muted);margin:2px 0 10px;max-width:760px}
  .x-gl .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}
  .x-gl .bar input[type=search]{flex:1 1 240px;max-width:420px;padding:8px 10px}
  .x-gl .bar .mode{display:flex;gap:4px}
  .x-gl .bar .mode button{padding:4px 10px;font-size:13px}
  .x-gl .chips .chip small{color:var(--muted);font-weight:400;margin-left:3px}
  .x-gl .az{display:flex;flex-wrap:wrap;gap:2px 4px;margin:4px 0 10px;font-size:13px}
  .x-gl .az a{padding:2px 6px;border-radius:4px;background:var(--chip)}
  .x-gl h2.gh{margin:22px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--line);scroll-margin-top:60px}
  .x-gl .list{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:10px}
  .x-gl .gc{background:var(--card);border-radius:10px;padding:10px 14px;border:2px solid transparent;scroll-margin-top:70px;transition:border-color .4s,box-shadow .4s;min-width:0}
  .x-gl .gc h3{margin:0 0 2px;font-size:15px}
  .x-gl .gc h3 a{color:var(--fg)}
  .x-gl .gc .al{font-size:12px;color:var(--muted);margin-bottom:4px}
  .x-gl .gc .cat{font-size:11px;float:right;margin-left:6px;padding:1px 7px;border-radius:9px;background:var(--chip);color:var(--muted)}
  .x-gl .gc .sh{font-weight:600;margin:4px 0}
  .x-gl .gc .lg{overflow-wrap:anywhere}
  .x-gl .gc .lg p{margin:6px 0}
  .x-gl .gc .see{font-size:13px;margin-top:6px;color:var(--muted)}
  .x-gl .gc .see a{margin-right:2px}
  .x-gl .gc.hl{border-color:var(--acc);box-shadow:0 0 0 4px color-mix(in srgb,var(--acc) 25%,transparent)}
  .x-gl .empty{padding:12px;background:var(--chip);border-radius:8px}
  @media (max-width:600px){.x-gl .list{grid-template-columns:1fr}.x-gl .bar input[type=search]{max-width:none}}`;
  document.head.appendChild(st);

  // ---------- záložka ----------
  const LSK = 'inv.gloss.mode';
  const state = { q: '', cat: '', mode: localStorage.getItem(LSK) === 'az' ? 'az' : 'cat' };
  const catsOf = list => {
    const have = new Set(list.map(e => e.cat || 'Ostatní'));
    return [...CATS.filter(c => have.has(c)), ...[...have].filter(c => !CATS.includes(c)).sort(coll.compare)];
  };
  /** každé slovo dotazu musí být v term / aliasech / short / id */
  const matches = (e, nq) => {
    if (!nq) return true;
    const hay = [e.term, e.short, e.id, ...(e.aliases || [])].map(norm).join(' | ');
    return hay.includes(nq) || nq.split(' ').every(w => hay.includes(w));
  };
  const letter = t => { const c = norm(t).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? (norm(t).startsWith('ch') ? 'Ch' : c) : '#'; };

  function card(e, I) {
    const see = (e.see || []).map(id => I.byId.get(id) || glossary.get(id)).filter(Boolean);
    return `<article class="gc" id="g-${escH(e.id)}" data-id="${escH(e.id)}">
      <span class="cat">${escH(e.cat || 'Ostatní')}</span>
      <h3><a href="#/ucebnice/${encodeURIComponent(e.id)}">${escH(e.term)}</a></h3>
      ${e.aliases?.length ? `<div class="al">také: ${e.aliases.map(escH).join(', ')}</div>` : ''}
      ${e.short ? `<div class="sh">${escH(e.short)}</div>` : ''}
      <div class="lg">${e.long || ''}</div>
      ${see.length ? `<div class="see">Souvisí: ${see.map(s => `<a href="#/ucebnice/${encodeURIComponent(s.id)}">${escH(s.term)}</a>`).join(', ')}</div>` : ''}
    </article>`;
  }

  function view(app, arg) {
    const I = build();
    let target = null, unknown = '';
    state.q = ''; state.cat = '';
    if (arg) {
      target = glossary.get(arg);
      if (target) { state.q = ''; state.cat = ''; }
      else { unknown = arg; state.q = arg.replace(/-/g, ' '); state.cat = ''; }
    }
    app.innerHTML = `<div class="x-gl">
      <h1>📚 Učebnice</h1>
      <p class="intro">Jednoduché vysvětlení pojmů, které na webu potkáš. Kliknutím na podtečkovaný pojem kdekoli na webu se dostaneš sem.
        Web slouží jen pro informaci – <b>nic z toho není investiční doporučení</b>.</p>
      ${unknown ? `<div class="banner warn">Pojem „${escH(unknown)}“ v Učebnici zatím není. Zkus ho najít níže.</div>` : ''}
      <div class="bar">
        <input type="search" id="gl-q" placeholder="Hledat pojem (např. volatilita, P/E, srážková daň)…" autocomplete="off" value="${escH(state.q)}">
        <span class="mode"><button data-m="cat">Podle kategorií</button><button data-m="az">Abecedně</button></span>
        <span class="muted small" id="gl-n"></span>
      </div>
      <div class="chips" id="gl-cats"></div>
      <div id="gl-body"></div>
    </div>`;
    const q = app.querySelector('#gl-q'), body = app.querySelector('#gl-body'), chipsEl = app.querySelector('#gl-cats');

    const draw = () => {
      const nq = norm(state.q);
      const hits = I.list.filter(e => matches(e, nq));
      const cats = catsOf(I.list);
      const cnt = c => hits.filter(e => (e.cat || 'Ostatní') === c).length;
      chipsEl.innerHTML = `<span class="chip${state.cat ? '' : ' active'}" data-c="">Vše <small>${hits.length}</small></span>` +
        cats.map(c => `<span class="chip${state.cat === c ? ' active' : ''}" data-c="${escH(c)}">${escH(c)} <small>${cnt(c)}</small></span>`).join('');
      const shown = hits.filter(e => !state.cat || (e.cat || 'Ostatní') === state.cat);
      app.querySelector('#gl-n').textContent = I.list.length ? `${shown.length} z ${I.list.length} pojmů` : '';
      app.querySelectorAll('.mode button').forEach(b => b.classList.toggle('on', b.dataset.m === state.mode));
      if (!I.list.length) { body.innerHTML = '<div class="empty">Učebnice je zatím prázdná (data pojmů se nenačetla).</div>'; return; }
      if (!shown.length) { body.innerHTML = `<div class="empty">Nic nenalezeno pro „${escH(state.q)}“${state.cat ? ` v kategorii ${escH(state.cat)}` : ''}.</div>`; return; }
      let groups;
      if (state.mode === 'az') {
        const m = new Map();
        for (const e of shown) { const L = letter(e.term); if (!m.has(L)) m.set(L, []); m.get(L).push(e); }
        groups = [...m.entries()].sort((a, b) => a[0] === '#' ? 1 : b[0] === '#' ? -1 : coll.compare(a[0], b[0]));
      } else {
        groups = cats.map(c => [c, shown.filter(e => (e.cat || 'Ostatní') === c)]).filter(g => g[1].length);
      }
      const gid = (g, i) => `gl-g${i}`;
      body.innerHTML = (groups.length > 1 ? `<nav class="az">${groups.map((g, i) => `<a href="javascript:void 0" data-g="${gid(g, i)}">${escH(g[0])}</a>`).join('')}</nav>` : '') +
        groups.map((g, i) => `<h2 class="gh" id="${gid(g, i)}">${escH(g[0])} <span class="muted small">${g[1].length}</span></h2><div class="list">${g[1].map(e => card(e, I)).join('')}</div>`).join('');
    };

    q.addEventListener('input', () => { state.q = q.value; draw(); });
    chipsEl.addEventListener('click', ev => { const c = ev.target.closest('.chip'); if (!c) return; state.cat = c.dataset.c; draw(); });
    app.querySelector('.mode').addEventListener('click', ev => {
      const b = ev.target.closest('button'); if (!b) return;
      state.mode = b.dataset.m; localStorage.setItem(LSK, state.mode); draw();
    });
    body.addEventListener('click', ev => {
      const a = ev.target.closest('a[data-g]'); if (!a) return;
      ev.preventDefault(); document.getElementById(a.dataset.g)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    draw();

    if (target) {
      // router po vykreslení volá window.scrollTo(0,0) → rolujeme až potom
      setTimeout(() => {
        const el = document.getElementById('g-' + target.id);
        if (!el) return;
        el.scrollIntoView({ block: 'center' });
        el.classList.add('hl');
        setTimeout(() => el.classList.remove('hl'), 2200);
      }, 60);
    } else if (unknown) setTimeout(() => q.focus(), 60);
  }

  INV.addView('ucebnice', 'Učebnice', view);
})();
