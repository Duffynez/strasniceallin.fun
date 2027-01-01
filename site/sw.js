// Service worker: kostra stránky cache-first, data network-first (offline = poslední známá data).
const V = 'shell-v20';  // při změně app.js / ext/*.js zvedni verzi
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'vendor/lightweight-charts.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png',
  ...['search', 'live', 'lookthrough', 'dividends', 'risk',
    'secwarn', 'fundhist', 'czcorp', 'czmacro', 'etfprofile', 'heatmap', 'analyst', 'gold', 'newsbtc', 'quotes', 'cols_perf', 'cols_fund', 'cols_events', 'variants', 'paky', 'glossary_a', 'glossary_b', 'glossary', 'cols_custom', 'tooltip', 'terms'].map(n => `ext/${n}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
  .then(() => caches.open('data')).then(c => c.add('data/summary.json').catch(() => { }))   // přehled offline už po první návštěvě
  .then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'data').map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open('data').then(x => x.put(e.request, c)); return r; }
      return caches.match(e.request).then(hit => hit || r); })   // chybová odpověď nesmí přepsat poslední dobrá data
      .catch(() => caches.match(e.request).then(hit => hit || Response.error())));
  } else {
    e.respondWith(caches.match(e.request).then(hit => {
      const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; });
      if (hit) net.catch(() => { });
      return hit || net;
    }));
  }
});
