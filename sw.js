const CACHE_PREFIX = "aadhaar-print-v2-";
const CACHE_NAME = CACHE_PREFIX + "core";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./js/react.bundle.js",
  "./js/cv.js",
  "./js/image-ops.js",
  "./js/worker.js",
  "./js/worker-client.js",
  "./js/pdf.js",
  "./js/state.js",
  "./js/i18n.js",
  "./js/editor.js",
  "./js/pdf-loader.js",
  "./js/app.js",
  "./js/sw-register.js",
  "./js/pdf-core.js",
  "./js/pdf-viewer.js",
  "./js/pdf-annotations.js",
  "./js/pdf-editor.js",
  "./js/ocr-scanner.js",
  "./js/print-manager.js",
  "./js/projects-db.js",
  "./js/qr-barcode.js",
  "./js/templates-studio.js",
  "./js/batch-quality.js",
  "./js/studio-hub.js",
  "./js/vendor/pdf-lib.min.js",
  "./js/vendor/pdf.min.js",
  "./js/vendor/pdf.worker.min.js",
  "./js/vendor/ocr/tesseract.min.js",
  "./js/vendor/ocr/worker.min.js",
  "./js/vendor/ocr/tesseract-core-lstm.wasm.js",
  "./js/vendor/ocr/tessdata/eng.traineddata.gz",
  "./js/vendor/ocr/tessdata/hin.traineddata.gz",
  "./js/vendor/ocr/licenses/THIRD-PARTY-OCR-NOTICES.md"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: "reload" }))))
  );
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  // Only delete our own scoped caches; preserve unrelated origin caches
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

async function notifyClientsUpdate() {
  const clients = await self.clients.matchAll({ type: "window" });
  clients.forEach(cl => cl.postMessage({ type: "APP_UPDATE" }));
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  if (req.headers.get("x-boot-sig") === "1") {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req, { cache: "no-cache" }))
    );
    return;
  }

  if (req.headers.get("x-update-check") === "1") {
    e.respondWith(fetch(req.url, { cache: "no-store" }));
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const fetchReq = req.mode === "navigate" ? req : new Request(req.url, { cache: "no-cache" });
      const netRes = await fetch(fetchReq);
      if (netRes && netRes.ok && (netRes.type === "basic" || netRes.type === "default")) {
        const oldRes = await cache.match(req, { ignoreSearch: true });
        if (oldRes) {
          const ct = netRes.headers.get("content-type") || "";
          if (/text|javascript|css|json/.test(ct)) {
            const checkDiff = Promise.all([oldRes.text(), netRes.clone().text()])
              .then(([a, b]) => { if (a !== b) return notifyClientsUpdate(); })
              .catch(() => {});
            e.waitUntil(checkDiff);
          }
        }
        await cache.put(req, netRes.clone());
        return netRes;
      }
      // Fall back to cache when server returns 4xx/5xx errors
      const hit = await cache.match(req, { ignoreSearch: true });
      return hit || netRes;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
