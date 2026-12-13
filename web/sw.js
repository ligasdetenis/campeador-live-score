/* CAMPEADOR LIVE SCORE v0.5: cache solo assets estáticos, NUNCA datos de API ni WebSockets. */
const CACHE='campeador-live-score-v0.7.9-admin-health-fix';
const ASSETS=['./launch.html','./setup.html','./admin.html','./guest.html','./court.html','./qr-fijos.html','./qr-local.js','./match-catalog.js','./tablet.html','./index.html','./tablet-preview.html','./preview-tv.html','./live-bridge.js','./tv-live.js','./manifest.webmanifest','./assets/escudo-campeador.png','./assets/icon-192.png','./assets/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('campeador-live-score-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;
 event.respondWith(fetch(req).then(response=>{if(response.ok){const clone=response.clone();caches.open(CACHE).then(c=>c.put(req,clone)).catch(()=>{})}return response}).catch(()=>caches.match(req,{ignoreSearch:true})));
});
