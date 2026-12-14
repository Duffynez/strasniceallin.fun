// Service worker: kostra stránky cache-first, data network-first (offline = poslední známá data).
const V = 'shell-v7';  // při změně app.js / ext/*.js zvedni verzi
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'vendor/lightweight-charts.js', 'manifest.webmanifest', 'icon.svg',
  ...['search', 'live', 'notes', 'lookthrough', 'dividends', 'risk', 'weekly',
    'secwarn', 'fundhist', 'czcorp', 'czmacro', 'etfprofile', 'heatmap', 'analyst', 'gold', 'newsbtc', 'quotes', 'cols_perf', 'cols_fund', 'cols_events', 'variants', 'glossary_a', 'glossary_b', 'glossary', 'indices', 'cols_custom', 'terms', 'tooltip'].map(n => `ext/${n}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'data').map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/') || url.pathname.endsWith('.enc.json')) {
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open('data').then(x => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request)));
  } else {
    e.respondWith(caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; });
      return hit || net;
    }));
  }
});
