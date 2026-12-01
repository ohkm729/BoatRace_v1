/**
 * sw.js (v3.1 - 合言葉認証＆1タップ並列更新対応)
 * Service Worker（API通信はNetwork-Only、静的資産のみCache-First）
 */

const CACHE_NAME = 'boatrace-pwa-v3.3';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './app.js',
  './core/combinations.js',
  './core/shorthand.js',
  './core/allocator.js',
  './core/ledger.js',
  './core/storage.js',
  './core/venueMap.js',
  './core/apiClient.js',
  './ui/styles.css',
  './ui/motion.js',
  './ui/header.js',
  './ui/liveSyncBar.js',
  './ui/commentaryCard.js',
  './ui/marksheet.js',
  './ui/ticketList.js',
  './ui/resultPanel.js',
  './ui/ledgerView.js',
  './ui/bottomNav.js',
  './ui/modal.js',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const reqUrl = new URL(request.url);
  // /api/ への通信および外部オリジン（workers.dev / trycloudflare.com / ts.net 等）はキャッシュせず Network-Only
  if (
    !request.url.startsWith(self.registration.scope) ||
    reqUrl.pathname.startsWith('/api/') ||
    reqUrl.hostname.endsWith('.workers.dev') ||
    reqUrl.hostname.endsWith('.trycloudflare.com') ||
    reqUrl.hostname.endsWith('.ts.net')
  ) {
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request)
        .then((response) => {
          if (
            response &&
            response.status === 200 &&
            response.type === 'basic'
          ) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
