// Puddle service worker: makes the app shell load offline. Registered in production only
// (components/ServiceWorkerRegister.tsx removes it in development). Bump the version to drop old caches.
//
// Strategy:
//   HTML pages (navigations)  network-first; offline: the cached copy of that page, else /offline.html
//   /_next/static/*           cache-first (file names are content-hashed, so never stale)
//   icons + manifest          cache-first
//   everything else           not handled: API, auth and RSC requests always go to the network
const VERSION = 'v4';
const SHELL_CACHE = `puddle-shell-${VERSION}`;
const STATIC_CACHE = `puddle-static-${VERSION}`;
const MAX_STATIC_ENTRIES = 80;

const OFFLINE_PAGE = '/offline.html';
const SHELL_ASSETS = [
  OFFLINE_PAGE,
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((n) => n !== SHELL_CACHE && n !== STATIC_CACHE).map((n) => caches.delete(n)))
      )
      .then(() => self.clients.claim())
  );
});

/** Keep the static cache bounded: drop the oldest entries beyond the limit. */
async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Hashed build assets never change: cache-first.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              event.waitUntil(
                caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).then(() => trim(STATIC_CACHE, MAX_STATIC_ENTRIES))
              );
            }
            return response;
          })
      )
    );
    return;
  }

  // Page navigations: network-first, falling back to the last good copy of the page when offline.
  // Only real, successful same-origin pages are stored (never redirects such as the sign-in bounce).
  if (request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(request) // no RequestInit: a navigate-mode Request can't be re-constructed with options
        .then((response) => {
          if (response.ok && !response.redirected && url.pathname === '/') {
            const copy = response.clone();
            event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match(OFFLINE_PAGE)) || Response.error())
    );
    return;
  }

  // Icons and the manifest: cache-first. Everything else (API, auth, RSC payloads) goes straight to the network.
  if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
  }
});

// Tapping a task reminder opens (or focuses) Puddle.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      return open ? open.focus() : self.clients.openWindow('/');
    })
  );
});
