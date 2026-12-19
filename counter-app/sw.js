const CACHE="busnex-counter-shell-v70";
const FILES=["./","./index.html","./styles.css?v=38","./light.css?v=1","./app.js?v=reservation-uuid-guard-20261218","./manifest.webmanifest","./icon.svg"];

self.addEventListener("install",event=>{
  event.waitUntil(
    caches.open(CACHE)
      .then(cache=>Promise.all(FILES.map(file=>cache.add(file).catch(error=>console.warn("BUSNEX cache item skipped:",file,error)))))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener("message",event=>{if(event.data?.type==="SKIP_WAITING")self.skipWaiting();});

self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});

self.addEventListener("fetch",event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=="GET"||url.origin!==self.location.origin)return;

  const isAppShell=request.mode==="navigate"||url.pathname.endsWith("/app.js")||url.pathname.endsWith("/index.html")||(url.pathname.endsWith("/styles.css")||url.pathname.endsWith("/light.css"));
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
