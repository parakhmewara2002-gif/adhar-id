(function (root, factory) {
  const pdfLib = root.PDFLib || (typeof require === "function" ? require("./vendor/pdf-lib.min.js") : null);
  const api = factory(pdfLib);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahPdfCore = api;
})(typeof window !== "undefined" ? window : globalThis, function (PDFLibArg) {
  "use strict";

  const MM_TO_PT = 72 / 25.4;
  const PAGE_PRESETS = {
    keep: null,
    a4: { label: "A4 (210×297 mm)", w: 210 * MM_TO_PT, h: 297 * MM_TO_PT },
    a5: { label: "A5 (148×210 mm)", w: 148 * MM_TO_PT, h: 210 * MM_TO_PT },
    letter: { label: "Letter (8.5×11 in)", w: 612, h: 792 }
  };

  function getPDFLib() {
    const lib = PDFLibArg || (typeof globalThis !== "undefined" ? globalThis.PDFLib : null);
    if (!lib) throw new Error("PDFLib engine not loaded");
    return lib;
  }

  function hasPdfSignature(bytes) {
    if (!bytes || bytes.length < 8) return false;
    const lim = Math.min(1024, bytes.length - 5);
    for (let i = 0; i <= lim; i++) {
      if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) {
        return true;
      }
    }
    return false;
  }

  function parseHexRgb(hex, PDFLib) {
    const m = String(hex || "#000000").trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i);
    let h = m ? m[1] : "000000";
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    return PDFLib.rgb(r, g, b);
  }

  function parsePageRange(spec, maxPages) {
    const s = String(spec || "").trim().toLowerCase();
    if (!s || s === "all") {
      return Array.from({ length: maxPages }, (_, i) => i);
    }
    const out = [];
    const seen = new Set();
    const parts = s.split(",");
    for (const raw of parts) {
      const p = raw.trim();
      if (!p) continue;
      const range = p.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        let a = parseInt(range[1], 10), b = parseInt(range[2], 10);
        if (a < 1 || b < 1 || a > maxPages || b > maxPages) {
          throw new Error("Page range out of bounds (1-" + maxPages + "): " + p);
        }
        const step = a <= b ? 1 : -1;
        for (let k = a; step > 0 ? k <= b : k >= b; k += step) {
          if (!seen.has(k - 1)) { seen.add(k - 1); out.push(k - 1); }
        }
      } else if (/^\d+$/.test(p)) {
        const idx = parseInt(p, 10) - 1;
        if (idx < 0 || idx >= maxPages) {
          throw new Error("Page number out of bounds (1-" + maxPages + "): " + p);
        }
        if (!seen.has(idx)) { seen.add(idx); out.push(idx); }
      } else {
        throw new Error("Invalid page range syntax: " + p);
      }
    }
    if (!out.length) throw new Error("No pages selected in range");
    return out;
  }

  function classifyPdfError(err) {
    const msg = String((err && err.message) || err || "");
    if (/incorrect password|password.*incorrect|wrong password/i.test(msg)) {
      return { code: "INCORRECT_PASSWORD", message: "Incorrect PDF password. Please try again." };
    }
    if (/encrypted|password/i.test(msg)) {
      return { code: "PASSWORD_REQUIRED", message: "This PDF is password-protected. Enter the password to unlock." };
    }
    return { code: "INVALID_PDF", message: msg || "Corrupt or unsupported PDF document." };
  }

  async function inspectPdfBytes(bytes, password) {
    if (!hasPdfSignature(bytes)) {
      const e = new Error("Missing %PDF- header; file is not a valid PDF.");
      e.code = "INVALID_PDF";
      throw e;
    }
    const PDFLib = getPDFLib();
    try {
      const opts = password ? { password } : {};
      const doc = await PDFLib.PDFDocument.load(bytes, opts);
      const count = doc.getPageCount();
      if (!count) throw new Error("PDF contains 0 pages");
      const pagesMeta = [];
      for (let i = 0; i < count; i++) {
        const pg = doc.getPage(i);
        const { width, height } = pg.getSize();
        const rot = ((pg.getRotation().angle || 0) % 360 + 360) % 360;
        const odd = rot === 90 || rot === 270;
        pagesMeta.push({
          sourcePageIndex: i,
          widthPt: odd ? height : width,
          heightPt: odd ? width : height,
          origRotation: rot
        });
      }
      const safeMeta = fn => { try { return fn() || ""; } catch (e) { return ""; } };
      const metadata = {
        title: safeMeta(() => doc.getTitle()),
        author: safeMeta(() => doc.getAuthor()),
        subject: safeMeta(() => doc.getSubject()),
        creator: safeMeta(() => doc.getCreator()),
        producer: safeMeta(() => doc.getProducer()),
        byteLength: bytes.length,
        isEncrypted: !!password,
        pageCount: count
      };
      return { pageCount: count, pagesMeta, metadata };
    } catch (err) {
      const cls = classifyPdfError(err);
      const e = new Error(cls.message);
      e.code = cls.code;
      throw e;
    }
  }

  function isWinAnsiSafe(text) {
    return /^[\x09\x0a\x0d\x20-\xff]*$/.test(String(text || ""));
  }

  function wrapTextByMeasure(text, maxW, measureFn) {
    const out = [];
    const paras = String(text || "").split(/\r?\n/);
    for (const para of paras) {
      if (!para) { out.push(" "); continue; }
      const words = para.split(" ");
      let line = "";
      for (const w of words) {
        const test = line ? line + " " + w : w;
        if (measureFn(test) <= maxW) {
          line = test;
        } else {
          if (line) { out.push(line); line = ""; }
          if (measureFn(w) <= maxW) {
            line = w;
          } else {
            let chunk = "";
            for (const ch of Array.from(w)) {
              const next = chunk + ch;
              if (measureFn(next) > maxW && chunk) {
                out.push(chunk);
                chunk = ch;
              } else {
                chunk = next;
              }
            }
            line = chunk;
          }
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out : [" "];
  }

  // Fallback transparent rasterizer for Unicode/Devanagari overlays so non-WinAnsi text renders cleanly
  function renderUnicodeTextPngBytes(text, fontPx, color, bold, italic, align, maxWidthPx) {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const scale = 3;
    const fpx = Math.max(10, fontPx) * scale;
    const style = (italic ? "italic " : "") + (bold ? "700 " : "400 ");
    const fontStr = style + fpx + 'px system-ui, -apple-system, "Segoe UI", "Noto Sans Devanagari", sans-serif';
    ctx.font = fontStr;
    const boxW = Math.max(60, (maxWidthPx || 180) * scale);
    const lines = wrapTextByMeasure(text, Math.max(24, boxW - 12), s => ctx.measureText(s).width);
    let maxW = 20;
    lines.forEach(l => { maxW = Math.max(maxW, ctx.measureText(l || " ").width); });
    const w = Math.max(8, Math.ceil(Math.min(boxW, maxW + 16)));
    const lineH = Math.ceil(fpx * 1.28);
    const h = Math.max(8, lineH * Math.max(1, lines.length) + 8);
    c.width = w; c.height = h;
    ctx.font = fontStr;
    ctx.fillStyle = color || "#000000";
    ctx.textBaseline = "top";
    ctx.textAlign = align === "center" ? "center" : align === "right" ? "right" : "left";
    const xDraw = align === "center" ? w / 2 : align === "right" ? w - 4 : 4;
    lines.forEach((l, idx) => ctx.fillText(l, xDraw, 4 + idx * lineH));
    const dataUrl = c.toDataURL("image/png");
    c.width = 0; c.height = 0;
    const bin = atob(dataUrl.split(",")[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return { bytes: u8, widthPt: w / scale, heightPt: h / scale };
  }

  async function dataUrlToBytes(dataUrl) {
    const idx = dataUrl.indexOf(",");
    const bin = atob(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  async function embedAnnotationImage(outDoc, srcBytesOrUrl) {
    let bytes = srcBytesOrUrl;
    if (typeof srcBytesOrUrl === "string") {
      if (srcBytesOrUrl.startsWith("data:")) {
        bytes = await dataUrlToBytes(srcBytesOrUrl);
      } else {
        const res = await fetch(srcBytesOrUrl);
        bytes = new Uint8Array(await res.arrayBuffer());
      }
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return outDoc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return outDoc.embedJpg(bytes);
    // Convert other raster formats via browser canvas if present
    if (typeof document !== "undefined") {
      const blob = new Blob([bytes]);
      const url = URL.createObjectURL(blob);
      try {
        const im = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => rej(new Error("Unsupported image format"));
          i.src = url;
        });
        const c = document.createElement("canvas");
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext("2d").drawImage(im, 0, 0);
        const pngUrl = c.toDataURL("image/png");
        c.width = 0; c.height = 0;
        return outDoc.embedPng(await dataUrlToBytes(pngUrl));
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    throw new Error("Unsupported image bytes (expected PNG or JPEG)");
  }

  async function getStdFont(outDoc, cache, family, bold, italic) {
    const PDFLib = getPDFLib();
    const key = [family || "sans", !!bold, !!italic].join(":");
    if (cache[key]) return cache[key];
    let name = PDFLib.StandardFonts.Helvetica;
    if (family === "serif") {
      if (bold && italic) name = PDFLib.StandardFonts.TimesRomanBoldItalic;
      else if (bold) name = PDFLib.StandardFonts.TimesRomanBold;
      else if (italic) name = PDFLib.StandardFonts.TimesRomanItalic;
      else name = PDFLib.StandardFonts.TimesRoman;
    } else if (family === "mono") {
      if (bold && italic) name = PDFLib.StandardFonts.CourierBoldOblique;
      else if (bold) name = PDFLib.StandardFonts.CourierBold;
      else if (italic) name = PDFLib.StandardFonts.CourierOblique;
      else name = PDFLib.StandardFonts.Courier;
    } else {
      if (bold && italic) name = PDFLib.StandardFonts.HelveticaBoldOblique;
      else if (bold) name = PDFLib.StandardFonts.HelveticaBold;
      else if (italic) name = PDFLib.StandardFonts.HelveticaOblique;
      else name = PDFLib.StandardFonts.Helvetica;
    }
    cache[key] = await outDoc.embedFont(name);
    return cache[key];
  }

  function resolveTargetPageSize(origW, origH, exportOpts) {
    const preset = (exportOpts && exportOpts.pageSize) || "keep";
    let w = origW, h = origH;
    if (preset === "custom" && exportOpts.customWmm > 20 && exportOpts.customHmm > 20) {
      w = exportOpts.customWmm * MM_TO_PT;
      h = exportOpts.customHmm * MM_TO_PT;
    } else if (PAGE_PRESETS[preset]) {
      w = PAGE_PRESETS[preset].w;
      h = PAGE_PRESETS[preset].h;
    }
    const orient = (exportOpts && exportOpts.orientation) || "auto";
    if (orient === "portrait" && w > h) { const t = w; w = h; h = t; }
    else if (orient === "landscape" && h > w) { const t = w; w = h; h = t; }
    return { w, h };
  }

  function drawVectorArrow(page, x1, y1, x2, y2, color, strokeWidth, opacity, PDFLib) {
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: strokeWidth, color, opacity });
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(8, strokeWidth * 4.5);
    const a1 = ang + Math.PI * 0.82;
    const a2 = ang - Math.PI * 0.82;
    page.drawLine({
      start: { x: x2, y: y2 },
      end: { x: x2 + headLen * Math.cos(a1), y: y2 + headLen * Math.sin(a1) },
      thickness: strokeWidth, color, opacity
    });
    page.drawLine({
      start: { x: x2, y: y2 },
      end: { x: x2 + headLen * Math.cos(a2), y: y2 + headLen * Math.sin(a2) },
      thickness: strokeWidth, color, opacity
    });
  }

  async function drawAnnotationsOnPage(outDoc, pdfPage, annots, pageW, pageH, fontCache, imgCache) {
    if (!annots || !annots.length) return;
    const PDFLib = getPDFLib();

    for (const a of annots) {
      const op = typeof a.opacity === "number" ? Math.max(0.05, Math.min(1, a.opacity)) : 1;
      const col = parseHexRgb(a.color || "#000000", PDFLib);
      const x = (a.x || 0) * pageW;
      const w = (a.w || 0.2) * pageW;
      const h = (a.h || 0.05) * pageH;
      const yTop = (a.y || 0) * pageH;
      const yBot = pageH - yTop - h;

      if (a.type === "highlight") {
        pdfPage.drawRectangle({ x, y: yBot, width: w, height: h, color: col, opacity: typeof a.opacity === "number" ? op : 0.35 });
      } else if (a.type === "underline") {
        const yLine = pageH - (yTop + h);
        pdfPage.drawLine({
          start: { x, y: yLine }, end: { x: x + w, y: yLine },
          thickness: Math.max(1.2, (a.strokeWidth || 2)), color: col, opacity: op
        });
      } else if (a.type === "strike") {
        const yMid = pageH - (yTop + h / 2);
        pdfPage.drawLine({
          start: { x, y: yMid }, end: { x: x + w, y: yMid },
          thickness: Math.max(1.2, (a.strokeWidth || 2)), color: col, opacity: op
        });
      } else if (a.type === "rect") {
        const rectOpts = {
          x, y: yBot, width: w, height: h,
          borderColor: col, borderWidth: Math.max(1, a.strokeWidth || 2),
          borderOpacity: op
        };
        if (a.fillColor) {
          rectOpts.color = parseHexRgb(a.fillColor, PDFLib);
          rectOpts.opacity = op * 0.25;
        }
        pdfPage.drawRectangle(rectOpts);
      } else if (a.type === "circle") {
        const ellOpts = {
          x: x + w / 2, y: yBot + h / 2, xScale: Math.max(2, w / 2), yScale: Math.max(2, h / 2),
          borderColor: col, borderWidth: Math.max(1, a.strokeWidth || 2),
          borderOpacity: op
        };
        if (a.fillColor) {
          ellOpts.color = parseHexRgb(a.fillColor, PDFLib);
          ellOpts.opacity = op * 0.25;
        }
        pdfPage.drawEllipse(ellOpts);
      } else if (a.type === "line" || a.type === "arrow") {
        const x1 = (a.x1 !== undefined ? a.x1 : a.x) * pageW;
        const y1 = pageH - (a.y1 !== undefined ? a.y1 : a.y) * pageH;
        const x2 = (a.x2 !== undefined ? a.x2 : (a.x + a.w)) * pageW;
        const y2 = pageH - (a.y2 !== undefined ? a.y2 : (a.y + a.h)) * pageH;
        const sw = Math.max(1, a.strokeWidth || 2);
        if (a.type === "arrow") drawVectorArrow(pdfPage, x1, y1, x2, y2, col, sw, op, PDFLib);
        else pdfPage.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: sw, color: col, opacity: op });
      } else if (a.type === "draw" && Array.isArray(a.points) && a.points.length >= 2) {
        const sw = Math.max(1, a.strokeWidth || 2.5);
        for (let i = 1; i < a.points.length; i++) {
          const p0 = a.points[i - 1], p1 = a.points[i];
          pdfPage.drawLine({
            start: { x: p0[0] * pageW, y: pageH - p0[1] * pageH },
            end: { x: p1[0] * pageW, y: pageH - p1[1] * pageH },
            thickness: sw, color: col, opacity: op
          });
        }
      } else if (a.type === "text" && a.text) {
        const sz = Math.max(6, Math.min(144, a.fontSize || 16));
        if (isWinAnsiSafe(a.text)) {
          const font = await getStdFont(outDoc, fontCache, a.fontFamily, a.bold, a.italic);
          const lines = wrapTextByMeasure(a.text, Math.max(20, w - 6), s => font.widthOfTextAtSize(s, sz));
          const lh = sz * 1.25;
          const totalH = Math.max(h, lines.length * lh + 4);
          if (a.bgColor) {
            pdfPage.drawRectangle({ x, y: pageH - yTop - totalH, width: w, height: totalH, color: parseHexRgb(a.bgColor, PDFLib), opacity: 0.92 });
          }
          let curY = pageH - yTop - sz;
          for (const safeLine of lines) {
            let drawX = x + 3;
            const tw = font.widthOfTextAtSize(safeLine, sz);
            if (a.align === "center") drawX = x + Math.max(0, (w - tw) / 2);
            else if (a.align === "right") drawX = x + Math.max(0, w - tw - 3);
            pdfPage.drawText(safeLine, { x: drawX, y: curY, size: sz, font, color: col, opacity: op });
            curY -= lh;
          }
        } else {
          const png = renderUnicodeTextPngBytes(a.text, sz, a.color, a.bold, a.italic, a.align, w);
          if (png) {
            if (a.bgColor) {
              const totalH = Math.max(h, png.heightPt);
              pdfPage.drawRectangle({ x, y: pageH - yTop - totalH, width: Math.max(w, png.widthPt), height: totalH, color: parseHexRgb(a.bgColor, PDFLib), opacity: 0.92 });
            }
            const emb = await outDoc.embedPng(png.bytes);
            const spare = Math.max(0, w - png.widthPt);
            const drawX = a.align === "center" ? x + spare / 2 : (a.align === "right" ? x + spare : x);
            pdfPage.drawImage(emb, { x: drawX, y: pageH - yTop - png.heightPt, width: png.widthPt, height: png.heightPt, opacity: op });
          }
        }
      } else if ((a.type === "image" || a.type === "signature" || a.type === "stamp") && (a.src || a.bytes)) {
        const key = a.src || a.id;
        let emb = imgCache[key];
        if (!emb) {
          emb = await embedAnnotationImage(outDoc, a.bytes || a.src);
          imgCache[key] = emb;
        }
        pdfPage.drawImage(emb, { x, y: yBot, width: w, height: h, opacity: op });
      }
    }
  }

  async function applyWatermarkAndPageNumber(outDoc, pdfPage, pageW, pageH, idx, total, utilOpts, fontCache) {
    const PDFLib = getPDFLib();
    const wm = utilOpts && utilOpts.watermark;
    if (wm && wm.enabled && wm.text && wm.text.trim()) {
      const sz = Math.max(14, Math.min(120, wm.size || 42));
      const col = parseHexRgb(wm.color || "#64748b", PDFLib);
      const op = Math.max(0.05, Math.min(0.85, wm.opacity || 0.25));
      const ang = typeof wm.angle === "number" ? wm.angle : 40;
      if (isWinAnsiSafe(wm.text)) {
        const font = await getStdFont(outDoc, fontCache, "sans", true, false);
        const tw = font.widthOfTextAtSize(wm.text, sz);
        pdfPage.drawText(wm.text, {
          x: Math.max(20, (pageW - tw * Math.cos(ang * Math.PI / 180)) / 2),
          y: Math.max(40, (pageH - tw * Math.sin(ang * Math.PI / 180)) / 2),
          size: sz,
          font,
          color: col,
          opacity: op,
          rotate: PDFLib.degrees(ang)
        });
      } else {
        const png = renderUnicodeTextPngBytes(wm.text, sz, wm.color || "#64748b", true, false, "center", pageW * 0.8);
        if (png) {
          const emb = await outDoc.embedPng(png.bytes);
          pdfPage.drawImage(emb, {
            x: (pageW - png.widthPt) / 2,
            y: (pageH - png.heightPt) / 2,
            width: png.widthPt,
            height: png.heightPt,
            opacity: op
          });
        }
      }
    }

    const pn = utilOpts && utilOpts.pageNumbers;
    if (pn && pn.enabled) {
      const numVal = (pn.startAt || 1) + idx;
      const totVal = (pn.startAt || 1) + total - 1;
      let label = String(numVal);
      if (pn.format === "1 / N") label = numVal + " / " + totVal;
      else if (pn.format === "Page 1 of N") label = "Page " + numVal + " of " + totVal;

      const font = await getStdFont(outDoc, fontCache, "sans", false, false);
      const sz = Math.max(8, Math.min(24, pn.size || 10));
      const col = parseHexRgb(pn.color || "#334155", PDFLib);
      const tw = font.widthOfTextAtSize(label, sz);
      const pos = pn.position || "bottom-center";
      const y = pos.startsWith("top") ? pageH - 24 : 16;
      let x = (pageW - tw) / 2;
      if (pos.endsWith("right")) x = pageW - tw - 24;
      else if (pos.endsWith("left")) x = 24;
      pdfPage.drawText(label, { x, y, size: sz, font, color: col });
    }
  }

  /**
   * Build edited PDF preserving original vector content when compression is none/lossless.
   * When compression is high/medium/low and renderPageJpeg is provided, re-encodes pages at controlled DPI/JPEG quality.
   */
  async function buildEditedPdf(docModel, opts) {
    const PDFLib = getPDFLib();
    const exportOpts = opts || {};
    const allPages = (docModel && docModel.pages) || [];
    if (!allPages.length) throw new Error("No pages to export");

    const selectedIndices = parsePageRange(exportOpts.pageRange || "all", allPages.length);
    const compMode = (exportOpts.compression && exportOpts.compression.mode) || "lossless";
    const outDoc = await PDFLib.PDFDocument.create();
    const loadedSources = new Map();
    const fontCache = {};
    const imgCache = {};

    const marginPt = Math.max(0, (exportOpts.marginMm || 0) * MM_TO_PT);
    const scaleMode = exportOpts.scaleMode || "fit";

    const isRasterCompress = ["high", "medium", "low"].includes(compMode) && typeof exportOpts.renderPageJpeg === "function";
    const compPresets = {
      high: { dpi: 180, quality: 0.84 },
      medium: { dpi: 130, quality: 0.65 },
      low: { dpi: 88, quality: 0.45 }
    };

    for (let k = 0; k < selectedIndices.length; k++) {
      const pIdx = selectedIndices[k];
      if (exportOpts.onProgress) exportOpts.onProgress(k + 1, selectedIndices.length);
      const pDesc = allPages[pIdx];
      const baseRot = pDesc.rotation || 0;
      const oddRot = (baseRot % 180 + 180) % 180 !== 0;
      const uprightW = oddRot ? pDesc.heightPt : pDesc.widthPt;
      const uprightH = oddRot ? pDesc.widthPt : pDesc.heightPt;
      const target = resolveTargetPageSize(uprightW, uprightH, exportOpts);

      if (isRasterCompress) {
        const preset = compPresets[compMode];
        const jpgBytes = await exportOpts.renderPageJpeg(pIdx, preset.dpi, preset.quality);
        const emb = await outDoc.embedJpg(jpgBytes);
        const newPg = outDoc.addPage([target.w, target.h]);
        const availW = Math.max(10, target.w - 2 * marginPt);
        const availH = Math.max(10, target.h - 2 * marginPt);
        const s = scaleMode === "fill"
          ? Math.max(availW / emb.width, availH / emb.height)
          : Math.min(availW / emb.width, availH / emb.height);
        const dw = emb.width * s, dh = emb.height * s;
        newPg.drawImage(emb, { x: (target.w - dw) / 2, y: (target.h - dh) / 2, width: dw, height: dh });
        await applyWatermarkAndPageNumber(outDoc, newPg, target.w, target.h, k, selectedIndices.length, exportOpts, fontCache);
        continue;
      }

      // Vector-preserving path
      let outPage;
      const needsPlacementTransform =
        exportOpts.pageSize && exportOpts.pageSize !== "keep" ||
        marginPt > 0 ||
        (exportOpts.orientation && exportOpts.orientation !== "auto");

      if (pDesc.isBlank) {
        outPage = outDoc.addPage([target.w, target.h]);
        if (pDesc.blankColor && pDesc.blankColor !== "#ffffff") {
          outPage.drawRectangle({ x: 0, y: 0, width: target.w, height: target.h, color: parseHexRgb(pDesc.blankColor, PDFLib) });
        }
      } else {
        const srcEntry = docModel.sources[pDesc.sourceId];
        if (!srcEntry) throw new Error("Missing PDF source for page " + (pIdx + 1));
        let srcDoc = loadedSources.get(pDesc.sourceId);
        if (!srcDoc) {
          srcDoc = await PDFLib.PDFDocument.load(srcEntry.bytes, srcEntry.password ? { password: srcEntry.password } : {});
          loadedSources.set(pDesc.sourceId, srcDoc);
        }
        const [copied] = await outDoc.copyPages(srcDoc, [pDesc.sourcePageIndex]);
        const origRot = ((copied.getRotation().angle || 0) % 360 + 360) % 360;
        const deltaRot = ((pDesc.rotation || 0) % 360 + 360) % 360;
        const finalRot = (origRot + deltaRot) % 360;

        const mb = typeof copied.getMediaBox === "function" ? copied.getMediaBox() : { x: 0, y: 0 };
        const nonZeroOrigin = Math.abs(mb.x || 0) > 0.5 || Math.abs(mb.y || 0) > 0.5;
        const hasAnnots = pDesc.annotations && pDesc.annotations.length > 0;
        if (!needsPlacementTransform && finalRot === 0 && (!hasAnnots || !nonZeroOrigin)) {
          outPage = outDoc.addPage(copied);
        } else if (!needsPlacementTransform && !hasAnnots) {
          copied.setRotation(PDFLib.degrees(finalRot));
          outPage = outDoc.addPage(copied);
        } else {
          // Vector Form XObject preserves original vectors & fonts while normalizing orientation/scale/margins cleanly
          const embPage = await outDoc.embedPage(copied);
          const rawW = embPage.width, rawH = embPage.height;
          const srcOdd = finalRot === 90 || finalRot === 270;
          const natW = srcOdd ? rawH : rawW;
          const natH = srcOdd ? rawW : rawH;
          const pageDims = needsPlacementTransform ? target : { w: natW, h: natH };
          outPage = outDoc.addPage([pageDims.w, pageDims.h]);
          const availW = Math.max(10, pageDims.w - 2 * marginPt);
          const availH = Math.max(10, pageDims.h - 2 * marginPt);
          let s = 1;
          if (scaleMode === "actual") s = 1;
          else if (scaleMode === "fill") s = Math.max(availW / natW, availH / natH);
          else s = Math.min(availW / natW, availH / natH);

          const dwRaw = rawW * s, dhRaw = rawH * s;
          const cx = pageDims.w / 2, cy = pageDims.h / 2;
          let drawX = cx - dwRaw / 2, drawY = cy - dhRaw / 2, rotAngle = 0;
          if (finalRot === 90) { drawX = cx - dhRaw / 2; drawY = cy + dwRaw / 2; rotAngle = -90; }
          else if (finalRot === 180) { drawX = cx + dwRaw / 2; drawY = cy + dhRaw / 2; rotAngle = -180; }
          else if (finalRot === 270) { drawX = cx + dhRaw / 2; drawY = cy - dwRaw / 2; rotAngle = 90; }

          outPage.drawPage(embPage, {
            x: drawX,
            y: drawY,
            width: dwRaw,
            height: dhRaw,
            rotate: PDFLib.degrees(rotAngle)
          });
        }
      }

      const pgSize = outPage.getSize();
      await drawAnnotationsOnPage(outDoc, outPage, pDesc.annotations, pgSize.width, pgSize.height, fontCache, imgCache);
      await applyWatermarkAndPageNumber(outDoc, outPage, pgSize.width, pgSize.height, k, selectedIndices.length, exportOpts, fontCache);
    }

    if (exportOpts.metadata) {
      if (exportOpts.metadata.title) try { outDoc.setTitle(String(exportOpts.metadata.title)); } catch (e) {}
      if (exportOpts.metadata.author) try { outDoc.setAuthor(String(exportOpts.metadata.author)); } catch (e) {}
      if (exportOpts.metadata.subject) try { outDoc.setSubject(String(exportOpts.metadata.subject)); } catch (e) {}
    }

    if (exportOpts.password && exportOpts.password.userPassword) {
      outDoc.encrypt({
        userPassword: exportOpts.password.userPassword,
        ownerPassword: exportOpts.password.ownerPassword || exportOpts.password.userPassword,
        permissions: {
          printing: "highResolution",
          modifying: true,
          copying: true,
          annotating: true,
          fillingForms: true,
          contentAccessibility: true,
          documentAssembly: true
        }
      });
    }

    return outDoc.save({ useObjectStreams: compMode !== "none" });
  }

  async function splitPdfByRanges(docModel, rangeList, opts) {
    const out = [];
    for (let i = 0; i < rangeList.length; i++) {
      const rangeStr = rangeList[i].trim();
      if (!rangeStr) continue;
      const bytes = await buildEditedPdf(docModel, { ...(opts || {}), pageRange: rangeStr });
      out.push({ range: rangeStr, bytes });
    }
    return out;
  }

  async function imagesToPdfBytes(imageItems, pageOpts) {
    const PDFLib = getPDFLib();
    if (!imageItems || !imageItems.length) throw new Error("No images selected");
    const doc = await PDFLib.PDFDocument.create();
    const marginPt = Math.max(0, ((pageOpts && pageOpts.marginMm) || 10) * MM_TO_PT);
    const sizeKey = (pageOpts && pageOpts.pageSize) || "a4";
    const orient = (pageOpts && pageOpts.orientation) || "auto";

    for (const item of imageItems) {
      const emb = await embedAnnotationImage(doc, item.bytes || item.src);
      let w = emb.width, h = emb.height;
      if (sizeKey === "custom" && pageOpts.customWmm > 20 && pageOpts.customHmm > 20) {
        w = pageOpts.customWmm * MM_TO_PT; h = pageOpts.customHmm * MM_TO_PT;
      } else if (PAGE_PRESETS[sizeKey]) {
        w = PAGE_PRESETS[sizeKey].w; h = PAGE_PRESETS[sizeKey].h;
      }
      if (orient === "auto" && sizeKey !== "keep") {
        if ((emb.width > emb.height && h > w) || (emb.height > emb.width && w > h)) {
          const t = w; w = h; h = t;
        }
      } else if (orient === "portrait" && w > h) { const t = w; w = h; h = t; }
      else if (orient === "landscape" && h > w) { const t = w; w = h; h = t; }

      const pg = doc.addPage([w, h]);
      const availW = Math.max(10, w - 2 * marginPt), availH = Math.max(10, h - 2 * marginPt);
      const s = (pageOpts && pageOpts.scaleMode === "fill")
        ? Math.max(availW / emb.width, availH / emb.height)
        : Math.min(availW / emb.width, availH / emb.height);
      const dw = emb.width * s, dh = emb.height * s;
      pg.drawImage(emb, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
    }
    return doc.save({ useObjectStreams: true });
  }

  function getCompressionStats(origBytesLen, outBytesLen) {
    const orig = Math.max(0, Number(origBytesLen) || 0);
    const out = Math.max(0, Number(outBytesLen) || 0);
    const saved = orig - out;
    const pct = orig > 0 ? Math.round((saved / orig) * 100) : 0;
    return { origBytes: orig, outBytes: out, savedBytes: saved, reductionPct: pct };
  }

  return {
    MM_TO_PT,
    PAGE_PRESETS,
    hasPdfSignature,
    parsePageRange,
    classifyPdfError,
    inspectPdfBytes,
    getCompressionStats,
    buildEditedPdf,
    splitPdfByRanges,
    imagesToPdfBytes
  };
});
