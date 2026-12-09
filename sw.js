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

// Large OCR files are cached after install, so a slow network cannot stop the app itself from being saved
const HEAVY = ASSETS.filter(u => u.includes("/vendor/ocr/"));
const CORE = ASSETS.filter(u => !HEAVY.includes(u));
const NET_TIMEOUT_MS = 3000;

// A redirected response cannot answer a page navigation, so store a plain copy
async function clean(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function download(cache, url) {
  const res = await fetch(new Request(url, { cache: "reload" }));
  if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
  await cache.put(url, await clean(res));
}

// Saves whatever is missing (or everything when force). Never deletes first.
async function fillCache(force) {
  const cache = await caches.open(CACHE_NAME);
  let failed = 0;
  for (const url of ASSETS) {
    try {
      if (force || !(await cache.match(url))) await download(cache, url);
    } catch (err) { failed++; }
  }
  return failed === 0;
}

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => Promise.all(CORE.map(u => download(c, u)))));
  self.skipWaiting();
});

self.addEventListener("message", e => {
  const type = e.data && e.data.type;
  if (type !== "CACHE_ALL" && type !== "REPAIR") return;
  e.waitUntil(fillCache(type === "REPAIR").then(ok => {
    if (e.ports[0]) e.ports[0].postMessage({ ok });
  }));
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

  const cached = caches.open(CACHE_NAME).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit || req.mode !== "navigate") return hit;
    return cache.match("./index.html");
  }).catch(() => null);

  const network = (async () => {
    const fetchReq = req.mode === "navigate" ? req : new Request(req.url, { cache: "no-cache" });
    const netRes = await fetch(fetchReq);
    if (netRes && netRes.ok && (netRes.type === "basic" || netRes.type === "default")) {
      try {
        const cache = await caches.open(CACHE_NAME);
        const oldRes = await cache.match(req, { ignoreSearch: true });
        const copy = await clean(netRes.clone());
        if (oldRes && /text|javascript|css|json/.test(netRes.headers.get("content-type") || "")) {
          const checkDiff = Promise.all([oldRes.text(), copy.clone().text()])
            .then(([a, b]) => { if (a !== b) return notifyClientsUpdate(); })
            .catch(() => {});
          e.waitUntil(checkDiff);
        }
        await cache.put(req, copy);
      } catch (err) {} // storage full: still serve the network response
    }
    return netRes;
  })();

  e.waitUntil(network.catch(() => {}));

  // Network first, but fall back to the saved copy on error or when the network hangs
  e.respondWith((async () => {
    let timer;
    const slow = new Promise(resolve => { timer = setTimeout(resolve, NET_TIMEOUT_MS); });
    try {
      const first = await Promise.race([network, slow]);
      if (first && first.ok) return first;
      return (await cached) || first || await network;
    } catch (err) {
      const hit = await cached;
      if (hit) return hit;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  })());
});
