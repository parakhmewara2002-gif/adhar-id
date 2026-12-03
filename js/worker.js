/* Web Worker for off-thread CV, perspective warp, image enhancement, and JPEG Blob encoding */
"use strict";

importScripts("./cv.js", "./image-ops.js");

const CV = self.AdahCV;
const ImgOps = self.AdahImg;

function isAllowedWorkerUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  const s = url.trim();
  if (/^blob:/i.test(s)) return true;
  if (/^data:image\/(png|jpe?g|webp|gif|bmp|avif);base64,/i.test(s)) return true;
  try {
    const parsed = new URL(s, self.location ? self.location.origin : "http://localhost");
    return !!(self.location && parsed.origin === self.location.origin);
  } catch (e) {
    return false;
  }
}

async function decodeUrlToBitmap(url) {
  if (!isAllowedWorkerUrl(url)) {
    throw new Error("disallowed_url_scheme");
  }
  const res = await fetch(url);
  const blob = await res.blob();
  if (blob && blob.type && /svg|html|xml|javascript/i.test(blob.type)) {
    throw new Error("disallowed_mime_type");
  }
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}

self.onmessage = async function (e) {
  const msg = e.data || {};
  const id = msg.id;
  try {
    if (msg.type === "autoCard") {
      const bmp = await decodeUrlToBitmap(msg.src);
      try {
        const info = ImgOps.autoAnalyzeParamsOnly(bmp, msg.enhOpts);
        const safe = ImgOps.renderCanvasWithSafetySync(bmp, info.p, !!msg.forceBW, 1200, 757, {
          validateCrop: !!info.detected,
          autoCorrectGeometry: true,
          targetRatio: 1.585
        });
        if (!safe.canvas) throw new Error(safe.enhMsg || "corrupt_source");
        const blob = await safe.canvas.convertToBlob({ type: "image/jpeg", quality: 0.93 });
        const finalDetected = safe.cropRejected ? false : info.detected;
        self.postMessage({
          id, ok: true, blob, ...info,
          detected: finalDetected, p: safe.p,
          enhStatus: safe.enhStatus, enhMsg: safe.enhMsg, enhReasons: safe.enhReasons,
          cropRejected: safe.cropRejected, cropMsg: safe.cropMsg,
          geoFixes: safe.geoFixes || info.geoFixes || [],
          geoMsg: safe.geoMsg || info.geoMsg || ""
        });
      } finally {
        if (bmp && bmp.close) bmp.close();
      }
    } else if (msg.type === "renderCard") {
      const bmp = await decodeUrlToBitmap(msg.src);
      try {
        const rw = Math.max(160, Math.round(msg.outW || 1200));
        const rh = Math.max(160, Math.round(msg.outH || 757));
        const safe = ImgOps.renderCanvasWithSafetySync(bmp, msg.p, !!msg.forceBW, rw, rh, {
          validateCrop: !!(msg.p && msg.p.quad),
          autoCorrectGeometry: !!msg.autoCorrectGeometry,
          targetRatio: rw / Math.max(16, rh)
        });
        if (!safe.canvas) throw new Error(safe.enhMsg || "corrupt_source");
        const blob = await safe.canvas.convertToBlob({ type: "image/jpeg", quality: 0.94 });
        self.postMessage({
          id, ok: true, blob, p: safe.p,
          enhStatus: safe.enhStatus, enhMsg: safe.enhMsg, enhReasons: safe.enhReasons,
          cropRejected: safe.cropRejected, cropMsg: safe.cropMsg,
          geoFixes: safe.geoFixes || [],
          geoMsg: safe.geoMsg || ""
        });
      } finally {
        if (bmp && bmp.close) bmp.close();
      }
    } else if (msg.type === "bakeDoc") {
      const bmp = await decodeUrlToBitmap(msg.src);
      try {
        let r = null;
        try { r = ImgOps.autoDoc(bmp); } catch (er) { r = null; }
        const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const W = r ? Math.min(1600, r.W) : Math.max(16, Math.round(bmp.width * k));
        const H = r ? Math.min(1600, r.H) : Math.max(16, Math.round(bmp.height * k));
        const baseEnh = (msg.enhMode === "smart" || (!msg.enhMode && !msg.forceBW))
          ? ImgOps.analyzeQualityAndEnhanceParams(bmp, { allowWhiteBg: false }).params
          : { ...ImgOps.ENH_OFF, on: true };
        const p = {
          ...(r ? r.p : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 }),
          enh: { ...baseEnh, on: true, gray: !!msg.forceBW, inkSaver: !!msg.forceBW }
        };
        const safe = ImgOps.renderCanvasWithSafetySync(bmp, p, !!msg.forceBW, W, H, { validateCrop: !!r, autoCorrectGeometry: true });
        if (!safe.canvas) throw new Error(safe.enhMsg || "corrupt_source");
        const blob = await safe.canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
        self.postMessage({ id, ok: true, blob, enhStatus: safe.enhStatus, enhMsg: safe.enhMsg, cropRejected: safe.cropRejected, geoFixes: safe.geoFixes || [], geoMsg: safe.geoMsg || "" });
      } finally {
        if (bmp && bmp.close) bmp.close();
      }
    } else if (msg.type === "bakeBw") {
      const bmp = await decodeUrlToBitmap(msg.src);
      try {
        const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const W = Math.max(16, Math.round(bmp.width * k));
        const H = Math.max(16, Math.round(bmp.height * k));
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(bmp, 0, 0, W, H);
        ImgOps.enhance(ctx, W, H, { ...ImgOps.ENH_OFF, on: false, gray: true, inkSaver: true, auto: true }, true);
        const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
        self.postMessage({ id, ok: true, blob });
      } finally {
        if (bmp && bmp.close) bmp.close();
      }
    } else {
      throw new Error("unknown_task");
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : "worker_failed" });
  }
};
