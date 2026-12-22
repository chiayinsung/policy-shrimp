const CACHE_VERSION = 'zhengchexia-v8-cloud';
const CORE = ['./', './index.html', './v6.css', './v6.js', './biz-lexicon.js', './v6-db.js', './policy-db.js', './sources-db.js', './feed-db.js', './sources-v7.js', encodeURIComponent('政策数据V7.js'), './manifest.webmanifest', './assets/小龙虾_IP_透明底.png', './assets/小龙虾_IP_头像.png', './assets/小龙虾_IP_favicon.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE_VERSION).then(c => c.addAll(CORE).catch(() => { }))); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // 跨域实时接口不缓存
  // 政策数据始终走网络，避免缓存旧索引；离线时回落缓存
  if (url.pathname.indexOf('/data/') >= 0) {
    e.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }
  e.respondWith(fetch(req).then(res => { const cp = res.clone(); caches.open(CACHE_VERSION).then(c => c.put(req, cp).catch(() => { })); return res; }).catch(() => caches.match(req)));
});
