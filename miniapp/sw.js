const CACHE='cyara-mini-48460b2b2e59b097';
const ASSETS=["/miniapp/", "/miniapp/index.html", "/miniapp/app.webmanifest", "/miniapp/assets/accounts-CKTYLpyN.js", "/miniapp/assets/accounts-D0kflFq9.css", "/miniapp/assets/AdminConsole--njLd4iP.js", "/miniapp/assets/esm-CJ5sQYvB.js", "/miniapp/assets/geist-cyrillic-ext-wght-normal-DjL33-gN.woff2", "/miniapp/assets/geist-cyrillic-wght-normal-BEAKL7Jp.woff2", "/miniapp/assets/geist-latin-ext-wght-normal-DC-KSUi6.woff2", "/miniapp/assets/geist-latin-wght-normal-BgDaEnEv.woff2", "/miniapp/assets/geist-vietnamese-wght-normal-6IgcOCM7.woff2", "/miniapp/assets/index-By0cuQWx.js", "/miniapp/assets/MiniApp-d7RM3rkR.js", "/miniapp/assets/VisualDashboard-6LqbNtyu.js", "/miniapp/assets/VisualDashboard-BvF5ye2N.css", "/miniapp/assets/workspace-B_-NnifM.css", "/miniapp/assets/Workspace-CeUDKMm3.js", "/miniapp/assets/workspace-pVz-mNSR.js", "/miniapp/icons/apple-touch-icon.png", "/miniapp/icons/icon-192.png", "/miniapp/icons/icon-512.png"];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('cyara-mini-')&&key!==CACHE)await caches.delete(key);await self.clients.claim()})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith('/miniapp/'))return;
 if(event.request.mode==='navigate'){
  event.respondWith((async()=>{try{return await fetch(event.request,{cache:"no-store",signal:AbortSignal.timeout(6000)})}catch{return await caches.match('/miniapp/index.html')||Response.error()}})());return;
 }
 if(ASSETS.includes(url.pathname))event.respondWith(caches.match(url.pathname).then(hit=>hit||fetch(event.request)));
});
