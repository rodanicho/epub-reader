const key = 'epub-reader-VERSION';
self.addEventListener('install',e=>e.waitUntil(caches.open(key).then(cache=>cache.addAll(['index.html','192.png','512.png','manifest.webmanifest'])).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(names=>Promise.all(names.filter(n=>n.startsWith('epub-reader-')&&n!==key).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(url.origin!==location.origin || !url.href.startsWith(self.registration.scope))return;
  e.respondWith(caches.open(key).then(c=>c.match(e.request.mode==='navigate'?'index.html':e.request)).then(r=>r||fetch(e.request)));
});
