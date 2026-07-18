/* skooldee service worker
 *
 * กลยุทธ์: network-first สำหรับไฟล์ของเราเอง (deploy บ่อย — ห้ามค้าง cache เก่า)
 * และ cache-first สำหรับ CDN ที่ล็อกเวอร์ชันไว้แล้ว (react/babel/fonts)
 * ไม่แตะ API (คนละ origin — Railway) และไม่แตะ request ที่ไม่ใช่ GET
 */
const VERSION = 'sk-v1';
const RUNTIME = VERSION + '-runtime';
const CDN = VERSION + '-cdn';

/* CDN hosts ที่ URL ล็อกเวอร์ชัน (immutable) — cache-first ได้ปลอดภัย */
const CDN_HOSTS = ['unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  /* CDN ล็อกเวอร์ชัน → cache-first */
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) (await caches.open(CDN)).put(req, res.clone());
      return res;
    })());
    return;
  }

  /* ไฟล์ของเราเอง → network-first, ตกลง cache เมื่อออฟไลน์ */
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(RUNTIME)).put(req, res.clone());
        return res;
      } catch (err) {
        const cached = await caches.match(req);
        if (cached) return cached;
        /* นำทางไปหน้าใหม่ตอนออฟไลน์ → ส่ง shell ของแอปแทน
           (โปรดักชันใช้ pretty URL /app, local dev ใช้ /app.html) */
        if (req.mode === 'navigate') {
          const shell = (await caches.match('/app')) || (await caches.match('/app.html'));
          if (shell) return shell;
        }
        throw err;
      }
    })());
  }
  /* origin อื่น (เช่น API) → ปล่อยผ่าน ไม่ intercept */
});
