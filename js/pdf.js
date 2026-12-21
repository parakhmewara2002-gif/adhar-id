(function (root, factory) {
  const imgOps = root.AdahImg || (typeof require === "function" ? require("./image-ops.js") : null);
  const api = factory(imgOps);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahPDF = api;
})(typeof window !== "undefined" ? window : globalThis, function (ImgOps) {
  "use strict";

  const A4_PT_W = 595.2756; // 210 mm in PDF points (72 / 25.4 * 210)
  const A4_PT_H = 841.8898; // 297 mm in PDF points (72 / 25.4 * 297)

  function asciiBytes(str) {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i) & 0xff;
    return arr;
  }

  function isValidJpegBytes(u8) {
    return u8 && u8.length > 4 && u8[0] === 0xff && u8[1] === 0xd8;
  }

  async function canvasToJpegBytes(canvas, quality) {
    let blob = null;
    if (typeof canvas.convertToBlob === "function") {
      blob = await canvas.convertToBlob({ type: "image/jpeg", quality: quality || 0.93 });
    } else {
      blob = await new Promise((resolve, reject) => {
        canvas.toBlob(b => b ? resolve(b) : reject(new Error("JPEG encoding failed")), "image/jpeg", quality || 0.93);
      });
    }
    const buf = await blob.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (!isValidJpegBytes(u8)) throw new Error("Canvas JPEG export returned invalid image stream");
    return u8;
  }

  // Build valid PDF 1.4 binary from { width, height, jpegBytes, colorSpace? } pages
  function buildPdfFromJpegs(pages) {
    if (!pages || !pages.length) throw new Error("No pages to export");
    const chunks = [];
    let offset = 0;
    const pushBytes = u8 => { chunks.push(u8); offset += u8.length; };
    const pushStr = s => pushBytes(asciiBytes(s));

    const totalObjs = 2 + pages.length * 3;
    const offsets = new Array(totalObjs + 1).fill(0);
    const startObj = id => { offsets[id] = offset; pushStr(id + " 0 obj\n"); };
    const endObj = () => pushStr("\nendobj\n");

    pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

    startObj(1);
    pushStr("<< /Type /Catalog /Pages 2 0 R >>");
    endObj();

    const kids = [];
    for (let i = 0; i < pages.length; i++) kids.push((3 + i * 3) + " 0 R");
    startObj(2);
    pushStr("<< /Type /Pages /Kids [ " + kids.join(" ") + " ] /Count " + pages.length + " >>");
    endObj();

    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      if (!isValidJpegBytes(pg.jpegBytes)) throw new Error("Invalid JPEG bytes for PDF page " + (i + 1));
      const pageId = 3 + i * 3;
      const contId = pageId + 1;
      const imgId = pageId + 2;
      const imName = "/Im" + (i + 1);
      const cs = pg.colorSpace === "DeviceGray" ? "/DeviceGray" : "/DeviceRGB";
      // Some callers pass wPx/hPx instead of width/height
      const imgW = Math.round(pg.width || pg.wPx || 0), imgH = Math.round(pg.height || pg.hPx || 0);
      if (!(imgW > 0 && imgH > 0)) throw new Error("Missing image size for PDF page " + (i + 1));
      let pgW = A4_PT_W, pgH = A4_PT_H;
      if (typeof pg.pageW_pt === "number" && pg.pageW_pt > 0 && typeof pg.pageH_pt === "number" && pg.pageH_pt > 0) {
        pgW = pg.pageW_pt; pgH = pg.pageH_pt;
      } else {
        // No page size given: use A4 in the photo's orientation, shrunk to the photo's shape so it is never stretched
        const ar = imgW / imgH;
        const bw = ar > 1 ? A4_PT_H : A4_PT_W, bh = ar > 1 ? A4_PT_W : A4_PT_H, bar = bw / bh;
        if (Math.abs(ar / bar - 1) <= 0.03) { pgW = bw; pgH = bh; }
        else if (ar > bar) { pgW = bw; pgH = bw / ar; }
        else { pgH = bh; pgW = bh * ar; }
      }
      const streamCmd = "q\n" + pgW.toFixed(4) + " 0 0 " + pgH.toFixed(4) + " 0 0 cm\n" + imName + " Do\nQ\n";

      startObj(pageId);
      pushStr(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
        pgW.toFixed(4) + " " + pgH.toFixed(4) + "] " +
        "/Resources << /ProcSet [/PDF /ImageC] /XObject << " + imName + " " + imgId + " 0 R >> >> " +
        "/Contents " + contId + " 0 R >>"
      );
      endObj();

      startObj(contId);
      pushStr("<< /Length " + streamCmd.length + " >>\nstream\n" + streamCmd + "endstream");
      endObj();

      startObj(imgId);
      pushStr(
        "<< /Type /XObject /Subtype /Image /Width " + imgW + " /Height " + imgH +
        " /ColorSpace " + cs + " /BitsPerComponent 8 /Filter /DCTDecode /Length " + pg.jpegBytes.length + " >>\nstream\n"
      );
      pushBytes(pg.jpegBytes);
      pushStr("\nendstream");
      endObj();
    }

    const xrefOffset = offset;
    pushStr("xref\n0 " + (totalObjs + 1) + "\n0000000000 65535 f \n");
    for (let id = 1; id <= totalObjs; id++) {
      pushStr(String(offsets[id]).padStart(10, "0") + " 00000 n \n");
    }
    pushStr("trailer\n<< /Size " + (totalObjs + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF\n");

    const pdf = new Uint8Array(offset);
    let pos = 0;
    for (let i = 0; i < chunks.length; i++) {
      pdf.set(chunks[i], pos);
      pos += chunks[i].length;
    }
    return pdf;
  }

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Image load failed"));
      im.src = src;
    });
  }

  function fontCssFor(tx, ptPx) {
    const weight = tx.b ? "700 " : "400 ";
    const fams = {
      sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Devanagari", sans-serif',
      serif: 'Georgia, "Times New Roman", "Noto Serif Devanagari", serif',
      mono: '"Courier New", Courier, monospace',
      display: '"Trebuchet MS", "Arial Black", "Noto Sans Devanagari", sans-serif'
    };
    return weight + ptPx.toFixed(2) + "px " + (fams[tx.font] || fams.sans);
  }

  function splitGraphemes(str) {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      return Array.from(seg.segment(str), s => s.segment);
    }
    return Array.from(str);
  }

  function drawTextsOnCanvas(ctx, list, pxPerMm, maxPageW) {
    if (!list || !list.length) return;
    const pageWLimit = (typeof maxPageW === "number" && maxPageW > 40) ? maxPageW : 210;
    const ptToPx = (25.4 / 72) * pxPerMm;
    const padPx = 1 * pxPerMm;
    list.forEach(tx => {
      if (!tx.t) return;
      const fontPx = (tx.sz || 14) * ptToPx;
      const explicitW = (tx.boxW && tx.boxW > 12) ? tx.boxW : 0;
      const maxW = Math.min(pageWLimit - 10, Math.max(16, explicitW || ((pageWLimit - 2) - (tx.x || 0)))) * pxPerMm;
      ctx.save();
      ctx.font = fontCssFor(tx, fontPx);
      ctx.fillStyle = tx.color || "#000000";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const lineH = fontPx * 1.25;
      const rawLines = String(tx.t).split(/\r?\n/);
      const outLines = [];
      let maxMeasuredW = 0;

      rawLines.forEach(para => {
        if (!para) { outLines.push(""); return; }
        const words = para.split(" ");
        let line = "";
        const pushLine = s => {
          outLines.push(s);
          const w = ctx.measureText(s).width;
          if (w > maxMeasuredW) maxMeasuredW = w;
        };
        for (let i = 0; i < words.length; i++) {
          const w = words[i];
          const test = line ? line + " " + w : w;
          if (ctx.measureText(test).width <= maxW) {
            line = test;
          } else if (line) {
            pushLine(line);
            line = "";
            if (ctx.measureText(w).width <= maxW) {
              line = w;
            } else {
              const chars = splitGraphemes(w);
              let chunk = "";
              for (let c = 0; c < chars.length; c++) {
                const t2 = chunk + chars[c];
                if (ctx.measureText(t2).width > maxW && chunk) {
                  pushLine(chunk);
                  chunk = chars[c];
                } else {
                  chunk = t2;
                }
              }
              line = chunk;
            }
          } else {
            const chars = splitGraphemes(w);
            let chunk = "";
            for (let c = 0; c < chars.length; c++) {
              const t2 = chunk + chars[c];
              if (ctx.measureText(t2).width > maxW && chunk) {
                pushLine(chunk);
                chunk = chars[c];
              } else {
                chunk = t2;
              }
            }
            line = chunk;
          }
        }
        if (line) pushLine(line);
      });

      const x0 = (tx.x || 0) * pxPerMm + padPx;
      const y0 = (tx.y || 0) * pxPerMm + padPx + fontPx * 0.1;
      const boxW = (explicitW ? maxW : Math.min(maxW, maxMeasuredW)) + padPx * 2;
      const boxH = Math.max(lineH, outLines.length * lineH) + padPx * 2;
      if (tx.boxRot) {
        const cx = (tx.x || 0) * pxPerMm + boxW / 2;
        const cy = (tx.y || 0) * pxPerMm + boxH / 2;
        ctx.translate(cx, cy);
        ctx.rotate((tx.boxRot || 0) * Math.PI / 180);
        ctx.translate(-cx, -cy);
      }
      let y = y0;
      for (let li = 0; li < outLines.length; li++) {
        if (outLines[li]) ctx.fillText(outLines[li], x0, y);
        y += lineH;
      }
      ctx.restore();
    });
  }

  function truncateEllipsis(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    const chars = splitGraphemes(text);
    while (chars.length > 1 && ctx.measureText(chars.join("") + "…").width > maxW) {
      chars.pop();
    }
    return chars.join("") + "…";
  }

  function drawRuler100OnCanvas(ctx, pxPerMm, pageW, pageH) {
    const pw = (typeof pageW === "number" && pageW > 40) ? pageW : 210;
    const ph = (typeof pageH === "number" && pageH > 40) ? pageH : 297;
    const wPx = 100 * pxPerMm;
    const x0 = (pw * pxPerMm - wPx) / 2;
    const yBase = (ph - 12.5) * pxPerMm; // safely inside printer margin
    ctx.save();
    ctx.strokeStyle = "#000000";
    ctx.fillStyle = "#000000";
    ctx.lineWidth = 0.45 * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(x0, yBase);
    ctx.lineTo(x0 + wPx, yBase);
    ctx.stroke();

    for (let mm = 0; mm <= 100; mm += 5) {
      const x = x0 + mm * pxPerMm;
      const h = mm % 50 === 0 ? 4.2 : mm % 10 === 0 ? 3.0 : 1.7;
      ctx.lineWidth = (mm % 10 === 0 ? 0.35 : 0.25) * pxPerMm;
      ctx.beginPath();
      ctx.moveTo(x, yBase);
      ctx.lineTo(x, yBase - h * pxPerMm);
      ctx.stroke();
    }

    const ptToPx = (25.4 / 72) * pxPerMm;
    ctx.font = (7.5 * ptToPx).toFixed(2) + "px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("0", x0, yBase + 0.6 * pxPerMm);
    ctx.fillText("50 mm", x0 + 50 * pxPerMm, yBase + 0.6 * pxPerMm);
    ctx.fillText("100 mm", x0 + wPx, yBase + 0.6 * pxPerMm);
    ctx.fillText("Scale check: ye line poori 100 mm (10 cm) honi chahiye", (pw / 2) * pxPerMm, yBase + 3.2 * pxPerMm);
    ctx.restore();
  }

  // Bounded B&W/studio enhancement BEFORE margin padding (prevents 150MB allocations & letterbox skew)
  function drawBoundedImage(ctx, im, x, y, w, h, rotDeg, fitMode, applyInkSaver, adj) {
    const odd = (rotDeg || 0) % 180 !== 0;
    const iw = odd ? im.naturalHeight : im.naturalWidth;
    const ih = odd ? im.naturalWidth : im.naturalHeight;
    if (!iw || !ih || w <= 0 || h <= 0) return;

    const zoom = (adj && typeof adj.zoom === "number" && adj.zoom > 0.2) ? adj.zoom : 1;
    const ox = (adj && typeof adj.ox === "number") ? adj.ox : 0;
    const oy = (adj && typeof adj.oy === "number") ? adj.oy : 0;
    const bgColor = (adj && adj.bgColor) || "";
    const hasCustomTone = !!(adj && (
      adj.bright || (typeof adj.contrast === "number" && adj.contrast !== 1) ||
      (typeof adj.sat === "number" && adj.sat !== 1) || adj.sharp || adj.whiteBgClean ||
      (bgColor && bgColor !== "#ffffff")
    ));

    const s = (fitMode === "fill" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih)) * zoom;
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (bgColor) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(x, y, w, h);
    }

    if ((applyInkSaver || hasCustomTone) && ImgOps) {
      const maxBuf = 1400;
      const bScale = Math.min(1, maxBuf / Math.max(dw, dh));
      const bw = Math.max(16, Math.round(dw * bScale));
      const bh = Math.max(16, Math.round(dh * bScale));
      const tmp = document.createElement("canvas");
      tmp.width = bw; tmp.height = bh;
      const tctx = tmp.getContext("2d");
      tctx.fillStyle = bgColor || "#ffffff";
      tctx.fillRect(0, 0, bw, bh);
      tctx.drawImage(im, 0, 0, bw, bh);
      if (hasCustomTone) {
        ImgOps.enhance(tctx, bw, bh, {
          ...ImgOps.ENH_OFF,
          on: true,
          auto: false,
          sharp: adj.sharp || 0,
          contrast: typeof adj.contrast === "number" ? adj.contrast : 1,
          bright: adj.bright || 0,
          sat: typeof adj.sat === "number" ? adj.sat : 1,
          gray: !!applyInkSaver,
          inkSaver: !!applyInkSaver,
          whiteBgClean: !!adj.whiteBgClean,
          bgColor: bgColor && bgColor !== "#ffffff" ? bgColor : ""
        }, !!applyInkSaver);
      } else {
        ImgOps.enhance(tctx, bw, bh, { ...ImgOps.ENH_OFF, on: false, gray: true, inkSaver: true, auto: true }, true);
      }

      ctx.translate(x + w / 2 + ox * w, y + h / 2 + oy * h);
      ctx.rotate((rotDeg || 0) * Math.PI / 180);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tmp, -dw / 2, -dh / 2, dw, dh);
    } else {
      ctx.translate(x + w / 2 + ox * w, y + h / 2 + oy * h);
      ctx.rotate((rotDeg || 0) * Math.PI / 180);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(im, -dw / 2, -dh / 2, dw, dh);
    }
    ctx.restore();
  }

  function drawCutGuides(ctx, x, y, w, h, pxPerMm) {
    ctx.save();
    ctx.strokeStyle = "#999999";
    ctx.lineWidth = 0.3 * pxPerMm;
    ctx.strokeRect(x, y, w, h);
    const arm = 2.4 * pxPerMm, gap = 0.6 * pxPerMm;
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 0.32 * pxPerMm;
    ctx.beginPath();
    // TL
    ctx.moveTo(x - gap - arm, y); ctx.lineTo(x - gap, y);
    ctx.moveTo(x, y - gap - arm); ctx.lineTo(x, y - gap);
    // TR
    ctx.moveTo(x + w + gap, y); ctx.lineTo(x + w + gap + arm, y);
    ctx.moveTo(x + w, y - gap - arm); ctx.lineTo(x + w, y - gap);
    // BL
    ctx.moveTo(x - gap - arm, y + h); ctx.lineTo(x - gap, y + h);
    ctx.moveTo(x, y + h + gap); ctx.lineTo(x, y + h + gap + arm);
    // BR
    ctx.moveTo(x + w + gap, y + h); ctx.lineTo(x + w + gap + arm, y + h);
    ctx.moveTo(x + w, y + h + gap); ctx.lineTo(x + w, y + h + gap + arm);
    ctx.stroke();
    ctx.restore();
  }

  function makeA4Canvas(dpi, wMm, hMm) {
    const pxPerMm = dpi / 25.4;
    const c = document.createElement("canvas");
    c.width = Math.round((wMm || 210) * pxPerMm);
    c.height = Math.round((hMm || 297) * pxPerMm);
    return { c, pxPerMm };
  }

  function applyPageCalibrationTransform(ctx, pxPerMm, pageW, pageH, calMm, offsetXMm, offsetYMm) {
    const sc = (typeof calMm === "number" && calMm >= 75 && calMm <= 115 && calMm !== 100) ? (100 / calMm) : 1;
    const ox = (Number(offsetXMm) || 0) * pxPerMm;
    const oy = (Number(offsetYMm) || 0) * pxPerMm;
    if (ox || oy || sc !== 1) {
      const cx = (pageW / 2) * pxPerMm;
      const cy = (pageH / 2) * pxPerMm;
      ctx.translate(cx + ox, cy + oy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
    }
  }

  const yieldMain = () => new Promise(r => setTimeout(r, 0));

  function shiftTextsForPass(texts, tabChar, pageIdx, totalPages, passMode, passOx, passOy) {
    const isTextOnly = passMode === "text-only";
    const dx = isTextOnly ? (Number(passOx) || 0) : 0;
    const dy = isTextOnly ? (Number(passOy) || 0) : 0;
    return (texts || [])
      .filter(t => t && t.tab === tabChar && Math.min(Math.max(0, totalPages - 1), Math.max(0, t.page || 0)) === pageIdx)
      .map(t => (dx || dy) ? { ...t, x: (t.x || 0) + dx, y: (t.y || 0) + dy } : t);
  }

  async function exportAadhaarPdf(opts) {
    const {
      items, show, dw, bw, bh, gx, gy, colsU, cnt, topMm,
      cut, showDate, today, showRuler100, bwInkSaver, texts, BW0, BH0, onProgress,
      passMode, passIncludeDate, passOx, passOy,
      landscape, offsetXMm, offsetYMm, calMm
    } = opts;
    const textOnly = passMode === "text-only";
    const perPage = Math.max(1, opts.perPage || 1);
    const pageW = landscape ? 297 : 210;
    const pageH = landscape ? 210 : 297;
    const dpi = 254; // 10 px/mm exact physical A4 scale
    const { c, pxPerMm } = makeA4Canvas(dpi, pageW, pageH);
    const ctx = c.getContext("2d");
    const ptToPx = (25.4 / 72) * pxPerMm;

    const numPages = Math.max(1, Math.ceil(cnt / perPage));
    const loadedCache = new Map();
    const pdfPages = [];
    const gl = (pageW - (colsU * bw + (colsU - 1) * gx)) / 2;

    try {
      if (!textOnly) {
        for (let i = 0; i < cnt; i++) {
          const it = items[i];
          if (!it || !show[i]) continue;
          const srcUse = (bwInkSaver && it.bwSrc) ? it.bwSrc : it.src;
          if (!loadedCache.has(srcUse)) {
            try { loadedCache.set(srcUse, await loadImg(srcUse)); } catch (e) {}
          }
        }
      }

      for (let p = 0; p < numPages; p++) {
        if (onProgress) onProgress(p + 1, numPages);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.save();
        applyPageCalibrationTransform(ctx, pxPerMm, pageW, pageH, calMm, offsetXMm, offsetYMm);

        const drawDateLine = (!textOnly || passIncludeDate) && showDate && String(today || "").trim();
        if (drawDateLine) {
          ctx.save();
          ctx.fillStyle = "#000000";
          ctx.font = (11 * ptToPx).toFixed(2) + 'px system-ui, "Noto Sans Devanagari", sans-serif';
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText("Date: " + today, (pageW / 2) * pxPerMm, 7 * pxPerMm);
          ctx.restore();
        }

        if (!textOnly) {
          const start = p * perPage;
          const end = Math.min(cnt, start + perPage);
          for (let i = start; i < end; i++) {
            const it = items[i];
            if (!it || !show[i]) continue;
            const localIdx = i - start;
            const r = Math.floor(localIdx / colsU), col = localIdx % colsU;
            const bwi = bw + (dw[i] || 0);
            const bhi = bwi * BH0 / BW0;
            const xMm = gl + col * (bw + gx) + (bw - bwi) / 2 + (it.dx || 0);
            const yMm = topMm + r * (bh + gy) + (bh - bhi) / 2 + (it.dy || 0);
            const x = xMm * pxPerMm, y = yMm * pxPerMm, w = bwi * pxPerMm, h = bhi * pxPerMm;
            const cx = x + w / 2, cy = y + h / 2;
            ctx.save();
            if (it.boxRot) {
              ctx.translate(cx, cy);
              ctx.rotate((it.boxRot || 0) * Math.PI / 180);
              ctx.translate(-cx, -cy);
            }
            const usePreBw = !!(bwInkSaver && it.bwSrc);
            const srcUse = usePreBw ? it.bwSrc : it.src;
            const im = loadedCache.get(srcUse);
            // multiply: card ka white hissa neighbour card ko dhakta nahi (overlap par dono dikhte hain)
            ctx.globalCompositeOperation = "multiply";
            if (im) drawBoundedImage(ctx, im, x, y, w, h, it.rot || 0, "contain", bwInkSaver && !usePreBw);
            ctx.globalCompositeOperation = "source-over";

            if (cut) drawCutGuides(ctx, x, y, w, h, pxPerMm);

            if (it.label) {
              ctx.save();
              ctx.fillStyle = "#000000";
              ctx.font = (9 * ptToPx).toFixed(2) + 'px system-ui, "Noto Sans Devanagari", sans-serif';
              ctx.textAlign = "center";
              ctx.textBaseline = "top";
              const safeLabel = truncateEllipsis(ctx, it.label, w);
              ctx.fillText(safeLabel, x + w / 2, y + h + 1.5 * pxPerMm);
              ctx.restore();
            }
            ctx.restore();
          }

          if (showRuler100) drawRuler100OnCanvas(ctx, pxPerMm, pageW, pageH);
        }

        drawTextsOnCanvas(ctx, shiftTextsForPass(texts, "a", p, numPages, passMode, passOx, passOy), pxPerMm, pageW);
        ctx.restore();

        const jpegBytes = await canvasToJpegBytes(c, 0.93);
        pdfPages.push({ width: c.width, height: c.height, jpegBytes, pageW_pt: pageW * 72 / 25.4, pageH_pt: pageH * 72 / 25.4 });
        await yieldMain();
      }
    } finally {
      loadedCache.clear();
    }

    return buildPdfFromJpegs(pdfPages);
  }

  async function exportNormalPdf(opts) {
    const {
      npItems, np, bwInkSaver, showRuler100, texts, onProgress,
      passMode, passIncludeDate, passOx, passOy, showDate, today, cut,
      landscape, offsetXMm, offsetYMm, calMm
    } = opts;
    const textOnly = passMode === "text-only";
    const pageW = landscape ? 297 : 210;
    const pageH = landscape ? 210 : 297;
    const dpi = [150, 254, 300].includes(np && np.dpi) ? np.dpi : 254;
    const { c, pxPerMm } = makeA4Canvas(dpi, pageW, pageH);
    const ctx = c.getContext("2d");
    const ptToPx = (25.4 / 72) * pxPerMm;
    const jpegQ = (np && np.quality === "draft") ? 0.74 : (np && np.quality === "standard") ? 0.88 : 0.94;

    const lay = (ImgOps && ImgOps.resolvePhotoGrid)
      ? ImgOps.resolvePhotoGrid(np, pageW, pageH)
      : (() => {
          const per = [1, 2, 4].includes(np.per) ? np.per : 1;
          const margin = Math.max(0, Math.min(80, np.margin || 0));
          const ncols = per === 4 ? 2 : 1;
          const nrows = per === 1 ? 1 : 2;
          const ng = per === 1 ? 0 : 6;
          return {
            per, ncols, nrows, ng,
            ncw: Math.max(10, (pageW - 2 * margin - (ncols - 1) * ng) / ncols),
            nch: Math.max(10, (pageH - 0.4 - 2 * margin - (nrows - 1) * ng) / nrows)
          };
        })();
    const { per, ncols, nrows, ng, ncw, nch } = lay;
    const gridW = ncols * ncw + (ncols - 1) * ng;
    const gridH = nrows * nch + (nrows - 1) * ng;
    const startX = (pageW - gridW) / 2;
    const startY = (pageH - gridH) / 2;

    const pages = [];
    for (let i = 0; i < npItems.length; i += per) pages.push(npItems.slice(i, i + per));
    if (!pages.length) pages.push([]);
    if (textOnly) {
      const maxTextPg = (texts || []).filter(t => t && t.tab === "n").reduce((m, t) => Math.max(m, t.page || 0), 0);
      while (pages.length <= maxTextPg) pages.push([]);
    }

    const loadedCache = new Map();
    const pdfPages = [];
    const hasGlobalTone = !!(np && (np.bright || (typeof np.contrast === "number" && np.contrast !== 1) || (typeof np.sat === "number" && np.sat !== 1) || np.sharp || np.whiteBgClean || (np.bgColor && np.bgColor !== "#ffffff")));

    try {
      if (!textOnly) {
        for (let i = 0; i < npItems.length; i++) {
          const it = npItems[i];
          const usePreBw = !!(bwInkSaver && it.bwSrc && !hasGlobalTone);
          const srcUse = usePreBw ? it.bwSrc : ((np.auto && it.fx) ? it.fx : it.src);
          if (srcUse && !loadedCache.has(srcUse)) {
            try { loadedCache.set(srcUse, await loadImg(srcUse)); } catch (e) {}
          }
        }
      }

      for (let p = 0; p < pages.length; p++) {
        if (onProgress) onProgress(p + 1, pages.length);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.save();
        applyPageCalibrationTransform(ctx, pxPerMm, pageW, pageH, calMm, offsetXMm, offsetYMm);

        const drawDateLine = (!textOnly || passIncludeDate) && showDate && String(today || "").trim();
        if (drawDateLine) {
          ctx.save();
          ctx.fillStyle = "#000000";
          ctx.font = (11 * ptToPx).toFixed(2) + 'px system-ui, "Noto Sans Devanagari", sans-serif';
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText("Date: " + today, (pageW / 2) * pxPerMm, 7 * pxPerMm);
          ctx.restore();
        }

        if (!textOnly) {
          const pg = pages[p];
          for (let ci = 0; ci < pg.length; ci++) {
            const it = pg[ci];
            if (!it || it.hidden) continue;
            const usePreBw = !!(bwInkSaver && it.bwSrc && !hasGlobalTone);
            const srcUse = usePreBw ? it.bwSrc : ((np.auto && it.fx) ? it.fx : it.src);
            const im = loadedCache.get(srcUse);
            if (!im) continue;
            const r = Math.floor(ci / ncols), col = ci % ncols;
            const boxScale = (typeof it.boxScale === "number" && it.boxScale > 0) ? it.boxScale : 1;
            const bwi = Math.max(8, Math.min(206, ncw * boxScale + (it.dw || 0)));
            const bhi = Math.max(8, Math.min(290, it.aspectLock === false ? (nch * boxScale + (it.dh || 0)) : (bwi * nch / ncw)));
            const cxMm = startX + col * (ncw + ng) + ncw / 2 + (it.dx || 0);
            const cyMm = startY + r * (nch + ng) + nch / 2 + (it.dy || 0);
            const x = (cxMm - bwi / 2) * pxPerMm;
            const y = (cyMm - bhi / 2) * pxPerMm;
            const w = bwi * pxPerMm, h = bhi * pxPerMm;
            const adj = {
              zoom: it.zoom || 1,
              ox: it.ox || 0,
              oy: it.oy || 0,
              bright: np && np.bright || 0,
              contrast: (np && typeof np.contrast === "number") ? np.contrast : 1,
              sat: (np && typeof np.sat === "number") ? np.sat : 1,
              sharp: np && np.sharp || 0,
              whiteBgClean: !!(np && np.whiteBgClean),
              bgColor: (np && np.bgColor) || "#ffffff"
            };
            ctx.save();
            if (it.boxRot) {
              const rcx = cxMm * pxPerMm, rcy = cyMm * pxPerMm;
              ctx.translate(rcx, rcy);
              ctx.rotate((it.boxRot || 0) * Math.PI / 180);
              ctx.translate(-rcx, -rcy);
            }
            drawBoundedImage(ctx, im, x, y, w, h, it.rot || 0, np.fit === "fill" ? "fill" : "contain", bwInkSaver && !usePreBw, adj);
            if (np && np.borderMm > 0) {
              ctx.save();
              ctx.strokeStyle = np.borderColor || "#cbd5e1";
              ctx.lineWidth = np.borderMm * pxPerMm;
              ctx.strokeRect(x, y, w, h);
              ctx.restore();
            } else if (cut) {
              drawCutGuides(ctx, x, y, w, h, pxPerMm);
            }
            ctx.restore();
          }

          if (showRuler100) drawRuler100OnCanvas(ctx, pxPerMm, pageW, pageH);
        }
        drawTextsOnCanvas(ctx, shiftTextsForPass(texts, "n", p, pages.length, passMode, passOx, passOy), pxPerMm, pageW);
        ctx.restore();

        const jpegBytes = await canvasToJpegBytes(c, jpegQ);
        pdfPages.push({ width: c.width, height: c.height, jpegBytes, pageW_pt: pageW * 72 / 25.4, pageH_pt: pageH * 72 / 25.4 });
        await yieldMain();
      }
    } finally {
      loadedCache.clear();
    }

    return buildPdfFromJpegs(pdfPages);
  }

  function downloadPdfBytes(pdfBytes, filename) {
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  return {
    A4_PT_W,
    A4_PT_H,
    buildPdfFromJpegs,
    exportAadhaarPdf,
    exportNormalPdf,
    downloadPdfBytes
  };
});
