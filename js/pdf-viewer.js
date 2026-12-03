(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahPdfViewer = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const MAX_CONCURRENT_RENDERS = 2;

  function getPdfJs() {
    const lib = typeof window !== "undefined" ? window.pdfjsLib : globalThis.pdfjsLib;
    if (!lib) throw new Error("PDF.js library not loaded");
    return lib;
  }

  class RenderQueue {
    constructor(limit) {
      this.limit = limit || MAX_CONCURRENT_RENDERS;
      this.running = 0;
      this.q = [];
    }
    enqueue(fn) {
      return new Promise((resolve, reject) => {
        this.q.push({ fn, resolve, reject });
        this.pump();
      });
    }
    pump() {
      while (this.running < this.limit && this.q.length) {
        const job = this.q.shift();
        this.running++;
        Promise.resolve()
          .then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            this.running--;
            this.pump();
          });
      }
    }
  }

  const sharedRenderQueue = new RenderQueue(MAX_CONCURRENT_RENDERS);

  async function openPdfJsDoc(bytes, password) {
    const pdfjs = getPdfJs();
    // Copy slice so PDF.js worker transfer doesn't detach our master Uint8Array in docModel.sources
    const copy = bytes.slice();
    const loadingTask = pdfjs.getDocument({
      data: copy,
      password: password || undefined,
      isEvalSupported: false,
      disableWorker: typeof location !== "undefined" && location.protocol === "file:"
    });
    try {
      const pdfDoc = await loadingTask.promise;
      return pdfDoc;
    } catch (err) {
      const name = (err && err.name) || "";
      const code = err && err.code;
      if (name === "PasswordException") {
        const e = new Error(code === 2 ? "Incorrect PDF password." : "PDF is password-protected.");
        e.code = code === 2 ? "INCORRECT_PASSWORD" : "PASSWORD_REQUIRED";
        throw e;
      }
      const e = new Error((err && err.message) || "Failed to parse PDF document.");
      e.code = "INVALID_PDF";
      throw e;
    }
  }

  async function renderPageToCanvas(pdfJsDoc, pageIdx1Based, canvas, targetScale, totalRotationDeg, cancelRef) {
    return sharedRenderQueue.enqueue(async () => {
      if (cancelRef && cancelRef.cancelled) return null;
      const page = await pdfJsDoc.getPage(pageIdx1Based);
      if (cancelRef && cancelRef.cancelled) return null;
      const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
      const rot = (((page.rotate || 0) + (totalRotationDeg || 0)) % 360 + 360) % 360;
      const vpCss = page.getViewport({ scale: targetScale, rotation: rot });
      const vpRender = page.getViewport({ scale: targetScale * dpr, rotation: rot });

      canvas.width = Math.max(1, Math.floor(vpRender.width));
      canvas.height = Math.max(1, Math.floor(vpRender.height));
      canvas.style.width = Math.floor(vpCss.width) + "px";
      canvas.style.height = Math.floor(vpCss.height) + "px";

      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({ canvasContext: ctx, viewport: vpRender });
      if (cancelRef) cancelRef.task = renderTask;
      try {
        await renderTask.promise;
      } catch (err) {
        if (err && err.name === "RenderingCancelledException") return null;
        throw err;
      }
      return { width: vpCss.width, height: vpCss.height };
    });
  }

  async function renderThumbnailDataUrl(pdfJsDoc, pageIdx1Based, deltaRot, maxThumbW) {
    return sharedRenderQueue.enqueue(async () => {
      const page = await pdfJsDoc.getPage(pageIdx1Based);
      const rot = (((page.rotate || 0) + (deltaRot || 0)) % 360 + 360) % 360;
      const baseVp = page.getViewport({ scale: 1, rotation: rot });
      const sc = (maxThumbW || 140) / Math.max(1, baseVp.width);
      const vp = page.getViewport({ scale: sc, rotation: rot });
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      const ctx = c.getContext("2d", { alpha: false });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const url = c.toDataURL("image/jpeg", 0.78);
      c.width = 0; c.height = 0;
      return url;
    });
  }

  async function extractPageSearchHits(pdfJsDoc, pageIdx1Based, deltaRot, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return { textCount: 0, matches: [] };
    const page = await pdfJsDoc.getPage(pageIdx1Based);
    const rot = (((page.rotate || 0) + (deltaRot || 0)) % 360 + 360) % 360;
    const vp = page.getViewport({ scale: 1, rotation: rot });
    const tc = await page.getTextContent();
    const pdfjs = getPdfJs();

    let totalChars = 0;
    const matches = [];
    for (const item of tc.items) {
      const s = item.str || "";
      totalChars += s.trim().length;
      if (!s) continue;
      const lower = s.toLowerCase();
      let pos = lower.indexOf(q);
      while (pos !== -1) {
        const tx = pdfjs.Util.transform(vp.transform, item.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]) || (item.height || 10);
        const itemW = (item.width || s.length * fontHeight * 0.5);
        const startRatio = pos / Math.max(1, s.length);
        const lenRatio = q.length / Math.max(1, s.length);
        const rx = (tx[4] + itemW * startRatio) / vp.width;
        const ry = (tx[5] - fontHeight * 0.9) / vp.height;
        const rw = Math.max(0.015, (itemW * lenRatio) / vp.width);
        const rh = Math.max(0.012, (fontHeight * 1.15) / vp.height);
        matches.push({
          x: Math.max(0, Math.min(1, rx)),
          y: Math.max(0, Math.min(1, ry)),
          w: Math.min(1, rw),
          h: Math.min(1, rh),
          snippet: s.slice(Math.max(0, pos - 16), Math.min(s.length, pos + q.length + 24))
        });
        pos = lower.indexOf(q, pos + q.length);
      }
    }
    return { textCount: totalChars, matches };
  }

  // Render a PDF page + its overlay annotations to a JPEG/PNG Blob (for compression or PDF->Image export)
  async function renderCompositePageBlob(pdfJsDocMap, pageDesc, dpi, mime, quality, drawAnnotsFn) {
    const scale = (dpi || 150) / 72;
    const c = document.createElement("canvas");
    const odd = ((pageDesc.rotation || 0) % 180 + 180) % 180 !== 0;
    const wPt = odd ? pageDesc.heightPt : pageDesc.widthPt;
    const hPt = odd ? pageDesc.widthPt : pageDesc.heightPt;
    c.width = Math.max(8, Math.round(wPt * scale));
    c.height = Math.max(8, Math.round(hPt * scale));
    const ctx = c.getContext("2d", { alpha: false });
    ctx.fillStyle = pageDesc.isBlank && pageDesc.blankColor ? pageDesc.blankColor : "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);

    if (!pageDesc.isBlank && pdfJsDocMap && pdfJsDocMap[pageDesc.sourceId]) {
      const pdfDoc = pdfJsDocMap[pageDesc.sourceId];
      const page = await pdfDoc.getPage(pageDesc.sourcePageIndex + 1);
      const rot = (((page.rotate || 0) + (pageDesc.rotation || 0)) % 360 + 360) % 360;
      const vp = page.getViewport({ scale, rotation: rot });
      c.width = Math.max(8, Math.round(vp.width));
      c.height = Math.max(8, Math.round(vp.height));
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }

    if (drawAnnotsFn && pageDesc.annotations && pageDesc.annotations.length) {
      await drawAnnotsFn(ctx, c.width, c.height, pageDesc.annotations);
    }

    const blob = await new Promise((resolve, reject) => {
      c.toBlob(b => b ? resolve(b) : reject(new Error("toBlob_failed")), mime || "image/jpeg", quality || 0.85);
    });
    c.width = 0; c.height = 0;
    return blob;
  }

  return {
    RenderQueue,
    openPdfJsDoc,
    renderPageToCanvas,
    renderThumbnailDataUrl,
    extractPageSearchHits,
    renderCompositePageBlob
  };
});
