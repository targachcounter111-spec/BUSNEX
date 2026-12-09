const CACHE="busnex-counter-shell-v14";
const FILES=["./","./index.html","./styles.css?v=17","./app.js?v=16","./manifest.webmanifest","./icon.svg"];

self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting()));
});

self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});

self.addEventListener("fetch",event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=="GET"||url.origin!==self.location.origin)return;

  const isAppShell=request.mode==="navigate"||url.pathname.endsWith("/app.js")||url.pathname.endsWith("/index.html");
  if(isAppShell){
    event.respondWith(fetch(request).then(response=>{
      if(response.ok){
        const copy=response.clone();
        caches.open(CACHE).then(cache=>cache.put(request,copy));
      }
      return response;
    }).catch(()=>caches.match(request).then(hit=>hit||caches.match("./index.html"))));
    return;
  }

  event.respondWith(caches.match(request).then(hit=>hit||fetch(request)));
});
