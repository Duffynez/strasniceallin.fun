/* Rozšíření „secwarn“: varovné signály z podání SEC (jen US akcie).
 *  - Detail tickeru: sekce „Varovné signály SEC“ za posledních 12 měsíců s odkazem na podání.
 *  - Přehled: malý ⚠ u tickeru, když se něco objevilo za posledních 30 dní.
 *  Data: data/x_secwarn.json (pipeline/x_secwarn.py, zdroj SEC EDGAR). Jen informace, ne doporučení.
 */
'use strict';
(() => {
  const INV = window.INV, U = INV.util;
  const load = () => U.getJSON('data/x_secwarn.json');
  const HELP = {
    '4.02': 'Firma oznámila, že na dříve zveřejněné výkazy se nelze spolehnout a budou opraveny. Patří k nejvážnějším varováním.',
    '1.03': 'Návrh na insolvenci (Chapter 11/7) nebo nucenou správu.',
    '4.01': 'Odchod nebo výměna auditora. Někdy rutina, někdy signál sporu o účetnictví – stojí za přečtení.',
    '2.06': 'Významné snížení hodnoty aktiv (např. goodwill) – firma přiznává, že něco má menší cenu, než vykazovala.',
    '1.05': 'Významný kybernetický incident (hlášení povinné od 12/2023).',
    '5.02': 'Odchod nebo jmenování CEO/CFO (rozpoznáno automaticky z textu 8-K, může se splést).',
    '13D': 'Investor získal přes 5 % akcií a může chtít firmu ovlivňovat (aktivista, převzetí).',
  };
  const helpOf = w => HELP[w.code] || (w.code.startsWith('NT') ? 'Firma nestihla podat výkaz včas a žádá o odklad (obvykle 5–15 dní). Často souvisí s účetními problémy.' : '');
  const SEV = ['x-secwarn-s0', 'x-secwarn-s1', 'x-secwarn-s2', 'x-secwarn-s3'];

  const st = document.createElement('style');
  st.textContent = `
  .x-secwarn .x-secwarn-s3{color:#dc2626;font-weight:600}
  .x-secwarn .x-secwarn-s2{color:#d97706}
  .x-secwarn .x-secwarn-s1{color:inherit}
  .x-secwarn .x-secwarn-s0{color:var(--muted,#888)}
  .x-secwarn-ico{cursor:help;margin-left:4px;font-size:.85em;color:#d97706}
  .x-secwarn-ico.s3{color:#dc2626}`;
  document.head.appendChild(st);

  // ---------- detail tickeru ----------
  INV.addTickerSection(async d => {
    let J; try { J = await load(); } catch { return null; }
    const t = J?.tickers?.[d.symbol]; if (!t) return null;   // není US emitent / data chybí
    const ws = t.warnings || [];
    const r = t.result, rs = r && r.eps != null
      ? `EPS <b>${U.fmt(r.eps, 2)}</b>${r.est != null ? ` vs. odhad ${U.fmt(r.est, 2)}` : ''}${r.surprise_pct != null ? ` → <span class="${U.cls(r.surprise_pct)}">${r.surprise_pct >= 0 ? '+' : ''}${U.fmt(r.surprise_pct, 1)} %</span>` : ''}`
      : 'EPS zatím není k dispozici';
    return `<div class="x-secwarn">
      <h2>Varovné signály SEC</h2>
      ${r ? `<div class="banner">📊 Výsledky vyhlášeny ${U.dcz(r.date)}: ${rs}${r.url ? ` · <a href="${U.esc(r.url)}" target="_blank" rel="noopener">8-K 2.02</a>` : ''}</div>` : ''}
      ${ws.length ? `<div class="scroll"><table class="grid small"><thead><tr><th>Datum</th><th>Podání</th><th>Co to je</th></tr></thead><tbody>
        ${ws.map(w => `<tr title="${U.esc(helpOf(w))}"><td>${U.dcz(w.date)}</td>
          <td><a href="${U.esc(w.url)}" target="_blank" rel="noopener">${U.esc(w.form)}${w.form.startsWith('8-K') ? ' ' + U.esc(w.code) : ''}</a></td>
          <td class="${SEV[w.sev] || ''}">${w.sev >= 3 ? '🚨 ' : w.sev >= 2 ? '⚠️ ' : ''}${U.esc(w.label)}<div class="small muted">${U.esc(helpOf(w))}</div></td></tr>`).join('')}
        </tbody></table></div>`
      : `<p class="small muted">Za posledních 12 měsíců žádné varovné podání.</p>`}
      <p class="small muted">Sleduje se: pozdní podání (NT 10-K/10-Q), 8-K položky 4.02, 4.01, 1.03, 2.06, 1.05, 5.02 (jen CEO/CFO) a nový Schedule 13D.
        Zdroj: ${U.esc(J.src || 'SEC EDGAR')}${t.updated ? ', staženo ' + U.dcz(t.updated) : ''}. Jen informace, ne doporučení.</p>
    </div>`;
  }, 45);

  // ---------- přehled: ⚠ u tickerů s varováním za 30 dní ----------
  INV.addListHook(async app => {
    const tbl = app.querySelector('#tbl'); if (!tbl) return;
    let J; try { J = await load(); } catch { return; }
    const T = J?.tickers || {}, days = J.badge_days || 30;
    const cut = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const decorate = () => {
      for (const tr of tbl.querySelectorAll('tr.click[data-s]')) {
        if (tr.dataset.xsw) continue; tr.dataset.xsw = '1';
        const t = T[tr.dataset.s]; if (!t?.recent) continue;
        const ws = (t.warnings || []).filter(w => w.sev > 0 && w.date >= cut); if (!ws.length) continue;
        const sy = tr.querySelector('.sym'); if (!sy) continue;
        const sev = Math.max(...ws.map(w => w.sev));
        const tip = `Varovné signály SEC (${days} dní):\n` + ws.map(w => `${U.dcz(w.date)} ${w.form}${w.form.startsWith("8-K") ? " " + w.code : ""}: ${w.label}`).join('\n');
        sy.insertAdjacentHTML('afterend', `<span class="x-secwarn-ico${sev >= 3 ? ' s3' : ''}" title="${U.esc(tip)}">⚠</span>`);
      }
    };
    decorate();
    new MutationObserver(decorate).observe(tbl, { childList: true });
  });
})();
