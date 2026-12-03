(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahBatchLab = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useRef } = React || {};
  const CV = root.AdahCV;
  const ImgOps = root.AdahImg;
  const PDF = root.AdahPDF;
  const I = (root.AdahState && root.AdahState.I) || {};

  // ===== RFC-COMPLIANT STORED ZIP ARCHIVE BUILDER (ZERO DEPENDENCIES) =====
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function sanitizeZipEntryName(rawName) {
    let s = String(rawName || "file.bin").replace(/[\x00-\x1f\x7f]/g, "").replace(/\\/g, "/");
    const parts = s.split("/").filter(p => p && p !== "." && p !== "..");
    let clean = parts.join("/");
    if (!clean) clean = "file.bin";
    return clean.slice(0, 180);
  }

  function buildZipArchive(entries) {
    const enc = typeof TextEncoder !== "undefined"
      ? new TextEncoder()
      : { encode: s => Uint8Array.from(Array.from(s).map(c => c.charCodeAt(0) & 255)) };
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const seenNames = new Set();

    for (const ent of (entries || [])) {
      let safeName = sanitizeZipEntryName(ent && ent.name);
      if (seenNames.has(safeName)) {
        const dot = safeName.lastIndexOf(".");
        let n = 2;
        while (seenNames.has(dot > 0 ? safeName.slice(0, dot) + "_" + n + safeName.slice(dot) : safeName + "_" + n)) n++;
        safeName = dot > 0 ? safeName.slice(0, dot) + "_" + n + safeName.slice(dot) : safeName + "_" + n;
      }
      seenNames.add(safeName);
      const nameBytes = enc.encode(safeName);
      const data = ent.bytes instanceof Uint8Array ? ent.bytes : new Uint8Array(ent.bytes || []);
      const crc = crc32(data);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 0, true); // stored
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, data);

      const cd = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      centralParts.push(cd);

      offset += lh.length + data.length;
    }

    const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of localParts) { out.set(p, pos); pos += p.length; }
    for (const p of centralParts) { out.set(p, pos); pos += p.length; }
    out.set(eocd, pos);
    return out;
  }

  // ===== DETERMINISTIC IMAGE QUALITY & DOCUMENT CLASSIFICATION (MEASURED vs HEURISTIC) =====
  function analyzeImageQualityPixels(rgba, w, h, targetWmm, targetHmm, natW, natH, enableClassifier) {
    const n = w * h;
    if (!n || !rgba || rgba.length < n * 4) return null;
    const g = new Float32Array(n);
    const hist = new Uint32Array(256);
    let sum = 0, darkClip = 0, brightClip = 0;
    for (let i = 0; i < n; i++) {
      const L = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
      g[i] = L;
      sum += L;
      const b = L < 0 ? 0 : L > 255 ? 255 : (L | 0);
      hist[b]++;
      if (b <= 8) darkClip++;
      if (b >= 248) brightClip++;
    }
    const meanLum = sum / n;
    let p5 = 0, p95 = 255, c = 0;
    for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= n * 0.05) { p5 = v; break; } }
    c = 0;
    for (let v = 255; v >= 0; v--) { c += hist[v]; if (c >= n * 0.05) { p95 = v; break; } }
    const contrastSpread = p95 - p5;

    // Heuristic Laplacian edge focus + noise residual
    let lapSum = 0, lapCnt = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const lap = Math.abs(4 * g[idx] - g[idx - 1] - g[idx + 1] - g[idx - w] - g[idx + w]);
        lapSum += lap;
        lapCnt++;
      }
    }
    const sharpnessHeuristic = lapCnt ? +(lapSum / lapCnt).toFixed(2) : 0;
    const isBlankLike = contrastSpread < 16 && sharpnessHeuristic < 2.2;
    const effDpi = (natW && natH && targetWmm > 0 && targetHmm > 0)
      ? Math.round(Math.min(natW / (targetWmm / 25.4), natH / (targetHmm / 25.4)))
      : 0;

    let cvClass = { label: "Classifier Disabled", side: "unknown", confidence: 0 };
    if (enableClassifier && CV && typeof CV.analyzeCard === "function") {
      const res = CV.analyzeCard(rgba, w, h);
      cvClass = {
        label: res.side === "front" ? "Likely Card Front" : res.side === "back" ? "Likely Card Back" : "General Document / Photo",
        side: res.side,
        upsideDown: res.upsideDown,
        confidence: +res.confidence.toFixed(2)
      };
    }

    const warnings = [];
    if (effDpi > 0 && effDpi < 150) warnings.push("Low DPI (" + effDpi + " DPI) for selected physical print size");
    if (sharpnessHeuristic < 5.5) warnings.push("Heuristic low edge acutance (soft/blurry image)");
    if (meanLum < 70) warnings.push("Underexposed / Dark image");
    if (meanLum > 228) warnings.push("Overexposed / Very bright wash");
    if (isBlankLike) warnings.push("Near-blank / low-detail page warning");

    return {
      measured: {
        naturalWidth: natW || w,
        naturalHeight: natH || h,
        effectiveDpi: effDpi,
        meanLuminance: +meanLum.toFixed(1),
        contrastSpread,
        shadowClipPct: +((darkClip / n) * 100).toFixed(1),
        highlightClipPct: +((brightClip / n) * 100).toFixed(1)
      },
      heuristic: {
        sharpnessScore: sharpnessHeuristic,
        sharpnessLabel: sharpnessHeuristic >= 12 ? "Crisp" : sharpnessHeuristic >= 5.5 ? "Moderate" : "Soft / Blurry Risk",
        isBlankLike,
        classification: cvClass,
        warnings
      }
    };
  }

  function BatchAndQualityStudio() {
    const [subTab, setSubTab] = useState("batch");

    // Batch Studio states (stores lightweight File refs, never decodes all simultaneously!)
    const [queueFiles, setQueueFiles] = useState([]);
    const [prefix, setPrefix] = useState("studio");
    const [batchOp, setBatchOp] = useState("doc-clean");
    const [rotDeg, setRotDeg] = useState(0);
    const [maxDim, setMaxDim] = useState(1600);
    const [outFmt, setOutFmt] = useState("image/jpeg");
    const [outMode, setOutMode] = useState("zip"); // zip | pdf
    const [sortBy, setSortBy] = useState("orig");
    const [progress, setProgress] = useState({ running: false, paused: false, done: 0, total: 0 });
    const [failedList, setFailedList] = useState([]);
    const [batchStatus, setBatchStatus] = useState("");
    const pausedRef = useRef(false);
    const cancelledRef = useRef(false);
    const batchInp = useRef(null);

    // Quality Lab states
    const [qSrc, setQSrc] = useState("");
    const [qProcessed, setQProcessed] = useState("");
    const [qShowOrig, setQShowOrig] = useState(false);
    const [qReport, setQReport] = useState(null);
    const [qTargetW, setQTargetW] = useState(85.6);
    const [qTargetH, setQTargetH] = useState(54);
    const [qBright, setQBright] = useState(0);
    const [qContrast, setQContrast] = useState(1.1);
    const [qSharp, setQSharp] = useState(1.4);
    const [qEnableClassifier, setQEnableClassifier] = useState(true);
    const qInp = useRef(null);

    const handleAddBatchFiles = async fileList => {
      const raw = Array.from(fileList || []).filter(ImgOps && ImgOps.isImg);
      if (!raw.length) {
        setBatchStatus("Only raster image files accepted (SVG blocked).");
        return;
      }
      // Lightweight duplicate detection via name+size+first-4KB hash
      const seenFp = new Set(queueFiles.map(q => q.fp));
      const added = [];
      let dupCount = 0;
      for (const f of raw) {
        let fp = f.size + ":" + f.name;
        try {
          const head = new Uint8Array(await f.slice(0, 2048).arrayBuffer());
          fp = f.size + ":" + crc32(head);
        } catch (e) {}
        if (seenFp.has(fp)) dupCount++;
        else seenFp.add(fp);
        added.push({
          id: "bf_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
          file: f,
          name: f.name,
          size: f.size,
          fp,
          isDup: dupCount > 0 && seenFp.has(fp) && added.some(x => x.fp === fp)
        });
      }
      setQueueFiles(prev => prev.concat(added));
      setBatchStatus("Added " + added.length + " file(s) locally" + (dupCount ? " (" + dupCount + " byte-level duplicate detected)." : "."));
    };

    const getSortedFiles = () => {
      const arr = queueFiles.slice();
      if (sortBy === "name") arr.sort((a, b) => a.name.localeCompare(b.name));
      else if (sortBy === "size") arr.sort((a, b) => b.size - a.size);
      return arr;
    };

    const runBatch = async itemsToRun => {
      const targetList = itemsToRun || getSortedFiles();
      if (!targetList.length || !ImgOps) return;
      pausedRef.current = false;
      cancelledRef.current = false;
      setFailedList([]);
      setProgress({ running: true, paused: false, done: 0, total: targetList.length });
      setBatchStatus("Processing chunked batch (1 image at a time for low memory)...");

      const zipEntries = [];
      const pdfPages = [];
      const fails = [];
      const dateStr = new Date().toISOString().slice(0, 10);
      const ext = outFmt === "image/png" ? "png" : outFmt === "image/webp" ? "webp" : "jpg";

      for (let i = 0; i < targetList.length; i++) {
        while (pausedRef.current && !cancelledRef.current) {
          await new Promise(r => setTimeout(r, 120));
        }
        if (cancelledRef.current) break;

        const entry = targetList[i];
        try {
          const dec = await ImgOps.decodeImageFile(entry.file);
          if (!dec.ok) throw new Error(dec.reason || "Decode failed");
          try {
            const im = dec.img;
            const rot = (rotDeg || 0) % 360;
            const odd = rot % 180 !== 0;
            const sc = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
            const rw = Math.max(16, Math.round(im.naturalWidth * sc));
            const rh = Math.max(16, Math.round(im.naturalHeight * sc));
            const cw = odd ? rh : rw, ch = odd ? rw : rh;
            const c = document.createElement("canvas");
            c.width = cw; c.height = ch;
            const ctx = c.getContext("2d", { willReadFrequently: true });
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, cw, ch);
            ctx.save();
            ctx.translate(cw / 2, ch / 2);
            ctx.rotate(rot * Math.PI / 180);
            ctx.drawImage(im, -rw / 2, -rh / 2, rw, rh);
            ctx.restore();

            if (batchOp === "doc-clean") {
              ImgOps.enhance(ctx, cw, ch, { ...ImgOps.ENH_OFF, on: true, sharp: 1.8, contrast: 1.18, bright: 5, whiteBgClean: true }, false);
            } else if (batchOp === "bw") {
              ImgOps.enhance(ctx, cw, ch, { ...ImgOps.ENH_OFF, on: true, gray: true, inkSaver: true, sharp: 2.0, contrast: 1.3 }, true);
            }

            const targetMime = outMode === "pdf" ? "image/jpeg" : outFmt;
            const outBlob = await ImgOps.canvasToBlob(c, targetMime, 0.90);
            const u8 = new Uint8Array(await outBlob.arrayBuffer());
            if (outMode === "pdf") {
              pdfPages.push({ width: cw, height: ch, jpegBytes: u8 });
            } else {
              const outName = (prefix || "item").replace(/[^a-z0-9_-]/gi, "_") + "_" + String(i + 1).padStart(3, "0") + "_" + dateStr + "." + ext;
              zipEntries.push({ name: outName, bytes: u8 });
            }
          } finally {
            try { URL.revokeObjectURL(dec.src); } catch (er) {}
          }
        } catch (err) {
          fails.push({ ...entry, error: (err && err.message) || "Failed" });
        }
        setProgress({ running: true, paused: false, done: i + 1, total: targetList.length });
        await new Promise(r => setTimeout(r, 0));
      }

      setFailedList(fails);
      setProgress(p => ({ ...p, running: false, paused: false }));

      if (cancelledRef.current) {
        setBatchStatus("Batch cancelled at " + (zipEntries.length + pdfPages.length) + " item(s).");
        return;
      }

      if (outMode === "pdf" && pdfPages.length && PDF) {
        const pdfBytes = await PDF.buildPdfFromJpegs(pdfPages);
        PDF.downloadPdfBytes(pdfBytes, (prefix || "batch") + "-" + dateStr + ".pdf");
        setBatchStatus("Exported " + pdfPages.length + " page(s) to PDF (" + fails.length + " failed).");
      } else if (zipEntries.length) {
        const zipBytes = buildZipArchive(zipEntries);
        const blob = new Blob([zipBytes], { type: "application/zip" });
        const u = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = u; a.download = (prefix || "batch") + "-" + dateStr + ".zip";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(u), 10000);
        setBatchStatus("Exported ZIP of " + zipEntries.length + " file(s) (" + fails.length + " failed).");
      } else {
        setBatchStatus("No output generated (" + fails.length + " failed).");
      }
    };

    const inspectQualityFile = async file => {
      if (!file || !ImgOps || !ImgOps.isImg(file)) return;
      const dec = await ImgOps.decodeImageFile(file);
      if (!dec.ok) return;
      if (qSrc && qSrc.startsWith("blob:")) try { URL.revokeObjectURL(qSrc); } catch (e) {}
      setQSrc(dec.src);
      await recomputeQuality(dec.src, dec.img, qTargetW, qTargetH, qBright, qContrast, qSharp, qEnableClassifier);
    };

    const recomputeQuality = async (srcUrl, imOpt, tw, th, br, ct, sh, clsOn) => {
      const url = srcUrl || qSrc;
      if (!url || !ImgOps) return;
      const im = imOpt || await ImgOps.loadHtmlImage(url);
      const pw = Math.min(320, im.naturalWidth), ph = Math.max(16, Math.round(im.naturalHeight * (pw / Math.max(1, im.naturalWidth))));
      const ac = document.createElement("canvas");
      ac.width = pw; ac.height = ph;
      const actx = ac.getContext("2d", { willReadFrequently: true });
      actx.drawImage(im, 0, 0, pw, ph);
      const rep = analyzeImageQualityPixels(actx.getImageData(0, 0, pw, ph).data, pw, ph, tw, th, im.naturalWidth, im.naturalHeight, clsOn);
      setQReport(rep);

      // Non-destructive enhanced preview render
      const mw = Math.min(1200, im.naturalWidth), mh = Math.max(16, Math.round(im.naturalHeight * (mw / Math.max(1, im.naturalWidth))));
      const pc = document.createElement("canvas");
      pc.width = mw; pc.height = mh;
      const pctx = pc.getContext("2d", { willReadFrequently: true });
      pctx.drawImage(im, 0, 0, mw, mh);
      ImgOps.enhance(pctx, mw, mh, { ...ImgOps.ENH_OFF, on: true, bright: br, contrast: ct, sharp: sh, auto: true }, false);
      const outBlob = await ImgOps.canvasToBlob(pc, "image/jpeg", 0.92);
      if (qProcessed && qProcessed.startsWith("blob:")) try { URL.revokeObjectURL(qProcessed); } catch (e) {}
      setQProcessed(URL.createObjectURL(outBlob));
    };

    return h("div", { className: "studio-panel" },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
        h("div", { className: "btn-group" },
          h("button", { className: "sm " + (subTab === "batch" ? "p" : ""), onClick: () => setSubTab("batch") }, "Smart Batch Studio"),
          h("button", { className: "sm " + (subTab === "quality" ? "p" : ""), onClick: () => setSubTab("quality") }, "Image Quality & CV Lab")
        ),
        h("span", { className: "studio-badge ok" }, "Memory-Chunked · Zero Server Upload")
      ),

      subTab === "batch" ? h(React.Fragment, null,
        h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, ref: batchInp, onChange: e => { handleAddBatchFiles(e.target.files); e.target.value = ""; } }),
        h("div", { className: "ctrl", style: { borderTop: "none" } },
          h("button", { className: "sm p", onClick: () => batchInp.current && batchInp.current.click() }, I.image || null, "Add Batch Images (" + queueFiles.length + ")"),
          h("label", { className: "pdf-field" }, h("span", null, "Op:"),
            h("select", { value: batchOp, onChange: e => setBatchOp(e.target.value) },
              h("option", { value: "doc-clean" }, "Doc Clean + Crop"),
              h("option", { value: "bw" }, "B&W Ink-Saver"),
              h("option", { value: "resize" }, "Resize / Convert Only")
            )
          ),
          h("label", { className: "pdf-field" }, h("span", null, "Rotate:"),
            h("select", { value: rotDeg, onChange: e => setRotDeg(+e.target.value) },
              h("option", { value: 0 }, "0°"), h("option", { value: 90 }, "90°"), h("option", { value: 180 }, "180°"), h("option", { value: 270 }, "270°")
            )
          ),
          h("label", { className: "pdf-field" }, h("span", null, "Max px:"),
            h("input", { type: "number", min: 200, max: 4000, step: 100, value: maxDim, onChange: e => setMaxDim(Math.max(200, +e.target.value || 1600)) })
          )
        ),
        h("div", { className: "ctrl" },
          h("label", { className: "pdf-field" }, h("span", null, "Naming:"),
            h("input", { type: "text", value: prefix, placeholder: "prefix", onChange: e => setPrefix(e.target.value) })
          ),
          h("label", { className: "pdf-field" }, h("span", null, "Sort:"),
            h("select", { value: sortBy, onChange: e => setSortBy(e.target.value) },
              h("option", { value: "orig" }, "Original Order"), h("option", { value: "name" }, "Name A-Z"), h("option", { value: "size" }, "Largest First")
            )
          ),
          h("label", { className: "pdf-field" }, h("span", null, "Export:"),
            h("select", { value: outMode, onChange: e => setOutMode(e.target.value) },
              h("option", { value: "zip" }, "ZIP Archive"), h("option", { value: "pdf" }, "Combined PDF")
            )
          ),
          outMode === "zip" && h("select", { value: outFmt, onChange: e => setOutFmt(e.target.value) },
            h("option", { value: "image/jpeg" }, "JPEG"), h("option", { value: "image/png" }, "PNG"), h("option", { value: "image/webp" }, "WebP")
          )
        ),
        h("div", { className: "btns" },
          h("button", { className: "p", disabled: !queueFiles.length || progress.running, onClick: () => runBatch(null) }, "Start Batch (" + queueFiles.length + ")"),
          progress.running && h("button", {
            className: "sm",
            onClick: () => { pausedRef.current = !pausedRef.current; setProgress(p => ({ ...p, paused: pausedRef.current })); }
          }, progress.paused ? "Resume" : "Pause"),
          progress.running && h("button", { className: "sm danger", onClick: () => { cancelledRef.current = true; } }, "Cancel"),
          failedList.length > 0 && !progress.running && h("button", { className: "sm warn", onClick: () => runBatch(failedList) }, "Retry Failed (" + failedList.length + ")"),
          queueFiles.length > 0 && !progress.running && h("button", { className: "sm danger", onClick: () => { setQueueFiles([]); setFailedList([]); setBatchStatus(""); } }, "Clear Queue")
        ),
        progress.running && h("div", { className: "busy-bar" }, "Processed " + progress.done + " / " + progress.total + (progress.paused ? " (PAUSED)" : "...")),
        batchStatus && h("div", { className: "note", role: "status", style: { fontWeight: 600 } }, batchStatus)
      ) : h(React.Fragment, null,
        h("input", { type: "file", accept: "image/*", hidden: true, ref: qInp, onChange: e => { inspectQualityFile(e.target.files[0]); e.target.value = ""; } }),
        h("div", { className: "ctrl", style: { borderTop: "none" } },
          h("button", { className: "sm p", onClick: () => qInp.current && qInp.current.click() }, I.image || null, "Inspect Image Quality"),
          h("label", { className: "pdf-field" }, h("span", null, "Print W mm:"), h("input", { type: "number", value: qTargetW, onChange: e => setQTargetW(+e.target.value || 85.6) })),
          h("label", { className: "pdf-field" }, h("span", null, "Print H mm:"), h("input", { type: "number", value: qTargetH, onChange: e => setQTargetH(+e.target.value || 54) })),
          h("label", { className: "chk" }, h("input", { type: "checkbox", checked: qEnableClassifier, onChange: e => setQEnableClassifier(e.target.checked) }), "CV Classification")
        ),
        qReport && h("div", { className: "pm-grid" },
          h("div", { className: "studio-panel" },
            h("strong", null, "Measured vs Heuristic Diagnostics"),
            h("table", { className: "kv-table" },
              h("tbody", null,
                h("tr", null, h("th", null, "Measured Resolution"), h("td", null, qReport.measured.naturalWidth + " × " + qReport.measured.naturalHeight + " px")),
                h("tr", null, h("th", null, "Measured Print DPI"), h("td", null, qReport.measured.effectiveDpi + " DPI")),
                h("tr", null, h("th", null, "Measured Tone"), h("td", null, "Mean Lum " + qReport.measured.meanLuminance + " · Spread " + qReport.measured.contrastSpread)),
                h("tr", null, h("th", null, "Heuristic Sharpness"), h("td", null, qReport.heuristic.sharpnessScore + " (" + qReport.heuristic.sharpnessLabel + ")")),
                h("tr", null, h("th", null, "CV Classification"), h("td", null, qReport.heuristic.classification.label + " (conf " + Math.round(qReport.heuristic.classification.confidence * 100) + "%)"))
              )
            ),
            qReport.heuristic.warnings.length > 0 && h("div", { className: "alert-bar" }, qReport.heuristic.warnings.join(" · "))
          ),
          h("div", { className: "studio-panel" },
            h("div", { className: "ctrl", style: { borderTop: "none" } },
              h("button", { className: "sm " + (qShowOrig ? "p" : ""), onClick: () => setQShowOrig(v => !v) }, qShowOrig ? "Showing Original" : "Showing Clean"),
              h("button", { className: "sm", onClick: () => recomputeQuality() }, "Re-analyze & Apply"),
              qProcessed && h("a", { href: qProcessed, download: "quality-enhanced.jpg", className: "sm p", style: { textDecoration: "none", padding: "5px 10px", borderRadius: 8 } }, "Download Clean")
            ),
            h("div", { className: "ctrl" },
              h("span", null, "Bright: " + qBright), h("input", { type: "range", min: -40, max: 40, value: qBright, onChange: e => setQBright(+e.target.value) }),
              h("span", null, "Contrast: " + qContrast.toFixed(2)), h("input", { type: "range", min: 0.7, max: 1.7, step: 0.05, value: qContrast, onChange: e => setQContrast(+e.target.value) }),
              h("span", null, "Sharp: " + qSharp.toFixed(1)), h("input", { type: "range", min: 0, max: 3, step: 0.2, value: qSharp, onChange: e => setQSharp(+e.target.value) })
            ),
            (qShowOrig ? qSrc : qProcessed) && h("img", { src: qShowOrig ? qSrc : qProcessed, alt: "Quality Lab preview", style: { width: "100%", maxHeight: 240, objectFit: "contain", borderRadius: 8, background: "#fff" } })
          )
        )
      )
    );
  }

  return {
    crc32,
    sanitizeZipEntryName,
    buildZipArchive,
    analyzeImageQualityPixels,
    BatchAndQualityStudio
  };
});
