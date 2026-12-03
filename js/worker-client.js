(function (root, factory) {
  const api = factory(root.AdahImg);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahWorker = api;
})(typeof window !== "undefined" ? window : globalThis, function (ImgOps) {
  "use strict";

  const MAX_CONCURRENCY = 2;
  let worker = null;
  let workerBroken = false;
  let nextId = 1;
  const inflight = new Map();
  const queue = [];
  let running = 0;

  function canUseWorker() {
    return (
      !workerBroken &&
      typeof Worker === "function" &&
      typeof OffscreenCanvas === "function" &&
      typeof createImageBitmap === "function" &&
      typeof location !== "undefined" &&
      location.protocol !== "file:"
    );
  }

  function ensureWorker() {
    if (!canUseWorker()) return null;
    if (worker) return worker;
    try {
      worker = new Worker("./js/worker.js");
      worker.onmessage = e => {
        const d = e.data || {};
        const job = inflight.get(d.id);
        if (!job) return;
        inflight.delete(d.id);
        if (d.ok) job.resolve(d);
        else job.reject(new Error(d.error || "worker_error"));
      };
      worker.onerror = () => {
        workerBroken = true;
        if (worker) { try { worker.terminate(); } catch (er) {} worker = null; }
        inflight.forEach(job => job.reject(new Error("worker_crashed")));
        inflight.clear();
      };
      return worker;
    } catch (e) {
      workerBroken = true;
      return null;
    }
  }

  function runOnWorker(payload) {
    return new Promise((resolve, reject) => {
      const w = ensureWorker();
      if (!w) return reject(new Error("no_worker"));
      const id = nextId++;
      inflight.set(id, { resolve, reject });
      w.postMessage({ ...payload, id });
    });
  }

  // Bounded concurrency queue keeps mobile memory & main thread smooth
  function enqueue(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      pump();
    });
  }

  function pump() {
    while (running < MAX_CONCURRENCY && queue.length) {
      const item = queue.shift();
      running++;
      Promise.resolve()
        .then(item.fn)
        .then(item.resolve, item.reject)
        .finally(() => {
          running--;
          pump();
        });
    }
  }

  async function autoCard(src, imgEl, enhOpts, forceBW) {
    return enqueue(async () => {
      try {
        const res = await runOnWorker({ type: "autoCard", src, enhOpts, forceBW });
        const outUrl = URL.createObjectURL(res.blob);
        return {
          outUrl,
          p: res.p,
          detected: res.detected,
          flipped180: res.flipped180,
          side: res.side,
          confidence: res.confidence,
          faceRegion: res.faceRegion || null,
          enhStatus: res.enhStatus || "applied",
          enhMsg: res.enhMsg || "",
          enhReasons: res.enhReasons || [],
          cropRejected: !!res.cropRejected,
          cropMsg: res.cropMsg || "",
          geoFixes: res.geoFixes || [],
          geoMsg: res.geoMsg || ""
        };
      } catch (e) {
        const im = imgEl || await ImgOps.loadHtmlImage(src);
        return ImgOps.autoAnalyzeAndCropBlob(im, enhOpts, forceBW, { autoCorrectGeometry: true });
      }
    });
  }

  async function renderCardSafe(src, imgEl, p, forceBW, outW, outH) {
    return enqueue(async () => {
      try {
        const res = await runOnWorker({ type: "renderCard", src, p, forceBW, outW, outH });
        return {
          outUrl: URL.createObjectURL(res.blob),
          p: res.p || p,
          enhStatus: res.enhStatus || "applied",
          enhMsg: res.enhMsg || "",
          enhReasons: res.enhReasons || [],
          cropRejected: !!res.cropRejected,
          cropMsg: res.cropMsg || "",
          geoFixes: res.geoFixes || [],
          geoMsg: res.geoMsg || ""
        };
      } catch (e) {
        const im = imgEl || await ImgOps.loadHtmlImage(src);
        return ImgOps.renderCardWithSafety(im, p, forceBW, outW, outH, { validateCrop: !!(p && p.quad) });
      }
    });
  }

  async function renderCard(src, imgEl, p, forceBW, outW, outH) {
    const res = await renderCardSafe(src, imgEl, p, forceBW, outW, outH);
    return res.outUrl;
  }

  async function bakeDoc(src, forceBW, enhMode) {
    return enqueue(async () => {
      try {
        const res = await runOnWorker({ type: "bakeDoc", src, forceBW, enhMode });
        return URL.createObjectURL(res.blob);
      } catch (e) {
        return ImgOps.bakeDocBlob(src, forceBW, enhMode);
      }
    });
  }

  async function bakeBw(src) {
    return enqueue(async () => {
      try {
        const res = await runOnWorker({ type: "bakeBw", src });
        return URL.createObjectURL(res.blob);
      } catch (e) {
        return ImgOps.bakeBwBlob(src);
      }
    });
  }

  // Fallback yield helper for sequential main-thread tasks
  const yieldMain = () => new Promise(r => setTimeout(r, 0));

  return {
    autoCard,
    renderCard,
    renderCardSafe,
    bakeDoc,
    bakeBw,
    yieldMain
  };
});
