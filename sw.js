const CACHE_NAME = 'offline-mp3-shell-v1.4.0';
const scope = self.registration.scope;
const url = path => new URL(path, scope).href;
const CORE = ['index.html', 'styles.css', 'app.js'].map(url);
const OPTIONAL = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'manifest-v14.webmanifest', 'apple-touch-icon.png', 'apple-touch-icon-v14.png', 'icons/icon-192-v14.png', 'icons/icon-512-v14.png', 'icons/icon-maskable-512-v14.png'].map(url);
async function save(cache, address) {
  const response = await fetch(address, {cache: 'reload', credentials: 'same-origin'});
  if (!response.ok || new URL(response.url).origin !== self.location.origin) throw new Error('Cannot cache ' + address);
  await cache.put(address, response);
}
async function prepare() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(CORE.map(address => save(cache, address)));
  await Promise.allSettled(OPTIONAL.map(address => save(cache, address)));
}
self.addEventListener('install', event => {
  event.waitUntil((async () => { await prepare(); await self.skipWaiting(); })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(key => key.startsWith('offline-mp3-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'CHECK_OFFLINE') return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      let missing = [];
      for (const address of CORE) if (!(await cache.match(address))) missing.push(address);
      if (missing.length && event.data.repair) {
        await Promise.all(missing.map(address => save(cache, address)));
        missing = [];
        for (const address of CORE) if (!(await cache.match(address))) missing.push(address);
      }
      event.ports[0]?.postMessage({version: CACHE_NAME, ready: missing.length === 0, missing});
    } catch (error) { event.ports[0]?.postMessage({ready: false, error: String(error)}); }
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const address = new URL(request.url);
  if (request.method !== 'GET' || !address.href.startsWith(scope) || request.headers.has('range')) return;
  const canonical = address.origin + address.pathname;
  const navigation = request.mode === 'navigate';
  const key = navigation ? url('index.html') : canonical;
  if (!navigation && !CORE.includes(key) && !OPTIONAL.includes(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(key);
    if (cached) return cached;
    try {
      const response = await fetch(navigation ? url('index.html') : request);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    } catch (error) {
      if (navigation) return new Response('Offline MP3: cache chưa sẵn sàng. Hãy kết nối Internet và mở lại ứng dụng.', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
      throw error;
    }
  })());
});
