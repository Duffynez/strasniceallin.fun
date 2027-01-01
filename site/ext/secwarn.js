/* Rozšíření „secwarn“: důležité události firem (SEC, evropské registry, zprávy z více médií).
 *  - Detail tickeru: sekce „Důležité události“ za posledních 12 měsíců s odkazem na zdroj.
 *  - Přehled: ⚠ u varování a ℹ u ostatních událostí za posledních 30 dní.
 *  Data: data/x_secwarn.json (pipeline/x_secwarn.py + x_eucorp.py; vysvětlení je v poli why). Jen informace, ne doporučení.
 */
'use strict';
(() => {
  const INV = window.INV, U = INV.util;
  const load = () => U.getJSON('data/x_secwarn.json');
  const srcOf = w => w.n_src ? `zprávy (${w.n_src} ${w.n_src < 5 ? 'média' : 'médií'})` : U.esc(w.src || `SEC, ${w.form}`);
  const SEV = ['x-secwarn-s0', 'x-secwarn-s1', 'x-secwarn-s2', 'x-secwarn-s3'];

  const st = document.createElement('style');
  st.textContent = `
  .x-secwarn .x-secwarn-s3{color:#dc2626;font-weight:600}
  .x-secwarn .x-secwarn-s2{color:#d97706}
  .x-secwarn .x-secwarn-s1{color:inherit}
  .x-secwarn .x-secwarn-s0{color:var(--muted,#888)}
  .x-secwarn-ico{cursor:help;margin-left:4px;font-size:.85em;color:#d97706}
  .x-secwarn-ico.s3{color:#dc2626}
  .x-secwarn-ico.info{color:var(--muted,#888)}`;
  document.head.appendChild(st);

  // ---------- detail tickeru ----------
  INV.addTickerSection(async d => {
    let J; try { J = await load(); } catch { return null; }
    const t = J?.tickers?.[d.symbol]; if (!t) return null;   // bez událostí a bez hlášení SEC
    const ws = t.warnings || [];
    const r = t.result, rs = r && r.eps != null
      ? `EPS <b>${U.fmt(r.eps, 2)}</b>${r.est != null ? ` vs. odhad ${U.fmt(r.est, 2)}` : ''}${r.surprise_pct != null ? ` → <span class="${U.cls(r.surprise_pct)}">${r.surprise_pct >= 0 ? '+' : ''}${U.fmt(r.surprise_pct, 1)} %</span>` : ''}`
      : 'EPS zatím není k dispozici';
    // nahoře jen to podstatné z posledních 3 měsíců, celý rok se rozbalí
    const cut = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), top = ws.filter(w => w.sev >= 2 && w.date >= cut).slice(0, 2);
    const html = `<div class="x-secwarn">
      ${top.map(w => `<div class="banner ${w.sev >= 3 ? 'warn' : ''}">${w.sev >= 3 ? '🚨' : '⚠️'} <b>${U.esc(w.label)}</b> <span class="small muted">${U.dcz(w.date)}</span><div class="small">${U.esc(w.why || w.title || '')}</div></div>`).join('')}
      ${r ? `<div class="banner">📊 Výsledky vyhlášeny ${U.dcz(r.date)}: ${rs}${r.url ? ` · <a href="${U.esc(r.url)}" target="_blank" rel="noopener">hlášení</a>` : ''}</div>` : ''}
      <details><summary>Důležité události za 12 měsíců (${ws.length})</summary>
      ${ws.length ? `<div class="scroll"><table class="grid small"><thead><tr><th>Datum</th><th>Co se stalo a proč na tom záleží</th><th>Zdroj</th></tr></thead><tbody>
        ${ws.map(w => `<tr><td>${U.dcz(w.date)}</td>
          <td class="x-secwarn-t"><span class="${w.info ? '' : SEV[w.sev] || ''}">${w.sev >= 3 ? '🚨 ' : w.sev >= 2 ? '⚠️ ' : ''}${U.esc(w.label)}</span>${w.title ? `<div>${U.esc(w.title)}</div>` : ''}<div class="small muted">${U.esc(w.why || '')}</div></td>
          <td>${/^https:/.test(w.url || '') ? `<a href="${U.esc(w.url)}" target="_blank" rel="noopener">${srcOf(w)}</a>` : srcOf(w)}</td></tr>`).join('')}
        </tbody></table></div>`
      : `<p class="small muted">Za posledních 12 měsíců nic důležitého.</p>`}
      <p class="small muted">Úřední hlášení za 12 měsíců, zprávy z aspoň 3 médií za 30 dní. Druh události pozná web sám podle textu a může se splést.${t.updated ? ' Hlášení SEC staženo ' + U.dcz(t.updated) + '.' : ''} Jen informace, ne doporučení.</p></details>
    </div>`;
    return { html, mount(el) { document.getElementById('d-top')?.append(el); } };
  }, 2);

  // ---------- přehled: ⚠ varování / ℹ jiná událost za 30 dní ----------
  INV.addListHook(async app => {
    const tbl = app.querySelector('#tbl'); if (!tbl) return;
    let J; try { J = await load(); } catch { return; }
    const T = J?.tickers || {}, days = J.badge_days || 30;
    const cut = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const decorate = () => {
      for (const tr of tbl.querySelectorAll('tr.click[data-s]')) {
        if (tr.dataset.xsw) continue; tr.dataset.xsw = '1';
        const t = T[tr.dataset.s]; if (!t) continue;
        const ws = (t.warnings || []).filter(w => (w.sev > 0 || w.info) && w.date >= cut); if (!ws.length) continue;
        const sy = tr.querySelector('.sym'); if (!sy) continue;
        const sev = Math.max(...ws.map(w => w.sev));
        const tip = `Důležité události (${days} dní):\n` + ws.map(w => `${U.dcz(w.date)} ${w.label}${w.title ? ': ' + w.title : ''}`).join('\n');
        sy.insertAdjacentHTML('afterend', `<span class="x-secwarn-ico${sev >= 3 ? ' s3' : sev ? '' : ' info'}" title="${U.esc(tip)}">${sev ? '⚠' : 'ℹ'}</span>`);
      }
    };
    decorate();
    new MutationObserver(decorate).observe(tbl, { childList: true });
  });
})();
