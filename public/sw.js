// Minimal service worker for Duck Notes iOS / PWA shell.
// Network-first for app shell (so deploys take effect immediately) and cache-first for static icons.
// Never caches /api/*, /login, /logout, /mcp*, or non-200 responses.
const CACHE = 'duck-notes-shell-v2';
const PUBLIC_ASSETS = [
  '/manifest.webmanifest',
  '/apple-touch-icon.png',
  '/pwa/icon-192.png',
  '/pwa/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(c => c.addAll(PUBLIC_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => (k.startsWith('notes-shell-') || k.startsWith('duck-notes-shell-')) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;

  // Never cache dynamic API, auth, health, or MCP endpoints.
  if (p.startsWith('/api/') || p.startsWith('/mcp') || p === '/login' || p === '/logout' || p === '/health') return;

  // Static PWA icons & manifest: cache-first.
  if (p.startsWith('/pwa/') || p === '/apple-touch-icon.png' || p === '/manifest.webmanifest') {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }

  // App shell (HTML navigation + bundled scripts): network-first, cache only 200 OK.
  if (req.mode === 'navigate' || p === '/editor.js' || p === '/icons.js') {
    event.respondWith(
      fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(req).then(hit => hit || new Response(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font:16px system-ui,-apple-system,sans-serif;background:#fbfaf8;color:#37352f"><div style="text-align:center;padding:24px"><h2 style="margin:0 0 8px">Offline</h2><p style="margin:0;color:#8e8a82">Reconnect to load your notes.</p></div></body>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )))
    );
  }
});
