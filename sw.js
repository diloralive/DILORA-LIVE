const CACHE_NAME = 'dilora-live-static-v4';
const PUBLIC_SHELL = ['./index.html', './offline.html', './manifest.webmanifest', './assets/styles.css', './assets/dilora-logo.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(PUBLIC_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('dilora-live-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const path = url.pathname;
      if (path.endsWith('/') || path.endsWith('/index.html')) {
        return (await caches.match('./index.html')) || (await caches.match('./offline.html'));
      }
      return (await caches.match('./offline.html')) || Response.error();
    }));
    return;
  }

  // Cache only public static assets. Never cache HTML, API responses, auth data,
  // user uploads, admin/member data, or requests carrying credentials.
  const isStatic = ['script', 'style', 'image', 'font'].includes(request.destination);
  if (!isStatic || request.headers.has('authorization')) return;
  event.respondWith(caches.match(request).then(async cached => {
    if (cached) return cached;
    try {
      const response = await fetch(request);
      const control = response.headers.get('cache-control') || '';
      if (response.ok && !/private|no-store/i.test(control)) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    } catch {
      return Response.error();
    }
  }));
});