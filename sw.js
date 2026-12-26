/* Night Sounds offline page. Network first, always: a new version is used the
   moment it is published. The copy kept here is only for when there is no
   connection. Audio is kept by player.js, not here. */
const CACHE='night-sounds-page-v4';
const PAGE=['./','index.html','styles.css','breathe.css','audio-core.js','player.js','app.js','breathe.js','starfield.js','sleep-screen.js','assets/night-sounds-icon.svg','assets/night-sounds-icon-180.png','assets/night-sounds-icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(PAGE.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('night-sounds-page-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(e.request.method!=='GET'||url.origin!==location.origin||url.pathname.includes('/audio/')||e.request.headers.has('range'))return;
 e.respondWith(fetch(url.href,{cache:'no-cache',credentials:'same-origin'}).then(r=>{if(r.ok&&r.type==='basic'){const copy=r.clone();caches.open(CACHE).then(c=>c.put(url.origin+url.pathname,copy)).catch(()=>{});}return r;})
  .catch(()=>caches.open(CACHE).then(c=>c.match(url.origin+url.pathname)).then(hit=>hit||Response.error())));
});
