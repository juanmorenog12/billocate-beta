// Only cache public app-shell assets; never store receipt inputs or URL queries.
const PREFIX='cuenta-justa:'+self.registration.scope+':';
const CACHE=PREFIX+'v0.20-beta1.25-rc3';
const OCR_CACHE='cuenta-justa-ocr:'+self.registration.scope+':6.0.1-core6.0.0-lang1.0.0';
const OCR_SCRIPT=new URL('vendor/ocr/tesseract.min.js',self.registration.scope).href;
const ASSETS=['./','./index.html','./manifest.webmanifest','./privacy.js','./icons/icon-192.png','./icons/icon-512.png','./vendor/ppocr/evidence.js','./vendor/ppocr/blc.js','./vendor/ppocr/blc-model.js','./vendor/ppocr/review.js','./vendor/ppocr/client.js','./vendor/ppocr/worker.js'].map(p=>new URL(p,self.registration.scope).href);
function appNavigation(req){
 if(req.method!=='GET'||req.mode!=='navigate')return null;
 const url=new URL(req.url);url.search='';url.hash='';
 return ASSETS.slice(0,2).includes(url.href)?url.href:null;
}
// Activate a new version at once: the page and its scripts must never come from different versions.
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('message',event=>{if(event.data?.type==='CJ_OCR_VERSION'&&event.ports?.[0])event.ports[0].postMessage('6.0.1-core6.0.0-lang1.0.0');if(event.data?.type==='BILLOCATE_OFFLINE_VERSION'&&event.ports?.[0])event.ports[0].postMessage('billocate-offline-v0.20-beta1');});
self.addEventListener('fetch',event=>{
 const req=event.request,nav=appNavigation(req);
 // Version-stamped app scripts (review.js?v=beta1.16): a new page can never run with an old script
 // from any cache. Offline copies are stored under the plain URL (no query kept).
 const u=new URL(req.url),bare=u.origin+u.pathname;
 if(req.method==='GET'&&/^\?v=[\w.-]+$/.test(u.search)&&ASSETS.includes(bare)){
  event.respondWith((async()=>{const cache=await caches.open(CACHE);
   try{const r=await fetch(req,{cache:'no-store',credentials:'same-origin'});if(r.ok&&!r.redirected){await cache.put(bare,r.clone());return r;}}catch{}
   return await cache.match(bare)||Response.error();})());
  return;
 }
 if(req.method==='GET'&&req.url===OCR_SCRIPT){event.respondWith((async()=>{const c=await caches.open(OCR_CACHE);return await c.match(req)||fetch(req);})());return;}
 if(req.method!=='GET'||(!nav&&!ASSETS.includes(req.url)))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  if(nav){
   try{
    const response=await fetch(nav,{cache:'no-cache',credentials:'same-origin'});
    if(response.ok&&!response.redirected){await cache.put(ASSETS[0],response.clone());await cache.put(ASSETS[1],response.clone());}
    return response;
   }catch{return await cache.match(nav)||await cache.match(ASSETS[1])||Response.error();}
  }
  // App scripts are network-first like the page, so an update never mixes old scripts with a new page.
  try{
   const response=await fetch(req,{cache:'no-cache',credentials:'same-origin'});
   if(response.ok&&!response.redirected){await cache.put(req,response.clone());return response;}
  }catch{}
  return await cache.match(req)||Response.error();
 })());
});
