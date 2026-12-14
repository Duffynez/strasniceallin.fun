/* Rozšíření „Týden“: archiv týdenních souhrnů (data/x_weekly.json, generuje pipeline/x_weekly.py).
 * Stránka #/tyden, volitelně #/tyden/2026-W50. Portfolio tu nikdy není (to jde jen do notifikace). */
(() => {
  const { $, esc, pct, cls, fmt, dcz, getJSON } = INV.util;
  const css = `<style>
    .x-weekly .cards .card{min-width:0}
    .x-weekly .card a{color:inherit}
    .x-weekly .wk-list{display:flex;flex-wrap:wrap;gap:6px;margin:.5em 0 1em}
    .x-weekly .wk-list a{padding:2px 8px;border:1px solid var(--border,#8884);border-radius:999px;text-decoration:none}
    .x-weekly .wk-list a.active{background:var(--accent,#2563eb);color:#fff;border-color:transparent}
    .x-weekly ul{margin:.3em 0;padding-left:1.2em}
  </style>`;
  const sym = s => `<a href="#/t/${encodeURIComponent(s)}">${esc(s)}</a>`;
  const movers = (xs, title) => `<div class="card"><div class="k">${title}</div>${xs.length ? xs.map(x =>
    `<div>${sym(x.symbol)} <span class="${cls(x.ret_1w)}">${pct(x.ret_1w)}</span> <span class="small muted hide-m">${esc(x.name || '')}</span></div>`).join('') : '<div class="muted">–</div>'}</div>`;
  const wkLabel = r => `${r.week.split('-W')[1].replace(/^0/, '')}. týden`;

  function render(r, all) {
    const b = r.benchmark, fx = r.fx || {};
    return `${css}<div class="x-weekly">
      <h1>${esc(wkLabel(r))} ${esc(r.week.slice(0, 4))} <span class="small muted">${dcz(r.from)} – ${dcz(r.to)}</span></h1>
      <div class="wk-list">${all.map(a => `<a href="#/tyden/${esc(a.week)}" class="${a.week === r.week ? 'active' : ''}">${esc(wkLabel(a))} ${esc(a.week.slice(0, 4))}</a>`).join('')}</div>
      <div class="cards">
        ${movers(r.best || [], '📈 Nejlepší za týden')}
        ${movers(r.worst || [], '📉 Nejhorší za týden')}
        <div class="card"><div class="k">Benchmark a kurzy</div>
          ${b ? `<div>${sym(b.symbol)} <span class="${cls(b.ret_1w)}">${pct(b.ret_1w)}</span></div>` : ''}
          ${Object.entries(fx).map(([c, v]) => `<div>${esc(c)} ${fmt(v.czk, 3)} Kč <span class="small muted">${pct(v.chg_1w)}</span></div>`).join('')}
        </div>
      </div>
      ${r.macro ? `<p>🌍 ${esc(r.macro)}</p>` : ''}
      <div class="two">
        <div><h2>🗓 Příští týden</h2>${r.upcoming?.length ? `<table class="grid small"><tbody>${r.upcoming.map(e =>
          `<tr><td>${new Date(e.date).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}</td><td class="sym">${sym(e.symbol)}</td><td>${esc(e.label)}</td></tr>`).join('')}</tbody></table>`
          : '<p class="muted">Žádné výsledky ani dividendy.</p>'}</div>
        <div><h2>🔔 Alerty za týden</h2>${r.alerts?.length ? `<ul>${r.alerts.map(a => `<li>${esc(a.text)} <span class="small muted">${dcz(a.date)}</span></li>`).join('')}</ul>` : '<p class="muted">Žádné.</p>'}
          <h2>🕴 Insider nákupy</h2>${r.insider_buys?.length ? `<ul>${r.insider_buys.map(x => `<li>${sym(x.symbol)} ${esc(x.owner || '')} <span class="muted small">${esc(x.title || '')}</span> – $${fmt(x.usd, 0)} <span class="small muted">${dcz(x.date)}</span></li>`).join('')}</ul>` : '<p class="muted">Žádné (jen US akcie, SEC Form 4).</p>'}
        </div>
      </div>
      ${r.news?.length ? `<h2>📰 Zprávy týdne</h2><ul class="wk-news">${r.news.map(x => `<li>${sym(x.symbol)} <a href="${esc(x.url)}" rel="noopener noreferrer" target="_blank">${esc(x.title)}</a> <span class="small muted">${esc(x.source || '')}${x.n_src > 1 ? ` · píše o tom ${x.n_src} médií` : ''}${x.date ? ' · ' + dcz(x.date) : ''}</span></li>`).join('')}</ul>
        <p class="small muted">Výběr bez AI: počet médií, klíčová slova (výsledky, dividenda, akvizice, žaloba…) a váha zdroje.</p>` : ''}
      <p class="small muted">Souhrn se tvoří v sobotu dopoledne a posílá na mobil (ntfy). Vygenerováno ${new Date(r.generated_at).toLocaleString('cs-CZ')}. Hodnota portfolia se sem nikdy neukládá.</p>
    </div>`;
  }

  INV.addView('tyden', 'Týden', async (app, arg) => {
    let X;
    try { X = await getJSON('data/x_weekly.json'); }
    catch { app.innerHTML = `<div class="banner">Týdenní souhrn zatím nevznikl – první se vytvoří v sobotu (nebo ručně: workflow s <code>WEEKLY_REPORT=1</code>).</div>`; return; }
    const all = X.archive?.length ? X.archive : [X.latest];
    const r = all.find(a => a.week === arg) || X.latest;
    app.innerHTML = render(r, all);
  });
})();
