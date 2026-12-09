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
    ocrWorkerState.lastError = "";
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
          ocrWorkerState.lastError = (err && err.message) ? err.message : String(err || "worker_error");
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

  function cleanOcrText(raw) {
    if (!raw) return "";
    return String(raw)
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map(line => line.replace(/[ \t]{2,}/g, " ").trim())
      .filter(line => line && !/^[\|\-\_\~\.\,\;\'\`]{1,3}$/.test(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractSmartFields(rawText) {
    const cleanText = cleanOcrText(rawText);
    if (!cleanText) {
      return { docType: "Document", cleanText: "", items: [] };
    }
    const items = [];
    const seen = new Set();
    const pushField = (label, value) => {
      const v = String(value || "").trim();
      if (!v) return;
      const k = label + ":" + v;
      if (!seen.has(k)) {
        seen.add(k);
        items.push({ label, value: v });
      }
    };

    const lower = cleanText.toLowerCase();
    // 1. Aadhaar 12-digit number (ignore VID 16-digit)
    const aadhaarM = cleanText.match(/(?<!\d[ -]?)(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?![ -]?\d)/);
    if (aadhaarM) {
      pushField("Aadhaar No.", aadhaarM[1] + " " + aadhaarM[2] + " " + aadhaarM[3]);
    }

    // 2. PAN Number (ABCDE1234F)
    const panM = cleanText.match(/\b([A-Z]{5}\d{4}[A-Z])\b/);
    if (panM) pushField("PAN No.", panM[1]);

    // 3. Date of Birth / Date
    const dobM = cleanText.match(/\b(\d{2}[\/\-]\d{2}[\/\-](?:19|20)\d{2})\b/);
    if (dobM) pushField("DOB / Date", dobM[1]);
    else {
      const yobM = cleanText.match(/(?:Year of Birth|YOB|जन्म\s*वर्ष)[:\s]*((?:19|20)\d{2})/i);
      if (yobM) pushField("Birth Year", yobM[1]);
    }

    // 4. Mobile Number (10 digits starting 6-9)
    const cleanNoAadhaar = aadhaarM ? cleanText.replace(aadhaarM[0], " ") : cleanText;
    const phoneM = cleanNoAadhaar.match(/(?:\+91[\s-]?)?([6-9]\d{9})\b/);
    if (phoneM) pushField("Mobile", phoneM[1]);

    // 5. PIN Code (6 digits not inside phone/aadhaar)
    const cleanNoNums = phoneM ? cleanNoAadhaar.replace(phoneM[0], " ") : cleanNoAadhaar;
    const pinM = cleanNoNums.match(/(?<!\d)([1-9]\d{5})(?!\d)/);
    if (pinM) pushField("PIN Code", pinM[1]);

    // 6. Gender
    if (/\bfemale\b|महिला/i.test(cleanText)) pushField("Gender", "Female");
    else if (/\bmale\b|पुरुष/i.test(cleanText)) pushField("Gender", "Male");

    // 7. Total / Amount for receipts/invoices
    const amtM = cleanText.match(/(?:Total|Amount|Rs\.?|INR|₹)[:\s]*(\d[\d,]*(?:\.\d{1,2})?)/i);
    if (amtM && (lower.includes("invoice") || lower.includes("receipt") || lower.includes("total") || lower.includes("bill"))) {
      pushField("Amount", "Rs " + amtM[1]);
    }

    let docType = "Document";
    if (aadhaarM || /aadhaar|uidai|आधार|government of india/i.test(lower)) docType = "Aadhaar Card";
    else if (panM || /income tax department|permanent account/i.test(lower)) docType = "PAN Card";
    else if (/election commission|voter|epic/i.test(lower)) docType = "Voter ID";
    else if (/driving licence|driving license/i.test(lower)) docType = "Driving License";
    else if (/invoice|receipt|tax|gst|total/i.test(lower)) docType = "Receipt / Invoice";

    return { docType, cleanText, items };
  }

  function scoreOcrResult(rawText, confidence) {
    const clean = cleanOcrText(rawText);
    if (!clean) return { clean: "", readableCount: 0, readableRatio: 0, score: 0, blocksCount: 0 };
    const nonSpace = clean.replace(/\s+/g, "");
    const readableMatches = nonSpace.match(/[A-Za-z0-9\u0900-\u097F]/g) || [];
    const readableCount = readableMatches.length;
    const readableRatio = readableCount / Math.max(1, nonSpace.length);
    const blocksCount = clean.split(/\r?\n/).filter(s => s.trim()).length;
    const confNorm = Math.max(0, Math.min(100, confidence || 0));
    const score = readableRatio * confNorm + Math.min(35, readableCount * 0.45);
    return { clean, readableCount, readableRatio, score, blocksCount };
  }

  /**
   * High-pass projection-profile deskew detector for borderless text blocks, forms & shadowed scans.
   * Returns straightening rotation in [-24..+24] deg (negative when clockwise tilt is detected).
   */
  function estimateTextLineTilt(rgba, w, h) {
    if (!rgba || w < 40 || h < 40 || rgba.length < w * h * 4) return { straightenDeg: 0, ratio: 1 };
    const n = w * h;
    const g = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    const rMean = 6;
    const pts = [];
    const x0 = Math.max(rMean, Math.round(w * 0.04));
    const x1 = Math.min(w - 1 - rMean, Math.round(w * 0.96));
    const y0 = Math.max(rMean, Math.round(h * 0.04));
    const y1 = Math.min(h - 1 - rMean, Math.round(h * 0.96));
    const cx = w * 0.5, cy = h * 0.5;
    for (let y = y0; y <= y1; y += 2) {
      const row = y * w;
      for (let x = x0; x <= x1; x += 2) {
        const idx = row + x;
        const l0 = g[idx];
        // Local 4-direction paper background estimate unaffected by diagonal shadow gradients
        const bgMax = Math.max(
          g[idx - rMean], g[idx + rMean],
          g[(y - rMean) * w + x], g[(y + rMean) * w + x]
        );
        if (bgMax - l0 > 22) {
          pts.push(x - cx, y - cy);
        }
      }
    }
    const ptCount = pts.length >> 1;
    if (ptCount < 45) return { straightenDeg: 0, ratio: 1 };
    // Stride if very dense to keep runtime < 2ms
    const stride = ptCount > 1800 ? Math.ceil(ptCount / 1800) * 2 : 2;
    const scoreAngle = deg => {
      const rad = deg * Math.PI / 180;
      const s = Math.sin(rad), c = Math.cos(rad);
      const bins = new Int32Array(260);
      const half = 130;
      for (let i = 0; i < pts.length; i += stride) {
        const ry = Math.round((pts[i] * s + pts[i + 1] * c) * 0.5) + half;
        if (ry >= 0 && ry < 260) bins[ry]++;
      }
      let e = 0;
      for (let b = 0; b < 260; b++) { const v = bins[b]; if (v) e += v * v; }
      return e;
    };
    const zeroE = Math.max(1, scoreAngle(0));
    let bestDeg = 0, bestE = zeroE;
    for (let d = -24; d <= 24; d += 2) {
      if (d === 0) continue;
      const e = scoreAngle(d);
      if (e > bestE) { bestE = e; bestDeg = d; }
    }
    if (bestDeg !== 0) {
      const centerD = bestDeg;
      for (let d = centerD - 1.5; d <= centerD + 1.5; d += 0.5) {
        if (Math.abs(d) < 1.5) continue;
        const e = scoreAngle(d);
        if (e > bestE) { bestE = e; bestDeg = d; }
      }
    }
    const ratio = bestE / zeroE;
    if (Math.abs(bestDeg) >= 2.0 && ratio >= 1.14) {
      return { straightenDeg: Number(bestDeg.toFixed(1)), ratio: Number(ratio.toFixed(2)) };
    }
    return { straightenDeg: 0, ratio: Number(ratio.toFixed(2)) };
  }

  function detectUnevenLighting(source) {
    if (!source || typeof document === "undefined") return false;
    try {
      const sw = source.naturalWidth || source.videoWidth || source.width || 0;
      const sh = source.naturalHeight || source.videoHeight || source.height || 0;
      if (sw < 16 || sh < 16) return false;
      const k = Math.min(1, 160 / Math.max(sw, sh));
      const w = Math.max(16, Math.round(sw * k)), hPx = Math.max(16, Math.round(sh * k));
      const c = document.createElement("canvas");
      c.width = w; c.height = hPx;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(source, 0, 0, w, hPx);
      const d = ctx.getImageData(0, 0, w, hPx).data;
      c.width = 0; c.height = 0;
      const bgs = [];
      for (let gy = 0; gy < 3; gy++) {
        for (let gx = 0; gx < 3; gx++) {
          const x0 = Math.floor((gx * w) / 3), x1 = Math.floor(((gx + 1) * w) / 3);
          const y0 = Math.floor((gy * hPx) / 3), y1 = Math.floor(((gy + 1) * hPx) / 3);
          const vals = [];
          for (let y = y0; y < y1; y += 2) {
            for (let x = x0; x < x1; x += 2) {
              const i = (y * w + x) * 4;
              vals.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
            }
          }
          if (vals.length) {
            vals.sort((a, b) => a - b);
            bgs.push(vals[Math.floor(vals.length * 0.85)]);
          }
        }
      }
      if (!bgs.length) return false;
      const minBg = Math.min.apply(null, bgs);
      const maxBg = Math.max.apply(null, bgs);
      return (maxBg - minBg) > 30 || minBg < 170;
    } catch (e) {
      return false;
    }
  }

  function prepareOcrCanvas(source, mode, opts) {
    const o = opts || {};
    const srcW = source.naturalWidth || source.videoWidth || source.width || 0;
    const srcH = source.naturalHeight || source.videoHeight || source.height || 0;
    if (srcW < 4 || srcH < 4) throw new Error("Image too small for OCR");

    let baseRot = (((Number(o.rotateDeg) || 0) % 360) + 360) % 360;
    let deskewDeg = 0;

    // Auto-deskew slightly tilted documents/photos using both Sobel border orientation & text-line projection variance
    if (o.autoDeskew !== false && typeof document !== "undefined") {
      try {
        const swapPre = baseRot === 90 || baseRot === 270;
        const bw = swapPre ? srcH : srcW, bh = swapPre ? srcW : srcH;
        const pk = Math.min(1, 260 / Math.max(1, bw, bh));
        const pw = Math.max(32, Math.round(bw * pk));
        const ph = Math.max(32, Math.round(bh * pk));
        const pc = document.createElement("canvas");
        pc.width = pw; pc.height = ph;
        const pctx = pc.getContext("2d", { willReadFrequently: true });
        pctx.fillStyle = "#ffffff";
        pctx.fillRect(0, 0, pw, ph);
        pctx.save();
        pctx.translate(pw / 2, ph / 2);
        if (baseRot) pctx.rotate((baseRot * Math.PI) / 180);
        pctx.drawImage(source, -Math.round(srcW * pk) / 2, -Math.round(srcH * pk) / 2, Math.round(srcW * pk), Math.round(srcH * pk));
        pctx.restore();
        const pRgba = pctx.getImageData(0, 0, pw, ph).data;
        pc.width = 0; pc.height = 0;

        const txtTilt = estimateTextLineTilt(pRgba, pw, ph);
        if (txtTilt && Math.abs(txtTilt.straightenDeg) >= 2.0) {
          deskewDeg = txtTilt.straightenDeg;
        } else if (CV && typeof CV.estimateTiltAngle === "function") {
          const t = CV.estimateTiltAngle(pRgba, pw, ph);
          if (t && t.confidence >= 0.40 && Math.abs(t.straightenDeg) >= 1.5 && Math.abs(t.straightenDeg) <= 28) {
            deskewDeg = t.straightenDeg;
          }
        }
      } catch (e) {}
    }

    const totalRot = baseRot + deskewDeg;
    const swap = baseRot === 90 || baseRot === 270;
    const baseW = swap ? srcH : srcW;
    const baseH = swap ? srcW : srcH;
    const maxDim = Math.max(baseW, baseH);

    // Upscale tiny low-res scans (<750px) cleanly; clamp large camera photos (<=2000px) to cap RAM
    let scale = 1;
    if (maxDim < 750) scale = Math.min(3, 1400 / Math.max(1, maxDim));
    else if (maxDim > (o.maxDim || 2000)) scale = (o.maxDim || 2000) / maxDim;

    // Quiet-zone white margin around document prevents edge-touching characters from dropping
    const pad = o.padPx != null ? Math.max(0, o.padPx) : 16;
    const drawW = Math.max(16, Math.round(srcW * scale));
    const drawH = Math.max(16, Math.round(srcH * scale));
    const rad = Math.abs(deskewDeg) * Math.PI / 180;
    const rawW = Math.round(baseW * scale);
    const rawH = Math.round(baseH * scale);
    const rotW = deskewDeg ? Math.ceil(rawW * Math.cos(rad) + rawH * Math.sin(rad)) : rawW;
    const rotH = deskewDeg ? Math.ceil(rawW * Math.sin(rad) + rawH * Math.cos(rad)) : rawH;
    const w = Math.max(16, rotW + pad * 2);
    const hPx = Math.max(16, rotH + pad * 2);

    const c = document.createElement("canvas");
    c.width = w;
    c.height = hPx;
    c.__ocrDeskewDeg = deskewDeg;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, hPx);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.translate(w / 2, hPx / 2);
    if (totalRot) ctx.rotate((totalRot * Math.PI) / 180);
    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (mode !== "original" && ImgOps) {
      if ((mode === "ai-clean" || mode === "enhanced" || mode === "binarized") && typeof ImgOps.cleanDocumentPixels === "function") {
        const id = ctx.getImageData(0, 0, w, hPx);
        ImgOps.cleanDocumentPixels(id.data, w, hPx, {
          gray: true,
          ocr: true,
          bw: mode === "binarized"
        });
        ctx.putImageData(id, 0, 0);
        if (typeof ImgOps.enhance === "function" && mode === "enhanced") {
          ImgOps.enhance(ctx, w, hPx, { ...ImgOps.ENH_OFF, on: true, gray: true, contrast: 1.08, sharp: 1.2, auto: false }, false);
        }
      } else if (typeof ImgOps.enhance === "function") {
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
          let enhStd = { ...ImgOps.ENH_OFF, on: true, gray: true, contrast: 1.10, bright: 2, sharp: 0.65, auto: true };
          if (typeof ImgOps.analyzeQualityAndEnhanceParams === "function") {
            try {
              const q = ImgOps.analyzeQualityAndEnhanceParams(source, { allowWhiteBg: false });
              enhStd = { ...q.params, on: true, gray: true, whiteBgClean: false };
            } catch (e) {}
          }
          ImgOps.enhance(ctx, w, hPx, enhStd, false);
        }
      }
    }
    return c;
  }

  async function recognizeWithTimeout(worker, canvas, timeoutMs) {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("OCR timed out")), timeoutMs || 45000);
    });
    try {
      return await Promise.race([
        worker.recognize(canvas, {}, { text: true }),
        timeoutPromise
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function runOfflineOcrOnSource(sourceOrCanvas, lang, opts) {
    const cap = detectOfflineOcrCapability(lang);
    const o = opts || {};

    // Check bundled worker or TextDetector availability
    if (!cap.bundledReady && typeof root.TextDetector === "function" && o.useSystemFallback !== false) {
      try {
        const detector = new root.TextDetector();
        const blocks = await detector.detect(sourceOrCanvas);
        const text = cleanOcrText((blocks || []).map(b => b && b.rawValue ? b.rawValue.trim() : "").filter(Boolean).join("\n"));
        const fields = extractSmartFields(text);
        return {
          ok: true,
          status: text ? "EXTRACTED" : "EMPTY",
          lang: cap.lang,
          text,
          cleanText: fields.cleanText,
          docType: fields.docType,
          fields: fields.items,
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

      const baseRot = Number(o.rotateDeg) || 0;
      const runPass = async (passMode, rotDeg) => {
        const workC = prepareOcrCanvas(srcEl, passMode, { ...o, rotateDeg: rotDeg });
        const deskewUsed = Number(workC.__ocrDeskewDeg || 0);
        try {
          const out = await recognizeWithTimeout(worker, workC, o.timeoutMs || 45000);
          const rawText = (out && out.data && out.data.text) ? String(out.data.text).trim() : "";
          const conf = (out && out.data && typeof out.data.confidence === "number") ? Math.round(out.data.confidence) : 0;
          const sc = scoreOcrResult(rawText, conf);
          return {
            text: sc.clean || rawText,
            confidence: conf,
            blocksCount: sc.blocksCount,
            readableCount: sc.readableCount,
            readableRatio: sc.readableRatio,
            score: sc.score,
            passMode,
            rotDeg,
            deskewDeg: deskewUsed
          };
        } finally {
          workC.width = 0;
          workC.height = 0;
        }
      };

      try {
        const isUneven = !o.enhanceMode && detectUnevenLighting(srcEl);
        const passMode1 = o.enhanceMode === "enhanced"
          ? "enhanced"
          : (o.enhanceMode || (isUneven ? "ai-clean" : "standard"));
        let best = await runPass(passMode1, baseRot);
        let usedRetry = passMode1 === "ai-clean" && isUneven;

        // Pass 2: AI local shadow-normalized cleanup when uneven illumination, glare or moderate confidence hurt recognition
        const isWeak = r => !r.text || r.confidence < 78 || r.readableRatio < 0.72 || r.readableCount < 10;
        if (!o.skipRetry && passMode1 !== "ai-clean" && isWeak(best)) {
          const retryRes = await runPass("ai-clean", baseRot);
          if (retryRes.score > best.score || (retryRes.text && !best.text)) {
            best = retryRes;
            usedRetry = true;
          }
        }

        // Pass 3: Upside-down (180) & sideways (90/270) auto-orientation rescue on unreadable scans
        if (!o.skipRetry && !o.skipAutoRotate && (!best.text || best.confidence < 44 || best.readableCount < 6)) {
          const fallbackAngles = [(baseRot + 180) % 360, (baseRot + 90) % 360, (baseRot + 270) % 360];
          for (const altRot of fallbackAngles) {
            const altRes = await runPass("ai-clean", altRot);
            if (altRes.score > best.score + 6 && altRes.readableCount >= 6) {
              best = altRes;
              usedRetry = true;
            }
            if (best.confidence >= 66 && best.readableRatio >= 0.72 && best.readableCount >= 12) break;
          }
        }

        const fields = extractSmartFields(best.text);
        return {
          ok: true,
          status: best.text ? "EXTRACTED" : "EMPTY",
          lang: cap.lang,
          text: best.text,
          cleanText: fields.cleanText,
          docType: fields.docType,
          fields: fields.items,
          confidence: best.confidence,
          blocksCount: best.blocksCount,
          engine: "tesseract-lstm-bundled",
          usedRetry,
          usedDeskew: best.deskewDeg || 0,
          usedAngle: best.rotDeg || 0,
          usedPassMode: best.passMode || passMode1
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

  // Drag a box over the text so background, hands and barcodes are left out of OCR
  function AreaPicker({ src, onPick }) {
    const [box, setBox] = useState(null);
    const imgRef = useRef(null);
    const start = useRef(null);
    const at = e => {
      const r = imgRef.current.getBoundingClientRect();
      return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
    };
    const span = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
    const finish = e => {
      if (!start.current) return;
      const b = span(start.current, at(e));
      start.current = null;
      const im = imgRef.current;
      const sw = b.w * im.naturalWidth, sh = b.h * im.naturalHeight;
      if (sw < 20 || sh < 10) { setBox(null); return; }
      const k = Math.min(4, 1400 / Math.max(sw, sh));
      const c = document.createElement("canvas");
      c.width = Math.round(sw * k); c.height = Math.round(sh * k);
      c.getContext("2d").drawImage(im, b.x * im.naturalWidth, b.y * im.naturalHeight, sw, sh, 0, 0, c.width, c.height);
      onPick(c);
    };
    return h("div", {
      className: "ocr-area",
      style: { position: "relative", display: "inline-block", touchAction: "none", cursor: "crosshair", userSelect: "none" },
      onPointerDown: e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); start.current = at(e); setBox(null); },
      onPointerMove: e => { if (start.current) setBox(span(start.current, at(e))); },
      onPointerUp: finish,
      onPointerCancel: () => { start.current = null; setBox(null); }
    },
      h("img", { ref: imgRef, src, draggable: false, alt: "Text area chunein", style: { display: "block", maxWidth: "100%", maxHeight: 420 } }),
      box && h("div", { style: { position: "absolute", left: box.x * 100 + "%", top: box.y * 100 + "%", width: box.w * 100 + "%", height: box.h * 100 + "%", border: "2px solid #2563eb", background: "rgba(37,99,235,.18)", pointerEvents: "none" } })
    );
  }

  function ScannerStudio({ onSendToAadhaar, onSendToPhoto, onSendTextToStudio }) {
    const [pages, setPages] = useState([]);
    const [selIdx, setSelIdx] = useState(0);
    const [filterMode, setFilterMode] = useState("ai-clean");
    const [autoOcrOnImport, setAutoOcrOnImport] = useState(false);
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
    const [pickArea, setPickArea] = useState(false);

    const fileInp = useRef(null);
    const camInp = useRef(null);
    const dictInp = useRef(null);
    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const mountedRef = useRef(true);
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
      mountedRef.current = false;
      if (streamRef.current) {
        try { streamRef.current.getTracks().forEach(t => t.stop()); } catch (e) {}
      }
      blobsRef.current.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    }, []);

    const processPageWithMode = useCallback(async (origSrc, mode, quadOverride, rotSteps) => {
      const im = await ImgOps.loadHtmlImage(origSrc);
      const iw = im.naturalWidth || im.width || 800;
      const ih = im.naturalHeight || im.height || 600;
      const det = (!quadOverride && CV) ? ImgOps.autoDoc(im) : null;
      const rotQ = Math.max(0, Math.min(3, (Number(rotSteps) || 0) % 4));
      let baseP = quadOverride
        ? { rot: rotQ, zoom: 1, ang: 0, ox: 0, oy: 0, quad: quadOverride }
        : (det ? { ...det.p, rot: ((det.p.rot || 0) + rotQ) % 4 } : { rot: rotQ, zoom: 1, ang: 0, ox: 0, oy: 0 });

      // Preserve natural aspect ratio of quadOverride instead of distorting to full image ratio
      let outW = iw, outH = ih;
      if (quadOverride && Array.isArray(quadOverride) && quadOverride.length === 4) {
        const topLen = Math.hypot((quadOverride[1][0] - quadOverride[0][0]) * iw, (quadOverride[1][1] - quadOverride[0][1]) * ih);
        const botLen = Math.hypot((quadOverride[2][0] - quadOverride[3][0]) * iw, (quadOverride[2][1] - quadOverride[3][1]) * ih);
        const lftLen = Math.hypot((quadOverride[3][0] - quadOverride[0][0]) * iw, (quadOverride[3][1] - quadOverride[0][1]) * ih);
        const rgtLen = Math.hypot((quadOverride[2][0] - quadOverride[1][0]) * iw, (quadOverride[2][1] - quadOverride[1][1]) * ih);
        outW = Math.max(16, (topLen + botLen) * 0.5);
        outH = Math.max(16, (lftLen + rgtLen) * 0.5);
      } else if (det) {
        outW = det.W;
        outH = det.H;
      }
      if (rotQ % 2 !== 0) { const tmp = outW; outW = outH; outH = tmp; }
      const kScale = Math.min(1, 1600 / Math.max(outW, outH));
      const rw = Math.max(16, Math.round(outW * kScale));
      const rh = Math.max(16, Math.round(outH * kScale));

      const isAiClean = mode === "ai-clean";
      let enh = { ...ImgOps.ENH_OFF, on: false };
      if (mode === "doc-clean") {
        let qParams = { sharp: 1.4, contrast: 1.15, bright: 4, whiteBgClean: true };
        if (ImgOps.analyzeQualityAndEnhanceParams) {
          try { qParams = ImgOps.analyzeQualityAndEnhanceParams(im, { allowWhiteBg: true }).params; } catch (e) {}
        }
        enh = { ...ImgOps.ENH_OFF, ...qParams, on: true, whiteBgClean: true };
      } else if (mode === "grayscale") {
        enh = { ...ImgOps.ENH_OFF, on: true, sharp: 1.4, contrast: 1.18, bright: 4, gray: true };
      } else if (mode === "bw") {
        enh = { ...ImgOps.ENH_OFF, on: true, sharp: 1.6, contrast: 1.24, bright: 8, gray: true, inkSaver: true };
      }

      // Render geometry with self-correcting tilt, over-cut & over-zoom safety
      const safe = (typeof ImgOps.renderCanvasWithSafetySync === "function")
        ? ImgOps.renderCanvasWithSafetySync(im, { ...baseP, enh: isAiClean ? { ...ImgOps.ENH_OFF, on: false } : enh }, mode === "bw", rw, rh, {
            validateCrop: !!(baseP.quad),
            autoCorrectGeometry: !quadOverride
          })
        : null;

      let outCanvas = safe && safe.canvas ? safe.canvas : null;
      let finalP = safe && safe.p ? safe.p : baseP;
      let geoMsg = safe && safe.geoMsg ? safe.geoMsg : "";
      if (!outCanvas) {
        outCanvas = document.createElement("canvas");
        outCanvas.width = rw; outCanvas.height = rh;
        const ctx = outCanvas.getContext("2d", { willReadFrequently: true });
        ImgOps.drawCard(ctx, im, rw, rh, { ...baseP, enh: isAiClean ? null : enh }, false, mode === "bw");
      }

      // AI Magic Clean: local illumination / shadow normalization preserving ink & stamp colors
      if (isAiClean && typeof ImgOps.cleanDocumentPixels === "function") {
        const ctx = outCanvas.getContext("2d", { willReadFrequently: true });
        const id = ctx.getImageData(0, 0, outCanvas.width, outCanvas.height);
        ImgOps.cleanDocumentPixels(id.data, outCanvas.width, outCanvas.height, { gray: false, bw: false });
        ctx.putImageData(id, 0, 0);
      }

      const blob = await ImgOps.canvasToBlob(outCanvas, "image/jpeg", 0.92);
      outCanvas.width = 0; outCanvas.height = 0;
      return {
        processedSrc: URL.createObjectURL(blob),
        quad: finalP.quad || null,
        detected: !!(safe && safe.cropRejected ? false : (det || quadOverride)),
        geoMsg
      };
    }, []);

    const importScanFiles = async fileList => {
      const raw = Array.from(fileList || []).slice(0, 30);
      if (!raw.length) return;
      const rasters = raw.filter(ImgOps.isImg);
      const pdfs = raw.filter(f => /\.pdf$/i.test(f.name || "") || f.type === "application/pdf");
      if (!rasters.length && !pdfs.length) {
        setErrMsg("Only raster photos (JPG/PNG/WebP) or PDF files supported. SVG rejected.");
        return;
      }
      setErrMsg("");
      setBusyMsg("AI scanning & enhancing pages...");
      try {
        const added = [];
        for (const f of rasters) {
          const dec = await ImgOps.decodeImageFile(f);
          if (!dec.ok) continue;
          const proc = await processPageWithMode(dec.src, filterMode, null, 0);
          added.push({
            id: "sc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
            name: f.name || "scan.jpg",
            origSrc: dec.src,
            processedSrc: proc.processedSrc,
            mode: filterMode,
            rotSteps: 0,
            detected: proc.detected,
            quad: proc.quad,
            geoMsg: proc.geoMsg || "",
            ocrText: "",
            ocrNote: proc.geoMsg ? ("AI Fix: " + proc.geoMsg) : "",
            fields: null,
            docType: ""
          });
        }
        if (pdfs.length && Loader && typeof Loader.ensurePdfEngines === "function") {
          const eng = await Loader.ensurePdfEngines();
          for (const pf of pdfs) {
            try {
              const u8 = new Uint8Array(await pf.arrayBuffer());
              if (!Loader.hasPdfHeader(u8)) continue;
              const pdfDoc = await eng.pdfjsLib.getDocument({ data: u8, disableWorker: true }).promise;
              const lim = Math.min(6, pdfDoc.numPages || 1);
              for (let pno = 1; pno <= lim; pno++) {
                setBusyMsg("Rendering PDF page " + pno + "/" + lim + " for AI Scan...");
                const pg = await pdfDoc.getPage(pno);
                const vp = pg.getViewport({ scale: 1.8 });
                const c = document.createElement("canvas");
                c.width = Math.max(16, Math.round(vp.width));
                c.height = Math.max(16, Math.round(vp.height));
                const ctx = c.getContext("2d");
                await pg.render({ canvasContext: ctx, viewport: vp }).promise;
                const b = await ImgOps.canvasToBlob(c, "image/jpeg", 0.92);
                const u = URL.createObjectURL(b);
                const proc = await processPageWithMode(u, filterMode, null, 0);
                added.push({
                  id: "sc_" + Date.now().toString(36) + "_" + pno,
                  name: (pf.name || "doc.pdf") + " (P" + pno + ")",
                  origSrc: u,
                  processedSrc: proc.processedSrc,
                  mode: filterMode,
                  rotSteps: 0,
                  detected: proc.detected,
                  quad: proc.quad,
                  geoMsg: proc.geoMsg || "",
                  ocrText: "",
                  ocrNote: proc.geoMsg ? ("AI Fix: " + proc.geoMsg) : "",
                  fields: null,
                  docType: ""
                });
              }
            } catch (e) {}
          }
        }
        if (added.length) {
          if (autoOcrOnImport) {
            for (let i = 0; i < added.length; i++) {
              setBusyMsg("AI Auto OCR page " + (i + 1) + "/" + added.length + "...");
              const ocrRes = await runOfflineOcrOnSource(added[i].processedSrc || added[i].origSrc, ocrLang, { enhanceMode: "standard" });
              if (ocrRes.ok && ocrRes.text) {
                added[i].ocrText = ocrRes.text;
                added[i].fields = ocrRes.fields || [];
                added[i].docType = ocrRes.docType || "";
                added[i].ocrNote = "AI Extracted " + ocrRes.blocksCount + " line(s) (~" + ocrRes.confidence + "% conf).";
              }
            }
          }
          const nextSel = pages.length;
          setPages(prev => prev.concat(added));
          setSelIdx(nextSel);
        } else {
          setErrMsg("Could not decode any valid image or PDF page.");
        }
      } catch (e) {
        setErrMsg((e && e.message) || "Scan import failed");
      } finally {
        setBusyMsg("");
      }
    };

    const readArea = async canvas => {
      const pg = pages[selIdx];
      if (!pg) return;
      setErrMsg("");
      setBusyMsg("Chuna hua hissa padh rahe hain...");
      try {
        const res = await runOfflineOcrOnSource(canvas, ocrLang, { skipAutoRotate: true });
        if (res.ok && res.text) {
          setPages(prev => prev.map(x => {
            if (x.id !== pg.id) return x;
            const text = x.ocrText ? x.ocrText + "\n" + res.text : res.text;
            let fields = null;
            try { fields = extractSmartFields(text).items; } catch (e) {}
            return { ...x, ocrText: text, fields, ocrNote: "Chuna hua hissa padha (~" + res.confidence + "% conf)." };
          }));
        } else {
          setErrMsg(res.reason || "Is hisse mein text nahi mila, box thoda bada banayein.");
        }
      } catch (e) {
        setErrMsg((e && e.message) || "OCR failed");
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
        if (!mountedRef.current) { stream.getTracks().forEach(t => t.stop()); return; }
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
      const proc = await processPageWithMode(src, filterMode, null, 0);
      const nextSel = pages.length;
      setPages(prev => prev.concat([{
        id: "sc_" + Date.now().toString(36),
        name: "camera-" + (prev.length + 1) + ".jpg",
        origSrc: src,
        processedSrc: proc.processedSrc,
        mode: filterMode,
        rotSteps: 0,
        detected: proc.detected,
        quad: proc.quad,
        geoMsg: proc.geoMsg || "",
        ocrText: "",
        ocrNote: proc.geoMsg ? ("AI Fix: " + proc.geoMsg) : "",
        fields: null,
        docType: ""
      }]));
      setSelIdx(nextSel);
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
        const proc = await processPageWithMode(pg.origSrc, nextMode, pg.quad, pg.rotSteps || 0);
        setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, mode: nextMode, processedSrc: proc.processedSrc, detected: proc.detected, geoMsg: proc.geoMsg || x.geoMsg } : x));
      } finally {
        setBusyMsg("");
      }
    };

    const aiFixSelectedGeometry = async () => {
      const pg = pages[selIdx];
      if (!pg) return;
      setBusyMsg("AI detecting edges, fixing tilt & zoom...");
      try {
        const proc = await processPageWithMode(pg.origSrc, pg.mode || filterMode, null, pg.rotSteps || 0);
        setPages(prev => prev.map((x, idx) => idx === selIdx ? {
          ...x,
          processedSrc: proc.processedSrc,
          quad: proc.quad,
          detected: proc.detected,
          geoMsg: proc.geoMsg || "",
          ocrNote: proc.geoMsg ? ("AI Fix: " + proc.geoMsg) : (proc.detected ? "AI Auto-cropped & straightened ✓" : "AI Enhanced & checked ✓")
        } : x));
      } finally {
        setBusyMsg("");
      }
    };

    const rotateSelectedPage = async () => {
      const pg = pages[selIdx];
      if (!pg) return;
      const nextRot = ((pg.rotSteps || 0) + 1) % 4;
      setBusyMsg("Rotating page 90°...");
      try {
        const proc = await processPageWithMode(pg.origSrc, pg.mode || filterMode, pg.quad, nextRot);
        setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, rotSteps: nextRot, processedSrc: proc.processedSrc } : x));
      } finally {
        setBusyMsg("");
      }
    };

    const runOcrOnSelected = async (retryEnhanced) => {
      const pg = pages[selIdx];
      if (!pg) return;
      setErrMsg("");
      setBusyMsg("AI Offline OCR scanning (" + ocrLang + ")...");
      try {
        // When user explicitly retries or uses B&W mode, feed AI-enhanced source/origSrc so ink never gets lost
        const ocrSrc = (retryEnhanced || pg.mode === "bw") ? (pg.origSrc || pg.processedSrc) : (pg.processedSrc || pg.origSrc);
        const res = await runOfflineOcrOnSource(ocrSrc, ocrLang, {
          rotateDeg: (pg.mode === "bw" || retryEnhanced) ? ((pg.rotSteps || 0) * 90) : 0,
          enhanceMode: retryEnhanced ? "ai-clean" : undefined,
          skipRetry: false,
          onProgress: info => {
            if (info && info.status) {
              const pct = typeof info.progress === "number" ? (" " + Math.round(info.progress * 100) + "%") : "";
              setBusyMsg("OCR: " + info.status + pct);
            }
          }
        });
        setOcrStatus(detectOfflineOcrCapability(ocrLang));
        if (res.ok) {
          const extras = [];
          if (res.usedDeskew) extras.push("deskew " + res.usedDeskew + "°");
          if (res.usedAngle) extras.push("rot " + res.usedAngle + "°");
          if (res.usedRetry) extras.push("AI-cleaned");
          setPages(prev => prev.map((x, idx) => idx === selIdx ? {
            ...x,
            ocrText: res.text || x.ocrText,
            fields: res.fields || extractSmartFields(res.text || x.ocrText).items,
            docType: res.docType || "",
            ocrNote: res.text
              ? ("Recognized " + res.blocksCount + " line(s) offline (" + ocrLang + (res.confidence ? (", ~" + res.confidence + "% conf") : "") + (extras.length ? (", " + extras.join(", ")) : "") + ").")
              : "No text detected on this image — try Retry Enhanced OCR or rotate 90°."
          } : x));
        } else {
          setErrMsg(res.reason || "Offline OCR failed.");
          setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, ocrNote: res.reason } : x));
        }
      } finally {
        setBusyMsg("");
      }
    };

    const runOcrOnAll = async () => {
      if (!pages.length) return;
      setErrMsg("");
      for (let i = 0; i < pages.length; i++) {
        setBusyMsg("AI Offline OCR page " + (i + 1) + "/" + pages.length + "...");
        const pg = pages[i];
        const ocrSrc = pg.mode === "bw" ? (pg.origSrc || pg.processedSrc) : (pg.processedSrc || pg.origSrc);
        const res = await runOfflineOcrOnSource(ocrSrc, ocrLang, { rotateDeg: pg.mode === "bw" ? ((pg.rotSteps || 0) * 90) : 0 });
        if (res && res.ok) {
          setPages(prev => prev.map((x, idx) => idx === i ? {
            ...x,
            ocrText: res.text || x.ocrText,
            fields: res.fields || [],
            docType: res.docType || "",
            ocrNote: res.text
              ? ("AI OCR: " + res.blocksCount + " line(s) (~" + res.confidence + "% conf)")
              : "No text detected"
          } : x));
        }
      }
      setBusyMsg("");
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
    const activeFields = activePg ? (activePg.fields ? { docType: activePg.docType || "Document", items: activePg.fields } : extractSmartFields(activePg.ocrText || "")) : null;
    const filteredMatches = searchQ.trim()
      ? pages.map((p, idx) => ({ idx, match: String(p.ocrText || "").toLowerCase().includes(searchQ.trim().toLowerCase()) })).filter(x => x.match)
      : [];

    return h("div", { className: "studio-shell" },
      h("input", { type: "file", accept: "image/*,.pdf,application/pdf", multiple: true, hidden: true, ref: fileInp, onChange: e => { importScanFiles(e.target.files); e.target.value = ""; } }),
      h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, ref: camInp, onChange: e => { importScanFiles(e.target.files); e.target.value = ""; } }),
      h("input", { type: "file", accept: ".traineddata,.json,.bin,.gz,application/json", hidden: true, ref: dictInp, onChange: e => { handleLoadLocalOcrPack(e.target.files[0]); e.target.value = ""; } }),

      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "Document Scanner & Offline OCR"),
          h("small", null, pages.length ? pages.length + " scanned page(s) · AI Auto-Deskew & Illumination Clean" : "AI auto-edge crop, shadow cleanup, deskew & searchable PDF")
        ),
        h("div", { className: "btns" },
          h("button", { className: pages.length ? "" : "p", onClick: () => fileInp.current && fileInp.current.click() }, I.image || null, "Import Pages"),
          h("button", { onClick: () => camInp.current && camInp.current.click() }, I.camera || null, "Camera Shot"),
          h("button", { onClick: camActive ? stopLiveCamera : startLiveCamera }, I.scan || null, camActive ? "Stop Cam" : "Live Cam"),
          pages.length > 0 && h("button", { onClick: runOcrOnAll }, I.sparkle || null, "AI OCR All"),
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
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: autoOcrOnImport, onChange: e => setAutoOcrOnImport(e.target.checked) }),
              "Auto OCR on Scan"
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
          h("span", { className: "brand-badge" }, "AI Boundary + Shadow Clean + OCR")
        ),
        h("p", { className: "note", style: { margin: 0 } }, "Import photos or PDFs to auto-detect document corners, fix tilt & over-zoom, erase uneven phone shadows, extract structured Hindi/English text, and save a searchable PDF offline.")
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
              ["ai-clean", "AI Magic Clean"],
              ["doc-clean", "Doc Clean"],
              ["original", "Original"],
              ["grayscale", "Grayscale"],
              ["bw", "B&W High-Contrast"]
            ].map(([id, lbl]) => h("button", {
              key: id,
              className: "sm " + (activePg.mode === id ? "p" : ""),
              onClick: () => reprocessSelected(id)
            }, lbl)),
            h("button", { className: "sm", onClick: aiFixSelectedGeometry }, I.bolt || null, "AI Fix (Cut+Tilt)"),
            h("button", { className: "sm", onClick: rotateSelectedPage }, I.rotR || null, "90°"),
            h("button", { className: "sm " + (pickArea ? "p" : ""), "aria-pressed": pickArea, onClick: () => setPickArea(v => !v) }, I.crop || null, "Hissa chun kar padho"),
            h("button", { className: "sm p", onClick: () => runOcrOnSelected(false) }, I.scan || null, "Run Offline OCR"),
            h("button", { className: "sm", onClick: () => runOcrOnSelected(true) }, I.refresh || null, "Retry Enhanced OCR")
          ),
          h("div", { style: { textAlign: "center", background: "var(--surface2)", borderRadius: 10, padding: 8, border: "1px solid var(--line)" } },
            pickArea
              ? h(AreaPicker, { key: activePg.id, src: (activePg.rotSteps ? activePg.processedSrc : activePg.origSrc) || activePg.origSrc, onPick: readArea })
              : h("img", { src: activePg.processedSrc || activePg.origSrc, alt: "Selected scan preview", style: { maxWidth: "100%", maxHeight: 420, objectFit: "contain", borderRadius: 6 } })
          ),
          pickArea && h("div", { className: "note" }, "Jo likhai padhni hai uske upar ungli se box banayein. Har baar naya text neeche jud jayega."),
          activePg.ocrNote && h("div", { className: "note", role: "status", style: { fontWeight: 600 } }, activePg.ocrNote),
          (typeof onSendToAadhaar === "function" || typeof onSendToPhoto === "function") && h("div", { className: "btns" },
            typeof onSendToAadhaar === "function" && h("button", {
              className: "sm",
              onClick: () => { onSendToAadhaar(activePg.processedSrc || activePg.origSrc, activePg.name); setBusyMsg("Sent scanned page to Aadhaar Print slot."); }
            }, "→ Send to Aadhaar"),
            typeof onSendToPhoto === "function" && h("button", {
              className: "sm",
              onClick: () => { onSendToPhoto(activePg.processedSrc || activePg.origSrc, activePg.name); setBusyMsg("Sent scanned page to Normal Print."); }
            }, "→ Send to Normal Print")
          ),
          activeFields && activeFields.items.length > 0 && h("div", { className: "studio-panel", style: { padding: "8px 10px" } },
            h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, marginBottom: 6 } },
              h("strong", { style: { fontSize: 12 } }, "AI Smart Detected Fields (" + activeFields.docType + "):"),
              h("span", { className: "studio-badge ok" }, activeFields.items.length + " field(s)")
            ),
            h("div", { className: "btns" },
              activeFields.items.map((fld, fi) => h("button", {
                key: fi,
                className: "sm",
                title: "Click to copy " + fld.label,
                onClick: () => { try { navigator.clipboard && navigator.clipboard.writeText(fld.value).catch(() => {}); } catch (e) {} setBusyMsg("Copied " + fld.label + ": " + fld.value); }
              }, fld.label + ": " + fld.value))
            )
          ),
          h("div", { className: "ctrl", style: { flexDirection: "column", alignItems: "stretch" } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 } },
              h("strong", { style: { fontSize: 12.5 } }, "Selectable PDF & Print Text Layer (Hindi / English):"),
              activePg.ocrText && h("div", { className: "btns" },
                h("button", {
                  className: "sm",
                  onClick: () => {
                    const cleaned = cleanOcrText(activePg.ocrText);
                    setPages(prev => prev.map((x, idx) => idx === selIdx ? { ...x, ocrText: cleaned } : x));
                  }
                }, "Clean Format"),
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
    cleanOcrText,
    extractSmartFields,
    estimateTextLineTilt,
    prepareOcrCanvas,
    runOfflineOcrOnSource,
    runOfflineOcrOnCanvas,
    terminateOfflineOcrWorker,
    buildSearchableScanPdf,
    ScannerStudio
  };
});
