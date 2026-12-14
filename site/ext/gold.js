/* Zlato v CZK – dlaždice na stránce Makro.
 * Data: data/x_gold.json (pipeline/x_gold.py: GC=F z Yahoo × kurz ČNB USD/CZK). Bez dat se nic nezobrazí. */
(() => {
  const I = window.INV, U = I.util;
  I.addMacroSection(async () => {
    let G; try { G = await U.getJSON('data/x_gold.json'); } catch { return ''; }
    if (!G?.czk_oz) return '';
    const chg = v => `<span class="${U.cls(v)}">${U.pct(v, 1)}</span>`;
    return `<div class="cards x-gold">
      <div class="card"><div class="k">Zlato (Kč / trojská unce)</div><div class="v">${U.fmt(G.czk_oz, 0)} Kč</div>
        <div class="small">${chg(G.chg_1d)} · 1R ${chg(G.chg_1y)} · YTD ${chg(G.chg_ytd)}</div>${U.spark(G.spark, 140, 30)}
        <div class="small muted">${U.dcz(G.date)}</div></div>
      <div class="card"><div class="k">Zlato (Kč / gram)</div><div class="v">${U.fmt(G.czk_g, 0)} Kč</div>
        <div class="small muted">1 oz = ${U.fmt(G.oz_g, 4)} g</div>
        <div class="small muted">${U.fmt(G.usd_oz, 0)} USD/oz × ${U.fmt(G.usdczk, 3)} Kč/USD</div>
        <div class="small muted">1R v USD ${U.pct(G.chg_1y_usd, 1)}</div></div>
    </div>
    <p class="small muted">Zdroj: Yahoo GC=F (nejbližší futures COMEX, ne spotová cena) × kurz ČNB ke stejnému dni. Bez DPH a přirážek obchodníků s fyzickým zlatem.</p>`;
  }, 60);
})();
