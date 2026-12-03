"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");

const ROOT = path.resolve(__dirname, "..");
const CV = require(path.join(ROOT, "js/cv.js"));
const ImgOps = require(path.join(ROOT, "js/image-ops.js"));
const PDF = require(path.join(ROOT, "js/pdf.js"));
const St = require(path.join(ROOT, "js/state.js"));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("PASS:", name);
}
async function testAsync(name, fn) {
  await fn();
  passed++;
  console.log("PASS:", name);
}

function makeRGBA(w, h, r, g, b, aVal = 255) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    a[4 * i] = r; a[4 * i + 1] = g; a[4 * i + 2] = b; a[4 * i + 3] = aVal;
  }
  return a;
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function drawPoly(rgba, w, h, poly, colFn) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pointInPoly(x, y, poly)) {
        const [r, g, b] = colFn(x, y);
        const i = 4 * (y * w + x);
        rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
      }
    }
  }
}

function rotRect(cx, cy, rw, rh, deg) {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  return [[-rw / 2, -rh / 2], [rw / 2, -rh / 2], [rw / 2, rh / 2], [-rw / 2, rh / 2]].map(([x, y]) => [
    cx + x * c - y * s,
    cy + x * s + y * c
  ]);
}

async function main() {
  // 1. CV Geometry & Edge Cases
  test("CV: hullOf non-mutating and safe on 0/1/2 points", () => {
    const pts = [[10, 5], [2, 8], [10, 5]];
    const snap = JSON.stringify(pts);
    const H = CV.hullOf(pts);
    assert.strictEqual(JSON.stringify(pts), snap, "hullOf must not mutate input array");
    assert.strictEqual(CV.hullOf([]).length, 0);
    assert.strictEqual(CV.hullOf([[3, 4]]).length, 1);
    assert(H.length >= 1);
    assert.strictEqual(CV.minRect([]).area, 0);
  });

  test("CV: detectCard tilted 16 deg & near-45 deg", () => {
    const W = 240, H = 180;
    for (const deg of [16, 44]) {
      const img = makeRGBA(W, H, 35, 38, 42);
      drawPoly(img, W, H, rotRect(120, 90, 134, 84, deg), () => [244, 244, 246]);
      const r = CV.detectCard(img, W, H, 1.585);
      assert(r, "Detected at deg=" + deg);
      assert(Math.abs(r.cx - 120) < 8 && Math.abs(r.cy - 90) < 8);
    }
  });

  test("CV: detectCard glare, diagonal shadow, neutral shadow, similar bg, hand overlap, 3-edge closeup", () => {
    const W = 240, H = 180;

    // Glare
    let img = makeRGBA(W, H, 45, 50, 60);
    drawPoly(img, W, H, rotRect(120, 90, 136, 86, -8), (x, y) => Math.hypot(x - 145, y - 80) < 22 ? [255, 255, 255] : [225, 228, 232]);
    assert(CV.detectCard(img, W, H, 1.585), "Glare card");

    // Colored diagonal shadow
    img = makeRGBA(W, H, 120, 95, 70);
    drawPoly(img, W, H, rotRect(120, 90, 138, 87, 5), () => [245, 245, 245]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x + y * 0.7 < 165) {
      const i = 4 * (y * W + x); img[i] *= 0.48; img[i + 1] *= 0.48; img[i + 2] *= 0.48;
    }
    const rColSh = CV.detectCard(img, W, H, 1.585);
    assert(rColSh && Math.abs(rColSh.cx - 120) < 12, "Colored shadow");

    // Neutral gray shadow
    img = makeRGBA(W, H, 100, 100, 100);
    drawPoly(img, W, H, [[52, 46], [188, 50], [186, 136], [50, 132]], () => [242, 242, 242]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 120) {
      const i = 4 * (y * W + x); img[i] *= 0.55; img[i + 1] *= 0.55; img[i + 2] *= 0.55;
    }
    const rNeuSh = CV.detectCard(img, W, H, 1.585);
    assert(rNeuSh && Math.abs(rNeuSh.cx - 119) < 14, "Neutral shadow");

    // Similar beige background
    img = makeRGBA(W, H, 224, 214, 198);
    drawPoly(img, W, H, rotRect(120, 90, 140, 88, 3), (x, y) => y < 58 ? [245, 165, 90] : [242, 246, 252]);
    assert(CV.detectCard(img, W, H, 1.585), "Similar bg");

    // Overlapping hand/fingers
    img = makeRGBA(W, H, 50, 55, 65);
    drawPoly(img, W, H, rotRect(110, 90, 138, 87, -4), () => [244, 244, 248]);
    drawPoly(img, W, H, [[165, 72], [239, 68], [239, 118], [165, 108]], () => [205, 140, 110]);
    const rHand = CV.detectCard(img, W, H, 1.585);
    assert(rHand && rHand.cx < 130, "Hand overlap");

    // Tight close-up touching 3 borders
    img = makeRGBA(W, H, 30, 34, 40);
    drawPoly(img, W, H, [[0, 16], [239, 16], [239, 165], [0, 165]], () => [244, 246, 248]);
    assert(CV.detectCard(img, W, H, 1.585), "3-edge closeup should still detect");
  });

  test("CV: hollow C-shape rejection (solidity guard)", () => {
    const W = 240, H = 180;
    const img = makeRGBA(W, H, 30, 30, 30);
    // Thin hollow C-frame (not a filled card)
    drawPoly(img, W, H, [[40, 30], [200, 30], [200, 150], [40, 150]], () => [240, 240, 240]);
    drawPoly(img, W, H, [[58, 48], [200, 48], [200, 132], [58, 132]], () => [30, 30, 30]);
    const r = CV.detectCard(img, W, H, 1.585);
    assert(!r || r.solidity >= 0.65, "Hollow C-shape should not win with low solidity");
  });

  test("CV: perspective warp preserves caller quad correspondence & portrait aspect", () => {
    const W = 240, H = 180;
    const img = makeRGBA(W, H, 30, 34, 40);
    drawPoly(img, W, H, [[72, 48], [168, 48], [192, 132], [48, 132]], () => [245, 245, 248]);
    const r = CV.detectCard(img, W, H, 1.585);
    assert(r && r.quad && r.skew > 0.055);
    const p = CV.paramsFromRect(r, W, H, 1200, 900);
    assert(p.quad && p.quad.length === 4);

    // Distinct colored corners in portrait orientation (BL->TL is long vertical edge!)
    const sw = 200, sh = 240;
    const src = makeRGBA(sw, sh, 20, 20, 20);
    drawPoly(src, sw, sh, [[40, 20], [160, 20], [160, 220], [40, 220]], (x, y) => {
      if (y < 70) return [240, 40, 40]; // top edge of portrait quad is RED
      return [240, 240, 240];
    });
    // Caller rotates correspondence so [40, 220] -> TL, [40, 20] -> TR (putting RED at RIGHT!)
    const rotatedQuad = [[40, 220], [40, 20], [160, 20], [160, 220]];
    const warped = CV.warpPerspectivePixels(src, sw, sh, 120, 75, rotatedQuad, 0, false);
    // Left side of warped output should be WHITE, Right side should be RED
    const leftIdx = 4 * (37 * 120 + 20);
    const rightIdx = 4 * (37 * 120 + 105);
    assert(warped[leftIdx] > 210 && warped[leftIdx + 1] > 210, "Left should be white");
    assert(warped[rightIdx] > 210 && warped[rightIdx + 1] < 70, "Right should be red (preserved order)");
  });

  test("CV: 180-deg + Front/Back classification (Color & B&W) + small-dim guard", () => {
    const tiny = CV.analyzeCard(makeRGBA(4, 4, 255, 255, 255), 4, 4);
    assert.strictEqual(tiny.side, "unknown");
    assert.strictEqual(tiny.upsideDown, false);

    function makeCard(type, rot180, gray) {
      const W = 240, H = 151;
      const rgba = makeRGBA(W, H, 246, 246, 248);
      const put = (x0, y0, x1, y1, r, g, b) => {
        for (let y = Math.floor(y0 * H); y < Math.floor(y1 * H); y++)
          for (let x = Math.floor(x0 * W); x < Math.floor(x1 * W); x++) {
            const i = 4 * (y * W + x);
            if (gray) { const v = Math.round(0.3 * r + 0.59 * g + 0.11 * b); rgba[i] = rgba[i + 1] = rgba[i + 2] = v; }
            else { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; }
          }
      };
      if (type === "front") {
        put(0.05, 0.05, 0.95, 0.11, 245, 130, 32);
        put(0.05, 0.14, 0.95, 0.19, 19, 136, 8);
        put(0.07, 0.24, 0.30, 0.72, 195, 140, 110);
        for (let row = 0; row < 4; row++) {
          const y = 0.28 + row * 0.10;
          put(0.36, y, 0.74, y + 0.015, 25, 25, 25);
          put(0.36, y + 0.02, 0.70, y + 0.055, 120, 120, 120);
        }
        put(0.05, 0.86, 0.95, 0.89, 210, 40, 40);
      } else {
        put(0.05, 0.05, 0.95, 0.11, 245, 130, 32);
        put(0.05, 0.14, 0.95, 0.19, 19, 136, 8);
        for (let row = 0; row < 4; row++) {
          const y = 0.26 + row * 0.09;
          put(0.08, y, 0.48, y + 0.015, 20, 20, 20);
          put(0.08, y + 0.02, 0.45, y + 0.05, 125, 125, 125);
        }
        for (let y = Math.floor(0.24 * H); y < Math.floor(0.76 * H); y++)
          for (let x = Math.floor(0.58 * W); x < Math.floor(0.92 * W); x++) {
            const bit = (((x >> 1) * 7 + (y >> 1) * 13) ^ ((x >> 1) & (y >> 1))) & 1;
            const v = bit ? 15 : 245;
            const i = 4 * (y * W + x);
            rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
          }
        put(0.05, 0.86, 0.95, 0.89, 210, 40, 40);
      }
      if (rot180) {
        const out = new Uint8ClampedArray(rgba.length);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const s = 4 * ((H - 1 - y) * W + (W - 1 - x)), d = 4 * (y * W + x);
          out[d] = rgba[s]; out[d + 1] = rgba[s + 1]; out[d + 2] = rgba[s + 2]; out[d + 3] = 255;
        }
        return out;
      }
      return rgba;
    }

    for (const gray of [false, true]) {
      const fUp = CV.analyzeCard(makeCard("front", false, gray), 240, 151);
      const fDn = CV.analyzeCard(makeCard("front", true, gray), 240, 151);
      const bUp = CV.analyzeCard(makeCard("back", false, gray), 240, 151);
      const bDn = CV.analyzeCard(makeCard("back", true, gray), 240, 151);
      assert(!fUp.upsideDown && fUp.side === "front");
      assert(fDn.upsideDown && fDn.side === "front");
      assert(!bUp.upsideDown && bUp.side === "back");
      assert(bDn.upsideDown && bDn.side === "back");
    }
  });

  // 2. Image-ops Security, Alpha Safety, HEIC & Ink-saver
  test("ImgOps: SVG rejected, HEIC detected, embedded JPEG skips EXIF thumbnail", () => {
    assert.strictEqual(ImgOps.isImg({ type: "image/svg+xml", name: "x.svg" }), false, "SVG MIME rejected");
    assert.strictEqual(ImgOps.isImg({ type: "", name: "evil.svg" }), false, "SVG ext rejected");
    assert.strictEqual(ImgOps.isImg({ type: "image/jpeg", name: "a.jpg" }), true);
    assert.strictEqual(ImgOps.isHeicNameOrType({ name: "IMG.HEIC", type: "" }), true);

    // Fake file bytes: 200-byte EXIF thumbnail followed by 50KB primary JPEG stream
    const buf = new Uint8Array(60000);
    buf[100] = 0xff; buf[101] = 0xd8; buf[102] = 0xff; buf[150] = 0xff; buf[151] = 0xd9; // tiny thumb
    buf[500] = 0xff; buf[501] = 0xd8; buf[502] = 0xff; buf[52000] = 0xff; buf[52001] = 0xd9; // full image
    const found = ImgOps.findLargeEmbeddedJpeg(buf);
    assert(found && found.length === 52002 - 500, "Recovers full JPEG skipping small thumbnail");
  });

  test("ImgOps: enhancePixels handles alpha=0 without black halo & lifts inkSaver paper white", () => {
    const W = 40, H = 40;
    const data = makeRGBA(W, H, 210, 208, 200, 255);
    // Transparent border pixels at y=0 (alpha=0, rgb=0)
    for (let x = 0; x < W; x++) { data[4 * x] = 0; data[4 * x + 1] = 0; data[4 * x + 2] = 0; data[4 * x + 3] = 0; }
    // Dark text block in center
    for (let y = 15; y <= 22; y++) for (let x = 10; x <= 20; x++) {
      const i = 4 * (y * W + x); data[i] = 28; data[i + 1] = 28; data[i + 2] = 26;
    }
    ImgOps.enhancePixels(data, W, H, { ...ImgOps.ENH_OFF, on: true, gray: true, inkSaver: true }, true);
    assert.strictEqual(data[0], 255, "Transparent pixel composited onto white");
    assert.strictEqual(data[4 * (5 * W + 5)], 255, "Light background lifted to pure white");
    assert(data[4 * (18 * W + 15)] < 60, "Dark text preserved");
  });

  // 3. PDF Generation, Binary Structure, Text Alignment & Wrapping
  test("PDF: buildPdfFromJpegs multi-page structure, MediaBox, xref offsets, invalid JPEG rejection", () => {
    const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    const pdf = PDF.buildPdfFromJpegs([
      { width: 2100, height: 2970, jpegBytes: dummyJpeg },
      { width: 2100, height: 2970, jpegBytes: dummyJpeg, colorSpace: "DeviceGray" },
      { width: 2100, height: 2970, jpegBytes: dummyJpeg }
    ]);
    const text = Buffer.from(pdf).toString("latin1");
    assert(text.startsWith("%PDF-1.4"));
    assert(text.includes("/Count 3"));
    assert(text.includes("/MediaBox [0 0 595.2756 841.8898]"));
    assert(text.includes("/ColorSpace /DeviceGray"));
    assert(text.trimEnd().endsWith("%%EOF"));

    const m = text.match(/startxref\n(\d+)\n%%EOF/);
    const xrefPos = parseInt(m[1], 10);
    assert.strictEqual(text.slice(xrefPos, xrefPos + 4), "xref");
    const lines = text.slice(xrefPos).split("\n");
    for (let id = 1; id <= 11; id++) {
      const off = parseInt(lines[id + 2].slice(0, 10), 10);
      assert.strictEqual(text.slice(off, off + String(id).length + 6), id + " 0 obj");
    }

    assert.throws(() => PDF.buildPdfFromJpegs([{ width: 10, height: 10, jpegBytes: new Uint8Array([0, 1, 2]) }]));
  });

  await testAsync("PDF: exportAadhaarPdf resets textAlign=left after centered date/label & wraps long continuous text", async () => {
    const fills = [];
    const saved = [];
    const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    const fakeCtx = {
      fillStyle: "#000", strokeStyle: "#000", lineWidth: 1, font: "", textAlign: "left", textBaseline: "top",
      save() { saved.push({ textAlign: this.textAlign, textBaseline: this.textBaseline }); },
      restore() { const s = saved.pop(); if (s) { this.textAlign = s.textAlign; this.textBaseline = s.textBaseline; } },
      fillRect() {}, strokeRect() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {},
      translate() {}, rotate() {}, drawImage() {},
      measureText(str) { return { width: str.length * 14 }; }, // ~14px per char
      fillText(str, x, y) { fills.push({ str, x, y, textAlign: this.textAlign }); }
    };
    const origDoc = global.document;
    const origImg = global.Image;
    global.Image = class {
      set src(v) { this.naturalWidth = 1200; this.naturalHeight = 757; setTimeout(() => this.onload && this.onload(), 0); }
    };
    global.document = {
      createElement(tag) {
        if (tag === "canvas") {
          return {
            width: 0, height: 0,
            getContext: () => fakeCtx,
            toBlob: cb => cb({ arrayBuffer: async () => dummyJpeg.buffer })
          };
        }
        return {};
      }
    };
    try {
      const pdfBytes = await PDF.exportAadhaarPdf({
        items: [{ uid: "u1", src: "blob:fake1", rot: 0, dx: 0, dy: 0, label: "VeryLongLabelThatMustBeTruncatedWithEllipsisBecauseItExceedsCardWidth123456789012345" }],
        show: [true], dw: [0], bw: 85.6, bh: 54, gx: 10, gy: 10, colsU: 2, perPage: 8, cnt: 1, topMm: 16,
        cut: true, showDate: true, today: "27/11/2026", showRuler100: true, bwInkSaver: false,
        texts: [{ id: 1, tab: "a", page: 0, t: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", x: 150, y: 50, sz: 14, b: true, font: "sans", color: "#000000" }],
        BW0: 85.6, BH0: 54
      });
      assert(pdfBytes.length > 100);
      const dateFill = fills.find(f => f.str.startsWith("Date:"));
      assert(dateFill && dateFill.textAlign === "center");
      const textFills = fills.filter(f => f.str.startsWith("AA"));
      assert(textFills.length >= 2, "Continuous no-space text wrapped into multiple lines: " + textFills.length);
      assert(textFills.every(f => f.textAlign === "left"), "Every text line must have textAlign=left!");
      const labelFill = fills.find(f => f.str.includes("VeryLongLabel"));
      assert(labelFill && labelFill.str.includes("…"), "Long card label truncated with ellipsis");

      // Second Pass / Text-Only Reprint check (skips cards, cutlines, ruler, label, date when passIncludeDate=false, shifts text)
      fills.length = 0;
      let draws = 0;
      const origDrawImg = fakeCtx.drawImage;
      fakeCtx.drawImage = (...a) => { draws++; return origDrawImg(...a); };
      await PDF.exportAadhaarPdf({
        items: [{ uid: "u1", src: "blob:fake1", rot: 0, dx: 0, dy: 0, label: "ShouldSkipLabel" }],
        show: [true], dw: [0], bw: 85.6, bh: 54, gx: 10, gy: 10, colsU: 2, perPage: 8, cnt: 1, topMm: 16,
        cut: true, showDate: true, today: "02/12/2026", showRuler100: true, bwInkSaver: false,
        texts: [{ id: 2, tab: "a", page: 0, t: "PASS2ONLY", x: 50, y: 80, sz: 14, b: true, font: "sans", color: "#000000" }],
        BW0: 85.6, BH0: 54,
        passMode: "text-only", passIncludeDate: false, passOx: 2.5, passOy: -1.5
      });
      assert.strictEqual(draws, 0, "Text-only pass must skip card drawImage calls");
      assert(!fills.some(f => f.str.startsWith("Date:")), "Text-only pass omits date when passIncludeDate=false");
      assert(!fills.some(f => f.str.includes("ShouldSkipLabel")), "Text-only pass omits card captions");
      const p2Text = fills.find(f => f.str === "PASS2ONLY");
      assert(p2Text && Math.abs(p2Text.x - 535) < 1 && Math.abs(p2Text.y - 799.94) < 1, "Text-only pass applies exact mm offset at 10px/mm: " + JSON.stringify(p2Text));

      fills.length = 0; draws = 0;
      await PDF.exportNormalPdf({
        npItems: [{ uid: "n1", src: "blob:fake1", rot: 0 }],
        np: { fit: "fit", per: 1, margin: 8, dpi: 254 },
        bwInkSaver: false, showRuler100: true,
        texts: [{ id: 3, tab: "n", page: 0, t: "NP_PASS2", x: 30, y: 40, sz: 14, b: false, font: "sans", color: "#000000" }],
        passMode: "text-only", passOx: 1, passOy: 2
      });
      assert.strictEqual(draws, 0, "Normal text-only pass must skip photo drawImage calls");
      const npText = fills.find(f => f.str === "NP_PASS2");
      assert(npText && Math.abs(npText.x - 320) < 1 && Math.abs(npText.y - 434.94) < 1, "Normal text-only pass shifts text cleanly: " + JSON.stringify(npText));

      // Per-box Normal Print transform isolation (boxScale, dx, dy, hidden) without altering sibling boxes
      const rects = [];
      let normalDraws = 0;
      fakeCtx.rect = (rx, ry, rw, rh) => rects.push({ rx, ry, rw, rh });
      fakeCtx.drawImage = () => { normalDraws++; };
      await PDF.exportNormalPdf({
        npItems: [
          { uid: "b0", src: "blob:fake1", rot: 0, boxScale: 1, dx: 0, dy: 0 },
          { uid: "b1", src: "blob:fake1", rot: 0, boxScale: 1.4, dx: 5, dy: -3 },
          { uid: "b2", src: "blob:fake1", rot: 0, boxScale: 1, hidden: true },
          { uid: "b3", src: "blob:fake1", rot: 0, boxScale: 1, dx: 0, dy: 0 }
        ],
        np: { fit: "fit", per: 4, margin: 8, dpi: 254 },
        bwInkSaver: false, showRuler100: false, texts: []
      });
      assert.strictEqual(normalDraws, 3, "Hidden normal box skipped; 3 visible boxes drawn");
      assert.strictEqual(rects.length, 3, "Each drawn normal box clips to its own computed bounds");
      const [b0, b1, b3] = rects;
      assert(Math.abs(b0.rw - b3.rw) < 0.5 && Math.abs(b0.rh - b3.rh) < 0.5, "Unresized sibling boxes retain identical dimensions");
      assert(Math.abs((b1.rw / b0.rw) - 1.4) < 0.02 && Math.abs((b1.rh / b0.rh) - 1.4) < 0.02, "Pinch-scaled box #2 scales proportionally (~1.4x) without shifting siblings");
      const cx0 = b0.rx + b0.rw / 2, cy0 = b0.ry + b0.rh / 2;
      const cx1 = b1.rx + b1.rw / 2, cy1 = b1.ry + b1.rh / 2;
      const dxDiffMm = (cx1 - (cx0 + (b0.rw / 10 + 6) * 10)) / 10;
      const dyDiffMm = (cy1 - cy0) / 10;
      assert(Math.abs(dxDiffMm - 5) < 0.3 && Math.abs(dyDiffMm + 3) < 0.3, "Shifted & resized box #2 maintains centered offset (+5, -3 mm)");

      // Box rotation & custom text boxW wrap + rotation in PDF export
      let rotateCalls = 0;
      fakeCtx.rotate = () => { rotateCalls++; };
      fills.length = 0;
      await PDF.exportNormalPdf({
        npItems: [{ uid: "r0", src: "blob:fake1", rot: 0, boxRot: 45 }],
        np: { fit: "fit", per: 1, margin: 8, dpi: 254 },
        bwInkSaver: false, showRuler100: false,
        texts: [{ id: 9, tab: "n", page: 0, t: "WORD1 WORD2 WORD3 WORD4 WORD5", x: 15, y: 20, sz: 12, boxW: 25, boxRot: 15, font: "sans", color: "#000000" }]
      });
      assert(rotateCalls >= 2, "Box rotation & text rotation invoke ctx.rotate cleanly in exportNormalPdf");
      assert(fills.filter(f => f.str.includes("WORD")).length >= 2, "Custom boxW wraps text lines in PDF export");
    } finally {
      global.document = origDoc;
      global.Image = origImg;
    }
  });

  // 4. State, Undo History, Storage Validation & Blob GC
  test("State: validation, separate history, undo/redo, blob GC", () => {
    const badStorage = {
      getItem(k) {
        if (k === St.LS_KEY) return "[1,2,3]";
        if (k === St.STAMPS_KEY) return '[null, 42, {"t":""}, {"t":"Valid Shop","color":"bad","sz":999}]';
        return null;
      }
    };
    assert.deepStrictEqual(St.loadSettings(badStorage), {});
    const stamps = St.loadStamps(badStorage);
    assert.strictEqual(stamps.length, 1);
    assert.strictEqual(stamps[0].t, "Valid Shop");
    assert.strictEqual(stamps[0].color, "#000000");
    assert.strictEqual(stamps[0].sz, 72);

    let h = St.createHistory({ items: [{ src: "blob:1" }], npItems: [] });
    h = St.commitHistory(h, d => ({ ...d, items: [{ src: "blob:2" }] }));
    assert.strictEqual(St.collectAllHistoryBlobs(h).size, 2, "Past blob:1 preserved for undo");
    h = St.undoHistory(h);
    assert.strictEqual(h.present.items[0].src, "blob:1");
    h = St.redoHistory(h);
    assert.strictEqual(h.present.items[0].src, "blob:2");
  });

  // 5. PWA & Script Dependency Integrity
  test("PWA & Architecture: sw.js assets exist, cache prefix scoped, index.html scripts ordered", () => {
    const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    assert(sw.includes("CACHE_PREFIX"), "Cache deletion must be scoped by CACHE_PREFIX");
    assert(sw.includes("k.startsWith(CACHE_PREFIX)"), "Never delete unrelated origin caches");
    assert(sw.includes("e.waitUntil(checkDiff)"), "Keep SW alive for update notification");

    const assetsMatch = sw.match(/const ASSETS = \[([\s\S]*?)\];/);
    assert(assetsMatch, "ASSETS list present in sw.js");
    const list = assetsMatch[1].match(/"([^"]+)"/g).map(s => s.replace(/"/g, "")).filter(s => s !== "./");
    for (const rel of list) {
      assert(fs.existsSync(path.join(ROOT, rel)), "SW asset exists on disk: " + rel);
    }

    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const order = ["react.bundle.js", "cv.js", "image-ops.js", "worker-client.js", "pdf.js", "state.js", "editor.js", "pdf-loader.js", "app.js"];
    let lastPos = -1;
    for (const s of order) {
      const idx = html.indexOf(s);
      assert(idx > lastPos, "Script load order valid for " + s);
      lastPos = idx;
    }

    const man = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
    assert(man.icons.every(ic => !ic.purpose.includes(" ")), "Separate 'any' and 'maskable' icons");

    // Verify every browser script exports its expected global when executed in order
    const vm = require("vm");
    const sandbox = {
      window: null,
      globalThis: null,
      self: null,
      document: {
        documentElement: { clientWidth: 400, clientHeight: 800, style: { setProperty() {} }, dataset: {} },
        scripts: [],
        head: { appendChild() {} },
        createElement: () => ({ style: {} }),
        getElementById: () => ({})
      },
      navigator: {},
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      matchMedia: () => ({ matches: false }),
      URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
      React: {
        createElement: () => ({}),
        Component: class {},
        memo: c => c,
        useState: v => [typeof v === "function" ? v() : v, () => {}],
        useRef: v => ({ current: v }),
        useEffect() {},
        useCallback: f => f,
        Fragment: Symbol("Fragment")
      },
      ReactDOM: { createRoot: () => ({ render() {} }) },
      PDFLib: require(path.join(ROOT, "js/vendor/pdf-lib.min.js")),
      pdfjsLib: {},
      setTimeout, clearTimeout, console, Intl, Uint8Array, Uint8ClampedArray, Uint32Array, Int32Array, Float32Array, Float64Array, Set, Map, Math, Date, JSON, Array, Object, Error, Promise
    };
    sandbox.window = sandbox.globalThis = sandbox.self = sandbox;
    for (const s of ["cv.js", "image-ops.js", "worker-client.js", "pdf.js", "state.js", "i18n.js", "editor.js", "pdf-loader.js", "app.js", "pdf-core.js", "pdf-viewer.js", "pdf-annotations.js", "pdf-editor.js", "ocr-scanner.js", "print-manager.js", "projects-db.js", "qr-barcode.js", "templates-studio.js", "batch-quality.js", "studio-hub.js"]) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js", s), "utf8"), sandbox, { filename: s });
    }
    assert(sandbox.AdahCV && sandbox.AdahCV.detectCard && sandbox.AdahCV.detectFaceRegion, "AdahCV global exported");
    assert(sandbox.AdahImg && sandbox.AdahImg.drawCard && sandbox.AdahImg.resolvePhotoGrid, "AdahImg global exported");
    assert(sandbox.AdahWorker && sandbox.AdahWorker.autoCard, "AdahWorker global exported");
    assert(sandbox.AdahPDF && sandbox.AdahPDF.exportAadhaarPdf, "AdahPDF global exported");
    assert(sandbox.AdahState && sandbox.AdahState.ErrorBoundary, "AdahState global exported");
    assert(sandbox.AdahI18n && sandbox.AdahI18n.t && sandbox.AdahI18n.DICT.hi, "AdahI18n global exported");
    assert(sandbox.AdahState.I && sandbox.AdahState.I.undo && sandbox.AdahState.I.print, "AdahState.I SVG icons exported");
    assert(sandbox.AdahEditor && sandbox.AdahEditor.Editor, "AdahEditor.Editor global exported");
    assert(sandbox.AdahPdfLoader && sandbox.AdahPdfLoader.ensurePdfEngines && sandbox.AdahPdfLoader.ensureModule, "AdahPdfLoader global exported");
    assert(sandbox.AdahPdfCore && sandbox.AdahPdfCore.buildEditedPdf && sandbox.AdahPdfCore.getCompressionStats, "AdahPdfCore global exported");
    assert(sandbox.AdahPdfViewer && sandbox.AdahPdfViewer.RenderQueue, "AdahPdfViewer global exported");
    assert(sandbox.AdahPdfAnnot && sandbox.AdahPdfAnnot.AnnotationLayer, "AdahPdfAnnot global exported");
    assert(sandbox.AdahPdfEditor && sandbox.AdahPdfEditor.PdfEditorApp, "AdahPdfEditor global exported");
    assert(sandbox.AdahScanner && sandbox.AdahScanner.ScannerStudio, "AdahScanner global exported");
    assert(sandbox.AdahPrintMgr && sandbox.AdahPrintMgr.PrintManagerStudio && sandbox.AdahPrintMgr.calculatePrintCost, "AdahPrintMgr global exported");
    assert(sandbox.AdahProjects && sandbox.AdahProjects.ProjectsStudio, "AdahProjects global exported");
    assert(sandbox.AdahCodes && sandbox.AdahCodes.encodeQrMatrix && sandbox.AdahCodes.encodeBarcode, "AdahCodes global exported");
    assert(sandbox.AdahTemplates && sandbox.AdahTemplates.TemplateDesignerStudio, "AdahTemplates global exported");
    assert(sandbox.AdahBatchLab && sandbox.AdahBatchLab.buildZipArchive && sandbox.AdahBatchLab.analyzeImageQualityPixels, "AdahBatchLab global exported");
    assert(sandbox.AdahStudioHub && sandbox.AdahStudioHub.StudioHubApp, "AdahStudioHub global exported");
  });

  // 6. PDF Editor Pro Core, Page Management, Annotations, Split/Merge, Encryption & Compression
  function makeTinyPng() {
    const zlib = require("zlib");
    function crc32(buf) {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      return (c ^ 0xffffffff) >>> 0;
    }
    function chunk(type, data) {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 4, "ascii");
      data.copy(out, 8);
      out.writeUInt32BE(crc32(out.slice(4, 8 + data.length)), 8 + data.length);
      return out;
    }
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4);
    ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
    return new Uint8Array(Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
  }

  global.PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
  const PdfCore = require(path.join(ROOT, "js/pdf-core.js"));

  await testAsync("PDF Editor: corrupt detection, mixed sizes, merge, reorder, rotate, split, annotations, encryption", async () => {
    // Corrupt document validation
    let corruptCaught = false;
    try {
      await PdfCore.inspectPdfBytes(new Uint8Array([1, 2, 3, 4, 5]));
    } catch (e) {
      corruptCaught = e.code === "INVALID_PDF";
    }
    assert(corruptCaught, "Corrupt non-PDF bytes rejected with INVALID_PDF");

    // Parse range helper
    assert.deepStrictEqual(PdfCore.parsePageRange("all", 5), [0, 1, 2, 3, 4]);
    assert.deepStrictEqual(PdfCore.parsePageRange("1,3-5", 5), [0, 2, 3, 4]);
    assert.deepStrictEqual(PdfCore.parsePageRange("2-4", 5), [1, 2, 3]);

    // Build two sample vector PDFs (mixed A4 + Letter)
    const d1 = await global.PDFLib.PDFDocument.create();
    const p1 = d1.addPage([595.28, 841.89]); // A4
    p1.drawText("Invoice Page 1 Vector Text", { x: 40, y: 780, size: 16 });
    const p2 = d1.addPage([612, 792]); // Letter
    p2.drawText("Letter Page 2 Vector Text", { x: 40, y: 740, size: 16 });
    const bytes1 = await d1.save();

    const d2 = await global.PDFLib.PDFDocument.create();
    const p3 = d2.addPage([419.53, 595.28]); // A5
    p3.drawText("Merged A5 Page", { x: 30, y: 550, size: 14 });
    const bytes2 = await d2.save();

    const m1 = await PdfCore.inspectPdfBytes(bytes1);
    const m2 = await PdfCore.inspectPdfBytes(bytes2);
    assert.strictEqual(m1.pageCount, 2);
    assert(Math.abs(m1.pagesMeta[1].widthPt - 612) < 1, "Mixed Letter width preserved");

    // Merge + reorder (A5 first, Letter rotated 90 deg, blank page, A4 with vector annotations + image)
    const docModel = {
      sources: { s1: { bytes: bytes1 }, s2: { bytes: bytes2 } },
      pages: [
        { id: "p_a5", sourceId: "s2", sourcePageIndex: 0, widthPt: m2.pagesMeta[0].widthPt, heightPt: m2.pagesMeta[0].heightPt, rotation: 0, isBlank: false, annotations: [] },
        { id: "p_let", sourceId: "s1", sourcePageIndex: 1, widthPt: m1.pagesMeta[1].widthPt, heightPt: m1.pagesMeta[1].heightPt, rotation: 90, isBlank: false, annotations: [] },
        { id: "p_blk", isBlank: true, widthPt: 595.28, heightPt: 841.89, rotation: 0, annotations: [] },
        {
          id: "p_a4", sourceId: "s1", sourcePageIndex: 0, widthPt: m1.pagesMeta[0].widthPt, heightPt: m1.pagesMeta[0].heightPt, rotation: 180, isBlank: false,
          annotations: [
            { id: "a1", type: "text", x: 0.1, y: 0.1, w: 0.3, h: 0.06, text: "Verified Overlay", fontSize: 14, fontFamily: "sans", color: "#1d4ed8", bold: true },
            { id: "a2", type: "rect", x: 0.1, y: 0.2, w: 0.2, h: 0.1, color: "#b91c1c", strokeWidth: 2 },
            { id: "a3", type: "circle", x: 0.4, y: 0.2, w: 0.15, h: 0.1, color: "#15803d", strokeWidth: 2 },
            { id: "a4", type: "arrow", x1: 0.2, y1: 0.4, x2: 0.6, y2: 0.5, color: "#1d4ed8", strokeWidth: 2.5 },
            { id: "a5", type: "highlight", x: 0.1, y: 0.6, w: 0.3, h: 0.04, color: "#facc15", opacity: 0.38 },
            { id: "a6", type: "draw", points: [[0.1, 0.7], [0.2, 0.72], [0.3, 0.75]], color: "#000000", strokeWidth: 2 }
          ]
        }
      ]
    };

    const mergedBytes = await PdfCore.buildEditedPdf(docModel, {
      pageSize: "keep",
      watermark: { enabled: true, text: "DRAFT", size: 42, opacity: 0.2, angle: 35, color: "#64748b" },
      pageNumbers: { enabled: true, format: "Page 1 of N", position: "bottom-center", startAt: 1, size: 10 },
      password: { enabled: true, userPassword: "open123", ownerPassword: "own" }
    });
    assert(PdfCore.hasPdfSignature(mergedBytes), "Merged encrypted output has valid %PDF- header");

    // Password-protected rejection without password
    let blockedPwd = false;
    try {
      await PdfCore.inspectPdfBytes(mergedBytes);
    } catch (e) {
      blockedPwd = e.code === "PASSWORD_REQUIRED" || e.code === "INCORRECT_PASSWORD";
    }
    assert(blockedPwd, "Password-protected PDF blocks open without password");

    // Wrong password rejected
    let wrongPwd = false;
    try {
      await PdfCore.inspectPdfBytes(mergedBytes, "wrong");
    } catch (e) {
      wrongPwd = e.code === "INCORRECT_PASSWORD" || e.code === "PASSWORD_REQUIRED";
    }
    assert(wrongPwd, "Wrong password rejected");

    // Correct password opens & verifies mixed rotated dims (Letter rotated 90 => ~792x612)
    const unlockedMeta = await PdfCore.inspectPdfBytes(mergedBytes, "open123");
    assert.strictEqual(unlockedMeta.pageCount, 4);
    assert(Math.abs(unlockedMeta.pagesMeta[1].widthPt - 792) < 1 && Math.abs(unlockedMeta.pagesMeta[1].heightPt - 612) < 1, "90-deg rotated Letter page swapped physical dimensions");

    // Split by ranges
    const parts = await PdfCore.splitPdfByRanges(docModel, ["1-2", "3-4"], { compression: { mode: "lossless" } });
    assert.strictEqual(parts.length, 2);
    const sp1 = await PdfCore.inspectPdfBytes(parts[0].bytes);
    const sp2 = await PdfCore.inspectPdfBytes(parts[1].bytes);
    assert.strictEqual(sp1.pageCount, 2);
    assert.strictEqual(sp2.pageCount, 2);

    // Image -> PDF
    const pngBytes = makeTinyPng();
    const imgPdfBytes = await PdfCore.imagesToPdfBytes([{ name: "tiny.png", type: "image/png", bytes: pngBytes }], "a4", 10);
    const imgPdfMeta = await PdfCore.inspectPdfBytes(imgPdfBytes);
    assert.strictEqual(imgPdfMeta.pageCount, 1);

    // Compression / rasterize callback mode
    const fakeRenderJpg = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9]);
    const compBytes = await PdfCore.buildEditedPdf(docModel, {
      pageSize: "a4",
      pageRange: "1-2",
      compression: { mode: "medium" },
      renderPageJpeg: fakeRenderJpg
    });
    const compMeta = await PdfCore.inspectPdfBytes(compBytes);
    assert.strictEqual(compMeta.pageCount, 2);

    // Large multi-page PDF (50 pages) inspect & range extract
    const bigPdf = await global.PDFLib.PDFDocument.create();
    for (let k = 0; k < 50; k++) {
      const pg = bigPdf.addPage([595.28, 841.89]);
      pg.drawText("Page " + (k + 1), { x: 40, y: 780, size: 12 });
    }
    const bigBytes = await bigPdf.save();
    const bigMeta = await PdfCore.inspectPdfBytes(bigBytes);
    assert.strictEqual(bigMeta.pageCount, 50);

    // Rotated (/Rotate 90) + Non-zero MediaBox origin + Long wrapped WinAnsi text annotation
    const rotDoc = await global.PDFLib.PDFDocument.create();
    const rp = rotDoc.addPage([400, 600]);
    rp.setMediaBox(50, 50, 400, 600);
    rp.setRotation(global.PDFLib.degrees(90));
    rp.drawText("Pre-rotated 90 deg", { x: 80, y: 200, size: 14 });
    const rotBytes = await rotDoc.save();
    const rotMeta = await PdfCore.inspectPdfBytes(rotBytes);
    assert(Math.abs(rotMeta.pagesMeta[0].widthPt - 600) < 1 && Math.abs(rotMeta.pagesMeta[0].heightPt - 400) < 1, "Pre-rotated page dims");
    const rotModel = {
      sources: { sr: { bytes: rotBytes } },
      pages: [{
        id: "p_rot", sourceId: "sr", sourcePageIndex: 0,
        widthPt: rotMeta.pagesMeta[0].widthPt, heightPt: rotMeta.pagesMeta[0].heightPt,
        rotation: 0, isBlank: false,
        annotations: [{
          id: "at_wrap", type: "text", x: 0.1, y: 0.1, w: 0.25, h: 0.06,
          text: "LongContinuousUnbrokenToken_ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234567890_WrapTest",
          fontSize: 14, fontFamily: "sans", color: "#000000", bgColor: "#ffffff"
        }]
      }]
    };
    const rotOut = await PdfCore.buildEditedPdf(rotModel, { pageSize: "keep" });
    const rotOutMeta = await PdfCore.inspectPdfBytes(rotOut);
    assert.strictEqual(rotOutMeta.pageCount, 1);
    assert(Math.abs(rotOutMeta.pagesMeta[0].widthPt - 600) < 1, "Normalized rotated width preserved");
  });

  // 6b. Studio Modules: Face localization, Photo Print Presets, Compression Stats, Scanner, Print CSS, Projects DB
  await testAsync("Studio: Face region, Photo Presets, Metadata/Compression Stats, Print CSS, Projects CRUD & PIN hash", async () => {
    // Face region detection on synthetic front card with left-side skin block
    const cardFace = makeRGBA(240, 151, 245, 245, 245);
    for (let y = 40; y < 105; y++) {
      for (let x = 22; x < 72; x++) {
        const p = 4 * (y * 240 + x);
        cardFace[p] = 205; cardFace[p + 1] = 152; cardFace[p + 2] = 122; cardFace[p + 3] = 255;
      }
    }
    const fRes = CV.detectFaceRegion(cardFace, 240, 151, "front", false);
    assert(fRes.found && fRes.x < 0.25 && fRes.w > 0.08 && fRes.h > 0.15, "detectFaceRegion localizes left portrait");
    const fBack = CV.detectFaceRegion(cardFace, 240, 151, "back", false);
    assert(!fBack.found, "detectFaceRegion suppresses false hit on back card");

    // Photo studio grid presets
    const gPassport = ImgOps.resolvePhotoGrid({ preset: "passport", margin: 8, gap: 4 });
    assert.strictEqual(gPassport.ncw, 35);
    assert.strictEqual(gPassport.nch, 45);
    assert(gPassport.per >= 20, "Passport preset packs >=20 photos onto A4: " + gPassport.per);

    const gA4 = ImgOps.resolvePhotoGrid({ preset: "a4grid", per: 4, margin: 10 });
    assert.strictEqual(gA4.per, 4);
    assert.strictEqual(gA4.ncols, 2);

    // Compression stats & PDF metadata
    const mdDoc = await global.PDFLib.PDFDocument.create();
    mdDoc.addPage([595, 842]);
    mdDoc.setTitle("Studio Test PDF");
    mdDoc.setAuthor("Print Pro");
    const mdBytes = await mdDoc.save();
    const mdMeta = await PdfCore.inspectPdfBytes(mdBytes);
    assert.strictEqual(mdMeta.metadata.title, "Studio Test PDF");
    assert.strictEqual(mdMeta.metadata.author, "Print Pro");
    const cStats = PdfCore.getCompressionStats(2000, 1200);
    assert.strictEqual(cStats.savedBytes, 800);
    assert.strictEqual(cStats.reductionPct, 40);

    // Print CSS & Projects CRUD fallback + PIN SHA-256
    const Scanner = require(path.join(ROOT, "js/ocr-scanner.js"));
    const PrintMgr = require(path.join(ROOT, "js/print-manager.js"));
    const Projects = require(path.join(ROOT, "js/projects-db.js"));

    const ocrCap = Scanner.detectOfflineOcrCapability();
    assert(typeof ocrCap.hasTextDetector === "boolean" && typeof ocrCap.note === "string", "OCR capability reports truthfully");

    const css = PrintMgr.buildPrintCss({ paper: "a5", orient: "landscape", marginMm: 5, scaleMode: "100" }, 102);
    assert(css.includes("210mm 148mm") && css.includes("--print-scale"), "buildPrintCss generates @page & calibrated scale: " + css);

    // LocalStorage polyfill for Node Projects fallback test
    const lsStore = {};
    global.localStorage = {
      getItem: k => Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null,
      setItem: (k, v) => { lsStore[k] = String(v); },
      removeItem: k => { delete lsStore[k]; }
    };
    const saved = await Projects.saveProject({ name: "8-Up Shop Preset", mode: "aadhaar", settings: { bw: 85.6 } });
    let list = await Projects.listProjects();
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].name, "8-Up Shop Preset");
    await Projects.duplicateProject(saved.id);
    list = await Projects.listProjects();
    assert.strictEqual(list.length, 2);
    await Projects.renameProject(saved.id, "Renamed Preset");
    list = await Projects.listProjects();
    assert(list.some(p => p.name === "Renamed Preset"), "Project renamed");
    await Projects.deleteProject(saved.id);
    list = await Projects.listProjects();
    assert.strictEqual(list.length, 1);

    const h1 = await Projects.hashPinSha256("1234");
    const h2 = await Projects.hashPinSha256("1234");
    const h3 = await Projects.hashPinSha256("9999");
    assert(h1 && h1 === h2 && h1 !== h3, "Deterministic salted SHA-256 PIN hash");

    // 6c. QR/Barcode Strict Validation, Print Cost & Queue, Templates, Zip Archive, Quality Lab & i18n
    const Codes = require(path.join(ROOT, "js/qr-barcode.js"));
    const qr1 = Codes.encodeQrMatrix("https://example.org/studio", "Q");
    assert(qr1.size >= 21 && qr1.matrix.length === qr1.size, "QR matrix valid dimensions: " + qr1.size);
    assert.strictEqual(qr1.matrix[0][0], 1, "QR top-left finder outer corner black");
    assert.strictEqual(qr1.matrix[0][qr1.size - 1], 1, "QR top-right finder outer corner black");
    assert(Codes.checkContrastRatio("#000000", "#ffffff") > 20, "WCAG contrast helper valid");

    const ean13 = Codes.encodeBarcode("EAN-13", "590123412345");
    assert.strictEqual(ean13.value, "5901234123457", "EAN-13 check digit computed accurately");
    assert.strictEqual(ean13.bits.length, 95, "EAN-13 standard 95 modules");
    assert.throws(() => Codes.encodeBarcode("EAN-13", "5901234123450"), /check digit/i, "Bad EAN-13 check digit rejected");
    assert.throws(() => Codes.encodeBarcode("EAN-8", "123"), /7 or 8/i, "Invalid EAN-8 length rejected");
    const c128 = Codes.encodeBarcode("Code 128", "ADAH-99");
    assert(c128.bits.startsWith("11010010000"), "Code 128 Start B encoded");

    const cost = PrintMgr.calculatePrintCost({ paperPerSheet: 2, colorInkPerPage: 8, serviceFee: 5, sellPricePerPage: 25 }, { pages: 2, copies: 3, color: "color", duplex: false, paper: "a4" });
    assert.strictEqual(cost.totalPages, 6);
    assert.strictEqual(cost.paperCost, 12);
    assert.strictEqual(cost.totalCost, 65);
    assert.strictEqual(cost.estProfit, 85);

    const BatchLab = require(path.join(ROOT, "js/batch-quality.js"));
    const zipBytes = BatchLab.buildZipArchive([{ name: "hello.txt", bytes: new Uint8Array([72, 105]) }]);
    assert(zipBytes[0] === 0x50 && zipBytes[1] === 0x4b && zipBytes[2] === 0x03 && zipBytes[3] === 0x04, "Valid ZIP local header signature");
    const blankRgba = makeRGBA(64, 64, 250, 250, 250);
    const qBlank = BatchLab.analyzeImageQualityPixels(blankRgba, 64, 64, 85.6, 54, 400, 250, true);
    assert(qBlank.heuristic.isBlankLike === true && qBlank.measured.effectiveDpi < 150, "Quality Lab flags near-blank low-DPI test frame");

    const I18n = require(path.join(ROOT, "js/i18n.js"));
    assert.strictEqual(I18n.t("hi", "navHome"), "होम");
    assert.strictEqual(I18n.t("en", "navHome"), "Home");

    const Tpl = require(path.join(ROOT, "js/templates-studio.js"));
    const starter = Tpl.makeStarterTemplate();
    assert(starter.front.length >= 4 && starter.back.length >= 2, "Starter template valid");

    const Hub = require(path.join(ROOT, "js/studio-hub.js"));
    const bHash = await Hub.computeSha256Hex("backup-test");
    assert(bHash && bHash.length >= 8, "Backup SHA-256 helper works");

    // 6d. Smart Printer Calibration, Safe Area Warnings, Landscape PDF, Smart Quality Enhance & Offline OCR Status
    const profSample = PrintMgr.normalizeProfile({
      id: "p_test",
      name: "Canon Office",
      orient: "landscape",
      offsetXMm: 2.0,
      offsetYMm: -1.5,
      calMm: 101,
      feedSide: "face-up",
      feedEdge: "bottom-first",
      safeMargins: { top: 6, right: 6, bottom: 6, left: 6 },
      aadhaarCal: { ox: 1.0, oy: 0.5, calMm: 100.5, custom: true },
      normalCal: { ox: 0, oy: 0, calMm: 100, custom: false }
    });
    const cA = PrintMgr.getCalibrationForModule(profSample, "aadhaar");
    const cN = PrintMgr.getCalibrationForModule(profSample, "normal");
    assert.strictEqual(cA.isModuleOverride, true);
    assert.strictEqual(cA.ox, 1.0);
    assert.strictEqual(cA.oy, 0.5);
    assert.strictEqual(cN.isModuleOverride, false);
    assert.strictEqual(cN.ox, 2.0);
    assert.strictEqual(cN.oy, -1.5);

    const corrected = PrintMgr.applyMeasuredErrorCorrection({ ox: 1.0, oy: -1.0, calMm: 100 }, 2.5, -1.5, 99.0);
    assert.strictEqual(corrected.ox, -1.5);
    assert.strictEqual(corrected.oy, 0.5);
    assert.strictEqual(corrected.calMm, 99);

    const oobRes = PrintMgr.computePrintableAreaWarnings([
      { id: "badL", label: "Clip Left", x: 1, y: 20, w: 50, h: 30 },
      { id: "badR", label: "Clip Right", x: 260, y: 30, w: 40, h: 30 },
      { id: "ok", label: "Safe Item", x: 20, y: 20, w: 50, h: 30 }
    ], 297, 210, { top: 6, right: 6, bottom: 6, left: 6 });
    assert.strictEqual(oobRes.hasWarnings, true);
    assert.strictEqual(oobRes.warnings.length, 2);
    assert(oobRes.warnings[0].clampDx >= 4.9, "Clamps left clipped object rightwards: " + oobRes.warnings[0].clampDx);
    assert(oobRes.warnings[1].clampDx <= -8.9, "Clamps right clipped object leftwards: " + oobRes.warnings[1].clampDx);

    // Build Landscape A4 PDF page (297x210 mm in points = 841.8898 x 595.2756)
    const landJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const landPdfBytes = PDF.buildPdfFromJpegs([{
      width: 2970, height: 2100, jpegBytes: landJpg,
      pageW_pt: 297 * 72 / 25.4, pageH_pt: 210 * 72 / 25.4
    }]);
    const landPdfStr = Buffer.from(landPdfBytes).toString("latin1");
    assert(landPdfStr.includes("/MediaBox [0 0 841.8898 595.2756]"), "Landscape PDF MediaBox matches 297x210mm");

    // Smart quality enhancer differentiates sharp vs soft image pixels cleanly
    const mkMockImg = (w, h, fn) => ({
      naturalWidth: w,
      naturalHeight: h,
      _data: fn(w, h)
    });
    const softCanvas = {
      width: 64, height: 64,
      getContext() {
        const buf = new Uint8ClampedArray(64 * 64 * 4);
        for (let i = 0; i < buf.length; i += 4) { buf[i] = 180; buf[i + 1] = 175; buf[i + 2] = 155; buf[i + 3] = 255; }
        return {
          fillStyle: "#fff",
          fillRect() {},
          drawImage(im) { if (im && im._data) buf.set(im._data); },
          getImageData: () => ({ data: buf })
        };
      }
    };
    const origCreateEl = global.document ? global.document.createElement : null;
    if (!global.document) global.document = {};
    global.document.createElement = tag => tag === "canvas" ? softCanvas : (origCreateEl ? origCreateEl(tag) : {});
    const sharpIm = mkMockImg(64, 64, (w, h) => {
      const a = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = ((x + y) % 2 === 0) ? 235 : 35;
        const i = (y * w + x) * 4;
        a[i] = v; a[i + 1] = v; a[i + 2] = v; a[i + 3] = 255;
      }
      return a;
    });
    const softIm = mkMockImg(64, 64, (w, h) => {
      const a = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < a.length; i += 4) { a[i] = 160; a[i + 1] = 155; a[i + 2] = 148; a[i + 3] = 255; }
      return a;
    });
    const qSharp = ImgOps.analyzeQualityAndEnhanceParams(sharpIm);
    const qSoft = ImgOps.analyzeQualityAndEnhanceParams(softIm);
    assert(qSoft.params.sharp > qSharp.params.sharp, "Soft image gets higher sharpen boost than crisp image");
    assert(typeof qSoft.params.sat === "number" && qSoft.params.sat >= 1, "Soft/muted image receives saturation calibration");
    const smartPort = ImgOps.smartAutoCutParams(softIm, 35 / 45, "smart");
    assert(smartPort.p && smartPort.p.enh && smartPort.p.enh.on, "smartAutoCutParams enables quality-aware enhance");
    const quadUpright = CV.paramsUpright({
      cx: 120, cy: 90, L: 110, S: 150, ang: 0, skew: 0.14,
      quad: [[40, 20], [200, 30], [190, 160], [50, 150]]
    }, 240, 180, 1200, 900);
    assert(Array.isArray(quadUpright.p.quad) && quadUpright.p.quad.length === 4, "CV.paramsUpright preserves 4-corner quad for perspective warp");
    if (origCreateEl) global.document.createElement = origCreateEl; else delete global.document;

    // State keeps live Photo Enhancer preview blobs during GC
    const enhBlobs = St.collectBlobUrlsFromState({
      items: [],
      npItems: [{ uid: "p1", src: "blob:src1", enhSrc: "blob:enh1" }]
    });
    assert(enhBlobs.has("blob:enh1"), "collectBlobUrlsFromState tracks enhSrc blobs");

    // Bundled Offline OCR availability + simulated missing fallback
    const capBundled = Scanner.detectOfflineOcrCapability("hin+eng");
    assert.strictEqual(capBundled.mode, "bundled-tesseract");
    assert.deepStrictEqual(capBundled.missingPacks, []);
    globalThis.__TEST_DISABLE_BUNDLED_OCR__ = true;
    try {
      const cap0 = Scanner.detectOfflineOcrCapability("hin+eng");
      assert.strictEqual(cap0.mode, "model-missing");
      assert.deepStrictEqual(cap0.missingPacks, ["hin", "eng"]);
      Scanner.saveInstalledOcrModel("hin", { name: "hin.traineddata", sizeBytes: 1024 });
      const cap1 = Scanner.detectOfflineOcrCapability("hin");
      assert.deepStrictEqual(cap1.missingPacks, []);
    } finally {
      delete globalThis.__TEST_DISABLE_BUNDLED_OCR__;
    }

    delete global.localStorage;
  });

  // 6e. Smart Photo Enhancer Safety, Retry/Fallback & Auto Cut Validation
  test("Photo Enhancer & Auto Cut: adaptive tuning, pixel validation, retry/fallback & quad safety", () => {
    const createSoftwareCanvas = (initW = 128, initH = 96) => {
      const state = {
        width: initW,
        height: initH,
        _data: new Uint8ClampedArray(initW * initH * 4),
        ensureSize() {
          const need = Math.max(1, state.width | 0) * Math.max(1, state.height | 0) * 4;
          if (state._data.length !== need) state._data = new Uint8ClampedArray(need);
        },
        getContext() {
          let mat = [1, 0, 0, 1, 0, 0];
          const stack = [];
          const mul = (a, b) => [
            a[0] * b[0] + a[2] * b[1],
            a[1] * b[0] + a[3] * b[1],
            a[0] * b[2] + a[2] * b[3],
            a[1] * b[2] + a[3] * b[3],
            a[0] * b[4] + a[2] * b[5] + a[4],
            a[1] * b[4] + a[3] * b[5] + a[5]
          ];
          const parseColor = c => {
            if (c === "#fff" || c === "#ffffff") return [255, 255, 255, 255];
            if (c === "#000" || c === "#000000") return [0, 0, 0, 255];
            return [255, 255, 255, 255];
          };
          return {
            fillStyle: "#fff",
            strokeStyle: "#000",
            lineWidth: 1,
            imageSmoothingEnabled: true,
            imageSmoothingQuality: "high",
            save() { stack.push(mat.slice()); },
            restore() { if (stack.length) mat = stack.pop(); },
            translate(tx, ty) { mat = mul(mat, [1, 0, 0, 1, tx, ty]); },
            rotate(rad) {
              const cs = Math.cos(rad), sn = Math.sin(rad);
              mat = mul(mat, [cs, sn, -sn, cs, 0, 0]);
            },
            scale(sx, sy) { mat = mul(mat, [sx, 0, 0, sy, 0, 0]); },
            beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
            fillRect(x, y, w, h) {
              state.ensureSize();
              const [r, g, b, a] = parseColor(this.fillStyle);
              const cw = state.width | 0, ch = state.height | 0;
              const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
              const x1 = Math.min(cw, Math.ceil(x + w)), y1 = Math.min(ch, Math.ceil(y + h));
              for (let yy = y0; yy < y1; yy++) {
                for (let xx = x0; xx < x1; xx++) {
                  const i = (yy * cw + xx) * 4;
                  state._data[i] = r; state._data[i + 1] = g; state._data[i + 2] = b; state._data[i + 3] = a;
                }
              }
            },
            createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
            getImageData(sx = 0, sy = 0, sw = state.width, sh = state.height) {
              state.ensureSize();
              if (sx === 0 && sy === 0 && sw === state.width && sh === state.height) {
                return { width: sw, height: sh, data: new Uint8ClampedArray(state._data) };
              }
              const out = new Uint8ClampedArray(sw * sh * 4);
              const cw = state.width | 0, ch = state.height | 0;
              for (let yy = 0; yy < sh; yy++) {
                for (let xx = 0; xx < sw; xx++) {
                  const gx = sx + xx, gy = sy + yy;
                  if (gx >= 0 && gy >= 0 && gx < cw && gy < ch) {
                    const si = (gy * cw + gx) * 4, di = (yy * sw + xx) * 4;
                    out[di] = state._data[si]; out[di + 1] = state._data[si + 1];
                    out[di + 2] = state._data[si + 2]; out[di + 3] = state._data[si + 3];
                  }
                }
              }
              return { width: sw, height: sh, data: out };
            },
            putImageData(imgData, dx = 0, dy = 0) {
              state.ensureSize();
              const cw = state.width | 0, ch = state.height | 0;
              const iw = imgData.width | 0, ih = imgData.height | 0;
              for (let yy = 0; yy < ih; yy++) {
                for (let xx = 0; xx < iw; xx++) {
                  const gx = dx + xx, gy = dy + yy;
                  if (gx >= 0 && gy >= 0 && gx < cw && gy < ch) {
                    const si = (yy * iw + xx) * 4, di = (gy * cw + gx) * 4;
                    state._data[di] = imgData.data[si]; state._data[di + 1] = imgData.data[si + 1];
                    state._data[di + 2] = imgData.data[si + 2]; state._data[di + 3] = imgData.data[si + 3];
                  }
                }
              }
            },
            drawImage(im, dx, dy, dw, dh) {
              state.ensureSize();
              const sBuf = im && im._data;
              const sw = im && (im.naturalWidth || im.width) || 0;
              const sh = im && (im.naturalHeight || im.height) || 0;
              if (!sBuf || !sw || !sh) return;
              const dstW = dw != null ? dw : sw;
              const dstH = dh != null ? dh : sh;
              const [a, b, c, d, e, f] = mat;
              const det = a * d - b * c;
              if (Math.abs(det) < 1e-8) return;
              const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
              const ie = (c * f - d * e) / det, if_ = (b * e - a * f) / det;
              const cw = state.width | 0, ch = state.height | 0;
              for (let py = 0; py < ch; py++) {
                for (let px = 0; px < cw; px++) {
                  const lx = ia * (px + 0.5) + ic * (py + 0.5) + ie;
                  const ly = ib * (px + 0.5) + id * (py + 0.5) + if_;
                  const u = (lx - dx) / dstW;
                  const v = (ly - dy) / dstH;
                  if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
                  const sx = Math.min(sw - 1, Math.max(0, Math.floor(u * sw)));
                  const sy = Math.min(sh - 1, Math.max(0, Math.floor(v * sh)));
                  const si = (sy * sw + sx) * 4;
                  const di = (py * cw + px) * 4;
                  const al = sBuf[si + 3] / 255;
                  if (al >= 0.999) {
                    state._data[di] = sBuf[si]; state._data[di + 1] = sBuf[si + 1];
                    state._data[di + 2] = sBuf[si + 2]; state._data[di + 3] = 255;
                  } else if (al > 0) {
                    state._data[di] = Math.round(sBuf[si] * al + state._data[di] * (1 - al));
                    state._data[di + 1] = Math.round(sBuf[si + 1] * al + state._data[di + 1] * (1 - al));
                    state._data[di + 2] = Math.round(sBuf[si + 2] * al + state._data[di + 2] * (1 - al));
                    state._data[di + 3] = 255;
                  }
                }
              }
            }
          };
        }
      };
      return state;
    };

    const origDoc = global.document;
    global.document = {
      ...(origDoc || {}),
      createElement: tag => tag === "canvas" ? createSoftwareCanvas() : {}
    };

    try {
      const mkImg = (w, h, fn) => {
        const buf = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const [r, g, b, a = 255] = fn(x, y, w, h);
            const i = (y * w + x) * 4;
            buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = a;
          }
        }
        return { width: w, height: h, naturalWidth: w, naturalHeight: h, _data: buf };
      };

      // Case A: Balanced good sharp color photo -> minimal polish, no distortion
      const goodImg = mkImg(160, 100, (x, y) => {
        const hi = ((x % 4) < 2) ^ ((y % 4) < 2);
        return hi ? [208, 192, 178, 255] : [48, 64, 82, 255];
      });
      const qGood = ImgOps.analyzeQualityAndEnhanceParams(goodImg);
      assert.strictEqual(qGood.metrics.verdict, "Already Good · Minimal Polish");
      assert(qGood.params.sharp <= 0.25 && qGood.params.contrast <= 1.03, "Balanced photo gets minimal tweak");
      const rGood = ImgOps.renderCanvasWithSafetySync(goodImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qGood.params }, false, 160, 100);
      assert(rGood.ok && rGood.enhStatus === "applied", "Good photo passes output validation cleanly");
      assert(Math.abs(rGood.outStats.lumaMean - rGood.origStats.lumaMean) < 12, "Good photo brightness stays stable");

      // Case B: Very dark photo -> shadowGamma < 1, bright > 0, never darker
      const darkImg = mkImg(160, 100, (x, y) => {
        const tx = ((x + y) % 8 < 4) ? 14 : 0;
        return [24 + tx, 28 + tx, 34 + tx, 255];
      });
      const qDark = ImgOps.analyzeQualityAndEnhanceParams(darkImg);
      assert(qDark.params.shadowGamma < 0.85 && qDark.params.bright > 0 && qDark.params.contrast <= 1.06, "Dark photo gets safe shadow lift");
      const rDark = ImgOps.renderCanvasWithSafetySync(darkImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qDark.params }, false, 160, 100);
      assert(rDark.ok && rDark.outStats.lumaMean > rDark.origStats.lumaMean + 10, "Dark photo is visibly brightened, never crushed");

      // Case C: Nearly black photo -> never becomes darker or black-crushed
      const nearBlackImg = mkImg(160, 100, (x, y) => {
        const d = ((x * 3 + y * 5) % 10 === 0) ? 12 : 4;
        return [8 + d, 9 + d, 11 + d, 255];
      });
      const qNearBlack = ImgOps.analyzeQualityAndEnhanceParams(nearBlackImg);
      assert.strictEqual(qNearBlack.metrics.verdict, "Nearly Black · Safe Lift");
      const rNearBlack = ImgOps.renderCanvasWithSafetySync(nearBlackImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qNearBlack.params }, false, 160, 100);
      assert(rNearBlack.ok && rNearBlack.outStats.lumaMean >= rNearBlack.origStats.lumaMean, "Nearly black output never darkens");

      // Case D: Overexposed photo -> never increases brightness further
      const overImg = mkImg(160, 100, (x, y) => {
        const d = ((x + y) % 10 < 5) ? 0 : -22;
        return [245 + d, 238 + d, 228 + d, 255];
      });
      const qOver = ImgOps.analyzeQualityAndEnhanceParams(overImg);
      assert(qOver.params.bright < 0, "Overexposed photo never receives positive brightness");
      const rOver = ImgOps.renderCanvasWithSafetySync(overImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qOver.params }, false, 160, 100);
      assert(rOver.ok && rOver.outStats.lumaMean <= rOver.origStats.lumaMean + 1, "Overexposed output is not brightened further");

      // Case E: Low-contrast hazy photo -> spreads dynamic range safely
      const hazyImg = mkImg(160, 100, (x, y) => {
        const d = ((x % 20) < 10) ? 16 : -14;
        return [128 + d, 126 + d, 122 + d, 255];
      });
      const qHazy = ImgOps.analyzeQualityAndEnhanceParams(hazyImg);
      const rHazy = ImgOps.renderCanvasWithSafetySync(hazyImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qHazy.params }, false, 160, 100);
      assert(rHazy.ok && rHazy.outStats.spread > rHazy.origStats.spread, "Low-contrast hazy photo gains safe contrast spread");

      // Case F: High-contrast crisp photo with shadow/highlight extremes -> avoids extra contrast clip
      const hiConImg = mkImg(160, 100, x => {
        const m = x % 8;
        if (m < 2) return [6, 6, 8, 255];
        if (m < 6) return [128, 126, 124, 255];
        return [250, 249, 248, 255];
      });
      const qHiCon = ImgOps.analyzeQualityAndEnhanceParams(hiConImg);
      assert.strictEqual(qHiCon.params.contrast, 1.0);

      // Case G: Grayscale photo -> stays neutral grayscale with sat === 1
      const grayImg = mkImg(160, 100, (x, y) => {
        const v = (x % 12 < 6) ? 165 : 95;
        return [v, v, v, 255];
      });
      const qGray = ImgOps.analyzeQualityAndEnhanceParams(grayImg);
      assert.strictEqual(qGray.params.sat, 1.0);
      const rGray = ImgOps.renderCanvasWithSafetySync(grayImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qGray.params }, false, 160, 100);
      assert(rGray.ok && rGray.outStats.meanChroma < 2, "Grayscale photo stays neutral monochrome");

      // Case H: Transparent PNG -> white-composited, zero pure-black alpha=0 output
      const alphaImg = mkImg(160, 100, (x, y) => {
        const inBox = x >= 40 && x < 120 && y >= 20 && y < 80;
        return inBox ? [190, 120, 80, 255] : [0, 0, 0, 0];
      });
      const qAlpha = ImgOps.analyzeQualityAndEnhanceParams(alphaImg);
      const rAlpha = ImgOps.renderCanvasWithSafetySync(alphaImg, { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qAlpha.params }, false, 160, 100);
      assert(rAlpha.ok && rAlpha.outStats.blackRatio === 0, "Transparent PNG renders cleanly on white background without black pixels");

      // Case I: Corrupt / invalid dimensions -> clean safe rejection
      const corruptRes = ImgOps.renderCanvasWithSafetySync({ naturalWidth: 0, naturalHeight: 0 }, { rot: 0, zoom: 1, enh: qGood.params }, false, 160, 100);
      assert.strictEqual(corruptRes.ok, false);
      assert.strictEqual(corruptRes.enhStatus, "rejected");

      // Case J: Black first render triggers automatic gentle retry & double failure restores original
      const blackOutMutator = (ctx, rw, rh) => {
        const id = ctx.createImageData(rw, rh);
        for (let i = 3; i < id.data.length; i += 4) id.data[i] = 255; // all RGB=0 black
        ctx.putImageData(id, 0, 0);
      };
      const retryOk = ImgOps.renderCanvasWithSafetySync(
        goodImg,
        { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: { ...qGood.params, contrast: 1.65, bright: -35 } },
        false, 160, 100,
        { _testPostRenderMutator: blackOutMutator }
      );
      assert(retryOk.ok && retryOk.enhStatus === "retried" && retryOk.outStats.blackRatio < 0.1, "Black first render triggers safe gentle retry");

      const doubleFail = ImgOps.renderCanvasWithSafetySync(
        goodImg,
        { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: qGood.params },
        false, 160, 100,
        { _testPostRenderMutator: blackOutMutator, _testRetryMutator: blackOutMutator }
      );
      assert(!doubleFail.ok && doubleFail.enhStatus === "rejected", "Double validation failure falls back to original image");
      assert(Math.abs(doubleFail.outStats.lumaMean - doubleFail.origStats.lumaMean) < 0.5, "Fallback restores exact original brightness");

      // Case K: Auto Cut Quad validation + Blank/collapsed crop rejection
      assert.strictEqual(CV.validateQuad([[0.1, 0.1], [0.9, 0.12], [0.88, 0.85], [0.12, 0.82]], 1000, 800, 1.585).ok, true);
      assert.strictEqual(CV.validateQuad([[0.1, 0.1], [0.9, 0.85], [0.9, 0.1], [0.1, 0.85]], 1000, 800, 1.585).ok, false, "Rejects bow-tie non-convex quad");
      assert.strictEqual(CV.validateQuad([[0.45, 0.45], [0.55, 0.45], [0.55, 0.52], [0.45, 0.52]], 1000, 800, 1.585).ok, false, "Rejects tiny <7.5% area quad");
      assert.strictEqual(CV.validateQuad([[0.1, 0.1], [1.2, 0.1], [0.9, 0.9], [0.1, 0.9]], 1000, 800, 1.585).ok, false, "Rejects out-of-bounds corner");

      // White blank margin crop inside colorful scene -> preStats check rejects crop and keeps original
      const cardOnWhiteImg = mkImg(200, 140, (x, y) => {
        const inCard = x < 90 && y < 70;
        return inCard ? [45, 95, 165, 255] : [255, 255, 255, 255];
      });
      const blankCropRes = ImgOps.renderCanvasWithSafetySync(
        cardOnWhiteImg,
        { rot: 0, zoom: 1, quad: [[0.55, 0.05], [0.95, 0.05], [0.95, 0.95], [0.55, 0.95]], enh: qGood.params },
        false, 160, 100,
        { validateCrop: true, targetRatio: 1.585 }
      );
      assert.strictEqual(blankCropRes.cropRejected, true, "Blank white crop area is rejected to protect card image");
      assert.strictEqual(blankCropRes.p.quad, null, "Rejected crop resets quad to preserve original");

      // Case L: Self-Aware Auto Cut + Zoom + Tilt Auto-Correction
      // L1: Direct tilt estimation on clockwise +10 deg rotated card image vs upright 0 deg image
      const mkTiltedCard = (deg) => {
        const rad = deg * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        return mkImg(240, 160, (x, y, w, h) => {
          const cx = x - w * 0.5, cy = y - h * 0.5;
          const rx = cx * cos + cy * sin;
          const ry = -cx * sin + cy * cos;
          if (Math.abs(rx) > 84 || Math.abs(ry) > 52) return [242, 244, 247, 255];
          // Outer card border + internal horizontal text/divider bars + grid blocks
          if (Math.abs(rx) > 80 || Math.abs(ry) > 48) return [30, 50, 85, 255];
          const rowBar = Math.abs(ry + 28) < 4 || Math.abs(ry + 8) < 3 || Math.abs(ry - 14) < 3 || Math.abs(ry - 32) < 3;
          const leftBox = rx > -68 && rx < -32 && ry > -18 && ry < 26;
          if (rowBar && rx > -20 && rx < 70) return [32, 36, 44, 255];
          if (leftBox) return [70, 95, 130, 255];
          return [252, 252, 252, 255];
        });
      };
      const upImg = mkTiltedCard(0);
      const tiltUp = CV.estimateTiltAngle(upImg._data, 240, 160);
      assert(Math.abs(tiltUp.straightenDeg) < 1.5, "Upright image does not false-trigger tilt correction: " + JSON.stringify(tiltUp));

      const rotPosImg = mkTiltedCard(10);
      const tiltPos = CV.estimateTiltAngle(rotPosImg._data, 240, 160);
      assert(tiltPos.confidence >= 0.40 && Math.abs(tiltPos.straightenDeg + 10) <= 2.5, "Detects +10 deg clockwise tilt cleanly: " + JSON.stringify(tiltPos));

      const rStraight = ImgOps.renderCanvasWithSafetySync(
        rotPosImg,
        { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: { ...ImgOps.ENH_OFF, on: false } },
        false, 240, 160,
        { validateCrop: true, autoCorrectGeometry: true }
      );
      assert(rStraight.geoFixes.includes("tilt_fixed"), "Auto geometry straightens tilted image: " + JSON.stringify(rStraight.geoFixes));
      assert(Math.abs(rStraight.p.ang + 10) <= 2.5, "Straighten angle compensates ~ -10 deg: " + rStraight.p.ang);

      // L2: Over-zoomed card image -> self-aware backoff prevents clipping
      const rOverZoom = ImgOps.renderCanvasWithSafetySync(
        upImg,
        { rot: 0, zoom: 2.35, ang: 0, ox: 0.25, oy: 0.2, enh: { ...ImgOps.ENH_OFF, on: false } },
        false, 240, 160,
        { validateCrop: true, autoCorrectGeometry: true }
      );
      assert(rOverZoom.geoFixes.includes("overzoom_fixed"), "Detects and fixes over-zoom automatically: " + JSON.stringify(rOverZoom.geoFixes));
      assert(rOverZoom.p.zoom <= 1.85 && rOverZoom.p.zoom < 2.35, "Zoom backed off safely from 2.35: " + rOverZoom.p.zoom);

      // L3: Over-cut tiny quad slicing through inner features -> expanded/recovered cleanly
      const rOverCut = ImgOps.renderCanvasWithSafetySync(
        upImg,
        { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: [[0.30, 0.30], [0.70, 0.30], [0.70, 0.70], [0.30, 0.70]], enh: { ...ImgOps.ENH_OFF, on: false } },
        false, 240, 160,
        { validateCrop: true, autoCorrectGeometry: true }
      );
      assert(
        rOverCut.geoFixes.includes("overcut_expanded") || rOverCut.geoFixes.includes("overcut_reset"),
        "Over-cut tight quad triggers expansion or relaxation: " + JSON.stringify(rOverCut.geoFixes)
      );
    } finally {
      if (origDoc) global.document = origDoc; else delete global.document;
    }
  });

  // 6f. Security Vulnerability Hardening (XSS, SVG Spoofing, Prototype Pollution, Zip Slip, CSP & PDF.js Eval)
  await testAsync("Security: Prototype pollution, SVG spoof, URI schemes, XML/Zip slip, CSP & PDF.js eval guard", async () => {
    // 1. Prototype pollution defense across JSON sanitizer
    const pollutedRaw = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"pwn":1}},"prototype":{"bad":1},"ok":42,"nested":[{"__proto__":{"x":1},"val":"safe"}]}');
    const cleaned = St.sanitizeJsonValue(pollutedRaw);
    assert.strictEqual(({}).polluted, undefined, "Global Object.prototype must stay unpolluted");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(cleaned, "__proto__"), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(cleaned, "constructor"), false);
    assert.strictEqual(cleaned.ok, 42);
    assert.strictEqual(cleaned.nested[0].val, "safe");

    // 2. Local image URI protocol allowlist (block external tracking URLs, SVG data URIs, javascript:)
    assert.strictEqual(St.isSafeLocalImageSrc("blob:http://localhost/1234"), true);
    assert.strictEqual(St.isSafeLocalImageSrc("data:image/png;base64,iVBORw0KGgo="), true);
    assert.strictEqual(St.isSafeLocalImageSrc("https://evil.example/leak.png"), false, "Blocks external HTTP image URL");
    assert.strictEqual(St.isSafeLocalImageSrc("http://127.0.0.1:9999/probe"), false);
    assert.strictEqual(St.isSafeLocalImageSrc("data:image/svg+xml;base64,PHN2Zy8+"), false, "Blocks inline SVG data URI");
    assert.strictEqual(St.isSafeLocalImageSrc("javascript:alert(1)"), false, "Blocks javascript URI");

    // 3. Template JSON sanitization strips external URLs & prototype keys, clamps dims
    const TplMod = require(path.join(ROOT, "js/templates-studio.js"));
    const safeTpl = TplMod.sanitizeImportedTemplate(JSON.parse('{"__proto__":{"p":1},"wMm":99999,"hMm":-5,"bg":"red;x:1","front":[{"type":"photo","src":"https://evil.com/x.png","x":-99,"w":999},{"type":"photo","src":"data:image/png;base64,AQID","x":10,"y":10,"w":20,"h":20}]}'));
    assert.strictEqual(safeTpl.wMm, 250);
    assert.strictEqual(safeTpl.hMm, 30);
    assert.strictEqual(safeTpl.bg, "#ffffff");
    assert.strictEqual(safeTpl.front[0].src, "", "External http src stripped from imported template");
    assert.strictEqual(safeTpl.front[1].src, "data:image/png;base64,AQID", "Valid raster data URI preserved");

    // 4. SVG/HTML spoofed as fake.png (content sniffing) + QR/Barcode SVG XML escape
    assert.strictEqual(ImgOps.sniffUnsafeTextHeader(Buffer.from("   <svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")), true);
    assert.strictEqual(ImgOps.sniffUnsafeTextHeader(Buffer.from([0xef, 0xbb, 0xbf, 0x3c, 0x3f, 0x78, 0x6d, 0x6c])), true);
    assert.strictEqual(ImgOps.sniffUnsafeTextHeader(Buffer.from("<!DOCTYPE html><html><script>")), true);
    assert.strictEqual(ImgOps.sniffUnsafeTextHeader(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), false);
    const svgBytes = Uint8Array.from(Buffer.from("<svg onload=alert(1)>"));
    const fakePngSvg = {
      name: "evil.png",
      type: "image/png",
      size: svgBytes.length,
      slice: () => ({ arrayBuffer: async () => svgBytes.buffer })
    };
    assert.strictEqual(await ImgOps.isSafeRasterFile(fakePngSvg), false, "Spoofed SVG with .png extension/MIME rejected");

    const CodesMod = require(path.join(ROOT, "js/qr-barcode.js"));
    assert.strictEqual(CodesMod.safeHexColor('#ff0000" onload="alert(1)', "#0f172a"), "#0f172a");
    assert.strictEqual(CodesMod.escapeXml('<svg>"\'&\x00'), "&lt;svg&gt;&quot;&apos;&amp;");

    // 5. ZIP Slip traversal sanitization + collision dedup
    const BatchMod = require(path.join(ROOT, "js/batch-quality.js"));
    assert.strictEqual(BatchMod.sanitizeZipEntryName("../../etc/passwd"), "etc/passwd");
    assert.strictEqual(BatchMod.sanitizeZipEntryName("..\\Windows\\win.ini\x00"), "Windows/win.ini");
    const zipTrail = BatchMod.buildZipArchive([
      { name: "../dup.jpg", bytes: new Uint8Array([1]) },
      { name: "/dup.jpg", bytes: new Uint8Array([2]) }
    ]);
    const zipStr = Buffer.from(zipTrail).toString("latin1");
    assert(!zipStr.includes("../"), "No path traversal sequence inside ZIP entries");
    assert(zipStr.includes("dup_2.jpg"), "Duplicate ZIP filenames deduplicated safely");

    // 6. Strict CSP meta & zero inline scripts in index.html, PDF.js isEvalSupported=false, worker URL check
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert(html.includes('http-equiv="Content-Security-Policy"') && html.includes("script-src 'self'"), "Strict CSP without unsafe-inline scripts");
    assert(!html.includes("<script>"), "No inline script tags remain in index.html");
    const pv = fs.readFileSync(path.join(ROOT, "js/pdf-viewer.js"), "utf8");
    assert(pv.includes("isEvalSupported: false"), "PDF.js disables eval/Function codegen");
    const wrk = fs.readFileSync(path.join(ROOT, "js/worker.js"), "utf8");
    assert(wrk.includes("isAllowedWorkerUrl"), "Web Worker validates input URL schemes");
  });

  // 6g. Bundled Offline OCR Assets, Traineddata Integrity, Scaling & Error Recovery
  await testAsync("Offline OCR: bundled Tesseract core, hin/eng .traineddata.gz models, licenses & init failure handling", async () => {
    const zlib = require("zlib");
    const ocrFiles = [
      "js/vendor/ocr/tesseract.min.js",
      "js/vendor/ocr/worker.min.js",
      "js/vendor/ocr/tesseract-core-lstm.wasm.js",
      "js/vendor/ocr/tessdata/eng.traineddata.gz",
      "js/vendor/ocr/tessdata/hin.traineddata.gz",
      "js/vendor/ocr/licenses/tesseract.js-LICENSE.md",
      "js/vendor/ocr/licenses/tesseract.js-core-LICENSE.txt",
      "js/vendor/ocr/licenses/THIRD-PARTY-OCR-NOTICES.md"
    ];
    for (const rel of ocrFiles) {
      const p = path.join(ROOT, rel);
      assert(fs.existsSync(p) && fs.statSync(p).size > 100, "Bundled OCR asset exists and is non-empty: " + rel);
    }

    // Decompress both eng & hin .traineddata.gz models cleanly to verify genuine traineddata archives
    const engRaw = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, "js/vendor/ocr/tessdata/eng.traineddata.gz")));
    const hinRaw = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, "js/vendor/ocr/tessdata/hin.traineddata.gz")));
    assert(engRaw.length > 2_000_000, "eng.traineddata decompressed size valid: " + engRaw.length);
    assert(hinRaw.length > 1_000_000, "hin.traineddata decompressed size valid: " + hinRaw.length);

    // Confirm SW caches every OCR asset and js/pdf-loader.js lazy-loads tesseract.min.js on demand
    const swTxt = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    assert(swTxt.includes("./js/vendor/ocr/tessdata/hin.traineddata.gz") && swTxt.includes("./js/vendor/ocr/tessdata/eng.traineddata.gz"), "sw.js caches bundled hin + eng traineddata");
    const htmlTxt = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert(!htmlTxt.includes("tesseract.min.js"), "tesseract.min.js is lazy-loaded (never eager in index.html)");
    assert(htmlTxt.includes("'wasm-unsafe-eval'"), "CSP allows WebAssembly instantiation cleanly");

    // Verify graceful initialization failure handling without returning fake OCR text
    const ScannerMod = require(path.join(ROOT, "js/ocr-scanner.js"));
    const failRes = await ScannerMod.runOfflineOcrOnSource({ width: 100, height: 100 }, "hin+eng", {
      tesseract: {
        OEM: { LSTM_ONLY: 1 },
        createWorker: async () => { throw new Error("Simulated corrupt WASM init"); }
      }
    });
    assert.strictEqual(failRes.ok, false);
    assert.strictEqual(failRes.status, "INIT_FAILED");
    assert.strictEqual(failRes.text, "");
    assert(failRes.reason.includes("Simulated corrupt WASM init"), "Clear initialization failure message surfaced");

    // Verify AI Smart Field extraction & cleanOcrText formatting
    const messyOcr = "GOVERNMENT OF INDIA\n|\n  Name:   Ramesh   Kumar  \nDOB: 05/04/1990   Male\nAadhaar: 4829 1029 3847\nPAN: ABCDE1234F   PIN 302001\nMobile: 9876543210\n~";
    const parsedF = ScannerMod.extractSmartFields(messyOcr);
    assert.strictEqual(parsedF.docType, "Aadhaar Card");
    assert(parsedF.items.some(it => it.label === "Aadhaar No." && it.value === "4829 1029 3847"), "Extracts formatted Aadhaar number");
    assert(parsedF.items.some(it => it.label === "PAN No." && it.value === "ABCDE1234F"), "Extracts PAN number");
    assert(parsedF.items.some(it => it.label === "DOB / Date" && it.value === "05/04/1990"), "Extracts DOB");
    assert(parsedF.items.some(it => it.label === "Mobile" && it.value === "9876543210"), "Extracts Mobile number");
    assert(parsedF.items.some(it => it.label === "PIN Code" && it.value === "302001"), "Extracts PIN code");
    assert(!parsedF.cleanText.includes("\n|\n"), "Strips isolated single-char OCR noise lines");

    // Verify AI illumination normalization removes uneven shadow across paper while keeping dark ink dark
    const sw = 120, sh = 80;
    const shadowBuf = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        // Left side in heavy shadow (bg ~ 95), right side bright paper (bg ~ 245)
        const bgL = x < 60 ? 95 : 245;
        const isInk = (y >= 30 && y <= 46 && x >= 18 && x <= 102 && (x % 6 < 3));
        const v = isInk ? Math.round(bgL * 0.28) : bgL;
        const i = (y * sw + x) * 4;
        shadowBuf[i] = v; shadowBuf[i + 1] = v; shadowBuf[i + 2] = v; shadowBuf[i + 3] = 255;
      }
    }
    ImgOps.cleanDocumentPixels(shadowBuf, sw, sh, { gray: true, ocr: true });
    const leftPaper = shadowBuf[(20 * sw + 20) * 4];
    const leftInk = shadowBuf[(38 * sw + 24) * 4];
    const rightPaper = shadowBuf[(20 * sw + 95) * 4];
    assert(leftPaper > 225 && rightPaper > 225, "AI shadow cleaner normalizes both shadowed & bright paper to crisp white: " + leftPaper + "/" + rightPaper);
    assert(leftInk < 95, "AI shadow cleaner preserves dark ink inside shadowed region: " + leftInk);
  });

  // 7. Performance Benchmarks (V2 CV/PDF + PDF Editor)
  const sample240 = makeRGBA(240, 180, 70, 60, 55);
  drawPoly(sample240, 240, 180, [[48, 40], [192, 40], [192, 140], [48, 140]], () => [242, 243, 246]);
  for (let i = 0; i < 3; i++) CV.detectCard(sample240, 240, 180, 1.585);
  let t0 = performance.now();
  for (let i = 0; i < 10; i++) CV.detectCard(sample240, 240, 180, 1.585);
  const detectMs = (performance.now() - t0) / 10;

  const src1200 = makeRGBA(1200, 900, 70, 60, 55);
  t0 = performance.now();
  CV.warpPerspectivePixels(src1200, 1200, 900, 1200, 757, [[200, 150], [1000, 160], [1050, 720], [180, 710]], 0, false);
  const warpMs = performance.now() - t0;

  const buf1200 = makeRGBA(1200, 757, 210, 210, 210);
  t0 = performance.now();
  ImgOps.enhancePixels(buf1200, 1200, 757, { ...ImgOps.ENH_OFF, on: true, gray: true, inkSaver: true }, true);
  const enhanceMs = performance.now() - t0;

  const card240 = makeRGBA(240, 151, 245, 245, 245);
  t0 = performance.now();
  for (let i = 0; i < 10; i++) CV.analyzeCard(card240, 240, 151);
  const analyzeMs = (performance.now() - t0) / 10;

  const jpg400k = new Uint8Array(400 * 1024);
  jpg400k[0] = 0xff; jpg400k[1] = 0xd8; jpg400k[jpg400k.length - 2] = 0xff; jpg400k[jpg400k.length - 1] = 0xd9;
  t0 = performance.now();
  PDF.buildPdfFromJpegs([
    { width: 2100, height: 2970, jpegBytes: jpg400k },
    { width: 2100, height: 2970, jpegBytes: jpg400k },
    { width: 2100, height: 2970, jpegBytes: jpg400k },
    { width: 2100, height: 2970, jpegBytes: jpg400k }
  ]);
  const pdfAssembleMs = performance.now() - t0;

  console.log("ALL_TESTS_PASSED:", passed);
  console.log("V2_TIMINGS_MS:", JSON.stringify({
    detectCard240: +detectMs.toFixed(2),
    warpPerspective1200x757: +warpMs.toFixed(2),
    enhance1200x757: +enhanceMs.toFixed(2),
    analyzeCard240: +analyzeMs.toFixed(2),
    pdfAssemble4Pages: +pdfAssembleMs.toFixed(2)
  }));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
