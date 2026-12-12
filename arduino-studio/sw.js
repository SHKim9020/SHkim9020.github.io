const CACHE_NAME = "onemaker-arduino-studio-1.6.0";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css?v=1.2.12",
  "./app.js?v=1.6.0",
  "./measurements.js?v=1.0.0",
  "./mega-uploader.js?v=1",
  "./sketch.js?v=1.2.0",
  "./browser-avr-worker.mjs?v=1",
  "./browser-avr-core.mjs?v=1",
  "./cloud-config.js?v=1.0.0",
  "./cloud.js?v=1.0.1",
  "./ch340-webserial.js?v=1.0.3",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/iot-webapp-qr.svg",
  "./icons/icon-maskable-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("onemaker-arduino-studio-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || new URL(event.request.url).protocol === "blob:") return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => {
      const network = fetch(event.request).then(response => {
        if (response.ok || response.type === "opaque") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return response;
      });
      return cached || network;
    })
  );
});
