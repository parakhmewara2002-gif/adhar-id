(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahScanner = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useRef, useEffect, useCallback } = React || {};
  const CV = root.AdahCV;
  const ImgOps = root.AdahImg;
  const PDF = root.AdahPDF;
  const Loader = root.AdahPdfLoader;
  const St = root.AdahState || {};
  const I = St.I || {};

  const OCR_MODELS_KEY = "aadhaarPrint.ocrModels";
  const OCR_LANG_KEY = "aadhaarPrint.ocrLang";

  function loadInstalledOcrModels() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(OCR_MODELS_KEY) : null;
      const parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === "object") ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveInstalledOcrModel(langCode, meta) {
    try {
      const cur = loadInstalledOcrModels();
      cur[langCode] = meta;
      if (typeof localStorage !== "undefined") localStorage.setItem(OCR_MODELS_KEY, JSON.stringify(cur));
      return cur;
    } catch (e) {
      return {};
    }
  }

  const BUNDLED_LANGS = ["hin", "eng"];
  const OCR_ASSET_PATHS = {
    script: "./js/vendor/ocr/tesseract.min.js",
    worker: "./js/vendor/ocr/worker.min.js",
    core: "./js/vendor/ocr/tesseract-core-lstm.wasm.js",
    tessdata: "./js/vendor/ocr/tessdata"
  };

  function hasBundledOcrAssets() {
    if (root.__TEST_DISABLE_BUNDLED_OCR__) return false;
    if (typeof module === "object" && typeof require === "function" && typeof document === "undefined") {
      try {
        const fs = require("fs");
        const path = require("path");
        const base = path.resolve(__dirname, "..");
        return [
          "js/vendor/ocr/tesseract.min.js",
          "js/vendor/ocr/worker.min.js",
          "js/vendor/ocr/tesseract-core-lstm.wasm.js",
          "js/vendor/ocr/tessdata/eng.traineddata.gz",
          "js/vendor/ocr/tessdata/hin.traineddata.gz"
        ].every(rel => fs.existsSync(path.join(base, rel)));
      } catch (e) {
        return false;
      }
    }
    return !!((root.Tesseract && typeof root.Tesseract.createWorker === "function") ||
      (Loader && typeof Loader.ensureOcrEngine === "function"));
  }

  function detectOfflineOcrCapability(lang) {
    const reqLang = ["hin", "eng", "hin+eng"].includes(lang) ? lang : "hin+eng";
    const needed = reqLang === "hin+eng" ? ["hin", "eng"] : [reqLang];
    const hasTextDetector = typeof root.TextDetector === "function";
    const bundledReady = hasBundledOcrAssets();
    const models = loadInstalledOcrModels();
    const bundledPacks = bundledReady ? BUNDLED_LANGS : [];
    const installedPacks = needed.filter(l => bundledPacks.includes(l) || !!models[l]);
    const missingPacks = needed.filter(l => !bundledPacks.includes(l) && !models[l]);
    const hasWasmEngine = bundledReady || !!(root.Tesseract && typeof root.Tesseract.createWorker === "function");
    const ready = (bundledReady && missingPacks.length === 0) || hasTextDetector || (hasWasmEngine && missingPacks.length === 0);
    return {
      lang: reqLang,
      needed,
      hasTextDetector,
      hasWasmEngine,
      bundledReady,
      installedPacks,
      missingPacks,
      ready,
      mode: bundledReady ? "bundled-tesseract" : (hasTextDetector ? "textdetector" : (missingPacks.length ? "model-missing" : "engine-missing")),
      languages: bundledReady ? BUNDLED_LANGS.slice() : (hasTextDetector ? ["System TextDetector (Local OS)"] : installedPacks),
      note: bundledReady
        ? ("Bundled offline Hindi + English LSTM OCR ready (" + reqLang + " · ~8.1 MB local assets — 100% offline, zero internet).")
        : hasTextDetector
          ? ("Local OS TextDetector available offline (Requested: " + reqLang + ").")
          : missingPacks.length
            ? ("Offline OCR Model Missing (" + missingPacks.join(", ") + "). No internet fetch allowed — install local .traineddata/.json pack below or type/edit text directly.")
            : ("Language pack(s) (" + installedPacks.join(", ") + ") cached locally, awaiting local OCR WASM engine.")
    };
  }

  // Shared singleton OCR worker & serialized execution queue (prevents duplicate WASM/model copies in RAM)
  const ocrWorkerState = {
    worker: null,
    langs: "",
    corePath: "",
    langPath: "",
    queue: Promise.resolve(),
    activeProgressCb: null
  };

  async function terminateOfflineOcrWorker() {
    const w = ocrWorkerState.worker;
    ocrWorkerState.worker = null;
    ocrWorkerState.langs = "";
    ocrWorkerState.corePath = "";
    ocrWorkerState.langPath = "";
    ocrWorkerState.activeProgressCb = null;
    if (w && typeof w.terminate === "function") {
      try { await w.terminate(); } catch (e) {}
    }
  }

  function resolveAppUrl(rel) {
    if (typeof root.location !== "undefined" && root.location && root.location.href && root.location.href !== "about:blank") {
      try { return new URL(rel, new URL("./", root.location.href)).href; } catch (e) {}
    }
    return rel;
  }

  async function ensureBundledOcrWorker(langs, opts) {
    const o = opts || {};
    const Tess = o.tesseract || (Loader && typeof Loader.ensureOcrEngine === "function" ? await Loader.ensureOcrEngine() : root.Tesseract);
    if (!Tess || typeof Tess.createWorker !== "function") {
      throw new Error("Offline OCR runtime unavailable");
    }
    const corePath = o.corePath || resolveAppUrl(OCR_ASSET_PATHS.core);
    const langPath = o.langPath || resolveAppUrl(OCR_ASSET_PATHS.tessdata);
    const workerPath = o.workerPath || resolveAppUrl(OCR_ASSET_PATHS.worker);

    if (ocrWorkerState.worker && !o.forceReinit &&
        ocrWorkerState.corePath === corePath && ocrWorkerState.langPath === langPath) {
      if (ocrWorkerState.langs === langs) return ocrWorkerState.worker;
      try {
        await ocrWorkerState.worker.reinitialize(langs, (Tess.OEM && Tess.OEM.LSTM_ONLY != null) ? Tess.OEM.LSTM_ONLY : 1);
        ocrWorkerState.langs = langs;
        return ocrWorkerState.worker;
      } catch (e) {
        await terminateOfflineOcrWorker();
      }
    } else if (ocrWorkerState.worker) {
      await terminateOfflineOcrWorker();
    }

    const oem = (Tess.OEM && Tess.OEM.LSTM_ONLY != null) ? Tess.OEM.LSTM_ONLY : 1;
    let worker = null;
    try {
      worker = await Tess.createWorker(langs, oem, {
        workerBlobURL: false,
        workerPath,
        corePath,
        langPath,
        gzip: true,
        cacheMethod: "none",
        logger: info => {
          if (typeof ocrWorkerState.activeProgressCb === "function" && info && typeof info.progress === "number") {
            ocrWorkerState.activeProgressCb(info);
          }
        },
        errorHandler: err => {
          throw (err instanceof Error ? err : new Error(String(err || "worker_error")));
        }
      });
      ocrWorkerState.worker = worker;
      ocrWorkerState.langs = langs;
      ocrWorkerState.corePath = corePath;
      ocrWorkerState.langPath = langPath;
      return worker;
    } catch (err) {
      if (worker && typeof worker.terminate === "function") {
        try { await worker.terminate(); } catch (e2) {}
      }
      await terminateOfflineOcrWorker();
      throw err;
    }
  }

  function prepareOcrCanvas(source, mode, opts) {
    const o = opts || {};
    const srcW = source.naturalWidth || source.videoWidth || source.width || 0;
    const srcH = source.naturalHeight || source.videoHeight || source.height || 0;
    if (srcW < 4 || srcH < 4) throw new Error("Image too small for OCR");

    const rot = (((Number(o.rotateDeg) || 0) % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    const baseW = swap ? srcH : srcW;
    const baseH = swap ? srcW : srcH;
    const maxDim = Math.max(baseW, baseH);

    // Upscale tiny low-res scans (<750px) cleanly; clamp large camera photos (<=2000px) to cap RAM
    let scale = 1;
    if (maxDim < 750) scale = Math.min(3, 1400 / Math.max(1, maxDim));
    else if (maxDim > (o.maxDim || 2000)) scale = (o.maxDim || 2000) / maxDim;

    const w = Math.max(16, Math.round(baseW * scale));
    const hPx = Math.max(16, Math.round(baseH * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = hPx;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, hPx);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.translate(w / 2, hPx / 2);
    if (rot) ctx.rotate((rot * Math.PI) / 180);
    const drawW = Math.round(srcW * scale);
    const drawH = Math.round(srcH * scale);
    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (ImgOps && typeof ImgOps.enhance === "function") {
      if (mode === "enhanced") {
        ImgOps.enhance(ctx, w, hPx, {
          ...ImgOps.ENH_OFF,
          on: true,
          gray: true,
          contrast: 1.30,
          bright: 10,
          sharp: 2.3,
          auto: true
        }, false);
      } else if (mode === "standard") {
        ImgOps.enhance(ctx, w, hPx, {
          ...ImgOps.ENH_OFF,
          on: true,
          gray: true,
          contrast: 1.12,
          bright: 4,
          sharp: 0.7,
          auto: true
        }, false);
      }
    }
    return c;
  }

  async function runOfflineOcrOnSource(sourceOrCanvas, lang, opts) {
    const cap = detectOfflineOcrCapability(lang);
    const o = opts || {};

    // Check bundled worker or TextDetector availability
    if (!cap.bundledReady && typeof root.TextDetector === "function" && o.useSystemFallback !== false) {
      try {
        const detector = new root.TextDetector();
        const blocks = await detector.detect(sourceOrCanvas);
        const text = (blocks || []).map(b => b && b.rawValue ? b.rawValue.trim() : "").filter(Boolean).join("\n");
        return {
          ok: true,
          status: text ? "EXTRACTED" : "EMPTY",
          lang: cap.lang,
          text,
          confidence: text ? 85 : 0,
          blocksCount: (blocks || []).length,
          engine: "system-textdetector",
          usedRetry: false
        };
      } catch (err) {
        return {
          ok: false,
          status: "BLOCKED",
          lang: cap.lang,
          text: "",
          reason: (err && err.message) || "Local TextDetector failed on this platform."
        };
      }
    }

    const job = ocrWorkerState.queue.then(async () => {
      let srcEl = sourceOrCanvas;
      if (typeof sourceOrCanvas === "string") {
        if (!ImgOps || typeof ImgOps.loadHtmlImage !== "function") {
          throw new Error("Image loader unavailable");
        }
        srcEl = await ImgOps.loadHtmlImage(sourceOrCanvas);
      }

      ocrWorkerState.activeProgressCb = typeof o.onProgress === "function" ? o.onProgress : null;
      let worker = null;
      try {
        worker = await ensureBundledOcrWorker(cap.lang, o);
      } catch (initErr) {
        return {
          ok: false,
          status: "INIT_FAILED",
          lang: cap.lang,
          missingPacks: cap.missingPacks,
          text: "",
          confidence: 0,
          blocksCount: 0,
          engine: "tesseract-lstm-bundled",
          reason: "OCR engine/model initialization failed: " + ((initErr && initErr.message) || "Asset load failed")
        };
      }

      const runPass = async passMode => {
        const workC = prepareOcrCanvas(srcEl, passMode, o);
        try {
          const out = await worker.recognize(workC, {}, { text: true });
          const rawText = (out && out.data && out.data.text) ? String(out.data.text).trim() : "";
          const conf = (out && out.data && typeof out.data.confidence === "number") ? Math.round(out.data.confidence) : 0;
          const linesCnt = rawText ? rawText.split(/\r?\n/).filter(s => s.trim()).length : 0;
          return { text: rawText, confidence: conf, blocksCount: linesCnt };
        } finally {
          workC.width = 0;
          workC.height = 0;
        }
      };

      try {
        const passMode1 = o.enhanceMode === "enhanced" ? "enhanced" : "standard";
        let best = await runPass(passMode1);
        let usedRetry = false;

        // Automatic enhanced retry if blurry/low-contrast yields empty or weak text
        if (!o.skipRetry && passMode1 !== "enhanced" && (!best.text || best.confidence < 42)) {
          const retryRes = await runPass("enhanced");
          if (retryRes.text && (!best.text || retryRes.text.length > best.text.length || retryRes.confidence > best.confidence + 5)) {
            best = retryRes;
            usedRetry = true;
          }
        }

        return {
          ok: true,
          status: best.text ? "EXTRACTED" : "EMPTY",
          lang: cap.lang,
          text: best.text,
          confidence: best.confidence,
          blocksCount: best.blocksCount,
          engine: "tesseract-lstm-bundled",
          usedRetry
        };
      } catch (recErr) {
        await terminateOfflineOcrWorker();
        return {
          ok: false,
          status: "OCR_FAILED",
          lang: cap.lang,
          text: "",
          confidence: 0,
          blocksCount: 0,
          engine: "tesseract-lstm-bundled",
          reason: "Offline OCR recognition failed: " + ((recErr && recErr.message) || "Unexpected error")
        };
      } finally {
        ocrWorkerState.activeProgressCb = null;
      }
    });

    ocrWorkerState.queue = job.catch(() => {});
    return job;
  }

  async function runOfflineOcrOnCanvas(canvas, lang, opts) {
    return runOfflineOcrOnSource(canvas, lang, opts);
  }

  async function buildSearchableScanPdf(pages, onProgress) {
    if (!pages || !pages.length) throw new Error("No scanned pages to export.");
    const hasText = pages.some(p => p && String(p.ocrText || "").trim().length > 0);

    // If PDFLib is needed for invisible searchable text layer, ensure engine lazily
    if (hasText && Loader && typeof Loader.ensurePdfEngines === "function" && !root.PDFLib) {
      await Loader.ensurePdfEngines();
    }

    const rendered = [];
    for (let i = 0; i < pages.length; i++) {
      if (onProgress) onProgress(i + 1, pages.length);
      const pg = pages[i];
      const im = await ImgOps.loadHtmlImage(pg.processedSrc || pg.origSrc);
      const maxDim = 1800;
      const sc = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
      const w = Math.max(16, Math.round(im.naturalWidth * sc));
      const hPx = Math.max(16, Math.round(im.naturalHeight * sc));
      const c = document.createElement("canvas");
      c.width = w; c.height = hPx;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, hPx);
      ctx.drawImage(im, 0, 0, w, hPx);
      const blob = await ImgOps.canvasToBlob(c, "image/jpeg", 0.90);
      const jpegBytes = new Uint8Array(await blob.arrayBuffer());
      rendered.push({ width: w, height: hPx, jpegBytes, ocrText: String(pg.ocrText || "").trim() });
    }

    if (!hasText || !root.PDFLib) {
      return PDF.buildPdfFromJpegs(rendered.map(r => ({ width: r.width, height: r.height, jpegBytes: r.jpegBytes })));
    }

    const PDFLib = root.PDFLib;
    const outDoc = await PDFLib.PDFDocument.create();
    const font = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);

    for (let i = 0; i < rendered.length; i++) {
      const r = rendered[i];
      const emb = await outDoc.embedJpg(r.jpegBytes);
      // Fit onto standard A4 width while preserving aspect ratio
      const pgW = 595.28;
      const pgH = pgW * (r.height / Math.max(1, r.width));
      const page = outDoc.addPage([pgW, pgH]);

      if (r.ocrText) {
        const safeText = r.ocrText.replace(/[^\x20-\x7e\n\r]/g, " ");
        const lines = safeText.split(/\r?\n/).filter(Boolean).slice(0, 120);
        let yCursor = pgH - 28;
        for (const line of lines) {
          page.drawText(line.slice(0, 180), {
            x: 24,
            y: Math.max(16, yCursor),
            size: 10,
            font,
            color: PDFLib.rgb(1, 1, 1),
            opacity: 0.01
          });
          yCursor -= 14;
          if (yCursor < 18) break;
        }
      }

      page.drawImage(emb, { x: 0, y: 0, width: pgW, height: pgH });
    }

    return outDoc.save({ useObjectStreams: true });
  }

  function ScannerStudio({ onSendToAadhaar, onSendToPhoto, onSendTextToStudio }) {
    const [pages, setPages] = useState([]);
    const [selIdx, setSelIdx] = useState(0);
    const [filterMode, setFilterMode] = useState("doc-clean");
    const [busyMsg, setBusyMsg] = useState("");
    const [errMsg, setErrMsg] = useState("");
    const [camActive, setCamActive] = useState(false);
    const [ocrLang, setOcrLang] = useState(() => {
      try {
        const saved = typeof localStorage !== "undefined" ? localStorage.getItem(OCR_LANG_KEY) : null;
        return ["hin", "eng", "hin+eng"].includes(saved) ? saved : "hin+eng";
      } catch (e) { return "hin+eng"; }
    });
    const [ocrStatus, setOcrStatus] = useState(() => detectOfflineOcrCapability("hin+eng"));
    const [localDict, setLocalDict] = useState(null);
    const [searchQ, setSearchQ] = useState("");

    const fileInp = useRef(null);
    const camInp = useRef(null);
    const dictInp = useRef(null);
    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const blobsRef = useRef(new Set());

    useEffect(() => {
      setOcrStatus(detectOfflineOcrCapability(ocrLang));
      try { if (typeof localStorage !== "undefined") localStorage.setItem(OCR_LANG_KEY, ocrLang); } catch (e) {}
    }, [ocrLang]);

    useEffect(() => {
      const active = new Set();
      pages.forEach(p => {
        if (p.origSrc && p.origSrc.startsWith("blob:")) { active.add(p.origSrc); blobsRef.current.add(p.origSrc); }
        if (p.processedSrc && p.processedSrc.startsWith("blob:")) { active.add(p.processedSrc); blobsRef.current.add(p.processedSrc); }
      });
      blobsRef.current.forEach(u => {
        if (!active.has(u)) {
          try { URL.revokeObjectURL(u); } catch (e) {}
          blobsRef.current.delete(u);
        }
      });
    }, [pages]);

    useEffect(() => () => {
      if (streamRef.current) {
        try { streamRef.current.getTracks().forEach(t => t.stop()); } catch (e) {}
      }
      blobsRef.current.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    }, []);

    const processPageWithMode = useCallback(async (origSrc, mode, quadOverride) => {
      const im = await ImgOps.loadHtmlImage(origSrc);
      const det = (!quadOverride && CV) ? ImgOps.autoDoc(im) : null;
      const p = quadOverride
        ? { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: quadOverride }
        : (det ? det.p : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 });
      const enhMap = {
        original: { ...ImgOps.ENH_OFF, on: false },
        "doc-clean": { ...ImgOps.ENH_OFF, on: true, sharp: 2.0, contrast: 1.22, bright: 6, whiteBgClean: true },
        grayscale: { ...ImgOps.ENH_OFF, on: true, sharp: 1.8, contrast: 1.24, bright: 4, gray: true },
        bw: { ...ImgOps.ENH_OFF, on: true, sharp: 2.0, contrast: 1.32, bright: 10, gray: true, inkSaver: true }
      };
      const enh = enhMap[mode] || enhMap["doc-clean"];
      const w = det ? Math.min(1600, det.W) : Math.min(1600, im.naturalWidth);
      const hPx = det ? Math.min(1600, det.H) : Math.min(1600, im.naturalHeight);
      const c = document.createElement("canvas");
      c.width = Math.max(16, Math.round(w));
      c.height = Math.max(16, Math.round(hPx));
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ImgOps.drawCard(ctx, im, c.width, c.height, { ...p, enh }, false, mode === "bw");
      const blob = await ImgOps.canvasToBlob(c, "image/jpeg", 0.92);
      return { processedSrc: URL.createObjectURL(blob), quad: p.quad || null, detected: !!(det || quadOverride) };
    }, []);

    const importScanFiles = async fileList => {
      const files = Array.from(fileList || []).filter(ImgOps.isImg).slice(0, 30);
      if (!files.length) {
        if (fileList && fileList.length) setErrMsg("Only raster photos (JPG/PNG/WebP) supported. SVG rejected.");
        return;
      }
      setErrMsg("");
      setBusyMsg("Scanning & enhancing " + files.length + " page(s)...");
      try {
        const added = [];
        for (const f of files) {
          const dec = await ImgOps.decodeImageFile(f);
          if (!dec.ok) continue;
          const proc = await processPageWithMode(dec.src, filterMode, null);
          added.push({
            id: "sc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
            name: f.name || "scan.jpg",
            origSrc: dec.src,
            processedSrc: proc.processedSrc,
            mode: filterMode,
            detected: proc.detected,
            quad: proc.quad,
            ocrText: "",
            ocrNote: ""
          });
        }
        if (added.length) {
          setPages(prev => prev.concat(added));
          setSelIdx(pages.length);
        }
      } catch (e) {
        setErrMsg((e && e.message) || "Scan import failed");
      } finally {
        setBusyMsg("");
      }
    };

    const startLiveCamera = async () => {
      setErrMsg("");
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrMsg("Live camera API unavailable in this browser — use Camera File button instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        streamRef.current = stream;
        setCamActive(true);
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        }, 40);
      } catch (e) {
        setErrMsg("Camera access blocked or no camera hardware detected (" + ((e && e.message) || "denied") + ").");
      }
    };

    const captureLiveFrame = async () => {
      const v = videoRef.current;
      if (!v || !v.videoWidth) return;
      const c = document.createElement("canvas");
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      const blob = await ImgOps.canvasToBlob(c, "image/jpeg", 0.93);
      const src = URL.createObjectURL(blob);
      const proc = await processPageWithMode(src, filterMode, null);
      setPages(prev => prev.concat([{
        id: "sc_" + Date.now().toString(36),
        name: "camera-" + (prev.length + 1) + ".jpg",
        origSrc: src,
        processedSrc: proc.processedSrc,
        mode: filterMode,
        detected: proc.detected,
        quad: proc.quad,
        ocrText: "",
        ocrNote: ""
      }]));
      setSelIdx(pages.length);
      stopLiveCamera();
    };

    const stopLiveCamera = () => {
      if (streamRef.current) {
        try { streamRef.current.getTracks().forEach(t => t.stop()); } catch (e) {}
        streamRef.current = null;
      }
      setCamActive(false);
    };

    const reprocessSelected = async nextMode => {
      setFilterMode(nextMode);
      const pg = pages[selIdx];
      if (!pg) return;
      setBusyMsg("Applying " + nextMode + " filter...");
      try {
        const proc = await processPageWithMode(pg.origSrc, nextMode, pg.quad);
        setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, mode: nextMode, processedSrc: proc.processedSrc } : x));
      } finally {
        setBusyMsg("");
      }
    };

    const runOcrOnSelected = async (retryEnhanced) => {
      const pg = pages[selIdx];
      if (!pg) return;
      setErrMsg("");
      setBusyMsg("Running bundled offline OCR (" + ocrLang + ")...");
      try {
        const res = await runOfflineOcrOnSource(pg.processedSrc || pg.origSrc, ocrLang, {
          enhanceMode: retryEnhanced ? "enhanced" : "standard",
          skipRetry: !!retryEnhanced,
          onProgress: info => {
            if (info && info.status) {
              const pct = typeof info.progress === "number" ? (" " + Math.round(info.progress * 100) + "%") : "";
              setBusyMsg("OCR: " + info.status + pct);
            }
          }
        });
        setOcrStatus(detectOfflineOcrCapability(ocrLang));
        if (res.ok) {
          setPages(prev => prev.map((x, idx) => idx === selIdx ? {
            ...x,
            ocrText: res.text || x.ocrText,
            ocrNote: res.text
              ? ("Recognized " + res.blocksCount + " line(s) offline (" + ocrLang + (res.confidence ? (", ~" + res.confidence + "% conf") : "") + (res.usedRetry ? ", auto-enhanced" : "") + ").")
              : "No text detected on this image — try Retry Enhanced OCR or edit manually."
          } : x));
        } else {
          setErrMsg(res.reason || "Offline OCR failed.");
          setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, ocrNote: res.reason } : x));
        }
      } finally {
        setBusyMsg("");
      }
    };

    const handleLoadLocalOcrPack = async file => {
      if (!file) return;
      const nm = String(file.name || "").toLowerCase();
      if (nm.endsWith(".traineddata") || nm.endsWith(".bin") || nm.endsWith(".gz")) {
        const inferred = nm.includes("hin") ? "hin" : nm.includes("eng") ? "eng" : (ocrLang === "hin" ? "hin" : "eng");
        try {
          const buf = await file.arrayBuffer();
          saveInstalledOcrModel(inferred, { name: file.name, sizeBytes: buf.byteLength, installedAt: new Date().toISOString() });
          if (typeof indexedDB !== "undefined") {
            const req = indexedDB.open("aadhaar_studio_ocr", 1);
            req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("models")) req.result.createObjectStore("models"); };
            req.onsuccess = () => {
              try {
                const tx = req.result.transaction("models", "readwrite");
                tx.objectStore("models").put(buf, inferred);
              } catch (e) {}
            };
          }
          setOcrStatus(detectOfflineOcrCapability(ocrLang));
          setBusyMsg("Saved offline model '" + file.name + "' (" + inferred + ") to browser storage.");
        } catch (e) {
          setErrMsg("Could not read local model file.");
        }
        return;
      }
      try {
        if (file.size > 8 * 1024 * 1024) {
          setErrMsg("Dictionary JSON exceeds 8 MB limit.");
          return;
        }
        const txt = await file.text();
        const rawParsed = JSON.parse(txt);
        const data = St.sanitizeJsonValue ? St.sanitizeJsonValue(rawParsed) : rawParsed;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          setErrMsg("Invalid JSON dictionary format.");
          return;
        }
        setLocalDict({ name: String(file.name || "dict.json").slice(0, 80), keys: Object.keys(data).length });
        if (data.hin || data.eng) {
          if (data.hin) saveInstalledOcrModel("hin", { name: file.name + "#hin", sizeBytes: txt.length, installedAt: new Date().toISOString() });
          if (data.eng) saveInstalledOcrModel("eng", { name: file.name + "#eng", sizeBytes: txt.length, installedAt: new Date().toISOString() });
          setOcrStatus(detectOfflineOcrCapability(ocrLang));
        }
      } catch (e) {
        setErrMsg("Select a valid .traineddata model or .json dictionary file.");
      }
    };

    const exportScannedPdf = async () => {
      if (!pages.length) return;
      setBusyMsg("Generating searchable PDF...");
      setErrMsg("");
      try {
        const bytes = await buildSearchableScanPdf(pages, (cur, tot) => setBusyMsg("Packaging PDF " + cur + "/" + tot + "..."));
        PDF.downloadPdfBytes(bytes, "scanned-document-" + new Date().toISOString().slice(0, 10) + ".pdf");
      } catch (e) {
        setErrMsg((e && e.message) || "PDF generation failed");
      } finally {
        setBusyMsg("");
      }
    };

    const activePg = pages[selIdx] || null;
    const filteredMatches = searchQ.trim()
      ? pages.map((p, idx) => ({ idx, match: String(p.ocrText || "").toLowerCase().includes(searchQ.trim().toLowerCase()) })).filter(x => x.match)
      : [];

    return h("div", { className: "studio-shell" },
      h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, ref: fileInp, onChange: e => { importScanFiles(e.target.files); e.target.value = ""; } }),
      h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, ref: camInp, onChange: e => { importScanFiles(e.target.files); e.target.value = ""; } }),
      h("input", { type: "file", accept: ".traineddata,.json,.bin,.gz,application/json", hidden: true, ref: dictInp, onChange: e => { handleLoadLocalOcrPack(e.target.files[0]); e.target.value = ""; } }),

      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "Document Scanner & Offline OCR"),
          h("small", null, pages.length ? pages.length + " scanned page(s) · 100% On-Device" : "Auto-edge crop, perspective enhance & searchable PDF")
        ),
        h("div", { className: "btns" },
          h("button", { className: pages.length ? "" : "p", onClick: () => fileInp.current && fileInp.current.click() }, I.image || null, "Import Pages"),
          h("button", { onClick: () => camInp.current && camInp.current.click() }, I.camera || null, "Camera Shot"),
          h("button", { onClick: camActive ? stopLiveCamera : startLiveCamera }, I.scan || null, camActive ? "Stop Cam" : "Live Cam"),
          h("button", { className: "p", onClick: exportScannedPdf, disabled: !pages.length }, I.pdf || null, "Save Searchable PDF")
        )
      ),

      errMsg && h("div", { className: "alert-bar", role: "alert" }, h("span", null, I.warn || "!", " ", errMsg), h("button", { className: "sm", onClick: () => setErrMsg("") }, "OK")),
      busyMsg && h("div", { className: "busy-bar", role: "status" }, busyMsg),

      camActive && h("div", { className: "studio-panel" },
        h("video", { ref: videoRef, playsInline: true, muted: true, style: { width: "100%", maxHeight: 340, borderRadius: 10, background: "#000" } }),
        h("div", { className: "btns" },
          h("button", { className: "p", onClick: captureLiveFrame }, I.camera || null, "Capture Document"),
          h("button", { className: "danger", onClick: stopLiveCamera }, "Close Camera")
        )
      ),

      h("div", { className: "studio-panel" },
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 } },
          h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
            h("strong", null, "Offline OCR Engine Status:"),
            h("span", { className: "studio-badge " + (ocrStatus.bundledReady || ocrStatus.hasTextDetector ? "ok" : (ocrStatus.missingPacks && ocrStatus.missingPacks.length ? "blocked" : "warn")) },
              ocrStatus.bundledReady
                ? ("Bundled Offline Ready (" + ocrStatus.languages.join(", ") + ")")
                : ocrStatus.hasTextDetector
                  ? "Local TextDetector Ready"
                  : (ocrStatus.missingPacks && ocrStatus.missingPacks.length
                      ? ("Model Missing (" + ocrStatus.missingPacks.join(", ") + ")")
                      : "Models Cached · Awaiting WASM Runtime")
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Language:"),
              h("select", { "aria-label": "OCR Language", value: ocrLang, onChange: e => setOcrLang(e.target.value) },
                h("option", { value: "hin+eng" }, "Hindi + English (हिन्दी + Eng)"),
                h("option", { value: "hin" }, "Hindi (हिन्दी)"),
                h("option", { value: "eng" }, "English")
              )
            ),
            localDict && h("span", { className: "studio-badge ok" }, "Local Map: " + localDict.name)
          ),
          h("button", { className: "sm", onClick: () => dictInp.current && dictInp.current.click() }, "Install Offline Model (.traineddata / JSON)")
        ),
        h("span", { className: "note" }, ocrStatus.note)
      ),

      pages.length === 0 ? h("div", { className: "onboard" },
        h("div", { className: "onboard-head" },
          h("h2", null, "Document Scanner Ready"),
          h("span", { className: "brand-badge" }, "CV Boundary + Enhance")
        ),
        h("p", { className: "note", style: { margin: 0 } }, "Import document photos or receipts to automatically detect edges, straighten perspective, apply ink-saving cleanup, attach selectable text, and build a PDF offline.")
      ) : h("div", { className: "scanner-grid" },
        h("div", { className: "studio-panel" },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
            h("strong", null, "Scanned Pages (" + pages.length + ")"),
            h("input", {
              type: "text", placeholder: "Search text...", value: searchQ,
              "aria-label": "Search scanned text",
              style: { maxWidth: 140 },
              onChange: e => setSearchQ(e.target.value)
            })
          ),
          searchQ.trim() && h("span", { className: "note" }, filteredMatches.length + " page(s) match '" + searchQ + "'"),
          pages.map((p, idx) => h("div", {
            key: p.id,
            className: "scan-page-card" + (idx === selIdx ? " active" : ""),
            onClick: () => setSelIdx(idx)
          },
            h("img", { src: p.processedSrc || p.origSrc, alt: "Scan " + (idx + 1) }),
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", { style: { fontWeight: 700, fontSize: 13 } }, "Page " + (idx + 1) + (p.detected ? " · Cropped" : "")),
              h("div", { className: "note" }, p.mode + (p.ocrText ? " · Has Text" : "")),
              h("div", { className: "btns", style: { marginTop: 4 } },
                h("button", { className: "sm", disabled: idx === 0, onClick: e => { e.stopPropagation(); setPages(arr => { const cp = arr.slice(); [cp[idx - 1], cp[idx]] = [cp[idx], cp[idx - 1]]; return cp; }); setSelIdx(idx - 1); } }, "↑"),
                h("button", { className: "sm", disabled: idx === pages.length - 1, onClick: e => { e.stopPropagation(); setPages(arr => { const cp = arr.slice(); [cp[idx + 1], cp[idx]] = [cp[idx], cp[idx + 1]]; return cp; }); setSelIdx(idx + 1); } }, "↓"),
                h("button", { className: "sm danger", onClick: e => { e.stopPropagation(); setPages(arr => arr.filter((_, j) => j !== idx)); setSelIdx(s => Math.max(0, Math.min(s, pages.length - 2))); } }, "✕")
              )
            )
          ))
        ),

        activePg && h("div", { className: "studio-panel" },
          h("div", { className: "ctrl", style: { borderTop: "none", paddingTop: 0 } },
            h("strong", null, "Page " + (selIdx + 1) + " Enhance:"),
            [
              ["original", "Original"],
              ["doc-clean", "Doc Clean"],
              ["grayscale", "Grayscale"],
              ["bw", "B&W High-Contrast"]
            ].map(([id, lbl]) => h("button", {
              key: id,
              className: "sm " + (activePg.mode === id ? "p" : ""),
              onClick: () => reprocessSelected(id)
            }, lbl)),
            h("button", { className: "sm p", onClick: () => runOcrOnSelected(false) }, I.scan || null, "Run Offline OCR"),
            h("button", { className: "sm", onClick: () => runOcrOnSelected(true) }, I.refresh || null, "Retry Enhanced OCR")
          ),
          h("div", { style: { textAlign: "center", background: "var(--surface2)", borderRadius: 10, padding: 8, border: "1px solid var(--line)" } },
            h("img", { src: activePg.processedSrc || activePg.origSrc, alt: "Selected scan preview", style: { maxWidth: "100%", maxHeight: 420, objectFit: "contain", borderRadius: 6 } })
          ),
          activePg.ocrNote && h("div", { className: "note", role: "status", style: { fontWeight: 600 } }, activePg.ocrNote),
          h("div", { className: "ctrl", style: { flexDirection: "column", alignItems: "stretch" } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 } },
              h("strong", { style: { fontSize: 12.5 } }, "Selectable PDF & Print Text Layer (Hindi / English):"),
              activePg.ocrText && h("div", { className: "btns" },
                typeof onSendTextToStudio === "function" && h("button", {
                  className: "sm p",
                  onClick: () => { onSendTextToStudio(activePg.ocrText, "a"); setBusyMsg("Inserted OCR text into Aadhaar Print text box (original doc kept untouched)."); }
                }, "→ Aadhaar Text Box"),
                typeof onSendTextToStudio === "function" && h("button", {
                  className: "sm p",
                  onClick: () => { onSendTextToStudio(activePg.ocrText, "n"); setBusyMsg("Inserted OCR text into Normal Print text box (original doc kept untouched)."); }
                }, "→ Normal Text Box"),
                h("button", {
                  className: "sm",
                  onClick: () => { try { navigator.clipboard && navigator.clipboard.writeText(activePg.ocrText).catch(() => {}); } catch (e) {} }
                }, "Copy Text")
              )
            ),
            h("textarea", {
              rows: 4,
              value: activePg.ocrText || "",
              placeholder: "Extracted offline OCR text appears here (or type/paste text to embed into a searchable PDF)...",
              onChange: e => {
                const val = e.target.value;
                setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, ocrText: val } : x));
              }
            })
          )
        )
      )
    );
  }

  return {
    OCR_ASSET_PATHS,
    loadInstalledOcrModels,
    saveInstalledOcrModel,
    detectOfflineOcrCapability,
    prepareOcrCanvas,
    runOfflineOcrOnSource,
    runOfflineOcrOnCanvas,
    terminateOfflineOcrWorker,
    buildSearchableScanPdf,
    ScannerStudio
  };
});
