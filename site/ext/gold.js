/* Zlato v CZK – dlaždice na stránce Makro.
 * Data: data/x_gold.json (pipeline/x_gold.py: GC=F z Yahoo × kurz ČNB USD/CZK). Bez dat se nic nezobrazí.
 * Změna za zvolené období (vč. vlastního): z historie GC=F v closes.json (INV.closes) × kurz ČNB (data/fx.json);
 * když INV.closes / GC=F chybí, výběr období se neukáže. */
(() => {
  const I = window.INV, U = I.util;
  I.addMacroSection(async () => {
    let G; try { G = await U.getJSON('data/x_gold.json'); } catch { return ''; }
    if (!G?.czk_oz) return '';
    const chg = v => `<span class="${U.cls(v)}">${U.pct(v, 1)}</span>`;
    const html = `<div class="cards x-gold">
      <div class="card"><div class="k">Zlato (Kč / trojská unce)</div><div class="v">${U.fmt(G.czk_oz, 0)} Kč</div>
        <div class="small">${chg(G.chg_1d)} · 1R ${chg(G.chg_1y)} · ${U.ytdLabel(G.date)} ${chg(G.chg_ytd)}</div>${U.spark(G.spark, 140, 30)}
        <div class="small muted">${U.dcz(G.date)}</div></div>
      <div class="card"><div class="k">Zlato (Kč / gram)</div><div class="v">${U.fmt(G.czk_g, 0)} Kč</div>
        <div class="small muted">1 oz = ${U.fmt(G.oz_g, 4)} g</div>
        <div class="small muted">${U.fmt(G.usd_oz, 0)} USD/oz × ${U.fmt(G.usdczk, 3)} Kč/USD</div>
        <div class="small muted">1R v USD ${U.pct(G.chg_1y_usd, 1)}</div></div>
    </div>
    <div class="x-gold-per" hidden style="margin:6px 0"><div class="small muted">Změna ceny zlata za období:</div><span class="x-gold-slot"></span>
      <div class="x-gold-res small" style="margin-top:4px"></div></div>
    <p class="small muted">Zdroj: Yahoo GC=F (nejbližší futures COMEX, ne spotová cena) × kurz ČNB ke stejnému dni. Bez DPH a přirážek obchodníků s fyzickým zlatem.</p>`;
    return { html, mount: async box => {
      const C = I.closes, wrap = box.querySelector('.x-gold-per');
      if (!C || !wrap || typeof U.periodPicker !== 'function') return;   // bez historie / výběru období zůstanou pevné údaje 1R a YTD
      try { await C.load(); } catch { return; }
      const all = C.series('GC=F');
      if (all.length < 2 || !wrap.isConnected) return;
      wrap.hidden = false;
      const res = wrap.querySelector('.x-gold-res');
      let seq = 0;
      U.periodPicker(wrap.querySelector('.x-gold-slot'), { presets: ['1M', '3M', 'YTD', '1R', '3R', '5R', 'Max'], value: '1R', key: 'inv.per.gold', min: all[0][0],
        onChange: async r => {
          const my = ++seq, last = all[all.length - 1][0];
          const from = r.key === 'custom' ? r.from : r.key === 'Max' ? null : U.isoDate ? U.isoDate(U.rangeFrom(r, last)) : r.from;
          const base = from ? all.filter(x => x[0] <= from).pop()?.[0] || from : null;   // základ = poslední cena k začátku období
          const pts = C.series('GC=F', base, r.to || null);
          if (pts.length < 2) { res.innerHTML = '<span class="muted">V tomto období nejsou data.</span>'; return; }
          const [d0, p0] = pts[0], [d1, p1] = pts[pts.length - 1];
          const [f0, f1] = await Promise.all([U.fxAt('USD', d0), U.fxAt('USD', d1)]);
          if (my !== seq) return;
          const usd = p1 / p0 - 1, czk = f0 && f1 ? (p1 * f1) / (p0 * f0) - 1 : null;
          res.innerHTML = `${U.dcz(d0)} – ${U.dcz(d1)}: v Kč ${chg(czk)} · v USD ${chg(usd)}`;
        } });
    } };
  }, 60);
})();
