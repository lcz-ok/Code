const CACHE = 'code-shell-v7';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/db.js',
  './js/ai.js',
  './js/agent.js',
  './js/termux.js',
  './js/localterm.js',
  './js/preferences.js',
  './js/gitcode.js',
  './js/gitcode-config.js',
  './js/crypto.js',
  './js/github.js',
  './js/markdown.js',
  './js/theme.js',
  './js/util.js',
  './js/icons.js',
  './js/avatars.js',
  './js/update.js',
  './js/views/auth.js',
  './js/views/chat.js',
  './js/views/settings.js',
  './js/views/admin.js',
  './js/views/terminal.js',
  './js/views/onboarding.js',
  './manifest.webmanifest',
  './assets/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});
