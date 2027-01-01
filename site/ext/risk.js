/* Rozšíření „risk“: teploměr tržního rizika (Makro), banner o zavřených burzách (Přehled)
 * a tržní kalendář (INV.marketCal(el) – volá ho stránka Kalendář, viz research/impl/09-risk.md).
 * Data: data/x_risk.json, data/x_marketcal.json, data/market.ics (pipeline/x_risk.py, x_marketcal.py). */
(() => {
  'use strict';
  const I = window.INV, U = I.util, { esc, fmt, getJSON } = U;
  const ZC = { 'klid': 'var(--up)', 'normál': 'var(--acc)', 'napětí': 'var(--warn)', 'stres': 'var(--down)' };

  const css = document.createElement('style');
  css.textContent = `
  .x-risk-gauge{position:relative;height:14px;border-radius:7px;overflow:hidden;display:flex;margin:22px 0 4px}
  .x-risk-gauge i{display:block;height:100%;opacity:.35}
  .x-risk-mark{position:absolute;top:-20px;transform:translateX(-50%);font-size:12px;font-weight:600;white-space:nowrap}
  .x-risk-mark::after{content:'';display:block;margin:2px auto 0;width:2px;height:22px;background:var(--fg)}
  .x-risk-wrap{position:relative}
  .x-risk-scale{position:relative;height:16px;font-size:11px;color:var(--muted)}
  .x-risk-scale span{position:absolute;transform:translateX(-50%);white-space:nowrap}
  .x-risk-scale span:first-child{transform:none}.x-risk-scale span:last-child{transform:translateX(-100%)}
  .x-risk-pbar{display:inline-block;width:70px;height:6px;background:var(--line);border-radius:3px;vertical-align:middle;position:relative}
  .x-risk-pbar b{position:absolute;left:0;top:0;bottom:0;border-radius:3px}
  .x-risk-z{display:inline-block;padding:1px 7px;border-radius:9px;font-size:12px;color:#fff;white-space:nowrap}
  .x-risk td .small{max-width:420px}
  .x-risk-cal tr.past td{opacity:.5}
  .x-risk-cal .x-risk-k{white-space:nowrap}`;
  document.head.appendChild(css);

  const zoneTag = z => z ? `<span class="x-risk-z" style="background:${ZC[z]}">${esc(z)}</span>` : '<span class="muted small">–</span>';
  const val = (v, u) => v == null ? '–' : u === '%' ? fmt(v, 1) + ' %' : u === 'p.b.' ? fmt(v, 2) + ' p.b.' : fmt(v, 2);
  function spark(vals, w = 110, h = 26) { // neutrální barva – „nahoru“ tu neznamená dobře
    if (!vals || vals.length < 2) return '';
    const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / r * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="var(--muted)" stroke-width="1.4" points="${pts}"/></svg>`;
  }

  // ---------- Makro: teploměr ----------
  I.addMacroSection(async () => {
    let R;
    try { R = await getJSON('data/x_risk.json'); } catch { return ''; }
    const ind = R.indicators || [];
    const zs = R.zones || [[0, 25, 'klid'], [25, 75, 'normál'], [75, 90, 'napětí'], [90, 100, 'stres']];
    const gauge = R.score == null ? '<p class="muted">Skóre nelze spočítat (chybí data).</p>' : `
      <div class="x-risk-wrap"><div class="x-risk-gauge">${zs.map(([a, b, z]) => `<i style="width:${b - a}%;background:${ZC[z]}" title="${z}"></i>`).join('')}</div>
      <div class="x-risk-mark" style="left:${Math.min(98, Math.max(2, R.score))}%">${R.score} · ${esc(R.zone)}</div></div>
      <div class="x-risk-scale">${[[0, 'klid'], [25, 25], [75, 75], [90, 90], [100, 'stres']].map(([p, l]) => `<span style="left:${p}%">${l}</span>`).join('')}</div>`;
    const rows = ind.map(i => `<tr>
      <td><b>${esc(i.name)}</b>${i.stale ? ' <span class="badge warn" title="Zdroj teď nedodává nová čísla, proto se tenhle ukazatel do skóre nepočítá.">starý údaj</span>' : i.in_score ? '' : ' <span class="badge" title="nezapočítává se do skóre">info</span>'}<div class="small muted">${esc(i.text || '')}</div></td>
      <td class="num">${val(i.value, i.unit)}<div class="small muted">${i.date ? U.dcz(i.date) : ''}</div></td>
      <td class="num" title="percentil hodnoty v historii ${esc(i.window || '')}; pruh = rizikový percentil">${i.pct == null ? '–' : i.pct + '. pct.'}
        ${i.risk_pct == null ? '' : `<br><span class="x-risk-pbar"><b style="width:${i.risk_pct}%;background:${ZC[i.zone] || 'var(--muted)'}"></b></span>`}</td>
      <td>${i.stale ? '<span class="muted small">–</span>' : zoneTag(i.zone)}</td>
      <td class="hide-m">${spark(i.spark)}</td></tr>`).join('');
    return `<div class="x-risk"><h2>Teploměr tržního rizika</h2>
      <div class="card">${gauge}
        <p class="small">Skóre = průměr rizikových percentilů ${R.n || ''} ukazatelů (zaokrouhleno na 5). <b>${esc(R.disclaimer || '')}</b></p></div>
      <div class="scroll"><table class="grid"><thead><tr><th>Ukazatel</th><th class="num">Hodnota</th><th class="num">Percentil</th><th style="text-align:left">Zóna</th><th class="hide-m">1 rok</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="small muted">${esc(R.method || '')} Zóny: pod 25 klid, 25–75 normál, 75–90 napětí, nad 90 stres. Zdroj: FRED (St. Louis Fed), US Treasury, Chicago Fed, Yahoo, vlastní watchlist.</p></div>`;
  }, 10);

  // ---------- tržní kalendář: data ----------
  const pragueDay = (off = 0) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date(Date.now() + off * 864e5));
  const loadCal = () => getJSON('data/x_marketcal.json');
  const myMarkets = (C, S) => {
    const syms = new Set((S?.tickers || []).map(t => t.symbol)), m = {};
    for (const [s, mk] of Object.entries(C.tickers || {})) if (syms.has(s)) (m[mk] = m[mk] || []).push(s);
    return m;
  };
  const tPrague = iso => new Date(iso.replace(/Z$/, ':00Z')).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' });

  // ---------- Přehled: banner jen když se něco děje dnes/zítra ----------
  I.addListHook(async (app, S) => {
    let C; try { C = await loadCal(); } catch { return; }
    const mine = myMarkets(C, S), d0 = pragueDay(0), d1 = pragueDay(1), msg = [];
    for (const e of C.events || []) {
      if (e.date !== d0 && e.date !== d1) continue;
      const when = e.date === d0 ? 'Dnes' : 'Zítra';
      if ((e.kind === 'closed' || e.kind === 'early') && mine[e.market]) {
        const sh = C.markets?.[e.market]?.short || e.market, t = mine[e.market];
        msg.push(`${when} ${e.kind === 'closed' ? 'zavřeno' : 'zkrácené obchodování'}: <b>${esc(sh)}</b> (${esc(e.note)}) – ${esc(t.slice(0, 4).join(', '))}${t.length > 4 ? '…' : ''}`);
      } else if (e.kind === 'cb' && e.date === d0) {
        msg.push(`Dnes: <b>${esc(e.title)}</b>${e.time_utc ? ` (v ${tPrague(e.time_utc)})` : ''}`);
      }
    }
    if (!msg.length) return;
    const div = document.createElement('div');
    div.className = 'banner x-risk-banner';
    div.innerHTML = '🗓️ ' + msg.join(' · ') + ' <a class="small" href="#/kalendar">kalendář</a>';
    app.prepend(div);
  });

  // ---------- Kalendář: tabulka tržních událostí + odběr market.ics ----------
  const KIND = { closed: '🚫 zavřeno', early: '⏱️ zkráceno', cb: '🏦 centrální banka', macro: '📈 data USA' };
  I.marketCal = async (el, S = I.S) => {
    let C; try { C = await loadCal(); } catch { el.innerHTML = ''; return; }
    const mine = myMarkets(C, S), ics = new URL('data/market.ics', location.href).href;
    let all = false;
    const draw = () => {
      const ev = (C.events || []).filter(e => all || !e.market || mine[e.market]);
      el.querySelector('tbody').innerHTML = ev.map(e => `<tr><td class="x-risk-k">${new Date(e.date).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })}</td>
        <td class="x-risk-k">${KIND[e.kind] || ''}</td><td><a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title)}</a>
        ${e.market && mine[e.market] ? `<span class="small muted"> · ${esc(mine[e.market].join(', '))}</span>` : ''}</td>
        <td class="small muted hide-m">${e.time_utc ? 'v ' + tPrague(e.time_utc) + ' našeho času · ' : ''}${esc(e.note || '')}</td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Nic v nejbližších měsících.</td></tr>';
    };
    el.innerHTML = `<div class="x-risk-cal"><h2>Trh: svátky burz, centrální banky, data USA</h2>
      <div class="banner">📅 Odběr tržního kalendáře: <code>${esc(ics)}</code> <button data-a="cp">Kopírovat</button>
        <a class="btn" href="${esc(ics.replace(/^https?:/, 'webcal:'))}">Otevřít v kalendáři</a></div>
      <div class="chips"><span class="chip active" data-a="mine">Moje burzy</span><span class="chip" data-a="all">Všechny burzy</span></div>
      <div class="scroll"><table class="grid txt"><thead><tr><th>Datum</th><th>Typ</th><th>Událost</th><th class="hide-m">Pozn.</th></tr></thead><tbody></tbody></table></div>
      <p class="small muted">Svátky burz: pravidla ověřená proti oficiálním kalendářům NYSE, Xetra, LSE a BCPP; mimořádné uzavírky se mohou lišit.
      Termíny FOMC/ECB/ČNB a BLS ověřeny ${esc(U.dcz(C.verified))}${C.live_fetched ? `, FOMC a ECB naposledy staženy ${esc(U.dcz(C.live_fetched))}` : ''}.
      ${(C.warnings || []).length ? '<br>⚠ ' + esc(C.warnings.join('; ')) : ''}</p></div>`;
    el.onclick = e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'cp') return navigator.clipboard.writeText(ics);
      all = a === 'all';
      el.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c.dataset.a === a));
      draw();
    };
    draw();
  };
})();
