(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahPrintMgr = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState } = React || {};
  const I = (root.AdahState && root.AdahState.I) || {};

  const PROFILES_KEY = "aadhaarPrint.printerProfiles";
  const ACTIVE_PROFILE_KEY = "aadhaarPrint.activeProfileId";
  const HISTORY_KEY = "aadhaarPrint.printHistory";
  const QUEUE_KEY = "aadhaarPrint.printQueue";
  const COST_RATES_KEY = "aadhaarPrint.costRates";

  const DEFAULT_COST_RATES = {
    paperPerSheet: 1.5,
    colorInkPerPage: 6.0,
    bwInkPerPage: 1.2,
    duplexDiscountPct: 10,
    serviceFee: 5.0,
    sellPricePerPage: 20.0
  };

  function calculatePrintCost(rates, params) {
    const r = { ...DEFAULT_COST_RATES, ...(rates || {}) };
    const pages = Math.max(1, Number((params && params.pages) || 1));
    const copies = Math.max(1, Number((params && params.copies) || 1));
    const totalPages = pages * copies;
    const isDuplex = !!(params && params.duplex);
    const isColor = (params && params.color) !== "grayscale";
    const sizeMult = (params && params.paper === "a5") ? 0.55 : (params && params.paper === "4x6" || (params && params.paper === "a6")) ? 0.45 : 1;
    const physicalSheets = isDuplex ? Math.ceil(totalPages / 2) : totalPages;
    const paperCost = physicalSheets * r.paperPerSheet * sizeMult;
    const baseInk = isColor ? r.colorInkPerPage : r.bwInkPerPage;
    const inkFactor = isDuplex ? (1 - Math.max(0, Math.min(50, r.duplexDiscountPct)) / 100) : 1;
    const inkCost = totalPages * baseInk * sizeMult * inkFactor;
    const serviceCost = Math.max(0, Number(r.serviceFee) || 0);
    const totalCost = paperCost + inkCost + serviceCost;
    const perCopyCost = totalCost / copies;
    const sellingTotal = totalPages * Math.max(0, Number(r.sellPricePerPage) || 0);
    const estProfit = sellingTotal - totalCost;
    return {
      totalPages,
      physicalSheets,
      paperCost: +paperCost.toFixed(2),
      inkCost: +inkCost.toFixed(2),
      serviceCost: +serviceCost.toFixed(2),
      totalCost: +totalCost.toFixed(2),
      perCopyCost: +perCopyCost.toFixed(2),
      sellingTotal: +sellingTotal.toFixed(2),
      estProfit: +estProfit.toFixed(2)
    };
  }

  function enqueuePrintJob(jobSpec) {
    const list = loadJson(QUEUE_KEY, []);
    const job = {
      id: "JOB-" + Math.random().toString(36).slice(2, 6).toUpperCase() + "-" + (list.length + 1),
      ts: new Date().toISOString(),
      source: (jobSpec && jobSpec.source) || "Active Workspace",
      module: (jobSpec && jobSpec.module) || "aadhaar",
      paper: (jobSpec && jobSpec.paper) || "a4",
      orient: (jobSpec && jobSpec.orient) || "portrait",
      color: (jobSpec && jobSpec.color) || "color",
      copies: Math.max(1, Math.min(100, Number((jobSpec && jobSpec.copies) || 1))),
      pagesCount: Math.max(1, Number((jobSpec && jobSpec.pagesCount) || 1)),
      scaleMode: (jobSpec && jobSpec.scaleMode) || "100",
      status: "pending",
      note: (jobSpec && jobSpec.note) || "Ready for browser print dialog",
      error: ""
    };
    const next = [job].concat(list).slice(0, 40);
    saveJson(QUEUE_KEY, next);
    try { if (typeof root.dispatchEvent === "function") root.dispatchEvent(new CustomEvent("adah-print-queue")); } catch (e) {}
    return job;
  }

  const PAPER_SIZES = {
    a4: { label: "A4 (210×297 mm)", wMm: 210, hMm: 297 },
    a5: { label: "A5 (148×210 mm)", wMm: 148, hMm: 210 },
    a6: { label: "A6 (105×148 mm)", wMm: 105, hMm: 148 },
    "4x6": { label: "4×6 Photo (102×152 mm)", wMm: 102, hMm: 152 },
    custom: { label: "Custom (mm)", wMm: 210, hMm: 297 }
  };

  const DEFAULT_SAFE_MARGINS = { top: 5, right: 5, bottom: 5, left: 5 };
  const DEFAULT_MOD_CAL = { ox: 0, oy: 0, calMm: 100, custom: false };

  const DEFAULT_PROFILES = [
    {
      id: "p_a4_100", name: "Default Shop Printer (A4 100%)", paper: "a4", customW: 210, customH: 297, orient: "portrait",
      scaleMode: "100", customScale: 100, marginMm: 5, copies: 1, color: "color", duplexNote: "Single-sided",
      offsetXMm: 0, offsetYMm: 0, calMm: 100,
      feedSide: "face-down", feedEdge: "top-first",
      safeMargins: { top: 5, right: 5, bottom: 5, left: 5 },
      aadhaarCal: { ox: 0, oy: 0, calMm: 100, custom: false },
      normalCal: { ox: 0, oy: 0, calMm: 100, custom: false }
    },
    {
      id: "p_bw_ink", name: "Ink-Saver B&W (A4 100%)", paper: "a4", customW: 210, customH: 297, orient: "portrait",
      scaleMode: "100", customScale: 100, marginMm: 5, copies: 1, color: "grayscale", duplexNote: "Single-sided",
      offsetXMm: 0, offsetYMm: 0, calMm: 100,
      feedSide: "face-down", feedEdge: "top-first",
      safeMargins: { top: 5, right: 5, bottom: 5, left: 5 },
      aadhaarCal: { ox: 0, oy: 0, calMm: 100, custom: false },
      normalCal: { ox: 0, oy: 0, calMm: 100, custom: false }
    },
    {
      id: "p_4x6", name: "Photo Printer (4×6 Borderless)", paper: "4x6", customW: 102, customH: 152, orient: "portrait",
      scaleMode: "fit", customScale: 100, marginMm: 0, copies: 1, color: "color", duplexNote: "Borderless photo",
      offsetXMm: 0, offsetYMm: 0, calMm: 100,
      feedSide: "face-up", feedEdge: "top-first",
      safeMargins: { top: 0, right: 0, bottom: 0, left: 0 },
      aadhaarCal: { ox: 0, oy: 0, calMm: 100, custom: false },
      normalCal: { ox: 0, oy: 0, calMm: 100, custom: false }
    }
  ];

  function clampN(v, lo, hi, d) {
    return (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
  }

  function normalizeSafeMargins(sm, fbMargin) {
    const base = typeof fbMargin === "number" && isFinite(fbMargin) ? Math.max(0, Math.min(30, fbMargin)) : 5;
    const src = (sm && typeof sm === "object") ? sm : {};
    return {
      top: clampN(src.top, 0, 40, base),
      right: clampN(src.right, 0, 40, base),
      bottom: clampN(src.bottom, 0, 40, base),
      left: clampN(src.left, 0, 40, base)
    };
  }

  function normalizeModCal(mc) {
    const src = (mc && typeof mc === "object") ? mc : {};
    return {
      ox: Math.round(clampN(src.ox, -30, 30, 0) * 10) / 10,
      oy: Math.round(clampN(src.oy, -30, 30, 0) * 10) / 10,
      calMm: Math.round(clampN(src.calMm, 75, 115, 100) * 10) / 10,
      custom: !!src.custom
    };
  }

  function normalizeProfile(p) {
    const src = (p && typeof p === "object") ? p : {};
    const fb = DEFAULT_PROFILES[0];
    return {
      ...fb,
      ...src,
      orient: src.orient === "landscape" ? "landscape" : "portrait",
      offsetXMm: Math.round(clampN(src.offsetXMm, -30, 30, 0) * 10) / 10,
      offsetYMm: Math.round(clampN(src.offsetYMm, -30, 30, 0) * 10) / 10,
      calMm: Math.round(clampN(src.calMm, 75, 115, 100) * 10) / 10,
      feedSide: src.feedSide === "face-up" ? "face-up" : "face-down",
      feedEdge: src.feedEdge === "bottom-first" ? "bottom-first" : "top-first",
      safeMargins: normalizeSafeMargins(src.safeMargins, src.marginMm),
      aadhaarCal: normalizeModCal(src.aadhaarCal),
      normalCal: normalizeModCal(src.normalCal)
    };
  }

  function loadProfiles() {
    const raw = loadJson(PROFILES_KEY, DEFAULT_PROFILES);
    const list = (Array.isArray(raw) && raw.length ? raw : DEFAULT_PROFILES).map(normalizeProfile);
    return list;
  }

  function saveProfiles(list) {
    const norm = (Array.isArray(list) ? list : DEFAULT_PROFILES).map(normalizeProfile);
    const ok = saveJson(PROFILES_KEY, norm);
    try { if (typeof root.dispatchEvent === "function") root.dispatchEvent(new CustomEvent("adah-print-profiles")); } catch (e) {}
    return ok;
  }

  function getActiveProfileId(profiles) {
    try {
      const id = typeof localStorage !== "undefined" ? localStorage.getItem(ACTIVE_PROFILE_KEY) : "";
      const list = profiles || loadProfiles();
      if (id && list.some(p => p.id === id)) return id;
      return (list[0] && list[0].id) || "p_a4_100";
    } catch (e) {
      return "p_a4_100";
    }
  }

  function setActiveProfileId(id) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(ACTIVE_PROFILE_KEY, String(id || ""));
      if (typeof root.dispatchEvent === "function") root.dispatchEvent(new CustomEvent("adah-print-profiles"));
    } catch (e) {}
  }

  function getCalibrationForModule(profile, moduleName) {
    const p = normalizeProfile(profile);
    const modKey = moduleName === "normal" ? "normalCal" : moduleName === "aadhaar" ? "aadhaarCal" : null;
    const mc = modKey ? p[modKey] : null;
    const useOverride = !!(mc && mc.custom);
    const ox = useOverride ? mc.ox : p.offsetXMm;
    const oy = useOverride ? mc.oy : p.offsetYMm;
    const calMm = useOverride ? mc.calMm : p.calMm;
    return {
      profileId: p.id,
      profileName: p.name,
      orient: p.orient,
      ox,
      oy,
      calMm,
      scaleFactor: calMm && calMm !== 100 ? (100 / calMm) : 1,
      safeMargins: p.safeMargins,
      feedSide: p.feedSide,
      feedEdge: p.feedEdge,
      isModuleOverride: useOverride
    };
  }

  function applyMeasuredErrorCorrection(cal, measuredErrXMm, measuredErrYMm, measured100Mm) {
    const curOx = Number(cal && cal.ox) || 0;
    const curOy = Number(cal && cal.oy) || 0;
    const errX = Number(measuredErrXMm) || 0;
    const errY = Number(measuredErrYMm) || 0;
    const nextOx = Math.round(clampN(curOx - errX, -30, 30, curOx) * 10) / 10;
    const nextOy = Math.round(clampN(curOy - errY, -30, 30, curOy) * 10) / 10;
    const nextCalMm = (typeof measured100Mm === "number" && isFinite(measured100Mm) && measured100Mm >= 75 && measured100Mm <= 115)
      ? Math.round(measured100Mm * 10) / 10
      : (Number(cal && cal.calMm) || 100);
    return { ox: nextOx, oy: nextOy, calMm: nextCalMm };
  }

  function computePrintableAreaWarnings(boxes, pageW, pageH, safeMargins) {
    const pw = Math.max(40, Number(pageW) || 210);
    const ph = Math.max(40, Number(pageH) || 297);
    const sm = normalizeSafeMargins(safeMargins, 5);
    const safeBox = {
      left: sm.left,
      top: sm.top,
      right: Math.max(sm.left + 10, pw - sm.right),
      bottom: Math.max(sm.top + 10, ph - sm.bottom)
    };
    const warnings = [];
    (boxes || []).forEach(b => {
      if (!b) return;
      const x1 = Number(b.x) || 0;
      const y1 = Number(b.y) || 0;
      const x2 = x1 + Math.max(0, Number(b.w) || 0);
      const y2 = y1 + Math.max(0, Number(b.h) || 0);
      const overL = x1 < safeBox.left - 0.15 ? Math.round((safeBox.left - x1) * 10) / 10 : 0;
      const overT = y1 < safeBox.top - 0.15 ? Math.round((safeBox.top - y1) * 10) / 10 : 0;
      const overR = x2 > safeBox.right + 0.15 ? Math.round((x2 - safeBox.right) * 10) / 10 : 0;
      const overB = y2 > safeBox.bottom + 0.15 ? Math.round((y2 - safeBox.bottom) * 10) / 10 : 0;
      if (overL || overT || overR || overB) {
        let clampDx = 0, clampDy = 0;
        if (overL && !overR) clampDx = Math.min(overL, safeBox.right - x2);
        else if (overR && !overL) clampDx = -Math.min(overR, x1 - safeBox.left);
        if (overT && !overB) clampDy = Math.min(overT, safeBox.bottom - y2);
        else if (overB && !overT) clampDy = -Math.min(overB, y1 - safeBox.top);
        warnings.push({
          id: b.id,
          kind: b.kind || "object",
          label: b.label || "Object",
          edges: { left: overL, top: overT, right: overR, bottom: overB },
          clampDx: Math.round(clampDx * 10) / 10,
          clampDy: Math.round(clampDy * 10) / 10
        });
      }
    });
    return { hasWarnings: warnings.length > 0, safeBox, warnings };
  }

  function renderCalibrationTestPageCanvas(canvas, dpi, cfg) {
    const p = normalizeProfile(cfg);
    const useLandscape = p.orient === "landscape";
    const wMm = useLandscape ? 297 : 210;
    const hMm = useLandscape ? 210 : 297;
    const d = [150, 254, 300].includes(dpi) ? dpi : 254;
    const px = d / 25.4;
    canvas.width = Math.round(wMm * px);
    canvas.height = Math.round(hMm * px);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer 2mm & Safe-margin frames
    ctx.save();
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 0.4 * px;
    ctx.strokeRect(2 * px, 2 * px, (wMm - 4) * px, (hMm - 4) * px);

    const sm = p.safeMargins;
    ctx.strokeStyle = "#2563eb";
    ctx.setLineDash([2 * px, 1.5 * px]);
    ctx.lineWidth = 0.35 * px;
    ctx.strokeRect(sm.left * px, sm.top * px, (wMm - sm.left - sm.right) * px, (hMm - sm.top - sm.bottom) * px);
    ctx.setLineDash([]);

    // Corner L-marks at 10mm inset
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 0.5 * px;
    const ins = 10 * px, arm = 12 * px;
    const corners = [
      [ins, ins, 1, 1],
      [canvas.width - ins, ins, -1, 1],
      [canvas.width - ins, canvas.height - ins, -1, -1],
      [ins, canvas.height - ins, 1, -1]
    ];
    corners.forEach(([cx, cy, sx, sy]) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * arm);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * arm, cy);
      ctx.stroke();
    });

    // Center crosshair + Vernier ±5mm ticks
    const midX = (wMm / 2) * px, midY = (hMm / 2) * px;
    ctx.lineWidth = 0.45 * px;
    ctx.beginPath();
    ctx.moveTo(midX - 18 * px, midY); ctx.lineTo(midX + 18 * px, midY);
    ctx.moveTo(midX, midY - 18 * px); ctx.lineTo(midX, midY + 18 * px);
    ctx.stroke();
    for (let t = -5; t <= 5; t++) {
      if (!t) continue;
      ctx.beginPath();
      ctx.moveTo(midX + t * px, midY - 2 * px); ctx.lineTo(midX + t * px, midY + 2 * px);
      ctx.moveTo(midX - 2 * px, midY + t * px); ctx.lineTo(midX + 2 * px, midY + t * px);
      ctx.stroke();
    }

    // Horizontal 100mm ruler & Vertical 100mm ruler
    const rx0 = (wMm / 2 - 50) * px, ry0 = (hMm / 2 + 28) * px;
    ctx.strokeRect(rx0, ry0, 100 * px, 5 * px);
    for (let mm = 0; mm <= 100; mm += 5) {
      ctx.beginPath();
      ctx.moveTo(rx0 + mm * px, ry0 + 5 * px);
      ctx.lineTo(rx0 + mm * px, ry0 + (mm % 50 === 0 ? 0.5 : mm % 10 === 0 ? 2 : 3.2) * px);
      ctx.stroke();
    }
    const vx0 = (wMm / 2 - 65) * px, vy0 = (hMm / 2 - 50) * px;
    ctx.strokeRect(vx0, vy0, 5 * px, 100 * px);
    for (let mm = 0; mm <= 100; mm += 5) {
      ctx.beginPath();
      ctx.moveTo(vx0, vy0 + mm * px);
      ctx.lineTo(vx0 + (mm % 50 === 0 ? 4.5 : mm % 10 === 0 ? 3 : 1.8) * px, vy0 + mm * px);
      ctx.stroke();
    }

    // Labels & Feed direction arrow
    ctx.fillStyle = "#000000";
    ctx.font = "700 " + (4.2 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("PRINTER CALIBRATION TEST SHEET (" + (useLandscape ? "A4 LANDSCAPE 297×210" : "A4 PORTRAIT 210×297") + " mm)", midX, 16 * px);
    ctx.font = (3.1 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.fillText("Profile: " + p.name + " · Offset (" + p.offsetXMm + ", " + p.offsetYMm + " mm) · Scale " + Math.round(10000 / (p.calMm || 100)) + "%", midX, 22 * px);
    ctx.fillText("Safe Margins (L/T/R/B): " + sm.left + " / " + sm.top + " / " + sm.right + " / " + sm.bottom + " mm", midX, 27 * px);
    ctx.fillText("100 mm Horizontal Ruler", midX, ry0 + 9.5 * px);
    ctx.fillText("TOP EDGE ↑ (" + (p.feedEdge === "bottom-first" ? "Reinsert: BOTTOM FIRST" : "Reinsert: TOP FIRST") + " · " + p.feedSide.toUpperCase() + ")", midX, 7 * px);
    ctx.restore();
    return { wMm, hMm };
  }

  function renderFeedTestPageCanvas(canvas, dpi, cfg) {
    const p = normalizeProfile(cfg);
    const useLandscape = p.orient === "landscape";
    const wMm = useLandscape ? 297 : 210;
    const hMm = useLandscape ? 210 : 297;
    const d = [150, 254, 300].includes(dpi) ? dpi : 254;
    const px = d / 25.4;
    canvas.width = Math.round(wMm * px);
    canvas.height = Math.round(hMm * px);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const midX = (wMm / 2) * px, midY = (hMm / 2) * px;
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 0.8 * px;
    ctx.strokeRect(12 * px, 12 * px, (wMm - 24) * px, (hMm - 24) * px);
    ctx.fillStyle = "#0f172a";
    ctx.textAlign = "center";
    ctx.font = "700 " + (6 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.fillText("▲  TOP EDGE (UP)", midX, 28 * px);
    ctx.font = "700 " + (4.8 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.fillText("FRONT / PRINTED SIDE (TEXT SIDE)", midX, midY - 6 * px);
    ctx.font = (3.5 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.fillText("Printer: " + p.name + " · Tray: " + p.feedSide.toUpperCase() + " · " + p.feedEdge.toUpperCase(), midX, midY + 4 * px);
    ctx.fillText("Verify with Second Pass: check which way this arrow & front face exit.", midX, midY + 12 * px);
    ctx.font = "700 " + (5 * px).toFixed(1) + "px Arial, sans-serif";
    ctx.fillText("▼  BOTTOM EDGE", midX, (hMm - 20) * px);
    return { wMm, hMm };
  }

  function PaperInsertionDiagram({ feedSide, feedEdge, orient, compact }) {
    if (!h) return null;
    const up = feedSide === "face-up";
    const topFirst = feedEdge !== "bottom-first";
    const w = compact ? 230 : 280;
    const ht = compact ? 105 : 124;
    return h("div", { className: "feed-diagram", role: "img", "aria-label": "Paper reinsertion diagram: " + feedSide + ", " + feedEdge },
      h("svg", { width: w, height: ht, viewBox: "0 0 280 124", style: { maxWidth: "100%", height: "auto" } },
        h("rect", { x: 10, y: 12, width: 92, height: 100, rx: 10, fill: "#e2e8f0", stroke: "#475569", strokeWidth: 2 }),
        h("rect", { x: 24, y: 26, width: 64, height: 16, rx: 3, fill: "#1e293b" }),
        h("text", { x: 56, y: 37, textAnchor: "middle", fontSize: 9, fontWeight: 700, fill: "#fff" }, "PRINTER"),
        h("rect", {
          x: 78, y: orient === "landscape" ? 42 : 34, width: orient === "landscape" ? 132 : 108, height: orient === "landscape" ? 46 : 62,
          rx: 5, fill: up ? "#eff6ff" : "#cbd5e1", stroke: "#2563eb", strokeWidth: 2,
          strokeDasharray: up ? undefined : "4 3"
        }),
        h("text", { x: orient === "landscape" ? 144 : 132, y: 60, textAnchor: "middle", fontSize: 9.5, fontWeight: 700, fill: "#1d4ed8" },
          up ? "PRINTED SIDE UP" : "PRINTED SIDE DOWN"
        ),
        h("text", { x: orient === "landscape" ? 144 : 132, y: 74, textAnchor: "middle", fontSize: 8.5, fill: "#334155" },
          topFirst ? "← TOP EDGE ENTERS 1ST" : "← BOTTOM EDGE ENTERS 1ST"
        ),
        h("line", { x1: 112, y1: 104, x2: 74, y2: 104, stroke: "#059669", strokeWidth: 2.5 }),
        h("polygon", { points: "70,104 78,99 78,109", fill: "#059669" }),
        h("text", { x: 116, y: 107, fontSize: 8.5, fontWeight: 700, fill: "#047857" }, "FEED INTO TRAY")
      ),
      h("div", { className: "note", style: { fontSize: 12, lineHeight: 1.4 } },
        h("div", null, h("strong", null, "Printed Side:"), " ", up ? "Face-UP (printed text visible facing up)" : "Face-DOWN (printed text facing down into tray)"),
        h("div", null, h("strong", null, "Leading Edge:"), " ", topFirst ? "TOP edge goes into printer first" : "BOTTOM edge goes into printer first")
      )
    );
  }

  function loadJson(key, fallback) {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function saveJson(key, arr) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(arr));
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildPrintCss(cfg, calMm, oxMm, oyMm) {
    const p = normalizeProfile(cfg);
    const spec = PAPER_SIZES[p.paper] || PAPER_SIZES.a4;
    let w = p.paper === "custom" ? Math.max(40, Math.min(450, Number(p.customW) || 210)) : spec.wMm;
    let hMm = p.paper === "custom" ? Math.max(40, Math.min(600, Number(p.customH) || 297)) : spec.hMm;
    if (p.orient === "landscape" && w < hMm) { const t = w; w = hMm; hMm = t; }
    if (p.orient === "portrait" && w > hMm) { const t = w; w = hMm; hMm = t; }
    const m = Math.max(0, Math.min(40, Number(p.marginMm) || 0));
    const useCal = (typeof calMm === "number" && isFinite(calMm)) ? calMm : p.calMm;
    const calFactor = useCal && useCal !== 100 ? (100 / useCal) : 1;
    const scaleFactor = p.scaleMode === "custom" ? ((Number(p.customScale) || 100) / 100) * calFactor : calFactor;
    const ox = Math.round(clampN(oxMm, -30, 30, p.offsetXMm) * 10) / 10;
    const oy = Math.round(clampN(oyMm, -30, 30, p.offsetYMm) * 10) / 10;
    return `@page { size: ${w}mm ${hMm}mm; margin: ${m}mm; } :root { --print-scale: ${scaleFactor.toFixed(4)}; --print-ox: ${ox}mm; --print-oy: ${oy}mm; }`;
  }

  function applyPrintEnvironment(cfg, calMm, oxMm, oyMm) {
    if (typeof document === "undefined") return;
    let st = document.getElementById("adah-print-cfg");
    if (!st) {
      st = document.createElement("style");
      st.id = "adah-print-cfg";
      document.head.appendChild(st);
    }
    st.textContent = buildPrintCss(cfg, calMm, oxMm, oyMm);
    document.documentElement.dataset.printColor = cfg && cfg.color === "grayscale" ? "grayscale" : "color";
  }

  function PrintManagerStudio({
    activeSourceLabel,
    activeModule,
    calMm,
    onChangeCalMm,
    onPrintDirect,
    onDownloadActivePdf,
    onPrintCanvasSheet
  }) {
    const [profiles, setProfiles] = useState(() => loadProfiles());
    const [activeId, setActiveId] = useState(() => getActiveProfileId());
    const [history, setHistory] = useState(() => loadJson(HISTORY_KEY, []));
    const [queue, setQueue] = useState(() => loadJson(QUEUE_KEY, []));
    const [rates, setRates] = useState(() => {
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(COST_RATES_KEY) : null;
        return raw ? { ...DEFAULT_COST_RATES, ...JSON.parse(raw) } : DEFAULT_COST_RATES;
      } catch (e) { return DEFAULT_COST_RATES; }
    });
    const [costPages, setCostPages] = useState(1);
    const [costDuplex, setCostDuplex] = useState(false);
    const [cfg, setCfg] = useState(() => {
      const list = loadProfiles();
      const aid = getActiveProfileId(list);
      return list.find(p => p.id === aid) || list[0] || DEFAULT_PROFILES[0];
    });
    const [newProfName, setNewProfName] = useState("");
    const [wizStep, setWizStep] = useState(0);
    const [wizDraft, setWizDraft] = useState(() => String(calMm || 100));
    const [errXDraft, setErrXDraft] = useState("0");
    const [errYDraft, setErrYDraft] = useState("0");
    const [statusMsg, setStatusMsg] = useState("");

    React.useEffect(() => {
      const onQ = () => setQueue(loadJson(QUEUE_KEY, []));
      const onP = () => {
        const list = loadProfiles();
        const aid = getActiveProfileId(list);
        setProfiles(list);
        setActiveId(aid);
        const found = list.find(p => p.id === aid);
        if (found) setCfg(found);
      };
      if (typeof root.addEventListener === "function") {
        root.addEventListener("adah-print-queue", onQ);
        root.addEventListener("adah-print-profiles", onP);
      }
      return () => {
        if (typeof root.removeEventListener === "function") {
          root.removeEventListener("adah-print-queue", onQ);
          root.removeEventListener("adah-print-profiles", onP);
        }
      };
    }, []);

    const updateQueue = fn => {
      setQueue(prev => {
        const next = fn(prev);
        saveJson(QUEUE_KEY, next);
        return next;
      });
    };

    const updateRates = patch => {
      setRates(prev => {
        const next = { ...prev, ...patch };
        try { if (typeof localStorage !== "undefined") localStorage.setItem(COST_RATES_KEY, JSON.stringify(next)); } catch (e) {}
        return next;
      });
    };

    const commitActiveProfile = nextCfg => {
      const norm = normalizeProfile(nextCfg);
      setCfg(norm);
      const nextList = profiles.map(p => (p.id === norm.id ? norm : p));
      if (!nextList.some(p => p.id === norm.id)) nextList.unshift(norm);
      setProfiles(nextList);
      saveProfiles(nextList);
      const modCal = getCalibrationForModule(norm, activeModule || "aadhaar");
      applyPrintEnvironment(norm, modCal.calMm, modCal.ox, modCal.oy);
      if (typeof onChangeCalMm === "function" && Math.abs((calMm || 100) - modCal.calMm) > 0.01) {
        onChangeCalMm(modCal.calMm);
      }
    };

    const updateCfg = patch => {
      const merged = typeof patch === "function" ? patch(cfg) : { ...cfg, ...patch };
      commitActiveProfile(merged);
    };

    const selectProfile = p => {
      const norm = normalizeProfile(p);
      setActiveId(norm.id);
      setActiveProfileId(norm.id);
      setCfg(norm);
      const modCal = getCalibrationForModule(norm, activeModule || "aadhaar");
      applyPrintEnvironment(norm, modCal.calMm, modCal.ox, modCal.oy);
      if (typeof onChangeCalMm === "function") onChangeCalMm(modCal.calMm);
      setStatusMsg("Active profile: " + norm.name);
    };

    const handleSaveProfile = () => {
      const nm = (newProfName || "").trim();
      if (!nm) return;
      const prof = normalizeProfile({ ...cfg, id: "p_" + Date.now().toString(36), name: nm.slice(0, 48) });
      const next = [prof].concat(profiles.filter(x => x.name !== prof.name)).slice(0, 12);
      setProfiles(next);
      setActiveId(prof.id);
      setCfg(prof);
      saveProfiles(next);
      setActiveProfileId(prof.id);
      setNewProfName("");
      setStatusMsg("Profile '" + prof.name + "' saved locally.");
    };

    const handleDeleteProfile = id => {
      if (profiles.length <= 1) return;
      const next = profiles.filter(p => p.id !== id);
      setProfiles(next);
      saveProfiles(next);
      if (activeId === id && next[0]) selectProfile(next[0]);
    };

    const runTestSheet = (kind, downloadPdfOnly) => {
      const c = document.createElement("canvas");
      const dims = kind === "feed"
        ? renderFeedTestPageCanvas(c, 254, cfg)
        : renderCalibrationTestPageCanvas(c, 254, cfg);
      if (downloadPdfOnly && root.AdahPDF && typeof root.AdahPDF.buildPdfFromJpegs === "function") {
        c.toBlob(async b => {
          if (!b) return;
          const bytes = new Uint8Array(await b.arrayBuffer());
          const pdfBytes = root.AdahPDF.buildPdfFromJpegs([{
            jpegBytes: bytes,
            wPx: c.width,
            hPx: c.height,
            pageW_pt: dims.wMm * 72 / 25.4,
            pageH_pt: dims.hMm * 72 / 25.4
          }]);
          const url = URL.createObjectURL(new Blob([pdfBytes], { type: "application/pdf" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = (kind === "feed" ? "paper-feed-test-" : "printer-calibration-") + cfg.orient + ".pdf";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setStatusMsg((kind === "feed" ? "Feed test PDF" : "Calibration test PDF") + " downloaded.");
        }, "image/jpeg", 0.94);
        return;
      }
      if (typeof onPrintCanvasSheet === "function") {
        onPrintCanvasSheet(c, kind === "feed" ? "Paper Reinsertion Feed Test" : "Printer Calibration Test Sheet", dims.wMm, dims.hMm);
        setStatusMsg("Opened browser print dialog for " + (kind === "feed" ? "Feed Direction Test" : "Calibration Test Sheet") + ".");
      } else {
        setStatusMsg("Test sheet generated. Export PDF or wire print preview to inspect.");
      }
    };

    const recordAndPrint = jobCfg => {
      const target = normalizeProfile(jobCfg || cfg);
      const mc = getCalibrationForModule(target, activeModule || "aadhaar");
      applyPrintEnvironment(target, mc.calMm, mc.ox, mc.oy);
      const entry = {
        id: "job_" + Date.now().toString(36),
        ts: new Date().toISOString(),
        source: activeSourceLabel || "Active Sheet",
        paper: target.paper,
        orient: target.orient,
        scaleMode: target.scaleMode,
        customScale: target.customScale,
        marginMm: target.marginMm,
        copies: Math.max(1, Math.min(20, Number(target.copies) || 1)),
        color: target.color
      };
      const nextHist = [entry].concat(history).slice(0, 20);
      setHistory(nextHist);
      saveJson(HISTORY_KEY, nextHist);
      setStatusMsg("Prepared print job (" + entry.paper.toUpperCase() + " · " + entry.copies + " copy/ies). Note: Browser system dialog controls OS printer selection, copies & duplex hardware.");
      if (typeof onPrintDirect === "function") onPrintDirect();
      else if (typeof root.print === "function") root.print();
    };

    const repeatLastJob = () => {
      if (!history.length) return;
      const last = history[0];
      const merged = { ...cfg, paper: last.paper, orient: last.orient, scaleMode: last.scaleMode, customScale: last.customScale, marginMm: last.marginMm, copies: last.copies, color: last.color };
      updateCfg(merged);
      recordAndPrint(merged);
    };

    const spec = PAPER_SIZES[cfg.paper] || PAPER_SIZES.a4;
    const rawW = cfg.paper === "custom" ? cfg.customW : spec.wMm;
    const rawH = cfg.paper === "custom" ? cfg.customH : spec.hMm;
    const effW = cfg.orient === "landscape" ? Math.max(rawW, rawH) : Math.min(rawW, rawH);
    const effH = cfg.orient === "landscape" ? Math.min(rawW, rawH) : Math.max(rawW, rawH);
    const activeCal = getCalibrationForModule(cfg, activeModule || "aadhaar");
    const sm = normalizeSafeMargins(cfg.safeMargins, cfg.marginMm);

    const updateSafeMargin = (side, val) => {
      const n = Math.max(0, Math.min(40, Number(val) || 0));
      updateCfg({ safeMargins: { ...sm, [side]: n } });
    };

    const updateModCal = (modKey, patch) => {
      const cur = normalizeModCal(cfg[modKey]);
      updateCfg({ [modKey]: normalizeModCal({ ...cur, ...patch }) });
    };

    return h("div", { className: "studio-shell" },
      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "Print Manager & Calibration"),
          h("small", null, "Printer Profiles · Offsets · Module Overrides · Safe Margins · Paper Reinsertion Guide")
        ),
        h("div", { className: "btns" },
          history.length > 0 && h("button", { onClick: repeatLastJob }, I.refresh || null, "Repeat Last Print"),
          typeof onDownloadActivePdf === "function" && h("button", { onClick: onDownloadActivePdf }, I.pdf || null, "Export PDF"),
          h("button", { className: "p", onClick: () => recordAndPrint(cfg) }, I.print || null, "Print (" + (cfg.copies || 1) + " copy)")
        )
      ),

      statusMsg && h("div", { className: "busy-bar", role: "status" }, statusMsg),

      h("div", { className: "pm-grid" },
        h("div", { className: "studio-panel" },
          h("h3", { style: { margin: 0, fontSize: 15 } }, "Page, Calibration & Safe Area"),
          h("div", { className: "ctrl", style: { borderTop: "none" } },
            h("label", { className: "pdf-field" },
              h("span", null, "Active Profile:"),
              h("select", {
                "aria-label": "Active Printer Profile",
                value: activeId,
                onChange: e => {
                  const found = profiles.find(p => p.id === e.target.value);
                  if (found) selectProfile(found);
                }
              }, profiles.map(p => h("option", { key: p.id, value: p.id }, p.name)))
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Paper:"),
              h("select", { value: cfg.paper, onChange: e => updateCfg({ paper: e.target.value }) },
                Object.keys(PAPER_SIZES).map(k => h("option", { key: k, value: k }, PAPER_SIZES[k].label))
              )
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Orientation:"),
              h("select", { "aria-label": "Paper Orientation", value: cfg.orient, onChange: e => updateCfg({ orient: e.target.value }) },
                h("option", { value: "portrait" }, "Portrait"),
                h("option", { value: "landscape" }, "Landscape")
              )
            )
          ),
          cfg.paper === "custom" && h("div", { className: "ctrl" },
            h("label", { className: "pdf-field" }, h("span", null, "W mm:"), h("input", { type: "number", min: 40, max: 450, value: cfg.customW, onChange: e => updateCfg({ customW: +e.target.value || 210 }) })),
            h("label", { className: "pdf-field" }, h("span", null, "H mm:"), h("input", { type: "number", min: 40, max: 600, value: cfg.customH, onChange: e => updateCfg({ customH: +e.target.value || 297 }) }))
          ),
          h("div", { className: "ctrl" },
            h("label", { className: "pdf-field" },
              h("span", null, "Shift X (mm):"),
              h("input", { type: "number", "aria-label": "Printer Offset X mm", min: -30, max: 30, step: 0.5, value: cfg.offsetXMm, onChange: e => updateCfg({ offsetXMm: clampN(parseFloat(e.target.value), -30, 30, 0) }) })
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Shift Y (mm):"),
              h("input", { type: "number", "aria-label": "Printer Offset Y mm", min: -30, max: 30, step: 0.5, value: cfg.offsetYMm, onChange: e => updateCfg({ offsetYMm: clampN(parseFloat(e.target.value), -30, 30, 0) }) })
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Scale 100mm:"),
              h("input", { type: "number", "aria-label": "Base 100mm Calibration", min: 75, max: 115, step: 0.5, value: cfg.calMm, onChange: e => updateCfg({ calMm: clampN(parseFloat(e.target.value), 75, 115, 100) }) })
            )
          ),
          h("div", { className: "ctrl" },
            h("label", { className: "pdf-field" },
              h("span", null, "Scale Mode:"),
              h("select", { value: cfg.scaleMode, onChange: e => updateCfg({ scaleMode: e.target.value }) },
                h("option", { value: "100" }, "100% Actual Size"),
                h("option", { value: "fit" }, "Fit to Page"),
                h("option", { value: "custom" }, "Custom Scale %")
              )
            ),
            cfg.scaleMode === "custom" && h("label", { className: "pdf-field" },
              h("span", null, "%"),
              h("input", { type: "number", min: 50, max: 150, value: cfg.customScale, onChange: e => updateCfg({ customScale: +e.target.value || 100 }) })
            ),
            h("label", { className: "pdf-field" }, h("span", null, "Copies:"), h("input", { type: "number", min: 1, max: 20, value: cfg.copies, onChange: e => updateCfg({ copies: Math.max(1, Math.min(20, +e.target.value || 1)) }) })),
            h("label", { className: "pdf-field" },
              h("span", null, "Color:"),
              h("select", { value: cfg.color, onChange: e => updateCfg({ color: e.target.value }) },
                h("option", { value: "color" }, "Full Color"),
                h("option", { value: "grayscale" }, "Grayscale / B&W")
              )
            )
          ),
          h("div", { className: "ctrl" },
            h("span", { style: { fontSize: 12, fontWeight: 600 } }, "Printable Safe Margins (mm):"),
            h("label", { className: "pdf-field" }, h("span", null, "L"), h("input", { type: "number", "aria-label": "Safe margin Left mm", min: 0, max: 40, step: 0.5, value: sm.left, style: { width: 52 }, onChange: e => updateSafeMargin("left", e.target.value) })),
            h("label", { className: "pdf-field" }, h("span", null, "T"), h("input", { type: "number", "aria-label": "Safe margin Top mm", min: 0, max: 40, step: 0.5, value: sm.top, style: { width: 52 }, onChange: e => updateSafeMargin("top", e.target.value) })),
            h("label", { className: "pdf-field" }, h("span", null, "R"), h("input", { type: "number", "aria-label": "Safe margin Right mm", min: 0, max: 40, step: 0.5, value: sm.right, style: { width: 52 }, onChange: e => updateSafeMargin("right", e.target.value) })),
            h("label", { className: "pdf-field" }, h("span", null, "B"), h("input", { type: "number", "aria-label": "Safe margin Bottom mm", min: 0, max: 40, step: 0.5, value: sm.bottom, style: { width: 52 }, onChange: e => updateSafeMargin("bottom", e.target.value) })),
            h("button", { className: "sm", onClick: () => updateCfg({ safeMargins: { top: 5, right: 5, bottom: 5, left: 5 } }) }, "Std 5mm"),
            h("button", { className: "sm", onClick: () => updateCfg({ safeMargins: { top: 0, right: 0, bottom: 0, left: 0 } }) }, "Borderless")
          ),
          h("div", { className: "ctrl" },
            h("span", { style: { fontSize: 12, fontWeight: 600 } }, "Per-Module Overrides:"),
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: !!(cfg.aadhaarCal && cfg.aadhaarCal.custom), onChange: e => updateModCal("aadhaarCal", { custom: e.target.checked, ox: cfg.aadhaarCal ? cfg.aadhaarCal.ox : cfg.offsetXMm, oy: cfg.aadhaarCal ? cfg.aadhaarCal.oy : cfg.offsetYMm, calMm: cfg.aadhaarCal ? cfg.aadhaarCal.calMm : cfg.calMm }) }),
              "Aadhaar Print Custom"
            ),
            cfg.aadhaarCal && cfg.aadhaarCal.custom && h("span", { className: "btns" },
              h("input", { type: "number", step: 0.5, style: { width: 56 }, title: "Aadhaar X mm", value: cfg.aadhaarCal.ox, onChange: e => updateModCal("aadhaarCal", { ox: parseFloat(e.target.value) || 0 }) }),
              h("input", { type: "number", step: 0.5, style: { width: 56 }, title: "Aadhaar Y mm", value: cfg.aadhaarCal.oy, onChange: e => updateModCal("aadhaarCal", { oy: parseFloat(e.target.value) || 0 }) }),
              h("input", { type: "number", step: 0.5, min: 75, max: 115, style: { width: 60 }, title: "Aadhaar 100mm", value: cfg.aadhaarCal.calMm, onChange: e => updateModCal("aadhaarCal", { calMm: parseFloat(e.target.value) || 100 }) })
            ),
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: !!(cfg.normalCal && cfg.normalCal.custom), onChange: e => updateModCal("normalCal", { custom: e.target.checked, ox: cfg.normalCal ? cfg.normalCal.ox : cfg.offsetXMm, oy: cfg.normalCal ? cfg.normalCal.oy : cfg.offsetYMm, calMm: cfg.normalCal ? cfg.normalCal.calMm : cfg.calMm }) }),
              "Normal Print Custom"
            ),
            cfg.normalCal && cfg.normalCal.custom && h("span", { className: "btns" },
              h("input", { type: "number", step: 0.5, style: { width: 56 }, title: "Normal X mm", value: cfg.normalCal.ox, onChange: e => updateModCal("normalCal", { ox: parseFloat(e.target.value) || 0 }) }),
              h("input", { type: "number", step: 0.5, style: { width: 56 }, title: "Normal Y mm", value: cfg.normalCal.oy, onChange: e => updateModCal("normalCal", { oy: parseFloat(e.target.value) || 0 }) }),
              h("input", { type: "number", step: 0.5, min: 75, max: 115, style: { width: 60 }, title: "Normal 100mm", value: cfg.normalCal.calMm, onChange: e => updateModCal("normalCal", { calMm: parseFloat(e.target.value) || 100 }) })
            )
          ),
          h("div", { className: "note" },
            "Active Sheet: ", h("strong", null, effW + "×" + effH + " mm · Offset (" + activeCal.ox + ", " + activeCal.oy + " mm) · Scale " + Math.round(10000 / (activeCal.calMm || 100)) + "%"),
            " · Safe margins cannot be queried from OS drivers; verify physically on paper."
          )
        ),

        h("div", { className: "studio-panel" },
          h("h3", { style: { margin: 0, fontSize: 15 } }, "Smart Calibration Test & Error Correction"),
          h("div", { className: "btns", style: { flexWrap: "wrap" } },
            h("button", { className: "sm p", onClick: () => runTestSheet("calibration", false) }, I.print || null, "Print Calibration Test Page"),
            h("button", { className: "sm", onClick: () => runTestSheet("calibration", true) }, I.pdf || null, "Download Calibration PDF"),
            h("button", { className: "sm", onClick: () => { setWizDraft(String(cfg.calMm || 100)); setWizStep(wizStep ? 0 : 1); } }, I.ruler || null, wizStep ? "Close Calibration Wizard" : "Start Calibration Wizard")
          ),
          wizStep > 0 && h("div", { className: "studio-panel", style: { padding: 10, background: "rgba(37,99,235,0.06)" } },
            h("div", { className: "note" }, "Print the Calibration Test Sheet, then enter how far right (+X) / down (+Y) marks shifted and actual 100 mm ruler length:"),
            h("div", { className: "ctrl", style: { borderTop: "none" } },
              h("label", { className: "pdf-field" }, h("span", null, "Measured 100mm:"), h("input", { type: "number", "aria-label": "Measured 100mm length", min: 75, max: 115, step: 0.5, value: wizDraft, style: { width: 72 }, onChange: e => setWizDraft(e.target.value) })),
              h("label", { className: "pdf-field" }, h("span", null, "Shift Err X (mm):"), h("input", { type: "number", "aria-label": "Measured Shift Err X mm", min: -25, max: 25, step: 0.5, value: errXDraft, style: { width: 64 }, onChange: e => setErrXDraft(e.target.value) })),
              h("label", { className: "pdf-field" }, h("span", null, "Shift Err Y (mm):"), h("input", { type: "number", "aria-label": "Measured Shift Err Y mm", min: -25, max: 25, step: 0.5, value: errYDraft, style: { width: 64 }, onChange: e => setErrYDraft(e.target.value) })),
              h("button", {
                className: "sm p",
                onClick: () => {
                  const res = applyMeasuredErrorCorrection({ ox: cfg.offsetXMm, oy: cfg.offsetYMm, calMm: cfg.calMm }, parseFloat(errXDraft) || 0, parseFloat(errYDraft) || 0, parseFloat(wizDraft));
                  updateCfg({ offsetXMm: res.ox, offsetYMm: res.oy, calMm: res.calMm });
                  setWizStep(0);
                  setStatusMsg("Applied calibration compensation → Offset (" + res.ox + ", " + res.oy + " mm) · 100mm=" + res.calMm + " mm.");
                }
              }, "Apply Calibration")
            )
          ),

          h("h3", { style: { margin: "6px 0 0", fontSize: 15 } }, "Paper Reinsertion Guide (Second Pass)"),
          h("div", { className: "ctrl", style: { borderTop: "none" } },
            h("label", { className: "pdf-field" },
              h("span", null, "Tray Printed Side:"),
              h("select", { "aria-label": "Tray Feed Side", value: cfg.feedSide, onChange: e => updateCfg({ feedSide: e.target.value }) },
                h("option", { value: "face-down" }, "Face-Down"),
                h("option", { value: "face-up" }, "Face-UP")
              )
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "Leading Edge:"),
              h("select", { "aria-label": "Tray Feed Edge", value: cfg.feedEdge, onChange: e => updateCfg({ feedEdge: e.target.value }) },
                h("option", { value: "top-first" }, "Top Edge First"),
                h("option", { value: "bottom-first" }, "Bottom Edge First")
              )
            ),
            h("button", { className: "sm", onClick: () => runTestSheet("feed", false) }, I.print || null, "Test Feed Direction"),
            h("button", { className: "sm", onClick: () => runTestSheet("feed", true) }, I.pdf || null, "Feed Test PDF")
          ),
          h(PaperInsertionDiagram, { feedSide: cfg.feedSide, feedEdge: cfg.feedEdge, orient: cfg.orient, compact: true }),

          h("h3", { style: { margin: "6px 0 0", fontSize: 15 } }, "Saved Printer Profiles"),
          h("div", { style: { display: "flex", gap: 6 } },
            h("input", { type: "text", value: newProfName, placeholder: "New profile name (e.g. Epson L3210 A4)", style: { flex: 1 }, onChange: e => setNewProfName(e.target.value) }),
            h("button", { className: "sm p", onClick: handleSaveProfile, disabled: !newProfName.trim() }, "Save Profile")
          ),
          profiles.map(p => h("div", { key: p.id, className: "batch-row" },
            h("div", { style: { minWidth: 0 } },
              h("strong", { style: { fontSize: 12.5 } }, p.name, p.id === activeId && h("span", { className: "studio-badge ok", style: { marginLeft: 6 } }, "ACTIVE")),
              h("div", { className: "note" }, p.paper.toUpperCase() + " · " + p.orient + " · Offset (" + p.offsetXMm + "," + p.offsetYMm + ") · " + p.feedSide)
            ),
            h("div", { className: "btns" },
              p.id !== activeId && h("button", { className: "sm p", onClick: () => selectProfile(p) }, "Use"),
              profiles.length > 1 && h("button", { className: "sm danger", onClick: () => handleDeleteProfile(p.id) }, "✕")
            )
          ))
        )
      ),

      h("div", { className: "studio-panel" },
        h("div", { style: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 } },
          h("div", null,
            h("strong", null, "Central Print Job Queue (" + queue.length + ")"),
            " · ",
            h("span", { className: "note" }, "Est. Total Sheets: " + queue.filter(j => !["cancelled", "completed"].includes(j.status)).reduce((a, j) => a + (j.pagesCount || 1) * (j.copies || 1), 0))
          ),
          h("div", { className: "btns" },
            h("button", {
              className: "sm p",
              onClick: () => {
                const job = enqueuePrintJob({ source: activeSourceLabel || "Current Studio", paper: cfg.paper, orient: cfg.orient, color: cfg.color, copies: cfg.copies, scaleMode: cfg.scaleMode });
                setQueue(loadJson(QUEUE_KEY, []));
                setStatusMsg("Queued " + job.id + " (" + job.source + ")");
              }
            }, I.plus || "+", " Queue Active Job"),
            queue.some(j => ["completed", "cancelled"].includes(j.status)) && h("button", {
              className: "sm",
              onClick: () => updateQueue(q => q.filter(j => !["completed", "cancelled"].includes(j.status)))
            }, "Clear Finished")
          )
        ),
        queue.length === 0
          ? h("span", { className: "note" }, "No jobs in queue yet. Add current Aadhaar, Photo Studio, or PDF job above.")
          : queue.map((j, idx) => h("div", { key: j.id, className: "batch-row", style: { flexWrap: "wrap" } },
              h("div", { style: { flex: "1 1 220px", minWidth: 0 } },
                h("div", { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
                  h("strong", null, j.id),
                  h("span", { className: "studio-badge " + (j.status === "completed" || j.status === "submitted" ? "ok" : (j.status === "failed" || j.status === "cancelled") ? "blocked" : "warn") }, j.status.toUpperCase()),
                  h("span", null, j.source)
                ),
                h("div", { className: "note" }, j.paper.toUpperCase() + " · " + j.copies + " copy · " + j.pagesCount + " pg · " + j.color + (j.note ? (" · " + j.note) : ""))
              ),
              h("div", { className: "btns" },
                idx > 0 && h("button", { className: "sm", title: "Move up priority", onClick: () => updateQueue(q => { const cp = q.slice(); [cp[idx - 1], cp[idx]] = [cp[idx], cp[idx - 1]]; return cp; }) }, "↑"),
                idx < queue.length - 1 && h("button", { className: "sm", title: "Move down priority", onClick: () => updateQueue(q => { const cp = q.slice(); [cp[idx + 1], cp[idx]] = [cp[idx], cp[idx + 1]]; return cp; }) }, "↓"),
                j.status === "pending" && h("button", { className: "sm", onClick: () => updateQueue(q => q.map(x => x.id === j.id ? { ...x, status: "paused", note: "Paused by operator" } : x)) }, "Pause"),
                j.status === "paused" && h("button", { className: "sm", onClick: () => updateQueue(q => q.map(x => x.id === j.id ? { ...x, status: "pending", note: "Resumed" } : x)) }, "Resume"),
                ["pending", "failed"].includes(j.status) && h("button", {
                  className: "sm p",
                  onClick: () => {
                    recordAndPrint({ ...cfg, paper: j.paper, orient: j.orient, color: j.color, copies: j.copies, scaleMode: j.scaleMode });
                    updateQueue(q => q.map(x => x.id === j.id ? { ...x, status: "submitted", note: "Browser dialog opened (physical printer confirmation manual)" } : x));
                  }
                }, "Submit Print"),
                j.status === "submitted" && h("button", { className: "sm", onClick: () => updateQueue(q => q.map(x => x.id === j.id ? { ...x, status: "completed", note: "Marked completed" } : x)) }, "Mark Done"),
                ["completed", "cancelled", "submitted"].includes(j.status) && h("button", { className: "sm", onClick: () => updateQueue(q => [{ ...j, id: "JOB-" + Math.random().toString(36).slice(2, 6).toUpperCase(), status: "pending", note: "Reprint queued", ts: new Date().toISOString() }].concat(q)) }, "Reprint"),
                !["completed", "cancelled"].includes(j.status) && h("button", { className: "sm danger", onClick: () => updateQueue(q => q.map(x => x.id === j.id ? { ...x, status: "cancelled", note: "Cancelled" } : x)) }, "Cancel")
              )
            ))
      ),

      (() => {
        const est = calculatePrintCost(rates, { pages: costPages, copies: cfg.copies, duplex: costDuplex, color: cfg.color, paper: cfg.paper });
        return h("div", { className: "studio-panel" },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
            h("strong", null, "Print Cost Calculator (Estimated Costs)"),
            h("span", { className: "studio-badge ok" }, "Est. Profit: ₹" + est.estProfit.toFixed(2) + " · Total: ₹" + est.totalCost.toFixed(2))
          ),
          h("div", { className: "ctrl", style: { borderTop: "none" } },
            h("label", { className: "pdf-field" }, h("span", null, "Pages:"), h("input", { type: "number", min: 1, max: 500, value: costPages, onChange: e => setCostPages(Math.max(1, +e.target.value || 1)) })),
            h("label", { className: "pdf-field" }, h("span", null, "Paper ₹/sh:"), h("input", { type: "number", min: 0, step: 0.5, value: rates.paperPerSheet, onChange: e => updateRates({ paperPerSheet: Math.max(0, +e.target.value || 0) }) })),
            h("label", { className: "pdf-field" }, h("span", null, "Color ₹/pg:"), h("input", { type: "number", min: 0, step: 0.5, value: rates.colorInkPerPage, onChange: e => updateRates({ colorInkPerPage: Math.max(0, +e.target.value || 0) }) })),
            h("label", { className: "pdf-field" }, h("span", null, "B&W ₹/pg:"), h("input", { type: "number", min: 0, step: 0.2, value: rates.bwInkPerPage, onChange: e => updateRates({ bwInkPerPage: Math.max(0, +e.target.value || 0) }) })),
            h("label", { className: "pdf-field" }, h("span", null, "Service ₹:"), h("input", { type: "number", min: 0, step: 1, value: rates.serviceFee, onChange: e => updateRates({ serviceFee: Math.max(0, +e.target.value || 0) }) })),
            h("label", { className: "pdf-field" }, h("span", null, "Sell ₹/pg:"), h("input", { type: "number", min: 0, step: 1, value: rates.sellPricePerPage, onChange: e => updateRates({ sellPricePerPage: Math.max(0, +e.target.value || 0) }) })),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: costDuplex, onChange: e => setCostDuplex(e.target.checked) }), "Duplex")
          ),
          h("div", { className: "note" },
            "Estimated Breakdown (" + est.totalPages + " pages, " + est.physicalSheets + " sheets, " + cfg.paper.toUpperCase() + ", " + cfg.color + "): ",
            "Paper ₹" + est.paperCost.toFixed(2) + " + Ink ₹" + est.inkCost.toFixed(2) + " + Service ₹" + est.serviceCost.toFixed(2) +
            " = ", h("strong", null, "Est. Cost ₹" + est.totalCost.toFixed(2)),
            " (₹" + est.perCopyCost.toFixed(2) + "/copy) · Revenue ₹" + est.sellingTotal.toFixed(2) + " · ",
            h("strong", null, "Est. Profit ₹" + est.estProfit.toFixed(2))
          )
        );
      })(),

      h("div", { className: "studio-panel" },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
          h("strong", null, "Print Job History (No Sensitive Image/ID Data Stored)"),
          history.length > 0 && h("button", { className: "sm danger", onClick: () => { setHistory([]); saveJson(HISTORY_KEY, []); } }, "Clear History")
        ),
        history.length === 0
          ? h("span", { className: "note" }, "No print jobs recorded in this session yet.")
          : history.slice(0, 8).map(j => h("div", { key: j.id, className: "batch-row" },
              h("span", null, new Date(j.ts).toLocaleString() + " — " + j.source + " (" + j.paper.toUpperCase() + ", " + j.orient + ", " + j.color + ")"),
              h("button", { className: "sm", onClick: () => recordAndPrint({ ...cfg, ...j }) }, "Repeat")
            ))
      )
    );
  }

  return {
    PAPER_SIZES,
    DEFAULT_PROFILES,
    DEFAULT_SAFE_MARGINS,
    DEFAULT_MOD_CAL,
    DEFAULT_COST_RATES,
    normalizeProfile,
    loadProfiles,
    saveProfiles,
    getActiveProfileId,
    setActiveProfileId,
    getCalibrationForModule,
    applyMeasuredErrorCorrection,
    computePrintableAreaWarnings,
    renderCalibrationTestPageCanvas,
    renderFeedTestPageCanvas,
    PaperInsertionDiagram,
    calculatePrintCost,
    enqueuePrintJob,
    buildPrintCss,
    applyPrintEnvironment,
    PrintManagerStudio
  };
});
