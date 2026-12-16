// sw.js — offline shell for the review app.
const CACHE = 'chess-review-v10';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'manifest.json',
  'js/ui.js',
  'js/chess.js',
  'js/review.js',
  'js/engine.js',
  'js/api.js',
  'js/store.js',
  'engine/stockfish-19-lite-single.js',
  'engine/stockfish-19-lite-single.wasm',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const url of SHELL) {
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch (e) { /* a missing optional file must not break install */ }
    }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // chess.com / lichess calls go straight to the network
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Pages: network first, so a new deploy is what the phone actually opens.
    if (req.mode === 'navigate') {
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        const hit = await cache.match(req, { ignoreSearch: true }) || await cache.match('./', { ignoreSearch: true });
        return hit || Response.error();
      }
    }
    // Static files: answer from cache. Small files refresh in the background; the engine
    // binaries (up to 95 MB) are never re-fetched behind the user's back.
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      if (!url.pathname.includes('/engine/')) {
        fetch(req).then((res) => {
          if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
        }).catch(() => {});
      }
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (e) {
      return Response.error();
    }
  })());
});
