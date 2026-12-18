// Minimal service worker: makes the web build installable (a PWA needs a
// service worker with a fetch handler) and keeps the app usable when a
// navigation happens offline by falling back to the cached shell.
//
// Deliberately NOT a full offline cache of the JS bundle: Metro's dev output
// changes on every edit, and a stale cached bundle is exactly the "I fixed it
// but the app still shows the old screen" trap. Only the shell is cached.
const CACHE = 'choply-shell-v1';
const SHELL = ['/'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Network-first for every navigation; the shell only answers when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/').then((hit) => hit ?? Response.error())),
    );
  }
});
