(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahPdfLoader = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  let loadPromise = null;
  let ocrPromise = null;
  let loadedScripts = new Set();

  function loadScriptOnce(src) {
    if (loadedScripts.has(src)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const existing = Array.from(document.scripts || []).find(s => s.getAttribute("src") === src);
      if (existing && existing.dataset.loaded === "1") {
        loadedScripts.add(src);
        return resolve();
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = () => {
        s.dataset.loaded = "1";
        loadedScripts.add(src);
        resolve();
      };
      s.onerror = () => reject(new Error("Failed to load module: " + src));
      document.head.appendChild(s);
    });
  }

  async function ensurePdfEngines() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      // Download vendor & editor modules in parallel while preserving strict execution order via async=false
      const pLib = loadScriptOnce("./js/vendor/pdf-lib.min.js");
      const pPdfJs = loadScriptOnce("./js/vendor/pdf.min.js").then(() => {
        if (typeof window !== "undefined" && window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
          if (window.location && window.location.protocol !== "file:") {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = "./js/vendor/pdf.worker.min.js";
          }
        }
      });
      await Promise.all([
        pLib,
        pPdfJs,
        loadScriptOnce("./js/pdf-core.js"),
        loadScriptOnce("./js/pdf-viewer.js"),
        loadScriptOnce("./js/pdf-annotations.js"),
        loadScriptOnce("./js/pdf-editor.js")
      ]);
      return {
        PDFLib: window.PDFLib,
        pdfjsLib: window.pdfjsLib,
        Core: window.AdahPdfCore,
        Viewer: window.AdahPdfViewer,
        Annotations: window.AdahPdfAnnot,
        Editor: window.AdahPdfEditor
      };
    })().catch(err => {
      loadPromise = null;
      throw err;
    });
    return loadPromise;
  }

  function hasPdfHeader(u8) {
    if (!u8 || u8.length < 8) return false;
    const lim = Math.min(1024, u8.length - 5);
    for (let i = 0; i <= lim; i++) {
      if (u8[i] === 0x25 && u8[i + 1] === 0x50 && u8[i + 2] === 0x44 && u8[i + 3] === 0x46 && u8[i + 4] === 0x2d) {
        return true; // "%PDF-"
      }
    }
    return false;
  }

  function formatBytes(n) {
    if (!n || n < 1024) return (n || 0) + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }

  function ensureModule(src) {
    return loadScriptOnce(src);
  }

  async function ensureOcrEngine() {
    if (typeof window !== "undefined" && window.Tesseract && typeof window.Tesseract.createWorker === "function") {
      return window.Tesseract;
    }
    if (ocrPromise) return ocrPromise;
    ocrPromise = loadScriptOnce("./js/vendor/ocr/tesseract.min.js").then(() => {
      if (!window.Tesseract || typeof window.Tesseract.createWorker !== "function") {
        throw new Error("Tesseract OCR runtime failed to initialize");
      }
      return window.Tesseract;
    }).catch(err => {
      ocrPromise = null;
      throw err;
    });
    return ocrPromise;
  }

  return {
    ensurePdfEngines,
    ensureOcrEngine,
    ensureModule,
    hasPdfHeader,
    formatBytes
  };
});
