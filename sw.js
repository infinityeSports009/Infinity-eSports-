// Offline support. Bump VERSION whenever you upload changed files.
const VERSION = 'infinity-r3-v6';
const SHELL = ['./', 'index.html', 'r3.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/config.js', 'js/rank.js', 'js/rewards.js', 'js/core.js', 'js/qr.js', 'js/tournament.js', 'js/social.js', 'js/content.js', 'js/admin.js', 'js/pwa.js'];
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const SDK_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => SDK + f);

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(VERSION).then(c => c.addAll([...SHELL, ...SDK_FILES])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const keep = (req, res) => {
  if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
  return res;
};
self.addEventListener('fetch', ev => {
  const req = ev.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (req.url.startsWith(SDK)) {                      // versioned SDK: cache first
    ev.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => keep(req, res))));
  } else if (url.origin === location.origin) {        // own files: network first, cache when offline
    ev.respondWith(fetch(req).then(res => keep(req, res)).catch(() =>
      caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
  }
  // Firestore, Auth and other APIs are never intercepted.
});

self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const target = ev.notification.data || './';
  ev.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    const open = list.find(c => 'focus' in c);
    return open ? open.focus().then(c => c.navigate(target)) : self.clients.openWindow(target);
  }));
});
