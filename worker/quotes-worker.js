/* Cloudflare Worker „inv-quotes“: téměř živé ceny pro web Moje tickery (zdarma, free plán).
 *
 *   GET /q?s=AAPL,NVD3.L,^GSPC,EURCZK=X   (max 40 symbolů v jednom dotazu)
 *   → {generated, source, quotes: {SYM: {price, prev_close, chg, day, time}}}
 *
 * Pro každý symbol se ptá Yahoo chart API (stejný zdroj jako zbytek webu). Odpověď
 * každého symbolu se drží 30 s v cache Cloudflare, takže víc otevřených oken Yahoo nezatíží.
 * CORS jen pro web a localhost. Klíče ani hesla nepotřebuje.
 */
const ALLOWED = [/^https:\/\/strasniceallin\.fun$/, /^https:\/\/[a-z0-9-]+\.github\.io$/, /^http:\/\/localhost(:\d+)?$/];
const MAX_SYMS = 40, TTL = 30;
const SYM_RE = /^[A-Za-z0-9.^=\-]{1,20}$/;

function cors(origin) {
  const ok = ALLOWED.some(r => r.test(origin || ''));
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
}

async function one(sym, ctx) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1m&includePrePost=false`;
  const cache = caches.default, key = new Request(url);
  let r = await cache.match(key);
  if (!r) {
    r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' } });
    if (!r.ok) return null;
    r = new Response(r.body, r);
    r.headers.set('Cache-Control', `public, max-age=${TTL}`);
    ctx.waitUntil(cache.put(key, r.clone()));
  }
  try {
    const m = (await r.json())?.chart?.result?.[0]?.meta;
    if (!m || !(m.regularMarketPrice > 0)) return null;
    const prev = m.chartPreviousClose ?? m.previousClose ?? null;
    const t = m.regularMarketTime ? new Date(m.regularMarketTime * 1000) : null;
    // den obchodu v čase burzy
    const day = t ? new Date((m.regularMarketTime + (m.gmtoffset || 0)) * 1000).toISOString().slice(0, 10) : null;
    return { price: m.regularMarketPrice, prev_close: prev, chg: prev > 0 ? m.regularMarketPrice / prev - 1 : null,
             day, time: t ? t.toISOString() : null, currency: m.currency || null };
  } catch { return null; }
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin'), h = cors(origin);
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...h, 'Access-Control-Allow-Methods': 'GET' } });
    const u = new URL(req.url);
    if (u.pathname !== '/q') return new Response('inv-quotes: použij /q?s=AAPL,MSFT', { status: 404, headers: h });
    const syms = [...new Set((u.searchParams.get('s') || '').split(',').map(s => s.trim()).filter(s => SYM_RE.test(s)))].slice(0, MAX_SYMS);
    const res = await Promise.all(syms.map(s => one(s, ctx).catch(() => null)));
    const quotes = {};
    syms.forEach((s, i) => { if (res[i]) quotes[s] = res[i]; });
    return new Response(JSON.stringify({ generated: new Date().toISOString(), source: 'yahoo-worker', quotes }),
      { headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  },
};
