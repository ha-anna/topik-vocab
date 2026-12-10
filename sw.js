// Network-first service worker: always tries for the latest version, falls back to cache offline.
const V = 'topik-vocab-v10';
const AUDIO = 'topik-audio-1'; // recorded clips: kept across app updates
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'hanja.js', 'words.csv', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== AUDIO).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Google Fonts: cache-first so the cute fonts work offline after the first visit
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); return r; })));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/audio/')) { e.respondWith(audio(e.request)); return; }
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});

// Audio clips: cache-first (they never change). Safari's <audio> asks for byte ranges and refuses a plain
// 200 reply from a service worker, so answer range requests with a proper 206 slice of the cached file.
async function audio(req) {
  const c = await caches.open(AUDIO);
  let r = await c.match(req.url);
  if (!r) {
    try { r = await fetch(req.url); } catch (e) { return new Response('', { status: 504 }); }
    if (!r.ok) return r;
    await c.put(req.url, r.clone());
  }
  const range = req.headers.get('range');
  if (!range) return r;
  const buf = await r.arrayBuffer(), n = buf.byteLength, m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  const start = m[1] ? +m[1] : 0, end = m[2] ? Math.min(+m[2], n - 1) : n - 1;
  return new Response(buf.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${n}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
}
