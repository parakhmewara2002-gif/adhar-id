(function (root, factory) {
  const cv = root.AdahCV || (typeof require === "function" ? require("./cv.js") : null);
  const api = factory(cv);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahImg = api;
})(typeof window !== "undefined" ? window : globalThis, function (CV) {
  "use strict";

  const MAX_FILE_BYTES = 50 * 1024 * 1024;
  const ENH_OFF = {
    on: false,
    sharp: 1.5,
    level: 1,
    contrast: 1.15,
    bright: 0,
    sat: 1,
    shadowGamma: 1,
    gray: false,
    inkSaver: false,
    auto: true
  };

  function parseHexRgbColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // Reject SVG & non-raster types for canvas/privacy safety
  const isImg = f => {
    if (!f) return false;
    const tp = (f.type || "").toLowerCase();
    const nm = (f.name || "").toLowerCase();
    if (tp === "image/svg+xml" || /\.svgz?$/i.test(nm)) return false;
    return /^image\//.test(tp) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(nm);
  };

  function sniffUnsafeTextHeader(u8) {
    if (!u8 || !u8.length) return false;
    let start = 0;
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) start = 3;
    const lim = Math.min(u8.length, start + 256);
    let text = "";
    for (let i = start; i < lim; i++) {
      const ch = u8[i];
      if (ch === 0) continue;
      if (ch >= 32 && ch < 127) text += String.fromCharCode(ch).toLowerCase();
      else if (ch === 9 || ch === 10 || ch === 13) text += " ";
    }
    const trimmed = text.trimStart();
    return /^(<\?xml|<svg\b|<!doctype\b|<html\b|<script\b|<iframe\b|<object\b|<embed\b|javascript:)/.test(trimmed);
  }

  async function isSafeRasterFile(f) {
    if (!isImg(f)) return false;
    if (typeof f.size === "number" && (f.size <= 0 || f.size > MAX_FILE_BYTES)) return false;
    try {
      if (typeof f.slice === "function") {
        const head = new Uint8Array(await f.slice(0, 512).arrayBuffer());
        if (sniffUnsafeTextHeader(head)) return false;
      }
    } catch (e) {}
    return true;
  }

  function isHeicNameOrType(f) {
    if (!f) return false;
    return /^image\/(heic|heif)/i.test(f.type || "") || /\.(heic|heif)$/i.test(f.name || "");
  }

  function hasHeifBrand(u8) {
    if (!u8 || u8.length < 16) return false;
    if (u8[4] !== 0x66 || u8[5] !== 0x74 || u8[6] !== 0x79 || u8[7] !== 0x70) return false;
    const brand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]).toLowerCase();
    return ["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heis", "hevs"].includes(brand);
  }

  // Scan candidate JPEG streams, skipping EXIF thumbnails (<45KB) cleanly
  function findLargeEmbeddedJpeg(u8) {
    let i = 0;
    while (i < u8.length - 4) {
      if (u8[i] === 0xff && u8[i + 1] === 0xd8 && u8[i + 2] === 0xff) {
        let j = i + 3;
        while (j < u8.length - 1) {
          if (u8[j] === 0xff && u8[j + 1] === 0xd9) {
            const len = j + 2 - i;
            if (len > 45000) return u8.subarray(i, j + 2);
            break;
          }
          j++;
        }
        i += 3;
      } else {
        i++;
      }
    }
    return null;
  }

  function isAllowedImageUrl(src) {
    if (typeof src !== "string") return false;
    const s = src.trim();
    if (!s || /[\x00-\x1f\x7f]/.test(s)) return false;
    if (/^blob:/i.test(s)) return true;
    if (/^data:image\/(png|jpe?g|webp|gif|bmp|avif);base64,/i.test(s)) return true;
    try {
      const base = (typeof location !== "undefined" && location.origin && location.origin !== "null") ? location.origin : "http://localhost";
      const parsed = new URL(s, base);
      return parsed.origin === base;
    } catch (e) {
      return false;
    }
  }

  function loadHtmlImage(src) {
    return new Promise((resolve, reject) => {
      if (!isAllowedImageUrl(src)) {
        reject(new Error("disallowed_url_scheme"));
        return;
      }
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("decode_failed"));
      im.src = src;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    if (typeof canvas.convertToBlob === "function") {
      return canvas.convertToBlob({ type: type || "image/jpeg", quality: quality || 0.93 });
    }
    return new Promise((resolve, reject) => {
      canvas.toBlob(b => b ? resolve(b) : reject(new Error("toBlob_failed")), type || "image/jpeg", quality || 0.93);
    });
  }

  async function decodeImageFile(file) {
    if (!isImg(file)) {
      return { ok: false, isHeic: false, name: file ? file.name : "", reason: "unsupported_type" };
    }
    if (typeof file.size === "number" && file.size > MAX_FILE_BYTES) {
      return { ok: false, isHeic: false, name: file.name || "photo", reason: "too_large" };
    }
    try {
      if (typeof file.slice === "function") {
        const sniff = new Uint8Array(await file.slice(0, 512).arrayBuffer());
        if (sniffUnsafeTextHeader(sniff)) {
          return { ok: false, isHeic: false, name: file.name || "photo", reason: "unsupported_type" };
        }
      }
    } catch (e) {}
    const url = URL.createObjectURL(file);
    try {
      const im = await loadHtmlImage(url);
      if (im.naturalWidth > 0 && im.naturalHeight > 0) {
        return { ok: true, src: url, img: im };
      }
    } catch (e) {}

    if (typeof createImageBitmap === "function") {
      let bmp = null;
      let jpgUrl = null;
      try {
        bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
        const maxD = 2400;
        const sc = Math.min(1, maxD / Math.max(bmp.width, bmp.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(bmp.width * sc));
        c.height = Math.max(1, Math.round(bmp.height * sc));
        const ctx = c.getContext("2d");
        ctx.drawImage(bmp, 0, 0, c.width, c.height);
        const blob = await canvasToBlob(c, "image/jpeg", 0.93);
        URL.revokeObjectURL(url);
        jpgUrl = URL.createObjectURL(blob);
        const im = await loadHtmlImage(jpgUrl);
        return { ok: true, src: jpgUrl, img: im };
      } catch (e) {
        if (jpgUrl) { try { URL.revokeObjectURL(jpgUrl); } catch (er) {} }
      } finally {
        if (bmp && typeof bmp.close === "function") {
          try { bmp.close(); } catch (e) {}
        }
      }
    }

    let heic = isHeicNameOrType(file);
    try {
      const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
      if (hasHeifBrand(head)) heic = true;
      if (heic && file.size > 60000 && file.size < 25 * 1024 * 1024) {
        const full = new Uint8Array(await file.arrayBuffer());
        const jpgBytes = findLargeEmbeddedJpeg(full);
        if (jpgBytes) {
          const jpgBlob = new Blob([jpgBytes], { type: "image/jpeg" });
          const jpgUrl = URL.createObjectURL(jpgBlob);
          try {
            const im = await loadHtmlImage(jpgUrl);
            if (im.naturalWidth >= 600 && im.naturalHeight >= 400) {
              URL.revokeObjectURL(url);
              return { ok: true, src: jpgUrl, img: im };
            }
          } catch (e) {}
          URL.revokeObjectURL(jpgUrl);
        }
      }
    } catch (e) {}

    URL.revokeObjectURL(url);
    return {
      ok: false,
      isHeic: heic,
      name: file.name || "photo",
      reason: heic ? "heic_unsupported" : "decode_failed"
    };
  }

  function boxBlur(src, w, h, r) {
    const rr = Math.max(0, r | 0);
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    if (rr === 0) { out.set(src); return out; }
    const k = 1 / (2 * rr + 1);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let a = 0;
      for (let x = -rr; x <= rr; x++) a += src[o + Math.min(w - 1, Math.max(0, x))];
      tmp[o] = a * k;
      for (let x = 1; x < w; x++) {
        a += src[o + Math.min(w - 1, x + rr)] - src[o + Math.max(0, x - rr - 1)];
        tmp[o + x] = a * k;
      }
    }
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let y = -rr; y <= rr; y++) a += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      out[x] = a * k;
      for (let y = 1; y < h; y++) {
        a += tmp[Math.min(h - 1, y + rr) * w + x] - tmp[Math.max(0, y - rr - 1) * w + x];
        out[y * w + x] = a * k;
      }
    }
    return out;
  }

  // Worker-safe pure pixel enhancer (operates on RGBA Uint8ClampedArray directly)
  function enhancePixels(d, w, h, e, forceBW) {
    const opt = e || ENH_OFF;
    const n = w * h;
    if (!n || !d || d.length < n * 4) return;
    const L = new Float32Array(n);
    let sumL = 0;
    for (let i = 0; i < n; i++) {
      const j = 4 * i;
      const al = d[j + 3] / 255;
      // Composite transparent pixels over white to prevent dark halos / black alpha crush
      const R = al < 1 ? d[j] * al + 255 * (1 - al) : d[j];
      const G = al < 1 ? d[j + 1] * al + 255 * (1 - al) : d[j + 1];
      const B = al < 1 ? d[j + 2] * al + 255 * (1 - al) : d[j + 2];
      const lum = 0.299 * R + 0.587 * G + 0.114 * B;
      L[i] = lum;
      sumL += lum;
    }
    const inMean = sumL / n;

    const isBW = !!(opt.gray || opt.inkSaver || forceBW);
    const isInk = !!(opt.inkSaver || forceBW);

    let lo = 0, hi = 255;
    if (opt.auto || isInk) {
      const hist = new Uint32Array(256);
      for (let i = 0; i < n; i++) hist[Math.min(255, Math.max(0, L[i] | 0))]++;
      let c = 0;
      lo = 0; hi = 255;
      const loCut = isInk ? 0.015 : 0.01;
      const hiCut = isInk ? 0.06 : 0.01;
      for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= n * loCut) { lo = v; break; } }
      c = 0;
      for (let v = 255; v >= 0; v--) { c += hist[v]; if (c >= n * hiCut) { hi = v; break; } }
      // Never stretch shadows down into black on dark scenes
      if (inMean < 75 && !isInk) lo = Math.min(lo, 6);
      if (hi - lo < 40) { lo = 0; hi = 255; }
    }

    const sc = 255 / Math.max(1, hi - lo);
    const div = [500, 300, 180][opt.level] || 300;
    const r = Math.max(1, Math.round(Math.max(w, h) / div));
    let B = boxBlur(L, w, h, r);
    B = boxBlur(B, w, h, r);

    const sharp = Math.max(0, Math.min(3.5, opt.on ? (Number(opt.sharp) || 0) : (isInk ? 1.4 : 0)));
    const contrast = Math.max(0.55, Math.min(1.9, opt.on ? (isInk ? Math.max(Number(opt.contrast) || 1, 1.28) : (Number(opt.contrast) || 1)) : (isInk ? 1.26 : 1)));
    const bright = Math.max(-55, Math.min(55, opt.on ? (isInk ? (Number(opt.bright) || 0) + 8 : (Number(opt.bright) || 0)) : (isInk ? 8 : 0)));
    const sat = (typeof opt.sat === "number" && !isBW) ? Math.max(0, Math.min(2.0, opt.sat)) : 1;
    const gamma = (opt.on && typeof opt.shadowGamma === "number" && isFinite(opt.shadowGamma))
      ? Math.max(0.55, Math.min(1.25, opt.shadowGamma))
      : 1;
    const useGamma = !isBW && Math.abs(gamma - 1) > 0.02;
    let gammaLut = null;
    if (useGamma) {
      gammaLut = new Float32Array(256);
      for (let v = 0; v < 256; v++) gammaLut[v] = 255 * Math.pow(v / 255, gamma);
    }
    const pivot = (!isBW && contrast > 1.02 && inMean < 95) ? Math.max(48, inMean) : 128;
    const bgRgb = opt.bgColor ? parseHexRgbColor(opt.bgColor) : null;
    const whiteClean = !!opt.whiteBgClean;

    for (let i = 0; i < n; i++) {
      const delta = sharp * (L[i] - B[i]) * sc;
      const j = 4 * i;
      const al = d[j + 3] / 255;
      if (isBW) {
        let V = ((L[i] - lo) * sc + delta - 128) * contrast + 128 + bright;
        if (isInk) {
          if (V >= 205) V = 255;
          else if (V > 165) V = 165 + (V - 165) * 2.25;
        }
        V = V < 0 ? 0 : V > 255 ? 255 : V;
        d[j] = d[j + 1] = d[j + 2] = V;
        d[j + 3] = 255;
      } else {
        // Use white-composited RGB channels matching L[i] so alpha=0 PNG pixels never turn black
        let cR = al < 1 ? d[j] * al + 255 * (1 - al) : d[j];
        let cG = al < 1 ? d[j + 1] * al + 255 * (1 - al) : d[j + 1];
        let cB = al < 1 ? d[j + 2] * al + 255 * (1 - al) : d[j + 2];
        if (gammaLut) {
          cR = gammaLut[Math.min(255, Math.max(0, cR | 0))];
          cG = gammaLut[Math.min(255, Math.max(0, cG | 0))];
          cB = gammaLut[Math.min(255, Math.max(0, cB | 0))];
        }
        let R = ((cR - lo) * sc + delta - pivot) * contrast + pivot + bright;
        let G = ((cG - lo) * sc + delta - pivot) * contrast + pivot + bright;
        let Bv = ((cB - lo) * sc + delta - pivot) * contrast + pivot + bright;
        if (sat !== 1) {
          const lum = 0.299 * R + 0.587 * G + 0.114 * Bv;
          R = lum + (R - lum) * sat;
          G = lum + (G - lum) * sat;
          Bv = lum + (Bv - lum) * sat;
        }
        const mx = Math.max(R, G, Bv), mn = Math.min(R, G, Bv);
        if (whiteClean && mn > 205 && (mx - mn) < 28) {
          R = 255; G = 255; Bv = 255;
        } else if (bgRgb && mn > 212 && (mx - mn) < 26) {
          R = bgRgb[0]; G = bgRgb[1]; Bv = bgRgb[2];
        }
        d[j] = R < 0 ? 0 : R > 255 ? 255 : R;
        d[j + 1] = G < 0 ? 0 : G > 255 ? 255 : G;
        d[j + 2] = Bv < 0 ? 0 : Bv > 255 ? 255 : Bv;
        d[j + 3] = 255;
      }
    }
  }

  function enhance(ctx, w, h, e, forceBW) {
    const id = ctx.getImageData(0, 0, w, h);
    enhancePixels(id.data, w, h, e, forceBW);
    ctx.putImageData(id, 0, 0);
  }

  /**
   * Local background illumination normalization for shadowed/uneven document scans & OCR.
   */
  function cleanDocumentPixels(d, w, h, opts) {
    const o = opts || {};
    const n = w * h;
    if (!n || !d || d.length < n * 4) return;
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      const al = d[j + 3] / 255;
      const R = al < 1 ? d[j] * al + 255 * (1 - al) : d[j];
      const G = al < 1 ? d[j + 1] * al + 255 * (1 - al) : d[j + 1];
      const B = al < 1 ? d[j + 2] * al + 255 * (1 - al) : d[j + 2];
      L[i] = 0.299 * R + 0.587 * G + 0.114 * B;
    }
    const rBg = Math.max(8, Math.min(48, Math.round(Math.max(w, h) / 26)));
    let bg = boxBlur(L, w, h, rBg);
    bg = boxBlur(bg, w, h, rBg);

    const isBW = !!o.bw;
    const isGray = !!(o.gray || isBW || o.ocr);
    const hiRatio = isBW ? 0.89 : (o.ocr ? 0.92 : 0.94);
    const loRatio = isBW ? 0.62 : (o.ocr ? 0.42 : 0.34);
    const denom = Math.max(0.12, hiRatio - loRatio);

    for (let i = 0; i < n; i++) {
      const j = i * 4;
      const bgVal = Math.max(42, bg[i] * 1.03);
      const ratio = L[i] / bgVal;
      let norm;
      if (ratio >= hiRatio) {
        norm = 254;
      } else if (ratio <= loRatio) {
        norm = isBW ? 14 : Math.max(12, Math.round((ratio / loRatio) * 65));
      } else {
        const t = (ratio - loRatio) / denom;
        const curved = isBW ? (t * t * (3 - 2 * t)) : Math.pow(t, 0.88);
        norm = Math.round(28 + curved * 226);
      }
      norm = Math.max(0, Math.min(255, norm));

      if (isGray) {
        d[j] = d[j + 1] = d[j + 2] = norm;
        d[j + 3] = 255;
      } else {
        const al = d[j + 3] / 255;
        const R = al < 1 ? d[j] * al + 255 * (1 - al) : d[j];
        const G = al < 1 ? d[j + 1] * al + 255 * (1 - al) : d[j + 1];
        const B = al < 1 ? d[j + 2] * al + 255 * (1 - al) : d[j + 2];
        const srcL = Math.max(10, L[i]);
        const paperBlend = ratio >= hiRatio ? 0.85 : 0;
        const gain = Math.max(0.45, Math.min(2.15, norm / srcL));
        d[j] = Math.max(0, Math.min(255, Math.round(R * gain * (1 - paperBlend) + 254 * paperBlend)));
        d[j + 1] = Math.max(0, Math.min(255, Math.round(G * gain * (1 - paperBlend) + 254 * paperBlend)));
        d[j + 2] = Math.max(0, Math.min(255, Math.round(B * gain * (1 - paperBlend) + 254 * paperBlend)));
        d[j + 3] = 255;
      }
    }
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas === "function" && typeof document === "undefined") {
      return new OffscreenCanvas(w, h);
    }
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }

  let warpPreviewCache = null;

  // Renders card with true native quad aspect ratio before applying rot/ang/zoom/pan
  function drawCard(ctx, img, w, h, p, grid, forceBW) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);

    const srcW = img.naturalWidth || img.width || 0;
    const srcH = img.naturalHeight || img.height || 0;
    if (!srcW || !srcH) return;

    if (p && p.quad && p.quad.length === 4 && CV) {
      const qKey = w + "x" + h + ":" + p.quad.map(pt => pt[0].toFixed(4) + "," + pt[1].toFixed(4)).join(";");
      const isPreview = Math.max(w, h) <= 900;
      let wc, natW, natH;
      if (isPreview && warpPreviewCache && warpPreviewCache.img === img && warpPreviewCache.key === qKey) {
        ({ wc, natW, natH } = warpPreviewCache);
      } else {
        const maxSrc = Math.min(1800, Math.max(w, h) * 2);
        const scaleSrc = Math.min(1, maxSrc / Math.max(srcW, srcH));
        const sw = Math.max(8, Math.round(srcW * scaleSrc));
        const sh = Math.max(8, Math.round(srcH * scaleSrc));
        const sc = makeCanvas(sw, sh);
        const sctx = sc.getContext("2d", { willReadFrequently: true });
        sctx.imageSmoothingEnabled = true;
        sctx.imageSmoothingQuality = "high";
        sctx.drawImage(img, 0, 0, sw, sh);
        const srcData = sctx.getImageData(0, 0, sw, sh).data;
        const quadPx = p.quad.map(([nx, ny]) => [nx * (sw - 1), ny * (sh - 1)]);

        const topLen = Math.hypot(quadPx[1][0] - quadPx[0][0], quadPx[1][1] - quadPx[0][1]);
        const botLen = Math.hypot(quadPx[2][0] - quadPx[3][0], quadPx[2][1] - quadPx[3][1]);
        const lftLen = Math.hypot(quadPx[3][0] - quadPx[0][0], quadPx[3][1] - quadPx[0][1]);
        const rgtLen = Math.hypot(quadPx[2][0] - quadPx[1][0], quadPx[2][1] - quadPx[1][1]);
        const qw = Math.max(16, (topLen + botLen) / 2);
        const qh = Math.max(16, (lftLen + rgtLen) / 2);
        const oddRot = (((p.rot || 0) % 4) + 4) % 2 === 1;
        const scaleOut = Math.min((oddRot ? h : w) / qw, (oddRot ? w : h) / qh);
        natW = Math.max(16, Math.round(qw * scaleOut));
        natH = Math.max(16, Math.round(qh * scaleOut));

        const warped = CV.warpPerspectivePixels(srcData, sw, sh, natW, natH, quadPx, 0, false);
        wc = makeCanvas(natW, natH);
        const wctx = wc.getContext("2d");
        const wid = wctx.createImageData(natW, natH);
        wid.data.set(warped);
        wctx.putImageData(wid, 0, 0);
        if (isPreview) warpPreviewCache = { img, key: qKey, wc, natW, natH };
      }

      const rot = (p.rot || 0) % 4;
      const odd = rot % 2 !== 0;
      const iw = odd ? natH : natW, ih = odd ? natW : natH;
      const s = Math.min(w / iw, h / ih) * (p.zoom || 1);
      ctx.save();
      ctx.translate(w / 2 + (p.ox || 0) * w, h / 2 + (p.oy || 0) * h);
      ctx.rotate((rot * 90 + (p.ang || 0)) * Math.PI / 180);
      ctx.scale(s, s);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(wc, -natW / 2, -natH / 2);
      ctx.restore();
    } else {
      const rot = (p && p.rot) || 0;
      const odd = rot % 2 !== 0;
      const iw = odd ? srcH : srcW;
      const ih = odd ? srcW : srcH;
      const s = Math.min(w / iw, h / ih) * ((p && p.zoom) || 1);
      ctx.save();
      ctx.translate(w / 2 + ((p && p.ox) || 0) * w, h / 2 + ((p && p.oy) || 0) * h);
      ctx.rotate((rot * 90 + ((p && p.ang) || 0)) * Math.PI / 180);
      ctx.scale(s, s);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, -srcW / 2, -srcH / 2);
      ctx.restore();
    }

    if ((p && p.enh && p.enh.on && !p.peek) || (forceBW && !(p && p.peek))) {
      enhance(ctx, w, h, p && p.enh, forceBW);
    }

    if (grid) {
      ctx.strokeStyle = "rgba(230,40,40,.6)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 8; i++) { ctx.moveTo(w * i / 8, 0); ctx.lineTo(w * i / 8, h); }
      for (let j = 1; j < 5; j++) { ctx.moveTo(0, h * j / 5); ctx.lineTo(w, h * j / 5); }
      ctx.stroke();
    }
  }

  function measurePixelStats(data, w, h) {
    const total = Math.max(1, w * h);
    if (!data || data.length < w * h * 4 || w < 1 || h < 1) {
      return {
        w: w || 0, h: h || 0, lumaMean: 0, p5: 0, p95: 0, spread: 0,
        sharpnessScore: 0, meanChroma: 0, skinRate: 0,
        blackRatio: 1, whiteRatio: 0, shadowClipRatio: 1, highlightClipRatio: 0,
        isGrayscale: true, hasAlpha: false
      };
    }
    const hist = new Uint32Array(256);
    const luma = new Float32Array(w * h);
    let sum = 0, chromaSum = 0, skinCnt = 0;
    let blackCnt = 0, whiteCnt = 0, shClip = 0, hiClip = 0, alphaCnt = 0;
    for (let i = 0, p = 0; i < w * h * 4; i += 4, p++) {
      const a = data[i + 3];
      if (a < 250) alphaCnt++;
      const al = a / 255;
      const r = al < 1 ? data[i] * al + 255 * (1 - al) : data[i];
      const g = al < 1 ? data[i + 1] * al + 255 * (1 - al) : data[i + 1];
      const b = al < 1 ? data[i + 2] * al + 255 * (1 - al) : data[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      chromaSum += (mx - mn);
      if (r > 75 && g > 35 && b > 18 && (mx - mn) > 12 && r >= g && r > b) skinCnt++;
      if (y < 8) blackCnt++;
      if (y > 250) whiteCnt++;
      if (y < 14) shClip++;
      if (y > 245) hiClip++;
      luma[p] = y;
      sum += y;
      hist[Math.min(255, Math.max(0, y | 0))]++;
    }
    const lumaMean = sum / total;
    const meanChroma = chromaSum / total;
    const skinRate = skinCnt / total;
    let acc = 0, p5 = 0, p95 = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.05) { p5 = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.05) { p95 = v; break; } }
    const spread = Math.max(0, p95 - p5);

    let lapSum = 0, lapCount = 0;
    for (let y = 1; y < h - 1; y += 2) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 2) {
        const idx = row + x;
        const avg4 = 0.25 * (luma[idx - 1] + luma[idx + 1] + luma[idx - w] + luma[idx + w]);
        lapSum += Math.abs(luma[idx] - avg4);
        lapCount++;
      }
    }
    const sharpnessScore = lapSum / Math.max(1, lapCount);

    return {
      w, h,
      lumaMean: Math.round(lumaMean * 10) / 10,
      p5, p95,
      spread: Math.round(spread * 10) / 10,
      sharpnessScore: Math.round(sharpnessScore * 10) / 10,
      meanChroma: Math.round(meanChroma * 10) / 10,
      skinRate: Math.round(skinRate * 1000) / 1000,
      blackRatio: Math.round((blackCnt / total) * 1000) / 1000,
      whiteRatio: Math.round((whiteCnt / total) * 1000) / 1000,
      shadowClipRatio: Math.round((shClip / total) * 1000) / 1000,
      highlightClipRatio: Math.round((hiClip / total) * 1000) / 1000,
      isGrayscale: meanChroma < 4,
      hasAlpha: alphaCnt > 0
    };
  }

  function sampleImageStats(im) {
    const iw = im ? (im.naturalWidth || im.width || 0) : 0;
    const ih = im ? (im.naturalHeight || im.height || 0) : 0;
    if (!iw || !ih) return measurePixelStats(null, 0, 0);
    const k = Math.min(1, 240 / Math.max(iw, ih));
    const W = Math.max(16, Math.round(iw * k));
    const H = Math.max(16, Math.round(ih * k));
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(im, 0, 0, W, H);
    return measurePixelStats(ctx.getImageData(0, 0, W, H).data, W, H);
  }

  function validateEnhancedOutput(origStats, outStats, enhOpts, forceBW) {
    const reasons = [];
    if (!outStats || outStats.w < 16 || outStats.h < 16) {
      reasons.push("invalid_dimensions");
      return { ok: false, reasons };
    }
    const isInkOrBW = !!(forceBW || (enhOpts && (enhOpts.inkSaver || enhOpts.gray)));
    const allowWhiteBg = !!(enhOpts && enhOpts.whiteBgClean);

    // 1. Nearly black / completely black check
    if (outStats.blackRatio > 0.90 && (!origStats || origStats.blackRatio < 0.85)) {
      reasons.push("black_output");
    } else if (origStats && origStats.lumaMean >= 16 && outStats.lumaMean < 12) {
      reasons.push("black_output");
    } else if (origStats && origStats.blackRatio >= 0.85 && outStats.lumaMean < origStats.lumaMean - 4) {
      reasons.push("nearly_black_darkened");
    }

    // 2. Unexpected brightness drop
    if (origStats && origStats.lumaMean < 115 && outStats.lumaMean < origStats.lumaMean - 8 && !isInkOrBW) {
      reasons.push("dark_photo_darkened");
    } else if (origStats && origStats.lumaMean >= 40 && origStats.lumaMean <= 200 && outStats.lumaMean < origStats.lumaMean * 0.58 && !isInkOrBW) {
      reasons.push("unexpected_brightness_drop");
    }

    // 3. Overexposed blown further
    if (origStats && origStats.lumaMean > 195 && outStats.lumaMean > origStats.lumaMean + 12 && !allowWhiteBg && !isInkOrBW) {
      reasons.push("overexposed_brightened");
    }

    // 4. Blank / solid corrupted output
    if (!isInkOrBW && !allowWhiteBg && outStats.whiteRatio > 0.985 && (!origStats || origStats.whiteRatio < 0.94)) {
      reasons.push("blank_output");
    }
    if (!isInkOrBW && origStats && origStats.spread > 14 && outStats.spread < 4) {
      reasons.push("flat_corrupt_output");
    }

    // 5. Excessive shadow / highlight clipping
    if (!isInkOrBW && origStats) {
      if ((outStats.shadowClipRatio - origStats.shadowClipRatio) > 0.28) reasons.push("excessive_shadow_clip");
      if (!allowWhiteBg && (outStats.highlightClipRatio - origStats.highlightClipRatio) > 0.35) reasons.push("excessive_highlight_clip");
    }

    // 6. Major loss of image details
    if (!isInkOrBW && origStats) {
      if (origStats.sharpnessScore > 3.5 && outStats.sharpnessScore < origStats.sharpnessScore * 0.22) {
        reasons.push("detail_loss");
      }
      if (origStats.spread > 24 && outStats.spread < origStats.spread * 0.30) {
        reasons.push("contrast_collapse");
      }
    }

    return { ok: reasons.length === 0, reasons };
  }

  function buildSafeRetryEnh(origStats, prevEnh, forceBW) {
    const isDark = !origStats || origStats.lumaMean < 95;
    const isBright = !!(origStats && origStats.lumaMean > 192);
    return {
      ...ENH_OFF,
      on: true,
      auto: false,
      gray: !!(forceBW || (prevEnh && prevEnh.gray)),
      inkSaver: !!(forceBW || (prevEnh && prevEnh.inkSaver)),
      level: 0,
      sharp: origStats && origStats.sharpnessScore >= 13 ? 0.25 : 0.55,
      contrast: isDark ? 1.03 : 1.05,
      bright: isDark ? 12 : (isBright ? -4 : 0),
      shadowGamma: isDark ? 0.80 : (isBright ? 1.04 : 1.0),
      sat: 1,
      whiteBgClean: false
    };
  }

  function autoParams(img) {
    if (!CV) return null;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return null;
    const k = Math.min(1, 240 / Math.max(iw, ih));
    const w = Math.max(8, Math.round(iw * k)), hh = Math.max(8, Math.round(ih * k));
    const c = makeCanvas(w, hh);
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, hh);
    const rgba = x.getImageData(0, 0, w, hh).data;
    const r = CV.detectCard(rgba, w, hh, 1.585);
    if (!r) return null;
    const p = CV.paramsFromRect(r, w, hh, iw, ih);
    if (p && p.quad && CV.validateQuad) {
      const qv = CV.validateQuad(p.quad, iw, ih, 1.585);
      if (!qv.ok) {
        // Invalid/distorted corners -> reject quad warp rather than silently distorting card
        p.quad = null;
        return null;
      }
    }
    return p;
  }

  function autoDoc(img) {
    if (!CV) return null;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return null;
    const k = Math.min(1, 240 / Math.max(iw, ih));
    const w = Math.max(8, Math.round(iw * k)), hh = Math.max(8, Math.round(ih * k));
    const c = makeCanvas(w, hh);
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, hh);
    const rgba = x.getImageData(0, 0, w, hh).data;
    const r = CV.detectCard(rgba, w, hh, 0);
    if (!r) return null;
    const res = CV.paramsUpright(r, w, hh, iw, ih);
    if (res && res.p && res.p.quad && CV.validateQuad) {
      const qv = CV.validateQuad(res.p.quad, iw, ih, 0);
      if (!qv.ok) return null;
    }
    if (res && (res.W < 16 || res.H < 16 || Math.max(res.W, res.H) / Math.min(res.W, res.H) > 4.2)) {
      return null;
    }
    return res;
  }

  function quadAreaNorm(q) {
    if (!Array.isArray(q) || q.length !== 4) return 1;
    let a = 0;
    for (let i = 0; i < 4; i++) {
      const p1 = q[i], p2 = q[(i + 1) % 4];
      a += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return Math.abs(a) * 0.5;
  }

  function padQuadNorm(quad, padFrac) {
    if (!Array.isArray(quad) || quad.length !== 4) return quad;
    const f = 1 + Math.max(0, Math.min(0.4, padFrac || 0.08));
    let cx = 0, cy = 0;
    for (let i = 0; i < 4; i++) { cx += quad[i][0]; cy += quad[i][1]; }
    cx *= 0.25; cy *= 0.25;
    return quad.map(pt => [
      Math.max(0, Math.min(1, +(cx + (pt[0] - cx) * f).toFixed(5))),
      Math.max(0, Math.min(1, +(cy + (pt[1] - cy) * f).toFixed(5)))
    ]);
  }

  function measureBorderClip(d, w, h) {
    if (!d || w < 24 || h < 24) return { clippedSides: 0, sides: {}, borderActivity: 0 };
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const lumAt = (x, y) => {
      const i = (y * w + x) * 4;
      return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    };
    const checkStrip = (x0, x1, y0, y1, horizontalEdge) => {
      let active = 0, tot = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x += 2) {
          tot++;
          const l0 = lumAt(x, y);
          // Tangential gradient ignores straight card border frame lines while detecting sliced text/content
          const lt = horizontalEdge ? lumAt(Math.min(w - 1, x + 2), y) : lumAt(x, Math.min(h - 1, y + 2));
          if (Math.abs(l0 - lt) > 22) active++;
        }
      }
      const rate = active / Math.max(1, tot);
      return { rate, clipped: rate >= 0.09 };
    };
    const top = checkStrip(Math.round(w * 0.08), Math.round(w * 0.92), 1, Math.min(h - 3, band), true);
    const bottom = checkStrip(Math.round(w * 0.08), Math.round(w * 0.92), Math.max(1, h - 2 - band), h - 2, true);
    const left = checkStrip(1, Math.min(w - 3, band), Math.round(h * 0.08), Math.round(h * 0.92), false);
    const right = checkStrip(Math.max(1, w - 2 - band), w - 2, Math.round(h * 0.08), Math.round(h * 0.92), false);
    const clippedSides = (top.clipped ? 1 : 0) + (bottom.clipped ? 1 : 0) + (left.clipped ? 1 : 0) + (right.clipped ? 1 : 0);
    const borderActivity = Number(((top.rate + bottom.rate + left.rate + right.rate) * 0.25).toFixed(3));
    return {
      clippedSides,
      sides: { top: top.clipped, bottom: bottom.clipped, left: left.clipped, right: right.clipped },
      borderActivity
    };
  }

  function inspectCutAndZoomGeometry(img, p, rw, rh, origStats) {
    const useP = p || { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 };
    const iw = img ? (img.naturalWidth || img.width || 0) : 0;
    const ih = img ? (img.naturalHeight || img.height || 0) : 0;
    if (!iw || !ih) {
      return { overZoom: false, overCut: false, tilted: false, quadAreaFrac: 1, clippedSides: 0, borderActivity: 0, tiltInfo: { angleDeg: 0, straightenDeg: 0, confidence: 0, edgeCount: 0 } };
    }
    const aspect = (rw && rh) ? (rw / rh) : (iw / ih);
    const pw = Math.min(260, Math.max(80, Math.round(rw || 240)));
    const ph = Math.max(50, Math.min(260, Math.round(pw / Math.max(0.25, aspect))));
    const sc = makeCanvas(pw, ph);
    const sctx = sc.getContext("2d", { willReadFrequently: true });
    drawCard(sctx, img, pw, ph, { ...useP, enh: null, peek: true }, false, false);
    const rgba = sctx.getImageData(0, 0, pw, ph).data;
    const clipInfo = measureBorderClip(rgba, pw, ph);
    const quadAreaFrac = (useP.quad && useP.quad.length === 4) ? quadAreaNorm(useP.quad) : 1;
    const tiltInfo = (CV && typeof CV.estimateTiltAngle === "function")
      ? CV.estimateTiltAngle(rgba, pw, ph)
      : { angleDeg: 0, straightenDeg: 0, confidence: 0, edgeCount: 0 };

    const z = Number(useP.zoom || 1);
    const ox = Math.abs(useP.ox || 0);
    const oy = Math.abs(useP.oy || 0);
    const overZoom = (z > 1.32 && clipInfo.clippedSides >= 2) ||
      (z > 1.75) ||
      ((ox > 0.14 || oy > 0.14) && clipInfo.clippedSides >= 1);
    const overCut = !!(useP.quad && (
      (quadAreaFrac < 0.20 && (!origStats || origStats.spread > 14)) ||
      (quadAreaFrac < 0.78 && clipInfo.clippedSides >= 2)
    ));
    const tilted = !!(tiltInfo && tiltInfo.confidence >= 0.40 && Math.abs(tiltInfo.straightenDeg) >= 1.8 && Math.abs(tiltInfo.straightenDeg) <= 28);

    return {
      overZoom,
      overCut,
      tilted,
      quadAreaFrac: Number(quadAreaFrac.toFixed(3)),
      clippedSides: clipInfo.clippedSides,
      borderActivity: clipInfo.borderActivity,
      tiltInfo
    };
  }

  function selfCorrectGeometry(img, p, rw, rh, origStats, targetRatio) {
    let cur = p ? { ...p } : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 };
    const iw = img ? (img.naturalWidth || img.width || rw) : rw;
    const ih = img ? (img.naturalHeight || img.height || rh) : rh;
    const geoFixes = [];
    const notes = [];

    // 1. Over-cut recovery (expand quad outward cleanly, or reset if tiny/heavily clipped)
    let g = inspectCutAndZoomGeometry(img, cur, rw, rh, origStats);
    if (g.overCut && cur.quad) {
      const expanded = padQuadNorm(cur.quad, 0.08);
      const qv = (CV && CV.validateQuad) ? CV.validateQuad(expanded, iw, ih, targetRatio || 0) : { ok: true };
      if (qv.ok) {
        const cand = { ...cur, quad: expanded };
        const gExp = inspectCutAndZoomGeometry(img, cand, rw, rh, origStats);
        if (!gExp.overCut && gExp.clippedSides < g.clippedSides) {
          cur = cand;
          g = gExp;
          geoFixes.push("overcut_expanded");
          notes.push("Auto-expanded tight cut");
        } else {
          const wider = padQuadNorm(cur.quad, 0.15);
          const qv2 = (CV && CV.validateQuad) ? CV.validateQuad(wider, iw, ih, targetRatio || 0) : { ok: true };
          const cand2 = qv2.ok ? { ...cur, quad: wider } : { ...cur, quad: null, zoom: 1, ox: 0, oy: 0 };
          const gWider = inspectCutAndZoomGeometry(img, cand2, rw, rh, origStats);
          if (qv2.ok && !gWider.overCut && gWider.quadAreaFrac >= 0.34) {
            cur = cand2;
            g = gWider;
            geoFixes.push("overcut_expanded");
            notes.push("Auto-expanded tight cut");
          } else {
            cur = { ...cur, quad: null, zoom: 1, ox: 0, oy: 0 };
            g = inspectCutAndZoomGeometry(img, cur, rw, rh, origStats);
            geoFixes.push("overcut_reset");
            notes.push("Tight cut relaxed to preserve edges");
          }
        }
      } else {
        cur = { ...cur, quad: null, zoom: 1, ox: 0, oy: 0 };
        g = inspectCutAndZoomGeometry(img, cur, rw, rh, origStats);
        geoFixes.push("overcut_reset");
        notes.push("Tight cut relaxed to preserve edges");
      }
    }

    // 2. Over-zoom recovery (dial zoom/pan back smoothly when over-magnified or clipping edges)
    if (g.overZoom) {
      const zStep = Math.max(1.0, Math.min(1.18, Number(((cur.zoom || 1) * 0.78).toFixed(2))));
      const candZoom = {
        ...cur,
        zoom: zStep,
        ox: Number(((cur.ox || 0) * 0.4).toFixed(3)),
        oy: Number(((cur.oy || 0) * 0.4).toFixed(3))
      };
      const gz = inspectCutAndZoomGeometry(img, candZoom, rw, rh, origStats);
      if (!gz.overZoom && gz.clippedSides <= 1) {
        cur = candZoom;
        g = gz;
      } else {
        cur = { ...cur, zoom: 1.0, ox: 0, oy: 0 };
        g = inspectCutAndZoomGeometry(img, cur, rw, rh, origStats);
      }
      geoFixes.push("overzoom_fixed");
      notes.push("Over-zoom backed off to " + Number((cur.zoom || 1).toFixed(2)) + "x");
    }

    // 3. Tilt recovery (straighten crooked/skewed photos and verify angle reduced)
    if (g.tilted && g.tiltInfo) {
      const tryAng = Math.max(-28, Math.min(28, Number(((cur.ang || 0) + g.tiltInfo.straightenDeg).toFixed(1))));
      const candTilt = { ...cur, ang: tryAng };
      const gt = inspectCutAndZoomGeometry(img, candTilt, rw, rh, origStats);
      const oldAbs = Math.abs(g.tiltInfo.straightenDeg);
      const newAbs = gt.tiltInfo ? Math.abs(gt.tiltInfo.straightenDeg) : 0;
      const newConf = gt.tiltInfo ? gt.tiltInfo.confidence : 0;
      if (newAbs <= oldAbs - 0.8 || newAbs < 1.8 || newConf < 0.35) {
        cur = candTilt;
        g = gt;
        geoFixes.push("tilt_fixed");
        notes.push("Straightened " + (g.tiltInfo ? Math.abs(Math.round(tryAng * 10) / 10) : Math.abs(tryAng)) + "°");
      }
    }

    return {
      p: cur,
      geoFixes,
      geoMsg: notes.join(" · "),
      inspection: g
    };
  }

  // Only analyzes orientation when card was actually detected (avoids false 180 flips on background clutter)
  function autoAnalyzeParamsOnly(img, enhOpts) {
    let p = null, detected = false;
    try { p = autoParams(img); detected = !!p; } catch (e) { p = null; }
    let enhUse = { ...ENH_OFF, ...(enhOpts && typeof enhOpts === "object" ? enhOpts : {}), on: true };
    let enhMetrics = null;
    if (enhOpts === "smart" || (enhOpts && enhOpts.smart)) {
      const q = analyzeQualityAndEnhanceParams(img, { allowWhiteBg: false });
      enhMetrics = q.metrics;
      enhUse = { ...q.params, ...(typeof enhOpts === "object" ? enhOpts : {}), on: true };
    }
    p = { ...(p || { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 }), enh: enhUse };

    let flipped180 = false, side = "unknown", confidence = 0, faceRegion = null;
    if (detected && CV && CV.analyzeCard) {
      try {
        const sw = 240, sh = 151;
        const sc = makeCanvas(sw, sh);
        const sctx = sc.getContext("2d", { willReadFrequently: true });
        drawCard(sctx, img, sw, sh, { ...p, enh: null, peek: true }, false, false);
        const rgba = sctx.getImageData(0, 0, sw, sh).data;
        const info = CV.analyzeCard(rgba, sw, sh);
        // Never turn a card over automatically: the upside-down guess flipped upright cards.
        // The user rotates 180 degrees by hand when a photo really is inverted.
        faceRegion = info.upsideDown
          ? (CV.detectFaceRegion ? CV.detectFaceRegion(rgba, sw, sh, info.side, false) : null)
          : (info.faceRegion || null);
        side = info.side;
        confidence = info.confidence;
      } catch (e) {}
    }

    // Self-correct over-cut, over-zoom, and tilt (both residual after quad warp or on full image)
    let geoFixes = [], geoMsg = "";
    try {
      const origStats = sampleImageStats(img);
      const sc = selfCorrectGeometry(img, p, 1200, 757, origStats, 1.585);
      p = sc.p;
      geoFixes = sc.geoFixes;
      geoMsg = sc.geoMsg;
    } catch (e) {}

    return { p, detected, flipped180, side, confidence, faceRegion, enhMetrics, geoFixes, geoMsg };
  }

  function smartAutoCutParams(img, targetRatio, enhOpts) {
    const isCardRatio = !targetRatio || Math.abs(targetRatio - 1.585) < 0.12;
    if (isCardRatio) {
      const rCard = autoAnalyzeParamsOnly(img, enhOpts || "smart");
      return { ...rCard, W: 1200, H: 757 };
    }
    let docRes = null;
    try { docRes = autoDoc(img); } catch (e) { docRes = null; }
    let enhUse = { ...ENH_OFF, ...(enhOpts && typeof enhOpts === "object" ? enhOpts : {}), on: true };
    let enhMetrics = null;
    if (!enhOpts || enhOpts === "smart" || (enhOpts && enhOpts.smart)) {
      const q = analyzeQualityAndEnhanceParams(img, { allowWhiteBg: false });
      enhMetrics = q.metrics;
      enhUse = { ...q.params, ...(typeof enhOpts === "object" ? enhOpts : {}), on: true };
    }
    const iw = img.naturalWidth || img.width || 800, ih = img.naturalHeight || img.height || 600;
    const k = Math.min(1, 1600 / Math.max(iw, ih));
    const W = docRes ? docRes.W : Math.max(16, Math.round(iw * k));
    const H = docRes ? docRes.H : Math.max(16, Math.round(ih * k));
    let baseP = { ...(docRes ? docRes.p : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 }), enh: enhUse };

    let geoFixes = [], geoMsg = "";
    try {
      const origStats = sampleImageStats(img);
      const sc = selfCorrectGeometry(img, baseP, W, H, origStats, targetRatio || 0);
      baseP = sc.p;
      geoFixes = sc.geoFixes;
      geoMsg = sc.geoMsg;
    } catch (e) {}

    return {
      detected: !!docRes,
      W,
      H,
      p: baseP,
      flipped180: false,
      side: "unknown",
      confidence: 0,
      faceRegion: null,
      enhMetrics,
      geoFixes,
      geoMsg
    };
  }

  function renderCanvasWithSafetySync(img, p, forceBW, outW, outH, opts) {
    const rw = Math.max(16, Math.round(outW || 1200));
    const rh = Math.max(16, Math.round(outH || 757));
    const origStats = sampleImageStats(img);
    if (!origStats || origStats.w < 1 || origStats.h < 1) {
      return {
        ok: false,
        canvas: null,
        p: { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: { ...ENH_OFF, on: false } },
        enhStatus: "rejected",
        enhMsg: "Invalid or corrupt source image — cannot process.",
        enhReasons: ["corrupt_source"],
        cropRejected: false,
        cropMsg: "",
        geoFixes: [],
        geoMsg: "",
        origStats
      };
    }

    let useP = p ? { ...p } : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 };
    let cropRejected = false;
    let cropMsg = "";
    let geoFixes = [];
    let geoMsg = "";

    // 1. Validate Auto Cut corners & crop pixels before applying enhancement
    if (opts && opts.validateCrop) {
      if (useP.quad && CV && CV.validateQuad) {
        const iw = img.naturalWidth || img.width || rw;
        const ih = img.naturalHeight || img.height || rh;
        let qv = CV.validateQuad(useP.quad, iw, ih, opts.targetRatio || 0);
        // Lamba/alag shape ka card: sirf ratio match na hone par cut mat todo, baaki checks pass hon to cut rakho
        if (!qv.ok && qv.reason === "aspect_mismatch") qv = CV.validateQuad(useP.quad, iw, ih, 0);
        if (!qv.ok) {
          useP = { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: null, enh: useP.enh };
          cropRejected = true;
          cropMsg = "Auto Cut corner validation failed (" + qv.reason + ") — original preserved";
        }
      }
      if (!cropRejected && (useP.quad || useP.zoom > 1.04 || useP.ox || useP.oy)) {
        const preC = makeCanvas(rw, rh);
        const preCtx = preC.getContext("2d", { willReadFrequently: true });
        drawCard(preCtx, img, rw, rh, { ...useP, enh: null, peek: true }, false, false);
        const preStats = measurePixelStats(preCtx.getImageData(0, 0, rw, rh).data, rw, rh);
        if ((preStats.blackRatio > 0.90 && origStats.blackRatio < 0.85) ||
            (preStats.whiteRatio > 0.97 && origStats.whiteRatio < 0.93) ||
            (preStats.spread < 4 && origStats.spread > 12)) {
          useP = { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: null, enh: useP.enh };
          cropRejected = true;
          cropMsg = "Auto Cut crop produced blank/flat area — original preserved";
        }
      }
    }

    // 1b. Self-aware Auto Fix for over-cut, over-zoom, and tilted photo when enabled
    if (!cropRejected && opts && opts.autoCorrectGeometry) {
      const sc = selfCorrectGeometry(img, useP, rw, rh, origStats, opts.targetRatio || 0);
      useP = sc.p;
      geoFixes = sc.geoFixes;
      geoMsg = sc.geoMsg;
    }

    // Measure baseline (cropped unenhanced) pixels so enhancement comparisons stay exact
    const baseC = makeCanvas(rw, rh);
    const baseCtx = baseC.getContext("2d", { willReadFrequently: true });
    drawCard(baseCtx, img, rw, rh, { ...useP, enh: null, peek: true }, false, false);
    const baseStats = measurePixelStats(baseCtx.getImageData(0, 0, rw, rh).data, rw, rh);

    const hasEnh = !!((useP.enh && useP.enh.on) || forceBW);
    if (!hasEnh) {
      return {
        ok: true,
        canvas: baseC,
        p: useP,
        enhStatus: "unchanged",
        enhMsg: cropRejected ? cropMsg : (geoMsg || ""),
        enhReasons: [],
        cropRejected,
        cropMsg,
        geoFixes,
        geoMsg,
        origStats: baseStats,
        outStats: baseStats
      };
    }

    // 2. Render enhanced output & validate actual output pixels
    const outC = makeCanvas(rw, rh);
    const outCtx = outC.getContext("2d", { willReadFrequently: true });
    drawCard(outCtx, img, rw, rh, useP, false, !!forceBW);
    if (opts && typeof opts._testPostRenderMutator === "function") {
      opts._testPostRenderMutator(outCtx, rw, rh);
    }
    const outStats = measurePixelStats(outCtx.getImageData(0, 0, rw, rh).data, rw, rh);
    const v1 = validateEnhancedOutput(baseStats, outStats, useP.enh, forceBW);
    if (v1.ok) {
      return {
        ok: true,
        canvas: outC,
        p: useP,
        enhStatus: "applied",
        enhMsg: cropRejected ? cropMsg : (geoMsg ? ("Enhancement verified · " + geoMsg + " ✓") : "Enhancement verified ✓"),
        enhReasons: [],
        cropRejected,
        cropMsg,
        geoFixes,
        geoMsg,
        origStats: baseStats,
        outStats
      };
    }

    // 3. Automatic gentler retry
    const retryEnh = buildSafeRetryEnh(baseStats, useP.enh, forceBW);
    const retryP = { ...useP, enh: retryEnh };
    const retryC = makeCanvas(rw, rh);
    const retryCtx = retryC.getContext("2d", { willReadFrequently: true });
    drawCard(retryCtx, img, rw, rh, retryP, false, !!forceBW);
    if (opts && typeof opts._testRetryMutator === "function") {
      opts._testRetryMutator(retryCtx, rw, rh);
    }
    const retryStats = measurePixelStats(retryCtx.getImageData(0, 0, rw, rh).data, rw, rh);
    const v2 = validateEnhancedOutput(baseStats, retryStats, retryEnh, forceBW);
    if (v2.ok) {
      return {
        ok: true,
        canvas: retryC,
        p: retryP,
        enhStatus: "retried",
        enhMsg: "Strong enhancement rejected (" + v1.reasons.join(", ") + "); gentle safe retry applied" + (geoMsg ? (" · " + geoMsg) : "") + " ✓",
        enhReasons: v1.reasons,
        cropRejected,
        cropMsg,
        geoFixes,
        geoMsg,
        origStats: baseStats,
        outStats: retryStats
      };
    }

    // 4. Both failed -> restore original unenhanced image safely
    const safeP = { ...useP, enh: { ...ENH_OFF, on: false } };
    return {
      ok: false,
      canvas: baseC,
      p: safeP,
      enhStatus: "rejected",
      enhMsg: "Enhancement failed safety check (" + v2.reasons.join(", ") + ") — original preserved",
      enhReasons: v2.reasons,
      cropRejected,
      cropMsg,
      geoFixes,
      geoMsg,
      origStats: baseStats,
      outStats: baseStats
    };
  }

  async function renderCardWithSafety(img, p, forceBW, outW, outH, opts) {
    const res = renderCanvasWithSafetySync(img, p, forceBW, outW, outH, opts);
    if (!res.canvas) {
      return { ...res, outUrl: null, blob: null };
    }
    const q = (opts && typeof opts.quality === "number") ? opts.quality : 0.94;
    const blob = await canvasToBlob(res.canvas, "image/jpeg", q);
    const outUrl = URL.createObjectURL(blob);
    return { ...res, blob, outUrl };
  }

  async function autoAnalyzeAndCropBlob(img, enhOpts, forceBW, safetyOpts) {
    const info = autoAnalyzeParamsOnly(img, enhOpts);
    const res = await renderCardWithSafety(img, info.p, !!forceBW, 1200, 757, {
      validateCrop: !!info.detected,
      targetRatio: 1.585,
      quality: 0.93,
      ...(safetyOpts || {})
    });
    const finalDetected = res.cropRejected ? false : info.detected;
    return {
      outUrl: res.outUrl,
      blob: res.blob,
      ...info,
      detected: finalDetected,
      p: res.p,
      enhStatus: res.enhStatus,
      enhMsg: res.enhMsg,
      enhReasons: res.enhReasons,
      cropRejected: res.cropRejected,
      cropMsg: res.cropMsg,
      geoFixes: res.geoFixes || info.geoFixes || [],
      geoMsg: res.geoMsg || info.geoMsg || "",
      outStats: res.outStats
    };
  }

  async function renderCardBlob(img, p, forceBW, outW, outH) {
    const res = await renderCardWithSafety(img, p, forceBW, outW, outH, { quality: 0.94 });
    return res.outUrl;
  }

  async function bakeDocBlob(src, forceBW, enhMode) {
    const im = await loadHtmlImage(src);
    let r = null;
    try { r = autoDoc(im); } catch (e) { r = null; }
    const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
    const W = r ? Math.min(1600, r.W) : Math.max(16, Math.round(im.naturalWidth * k));
    const H = r ? Math.min(1600, r.H) : Math.max(16, Math.round(im.naturalHeight * k));
    const baseEnh = (enhMode === "smart" || (!enhMode && !forceBW))
      ? analyzeQualityAndEnhanceParams(im, { allowWhiteBg: false }).params
      : { ...ENH_OFF, on: true };
    const p = {
      ...(r ? r.p : { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0 }),
      enh: { ...baseEnh, on: true, gray: !!forceBW, inkSaver: !!forceBW }
    };
    const res = await renderCardWithSafety(im, p, !!forceBW, W, H, { validateCrop: !!r, autoCorrectGeometry: true, quality: 0.92 });
    return res.outUrl;
  }

  async function bakeBwBlob(src) {
    const im = await loadHtmlImage(src);
    const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
    const W = Math.max(16, Math.round(im.naturalWidth * k));
    const H = Math.max(16, Math.round(im.naturalHeight * k));
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(im, 0, 0, W, H);
    // Apply B&W ink-saver without re-stacking aggressive contrast
    enhance(ctx, W, H, { ...ENH_OFF, on: false, gray: true, inkSaver: true, auto: true }, true);
    const blob = await canvasToBlob(c, "image/jpeg", 0.92);
    return URL.createObjectURL(blob);
  }

  const PHOTO_PRESETS = {
    a4grid: { label: "A4 Grid (1/2/4-Up)", wMm: 0, hMm: 0 },
    passport: { label: "Passport (35×45 mm)", wMm: 35, hMm: 45 },
    visa2x2: { label: "2×2 inch (50.8×50.8 mm)", wMm: 50.8, hMm: 50.8 },
    stamp: { label: "Stamp (25×30 mm)", wMm: 25, hMm: 30 },
    "4x6": { label: "4×6 inch (102×152 mm)", wMm: 101.6, hMm: 152.4 },
    "5x7": { label: "5×7 inch (127×178 mm)", wMm: 127, hMm: 177.8 },
    custom: { label: "Custom Size (mm)", wMm: 35, hMm: 45 }
  };

  function resolvePhotoGrid(np, pageWmm, pageHmm) {
    const pw = pageWmm || 210;
    const ph = pageHmm || 297;
    const margin = Math.max(0, Math.min(80, (np && typeof np.margin === "number") ? np.margin : 8));
    const presetKey = (np && np.preset && PHOTO_PRESETS[np.preset]) ? np.preset : "a4grid";
    if (presetKey === "a4grid") {
      const per = (np && [1, 2, 4].indexOf(np.per) >= 0) ? np.per : 1;
      const ncols = per === 4 ? 2 : 1;
      const nrows = per === 1 ? 1 : 2;
      const ng = per === 1 ? 0 : (typeof (np && np.gap) === "number" ? np.gap : 6);
      const ncw = Math.max(10, (pw - 2 * margin - (ncols - 1) * ng) / ncols);
      const nch = Math.max(10, (ph - 0.4 - 2 * margin - (nrows - 1) * ng) / nrows);
      return { preset: "a4grid", per, ncols, nrows, ng, ncw, nch };
    }
    const spec = PHOTO_PRESETS[presetKey];
    const reqW = presetKey === "custom" ? Math.max(15, Math.min(200, (np && np.customW) || 35)) : spec.wMm;
    const reqH = presetKey === "custom" ? Math.max(15, Math.min(280, (np && np.customH) || 45)) : spec.hMm;
    const availW = Math.max(15, pw - 2 * margin);
    const availH = Math.max(15, ph - 2 * margin);
    const ncw = Math.min(availW, reqW);
    const nch = Math.min(availH, reqH);
    const ng = Math.max(0, Math.min(30, (np && typeof np.gap === "number") ? np.gap : 4));
    const ncols = Math.max(1, Math.floor((availW + ng) / (ncw + ng)));
    const nrows = Math.max(1, Math.floor((availH + ng) / (nch + ng)));
    return { preset: presetKey, per: Math.max(1, ncols * nrows), ncols, nrows, ng, ncw, nch };
  }

  async function renderStudioPhotoWithSafety(src, adj) {
    const im = (typeof src === "string") ? await loadHtmlImage(src) : src;
    const iw = im.naturalWidth || im.width || 0, ih = im.naturalHeight || im.height || 0;
    const k = Math.min(1, 1400 / Math.max(1, iw, ih));
    const W = Math.max(16, Math.round(iw * k));
    const H = Math.max(16, Math.round(ih * k));
    const opt = {
      ...ENH_OFF,
      on: true,
      auto: false,
      sharp: (adj && typeof adj.sharp === "number") ? adj.sharp : 0,
      contrast: (adj && typeof adj.contrast === "number") ? adj.contrast : 1,
      bright: (adj && typeof adj.bright === "number") ? adj.bright : 0,
      sat: (adj && typeof adj.sat === "number") ? adj.sat : 1,
      shadowGamma: (adj && typeof adj.shadowGamma === "number") ? adj.shadowGamma : 1,
      gray: !!(adj && adj.gray),
      inkSaver: !!(adj && adj.inkSaver),
      whiteBgClean: !!(adj && adj.whiteBgClean),
      bgColor: (adj && adj.bgColor && adj.bgColor !== "#ffffff") ? adj.bgColor : ""
    };
    return renderCardWithSafety(im, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: opt }, !!opt.inkSaver, W, H, { quality: 0.92 });
  }

  async function renderStudioPhotoBlob(src, adj) {
    const res = await renderStudioPhotoWithSafety(src, adj);
    return res.outUrl;
  }

  function analyzeQualityAndEnhanceParams(im, opts) {
    const st = sampleImageStats(im);
    if (!st || st.w < 16 || st.h < 16) {
      return {
        metrics: { ...st, verdict: "Default" },
        params: { ...ENH_OFF, on: true, sharp: 0.8, contrast: 1.06, bright: 2, sat: 1.0, shadowGamma: 1.0 }
      };
    }
    const allowWhiteBg = !(opts && opts.allowWhiteBg === false);
    const { lumaMean, spread, sharpnessScore, meanChroma, skinRate, shadowClipRatio, highlightClipRatio, isGrayscale } = st;

    let sharp = 0.7, contrast = 1.05, bright = 0, sat = 1.0, shadowGamma = 1.0, level = 0, whiteBgClean = false, verdict = "Balanced";

    // Case 1: Already good, balanced, crisp photo -> avoid unnecessary modification
    if (sharpnessScore >= 13 && spread >= 130 && lumaMean >= 85 && lumaMean <= 182 && shadowClipRatio < 0.22 && highlightClipRatio < 0.22) {
      sharp = 0.2;
      contrast = 1.02;
      bright = 0;
      sat = (!isGrayscale && meanChroma < 16) ? 1.06 : 1.0;
      shadowGamma = 1.0;
      verdict = "Already Good · Minimal Polish";
    } else if (lumaMean < 65) {
      // Case 2: Very dark / nearly black photo -> lift shadows via safe gamma + bright, keep contrast very gentle so shadows never crush
      shadowGamma = lumaMean < 32 ? 0.66 : 0.78;
      bright = Math.round(Math.min(28, Math.max(12, (95 - lumaMean) * 0.42)));
      contrast = spread < 55 ? 1.06 : 1.02;
      sharp = sharpnessScore < 6 ? 1.1 : 0.45;
      sat = isGrayscale ? 1.0 : 1.04;
      verdict = lumaMean < 25 ? "Nearly Black · Safe Lift" : "Dark · Shadow Lift";
    } else if (st.whiteRatio > 0.35 && spread >= 70) {
      // Transparent/white-background cutout or scanned card -> preserve pure white paper, never tint background gray
      sharp = sharpnessScore < 8 ? 0.8 : 0.25;
      contrast = 1.03;
      bright = 0;
      shadowGamma = 1.0;
      sat = isGrayscale ? 1.0 : 1.03;
      whiteBgClean = false;
      verdict = "Clean Background · Safe";
    } else if (lumaMean > 192 || highlightClipRatio > 0.35) {
      // Case 3: Overexposed / washed bright photo -> never increase brightness
      shadowGamma = 1.06;
      bright = lumaMean > 215 ? -10 : -4;
      contrast = spread < 95 ? 1.12 : 1.04;
      sharp = sharpnessScore < 9 ? 1.0 : 0.35;
      sat = isGrayscale ? 1.0 : (meanChroma < 16 ? 1.06 : 1.0);
      whiteBgClean = false;
      verdict = "Bright / Highlight Safe";
    } else if (spread >= 195 && (shadowClipRatio > 0.18 || highlightClipRatio > 0.18)) {
      // Case 4: Already high-contrast photo -> avoid extra contrast clipping
      contrast = 1.0;
      bright = 0;
      shadowGamma = 1.0;
      sharp = sharpnessScore < 10 ? 0.9 : 0.3;
      sat = 1.0;
      verdict = "High-Contrast · Gentle Edge";
    } else {
      // Case 5: Dim / Soft / Low-contrast / Grayscale standard tuning
      if (sharpnessScore < 7.5) { sharp = 1.8; level = 1; verdict = "Soft · Detail Clarify"; }
      else if (sharpnessScore < 13) { sharp = 1.1; level = 0; verdict = "Mild Softness"; }
      else { sharp = 0.35; verdict = "Already Sharp"; }

      if (spread < 85) { contrast = 1.24; verdict = (verdict === "Balanced" || verdict === "Already Sharp") ? "Low Contrast Boost" : verdict; }
      else if (spread < 135) { contrast = 1.14; }
      else { contrast = 1.04; }

      if (lumaMean < 95) {
        shadowGamma = 0.86;
        bright = Math.round(Math.min(18, (116 - lumaMean) * 0.45));
        verdict = "Dim · Balanced Lift";
      }

      if (isGrayscale) sat = 1.0;
      else if (meanChroma < 18) sat = 1.12;
      else if (meanChroma > 55) sat = 1.0;
      else sat = 1.04;

      if (allowWhiteBg && lumaMean > 175 && spread > 75 && st.p95 > 218 && skinRate < 0.14) {
        whiteBgClean = true;
      }
    }

    return {
      metrics: {
        ...st,
        verdict
      },
      params: {
        ...ENH_OFF,
        on: true,
        auto: false,
        sharp: Math.round(sharp * 10) / 10,
        level,
        contrast: Math.round(contrast * 100) / 100,
        bright,
        sat: Math.round(sat * 100) / 100,
        shadowGamma: Math.round(shadowGamma * 100) / 100,
        whiteBgClean
      }
    };
  }

  return {
    ENH_OFF,
    PHOTO_PRESETS,
    resolvePhotoGrid,
    isImg,
    sniffUnsafeTextHeader,
    isSafeRasterFile,
    isHeicNameOrType,
    findLargeEmbeddedJpeg,
    decodeImageFile,
    loadHtmlImage,
    canvasToBlob,
    boxBlur,
    enhancePixels,
    cleanDocumentPixels,
    enhance,
    measurePixelStats,
    validateEnhancedOutput,
    buildSafeRetryEnh,
    renderCanvasWithSafetySync,
    renderCardWithSafety,
    renderStudioPhotoWithSafety,
    drawCard,
    autoParams,
    autoDoc,
    autoAnalyzeParamsOnly,
    smartAutoCutParams,
    padQuadNorm,
    inspectCutAndZoomGeometry,
    selfCorrectGeometry,
    analyzeQualityAndEnhanceParams,
    autoAnalyzeAndCropBlob,
    renderCardBlob,
    renderStudioPhotoBlob,
    bakeDocBlob,
    bakeBwBlob
  };
});
