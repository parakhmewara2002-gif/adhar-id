(function (root) {
  "use strict";

  const React = root.React;
  const ReactDOM = root.ReactDOM;
  const ImgOps = root.AdahImg;
  const WorkerClient = root.AdahWorker;
  const PDF = root.AdahPDF;
  const St = root.AdahState;
  const I18n = root.AdahI18n;
  const { Editor } = root.AdahEditor;
  const I = St.I || {};
  const ILLUS = St.ILLUS || {};

  const h = React.createElement;
  const { useState, useRef, useEffect, useCallback, memo } = React;

  const BW0 = 85.6, BH0 = 54, GAP = 10, MAXN = St.MAXN, TOP = 16;
  const CACHE_PREFIX = "aadhaar-print-v2-";
  const APP_ASSETS = [
    "./index.html",
    "./styles.css",
    "./manifest.webmanifest",
    "./js/react.bundle.js",
    "./js/cv.js",
    "./js/image-ops.js",
    "./js/worker.js",
    "./js/worker-client.js",
    "./js/pdf.js",
    "./js/state.js",
    "./js/i18n.js",
    "./js/editor.js",
    "./js/pdf-loader.js",
    "./js/app.js",
    "./js/sw-register.js",
    "./js/pdf-core.js",
    "./js/pdf-viewer.js",
    "./js/pdf-annotations.js",
    "./js/pdf-editor.js",
    "./js/ocr-scanner.js",
    "./js/print-manager.js",
    "./js/projects-db.js",
    "./js/qr-barcode.js",
    "./js/templates-studio.js",
    "./js/batch-quality.js",
    "./js/studio-hub.js"
  ];
  const TEXT_COLORS = ["#000000", "#1d4ed8", "#b91c1c", "#15803d", "#4b5563"];
  const TEXT_FONTS = [
    { id: "sans", label: "Sans", css: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Devanagari", sans-serif' },
    { id: "serif", label: "Serif", css: 'Georgia, "Times New Roman", "Noto Serif Devanagari", serif' },
    { id: "mono", label: "Mono", css: '"Courier New", Courier, monospace' },
    { id: "display", label: "Display", css: '"Trebuchet MS", "Arial Black", "Noto Sans Devanagari", sans-serif' }
  ];

  const r1 = x => Math.round(x * 10) / 10;
  const num = St.num;
  const calmMql = (typeof window !== "undefined" && window.matchMedia) ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const calm = () => !!(calmMql && calmMql.matches);

  function fnvHash(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  // Re-download all offline files without deleting the saved copy first
  async function repairOfflineCache() {
    if (!navigator.serviceWorker) return false;
    const reg = await navigator.serviceWorker.getRegistration("./");
    if (!reg || !reg.active) return false;
    return new Promise(resolve => {
      const ch = new MessageChannel();
      ch.port1.onmessage = e => resolve(!!(e.data && e.data.ok));
      reg.active.postMessage({ type: "REPAIR" }, [ch.port2]);
    });
  }

  async function computeAssetSignature(isUpdateCheck) {
    const headers = isUpdateCheck ? { "x-update-check": "1" } : { "x-boot-sig": "1" };
    const mode = isUpdateCheck ? "no-store" : "force-cache";
    const parts = await Promise.all(APP_ASSETS.map(async url => {
      const res = await fetch(url, { cache: mode, headers });
      if (!res.ok) throw new Error("fetch_err");
      return res.text();
    }));
    return fnvHash(parts.join("\n/*---*/\n"));
  }

  function layoutOf(bw, gx, gy, mx, pageW, pageH) {
    const pw = (typeof pageW === "number" && pageW > 40) ? pageW : 210;
    const ph = (typeof pageH === "number" && pageH > 40) ? pageH : 297;
    const bh = bw * BH0 / BW0;
    const cols = Math.max(1, Math.floor((pw - 2 * mx + gx) / (bw + gx)));
    const rows = Math.max(1, Math.floor((ph - TOP - 10 + gy) / (bh + gy)));
    return { bh, cols, rows, perPage: Math.max(1, cols * rows) };
  }

  const FALLBACK_DEFAULT_PROFILE = {
    id: "p_a4_100",
    name: "Default Shop Printer (A4 100%)",
    paper: "a4",
    customW: 210,
    customH: 297,
    orient: "portrait",
    scaleMode: "100",
    customScale: 100,
    marginMm: 5,
    copies: 1,
    color: "color",
    offsetXMm: 0,
    offsetYMm: 0,
    calMm: 100,
    feedSide: "face-down",
    feedEdge: "top-first",
    safeMargins: { top: 5, right: 5, bottom: 5, left: 5 },
    aadhaarCal: { ox: 0, oy: 0, calMm: 100, custom: false },
    normalCal: { ox: 0, oy: 0, calMm: 100, custom: false }
  };

  function normProfileLocal(p) {
    if (root.AdahPrintMgr && root.AdahPrintMgr.normalizeProfile) return root.AdahPrintMgr.normalizeProfile(p);
    const src = (p && typeof p === "object") ? p : {};
    const smSrc = (src.safeMargins && typeof src.safeMargins === "object") ? src.safeMargins : {};
    const cl = (v, lo, hi, d) => (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
    return {
      ...FALLBACK_DEFAULT_PROFILE,
      ...src,
      orient: src.orient === "landscape" ? "landscape" : "portrait",
      offsetXMm: r1(cl(src.offsetXMm, -30, 30, 0)),
      offsetYMm: r1(cl(src.offsetYMm, -30, 30, 0)),
      calMm: r1(cl(src.calMm, 75, 115, 100)),
      feedSide: src.feedSide === "face-up" ? "face-up" : "face-down",
      feedEdge: src.feedEdge === "bottom-first" ? "bottom-first" : "top-first",
      safeMargins: {
        top: cl(smSrc.top, 0, 40, 5),
        right: cl(smSrc.right, 0, 40, 5),
        bottom: cl(smSrc.bottom, 0, 40, 5),
        left: cl(smSrc.left, 0, 40, 5)
      },
      aadhaarCal: src.aadhaarCal ? { ...FALLBACK_DEFAULT_PROFILE.aadhaarCal, ...src.aadhaarCal } : { ...FALLBACK_DEFAULT_PROFILE.aadhaarCal },
      normalCal: src.normalCal ? { ...FALLBACK_DEFAULT_PROFILE.normalCal, ...src.normalCal } : { ...FALLBACK_DEFAULT_PROFILE.normalCal }
    };
  }

  function readPrinterProfilesState() {
    if (root.AdahPrintMgr && root.AdahPrintMgr.loadProfiles) {
      const profiles = root.AdahPrintMgr.loadProfiles();
      const activeId = root.AdahPrintMgr.getActiveProfileId(profiles);
      return { profiles, activeId };
    }
    try {
      const raw = localStorage.getItem("aadhaarPrint.printerProfiles");
      const parsed = raw ? JSON.parse(raw) : null;
      const profiles = (Array.isArray(parsed) && parsed.length ? parsed : [FALLBACK_DEFAULT_PROFILE]).map(normProfileLocal);
      const savedId = localStorage.getItem("aadhaarPrint.activeProfileId") || "";
      const activeId = (savedId && profiles.some(p => p.id === savedId)) ? savedId : profiles[0].id;
      return { profiles, activeId };
    } catch (e) {
      return { profiles: [FALLBACK_DEFAULT_PROFILE], activeId: FALLBACK_DEFAULT_PROFILE.id };
    }
  }

  function getCalForModuleLocal(profile, moduleName) {
    if (root.AdahPrintMgr && root.AdahPrintMgr.getCalibrationForModule) {
      return root.AdahPrintMgr.getCalibrationForModule(profile, moduleName);
    }
    const p = normProfileLocal(profile);
    const mc = moduleName === "normal" ? p.normalCal : moduleName === "aadhaar" ? p.aadhaarCal : null;
    const useOverride = !!(mc && mc.custom);
    const calMm = useOverride ? (mc.calMm || 100) : (p.calMm || 100);
    return {
      profileId: p.id,
      profileName: p.name,
      orient: p.orient,
      ox: useOverride ? (mc.ox || 0) : (p.offsetXMm || 0),
      oy: useOverride ? (mc.oy || 0) : (p.offsetYMm || 0),
      calMm,
      scaleFactor: calMm && calMm !== 100 ? (100 / calMm) : 1,
      safeMargins: p.safeMargins,
      feedSide: p.feedSide,
      feedEdge: p.feedEdge,
      isModuleOverride: useOverride
    };
  }

  function computeOobLocal(boxes, pageW, pageH, safeMargins) {
    if (root.AdahPrintMgr && root.AdahPrintMgr.computePrintableAreaWarnings) {
      return root.AdahPrintMgr.computePrintableAreaWarnings(boxes, pageW, pageH, safeMargins);
    }
    const sm = safeMargins || { top: 5, right: 5, bottom: 5, left: 5 };
    const safeBox = { left: sm.left, top: sm.top, right: pageW - sm.right, bottom: pageH - sm.bottom };
    const warnings = [];
    (boxes || []).forEach(b => {
      if (!b) return;
      const x1 = b.x || 0, y1 = b.y || 0, x2 = x1 + (b.w || 0), y2 = y1 + (b.h || 0);
      const overL = x1 < safeBox.left - 0.15 ? r1(safeBox.left - x1) : 0;
      const overT = y1 < safeBox.top - 0.15 ? r1(safeBox.top - y1) : 0;
      const overR = x2 > safeBox.right + 0.15 ? r1(x2 - safeBox.right) : 0;
      const overB = y2 > safeBox.bottom + 0.15 ? r1(y2 - safeBox.bottom) : 0;
      if (overL || overT || overR || overB) {
        let clampDx = 0, clampDy = 0;
        if (overL && !overR) clampDx = Math.min(overL, safeBox.right - x2);
        else if (overR && !overL) clampDx = -Math.min(overR, x1 - safeBox.left);
        if (overT && !overB) clampDy = Math.min(overT, safeBox.bottom - y2);
        else if (overB && !overT) clampDy = -Math.min(overB, y1 - safeBox.top);
        warnings.push({ id: b.id, page: b.page || 0, kind: b.kind || "object", label: b.label || "Object", edges: { left: overL, top: overT, right: overR, bottom: overB }, clampDx: r1(clampDx), clampDy: r1(clampDy) });
      }
    });
    return { hasWarnings: warnings.length > 0, safeBox, warnings };
  }

  function nb(i, cols, n) {
    const c = i % cols;
    const r = (c + 1 < cols && i + 1 < n) ? i + 1 : (c > 0 ? i - 1 : -1);
    const v = i + cols < n ? i + cols : (i - cols >= 0 ? i - cols : -1);
    return { r, v };
  }

  function recordPerf(key, ms) {
    if (!root.__ADAH_PERF__) root.__ADAH_PERF__ = {};
    root.__ADAH_PERF__[key] = Math.round(ms * 10) / 10;
  }

  const HANDLE_DIRS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const ObjHandles = memo(function ObjHandles({ kind, objKey, labelPrefix, canRotate }) {
    return h(React.Fragment, null,
      HANDLE_DIRS.map(d => h("span", {
        key: d,
        className: "rh rh-" + d,
        "data-h": d,
        "data-kind": kind,
        "data-obj": objKey,
        title: "Drag to resize",
        "aria-label": labelPrefix + " resize " + d
      })),
      canRotate !== false && h("div", { className: "rh-rot-wrap" },
        h("div", { className: "rh-stem" }),
        h("button", {
          type: "button",
          className: "rh-rot",
          "data-h": "rot",
          "data-kind": kind,
          "data-obj": objKey,
          title: "Click: +90° | Drag: Rotate",
          "aria-label": "Rotate " + labelPrefix
        }, "⟳")
      )
    );
  });

  const TextLayer = memo(function TextLayer({ list, scale, selId, inlineTxId, passOx, passOy, oobIds, pageW, pageH, onSel, onInlineEdit, onBeginDrag, onMove, dragRef, pinchRef, locked }) {
    const pw = pageW || 210, ph = pageH || 297;
    const down = (e, x) => {
      if (e.isPrimary === false || (e.button && e.button !== 0) || (pinchRef && pinchRef.current)) return;
      if (e.target && e.target.closest && (e.target.closest(".rh, .rh-rot, .tx-inline"))) return;
      if (inlineTxId === x.id) return;
      e.stopPropagation();
      onSel(x.id);
      if (locked) return;
      dragRef.current = { id: x.id, px: e.clientX, py: e.clientY, x: x.x, y: x.y, moved: false };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {}
    };
    const move = e => {
      if (e.isPrimary === false || (pinchRef && pinchRef.current)) {
        dragRef.current = null;
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) > 2) {
        d.moved = true;
        if (onBeginDrag) onBeginDrag();
      }
      if (!d.moved) return;
      const k = 25.4 / 96 / (scale || 1);
      onMove(d.id, {
        x: r1(Math.max(0, Math.min(pw - 5, d.x + (e.clientX - d.px) * k))),
        y: r1(Math.max(0, Math.min(ph - 5, d.y + (e.clientY - d.py) * k)))
      });
    };
    const up = () => { dragRef.current = null; };
    const fontCss = id => (TEXT_FONTS.find(f => f.id === id) || TEXT_FONTS[0]).css;
    const ox = Number(passOx) || 0, oy = Number(passOy) || 0;
    return h("div", {
      className: "txl",
      style: (ox || oy) ? { transform: "translate(" + ox + "mm," + oy + "mm)" } : undefined
    }, list.map(x => {
      const isSel = x.id === selId;
      const isEditing = inlineTxId === x.id;
      const isOob = !!(oobIds && oobIds.has("tx-" + x.id));
      const maxWVal = x.boxW ? Math.min(pw - 10, Math.max(16, x.boxW)) : Math.max(24, (pw - 4) - x.x);
      return h("div", {
        key: x.id,
        "data-txid": x.id,
        role: "button",
        tabIndex: 0,
        "aria-label": "Text box: " + (x.t || "Empty"),
        className: "tx" + (isSel ? " sel" : "") + (isEditing ? " editing" : "") + (isOob ? " oob-warn" : ""),
        style: {
          left: 0,
          top: 0,
          transform: "translate(" + x.x + "mm," + x.y + "mm)" + (x.boxRot ? " rotate(" + x.boxRot + "deg)" : ""),
          maxWidth: maxWVal + "mm",
          width: x.boxW ? (x.boxW + "mm") : undefined,
          fontSize: x.sz + "pt",
          fontWeight: x.b ? 700 : 400,
          fontFamily: fontCss(x.font),
          color: x.color || "#000000"
        },
        onKeyDown: e => {
          if (isEditing || (e.target && e.target.tagName === "TEXTAREA")) return;
          if (e.key === " ") { e.preventDefault(); onSel(x.id); }
          else if (e.key === "Enter" || e.key === "F2") {
            e.preventDefault();
            onSel(x.id);
            if (onInlineEdit) onInlineEdit(x.id);
          }
        },
        onDoubleClick: e => {
          e.stopPropagation();
          onSel(x.id);
          if (onInlineEdit) onInlineEdit(x.id);
        },
        onTouchStart: e => { if (!isEditing && e.touches && e.touches.length === 1 && !(pinchRef && pinchRef.current)) onSel(x.id); },
        onPointerDown: e => down(e, x),
        onPointerMove: move,
        onPointerUp: up,
        onPointerCancel: up
      },
        isEditing
          ? h("textarea", {
              className: "tx-inline",
              "aria-label": "Inline text input",
              autoFocus: true,
              rows: Math.max(1, String(x.t || "").split("\n").length),
              value: x.t,
              onFocus: () => { if (onBeginDrag) onBeginDrag(); },
              onChange: e => onMove(x.id, { t: e.target.value }),
              onKeyDown: e => {
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (onInlineEdit) onInlineEdit(-1); }
              },
              onBlur: () => { if (onInlineEdit) onInlineEdit(-1); },
              onPointerDown: e => e.stopPropagation(),
              onMouseDown: e => e.stopPropagation(),
              onTouchStart: e => e.stopPropagation()
            })
          : x.t,
        isSel && !isEditing && h(ObjHandles, { kind: "text", objKey: x.id, labelPrefix: "Text" })
      );
    }));
  });

  const Ruler100 = memo(function Ruler100() {
    const ticks = [];
    for (let mm = 0; mm <= 100; mm += 5) {
      const hMm = mm % 50 === 0 ? 4.2 : mm % 10 === 0 ? 3.0 : 1.7;
      ticks.push(h("div", {
        key: mm,
        className: "ruler-tick",
        style: { left: mm + "mm", height: hMm + "mm" }
      }));
    }
    return h("div", { className: "ruler100", "aria-hidden": "true" },
      h("div", { className: "ruler-bar" }, ticks),
      h("div", { className: "ruler-txt" },
        h("div", { style: { display: "flex", justifyContent: "space-between" } },
          h("span", null, "0"), h("span", null, "50 mm"), h("span", null, "100 mm")
        ),
        h("div", null, "Scale check: ye line poori 100 mm (10 cm) ki honi chahiye")
      )
    );
  });

  const CutMarks = memo(function CutMarks() {
    return h("div", { className: "cut-marks", "aria-hidden": "true" },
      h("span", { className: "cut-tick tl" }),
      h("span", { className: "cut-tick tr" }),
      h("span", { className: "cut-tick bl" }),
      h("span", { className: "cut-tick br" })
    );
  });

  const Slot = memo(function Slot({ label, item, bw, bh, cut, sel, drag, off, oob, idx, bwMode, maskId, passTextOnly, onAddText, onFiles, onRotate, onClear, onEdit, onSelect }) {
    const inp = useRef(null), cam = useRef(null), spinT = useRef(0);
    const [spin, setSpin] = useState(false);
    useEffect(() => () => clearTimeout(spinT.current), []);
    const pick = () => inp.current && inp.current.click();
    const shoot = () => cam.current && cam.current.click();

    const input = h("input", {
      type: "file", accept: "image/*", hidden: true, multiple: true, ref: inp,
      onChange: e => { onFiles(idx, e.target.files); e.target.value = ""; }
    });
    const camInput = h("input", {
      type: "file", accept: "image/*", capture: "environment", hidden: true, ref: cam,
      onChange: e => { if (e.target.files && e.target.files[0]) onFiles(idx, [e.target.files[0]]); e.target.value = ""; }
    });
    const drop = {
      onDragOver: e => e.preventDefault(),
      onDrop: e => { e.preventDefault(); onFiles(idx, e.dataTransfer.files); }
    };
    const dim = {
      width: bw + "mm",
      height: bh + "mm",
      justifySelf: "center",
      alignSelf: "center",
      animationDelay: calm() ? "0ms" : Math.min(idx % 8, 8) * 28 + "ms"
    };

    if (!item) {
      if (passTextOnly) {
        return h("div", { className: "slot empty pass-guide-box" + (off ? " off" : "") + (cut ? " cut" : ""), style: dim, ...drop },
          h("div", { className: "pass-guide-inner" },
            h("b", null, "Box " + (idx + 1) + " · " + label),
            h("div", { className: "pick" },
              onAddText && h("button", { type: "button", className: "sm p", "aria-label": "Add text in Box " + (idx + 1), onClick: () => onAddText(idx) }, "+ Text"),
              h("button", { type: "button", className: "sm", "aria-label": label + " Ref Photo", onClick: pick }, I.image || null, "+ Photo")
            )
          ),
          input, camInput
        );
      }
      return h("div", { className: "slot empty" + (off ? " off" : ""), style: dim, ...drop },
        h("div", null,
          h("b", null, label),
          h("div", { className: "pick" },
            h("button", { type: "button", "aria-label": label + " Camera", onClick: shoot }, I.camera || null, "Camera"),
            h("button", { type: "button", "aria-label": label + " Gallery", onClick: pick }, I.image || null, "Gallery")
          )
        ),
        input, camInput
      );
    }

    const rot = (item.rot || 0) % 180 !== 0;
    const displaySrc = (bwMode && item.bwSrc) ? item.bwSrc : item.src;
    const style = {
      width: (rot ? bh : bw) + "mm",
      height: (rot ? bw : bh) + "mm",
      transform: "translate(-50%,-50%) rotate(" + (item.rot || 0) + "deg)"
    };
    return h("div", {
      className: "slot has" + (cut ? " cut" : "") + (sel ? " sel" : "") + (drag ? " drag" : "") + (spin ? " spin" : "") + (off ? " off" : "") + (oob ? " oob-warn" : ""),
      "data-i": idx,
      role: "button",
      tabIndex: 0,
      "aria-label": label + (sel ? ", selected" : ""),
      style: { ...dim, transform: "translate(" + (item.dx || 0) + "mm," + (item.dy || 0) + "mm)" + (item.boxRot ? " rotate(" + item.boxRot + "deg)" : "") },
      onKeyDown: e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") { e.preventDefault(); onEdit(idx); }
        else if (e.key === " ") { e.preventDefault(); onSelect(idx); }
      },
      ...drop
    },
      h("div", { className: "clip" },
        h("img", { key: item.uid || idx, src: displaySrc, style, alt: label, draggable: false })
      ),
      (item.side === "front" || item.side === "back") && h("span", {
        className: "slot-side-badge " + item.side
      }, item.side === "front" ? "Front" : "Back"),
      maskId && h("div", { className: "mask-strip-overlay", title: "Privacy mask preview enabled" }, "XXXX XXXX XXXX"),
      cut && h(CutMarks),
      item.label && h("div", { className: "cap" }, item.label),
      sel && h(ObjHandles, { kind: "aadhaar", objKey: idx, labelPrefix: label }),
      h("div", { className: "tools" },
        h("button", { type: "button", onClick: () => { if (calm()) { onRotate(idx); return; } clearTimeout(spinT.current); setSpin(true); onRotate(idx); spinT.current = setTimeout(() => setSpin(false), 300); }, title: "Rotate 90°", "aria-label": "Rotate " + label + " 90 degrees" }, I.rotR || "⟳"),
        h("button", { type: "button", onClick: () => onEdit(idx), title: "Crop / 4 Kone", "aria-label": "Edit " + label }, I.crop || "✂"),
        h("button", { type: "button", onClick: pick, title: "Change photo", "aria-label": "Change photo for " + label }, I.image || "🖼"),
        h("button", { type: "button", onClick: () => onClear(idx), title: "Remove", "aria-label": "Remove " + label }, I.close || "✕")
      ),
      input, camInput
    );
  });

  const HomeDashboard = memo(function HomeDashboard({
    active, lang, tr, filledCards, cnt, npCount, textCount, totalHistSteps, pdfReady,
    onImportAadhaar, onImportNormal, onOpenTab, onClearHist
  }) {
    void lang;
    return h("div", { className: "pane pane-dash" + (active ? "" : " pane-off") },
      h("div", { className: "dash-shell" },
        h("div", { className: "dash-hero" },
          h("div", { className: "dash-hero-top" },
            h("div", null,
              h("span", { className: "brand-badge ok" }, I.shield || null, "Offline Ready · 100% On-Device"),
              h("h1", null, tr("heroTitle", "Aadhaar Print Pro Studio")),
              h("p", null, tr("heroSub", "Precision ID card perspective cropping, A4 photo layout printing, and local vector PDF editing — zero uploads, zero cloud."))
            ),
            h("div", { className: "dash-quick" },
              h("button", { className: "p", onClick: onImportAadhaar }, I.image || null, tr("btnImportAadhaar", "Import Aadhaar Photos")),
              h("button", { onClick: onImportNormal }, I.camera || null, tr("btnImportPhoto", "Import Print Photos"))
            )
          )
        ),

        h("div", { className: "ws-grid" },
          h("div", { className: "ws-card" },
            ILLUS.aadhaar || null,
            h("div", { className: "ws-card-head" },
              h("h2", null, "Aadhaar Card Studio"),
              h("span", { className: "brand-badge" }, filledCards ? filledCards + " / " + cnt + " cards" : "85.6×54 mm")
            ),
            h("p", null, "Auto-detect front & back ID cards, fix 180° flips, correct 4-corner perspective, enhance clarity, and print exact-scale A4."),
            h("div", { className: "ws-feats" },
              h("span", { className: "ws-feat" }, "Auto Crop + 180°"),
              h("span", { className: "ws-feat" }, "4-Corner Loupe"),
              h("span", { className: "ws-feat" }, "B&W Ink-Saver"),
              h("span", { className: "ws-feat" }, "100mm Ruler")
            ),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("aadhaar-cards") }, "Open Aadhaar Studio", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            ILLUS.photo || null,
            h("div", { className: "ws-card-head" },
              h("h2", null, "Photo Print Studio"),
              h("span", { className: "brand-badge" }, npCount ? npCount + " photos" : "1 / 2 / 4-Up A4")
            ),
            h("p", null, "Arrange multi-format photos (JPG, PNG, WebP) in 1, 2, or 4-per-page A4 grids with visual Fit/Fill, auto-clean, and custom margins."),
            h("div", { className: "ws-feats" },
              h("span", { className: "ws-feat" }, "Visual Grids"),
              h("span", { className: "ws-feat" }, "Fit & Fill"),
              h("span", { className: "ws-feat" }, "Smart Clean"),
              h("span", { className: "ws-feat" }, "254 DPI PDF")
            ),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("normal") }, "Open Photo Print", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            ILLUS.pdf || null,
            h("div", { className: "ws-card-head" },
              h("h2", null, "PDF Editor Pro"),
              h("span", { className: "brand-badge" }, pdfReady ? "Engine Loaded" : "Vector · Lazy")
            ),
            h("p", null, "Open, merge, split, reorder, rotate, search, annotate, sign, watermark, compress, and password-protect PDFs offline."),
            h("div", { className: "ws-feats" },
              h("span", { className: "ws-feat" }, "Merge & Split"),
              h("span", { className: "ws-feat" }, "Signature Pad"),
              h("span", { className: "ws-feat" }, "Devanagari Text"),
              h("span", { className: "ws-feat" }, "AES Encrypt")
            ),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("pdf") }, "Open PDF Editor", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            h("div", { className: "ws-card-head" },
              h("h2", null, "Document Scanner & OCR"),
              h("span", { className: "brand-badge" }, "Camera · Searchable PDF")
            ),
            h("p", null, "Scan documents from camera or files, auto-detect edges, apply B&W cleanup, inspect offline OCR status, and export searchable PDFs."),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("scanner") }, "Open Scanner", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            h("div", { className: "ws-card-head" },
              h("h2", null, "Print Manager & Calibration"),
              h("span", { className: "brand-badge" }, "100% Scale Wizard")
            ),
            h("p", null, "Save printer profiles, run the 100 mm physical ruler calibration wizard, configure margins/color, and repeat recent print jobs."),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("print") }, "Open Print Manager", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            h("div", { className: "ws-card-head" },
              h("h2", null, "Projects, Backup & Privacy"),
              h("span", { className: "brand-badge ok" }, "IndexedDB · PIN Lock")
            ),
            h("p", null, "Save & duplicate studio layout presets in IndexedDB, export/import JSON backups, inspect cache usage, and configure local PIN lock."),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("projects") }, "Open Projects", I.arrowRightSm || null)
            )
          ),

          h("div", { className: "ws-card" },
            h("div", { className: "ws-card-head" },
              h("h2", null, tr("toolsHubTitle", "All-in-One Studio Hub")),
              h("span", { className: "brand-badge" }, "QR · Batch · Templates")
            ),
            h("p", null, tr("toolsHubSub", "QR & Barcode Studio, Custom ID/Template Designer, Smart Batch & Quality Lab, Document Index, Signature & Backup Manager.")),
            h("div", { className: "ws-actions" },
              h("button", { className: "p", onClick: () => onOpenTab("tools") }, tr("btnOpenTools", "Open Studio Hub"), I.arrowRightSm || null)
            )
          )
        ),

        (filledCards > 0 || npCount > 0 || textCount > 0) && h("div", { className: "session-strip" },
          h("div", { className: "session-pills" },
            h("strong", null, "Active Session:"),
            filledCards > 0 && h("button", { className: "sm", onClick: () => onOpenTab("aadhaar-cards") }, I.card || null, filledCards + " Aadhaar card(s)"),
            npCount > 0 && h("button", { className: "sm", onClick: () => onOpenTab("normal") }, I.image || null, npCount + " Print photo(s)"),
            textCount > 0 && h("span", { className: "session-pill" }, textCount + " Text overlay(s)")
          ),
          totalHistSteps > 0 && h("button", { className: "sm danger", onClick: onClearHist }, I.trash || null, "Clear Undo Buffers")
        )
      )
    );
  });

  function App() {
    const S0 = useRef(null);
    if (!S0.current) S0.current = St.loadSettings();
    const S = S0.current;

    const [theme, setTheme] = useState(() => ["auto", "light", "dark"].includes(S.theme) ? S.theme : "auto");
    const [bw, setBw] = useState(() => num(S.bw, 40, 190, BW0));
    const [gx, setGx] = useState(() => num(S.gx, 0, 20, GAP));
    const [gy, setGy] = useState(() => num(S.gy, 0, 30, GAP));
    const [mx, setMx] = useState(() => num(S.mx, 0, 30, 5));
    const [sizeLock, setSizeLock] = useState(!!S.sizeLock);
    const [autoOn, setAutoOn] = useState(S.autoOn !== false);
    const [tab, setTab] = useState(() => {
      if (S.tab === "normal") return "aadhaar";
      return ["home", "aadhaar", "pdf", "scanner", "print", "projects", "tools"].includes(S.tab) ? S.tab : "home";
    });
    const [aadhaarMode, setAadhaarMode] = useState(() => (S.tab === "normal" || S.aadhaarMode === "normal") ? "normal" : "cards");
    const isNormalSub = aadhaarMode === "normal";
    const [lang, setLang] = useState(() => I18n ? I18n.getSavedLang() : "en");
    const tr = useCallback((k, fb) => (I18n ? I18n.t(lang, k, fb) : (fb || k)), [lang]);
    const toggleLang = () => {
      const next = lang === "en" ? "hi" : "en";
      if (I18n) I18n.saveLang(next);
      setLang(next);
    };
    const [maskIdPreview, setMaskIdPreview] = useState(false);
    const [passA, setPassA] = useState(() => ({
      textOnly: false,
      includeDate: false,
      boxGuide: S.passBoxGuideA !== false,
      ox: num(S.passOxA, -10, 10, 0),
      oy: num(S.passOyA, -10, 10, 0),
      ghostOpacity: num(S.ghostOpacityA, 0, 0.85, 0.25)
    }));
    const [passN, setPassN] = useState(() => ({
      textOnly: false,
      includeDate: false,
      boxGuide: S.passBoxGuideN !== false,
      ox: num(S.passOxN, -10, 10, 0),
      oy: num(S.passOyN, -10, 10, 0),
      ghostOpacity: num(S.ghostOpacityN, 0, 0.85, 0.25)
    }));
    const [ghostRefA, setGhostRefA] = useState("");
    const [ghostRefN, setGhostRefN] = useState("");
    const [printerState, setPrinterState] = useState(() => readPrinterProfilesState());
    const [safePrintModal, setSafePrintModal] = useState(null);
    // Safe-area check optional: default OFF so cards can be zoomed/enlarged freely.
    const [safeCheck, setSafeCheck] = useState(() => { try { return localStorage.getItem("aadhaarPrint.safeCheck") === "1"; } catch (e) { return false; } });
    const toggleSafeCheck = v => { setSafeCheck(v); try { localStorage.setItem("aadhaarPrint.safeCheck", v ? "1" : "0"); } catch (e) {} };
    const [testPrintSrc, setTestPrintSrc] = useState("");
    const [showFeedHelp, setShowFeedHelp] = useState(false);
    const [inlineOcr, setInlineOcr] = useState(null);
    const [inlineOcrBusy, setInlineOcrBusy] = useState(false);
    const [inlineOcrLang, setInlineOcrLang] = useState(() => {
      try {
        const s = localStorage.getItem("aadhaarPrint.ocrLang");
        return ["hin", "eng", "hin+eng"].includes(s) ? s : "hin+eng";
      } catch (e) { return "hin+eng"; }
    });
    const [pdfReady, setPdfReady] = useState(() => !!(window.AdahPdfEditor && window.AdahPdfEditor.PdfEditorApp));
    const [pdfMounted, setPdfMounted] = useState(() => S.tab === "pdf");
    const [pdfErr, setPdfErr] = useState("");
    const [pdfTry, setPdfTry] = useState(0);
    const [studioMods, setStudioMods] = useState(() => ({
      scanner: !!(window.AdahScanner && window.AdahScanner.ScannerStudio),
      print: !!(window.AdahPrintMgr && window.AdahPrintMgr.PrintManagerStudio),
      projects: !!(window.AdahProjects && window.AdahProjects.ProjectsStudio),
      tools: !!(window.AdahStudioHub && window.AdahStudioHub.StudioHubApp)
    }));
    const [privacyOpen, setPrivacyOpen] = useState(false);
    const [pinHash, setPinHash] = useState(() => {
      try { return localStorage.getItem("aadhaarPrint.pinHash") || ""; } catch (e) { return ""; }
    });
    const [appLocked, setAppLocked] = useState(() => {
      try { return !!localStorage.getItem("aadhaarPrint.pinHash"); } catch (e) { return false; }
    });
    const [pinInput, setPinInput] = useState("");
    const [pinNewInput, setPinNewInput] = useState("");
    const [pinErr, setPinErr] = useState("");
    const [pinFails, setPinFails] = useState(0);
    const [pinLockUntil, setPinLockUntil] = useState(0);
    const [storageEst, setStorageEst] = useState(null);
    const [recoverPrompt, setRecoverPrompt] = useState(() => {
      try {
        const dirty = localStorage.getItem("aadhaarPrint.dirtySession") === "1";
        const raw = localStorage.getItem("aadhaarPrint.autosaveDraft");
        if (!dirty || !raw) return null;
        const parsed = JSON.parse(raw);
        return St.sanitizeJsonValue ? St.sanitizeJsonValue(parsed) : parsed;
      } catch (e) { return null; }
    });
    const [np, setNp] = useState(() => ({
      fit: (S.np && S.np.fit === "fill") ? "fill" : "fit",
      per: (S.np && [1, 2, 4].indexOf(S.np.per) >= 0) ? S.np.per : 1,
      preset: (S.np && ImgOps.PHOTO_PRESETS && ImgOps.PHOTO_PRESETS[S.np.preset]) ? S.np.preset : "a4grid",
      customW: num(S.np && S.np.customW, 15, 200, 35),
      customH: num(S.np && S.np.customH, 15, 280, 45),
      lockAspect: S.np ? S.np.lockAspect !== false : true,
      margin: num(S.np && S.np.margin, 0, 40, 8),
      gap: num(S.np && S.np.gap, 0, 30, 6),
      dpi: (S.np && [150, 254, 300].includes(S.np.dpi)) ? S.np.dpi : 254,
      quality: (S.np && ["high", "standard", "draft"].includes(S.np.quality)) ? S.np.quality : "high",
      borderMm: num(S.np && S.np.borderMm, 0, 3, 0),
      borderColor: (S.np && typeof S.np.borderColor === "string") ? S.np.borderColor : "#cbd5e1",
      bgColor: (S.np && typeof S.np.bgColor === "string") ? S.np.bgColor : "#ffffff",
      whiteBgClean: !!(S.np && S.np.whiteBgClean),
      bright: num(S.np && S.np.bright, -60, 60, 0),
      contrast: num(S.np && S.np.contrast, 0.5, 2.0, 1),
      sat: num(S.np && S.np.sat, 0, 2.0, 1),
      sharp: num(S.np && S.np.sharp, 0, 3.0, 0),
      auto: !!(S.np && S.np.auto)
    }));
    const [npSel, setNpSel] = useState(0);
    const [cut, setCut] = useState(S.cut !== false);
    const [locked, setLocked] = useState(!!S.locked);
    const [showDate, setShowDate] = useState(S.showDate !== false);
    const [dateMode, setDateMode] = useState(S.dateMode === "custom" ? "custom" : "auto");
    const [customDate, setCustomDate] = useState(() => typeof S.customDate === "string" ? S.customDate : new Date().toLocaleDateString("en-GB"));
    const [bwInkSaver, setBwInkSaver] = useState(!!S.bwInkSaver);
    const [showRuler100, setShowRuler100] = useState(!!S.showRuler100);
    const [calMm, setCalMm] = useState(() => num(S.calMm, 75, 115, 100));
    const [calDraft, setCalDraft] = useState(() => String(num(S.calMm, 75, 115, 100)));
    const [stamps, setStamps] = useState(() => St.loadStamps());

    // Separated Undoable Document States per Tab (lazy initializers prevent per-render array allocation)
    const [histA, setHistA] = useState(() => St.createHistory({
      items: St.blankItems(),
      show: St.blankShow(),
      n: Math.round(num(S.n, 1, MAXN, 4)),
      dw: Array.from({ length: MAXN }, (_, i) => num(Array.isArray(S.dw) ? S.dw[i] : 0, -170, 400, 0)),
      texts: []
    }));
    const [histN, setHistN] = useState(() => St.createHistory({
      npItems: [],
      texts: []
    }));

    const histARef = useRef(histA); histARef.current = histA;
    const histNRef = useRef(histN); histNRef.current = histN;
    const knownBlobs = useRef(new Set());

    const docA = histA.present;
    const docN = histN.present;
    const { items, show, n, dw, texts: textsA } = docA;
    const { npItems, texts: textsN } = docN;

    const [secA, setSecA] = useState("print");
    const [sel, setSel] = useState(-1);
    const [txSel, setTxSel] = useState(-1);
    const [inlineTxId, setInlineTxId] = useState(-1);
    const [activeSelKind, setActiveSelKind] = useState("aadhaar");
    const [dragI, setDragI] = useState(-1);
    const [dragNpI, setDragNpI] = useState(-1);
    const [pinchHud, setPinchHud] = useState("");
    const [edit, setEdit] = useState(-1);
    const [editNormal, setEditNormal] = useState(-1);
    const editRef = useRef(-1); editRef.current = edit;
    const [editAuto, setEditAuto] = useState(false);
    const [scale, setScale] = useState(1);
    const [statOn, setStatOn] = useState(false);
    const [toast, setToast] = useState(null);
    const [errBanner, setErrBanner] = useState("");
    const [busyMsg, setBusyMsg] = useState("");
    const [pdfBusy, setPdfBusy] = useState(false);

    const [upd, setUpd] = useState(false);
    const [chk, setChk] = useState("");
    const [buildSig, setBuildSig] = useState("");
    const bootSigRef = useRef("");
    const lastChk = useRef(0);

    const txId = useRef(0), txInp = useRef(null);
    const multi = useRef(null), npFile = useRef(null), npCam = useRef(null), npRepl = useRef(null);
    const npReplIdx = useRef(-1);
    const statT = useRef(0), toastT = useRef(0);
    const npBusy = useRef({});
    const bwBusy = useRef({});
    const activeDragRef = useRef(null);
    const pinchRef = useRef(null);
    const textDragRef = useRef(null);

    const today = new Date().toLocaleDateString("en-GB");
    const activeDate = dateMode === "custom" ? customDate : today;
    const toIsoDate = dmy => {
      const m = String(dmy || "").trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
      return m ? (m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0")) : "";
    };
    const fromIsoDate = iso => {
      const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? (m[3] + "/" + m[2] + "/" + m[1]) : "";
    };

    const activeProfile = normProfileLocal(printerState.profiles.find(p => p.id === printerState.activeId) || printerState.profiles[0]);
    const effCal = getCalForModuleLocal(activeProfile, isNormalSub ? "normal" : "aadhaar");
    const isLandscape = activeProfile.orient === "landscape";
    const pageW = isLandscape ? 297 : 210;
    const pageH = isLandscape ? 210 : 297;
    const L = layoutOf(bw, gx, gy, mx, pageW, pageH), bh = L.bh, perPage = L.perPage;
    const cnt = Math.min(n, MAXN);
    const colsU = Math.min(cnt, L.cols);
    const numPages = Math.max(1, Math.ceil(cnt / perPage));
    const sheetPx = pageW * 96 / 25.4;
    const sheetHPx = pageH * 96 / 25.4;

    const docARef = useRef(docA); docARef.current = docA;
    const docNRef = useRef(docN); docNRef.current = docN;
    const lockedRef = useRef(false); lockedRef.current = locked;
    const sizeLockRef = useRef(false); sizeLockRef.current = sizeLock;
    const isNormalRef = useRef(false); isNormalRef.current = isNormalSub;
    const activeKindRef = useRef("aadhaar"); activeKindRef.current = activeSelKind;
    const selRef = useRef(-1); selRef.current = sel;
    const npSelRef = useRef(0); npSelRef.current = npSel;
    const txSelRef = useRef(-1); txSelRef.current = txSel;
    const bwRef = useRef(BW0); bwRef.current = bw;
    const scaleRef = useRef(1); scaleRef.current = scale;
    const layRef = useRef({ cols: 2, n: 4, perPage: 8 });
    layRef.current = { cols: colsU, n: cnt, perPage };
    const npLayRef = useRef({ per: 1, ncols: 1, nrows: 1, ng: 0, ncw: 194, nch: 280.6, count: 0 });

    // Apply theme attribute cleanly
    useEffect(() => {
      if (theme === "auto") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
    }, [theme]);

    // Safe blob URL lifecycle management across both tabs' undo stacks
    useEffect(() => {
      const active = new Set();
      St.collectAllHistoryBlobs(histA).forEach(u => { active.add(u); knownBlobs.current.add(u); });
      St.collectAllHistoryBlobs(histN).forEach(u => { active.add(u); knownBlobs.current.add(u); });
      knownBlobs.current.forEach(u => {
        if (!active.has(u)) {
          try { URL.revokeObjectURL(u); } catch (e) {}
          knownBlobs.current.delete(u);
        }
      });
    }, [histA, histN]);

    useEffect(() => () => {
      clearTimeout(toastT.current);
      clearTimeout(statT.current);
      knownBlobs.current.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    }, []);

    // Keep sel, npSel, edit & editNormal clamped safely
    useEffect(() => {
      if (sel >= cnt) setSel(cnt - 1);
      if (edit >= 0 && (edit >= cnt || !items[edit])) setEdit(-1);
    }, [cnt, items, sel, edit]);
    useEffect(() => {
      if (npSel >= npItems.length && npItems.length > 0) setNpSel(npItems.length - 1);
      if (editNormal >= 0 && (editNormal >= npItems.length || !npItems[editNormal])) setEditNormal(-1);
    }, [npItems, npSel, editNormal]);

    const showToast = useCallback((msg, canUndo) => {
      clearTimeout(toastT.current);
      setToast({ msg, canUndo: !!canUndo });
      toastT.current = setTimeout(() => setToast(null), 5500);
    }, []);

    const isCardCanvas = tab === "aadhaar" && !isNormalSub;
    const isNormalActive = tab === "aadhaar" && isNormalSub;

    // Active tab history dispatcher
    const commitActive = useCallback((updater, replace) => {
      if (isCardCanvas) setHistA(h0 => St.commitHistory(h0, updater, replace));
      else setHistN(h0 => St.commitHistory(h0, updater, replace));
    }, [isCardCanvas]);

    const commitA = useCallback((updater, replace) => setHistA(h0 => St.commitHistory(h0, updater, replace)), []);
    const patchA = useCallback(updater => setHistA(h0 => St.patchHistory(h0, updater)), []);
    const pushSnapA = useCallback(() => setHistA(St.pushSnapshotHistory), []);

    const commitN = useCallback((updater, replace) => setHistN(h0 => St.commitHistory(h0, updater, replace)), []);
    const patchN = useCallback(updater => setHistN(h0 => St.patchHistory(h0, updater)), []);
    const pushSnapN = useCallback(() => setHistN(St.pushSnapshotHistory), []);

    const curHist = isCardCanvas ? histA : histN;

    const undo = useCallback(() => {
      activeDragRef.current = null;
      textDragRef.current = null;
      if (isCardCanvas) setHistA(St.undoHistory);
      else setHistN(St.undoHistory);
      setToast(null);
    }, [isCardCanvas]);

    const redo = useCallback(() => {
      activeDragRef.current = null;
      textDragRef.current = null;
      if (isCardCanvas) setHistA(St.redoHistory);
      else setHistN(St.redoHistory);
      setToast(null);
    }, [isCardCanvas]);

    const clearPrivacyHistory = useCallback(() => {
      setHistA(h0 => ({ past: [], present: h0.present, future: [] }));
      setHistN(h0 => ({ past: [], present: h0.present, future: [] }));
      showToast("Undo history aur purane photo buffers saaf kar diye gaye ✓", false);
    }, [showToast]);

    // Responsive preview scaling (accounts for desktop studio sidebar >=980px & orientation)
    useEffect(() => {
      const fit = () => {
        const cw = document.documentElement.clientWidth;
        const avail = cw >= 980 ? Math.max(320, cw - 420) : (cw - 24);
        const s = Math.min(1, avail / sheetPx);
        setScale(s);
        document.documentElement.style.setProperty("--sheet-scale", s.toFixed(4));
      };
      fit();
      window.addEventListener("resize", fit);
      window.addEventListener("orientationchange", fit);
      return () => {
        window.removeEventListener("resize", fit);
        window.removeEventListener("orientationchange", fit);
      };
    }, [sheetPx]);

    useEffect(() => {
      const onProfChange = () => setPrinterState(readPrinterProfilesState());
      window.addEventListener("adah-print-profiles", onProfChange);
      return () => window.removeEventListener("adah-print-profiles", onProfChange);
    }, []);

    useEffect(() => {
      const useCal = effCal.isModuleOverride ? effCal.calMm : calMm;
      const ps = useCal && useCal !== 100 ? (100 / useCal) : 1;
      const ox = Number(effCal.ox) || 0;
      const oy = Number(effCal.oy) || 0;
      document.documentElement.style.setProperty("--print-scale", ps.toFixed(4));
      document.documentElement.style.setProperty("--print-ox", ox + "mm");
      document.documentElement.style.setProperty("--print-oy", oy + "mm");
      if (window.AdahPrintMgr && window.AdahPrintMgr.applyPrintEnvironment) {
        window.AdahPrintMgr.applyPrintEnvironment(activeProfile, useCal, ox, oy);
      } else {
        let st = document.getElementById("adah-print-cfg");
        if (!st) { st = document.createElement("style"); st.id = "adah-print-cfg"; document.head.appendChild(st); }
        st.textContent = `@page { size: ${pageW}mm ${pageH}mm; margin: ${Math.max(0, Number(activeProfile.marginMm) || 0)}mm; } :root { --print-scale: ${ps.toFixed(4)}; --print-ox: ${ox}mm; --print-oy: ${oy}mm; }`;
      }
    }, [calMm, activeProfile, effCal.calMm, effCal.ox, effCal.oy, effCal.isModuleOverride, pageW, pageH]);

    const updateActiveProfile = useCallback(patch => {
      setPrinterState(prev => {
        const cur = normProfileLocal(prev.profiles.find(p => p.id === prev.activeId) || prev.profiles[0]);
        const nextProf = normProfileLocal({ ...cur, ...patch });
        const nextList = prev.profiles.map(p => p.id === nextProf.id ? nextProf : p);
        try {
          if (window.AdahPrintMgr && window.AdahPrintMgr.saveProfiles) {
            window.AdahPrintMgr.saveProfiles(nextList);
          } else {
            localStorage.setItem("aadhaarPrint.printerProfiles", JSON.stringify(nextList));
            window.dispatchEvent(new CustomEvent("adah-print-profiles"));
          }
        } catch (e) {}
        return { profiles: nextList, activeId: nextProf.id };
      });
    }, []);

    const selectActiveProfileById = useCallback(id => {
      setPrinterState(prev => {
        const found = prev.profiles.find(p => p.id === id);
        if (!found) return prev;
        try {
          if (window.AdahPrintMgr && window.AdahPrintMgr.setActiveProfileId) {
            window.AdahPrintMgr.setActiveProfileId(found.id);
          } else {
            localStorage.setItem("aadhaarPrint.activeProfileId", found.id);
            window.dispatchEvent(new CustomEvent("adah-print-profiles"));
          }
        } catch (e) {}
        const c = found.calMm || 100;
        setCalMm(c);
        setCalDraft(String(c));
        return { ...prev, activeId: found.id };
      });
    }, []);

    // Persist settings & stamps safely
    useEffect(() => {
      const ok = St.saveSettings({
        theme, n, bw, gx, gy, mx, dw, sizeLock, autoOn, tab, aadhaarMode, np, cut, locked,
        showDate, dateMode, customDate, bwInkSaver, showRuler100, calMm,
        passOxA: passA.ox, passOyA: passA.oy, passOxN: passN.ox, passOyN: passN.oy,
        ghostOpacityA: passA.ghostOpacity, ghostOpacityN: passN.ghostOpacity,
        passBoxGuideA: passA.boxGuide, passBoxGuideN: passN.boxGuide
      });
      if (!ok) setErrBanner("Browser storage full hai — settings save nahi ho paayin.");
    }, [theme, n, bw, gx, gy, mx, dw, sizeLock, autoOn, tab, aadhaarMode, np, cut, locked, showDate, dateMode, customDate, bwInkSaver, showRuler100, calMm, passA.ox, passA.oy, passN.ox, passN.oy, passA.ghostOpacity, passN.ghostOpacity, passA.boxGuide, passN.boxGuide]);

    useEffect(() => {
      const ok = St.saveStamps(stamps);
      if (!ok) setErrBanner("Saved stamps store nahi ho paaye (storage full).");
    }, [stamps]);

    // Lazy-load PDF Editor modules on first visit to PDF tab
    useEffect(() => {
      if (tab !== "pdf") return;
      setPdfMounted(true);
      if (window.AdahPdfEditor && window.AdahPdfEditor.PdfEditorApp) {
        setPdfReady(true);
        return;
      }
      if (!window.AdahPdfLoader) {
        setPdfErr("PDF loader script available nahi hai.");
        return;
      }
      let alive = true;
      setPdfErr("");
      window.AdahPdfLoader.ensurePdfEngines()
        .then(() => { if (alive) setPdfReady(true); })
        .catch(err => { if (alive) setPdfErr((err && err.message) || "PDF engine load failed."); });
      return () => { alive = false; };
    }, [tab, pdfTry]);

    // Lazy-load secondary Studio tabs (Scanner / Print Manager / Projects / Studio Hub) on demand only
    useEffect(() => {
      if (!window.AdahPdfLoader || typeof window.AdahPdfLoader.ensureModule !== "function") return;
      const map = {
        scanner: "./js/ocr-scanner.js",
        print: "./js/print-manager.js",
        projects: "./js/projects-db.js",
        tools: "./js/studio-hub.js"
      };
      const src = map[tab];
      if (!src || studioMods[tab]) return;
      let alive = true;
      window.AdahPdfLoader.ensureModule(src).then(() => {
        if (alive) setStudioMods(m => ({ ...m, [tab]: true }));
      }).catch(err => {
        if (alive) setErrBanner("Yeh section offline load nahi hua. Ek baar internet se kholein, phir dobara try karein.");
      });
      return () => { alive = false; };
    }, [tab, studioMods]);

    // Load storage estimate when privacy modal opens
    useEffect(() => {
      if (!privacyOpen) return;
      if (navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then(setStorageEst).catch(() => {});
      }
    }, [privacyOpen]);

    // Text ids restored from a draft/project must never be handed out again
    useEffect(() => {
      let top = txId.current;
      [textsA, textsN].forEach(arr => (arr || []).forEach(x => { if (x && typeof x.id === "number" && x.id > top) top = x.id; }));
      txId.current = top;
    }, [textsA, textsN]);

    // Autosave layout & text metadata for session recovery + mark dirty closure safely
    useEffect(() => {
      const hasWork = items.some(Boolean) || npItems.length > 0 || textsA.length > 0 || textsN.length > 0;
      if (recoverPrompt && !hasWork) return;
      const t = setTimeout(() => {
        try {
          const snapshot = {
            ts: Date.now(),
            tab, aadhaarMode, n, bw, gx, gy, mx, calMm, showDate, dateMode, customDate, bwInkSaver, cut, np,
            // With a PIN lock set, typed names/numbers are not kept in the browser draft
            textsA: pinHash ? [] : textsA, textsN: pinHash ? [] : textsN
          };
          localStorage.setItem("aadhaarPrint.autosaveDraft", JSON.stringify(snapshot));
          if (hasWork) localStorage.setItem("aadhaarPrint.dirtySession", "1");
          else localStorage.removeItem("aadhaarPrint.dirtySession");
        } catch (e) {}
      }, 450);
      return () => clearTimeout(t);
    }, [items, npItems, textsA, textsN, tab, aadhaarMode, n, bw, gx, gy, mx, calMm, showDate, dateMode, customDate, bwInkSaver, cut, np, recoverPrompt, pinHash]);

    // Non-double-enhanced B&W Ink-saver baking keyed by uid + src (no stale idx bugs!)
    useEffect(() => {
      if (!bwInkSaver) return;
      items.forEach(it => {
        if (!it || it.bwSrc) return;
        const jobKey = "a:" + it.uid + ":" + it.src;
        if (bwBusy.current[jobKey]) return;
        bwBusy.current[jobKey] = true;

        (async () => {
          try {
            let bwUrl = null;
            if (it.orig && it.p) {
              const bwParams = {
                ...it.p,
                peek: false,
                enh: { ...(it.p.enh || ImgOps.ENH_OFF), on: true, gray: true, inkSaver: true }
              };
              bwUrl = await WorkerClient.renderCard(it.orig, null, bwParams, true);
            } else {
              bwUrl = await WorkerClient.bakeBw(it.src);
            }
            if (!bwUrl) return;
            patchA(d => ({
              ...d,
              items: d.items.map(x => (x && x.uid === it.uid && x.src === it.src) ? { ...x, bwSrc: bwUrl } : x)
            }));
          } catch (e) {}
          finally {
            delete bwBusy.current[jobKey];
          }
        })();
      });
    }, [bwInkSaver, items, patchA]);

    useEffect(() => {
      if (!bwInkSaver) return;
      npItems.forEach(it => {
        if (!it) return;
        const baseSrc = (np.auto && it.fx) ? it.fx : it.src;
        if (it.bwSrc && it.bwBase === baseSrc) return;
        const jobKey = "n:" + it.uid + ":" + baseSrc;
        if (bwBusy.current[jobKey]) return;
        bwBusy.current[jobKey] = true;

        (async () => {
          try {
            const bwUrl = (np.auto && it.origFxSource)
              ? await WorkerClient.bakeDoc(it.src, true)
              : await WorkerClient.bakeBw(baseSrc);
            if (!bwUrl) return;
            patchN(d => ({
              ...d,
              npItems: d.npItems.map(x => (x && x.uid === it.uid && x.src === it.src) ? { ...x, bwSrc: bwUrl, bwBase: baseSrc } : x)
            }));
          } catch (e) {}
          finally {
            delete bwBusy.current[jobKey];
          }
        })();
      });
    }, [bwInkSaver, npItems, np.auto, patchN]);

    // Normal print auto-clean with clean npBusy cleanup + Smart Quality enhancement
    useEffect(() => {
      if (!np.auto) return;
      npItems.forEach(x => {
        if (!x || x.fx !== undefined) return;
        const key = x.uid || x.src;
        if (npBusy.current[key]) return;
        npBusy.current[key] = true;
        WorkerClient.bakeDoc(x.src, false, "smart").then(out => {
          patchN(d => ({
            ...d,
            npItems: d.npItems.map(y => (y && y.uid === x.uid && y.src === x.src) ? { ...y, fx: out || null, origFxSource: true, enhSrc: undefined } : y)
          }));
        }).catch(() => {
          patchN(d => ({
            ...d,
            npItems: d.npItems.map(y => (y && y.uid === x.uid && y.src === x.src) ? { ...y, fx: null } : y)
          }));
        }).finally(() => {
          delete npBusy.current[key];
        });
      });
    }, [npItems, np.auto, patchN]);

    // Live pixel-exact Photo Enhancer preview for Sharpness & White BG Clean sliders (with output pixel validation & fallback)
    const enhSig = (np.sharp > 0 || np.whiteBgClean)
      ? JSON.stringify([np.bright, np.contrast, np.sat, np.sharp, np.whiteBgClean, np.bgColor])
      : "";
    useEffect(() => {
      if (!enhSig || bwInkSaver || !ImgOps || !(ImgOps.renderStudioPhotoWithSafety || ImgOps.renderStudioPhotoBlob)) return;
      let cancelled = false;
      const timer = setTimeout(() => {
        npItems.forEach(x => {
          if (!x) return;
          const baseSrc = (np.auto && x.fx) ? x.fx : x.src;
          if (!baseSrc || (x.enhSig === enhSig && x.enhBase === baseSrc && x.enhSrc !== undefined)) return;
          const adj = {
            bright: np.bright,
            contrast: np.contrast,
            sat: np.sat,
            sharp: np.sharp,
            whiteBgClean: !!np.whiteBgClean,
            bgColor: np.bgColor || "#ffffff"
          };
          const prom = ImgOps.renderStudioPhotoWithSafety
            ? ImgOps.renderStudioPhotoWithSafety(baseSrc, adj)
            : ImgOps.renderStudioPhotoBlob(baseSrc, adj).then(u => ({ outUrl: u, enhStatus: "applied", enhMsg: "" }));
          prom.then(res => {
            if (cancelled || !res) return;
            const acceptedUrl = res.enhStatus === "rejected" ? null : (res.outUrl || null);
            patchN(d => ({
              ...d,
              npItems: d.npItems.map(y => (y && y.uid === x.uid && y.src === x.src)
                ? { ...y, enhSrc: acceptedUrl, enhSig, enhBase: baseSrc, enhStatus: res.enhStatus || "applied", enhMsg: res.enhMsg || "" }
                : y)
            }));
            if (res.enhStatus === "rejected" || res.enhStatus === "retried") {
              showToast(res.enhMsg, false);
            }
          }).catch(() => {});
        });
      }, 90);
      return () => { cancelled = true; clearTimeout(timer); };
    }, [enhSig, bwInkSaver, npItems, np.auto, np.bright, np.contrast, np.sat, np.sharp, np.whiteBgClean, np.bgColor, patchN, showToast]);

    // Automatic content-hash update checker
    const checkUpdate = useCallback(async manual => {
      if (typeof fetch !== "function" || location.protocol === "file:") {
        if (manual) setChk("Offline / local file mode");
        return;
      }
      if (navigator.onLine === false) {
        if (manual) setChk("Offline hain, internet chalu karein");
        return;
      }
      if (manual) setChk("Check ho raha hai...");
      try {
        if (!bootSigRef.current) {
          const s0 = await computeAssetSignature(false);
          bootSigRef.current = s0;
          setBuildSig(s0);
        }
        const live = await computeAssetSignature(true);
        lastChk.current = Date.now();
        if (bootSigRef.current && live !== bootSigRef.current) {
          setUpd(true);
          setChk("");
        } else if (manual) {
          setChk("Aap latest version par hain ✓");
        }
      } catch (e) {
        if (manual) setChk("Check nahi ho paaya");
      }
    }, []);

    useEffect(() => {
      const onSwMsg = e => { if (e.data && e.data.type === "APP_UPDATE") setUpd(true); };
      const onSwCustom = () => setUpd(true);
      if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", onSwMsg);
      window.addEventListener("adah-sw-update", onSwCustom);
      const t = setTimeout(() => checkUpdate(false), 60000);
      const vis = () => {
        if (document.visibilityState === "visible" && Date.now() - lastChk.current > 300000) checkUpdate(false);
      };
      document.addEventListener("visibilitychange", vis);
      return () => {
        clearTimeout(t);
        document.removeEventListener("visibilitychange", vis);
        window.removeEventListener("adah-sw-update", onSwCustom);
        if (navigator.serviceWorker) navigator.serviceWorker.removeEventListener("message", onSwMsg);
      };
    }, [checkUpdate]);

    // Data-loss warning checks BOTH tabs & texts
    useEffect(() => {
      const dirty = items.some(Boolean) || npItems.length > 0 || textsA.length > 0 || textsN.length > 0;
      window.onbeforeunload = dirty ? e => { e.preventDefault(); e.returnValue = ""; } : null;
    }, [items, npItems, textsA, textsN]);

    const nudgeCard = useCallback((i, ddx, ddy) => {
      commitA(d => {
        const it = d.items[i];
        if (!it) return d;
        return {
          ...d,
          items: d.items.map((x, j) => j === i ? { ...x, dx: r1((x.dx || 0) + ddx), dy: r1((x.dy || 0) + ddy) } : x)
        };
      });
    }, [commitA]);

    const nudgeNormal = useCallback((i, ddx, ddy) => {
      commitN(d => {
        const it = d.npItems[i];
        if (!it) return d;
        return {
          ...d,
          npItems: d.npItems.map((x, j) => j === i ? { ...x, dx: r1((x.dx || 0) + ddx), dy: r1((x.dy || 0) + ddy) } : x)
        };
      });
    }, [commitN]);

    // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Arrow nudge (Aadhaar cards, Normal photos & Text) / Delete & F2 on Text
    useEffect(() => {
      const onKey = e => {
        if (edit >= 0 || editNormal >= 0 || tab === "pdf") return;
        const tag = (e.target && e.target.tagName) || "";
        const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable);
        if (typing) return;
        if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
          e.preventDefault();
          if (e.key.toLowerCase() === "y" || e.shiftKey) redo();
          else undo();
          return;
        }
        if (activeKindRef.current === "text" && txSelRef.current > 0) {
          const curTxId = txSelRef.current;
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            commitActive(d => ({ ...d, texts: d.texts.filter(x => x.id !== curTxId) }));
            setTxSel(-1);
            showToast("Text hataya gaya", true);
            return;
          }
          if (e.key === "F2") {
            e.preventDefault();
            setInlineTxId(curTxId);
            return;
          }
        }
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
          const ddx = e.key === "ArrowLeft" ? -0.5 : e.key === "ArrowRight" ? 0.5 : 0;
          const ddy = e.key === "ArrowUp" ? -0.5 : e.key === "ArrowDown" ? 0.5 : 0;
          if (activeKindRef.current === "text" && txSelRef.current > 0) {
            e.preventDefault();
            const curTxId = txSelRef.current;
            commitActive(d => ({
              ...d,
              texts: d.texts.map(x => x.id === curTxId ? { ...x, x: r1(Math.max(0, Math.min(205, x.x + ddx))), y: r1(Math.max(0, Math.min(292, x.y + ddy))) } : x)
            }));
          } else if (isCardCanvas && sel >= 0 && docARef.current.items[sel]) {
            e.preventDefault();
            nudgeCard(sel, ddx, ddy);
          } else if (isNormalActive && npSel >= 0 && docNRef.current.npItems[npSel]) {
            e.preventDefault();
            nudgeNormal(npSel, ddx, ddy);
          }
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [edit, editNormal, sel, npSel, tab, isCardCanvas, isNormalActive, undo, redo, nudgeCard, nudgeNormal, commitActive, showToast]);

    // Unified Mobile 1-finger/2-finger pinch + Desktop Left-Mouse select/drag/resize/rotate handles
    useEffect(() => {
      const rotVec = (vx, vy, deg) => {
        if (!deg) return [vx, vy];
        const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        return [vx * c - vy * s, vx * s + vy * c];
      };
      const snapDeg = deg => {
        let n = ((Math.round(deg) % 360) + 360) % 360;
        for (let target = 0; target <= 360; target += 45) {
          if (Math.abs(n - target) <= 4) return target % 360;
        }
        return n;
      };

      const pickTarget = el => (el && el.closest) ? {
        txEl: el.closest(".tx[data-txid]"),
        slotEl: el.closest(".slot.has[data-i]"),
        cellEl: el.closest(".ncell[data-ni]"),
        canvasEl: el.closest(".sheet, .npage")
      } : {};

      const resolvePinchTarget = (t0, t1) => {
        const a = pickTarget(t0.target);
        const b = pickTarget(t1.target);
        if (!a.canvasEl && !b.canvasEl) return null;

        const isNorm = isNormalRef.current;
        const ak = activeKindRef.current;
        const aTxId = txSelRef.current;
        const txList = isNorm ? docNRef.current.texts : docARef.current.texts;

        if (a.txEl && b.txEl && a.txEl === b.txEl) {
          const id = +a.txEl.dataset.txid;
          const idx = txList.findIndex(x => x.id === id);
          if (idx >= 0) return { kind: "text", id, num: idx + 1, startSz: txList[idx].sz || 14 };
        }
        if (a.cellEl && b.cellEl && a.cellEl === b.cellEl && isNorm) {
          const idx = +a.cellEl.dataset.ni;
          const it = docNRef.current.npItems[idx];
          if (it) return { kind: "normal", i: idx, startScale: it.boxScale || 1, aspectLock: it.aspectLock !== false, dh: it.dh || 0 };
        }
        if (a.slotEl && b.slotEl && a.slotEl === b.slotEl && !isNorm) {
          const idx = +a.slotEl.dataset.i;
          if (docARef.current.items[idx]) {
            const curDw = (docARef.current.dw && docARef.current.dw[idx]) || 0;
            return { kind: "aadhaar", i: idx, bw: bwRef.current, startW: bwRef.current + curDw };
          }
        }

        if (ak === "text" && aTxId > 0) {
          const idx = txList.findIndex(x => x.id === aTxId);
          if (idx >= 0) return { kind: "text", id: aTxId, num: idx + 1, startSz: txList[idx].sz || 14 };
        }
        if (isNorm) {
          const ni = (a.cellEl && +a.cellEl.dataset.ni) ?? npSelRef.current;
          const idx = (docNRef.current.npItems[npSelRef.current] && ak === "normal")
            ? npSelRef.current
            : (Number.isFinite(ni) && docNRef.current.npItems[ni] ? ni : -1);
          if (idx >= 0 && docNRef.current.npItems[idx]) {
            const it = docNRef.current.npItems[idx];
            return { kind: "normal", i: idx, startScale: it.boxScale || 1, aspectLock: it.aspectLock !== false, dh: it.dh || 0 };
          }
        } else {
          const si = selRef.current;
          const touchSi = a.slotEl ? +a.slotEl.dataset.i : (b.slotEl ? +b.slotEl.dataset.i : -1);
          const idx = (si >= 0 && docARef.current.items[si] && ak === "aadhaar") ? si : touchSi;
          if (idx >= 0 && docARef.current.items[idx]) {
            const curDw = (docARef.current.dw && docARef.current.dw[idx]) || 0;
            return { kind: "aadhaar", i: idx, bw: bwRef.current, startW: bwRef.current + curDw };
          }
        }

        const fallbackTx = a.txEl || b.txEl;
        if (fallbackTx) {
          const id = +fallbackTx.dataset.txid;
          const idx = txList.findIndex(x => x.id === id);
          if (idx >= 0) return { kind: "text", id, num: idx + 1, startSz: txList[idx].sz || 14 };
        }
        return null;
      };

      const start = (x, y, t, type, shiftKey) => {
        if (pinchRef.current || activeDragRef.current || !t || !t.closest) return false;
        const hEl = t.closest("[data-h][data-kind][data-obj]");
        if (hEl) {
          const h = hEl.dataset.h, kind = hEl.dataset.kind, objKey = +hEl.dataset.obj;
          const boxEl = hEl.closest(".slot.has, .ncell-box, .tx");
          const r = boxEl ? boxEl.getBoundingClientRect() : { left: x, top: y, width: 40, height: 40 };
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const mmPerPx = 25.4 / 96 / (scaleRef.current || 1);
          if (kind === "aadhaar") {
            const it = docARef.current.items[objKey];
            if (!it) return false;
            const curDw = (docARef.current.dw && docARef.current.dw[objKey]) || 0;
            const bw0 = bwRef.current;
            const sw = bw0 + curDw;
            activeDragRef.current = {
              mode: "handle", h, kind, i: objKey, x, y, cx, cy, type, moved: false, snapPushed: false,
              bw: bw0, startW: sw, startH: sw * BH0 / BW0, startDx: it.dx || 0, startDy: it.dy || 0, boxRot: it.boxRot || 0
            };
          } else if (kind === "normal") {
            const it = docNRef.current.npItems[objKey];
            if (!it) return false;
            const ly = npLayRef.current;
            const sc = (typeof it.boxScale === "number" && it.boxScale > 0) ? it.boxScale : 1;
            const sw = Math.max(8, Math.min(206, ly.ncw * sc + (it.dw || 0)));
            const aspectLock = (it.aspectLock !== false) && !shiftKey;
            const sh = Math.max(8, Math.min(290, it.aspectLock === false ? (ly.nch * sc + (it.dh || 0)) : (sw * ly.nch / ly.ncw)));
            activeDragRef.current = {
              mode: "handle", h, kind, i: objKey, x, y, cx, cy, type, moved: false, snapPushed: false,
              ncw: ly.ncw, nch: ly.nch, startW: sw, startH: sh, startDx: it.dx || 0, startDy: it.dy || 0,
              boxRot: it.boxRot || 0, aspectLock
            };
          } else if (kind === "text") {
            const list = isNormalRef.current ? docNRef.current.texts : docARef.current.texts;
            const tx = list.find(z => z.id === objKey);
            if (!tx) return false;
            const domW_mm = Math.max(18, r1(r.width * mmPerPx));
            const domH_mm = Math.max(8, r1(r.height * mmPerPx));
            activeDragRef.current = {
              mode: "handle", h, kind, id: objKey, x, y, cx, cy, type, moved: false, snapPushed: false,
              startSz: tx.sz || 14, startX: tx.x || 0, startY: tx.y || 0,
              startBoxW: (tx.boxW && tx.boxW > 12) ? tx.boxW : domW_mm,
              startBoxH: domH_mm, boxRot: tx.boxRot || 0
            };
          }
          clearTimeout(statT.current);
          setStatOn(true);
          return true;
        }

        if (t.closest("button") || t.closest(".tx") || t.closest(".tx-inline")) return false;
        const slotEl = t.closest(".grid [data-i]");
        if (slotEl) {
          const i = +slotEl.dataset.i;
          const it = docARef.current.items[i];
          if (!it) return false;
          setSel(i);
          setTxSel(-1);
          setInlineTxId(-1);
          setActiveSelKind("aadhaar");
          setSecA(s => s === "text" ? "card" : (s || "card"));
          if (lockedRef.current) return false;
          activeDragRef.current = { mode: "move", kind: "aadhaar", i, x, y, dx: it.dx || 0, dy: it.dy || 0, type, moved: false, snapPushed: false };
          setDragI(i);
          clearTimeout(statT.current);
          setStatOn(true);
          return true;
        }
        const cellEl = t.closest(".nprint-area .ncell[data-ni]");
        if (cellEl) {
          const i = +cellEl.dataset.ni;
          const it = docNRef.current.npItems[i];
          if (!it) return false;
          setNpSel(i);
          setTxSel(-1);
          setInlineTxId(-1);
          setActiveSelKind("normal");
          setSecA(s => s === "text" ? "card" : (s || "card"));
          if (lockedRef.current) return false;
          activeDragRef.current = { mode: "move", kind: "normal", i, x, y, dx: it.dx || 0, dy: it.dy || 0, type, moved: false, snapPushed: false };
          setDragNpI(i);
          clearTimeout(statT.current);
          setStatOn(true);
          return true;
        }
        return false;
      };

      const applyHandleMove = (act, x, y) => {
        const mmPerPx = 25.4 / 96 / (scaleRef.current || 1);
        if (act.h === "rot") {
          const deg = snapDeg((Math.atan2(y - act.cy, x - act.cx) * 180 / Math.PI) + 90);
          setPinchHud("Rotate: " + deg + "°");
          if (act.kind === "aadhaar") {
            patchA(d => ({ ...d, items: d.items.map((it, j) => (j === act.i && it) ? { ...it, boxRot: deg } : it) }));
          } else if (act.kind === "normal") {
            patchN(d => ({ ...d, npItems: d.npItems.map((it, j) => j === act.i ? { ...it, boxRot: deg } : it) }));
          } else if (act.kind === "text") {
            const fn = isNormalRef.current ? patchN : patchA;
            fn(d => ({ ...d, texts: d.texts.map(tx => tx.id === act.id ? { ...tx, boxRot: deg } : tx) }));
          }
          return;
        }

        const [ldx, ldy] = rotVec((x - act.x) * mmPerPx, (y - act.y) * mmPerPx, -(act.boxRot || 0));
        const sx = act.h.includes("e") ? 1 : act.h.includes("w") ? -1 : 0;
        const sy = act.h.includes("s") ? 1 : act.h.includes("n") ? -1 : 0;

        if (act.kind === "aadhaar") {
          if (sizeLockRef.current) { setPinchHud("Size Lock ON (unlock to resize)"); return; }
          const ratio = BH0 / BW0;
          let deltaW = 0;
          if (sx !== 0 && sy !== 0) {
            deltaW = Math.abs(ldx) >= Math.abs(ldy / ratio) ? (sx * ldx) : (sy * ldy / ratio);
          } else if (sx !== 0) {
            deltaW = sx * ldx;
          } else {
            deltaW = sy * ldy / ratio;
          }
          const nextW = r1(Math.max(25, Math.min(400, act.startW + deltaW)));
          const nextH = r1(nextW * ratio);
          const nextDw = r1(nextW - act.bw);
          const actualDw = nextW - act.startW;
          const actualDh = nextH - act.startH;
          const [cdx, cdy] = rotVec(sx * actualDw / 2, sy * actualDh / 2, act.boxRot || 0);
          const dx = r1(act.startDx + cdx), dy = r1(act.startDy + cdy);
          setPinchHud("Card " + (act.i + 1) + ": " + nextW + "×" + nextH + " mm");
          patchA(d => ({
            ...d,
            dw: d.dw.map((v, j) => j === act.i ? nextDw : v),
            items: d.items.map((it, j) => (j === act.i && it) ? { ...it, dx, dy } : it)
          }));
        } else if (act.kind === "normal") {
          if (sizeLockRef.current) { setPinchHud("Size Lock ON (unlock to resize)"); return; }
          const ratio = act.nch / Math.max(1, act.ncw);
          let nextW = act.startW, nextH = act.startH;
          if (act.aspectLock) {
            let deltaW = 0;
            if (sx !== 0 && sy !== 0) {
              deltaW = Math.abs(ldx) >= Math.abs(ldy / ratio) ? (sx * ldx) : (sy * ldy / ratio);
            } else if (sx !== 0) {
              deltaW = sx * ldx;
            } else {
              deltaW = sy * ldy / ratio;
            }
            nextW = r1(Math.max(10, Math.min(206, act.startW + deltaW)));
            nextH = r1(Math.max(10, Math.min(290, nextW * ratio)));
          } else {
            if (sx !== 0) nextW = r1(Math.max(10, Math.min(206, act.startW + sx * ldx)));
            if (sy !== 0) nextH = r1(Math.max(10, Math.min(290, act.startH + sy * ldy)));
          }
          const [cdx, cdy] = rotVec(sx * (nextW - act.startW) / 2, sy * (nextH - act.startH) / 2, act.boxRot || 0);
          const dx = r1(act.startDx + cdx), dy = r1(act.startDy + cdy);
          setPinchHud("Photo #" + (act.i + 1) + ": " + nextW + "×" + nextH + " mm");
          patchN(d => ({
            ...d,
            npItems: d.npItems.map((it, j) => j === act.i ? {
              ...it,
              boxScale: 1,
              dw: r1(nextW - act.ncw),
              dh: act.aspectLock ? 0 : r1(nextH - act.nch),
              dx,
              dy
            } : it)
          }));
        } else if (act.kind === "text") {
          const fn = isNormalRef.current ? patchN : patchA;
          if ((act.h === "e" || act.h === "w")) {
            const nextBoxW = r1(Math.max(18, Math.min(200, act.startBoxW + sx * ldx)));
            const nextX = act.h === "w" ? r1(Math.max(0, Math.min(195, act.startX + (act.startBoxW - nextBoxW)))) : act.startX;
            setPinchHud("Text width: " + nextBoxW + " mm");
            fn(d => ({ ...d, texts: d.texts.map(tx => tx.id === act.id ? { ...tx, boxW: nextBoxW, x: nextX } : tx) }));
          } else {
            const denomH = Math.max(8, act.startBoxH);
            const denomW = Math.max(16, act.startBoxW);
            const factor = sy !== 0
              ? ((denomH + sy * ldy) / denomH)
              : ((denomW + sx * ldx) / denomW);
            const nextSz = Math.max(6, Math.min(96, Math.round(act.startSz * Math.max(0.25, Math.min(4, factor)))));
            setPinchHud("Text size: " + nextSz + " pt");
            fn(d => ({ ...d, texts: d.texts.map(tx => tx.id === act.id ? { ...tx, sz: nextSz } : tx) }));
          }
        }
      };

      const move = (x, y) => {
        const act = activeDragRef.current;
        if (!act) return;
        const thresh = act.mode === "handle" ? 2 : 5;
        if (!act.moved && Math.hypot(x - act.x, y - act.y) > thresh) {
          act.moved = true;
          if (!act.snapPushed) {
            if (act.kind === "aadhaar") pushSnapA();
            else if (act.kind === "normal") pushSnapN();
            else if (isNormalRef.current) pushSnapN();
            else pushSnapA();
            act.snapPushed = true;
          }
        }
        if (!act.moved) return;
        if (act.mode === "handle") {
          applyHandleMove(act, x, y);
          return;
        }
        const k = 25.4 / 96 / scaleRef.current;
        const i = act.i;
        let dx = act.dx + (x - act.x) * k, dy = act.dy + (y - act.y) * k;

        if (act.kind === "aadhaar") {
          const cur = docARef.current.items, ly = layRef.current;
          const localIdx = i % ly.perPage;
          const pageStart = i - localIdx;
          const pageCount = Math.min(ly.perPage, ly.n - pageStart);
          const q = nb(localIdx, ly.cols, pageCount);
          const p = q.r >= 0 ? cur[pageStart + q.r] : null;
          const c = q.v >= 0 ? cur[pageStart + q.v] : null;
          if (p && Math.abs(dy - (p.dy || 0)) < 0.8) dy = p.dy || 0;
          if (c && Math.abs(dx - (c.dx || 0)) < 0.8) dx = c.dx || 0;
          dx = r1(dx); dy = r1(dy);
          patchA(d => ({
            ...d,
            items: d.items.map((v, j) => (j === i && v) ? { ...v, dx, dy } : v)
          }));
        } else {
          const cur = docNRef.current.npItems, ly = npLayRef.current;
          const localIdx = i % ly.per;
          const pageStart = i - localIdx;
          const pageCount = Math.min(ly.per, cur.length - pageStart);
          const q = nb(localIdx, ly.ncols, pageCount);
          const p = q.r >= 0 ? cur[pageStart + q.r] : null;
          const c = q.v >= 0 ? cur[pageStart + q.v] : null;
          if (p && Math.abs(dy - (p.dy || 0)) < 0.8) dy = p.dy || 0;
          if (c && Math.abs(dx - (c.dx || 0)) < 0.8) dx = c.dx || 0;
          dx = r1(dx); dy = r1(dy);
          patchN(d => ({
            ...d,
            npItems: d.npItems.map((v, j) => (j === i && v) ? { ...v, dx, dy } : v)
          }));
        }
      };

      let lastTap = { kind: "", i: -1, t: 0 };
      const end = () => {
        const act = activeDragRef.current;
        if (act && !act.moved) {
          if (act.mode === "handle" && act.h === "rot") {
            const next90 = cur => (Math.round((cur || 0) / 90) * 90 + 90) % 360;
            if (act.kind === "aadhaar") {
              commitA(d => ({ ...d, items: d.items.map((it, j) => (j === act.i && it) ? { ...it, boxRot: next90(it.boxRot) } : it) }));
            } else if (act.kind === "normal") {
              commitN(d => ({ ...d, npItems: d.npItems.map((it, j) => j === act.i ? { ...it, boxRot: next90(it.boxRot) } : it) }));
            } else if (act.kind === "text") {
              const fn = isNormalRef.current ? commitN : commitA;
              fn(d => ({ ...d, texts: d.texts.map(tx => tx.id === act.id ? { ...tx, boxRot: next90(tx.boxRot) } : tx) }));
            }
          } else if (act.mode === "move") {
            const now = Date.now();
            if (lastTap.kind === act.kind && lastTap.i === act.i && now - lastTap.t < 450) {
              lastTap = { kind: "", i: -1, t: 0 };
              setEditAuto(false);
              if (act.kind === "aadhaar") setEdit(act.i);
              else setEditNormal(act.i);
            } else {
              lastTap = { kind: act.kind, i: act.i, t: now };
            }
          }
        }
        activeDragRef.current = null;
        setDragI(-1);
        setDragNpI(-1);
        clearTimeout(statT.current);
        statT.current = setTimeout(() => { setStatOn(false); setPinchHud(""); }, 2500);
      };

      const applyPinch = (t0, t1) => {
        const p = pinchRef.current;
        if (!p) return;
        const d1 = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (!p.moved && Math.abs(d1 - p.d0) < 2) return;
        const ratio = Math.max(0.25, Math.min(4, d1 / p.d0));
        if (!p.moved) {
          p.moved = true;
          if (!p.snapPushed) {
            if (p.kind === "aadhaar") pushSnapA();
            else if (p.kind === "normal") pushSnapN();
            else if (isNormalRef.current) pushSnapN();
            else pushSnapA();
            p.snapPushed = true;
          }
        }
        clearTimeout(statT.current);
        setStatOn(true);
        if (p.kind === "text") {
          const nextSz = Math.max(6, Math.min(96, Math.round(p.startSz * ratio)));
          setPinchHud("Text #" + p.num + ": " + nextSz + " pt");
          const fn = isNormalRef.current ? patchN : patchA;
          fn(d => ({
            ...d,
            texts: d.texts.map(x => x.id === p.id ? { ...x, sz: nextSz } : x)
          }));
        } else if (p.kind === "aadhaar") {
          if (sizeLockRef.current) { setPinchHud("Size Lock ON (unlock to resize)"); return; }
          const nextDw = r1(Math.max(25 - p.bw, Math.min(400 - p.bw, p.startW * ratio - p.bw)));
          const nextW = r1(p.bw + nextDw);
          const nextH = r1(nextW * BH0 / BW0);
          setPinchHud("Card " + (p.i + 1) + ": " + nextW + "×" + nextH + " mm");
          patchA(d => ({
            ...d,
            dw: d.dw.map((v, j) => j === p.i ? nextDw : v)
          }));
        } else if (p.kind === "normal") {
          if (sizeLockRef.current) { setPinchHud("Size Lock ON (unlock to resize)"); return; }
          const nextScale = Math.round(Math.max(0.25, Math.min(2.8, p.startScale * ratio)) * 100) / 100;
          const ly = npLayRef.current;
          const curW = r1(Math.max(8, Math.min(206, ly.ncw * nextScale)));
          const curH = r1(Math.max(8, Math.min(290, p.aspectLock === false ? (ly.nch * nextScale + (p.dh || 0)) : (curW * ly.nch / ly.ncw))));
          setPinchHud("Photo #" + (p.i + 1) + ": " + curW + "×" + curH + " mm (" + Math.round(nextScale * 100) + "%)");
          patchN(d => ({
            ...d,
            npItems: d.npItems.map((it, j) => j === p.i ? {
              ...it,
              boxScale: nextScale,
              dw: 0,
              dh: it.aspectLock === false ? (it.dh || 0) : 0
            } : it)
          }));
        }
      };

      const ts = e => {
        if (e.touches.length === 2) {
          const target = resolvePinchTarget(e.touches[0], e.touches[1]);
          if (target) {
            e.preventDefault();
            activeDragRef.current = null;
            textDragRef.current = null;
            setDragI(-1);
            setDragNpI(-1);
            const d0 = Math.max(12, Math.hypot(e.touches[1].clientX - e.touches[0].clientX, e.touches[1].clientY - e.touches[0].clientY));
            pinchRef.current = { ...target, d0, moved: false, snapPushed: false };
            if (target.kind === "normal") { setNpSel(target.i); setTxSel(-1); setInlineTxId(-1); setActiveSelKind("normal"); }
            else if (target.kind === "aadhaar") { setSel(target.i); setTxSel(-1); setInlineTxId(-1); setActiveSelKind("aadhaar"); }
            else if (target.kind === "text") { setTxSel(target.id); setActiveSelKind("text"); }
          }
          return;
        }
        const t = e.touches[0];
        if (e.touches.length === 1 && !pinchRef.current && t && start(t.clientX, t.clientY, e.target, "t", false)) e.preventDefault();
      };
      const tm = e => {
        if (e.touches.length >= 2 && pinchRef.current) {
          e.preventDefault();
          applyPinch(e.touches[0], e.touches[1]);
          return;
        }
        const act = activeDragRef.current;
        if (act && act.type === "t" && e.touches.length === 1) {
          e.preventDefault();
          const t = e.touches[0];
          if (t) move(t.clientX, t.clientY);
        }
      };
      const te = e => {
        if (pinchRef.current && (!e.touches || e.touches.length < 2)) {
          pinchRef.current = null;
          clearTimeout(statT.current);
          statT.current = setTimeout(() => { setStatOn(false); setPinchHud(""); }, 2200);
          return;
        }
        const act = activeDragRef.current;
        if (act && act.type === "t") end();
      };
      const md = e => {
        if (e.button !== 0) return;
        const started = start(e.clientX, e.clientY, e.target, "m", e.shiftKey);
        if (started && activeDragRef.current && activeDragRef.current.mode === "handle") e.preventDefault();
      };
      const mm = e => { const act = activeDragRef.current; if (act && act.type === "m") move(e.clientX, e.clientY); };
      const mu = () => { const act = activeDragRef.current; if (act && act.type === "m") end(); };
      document.addEventListener("touchstart", ts, { passive: false });
      document.addEventListener("touchmove", tm, { passive: false });
      document.addEventListener("touchend", te);
      document.addEventListener("touchcancel", te);
      document.addEventListener("mousedown", md);
      window.addEventListener("mousemove", mm);
      window.addEventListener("mouseup", mu);
      return () => {
        document.removeEventListener("touchstart", ts);
        document.removeEventListener("touchmove", tm);
        document.removeEventListener("touchend", te);
        document.removeEventListener("touchcancel", te);
        document.removeEventListener("mousedown", md);
        window.removeEventListener("mousemove", mm);
        window.removeEventListener("mouseup", mu);
      };
    }, [pushSnapA, pushSnapN, patchA, patchN]);

    const clearAll = () => {
      if (!items.some(Boolean)) return;
      commitA(d => ({ ...d, items: St.blankItems() }));
      showToast("Sab cards hataye gaye (Undo / Privacy wipe available)", true);
    };

    const setSlot = useCallback((i, v, toastMsg) => {
      commitA(d => {
        if (d.items[i] === v) return d;
        return { ...d, items: d.items.map((x, j) => j === i ? v : x) };
      });
      if (toastMsg) showToast(toastMsg, true);
    }, [commitA, showToast]);

    const swapPair = useCallback(i => {
      const partner = (i % 2 === 0) ? i + 1 : i - 1;
      const target = (partner >= 0 && partner < cnt) ? partner : ((i + 1) % cnt);
      if (target === i) return;
      commitA(d => {
        const next = d.items.slice();
        const tmp = next[i];
        next[i] = next[target];
        next[target] = tmp;
        return { ...d, items: next };
      });
      setSel(target);
      showToast("Card " + (i + 1) + " ↔ Card " + (target + 1) + " badle gaye", true);
    }, [cnt, commitA, showToast]);

    const applyAadhaarSheetPreset = useCallback(perSheet => {
      if (sizeLock) return;
      setBw(BW0);
      setGx(6);
      setGy(perSheet === 8 ? 5 : 6);
      setMx(5);
      commitA(d => ({ ...d, n: Math.min(MAXN, Math.max(2, perSheet)) }));
      showToast(perSheet + " cards/sheet layout set (85.6 × 54 mm)", false);
    }, [sizeLock, commitA, showToast]);

    const batchCleanAadhaar = useCallback(async () => {
      const filled = [];
      for (let i = 0; i < cnt; i++) if (items[i]) filled.push(i);
      if (!filled.length) return;
      setBusyMsg("Smart Auto Cut & Enhance (0/" + filled.length + ")...");
      const nextPatch = {};
      for (let k = 0; k < filled.length; k++) {
        const idx = filled[k];
        const it = items[idx];
        const origSrc = it.orig || it.src;
        try {
          const res = await WorkerClient.autoCard(origSrc, null, "smart", false);
          if (res && res.outUrl) {
            nextPatch[idx] = {
              ...it,
              src: res.outUrl,
              orig: origSrc,
              bwSrc: undefined,
              p: res.p,
              rot: 0,
              side: res.side || it.side,
              faceRegion: res.faceRegion || it.faceRegion || null,
              enhStatus: res.enhStatus || "applied",
              enhMsg: res.cropRejected ? res.cropMsg : (res.enhMsg || res.geoMsg || ""),
              cropRejected: !!res.cropRejected
            };
          }
        } catch (e) {}
        setBusyMsg("Smart Auto Cut & Enhance (" + (k + 1) + "/" + filled.length + ")...");
      }
      setBusyMsg("");
      const updatedCount = Object.keys(nextPatch).length;
      if (updatedCount) {
        commitA(d => ({
          ...d,
          items: d.items.map((x, idx) => nextPatch[idx] ? nextPatch[idx] : x)
        }));
        showToast(updatedCount + " cards Smart Auto Cut & quality enhanced ✓", true);
      }
    }, [cnt, items, commitA, showToast]);

    const smartAutoCutAadhaar = useCallback(async idx => {
      const it = items[idx];
      if (!it) return;
      const origSrc = it.orig || it.src;
      setBusyMsg("Smart Auto Cut card #" + (idx + 1) + "...");
      try {
        const res = await WorkerClient.autoCard(origSrc, null, "smart", false);
        if (res && res.outUrl) {
          const validUrl = res.enhStatus === "rejected" ? origSrc : res.outUrl;
          setSlot(idx, {
            ...it,
            src: validUrl,
            orig: origSrc,
            lastValidSrc: it.src,
            bwSrc: undefined,
            p: res.p,
            rot: 0,
            side: res.side || it.side,
            faceRegion: res.faceRegion || it.faceRegion || null,
            enhStatus: res.enhStatus || "applied",
            enhMsg: res.cropRejected ? res.cropMsg : (res.enhMsg || ""),
            cropRejected: !!res.cropRejected
          });
          const geoNote = res.geoMsg ? (" · " + res.geoMsg) : "";
          const note = res.cropRejected
            ? res.cropMsg
            : res.enhStatus === "rejected" || res.enhStatus === "retried"
              ? res.enhMsg
              : (res.detected
                  ? ("Smart Auto Cut" + (res.flipped180 ? " + 180°" : "") + geoNote + " + Quality Enhance ✓")
                  : (res.geoMsg ? (res.geoMsg + " + Quality Enhance ✓") : "Edge boundary clear nahi — safe quality enhance applied ✓"));
          showToast(note, true);
        }
      } catch (e) {
        showToast("Auto Cut failed — original preserved", false);
      }
      finally { setBusyMsg(""); }
    }, [items, setSlot, showToast]);

    const revertOriginalAadhaar = useCallback(idx => {
      const it = items[idx];
      if (!it || !it.orig) return;
      setSlot(idx, {
        ...it,
        src: it.orig,
        bwSrc: undefined,
        p: null,
        rot: 0,
        enhStatus: "reverted",
        enhMsg: "Reverted to original image ✓",
        cropRejected: false
      }, "Reverted Card #" + (idx + 1) + " to original ✓");
    }, [items, setSlot]);

    const pairAllFrontBack = useCallback(() => {
      let swapped = 0;
      commitA(d => {
        const next = d.items.slice();
        for (let pairBase = 0; pairBase + 1 < d.n; pairBase += 2) {
          const a = next[pairBase], b = next[pairBase + 1];
          if (!a || !b) continue;
          if ((a.side === "back" && b.side === "front") || (a.side === "back" && b.side !== "back") || (b.side === "front" && a.side !== "front")) {
            next[pairBase] = b;
            next[pairBase + 1] = a;
            swapped++;
          }
        }
        return swapped ? { ...d, items: next } : d;
      });
      showToast(swapped ? (swapped + " Front/Back pair(s) aligned") : "Pairs already Front → Back ordered", swapped > 0);
    }, [commitA, showToast]);

    // File decoding + bounded off-thread auto-crop + 180-deg + front/back ordering (React 18 batch-safe!)
    const addFiles = useCallback(async (start, fileList, fresh) => {
      const rawAll = Array.from(fileList || []);
      const raw = rawAll.filter(ImgOps.isImg).slice(0, MAXN);
      if (!raw.length) {
        if (rawAll.length) setErrBanner("Sirf raster photo formats (JPG, PNG, WebP, HEIC) chunein. SVG/non-image support nahi hai.");
        return;
      }
      setErrBanner("");
      const tDecode0 = performance.now();
      setBusyMsg("Photos load ho rahi hain (" + raw.length + ")...");
      const decoded = [];
      // Decode sequentially in small batches of 2 to keep mobile memory bounded
      for (let idx = 0; idx < raw.length; idx += 2) {
        const chunk = raw.slice(idx, idx + 2);
        const resChunk = await Promise.all(chunk.map(f => ImgOps.decodeImageFile(f)));
        decoded.push(...resChunk);
      }
      recordPerf("decodeMs", performance.now() - tDecode0);

      const heicFails = decoded.filter(r => !r.ok && r.isHeic);
      const tooLarge = decoded.filter(r => !r.ok && r.reason === "too_large");
      const otherFails = decoded.filter(r => !r.ok && !r.isHeic && r.reason !== "too_large");
      const valid = decoded.filter(r => r.ok);

      const errs = [];
      if (heicFails.length) {
        errs.push("HEIC/HEIF (" + heicFails.map(x => x.name).join(", ") + ") browser seedha nahi khol sakta — Screenshot / JPEG banayein.");
      }
      if (tooLarge.length) errs.push("50 MB se badi file skip hui: " + tooLarge.map(x => x.name).join(", "));
      if (otherFails.length) errs.push("Kuch files open nahi huin: " + otherFails.map(x => x.name).join(", "));
      if (errs.length) setErrBanner(errs.join(" "));

      if (!valid.length) { setBusyMsg(""); return; }

      const curDoc = docARef.current;
      const curItems = fresh ? St.blankItems() : curDoc.items.slice();
      const neededTotal = fresh ? valid.length : Math.max(curDoc.n, start + valid.length);
      const newN = Math.min(MAXN, Math.max(curDoc.n, fresh ? Math.max(4, valid.length) : neededTotal));
      const limit = fresh ? Math.max(newN, valid.length) : MAXN;

      const placed = [];
      const taken = {};
      if (!fresh) {
        for (let idx = 0; idx < limit; idx++) if (curItems[idx]) taken[idx] = true;
      }
      let k = 0;
      const firstUid = St.makeUid("c");
      placed.push([start, valid[k++], firstUid]);
      taken[start] = true;
      for (let j = 1; j < limit && k < valid.length; j++) {
        const idx = (start + j) % limit;
        if (!taken[idx]) {
          placed.push([idx, valid[k++], St.makeUid("c")]);
          taken[idx] = true;
        }
      }
      for (; k < valid.length; k++) {
        try { URL.revokeObjectURL(valid[k].src); } catch (e) {}
      }

      const maxPlaced = placed.reduce((m, pl) => Math.max(m, pl[0] + 1), 0);
      const finalN = Math.min(MAXN, Math.max(fresh ? Math.max(4, maxPlaced) : curDoc.n, maxPlaced));

      commitA(d => {
        const nextItems = fresh ? St.blankItems() : d.items.slice();
        placed.forEach(([idx, r, uid]) => {
          nextItems[idx] = { uid, src: r.src, orig: r.src, rot: 0, dx: 0, dy: 0 };
        });
        return { ...d, items: nextItems, n: finalN };
      });
      setSel(start);
      setSecA("card");

      if (!autoOn) { setBusyMsg(""); return; }

      const tCrop0 = performance.now();
      let doneCnt = 0;
      setBusyMsg("Auto-crop & seedha ho raha hai (0/" + placed.length + ")...");

      const results = await Promise.all(placed.map(async ([idx, r, uid]) => {
        try {
          const res = await WorkerClient.autoCard(r.src, r.img, "smart", false);
          doneCnt++;
          setBusyMsg("Auto-crop & seedha ho raha hai (" + doneCnt + "/" + placed.length + ")...");
          return { idx, uid, origSrc: r.src, ...res };
        } catch (e) {
          doneCnt++;
          return { idx, uid, origSrc: r.src, outUrl: null, side: "unknown", confidence: 0, flipped180: false };
        }
      }));
      recordPerf("autoCropMs", performance.now() - tCrop0);
      setBusyMsg("");

      // Compute flips & swaps OUTSIDE React 18 state updater (fixes React 18 batching bug!)
      let flippedCount = 0;
      const resByIdx = {};
      results.forEach(res => {
        if (!res.outUrl) return;
        if (res.flipped180) flippedCount++;
        resByIdx[res.idx] = res;
      });

      patchA(d => ({
        ...d,
        items: d.items.map((x, idx) => {
          const res = resByIdx[idx];
          if (!res || !x || x.uid !== res.uid || x.src !== res.origSrc) return x;
          return {
            ...x,
            src: res.outUrl,
            orig: res.origSrc,
            bwSrc: undefined,
            p: res.p,
            rot: 0,
            side: res.side,
            faceRegion: res.faceRegion || null
          };
        })
      }));

      const swaps = [];
      if (editRef.current < 0) {
        for (let pairBase = 0; pairBase + 1 < finalN; pairBase += 2) {
          const a = resByIdx[pairBase], b = resByIdx[pairBase + 1];
          if (!a || !b) continue;
          const swapWorth =
            (a.side === "back" && b.side === "front") ||
            (a.side === "back" && b.side === "unknown" && a.confidence > 0.35) ||
            (a.side === "unknown" && b.side === "front" && b.confidence > 0.35);
          if (swapWorth) swaps.push([pairBase, pairBase + 1]);
        }
      }

      if (swaps.length) {
        commitA(d => {
          const next = d.items.slice();
          swaps.forEach(([i0, i1]) => {
            if (!next[i0] || !next[i1]) return;
            const tmp = next[i0];
            next[i0] = next[i1];
            next[i1] = tmp;
          });
          return { ...d, items: next };
        });
      }

      if (swaps.length && flippedCount) {
        showToast("Auto crop + 180° seedha + Aage-Peeche set kiya", true);
      } else if (swaps.length) {
        showToast("Aage-peeche auto-order kiya gaya", true);
      } else if (flippedCount) {
        showToast(flippedCount + " ulta card 180° seedha kiya gaya", true);
      }
    }, [autoOn, commitA, patchA, showToast]);

    const npAdd = useCallback(async (files, replaceIdx) => {
      const rawAll = Array.from(files || []);
      const raw = rawAll.filter(ImgOps.isImg).slice(0, MAXN);
      if (!raw.length) {
        if (rawAll.length) setErrBanner("Sirf raster photo formats chunein (SVG supported nahi).");
        return;
      }
      setErrBanner("");
      setBusyMsg("Photos load ho rahi hain (" + raw.length + ")...");
      const decoded = [];
      for (let idx = 0; idx < raw.length; idx += 2) {
        decoded.push(...await Promise.all(raw.slice(idx, idx + 2).map(f => ImgOps.decodeImageFile(f))));
      }
      setBusyMsg("");
      const heicFails = decoded.filter(r => !r.ok && r.isHeic);
      const otherFails = decoded.filter(r => !r.ok && !r.isHeic);
      const valid = decoded.filter(r => r.ok);
      const errs = [];
      if (heicFails.length) errs.push("HEIC (" + heicFails.map(x => x.name).join(", ") + ") browser mein nahi khuli — Screenshot/JPEG banayein.");
      if (otherFails.length) errs.push("Open fail: " + otherFails.map(x => x.name).join(", "));
      if (errs.length) setErrBanner(errs.join(" "));
      if (!valid.length) return;
      const toItem = v => ({
        uid: St.makeUid("n"),
        src: v.src,
        orig: v.src,
        rot: 0,
        zoom: 1,
        ox: 0,
        oy: 0,
        dx: 0,
        dy: 0,
        boxScale: 1,
        dw: 0,
        dh: 0,
        aspectLock: true,
        hidden: false,
        natW: (v.img && (v.img.naturalWidth || v.img.width)) || 0,
        natH: (v.img && (v.img.naturalHeight || v.img.height)) || 0
      });
      if (typeof replaceIdx === "number" && replaceIdx >= 0) {
        const rep = toItem(valid[0]);
        const extra = valid.slice(1).map(toItem);
        commitN(d => {
          const next = d.npItems.map((x, j) => j === replaceIdx ? rep : x).concat(extra).slice(0, MAXN);
          return { ...d, npItems: next };
        });
        setNpSel(replaceIdx);
        setActiveSelKind("normal");
        setTxSel(-1);
        return;
      }
      const prevLen = docNRef.current.npItems.length;
      commitN(d => ({
        ...d,
        npItems: d.npItems.concat(valid.map(toItem)).slice(0, MAXN)
      }));
      setNpSel(prevLen);
      setActiveSelKind("normal");
      setTxSel(-1);
    }, [commitN]);

    const npDup = i => {
      const target = npItems[i];
      if (!target) return;
      commitN(d => ({
        ...d,
        npItems: d.npItems.concat([{ ...target, uid: St.makeUid("n"), dx: 0, dy: 0 }]).slice(0, MAXN)
      }));
      showToast("Photo copy add hui", true);
    };

    const npFillSheet = () => {
      const base = npItems[npSel] || npItems[0];
      if (!base) return;
      const curPer = (ImgOps.resolvePhotoGrid ? ImgOps.resolvePhotoGrid(np).per : np.per) || 4;
      const needed = Math.max(1, curPer - npItems.length);
      if (needed <= 0) return;
      const clones = Array.from({ length: Math.min(needed, MAXN - npItems.length) }, () => ({ ...base, uid: St.makeUid("n"), dx: 0, dy: 0 }));
      if (!clones.length) return;
      commitN(d => ({ ...d, npItems: d.npItems.concat(clones) }));
      showToast(clones.length + " copies sheet par fill huin", true);
    };

    const npPatchItem = (i, f) => patchN(d => ({
      ...d,
      npItems: d.npItems.map((x, j) => j === i ? { ...x, ...f } : x)
    }));

    const npCommitItem = (i, f) => commitN(d => ({
      ...d,
      npItems: d.npItems.map((x, j) => j === i ? { ...x, ...f } : x)
    }));

    const npRotate = i => commitN(d => ({
      ...d,
      npItems: d.npItems.map((x, j) => j === i ? { ...x, rot: ((x.rot || 0) + 90) % 360 } : x)
    }));

    const npSwapAdjacent = i => {
      const len = docNRef.current.npItems.length;
      if (len < 2 || i < 0 || i >= len) return;
      const j = (i ^ 1) < len ? (i ^ 1) : (i > 0 ? i - 1 : i + 1);
      if (j === i || j < 0 || j >= len) return;
      commitN(d => {
        const next = d.npItems.slice();
        const tmp = next[i];
        next[i] = next[j];
        next[j] = tmp;
        return { ...d, npItems: next };
      });
      setNpSel(j);
      setActiveSelKind("normal");
      showToast("Photo #" + (i + 1) + " ↔ #" + (j + 1) + " swapped", true);
    };

    const npBumpSize = (i, dW, dH) => {
      if (sizeLock) return;
      commitN(d => ({
        ...d,
        npItems: d.npItems.map((it, j) => {
          if (j !== i || !it) return it;
          const sc = (typeof it.boxScale === "number" && it.boxScale > 0) ? it.boxScale : 1;
          const baseW = ncw * sc + (it.dw || 0);
          const nextW = r1(Math.max(8, Math.min(206, baseW + dW)));
          const nextDw = r1(nextW - ncw * sc);
          let nextDh = it.dh || 0;
          if (dH) {
            const baseH = nch * sc + (it.dh || 0);
            const nextH = r1(Math.max(8, Math.min(290, baseH + dH)));
            nextDh = r1(nextH - nch * sc);
          }
          return { ...it, dw: nextDw, dh: nextDh };
        })
      }));
    };

    const npBatchCleanAll = useCallback(async () => {
      if (!npItems.length) return;
      setBusyMsg("Smart Auto Cut & Enhance (0/" + npItems.length + ")...");
      const nextPatch = {};
      for (let i = 0; i < npItems.length; i++) {
        const it = npItems[i];
        const origSrc = it.orig || it.src;
        try {
          const outUrl = await WorkerClient.bakeDoc(origSrc, false, "smart");
          if (outUrl) nextPatch[i] = outUrl;
        } catch (e) {}
        setBusyMsg("Smart Auto Cut & Enhance (" + (i + 1) + "/" + npItems.length + ")...");
      }
      setBusyMsg("");
      const cntClean = Object.keys(nextPatch).length;
      if (cntClean) {
        commitN(d => ({
          ...d,
          npItems: d.npItems.map((it, j) => nextPatch[j] ? { ...it, fx: nextPatch[j], enhSrc: undefined, bwSrc: undefined } : it)
        }));
        npSet({ auto: true });
        showToast(cntClean + " photos Smart Auto Cut & quality enhanced ✓", true);
      }
    }, [npItems, commitN, showToast]);

    const smartAutoCutNormal = useCallback(async idx => {
      const it = docNRef.current.npItems[idx];
      if (!it) return;
      const origSrc = it.orig || it.src;
      setBusyMsg("Smart Auto Cut photo #" + (idx + 1) + "...");
      try {
        const im = await ImgOps.loadHtmlImage(origSrc);
        const layNow = npLayRef.current || {};
        const targetRatio = (layNow.ncw || 190) / Math.max(8, layNow.nch || 270);
        const res = ImgOps.smartAutoCutParams
          ? ImgOps.smartAutoCutParams(im, targetRatio, "smart")
          : { detected: false, W: im.naturalWidth, H: im.naturalHeight, p: { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: ImgOps.analyzeQualityAndEnhanceParams(im).params } };
        const safeRes = ImgOps.renderCardWithSafety
          ? await ImgOps.renderCardWithSafety(im, res.p, false, res.W, res.H, { validateCrop: !!res.detected, autoCorrectGeometry: true, targetRatio })
          : { outUrl: await ImgOps.renderCardBlob(im, res.p, false, res.W, res.H), enhStatus: "applied", enhMsg: "", cropRejected: false, p: res.p, geoMsg: "" };
        const outUrl = safeRes.enhStatus === "rejected" ? origSrc : safeRes.outUrl;
        const finalDetected = safeRes.cropRejected ? false : res.detected;
        const geoSummary = safeRes.geoMsg || res.geoMsg || "";
        if (outUrl) {
          commitN(d => ({
            ...d,
            npItems: d.npItems.map((x, j) => j === idx ? {
              ...x,
              src: outUrl,
              orig: origSrc,
              croppedSrc: finalDetected ? outUrl : x.croppedSrc,
              lastValidSrc: x.src,
              fx: null, enhSrc: undefined, bwSrc: undefined,
              p: safeRes.p || res.p,
              rot: 0,
              zoom: 1,
              ox: 0,
              oy: 0,
              enhStatus: safeRes.enhStatus || "applied",
              enhMsg: safeRes.cropRejected ? safeRes.cropMsg : (safeRes.enhMsg || geoSummary || ""),
              cropRejected: !!safeRes.cropRejected
            } : x)
          }));
          const geoNote = geoSummary ? (" · " + geoSummary) : "";
          const msg = safeRes.cropRejected
            ? safeRes.cropMsg
            : (safeRes.enhStatus === "retried" || safeRes.enhStatus === "rejected")
              ? safeRes.enhMsg
              : (finalDetected
                  ? ("Smart Auto Cut edges" + geoNote + " + Photo Enhancer ✓")
                  : (geoSummary ? (geoSummary + " + Quality Enhance ✓") : "Border nahi mila — Smart Quality Enhance apply hua ✓"));
          showToast(msg, true);
        }
      } catch (e) {
        showToast("Auto Cut failed — original preserved", false);
      }
      finally { setBusyMsg(""); }
    }, [commitN, showToast]);

    const revertOriginalNormal = useCallback(idx => {
      const it = docNRef.current.npItems[idx];
      if (!it || !it.orig) return;
      commitN(d => ({
        ...d,
        npItems: d.npItems.map((x, j) => j === idx ? {
          ...x,
          src: x.orig,
          fx: null,
          enhSrc: undefined,
          bwSrc: undefined,
          p: null,
          rot: 0,
          zoom: 1,
          ox: 0,
          oy: 0,
          enhStatus: "reverted",
          enhMsg: "Reverted to original image ✓",
          cropRejected: false
        } : x)
      }));
      showToast("Reverted Photo #" + (idx + 1) + " to original ✓", true);
    }, [commitN, showToast]);

    const smartEnhanceNormal = useCallback(async () => {
      const idx = docNRef.current.npItems[npSelRef.current] ? npSelRef.current : 0;
      const target = docNRef.current.npItems[idx];
      if (!target || !ImgOps || !ImgOps.analyzeQualityAndEnhanceParams) return;
      try {
        const origSrc = target.orig || target.src;
        const im = await ImgOps.loadHtmlImage(origSrc);
        const q = ImgOps.analyzeQualityAndEnhanceParams(im, { allowWhiteBg: false });
        npSet({
          bright: q.params.bright,
          contrast: q.params.contrast,
          sat: typeof q.params.sat === "number" ? q.params.sat : 1,
          sharp: q.params.sharp
        });

        let geoNote = "";
        if (typeof ImgOps.selfCorrectGeometry === "function") {
          const baseP = target.p
            ? { ...target.p, zoom: target.zoom || target.p.zoom || 1, ox: target.ox || target.p.ox || 0, oy: target.oy || target.p.oy || 0 }
            : { rot: 0, zoom: target.zoom || 1, ang: 0, ox: target.ox || 0, oy: target.oy || 0 };
          const iw = im.naturalWidth || 800, ih = im.naturalHeight || 600;
          const k = Math.min(1, 1600 / Math.max(iw, ih));
          const rw = Math.max(16, Math.round(iw * k)), rh = Math.max(16, Math.round(ih * k));
          const sc = ImgOps.selfCorrectGeometry(im, baseP, rw, rh, null, 0);
          if (sc && sc.geoFixes && sc.geoFixes.length) {
            geoNote = sc.geoMsg || "";
            const needRebake = sc.geoFixes.includes("tilt_fixed") || sc.geoFixes.includes("overcut_expanded") || sc.geoFixes.includes("overcut_reset");
            if (needRebake && ImgOps.renderCardWithSafety) {
              const safe = await ImgOps.renderCardWithSafety(im, { ...sc.p, enh: null }, false, rw, rh, {
                validateCrop: !!(sc.p && sc.p.quad),
                autoCorrectGeometry: false
              });
              if (safe && safe.outUrl) {
                commitN(d => ({
                  ...d,
                  npItems: d.npItems.map((x, j) => j === idx ? {
                    ...x,
                    src: safe.outUrl,
                    orig: origSrc,
                    lastValidSrc: x.src,
                    fx: null, enhSrc: undefined, bwSrc: undefined,
                    p: safe.p || sc.p,
                    rot: 0,
                    zoom: 1,
                    ox: 0,
                    oy: 0,
                    enhMsg: geoNote || safe.enhMsg || ""
                  } : x)
                }));
              }
            } else {
              commitN(d => ({
                ...d,
                npItems: d.npItems.map((x, j) => j === idx ? {
                  ...x,
                  zoom: sc.p.zoom || 1,
                  ox: sc.p.ox || 0,
                  oy: sc.p.oy || 0,
                  enhMsg: geoNote
                } : x)
              }));
            }
          }
        }

        showToast(
          "Smart Photo Enhancer (" + q.metrics.verdict + ")" +
          (geoNote ? (": " + geoNote + " · ") : ": ") +
          "Sharp " + q.params.sharp + ", Contrast " + q.params.contrast + " ✓",
          !!geoNote
        );
      } catch (e) {}
    }, [commitN, showToast]);

    const npRemove = i => {
      commitN(d => ({ ...d, npItems: d.npItems.filter((_, j) => j !== i) }));
      showToast("Photo hatayi gayi", true);
    };

    const npClear = () => {
      if (!npItems.length) return;
      commitN(d => ({ ...d, npItems: [] }));
      showToast("Normal print reset hua", true);
    };

    const npSet = f => setNp(o => ({ ...o, ...f }));

    const bumpBw = d => setBw(b => Math.round(Math.min(190, Math.max(40, b + d)) * 10) / 10);
    const bumpDw = (i, delta) => commitA(d => {
      const next = Math.round(Math.max(20 - bw, Math.min(400 - bw, (d.dw[i] || 0) + delta)) * 10) / 10;
      if (next === (d.dw[i] || 0)) return d;
      return { ...d, dw: d.dw.map((x, j) => j === i ? next : x) };
    });

    const resetSettings = () => {
      setTheme("auto");
      setBw(BW0); setGx(GAP); setGy(GAP); setMx(5);
      setCut(true); setShowDate(true); setDateMode("auto"); setCustomDate(today);
      setSizeLock(false); setAutoOn(true);
      setBwInkSaver(false); setShowRuler100(false); setCalMm(100); setCalDraft("100");
      setPassA({ textOnly: false, includeDate: false, ox: 0, oy: 0 });
      setPassN({ textOnly: false, includeDate: false, ox: 0, oy: 0 });
      setNp({
        fit: "fit", per: 1, preset: "a4grid", customW: 35, customH: 45, lockAspect: true,
        margin: 8, gap: 6, dpi: 254, quality: "high", borderMm: 0, borderColor: "#cbd5e1",
        bgColor: "#ffffff", whiteBgClean: false, bright: 0, contrast: 1, sat: 1, sharp: 0, auto: false
      });
      commitA(d => ({ ...d, n: 4, dw: St.blankDw() }));
    };

    // Safe scoped update: checks online state and only removes this app's scoped cache & SW
    const doUpdate = async () => {
      if (navigator.onLine === false) {
        setErrBanner("Update ke liye internet zaroori hai. Abhi aap offline hain.");
        return;
      }
      const hasWork = items.some(Boolean) || npItems.length > 0 || textsA.length > 0 || textsN.length > 0;
      if (hasWork && !window.confirm("Update se abhi lagi hui photos hat sakti hain. Pehle PDF save ya print kar lein. Abhi update karein?")) return;
      let ok = false;
      try { ok = await repairOfflineCache(); } catch (e) {}
      if (!ok && navigator.serviceWorker && navigator.serviceWorker.controller) {
        setErrBanner("Update poora download nahi hua. Internet check karke dobara try karein.");
        return;
      }
      location.reload();
    };

    // Text box helpers scoped per active tab
    const curTexts = isNormalActive ? textsN : textsA;
    const npLay = ImgOps.resolvePhotoGrid ? ImgOps.resolvePhotoGrid(np, pageW, pageH) : (() => {
      const per = np.per, ncols = per === 4 ? 2 : 1, nrows = per === 1 ? 1 : 2, ng = per === 1 ? 0 : 6;
      return {
        preset: "a4grid", per, ncols, nrows, ng,
        ncw: (pageW - 2 * np.margin - (ncols - 1) * ng) / ncols,
        nch: (pageH - 0.4 - 2 * np.margin - (nrows - 1) * ng) / nrows
      };
    })();
    const npPer = npLay.per, ncols = npLay.ncols, nrows = npLay.nrows, ng = npLay.ng, ncw = npLay.ncw, nch = npLay.nch;
    npLayRef.current = { per: npPer, ncols, nrows, ng, ncw, nch, count: npItems.length };
    const getNpBoxDim = it => {
      const sc = (it && typeof it.boxScale === "number" && it.boxScale > 0) ? it.boxScale : 1;
      const lockedAspect = !it || it.aspectLock !== false;
      const w = r1(Math.max(8, Math.min(pageW - 4, ncw * sc + ((it && it.dw) || 0))));
      const hMm = r1(Math.max(8, Math.min(pageH - 6, lockedAspect ? (w * nch / ncw) : (nch * sc + ((it && it.dh) || 0)))));
      return { w, h: hMm, scale: sc, lockedAspect };
    };
    const npPages = [];
    for (let i = 0; i < npItems.length; i += npPer) npPages.push(npItems.slice(i, i + npPer));

    const addText = (preset, posOverride) => {
      const id = ++txId.current;
      const defaultPage = isNormalActive
        ? Math.min(Math.max(0, npPages.length - 1), Math.floor(Math.max(0, npSel) / npPer))
        : (sel >= 0 ? Math.floor(sel / perPage) : 0);
      const maxP = isNormalActive ? Math.max(0, npPages.length - 1) : Math.max(0, numPages - 1);
      const pageNum = (posOverride && typeof posOverride.page === "number")
        ? Math.max(0, Math.min(maxP, posOverride.page))
        : (isNormalActive ? defaultPage : Math.min(maxP, defaultPage));
      const box = {
        id,
        tab: isNormalActive ? "n" : "a",
        page: pageNum,
        t: preset && preset.t ? preset.t : "",
        x: (posOverride && typeof posOverride.x === "number") ? posOverride.x : 20,
        y: (posOverride && typeof posOverride.y === "number") ? posOverride.y : (isNormalActive ? 20 : (cnt <= 2 ? 78 : 138)),
        sz: (posOverride && posOverride.sz) || (preset && preset.sz) || 14,
        b: !!(preset && preset.b),
        font: (preset && preset.font) || "sans",
        color: (preset && preset.color) || "#000000"
      };
      commitActive(d => ({ ...d, texts: d.texts.concat(box) }));
      setTxSel(id);
      setActiveSelKind("text");
      setSecA("text");
      setTimeout(() => { if (txInp.current) txInp.current.focus(); }, 60);
    };

    const addTextInSlot = slotIdx => {
      const i = Math.max(0, Math.min(cnt - 1, slotIdx));
      const pIdx = Math.floor(i / perPage);
      const localIdx = i % perPage;
      const col = localIdx % colsU;
      const r = Math.floor(localIdx / colsU);
      const gl = (pageW - (colsU * bw + (colsU - 1) * gx)) / 2;
      const bwi = bw + (dw[i] || 0);
      const bhi = bwi * BH0 / BW0;
      const it = items[i];
      const slotX = gl + col * (bw + gx) + (bw - bwi) / 2 + ((it && it.dx) || 0);
      const slotY = TOP + r * (bh + gy) + (bh - bhi) / 2 + ((it && it.dy) || 0);
      addText(null, {
        page: pIdx,
        x: r1(Math.max(2, slotX + 4)),
        y: r1(Math.max(2, slotY + 4)),
        sz: 12
      });
    };
    const addTextInSlotRef = useRef(addTextInSlot);
    addTextInSlotRef.current = addTextInSlot;
    const onSlotAddText = useCallback(idx => {
      if (addTextInSlotRef.current) addTextInSlotRef.current(idx);
    }, []);

    const setTx = (id, f) => {
      const patch = isNormalActive ? patchN : patchA;
      patch(d => ({ ...d, texts: d.texts.map(x => x.id === id ? { ...x, ...f } : x) }));
    };

    const commitTx = (id, f) => {
      commitActive(d => ({ ...d, texts: d.texts.map(x => x.id === id ? { ...x, ...f } : x) }));
    };

    const delTx = id => {
      commitActive(d => ({ ...d, texts: d.texts.filter(x => x.id !== id) }));
      showToast("Text hataya gaya", true);
    };

    const saveCurrentAsStamp = stx => {
      const txt = (stx && stx.t || "").trim();
      if (!txt) return;
      const nextStamp = {
        id: St.makeUid("st"),
        t: txt.slice(0, 60),
        font: stx.font || "sans",
        color: stx.color || "#000000",
        sz: stx.sz || 14,
        b: !!stx.b
      };
      setStamps(arr => [nextStamp].concat(arr.filter(x => x.t !== nextStamp.t)).slice(0, 12));
      showToast("Dukaan / Stamp yaad rakh liya gaya ✓", false);
    };

    const handleSavePdf = async () => {
      if (pdfBusy) return;
      setPdfBusy(true);
      const t0 = performance.now();
      const useCal = effCal.isModuleOverride ? effCal.calMm : calMm;
      try {
        const stamp = new Date().toISOString().slice(0, 10);
        if (!isNormalSub) {
          const isT2 = !!passA.textOnly;
          setBusyMsg(isT2 ? "Text-only PDF ban rahi hai..." : "PDF ban rahi hai...");
          const pdfBytes = await PDF.exportAadhaarPdf({
            items, show, dw, bw, bh, gx, gy, colsU, perPage, cnt, topMm: TOP,
            cut, showDate: !!(showDate && activeDate.trim()), today: activeDate, showRuler100, bwInkSaver,
            texts: textsA, BW0, BH0,
            passMode: isT2 ? "text-only" : "all",
            passIncludeDate: !!passA.includeDate,
            passOx: passA.ox,
            passOy: passA.oy,
            landscape: isLandscape,
            offsetXMm: effCal.ox,
            offsetYMm: effCal.oy,
            calMm: useCal,
            onProgress: (p, tot) => setBusyMsg("PDF page " + p + "/" + tot + " ban raha hai...")
          });
          PDF.downloadPdfBytes(pdfBytes, "aadhaar-cards-" + stamp + (isT2 ? "-text-only" : "") + ".pdf");
          recordPerf("pdfMs", performance.now() - t0);
          showToast(isT2 ? "Aadhaar Text-only 2nd Pass PDF save ho gayi ✓" : "A4 PDF save ho gayi (exact 100% scale) ✓", false);
        } else {
          const isT2 = !!passN.textOnly;
          setBusyMsg(isT2 ? "Text-only Normal PDF ban rahi hai..." : "Normal PDF ban rahi hai...");
          const pdfBytes = await PDF.exportNormalPdf({
            npItems, np, bwInkSaver, showRuler100, texts: textsN,
            cut, showDate: !!(showDate && activeDate.trim()), today: activeDate,
            passMode: isT2 ? "text-only" : "all",
            passIncludeDate: !!passN.includeDate,
            passOx: passN.ox,
            passOy: passN.oy,
            landscape: isLandscape,
            offsetXMm: effCal.ox,
            offsetYMm: effCal.oy,
            calMm: useCal,
            onProgress: (p, tot) => setBusyMsg("PDF page " + p + "/" + tot + " ban raha hai...")
          });
          PDF.downloadPdfBytes(pdfBytes, "normal-print-" + stamp + (isT2 ? "-text-only" : "") + ".pdf");
          recordPerf("pdfMs", performance.now() - t0);
          showToast(isT2 ? "Normal Print Text-only 2nd Pass PDF save ho gayi ✓" : "Normal A4 PDF save ho gayi ✓", false);
        }
      } catch (e) {
        setErrBanner("PDF banane mein dikkat aayi: " + (e && e.message ? e.message : "unknown error"));
      } finally {
        setBusyMsg("");
        setPdfBusy(false);
      }
    };

    // Printable Area Safe-Margin Checker (cards, photos, texts)
    const oobBoxes = [];
    const safeMargins = activeProfile.safeMargins || { top: 5, right: 5, bottom: 5, left: 5 };
    const pushTextOobBox = (tx, passObj, maxPg) => {
      if (!tx) return;
      const oxP = (passObj && passObj.textOnly) ? (Number(passObj.ox) || 0) : 0;
      const oyP = (passObj && passObj.textOnly) ? (Number(passObj.oy) || 0) : 0;
      const txX = (tx.x || 0) + oxP;
      const txY = (tx.y || 0) + oyP;
      const wrapCap = Math.max(18, (pageW - Math.max(safeMargins.right, 4)) - txX);
      const rawEstW = Math.max(12, String(tx.t || "").length * (tx.sz || 14) * 0.22);
      const estW = tx.boxW ? tx.boxW : Math.min(wrapCap, rawEstW);
      const estH = Math.max(5, String(tx.t || "").split(/\r?\n/).length * (tx.sz || 14) * 0.44);
      oobBoxes.push({ id: "tx-" + tx.id, page: Math.min(maxPg, tx.page || 0), kind: "text", idx: tx.id, label: "Text '" + (tx.t || "Blank").slice(0, 14) + "'", x: txX, y: txY, w: estW, h: estH });
    };
    if (!isNormalSub) {
      const glA = (pageW - (colsU * bw + (colsU - 1) * gx)) / 2;
      if (!passA.textOnly) {
        for (let i = 0; i < cnt; i++) {
          if (!items[i] || !show[i]) continue;
          const pIdx = Math.floor(i / perPage), localIdx = i % perPage;
          const bwi = bw + (dw[i] || 0), bhi = bwi * BH0 / BW0;
          const xMm = glA + (localIdx % colsU) * (bw + gx) + (bw - bwi) / 2 + (items[i].dx || 0);
          const yMm = TOP + Math.floor(localIdx / colsU) * (bh + gy) + (bh - bhi) / 2 + (items[i].dy || 0);
          oobBoxes.push({ id: "card-" + i, page: pIdx, kind: "card", idx: i, label: "Card " + (i + 1), x: xMm, y: yMm, w: bwi, h: bhi });
        }
      }
      textsA.forEach(tx => pushTextOobBox(tx, passA, Math.max(0, numPages - 1)));
    } else {
      const gridW = ncols * ncw + (ncols - 1) * ng;
      const gridH = nrows * nch + (nrows - 1) * ng;
      const startX = (pageW - gridW) / 2, startY = (pageH - gridH) / 2;
      if (!passN.textOnly) {
        npItems.forEach((it, i) => {
          if (!it || it.hidden) return;
          const pIdx = Math.floor(i / npPer), localIdx = i % npPer;
          const dim = getNpBoxDim(it);
          const r = Math.floor(localIdx / ncols), colIdx = localIdx % ncols;
          const xMm = startX + colIdx * (ncw + ng) + (ncw - dim.w) / 2 + (it.dx || 0);
          const yMm = startY + r * (nch + ng) + (nch - dim.h) / 2 + (it.dy || 0);
          oobBoxes.push({ id: "photo-" + i, page: pIdx, kind: "photo", idx: i, label: "Photo " + (i + 1), x: xMm, y: yMm, w: dim.w, h: dim.h });
        });
      }
      textsN.forEach(tx => pushTextOobBox(tx, passN, Math.max(0, npPages.length - 1)));
    }
    const oobInfo = safeCheck ? computeOobLocal(oobBoxes, pageW, pageH, safeMargins) : { hasWarnings: false, warnings: [], safeBox: null };
    const oobIdSet = new Set((oobInfo.warnings || []).map(w => w.id));

    const clampOutOfBounds = () => {
      if (!oobInfo.hasWarnings) return;
      const byId = {};
      oobInfo.warnings.forEach(w => { byId[w.id] = w; });
      if (!isNormalSub) {
        commitA(d => ({
          ...d,
          items: d.items.map((it, i) => {
            const w = byId["card-" + i];
            return (it && w) ? { ...it, dx: r1((it.dx || 0) + w.clampDx), dy: r1((it.dy || 0) + w.clampDy) } : it;
          }),
          texts: d.texts.map(tx => {
            const w = tx && byId["tx-" + tx.id];
            return w ? { ...tx, x: r1(Math.max(safeMargins.left, tx.x + w.clampDx)), y: r1(Math.max(safeMargins.top, tx.y + w.clampDy)) } : tx;
          })
        }));
      } else {
        commitN(d => ({
          ...d,
          npItems: d.npItems.map((it, i) => {
            const w = byId["photo-" + i];
            return (it && w) ? { ...it, dx: r1((it.dx || 0) + w.clampDx), dy: r1((it.dy || 0) + w.clampDy) } : it;
          }),
          texts: d.texts.map(tx => {
            const w = tx && byId["tx-" + tx.id];
            return w ? { ...tx, x: r1(Math.max(safeMargins.left, tx.x + w.clampDx)), y: r1(Math.max(safeMargins.top, tx.y + w.clampDy)) } : tx;
          })
        }));
      }
      showToast("Moved clipped item(s) inside printable safe area ✓", true);
    };

    const printCanvasSheet = useCallback(canvas => {
      try {
        const url = canvas.toDataURL("image/png");
        setTestPrintSrc(url);
        document.documentElement.classList.add("printing-test-sheet");
        const cleanup = () => {
          document.documentElement.classList.remove("printing-test-sheet");
          window.removeEventListener("afterprint", cleanup);
        };
        window.addEventListener("afterprint", cleanup);
        requestAnimationFrame(() => setTimeout(() => {
          window.print();
          setTimeout(cleanup, 1200);
        }, 60));
      } catch (e) {}
    }, []);

    const ensureAndPrintTestSheet = useCallback(async (kind, pdfOnly) => {
      try {
        if (!window.AdahPrintMgr && window.AdahPdfLoader && window.AdahPdfLoader.ensureModule) {
          await window.AdahPdfLoader.ensureModule("./js/print-manager.js");
          setStudioMods(m => ({ ...m, print: true }));
        }
        const PM = window.AdahPrintMgr;
        if (!PM) return;
        const c = document.createElement("canvas");
        const dims = kind === "feed" ? PM.renderFeedTestPageCanvas(c, 254, activeProfile) : PM.renderCalibrationTestPageCanvas(c, 254, activeProfile);
        if (pdfOnly && window.AdahPDF && window.AdahPDF.buildPdfFromJpegs) {
          c.toBlob(async b => {
            if (!b) return;
            const bytes = new Uint8Array(await b.arrayBuffer());
            const pdfBytes = window.AdahPDF.buildPdfFromJpegs([{ jpegBytes: bytes, wPx: c.width, hPx: c.height, pageW_pt: dims.wMm * 72 / 25.4, pageH_pt: dims.hMm * 72 / 25.4 }]);
            window.AdahPDF.downloadPdfBytes(pdfBytes, (kind === "feed" ? "paper-feed-test-" : "calibration-test-") + activeProfile.orient + ".pdf");
            showToast((kind === "feed" ? "Feed test PDF" : "Calibration test PDF") + " saved ✓", false);
          }, "image/jpeg", 0.94);
        } else {
          printCanvasSheet(c);
        }
      } catch (e) {}
    }, [activeProfile, printCanvasSheet, showToast]);

    const triggerPrintWithSafety = () => {
      if (oobInfo.hasWarnings) {
        setSafePrintModal({ action: "print", warnings: oobInfo.warnings });
        return;
      }
      window.print();
    };

    const triggerPdfWithSafety = () => {
      if (oobInfo.hasWarnings) {
        setSafePrintModal({ action: "pdf", warnings: oobInfo.warnings });
        return;
      }
      handleSavePdf();
    };

    const handleOcrSendText = useCallback((txt, targetTab) => {
      const clean = String(txt || "").trim();
      if (!clean) return;
      const id = ++txId.current;
      const box = {
        id,
        tab: targetTab === "n" ? "n" : "a",
        page: 0,
        t: clean.slice(0, 400),
        x: 20,
        y: targetTab === "n" ? 24 : 24,
        sz: 12,
        b: false,
        font: "sans",
        color: "#000000"
      };
      if (targetTab === "n") {
        setHistN(h0 => St.commitHistory(h0, d => ({ ...d, texts: d.texts.concat(box) })));
        setTab("aadhaar");
        setAadhaarMode("normal");
      } else {
        setHistA(h0 => St.commitHistory(h0, d => ({ ...d, texts: d.texts.concat(box) })));
        setTab("aadhaar");
        setAadhaarMode("cards");
      }
      setTxSel(id);
      setActiveSelKind("text");
      setSecA("text");
      showToast("OCR text inserted into " + (targetTab === "n" ? "Normal Print" : "Aadhaar Print") + " ✓", true);
    }, [showToast]);

    const runInlineStudioOcr = async (modeKey, srcUrl, rotDeg, retryEnhanced, langOverride) => {
      if (!srcUrl || inlineOcrBusy) return;
      const useLang = ["hin", "eng", "hin+eng"].includes(langOverride) ? langOverride : inlineOcrLang;
      setInlineOcrBusy(true);
      setInlineOcr({
        mode: modeKey, src: srcUrl, rot: rotDeg || 0, lang: useLang,
        text: inlineOcr && inlineOcr.src === srcUrl ? inlineOcr.text : "",
        confidence: 0, blocksCount: 0, error: "", usedRetry: false, usedDeskew: 0, usedAngle: 0, docType: "", fields: []
      });
      setBusyMsg("Loading offline OCR (" + useLang + ")...");
      try {
        if (!window.AdahScanner && window.AdahPdfLoader && window.AdahPdfLoader.ensureModule) {
          await window.AdahPdfLoader.ensureModule("./js/ocr-scanner.js");
          setStudioMods(m => ({ ...m, scanner: true }));
        }
        if (!window.AdahScanner || typeof window.AdahScanner.runOfflineOcrOnSource !== "function") {
          throw new Error("Offline OCR scanner module unavailable.");
        }
        const res = await window.AdahScanner.runOfflineOcrOnSource(srcUrl, useLang, {
          rotateDeg: rotDeg || 0,
          enhanceMode: retryEnhanced ? "ai-clean" : undefined,
          skipRetry: false,
          onProgress: info => {
            if (info && info.status) {
              const pct = typeof info.progress === "number" ? (" " + Math.round(info.progress * 100) + "%") : "";
              setBusyMsg("Offline OCR (" + useLang + "): " + info.status + pct);
            }
          }
        });
        if (res && res.ok) {
          setInlineOcr({
            mode: modeKey, src: srcUrl, rot: rotDeg || 0, lang: useLang,
            text: res.text || "",
            confidence: res.confidence || 0,
            blocksCount: res.blocksCount || 0,
            usedRetry: !!res.usedRetry,
            usedDeskew: res.usedDeskew || 0,
            usedAngle: res.usedAngle || 0,
            docType: res.docType || "",
            fields: Array.isArray(res.fields) ? res.fields : [],
            error: res.text ? "" : "No readable text found — try Retry OCR or switch language."
          });
          showToast(res.text ? ("Extracted " + (res.blocksCount || 1) + " line(s) offline ✓") : "No text detected in image", false);
        } else {
          setInlineOcr(cur => ({
            ...(cur || { mode: modeKey, src: srcUrl, rot: rotDeg || 0, lang: useLang }),
            text: (cur && cur.text) || "",
            error: (res && res.reason) || "Offline OCR failed."
          }));
        }
      } catch (err) {
        setInlineOcr(cur => ({
          ...(cur || { mode: modeKey, src: srcUrl, rot: rotDeg || 0, lang: useLang }),
          text: (cur && cur.text) || "",
          error: (err && err.message) || "Offline OCR error"
        }));
      } finally {
        setInlineOcrBusy(false);
        setBusyMsg("");
      }
    };

    // Alignment HUD, guide lines & pinch size HUD (Aadhaar + Normal Print)
    let statEl = null, activePageGuides = -1, activeNpPageGuides = -1, guideEls = null, npGuideEls = null;
    const gi = dragI >= 0 ? dragI : sel;
    const git = (isCardCanvas && gi >= 0 && gi < cnt) ? items[gi] : null;
    const selNpIdx = npItems.length ? Math.min(Math.max(0, npSel), npItems.length - 1) : -1;
    const npGi = dragNpI >= 0 ? dragNpI : selNpIdx;
    const npGit = (isNormalActive && npGi >= 0 && npGi < npItems.length) ? npItems[npGi] : null;
    const spHud = (k, ok, txt) => h("span", { key: k, style: { color: ok ? "var(--ok)" : "var(--danger)", fontWeight: 600 } }, txt);

    if (git) {
      const pIdx = Math.floor(gi / perPage), localIdx = gi % perPage;
      const pageStart = pIdx * perPage;
      const pageCount = Math.min(perPage, cnt - pageStart);
      const q = nb(localIdx, colsU, pageCount);
      const pr = q.r >= 0 ? items[pageStart + q.r] : null;
      const pc = q.v >= 0 ? items[pageStart + q.v] : null;
      const rd = pr ? (git.dy || 0) - (pr.dy || 0) : null;
      const cd = pc ? (git.dx || 0) - (pc.dx || 0) : null;
      const rOK = rd === null ? null : Math.abs(rd) < 0.5;
      const cOK = cd === null ? null : Math.abs(cd) < 0.5;
      const parts = [];
      if (pinchHud) parts.push(h("span", { key: "ph", style: { color: "var(--accent)", fontWeight: 700 } }, pinchHud));
      if (rOK !== null) parts.push(spHud("r", rOK, rOK ? "Row seedha ✓" : "Row tedha ✗ (" + Math.abs(rd).toFixed(1) + " mm " + (rd < 0 ? "upar" : "neeche") + ")"));
      if (cOK !== null) parts.push(spHud("c", cOK, cOK ? "Column seedha ✓" : "Column tedha ✗ (" + Math.abs(cd).toFixed(1) + " mm " + (cd < 0 ? "left" : "right") + ")"));
      if (parts.length && statOn) statEl = h("div", { className: "stat", role: "status" }, parts);

      if (dragI >= 0) {
        activePageGuides = pIdx;
        const bwi = bw + (dw[gi] || 0), bhi = bwi * BH0 / BW0;
        const gl = (pageW - (colsU * bw + (colsU - 1) * gx)) / 2;
        const t = TOP + Math.floor(localIdx / colsU) * (bh + gy) + (bh - bhi) / 2 + (git.dy || 0);
        const l = gl + (localIdx % colsU) * (bw + gx) + (bw - bwi) / 2 + (git.dx || 0);
        const col = ok => ok === false ? "#b91c1c" : ok === true ? "#15803d" : "#1d4ed8";
        const hl = (y, ok, k) => h("div", { key: k, className: "gl", style: { left: 0, right: 0, top: 0, transform: "translateY(" + y + "mm)", borderTop: ".4mm dashed " + col(ok) } });
        const vl = (x, ok, k) => h("div", { key: k, className: "gl", style: { top: 0, bottom: 0, left: 0, transform: "translateX(" + x + "mm)", borderLeft: ".4mm dashed " + col(ok) } });
        guideEls = [hl(t, rOK, "a"), hl(t + bhi, rOK, "b"), vl(l, cOK, "c"), vl(l + bwi, cOK, "d")];
      }
    } else if (npGit) {
      const pIdx = Math.floor(npGi / npPer), localIdx = npGi % npPer;
      const pageStart = pIdx * npPer;
      const pageCount = Math.min(npPer, npItems.length - pageStart);
      const q = nb(localIdx, ncols, pageCount);
      const pr = q.r >= 0 ? npItems[pageStart + q.r] : null;
      const pc = q.v >= 0 ? npItems[pageStart + q.v] : null;
      const rd = pr ? (npGit.dy || 0) - (pr.dy || 0) : null;
      const cd = pc ? (npGit.dx || 0) - (pc.dx || 0) : null;
      const rOK = rd === null ? null : Math.abs(rd) < 0.5;
      const cOK = cd === null ? null : Math.abs(cd) < 0.5;
      const parts = [];
      if (pinchHud) parts.push(h("span", { key: "ph", style: { color: "var(--accent)", fontWeight: 700 } }, pinchHud));
      if (rOK !== null) parts.push(spHud("r", rOK, rOK ? "Row seedha ✓" : "Row tedha ✗ (" + Math.abs(rd).toFixed(1) + " mm " + (rd < 0 ? "upar" : "neeche") + ")"));
      if (cOK !== null) parts.push(spHud("c", cOK, cOK ? "Column seedha ✓" : "Column tedha ✗ (" + Math.abs(cd).toFixed(1) + " mm " + (cd < 0 ? "left" : "right") + ")"));
      if (parts.length && (statOn || pinchHud)) statEl = h("div", { className: "stat", role: "status" }, parts);

      if (dragNpI >= 0) {
        activeNpPageGuides = pIdx;
        const dim = getNpBoxDim(npGit);
        const gridW = ncols * ncw + (ncols - 1) * ng;
        const gridH = nrows * nch + (nrows - 1) * ng;
        const startX = (pageW - gridW) / 2, startY = (pageH - gridH) / 2;
        const r = Math.floor(localIdx / ncols), colIdx = localIdx % ncols;
        const t = startY + r * (nch + ng) + (nch - dim.h) / 2 + (npGit.dy || 0);
        const l = startX + colIdx * (ncw + ng) + (ncw - dim.w) / 2 + (npGit.dx || 0);
        const col = ok => ok === false ? "#b91c1c" : ok === true ? "#15803d" : "#1d4ed8";
        const hl = (y, ok, k) => h("div", { key: k, className: "gl", style: { left: 0, right: 0, top: 0, transform: "translateY(" + y + "mm)", borderTop: ".4mm dashed " + col(ok) } });
        const vl = (x, ok, k) => h("div", { key: k, className: "gl", style: { top: 0, bottom: 0, left: 0, transform: "translateX(" + x + "mm)", borderLeft: ".4mm dashed " + col(ok) } });
        npGuideEls = [hl(t, rOK, "na"), hl(t + dim.h, rOK, "nb"), vl(l, cOK, "nc"), vl(l + dim.w, cOK, "nd")];
      }
    }
    if (!statEl && pinchHud) {
      statEl = h("div", { className: "stat", role: "status" }, h("span", { style: { color: "var(--accent)", fontWeight: 700 } }, pinchHud));
    }

    const hasAny = items.some(Boolean);
    const nameOf = i => "Card " + (Math.floor(i / 2) + 1) + (i % 2 ? " – Peeche" : " – Aage");
    const selItem = (sel >= 0 && sel < cnt) ? items[sel] : null;
    const stx = curTexts.find(x => x.id === txSel) || null;
    const maxPagesCur = isNormalActive ? Math.max(1, npPages.length) : numPages;
    const pushCurSnap = isNormalActive ? pushSnapN : pushSnapA;

    const onSlotFiles = useCallback((slotIdx, fs) => addFiles(slotIdx, fs, false), [addFiles]);
    const onTextSelA = useCallback(id => { setTxSel(id); setActiveSelKind("text"); setSecA("text"); }, []);
    const onSlotRotate = useCallback(idx => {
      setSlot(idx, docARef.current.items[idx] ? { ...docARef.current.items[idx], rot: ((docARef.current.items[idx].rot || 0) + 90) % 360 } : null);
    }, [setSlot]);
    const onSlotClear = useCallback(idx => {
      setSlot(idx, null, "Card " + (idx + 1) + " hataya gaya");
    }, [setSlot]);
    const onSlotEdit = useCallback(idx => {
      setSel(idx); setTxSel(-1); setActiveSelKind("aadhaar"); setEditAuto(false); setEdit(idx);
    }, []);
    const onSlotSelect = useCallback(idx => {
      setSel(idx); setTxSel(-1); setActiveSelKind("aadhaar"); setSecA("card");
    }, []);

    const textSectionBody = h("div", { key: "sec-text", className: "sec-body" },
      h("div", { className: "ctrl" },
        h("button", { className: "p sm", onClick: () => addText(null) }, I.edit || null, "+ Naya Text"),
        stx && h("button", { className: "sm", onClick: () => saveCurrentAsStamp(stx) }, I.stamp || null, "Stamp save"),
        h("button", { className: "sm", style: { marginLeft: "auto" }, onClick: () => setSecA("") }, I.close || null, "Band")
      ),
      stamps.length > 0 && h("div", { className: "ctrl" },
        h("div", { className: "prop-label" }, "Saved stamps"),
        h("div", { className: "stamp-row" },
          stamps.map(st => h("div", { key: st.id, className: "stamp-chip" },
            h("button", { onClick: () => addText(st), style: { color: st.color || "inherit" } }, "+ " + st.t),
            h("button", { className: "del", "aria-label": "Remove saved stamp " + st.t, onClick: () => setStamps(arr => arr.filter(x => x.id !== st.id)) }, "×")
          ))
        )
      ),
      stx ? h(React.Fragment, null,
        h("div", { className: "ctrl" },
          h("textarea", {
            ref: txInp,
            rows: 3,
            "aria-label": "Text content",
            value: stx.t,
            placeholder: "Yahan dukaan ka naam ya note likhein...",
            style: { flex: 1, minWidth: 160, minHeight: 72 },
            onFocus: pushCurSnap,
            onChange: e => setTx(stx.id, { t: e.target.value })
          })
        ),
        h("div", { className: "ctrl" },
          h("select", { "aria-label": "Text font", value: stx.font || "sans", onChange: e => commitTx(stx.id, { font: e.target.value }) },
            TEXT_FONTS.map(f => h("option", { key: f.id, value: f.id }, f.label))
          ),
          h("div", { className: "cal-stepper" },
            h("button", { className: "sm", "aria-label": "Decrease text size", disabled: stx.sz <= 6, onClick: () => commitTx(stx.id, { sz: Math.max(6, stx.sz - 1) }) }, "A−"),
            h("span", { style: { minWidth: 38, textAlign: "center", fontWeight: 600 } }, stx.sz + " pt"),
            h("button", { className: "sm", "aria-label": "Increase text size", disabled: stx.sz >= 72, onClick: () => commitTx(stx.id, { sz: Math.min(72, stx.sz + 1) }) }, "A+"),
            h("button", { className: "sm " + (stx.b ? "p" : ""), "aria-label": "Toggle bold text", "aria-pressed": !!stx.b, onClick: () => commitTx(stx.id, { b: !stx.b }) }, "B")
          )
        ),
        h("div", { className: "ctrl" },
          h("span", { className: "note", style: { marginRight: 2 } }, "Color:"),
          TEXT_COLORS.map(c => h("button", {
            key: c,
            className: "swatch" + ((stx.color || "#000000").toLowerCase() === c ? " on" : ""),
            style: { backgroundColor: c },
            "aria-label": "Text color " + c,
            "aria-pressed": (stx.color || "#000000").toLowerCase() === c,
            onClick: () => commitTx(stx.id, { color: c })
          })),
          h("input", {
            type: "color",
            value: stx.color || "#000000",
            "aria-label": "Custom text color",
            style: { width: 32, height: 32, padding: 2, border: "1px solid var(--line)", borderRadius: 999, background: "transparent", cursor: "pointer" },
            onFocus: pushCurSnap,
            onChange: e => setTx(stx.id, { color: e.target.value })
          })
        ),
        h("div", { className: "ctrl" },
          h("span", null, "Sarkayein:"),
          h("div", { className: "nudge-pad" },
            h("button", { "aria-label": "Move text left", title: "Left", onClick: () => commitTx(stx.id, { x: r1(Math.max(0, stx.x - 1)) }) }, I.arrowL || "←"),
            h("button", { "aria-label": "Move text up", title: "Up", onClick: () => commitTx(stx.id, { y: r1(Math.max(0, stx.y - 1)) }) }, I.arrowU || "↑"),
            h("button", { "aria-label": "Move text down", title: "Down", onClick: () => commitTx(stx.id, { y: r1(Math.min(292, stx.y + 1)) }) }, I.arrowD || "↓"),
            h("button", { "aria-label": "Move text right", title: "Right", onClick: () => commitTx(stx.id, { x: r1(Math.min(205, stx.x + 1)) }) }, I.arrowR || "→")
          ),
          maxPagesCur > 1 && h(React.Fragment, null,
            h("button", { className: "sm", "aria-label": "Previous page for text", onClick: () => commitTx(stx.id, { page: Math.max(0, (stx.page || 0) - 1) }) }, I.prev || "◀"),
            h("span", null, "Page " + ((stx.page || 0) + 1)),
            h("button", { className: "sm", "aria-label": "Next page for text", onClick: () => commitTx(stx.id, { page: Math.min(maxPagesCur - 1, (stx.page || 0) + 1) }) }, I.next || "▶")
          ),
          (stx.boxRot || stx.boxW) && h("button", { className: "sm", onClick: () => commitTx(stx.id, { boxRot: 0, boxW: 0 }) }, "Reset Box"),
          h("button", { className: "sm danger", onClick: () => delTx(stx.id) }, I.trash || null, "Hatao")
        )
      ) : h("div", { className: "ctrl" }, h("span", { className: "note" }, "'+ Naya Text' dabayein ya page par maujood text par click/tap (ya double-click inline edit) karein."))
    );

    // Build Aadhaar pages
    const aadhaarPagesEl = [];
    for (let pIdx = 0; pIdx < numPages; pIdx++) {
      const start = pIdx * perPage;
      const end = Math.min(cnt, start + perPage);
      const pageSlots = [];
      for (let i = start; i < end; i++) {
        pageSlots.push(h(Slot, {
          key: i,
          idx: i,
          label: nameOf(i),
          item: items[i],
          bw: bw + (dw[i] || 0),
          bh: (bw + (dw[i] || 0)) * BH0 / BW0,
          cut,
          sel: sel === i && activeSelKind !== "text",
          drag: dragI === i,
          off: !show[i],
          oob: oobIdSet.has("card-" + i),
          bwMode: bwInkSaver,
          maskId: maskIdPreview,
          passTextOnly: !!passA.textOnly,
          onAddText: onSlotAddText,
          onFiles: onSlotFiles,
          onRotate: onSlotRotate,
          onClear: onSlotClear,
          onEdit: onSlotEdit,
          onSelect: onSlotSelect
        }));
      }

      aadhaarPagesEl.push(
        h("div", { key: pIdx, className: "page-block" },
          numPages > 1 && h("div", { className: "page-tag" },
            "A4 Page " + (pIdx + 1) + " / " + numPages + " (Cards " + (start + 1) + "–" + end + ")"
          ),
          h("div", { className: "wrap", style: { width: sheetPx * scale, height: sheetHPx * scale } },
            h("div", { className: "scaler" + (isLandscape ? " landscape" : ""), style: { transform: "scale(" + scale + ")" } },
              h("div", {
                className: "sheet" + (isLandscape ? " landscape" : "") + (passA.textOnly ? (" pass-text-only" + (passA.includeDate ? " pass-keep-date" : "") + (passA.boxGuide === false ? " pass-no-boxes" : " pass-with-boxes")) : ""),
                style: passA.textOnly ? { "--ghost-opacity": String(passA.ghostOpacity ?? 0.25) } : undefined
              },
                passA.textOnly && ghostRefA && h("img", { className: "ghost-ref-img", src: ghostRefA, alt: "" }),
                h("div", {
                  className: "safe-zone-guide" + (oobInfo.hasWarnings ? " has-oob" : ""),
                  style: {
                    left: safeMargins.left + "mm",
                    top: safeMargins.top + "mm",
                    right: safeMargins.right + "mm",
                    bottom: safeMargins.bottom + "mm"
                  }
                }),
                h("div", { className: "print-area" + (isLandscape ? " landscape" : ""), style: { paddingTop: TOP + "mm" } },
                  showDate && activeDate.trim() && h("div", { className: "dt" }, "Date: " + activeDate),
                  activePageGuides === pIdx && guideEls,
                  h("div", {
                    className: "grid" + (locked ? " locked" : ""),
                    style: {
                      gridTemplateColumns: "repeat(" + colsU + ", " + bw + "mm)",
                      gridAutoRows: bh + "mm",
                      columnGap: gx + "mm",
                      rowGap: gy + "mm"
                    }
                  }, pageSlots),
                  showRuler100 && h(Ruler100),
                  h(TextLayer, { locked,
                    list: textsA.filter(x => Math.min(numPages - 1, x.page || 0) === pIdx),
                    scale,
                    selId: activeSelKind === "text" ? txSel : -1,
                    inlineTxId,
                    passOx: passA.textOnly ? passA.ox : 0,
                    passOy: passA.textOnly ? passA.oy : 0,
                    oobIds: oobIdSet,
                    pageW,
                    pageH,
                    onSel: onTextSelA,
                    onInlineEdit: setInlineTxId,
                    onBeginDrag: pushCurSnap,
                    onMove: setTx,
                    dragRef: textDragRef,
                    pinchRef
                  })
                )
              )
            )
          )
        )
      );
    }

    const selNpItem = npItems[npSel] || npItems[0] || null;
    const selNpDpi = (selNpItem && selNpItem.natW && selNpItem.natH && ncw > 0 && nch > 0)
      ? Math.round(Math.min(selNpItem.natW / (ncw / 25.4), selNpItem.natH / (nch / 25.4)))
      : 0;
    const npFilterCss = [
      np.bright ? ("brightness(" + Math.max(0.4, 1 + np.bright / 120).toFixed(2) + ")") : "",
      np.contrast !== 1 ? ("contrast(" + np.contrast.toFixed(2) + ")") : "",
      np.sat !== 1 ? ("saturate(" + np.sat.toFixed(2) + ")") : "",
      bwInkSaver ? "grayscale(100%)" : ""
    ].filter(Boolean).join(" ") || "none";

    const renderPassControls = kind => {
      const isA = kind === "aadhaar";
      const curPass = isA ? passA : passN;
      const setCurPass = isA ? setPassA : setPassN;
      const curRefImg = isA ? ghostRefA : ghostRefN;
      const setCurRefImg = isA ? setGhostRefA : setGhostRefN;
      const gPct = Math.round((curPass.ghostOpacity ?? 0.25) * 100);
      const PM = window.AdahPrintMgr;
      return h("div", { className: "ctrl", style: { flexDirection: "column", alignItems: "stretch", gap: 6 } },
        h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 } },
          h("span", { style: { fontWeight: 700, fontSize: 12.5 } }, "Print Pass:"),
          h("div", { className: "btn-group", role: "group", "aria-label": (isA ? "Aadhaar " : "Normal ") + "Print pass mode" },
            h("button", {
              className: "sm " + (!curPass.textOnly ? "p" : ""),
              "aria-pressed": !curPass.textOnly,
              onClick: () => setCurPass(o => ({ ...o, textOnly: false }))
            }, tr("passAll", "Full Print (Pass 1)")),
            h("button", {
              className: "sm " + (curPass.textOnly ? "p" : ""),
              "aria-pressed": !!curPass.textOnly,
              onClick: () => setCurPass(o => ({ ...o, textOnly: true }))
            }, tr("passTextOnly", "Text-Only Reprint (2nd Pass)"))
          )
        ),
        curPass.textOnly && h("div", { className: "studio-panel", style: { padding: "8px 10px" } },
          h("div", { className: "note", style: { fontWeight: 600, color: "var(--accent)" } },
            tr("passHint", "2nd Pass active: Cards/Ref shown as screen ghost guides; Print & PDF output ONLY text overlays.")
          ),
          isA && h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 } },
            h("span", { style: { fontSize: 12, fontWeight: 600 } }, "Layout Boxes:"),
            h("div", { className: "btn-group", role: "group", "aria-label": "Aadhaar 2nd pass box guide mode" },
              h("button", {
                className: "sm " + (curPass.boxGuide !== false ? "p" : ""),
                "aria-pressed": curPass.boxGuide !== false,
                onClick: () => setCurPass(o => ({ ...o, boxGuide: true }))
              }, "With Boxes (" + cnt + ")"),
              h("button", {
                className: "sm " + (curPass.boxGuide === false ? "p" : ""),
                "aria-pressed": curPass.boxGuide === false,
                onClick: () => setCurPass(o => ({ ...o, boxGuide: false }))
              }, "Without Box")
            ),
            curPass.boxGuide !== false && h("div", { className: "btn-group", role: "group", "aria-label": "2nd pass Aadhaar box count" },
              [2, 4, 6, 8].map(numB => h("button", {
                key: numB,
                className: "sm " + (cnt === numB ? "p" : ""),
                "aria-pressed": cnt === numB,
                disabled: sizeLock,
                onClick: () => commitA(d => ({ ...d, n: numB }))
              }, numB === 4 ? "4 Boxes" : String(numB)))
            )
          ),
          isA && curPass.boxGuide !== false && h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 } },
            h("span", { style: { fontSize: 12, fontWeight: 600 } }, "Place Text:"),
            Array.from({ length: Math.min(cnt, 8) }, (_, bIdx) => h("button", {
              key: bIdx,
              className: "sm",
              onClick: () => addTextInSlot(bIdx)
            }, "+ Box " + (bIdx + 1)))
          ),
          h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 } },
            h("span", { style: { fontSize: 12, fontWeight: 600 } }, "Ghost Opacity: " + gPct + "%"),
            h("input", {
              type: "range",
              "aria-label": "Ghost preview opacity",
              min: 0, max: 0.85, step: 0.05,
              value: curPass.ghostOpacity ?? 0.25,
              style: { width: 100 },
              onChange: e => setCurPass(o => ({ ...o, ghostOpacity: parseFloat(e.target.value) || 0 }))
            }),
            h("label", { className: "sm", style: { cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, border: "1px solid var(--line)", padding: "4px 8px", borderRadius: 8 } },
              I.image || null, "Upload Printed Ref",
              h("input", {
                type: "file", accept: "image/*", hidden: true,
                onChange: async e => {
                  const f = e.target.files && e.target.files[0];
                  e.target.value = "";
                  if (!f || !ImgOps.decodeImageFile) return;
                  const res = await ImgOps.decodeImageFile(f);
                  if (res && res.ok) setCurRefImg(res.src);
                }
              })
            ),
            curRefImg && h("button", { className: "sm danger", onClick: () => setCurRefImg("") }, "Clear Ref")
          ),
          h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 } },
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: !!curPass.includeDate, onChange: e => setCurPass(o => ({ ...o, includeDate: e.target.checked })) }),
              "Include Date"
            ),
            h("button", { className: "sm p", onClick: () => addText(null) }, I.edit || null, "+ Add Text"),
            h("span", { className: "note", style: { marginLeft: 4 } }, "Shift (" + r1(curPass.ox) + ", " + r1(curPass.oy) + " mm):"),
            h("div", { className: "nudge-pad" },
              h("button", { "aria-label": "Shift text pass left 0.5mm", onClick: () => setCurPass(o => ({ ...o, ox: r1(Math.max(-10, o.ox - 0.5)) })) }, I.arrowL || "←"),
              h("button", { "aria-label": "Shift text pass up 0.5mm", onClick: () => setCurPass(o => ({ ...o, oy: r1(Math.max(-10, o.oy - 0.5)) })) }, I.arrowU || "↑"),
              h("button", { "aria-label": "Shift text pass down 0.5mm", onClick: () => setCurPass(o => ({ ...o, oy: r1(Math.min(10, o.oy + 0.5)) })) }, I.arrowD || "↓"),
              h("button", { "aria-label": "Shift text pass right 0.5mm", onClick: () => setCurPass(o => ({ ...o, ox: r1(Math.min(10, o.ox + 0.5)) })) }, I.arrowR || "→")
            ),
            (curPass.ox !== 0 || curPass.oy !== 0) && h("button", { className: "sm", onClick: () => setCurPass(o => ({ ...o, ox: 0, oy: 0 })) }, "0,0"),
            h("button", {
              className: "sm " + (showFeedHelp ? "p" : ""),
              onClick: async () => {
                if (!window.AdahPrintMgr && window.AdahPdfLoader && window.AdahPdfLoader.ensureModule) {
                  await window.AdahPdfLoader.ensureModule("./js/print-manager.js");
                  setStudioMods(m => ({ ...m, print: true }));
                }
                setShowFeedHelp(v => !v);
              }
            }, "Paper Reinsertion Guide")
          ),
          showFeedHelp && h("div", { style: { display: "flex", flexDirection: "column", gap: 6, marginTop: 4 } },
            h("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } },
              h("label", { className: "pdf-field" },
                h("span", null, "Printed Side:"),
                h("select", { "aria-label": "Inline tray feed side", value: activeProfile.feedSide, onChange: e => updateActiveProfile({ feedSide: e.target.value }) },
                  h("option", { value: "face-down" }, "Face-Down"),
                  h("option", { value: "face-up" }, "Face-UP")
                )
              ),
              h("label", { className: "pdf-field" },
                h("span", null, "Edge:"),
                h("select", { "aria-label": "Inline tray feed edge", value: activeProfile.feedEdge, onChange: e => updateActiveProfile({ feedEdge: e.target.value }) },
                  h("option", { value: "top-first" }, "Top First"),
                  h("option", { value: "bottom-first" }, "Bottom First")
                )
              ),
              h("button", { className: "sm", onClick: () => ensureAndPrintTestSheet("feed", false) }, I.print || null, "Test Feed Direction")
            ),
            PM && PM.PaperInsertionDiagram && h(PM.PaperInsertionDiagram, {
              feedSide: activeProfile.feedSide,
              feedEdge: activeProfile.feedEdge,
              orient: activeProfile.orient,
              compact: true
            })
          )
        )
      );
    };

    const canNormalOutput = npItems.length > 0 || (passN.textOnly && textsN.length > 0);
    const normalLayoutEl = h(React.Fragment, null,
      h("div", { className: "ctrl" },
        h("div", { style: { width: "100%", fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 2 } }, "A4 Page Layout"),
        h("div", { className: "layout-cards" },
          [1, 2, 4].map(v => h("button", {
            key: v,
            className: "layout-card " + (np.preset === "a4grid" && npPer === v ? "p" : ""),
            "aria-label": v + " per page",
            "aria-pressed": np.preset === "a4grid" && npPer === v,
            onClick: () => npSet({ preset: "a4grid", per: v })
          }, v === 1 ? I.layout1 : v === 2 ? I.layout2 : I.layout4, h("span", null, v + " / page")))
        )
      ),
      h("div", { className: "ctrl" },
        h("div", { style: { width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, fontWeight: 700, color: "var(--muted)" } },
          h("span", null, "Photo Size Presets"),
          selNpDpi > 0 && h("span", {
            className: "studio-badge " + (selNpDpi >= 300 ? "ok" : selNpDpi >= 150 ? "" : "warn"),
            title: "Effective resolution at selected print dimensions"
          }, selNpDpi + " DPI" + (selNpDpi >= 300 ? " · Studio" : selNpDpi < 150 ? " · Low Res" : ""))
        ),
        h("div", { className: "preset-grid" },
          [
            ["passport", "Passport", "35×45 mm"],
            ["visa2x2", "2×2 inch", "51×51 mm"],
            ["stamp", "Stamp", "25×30 mm"],
            ["4x6", "4×6 photo", "102×152 mm"],
            ["5x7", "5×7 photo", "127×178 mm"],
            ["custom", "Custom", Math.round(np.customW) + "×" + Math.round(np.customH)]
          ].map(([id, title, sub]) => h("button", {
            key: id,
            className: "preset-btn " + (np.preset === id ? "p" : ""),
            onClick: () => npSet({ preset: id })
          }, h("span", null, title), h("small", null, sub)))
        ),
        np.preset === "custom" && h("div", { className: "ctrl", style: { width: "100%", borderTop: "none", padding: "4px 0 0" } },
          h("label", { className: "pdf-field" },
            h("span", null, "W mm"),
            h("input", {
              type: "number", min: 15, max: 200, step: 1, value: np.customW,
              onChange: e => {
                const nw = num(parseFloat(e.target.value), 15, 200, 35);
                if (np.lockAspect && np.customW > 0) {
                  const nh = num(Math.round(nw * np.customH / np.customW), 15, 280, np.customH);
                  npSet({ customW: nw, customH: nh });
                } else npSet({ customW: nw });
              }
            })
          ),
          h("label", { className: "pdf-field" },
            h("span", null, "H mm"),
            h("input", {
              type: "number", min: 15, max: 280, step: 1, value: np.customH,
              onChange: e => {
                const nh = num(parseFloat(e.target.value), 15, 280, 45);
                if (np.lockAspect && np.customH > 0) {
                  const nw = num(Math.round(nh * np.customW / np.customH), 15, 200, np.customW);
                  npSet({ customW: nw, customH: nh });
                } else npSet({ customH: nh });
              }
            })
          ),
          h("label", { className: "chk" },
            h("input", { type: "checkbox", checked: !!np.lockAspect, onChange: e => npSet({ lockAspect: e.target.checked }) }),
            "Aspect Lock"
          )
        )
      ),
      h("div", { className: "ctrl" },
        h("div", { className: "btn-group" },
          h("button", { className: "sm " + (np.fit === "fit" ? "p" : ""), "aria-pressed": np.fit === "fit", onClick: () => npSet({ fit: "fit" }) }, "Poori photo"),
          h("button", { className: "sm " + (np.fit === "fill" ? "p" : ""), "aria-pressed": np.fit === "fill", onClick: () => npSet({ fit: "fill" }) }, "Fill")
        ),
        npItems.length > 0 && h("button", { className: "sm", onClick: npFillSheet, title: "Fill page grid with copies of selected photo" }, I.dup || null, "Fill Page (" + npPer + ")"),
        h("label", { className: "pdf-field", style: { flex: "0 1 auto", marginLeft: "auto" } },
          h("span", null, "DPI"),
          h("select", { "aria-label": "Export PDF DPI", value: np.dpi, onChange: e => npSet({ dpi: +e.target.value }) },
            h("option", { value: 150 }, "150 DPI (Draft)"),
            h("option", { value: 254 }, "254 DPI (Standard)"),
            h("option", { value: 300 }, "300 DPI (Studio)")
          )
        )
      ),
      h("div", { className: "ctrl" },
        h("span", { style: { fontWeight: 600 } }, "Margin: " + r1(np.margin) + " mm"),
        h("button", { className: "sm", "aria-label": "Decrease margin", onClick: () => npSet({ margin: Math.max(0, np.margin - 1) }) }, "−"),
        h("input", { "aria-label": "Normal page margin mm", type: "range", min: 0, max: 40, step: 1, value: np.margin, onChange: e => npSet({ margin: +e.target.value }) }),
        h("button", { className: "sm", "aria-label": "Increase margin", onClick: () => npSet({ margin: Math.min(40, np.margin + 1) }) }, "+"),
        h("span", { style: { fontWeight: 600, marginLeft: 4 } }, "Gap: " + r1(np.gap) + " mm"),
        h("input", { "aria-label": "Photo spacing mm", type: "range", min: 0, max: 20, step: 1, value: np.gap, onChange: e => npSet({ gap: +e.target.value }) })
      ),
      h("div", { className: "ctrl" },
        h("span", null, "Bright: " + np.bright),
        h("input", { type: "range", min: -50, max: 50, step: 2, value: np.bright, onChange: e => npSet({ bright: +e.target.value }) }),
        h("span", null, "Contrast: " + np.contrast.toFixed(2)),
        h("input", { type: "range", min: 0.6, max: 1.8, step: 0.05, value: np.contrast, onChange: e => npSet({ contrast: +e.target.value }) })
      ),
      h("div", { className: "ctrl" },
        h("span", null, "Saturation: " + np.sat.toFixed(2)),
        h("input", { type: "range", min: 0, max: 1.8, step: 0.05, value: np.sat, onChange: e => npSet({ sat: +e.target.value }) }),
        h("span", null, "Sharp: " + np.sharp.toFixed(1)),
        h("input", { type: "range", min: 0, max: 2.5, step: 0.1, value: np.sharp, onChange: e => npSet({ sharp: +e.target.value }) })
      ),
      h("div", { className: "ctrl" },
        h("span", null, "BG Fill:"),
        ["#ffffff", "#f1f5f9", "#dbeafe", "#e0f2fe", "#fee2e2"].map(col => h("button", {
          key: col,
          className: "swatch" + (np.bgColor === col ? " on" : ""),
          style: { backgroundColor: col },
          "aria-label": "Background color " + col,
          onClick: () => npSet({ bgColor: col })
        })),
        h("input", { type: "color", value: np.bgColor, "aria-label": "Custom background color", onChange: e => npSet({ bgColor: e.target.value }) }),
        h("select", { "aria-label": "JPEG quality", value: np.quality, onChange: e => npSet({ quality: e.target.value }) },
          h("option", { value: "high" }, "Quality: High"),
          h("option", { value: "standard" }, "Quality: Standard"),
          h("option", { value: "draft" }, "Quality: Compact")
        ),
        npItems.length > 0 && h("button", { className: "sm p", onClick: smartEnhanceNormal }, I.sparkle || null, "Smart Enhance"),
        h("button", { className: "sm", onClick: () => npSet({ bright: 0, contrast: 1, sat: 1, sharp: 0, bgColor: "#ffffff", whiteBgClean: false }) }, "Reset Tone"),
        h("button", { className: "sm " + (sizeLock ? "p" : ""), "aria-pressed": sizeLock, onClick: () => setSizeLock(v => !v) }, sizeLock ? I.lock : I.unlock, "Size Lock"),
        npItems.length > 0 && h("button", {
          className: "sm",
          onClick: () => commitN(d => ({ ...d, npItems: d.npItems.map(it => ({ ...it, dx: 0, dy: 0 })) }))
        }, "Sab center (0,0)")
      )
    );

    const normalThumbsEl = npItems.length > 0 && h("div", { className: "thumbs" }, npItems.map((x, i) => {
      const baseSrc = (np.auto && x.fx) ? x.fx : x.src;
      const hasEnhBaked = !!(enhSig && !bwInkSaver && x.enhSrc && x.enhSig === enhSig && x.enhBase === baseSrc);
      const srcShow = (bwInkSaver && x.bwSrc) ? x.bwSrc : (hasEnhBaked ? x.enhSrc : baseSrc);
      return h("div", { key: x.uid || i, className: "thumb", style: i === selNpIdx ? { borderColor: "var(--accent)" } : undefined },
        h("img", { src: srcShow, alt: "Photo " + (i + 1), onClick: () => { setNpSel(i); setTxSel(-1); setActiveSelKind("normal"); setSecA("card"); }, style: { cursor: "pointer", transform: "rotate(" + (x.rot || 0) + "deg)" } }),
        h("div", null,
          h("button", { "aria-label": "Duplicate photo " + (i + 1), title: "Duplicate", onClick: () => npDup(i) }, I.dup || "+"),
          h("button", { "aria-label": "Rotate photo " + (i + 1), title: "Rotate 90°", onClick: () => npRotate(i) }, I.rotR || "⟳"),
          h("button", { "aria-label": "Remove photo " + (i + 1), title: "Remove", onClick: () => npRemove(i) }, I.close || "✕")
        )
      );
    }));

    const npRenderPages = npPages.length ? npPages : (passN.textOnly ? [[]] : []);
    const normalPagesEl = h("div", { className: "npages" }, npRenderPages.map((pg, pi) =>
      h("div", { key: pi, className: "page-block" },
        npRenderPages.length > 1 && h("div", { className: "page-tag" }, "A4 Page " + (pi + 1) + " / " + npRenderPages.length + " (" + r1(ncw) + "×" + r1(nch) + " mm)"),
        h("div", { className: "nwrap", style: { width: sheetPx * scale, height: sheetHPx * scale } },
          h("div", { className: "nscaler" + (isLandscape ? " landscape" : ""), style: { transform: "scale(" + scale + ")" } },
            h("div", {
              className: "npage" + (isLandscape ? " landscape" : "") + (passN.textOnly ? (" pass-text-only" + (passN.includeDate ? " pass-keep-date" : "")) : ""),
              style: passN.textOnly ? { "--ghost-opacity": String(passN.ghostOpacity ?? 0.25) } : undefined
            },
              passN.textOnly && ghostRefN && h("img", { className: "ghost-ref-img", src: ghostRefN, alt: "" }),
              h("div", {
                className: "safe-zone-guide" + (oobInfo.hasWarnings ? " has-oob" : ""),
                style: {
                  left: safeMargins.left + "mm",
                  top: safeMargins.top + "mm",
                  right: safeMargins.right + "mm",
                  bottom: safeMargins.bottom + "mm"
                }
              }),
              showDate && activeDate.trim() && h("div", { className: "dt" }, "Date: " + activeDate),
              activeNpPageGuides === pi && npGuideEls,
              h("div", {
                className: "nprint-area" + (isLandscape ? " landscape" : "") + (locked ? " locked" : ""),
                style: {
                  width: pageW + "mm",
                  height: pageH + "mm",
                  display: "grid",
                  gridTemplateColumns: "repeat(" + ncols + ", " + ncw + "mm)",
                  gridTemplateRows: "repeat(" + nrows + ", " + nch + "mm)",
                  justifyContent: "center",
                  alignContent: "center",
                  gap: ng + "mm"
                }
              },
                pg.map((x, ci) => {
                  const globalIdx = pi * npPer + ci;
                  const odd = (x.rot || 0) % 180 !== 0;
                  const baseSrc = (np.auto && x.fx) ? x.fx : x.src;
                  const hasEnhBaked = !!(enhSig && !bwInkSaver && x.enhSrc && x.enhSig === enhSig && x.enhBase === baseSrc);
                  const srcShow = (bwInkSaver && x.bwSrc) ? x.bwSrc : (hasEnhBaked ? x.enhSrc : baseSrc);
                  const txX = (x.ox || 0) * 100;
                  const txY = (x.oy || 0) * 100;
                  const dim = getNpBoxDim(x);
                  const isSelNp = selNpIdx === globalIdx && activeSelKind !== "text";
                  const isOobNp = oobIdSet.has("photo-" + globalIdx);
                  return h("div", {
                    key: x.uid || ci,
                    "data-ni": globalIdx,
                    role: "button",
                    tabIndex: 0,
                    "aria-label": "Photo " + (globalIdx + 1) + (isSelNp ? ", selected" : ""),
                    className: "ncell" + (isSelNp ? " sel" : "") + (dragNpI === globalIdx ? " drag" : "") + (cut && !np.borderMm ? " cut" : "") + (x.hidden ? " off" : "") + (isOobNp ? " oob-warn" : ""),
                    onKeyDown: e => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter") { e.preventDefault(); setNpSel(globalIdx); setTxSel(-1); setActiveSelKind("normal"); setEditAuto(false); setEditNormal(globalIdx); }
                      else if (e.key === " ") { e.preventDefault(); setNpSel(globalIdx); setTxSel(-1); setActiveSelKind("normal"); setSecA("card"); }
                    }
                  },
                    h("div", {
                      className: "ncell-box",
                      style: {
                        width: dim.w + "mm",
                        height: dim.h + "mm",
                        transform: "translate(" + (x.dx || 0) + "mm," + (x.dy || 0) + "mm)" + (x.boxRot ? " rotate(" + x.boxRot + "deg)" : "")
                      }
                    },
                      h("div", {
                        className: "clip",
                        style: {
                          backgroundColor: np.bgColor || "#ffffff",
                          border: np.borderMm > 0 ? (np.borderMm + "mm solid " + (np.borderColor || "#cbd5e1")) : undefined
                        }
                      },
                        h("img", {
                          src: srcShow,
                          alt: "Print photo " + (globalIdx + 1),
                          draggable: false,
                          style: {
                            width: (odd ? dim.h : dim.w) + "mm",
                            height: (odd ? dim.w : dim.h) + "mm",
                            objectFit: np.fit === "fill" ? "cover" : "contain",
                            filter: hasEnhBaked ? "none" : npFilterCss,
                            transform: "translate(calc(-50% + " + txX + "%),calc(-50% + " + txY + "%)) rotate(" + (x.rot || 0) + "deg) scale(" + (x.zoom || 1) + ")"
                          }
                        })
                      ),
                      cut && !np.borderMm && h(CutMarks),
                      isSelNp && h(ObjHandles, { kind: "normal", objKey: globalIdx, labelPrefix: "Photo " + (globalIdx + 1) }),
                      h("div", { className: "tools", onClick: e => e.stopPropagation() },
                        h("button", { type: "button", onClick: () => npRotate(globalIdx), title: "Rotate 90°", "aria-label": "Rotate photo " + (globalIdx + 1) + " 90 degrees" }, I.rotR || "⟳"),
                        h("button", { type: "button", onClick: () => { setNpSel(globalIdx); setTxSel(-1); setInlineTxId(-1); setActiveSelKind("normal"); setEditAuto(false); setEditNormal(globalIdx); }, title: "Crop / 4 Kone", "aria-label": "Crop photo " + (globalIdx + 1) }, I.crop || "✂"),
                        h("button", { type: "button", onClick: () => { npReplIdx.current = globalIdx; npRepl.current && npRepl.current.click(); }, title: "Change photo", "aria-label": "Change photo " + (globalIdx + 1) }, I.image || "🖼"),
                        h("button", { type: "button", onClick: () => npRemove(globalIdx), title: "Remove", "aria-label": "Remove photo " + (globalIdx + 1) }, I.close || "✕")
                      )
                    )
                  );
                })
              ),
              showRuler100 && h(Ruler100),
              h(TextLayer, { locked,
                list: textsN.filter(x => Math.min(Math.max(0, npRenderPages.length - 1), x.page || 0) === pi),
                scale,
                selId: activeSelKind === "text" ? txSel : -1,
                inlineTxId,
                passOx: passN.textOnly ? passN.ox : 0,
                passOy: passN.textOnly ? passN.oy : 0,
                oobIds: oobIdSet,
                pageW,
                pageH,
                onSel: id => { setTxSel(id); setActiveSelKind("text"); setSecA("text"); },
                onInlineEdit: setInlineTxId,
                onBeginDrag: pushCurSnap,
                onMove: setTx,
                dragRef: textDragRef,
                pinchRef
              })
            )
          )
        )
      )
    ));

    const toggleSecA = name => setSecA(s => s === name ? "" : name);
    const switchTab = useCallback(next => {
      setToast(null);
      if (next === "aadhaar-cards") {
        setTab("aadhaar");
        setAadhaarMode("cards");
      } else if (next === "normal") {
        setTab("aadhaar");
        setAadhaarMode("normal");
      } else {
        setTab(next);
      }
    }, []);
    const quickImportAadhaar = useCallback(() => {
      switchTab("aadhaar-cards");
      setTimeout(() => multi.current && multi.current.click(), 40);
    }, [switchTab]);
    const quickImportNormal = useCallback(() => {
      switchTab("normal");
      setTimeout(() => npFile.current && npFile.current.click(), 40);
    }, [switchTab]);
    const cycleTheme = () => setTheme(t => t === "auto" ? "light" : t === "light" ? "dark" : "auto");
    const themeIcon = theme === "auto" ? I.autoTheme : theme === "dark" ? I.moon : I.sun;
    const themeText = theme === "auto" ? "Auto" : theme === "dark" ? "Dark" : "Light";

    const commitCalInput = () => {
      const v = num(parseFloat(calDraft), 75, 115, 100);
      setCalMm(v);
      setCalDraft(String(v));
    };

    const getOrCreatePinSalt = () => {
      try {
        const cur = localStorage.getItem("aadhaarPrint.pinSalt");
        if (cur && /^[0-9a-f]{16,64}$/i.test(cur)) return cur;
        let salt = "";
        if (window.crypto && window.crypto.getRandomValues) {
          const b = new Uint8Array(16);
          window.crypto.getRandomValues(b);
          salt = Array.from(b).map(x => x.toString(16).padStart(2, "0")).join("");
        } else {
          salt = "fallback_" + Date.now().toString(16);
        }
        localStorage.setItem("aadhaarPrint.pinSalt", salt);
        return salt;
      } catch (e) { return "adah_pin_salt_v2"; }
    };

    const sha256Hex = async str => {
      const s = String(str || "");
      if (window.crypto && window.crypto.subtle && typeof TextEncoder !== "undefined") {
        const d = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
        return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, "0")).join("");
      }
      let h1 = 2166136261;
      for (let i = 0; i < s.length; i++) { h1 ^= s.charCodeAt(i); h1 = Math.imul(h1, 16777619); }
      return "fnv_" + (h1 >>> 0).toString(16);
    };

    const hashPin = async (raw, legacyMode) => {
      if (legacyMode) {
        return sha256Hex("adah_pin_salt_v2:" + String(raw || ""));
      }
      const salt = getOrCreatePinSalt();
      let acc = salt + ":" + String(raw || "");
      const rounds = (window.crypto && window.crypto.subtle) ? 64 : 1;
      for (let r = 0; r < rounds; r++) acc = await sha256Hex(salt + ":" + acc);
      return "v3:" + acc;
    };

    const applyStudioSettings = rawS => {
      const s = St.sanitizeJsonValue ? St.sanitizeJsonValue(rawS) : rawS;
      if (!s || typeof s !== "object" || Array.isArray(s)) return;
      if (["auto", "light", "dark"].includes(s.theme)) setTheme(s.theme);
      if (typeof s.bw === "number") setBw(num(s.bw, 40, 190, BW0));
      if (typeof s.gx === "number") setGx(num(s.gx, 0, 20, GAP));
      if (typeof s.gy === "number") setGy(num(s.gy, 0, 30, GAP));
      if (typeof s.mx === "number") setMx(num(s.mx, 0, 30, 5));
      if (typeof s.calMm === "number") { const c = num(s.calMm, 75, 115, 100); setCalMm(c); setCalDraft(String(c)); }
      if (typeof s.bwInkSaver === "boolean") setBwInkSaver(s.bwInkSaver);
      if (typeof s.cut === "boolean") setCut(s.cut);
      if (typeof s.showDate === "boolean") setShowDate(s.showDate);
      if (typeof s.dateMode === "string") setDateMode(s.dateMode);
      if (typeof s.customDate === "string") setCustomDate(s.customDate.slice(0, 40));
      if (["cards", "normal"].includes(s.aadhaarMode)) setAadhaarMode(s.aadhaarMode);
      if (["home", "aadhaar", "pdf", "scanner", "print", "projects", "tools"].includes(s.tab)) setTab(s.tab);
      if (s.np && typeof s.np === "object" && !Array.isArray(s.np)) {
        const snp = s.np;
        setNp(o => ({
          ...o,
          fit: snp.fit === "fill" ? "fill" : (snp.fit === "fit" ? "fit" : o.fit),
          per: [1, 2, 4].includes(snp.per) ? snp.per : o.per,
          preset: (ImgOps.PHOTO_PRESETS && ImgOps.PHOTO_PRESETS[snp.preset]) ? snp.preset : o.preset,
          customW: typeof snp.customW === "number" ? num(snp.customW, 15, 200, o.customW) : o.customW,
          customH: typeof snp.customH === "number" ? num(snp.customH, 15, 280, o.customH) : o.customH,
          lockAspect: typeof snp.lockAspect === "boolean" ? snp.lockAspect : o.lockAspect,
          margin: typeof snp.margin === "number" ? num(snp.margin, 0, 40, o.margin) : o.margin,
          gap: typeof snp.gap === "number" ? num(snp.gap, 0, 30, o.gap) : o.gap,
          dpi: [150, 254, 300].includes(snp.dpi) ? snp.dpi : o.dpi,
          bright: typeof snp.bright === "number" ? num(snp.bright, -60, 60, o.bright) : o.bright,
          contrast: typeof snp.contrast === "number" ? num(snp.contrast, 0.5, 2.0, o.contrast) : o.contrast,
          sat: typeof snp.sat === "number" ? num(snp.sat, 0, 2, o.sat) : o.sat,
          sharp: typeof snp.sharp === "number" ? num(snp.sharp, 0, 3, o.sharp) : o.sharp,
          quality: ["high", "standard", "draft"].includes(snp.quality) ? snp.quality : o.quality,
          borderMm: typeof snp.borderMm === "number" ? num(snp.borderMm, 0, 3, o.borderMm) : o.borderMm,
          borderColor: /^#[0-9a-f]{3,8}$/i.test(String(snp.borderColor || "")) ? snp.borderColor : o.borderColor,
          bgColor: /^#[0-9a-f]{3,8}$/i.test(String(snp.bgColor || "")) ? snp.bgColor : o.bgColor,
          whiteBgClean: typeof snp.whiteBgClean === "boolean" ? snp.whiteBgClean : o.whiteBgClean,
          auto: typeof snp.auto === "boolean" ? snp.auto : o.auto
        }));
      }
      const normTx = (arr, maxP) => arr.slice(0, 60).filter(t => t && typeof t === "object" && typeof t.t === "string").map((t, idx) => ({
        id: (typeof t.id === "number" && isFinite(t.id)) ? t.id : (9000 + idx),
        tab: t.tab === "n" ? "n" : "a",
        page: Math.round(num(t.page, 0, maxP || 40, 0)),
        t: t.t.slice(0, 500),
        x: num(t.x, -50, 220, 20),
        y: num(t.y, -50, 310, 20),
        sz: num(t.sz, 6, 72, 14),
        b: !!t.b,
        font: ["sans", "serif", "mono", "display"].includes(t.font) ? t.font : "sans",
        color: /^#[0-9a-f]{3,8}$/i.test(String(t.color || "")) ? t.color : "#000000"
      }));
      commitA(d => ({
        ...d,
        n: typeof s.n === "number" ? Math.round(num(s.n, 1, MAXN, 4)) : d.n,
        texts: Array.isArray(s.textsA) ? normTx(s.textsA, 40) : d.texts
      }));
      if (Array.isArray(s.textsN)) commitN(d => ({ ...d, texts: normTx(s.textsN, 40) }));
      showToast("Studio configuration applied ✓", false);
    };

    const wipeAllSessionData = async () => {
      setHistA(St.createHistory({ items: St.blankItems(), show: St.blankShow(), n: 4, dw: St.blankDw(), texts: [] }));
      setHistN(St.createHistory({ npItems: [], texts: [] }));
      setRecoverPrompt(null);
      setInlineOcr(null);
      if (window.AdahScanner && typeof window.AdahScanner.terminateOfflineOcrWorker === "function") {
        try { await window.AdahScanner.terminateOfflineOcrWorker(); } catch (e) {}
      }
      try {
        localStorage.removeItem("aadhaarPrint.dirtySession");
        localStorage.removeItem("aadhaarPrint.autosaveDraft");
      } catch (e) {}
      showToast("Active session photos, undo stacks & temp drafts wiped ✓", false);
    };

    const clearTempSwCache = async () => {
      showToast("Offline files dobara download ho rahi hain...", false);
      let ok = false;
      try { ok = await repairOfflineCache(); } catch (e) {}
      showToast(ok ? "Offline cache refresh ho gaya ✓" : "Refresh nahi hua, internet check karein. Purana offline cache safe hai.", !ok);
    };

    const enqueueActivePrintJob = async sourceModule => {
      try {
        if (!window.AdahPrintMgr && window.AdahPdfLoader && window.AdahPdfLoader.ensureModule) {
          await window.AdahPdfLoader.ensureModule("./js/print-manager.js");
          setStudioMods(m => ({ ...m, print: true }));
        }
        if (window.AdahPrintMgr && window.AdahPrintMgr.enqueuePrintJob) {
          const isNormalJob = sourceModule === "normal" || (sourceModule === "aadhaar" && isNormalSub);
          const job = window.AdahPrintMgr.enqueuePrintJob({
            source: !isNormalJob ? ("Aadhaar (" + filledCards + " cards)") : ("Photo Print (" + npItems.length + " photos)"),
            module: isNormalJob ? "normal" : "aadhaar",
            paper: "a4",
            color: bwInkSaver ? "grayscale" : "color",
            note: (!isNormalJob ? passA.textOnly : passN.textOnly) ? "Text-Only 2nd Pass Reprint" : "Ready for browser print dialog",
            pagesCount: !isNormalJob ? numPages : Math.max(1, npRenderPages.length)
          });
          showToast("Queued " + job.id + " in Print Manager ✓", false);
        }
      } catch (e) {}
    };

    const currentStudioSnapshot = {
      tab,
      aadhaarMode,
      summary: cnt + " Aadhaar slots · " + npItems.length + " photos · " + calMm + "mm cal",
      settings: { theme, n, bw, gx, gy, mx, calMm, bwInkSaver, cut, np, textsA, textsN }
    };

    const ver = h("div", { className: "ver" },
      (buildSig ? "V2 Build #" + buildSig : "V2 Offline Ready") + " · ",
      h("button", { className: "sm", onClick: () => checkUpdate(true) }, I.refresh || null, "Update check"),
      chk ? h("span", { role: "status" }, " " + chk) : null
    );

    const totalHistSteps = histA.past.length + histA.future.length + histN.past.length + histN.future.length;
    const filledCards = items.filter(Boolean).length;
    const dashPane = h(HomeDashboard, {
      active: tab === "home",
      lang,
      tr,
      filledCards,
      cnt,
      npCount: npItems.length,
      textCount: textsA.length + textsN.length,
      totalHistSteps,
      pdfReady,
      onImportAadhaar: quickImportAadhaar,
      onImportNormal: quickImportNormal,
      onOpenTab: switchTab,
      onClearHist: clearPrivacyHistory
    });

    return h(React.Fragment, null,
      upd && h("div", { className: "upd", role: "alert" }, "Naya update aaya hai!", h("button", { onClick: doUpdate }, "Update karo")),
      recoverPrompt && h("div", { className: "busy-bar", role: "status", style: { justifyContent: "space-between", flexWrap: "wrap", gap: 8 } },
        h("span", null, "Previous session settings draft detected (" + new Date(recoverPrompt.ts || Date.now()).toLocaleTimeString() + "). Restore layout & text?"),
        h("div", { className: "btns" },
          h("button", { className: "sm p", onClick: () => { applyStudioSettings(recoverPrompt); setRecoverPrompt(null); try { localStorage.removeItem("aadhaarPrint.dirtySession"); } catch (e) {} } }, "Restore Draft"),
          h("button", { className: "sm", onClick: () => { setRecoverPrompt(null); try { localStorage.removeItem("aadhaarPrint.dirtySession"); } catch (e) {} } }, "Dismiss")
        )
      ),
      errBanner && h("div", { className: "alert-bar", role: "alert" },
        h("span", null, I.warn || "!", " ", errBanner),
        h("button", { className: "sm", onClick: () => setErrBanner("") }, "OK")
      ),
      busyMsg && h("div", { className: "busy-bar", role: "status" }, busyMsg),

      h("div", { className: "top-nav" },
        h("div", { className: "tabs", role: "tablist", "aria-label": "Print mode" },
          h("div", { className: "brand-mark" },
            I.logo || null,
            h("span", null, "Print Pro"),
            h("span", { className: "brand-badge" }, "Local")
          ),
          h("div", { className: "tabs-seg" },
            h("button", { role: "tab", "aria-selected": tab === "home", className: tab === "home" ? "p" : "", onClick: () => switchTab("home") }, I.home || null, tr("navHome", "Home")),
            h("button", { role: "tab", "aria-selected": tab === "aadhaar", className: tab === "aadhaar" ? "p" : "", onClick: () => switchTab("aadhaar") }, I.card || null, tr("navAadhaar", "Aadhaar cards")),
            h("button", { role: "tab", "aria-selected": tab === "pdf", className: tab === "pdf" ? "p" : "", onClick: () => switchTab("pdf") }, I.pdf || null, tr("navPdf", "PDF Editor")),
            h("button", { role: "tab", "aria-selected": tab === "scanner", className: tab === "scanner" ? "p" : "", onClick: () => switchTab("scanner") }, I.scan || null, tr("navScanner", "Scanner")),
            h("button", { role: "tab", "aria-selected": tab === "print", className: tab === "print" ? "p" : "", onClick: () => switchTab("print") }, I.print || null, tr("navPrint", "Print Mgr")),
            h("button", { role: "tab", "aria-selected": tab === "projects", className: tab === "projects" ? "p" : "", onClick: () => switchTab("projects") }, I.folder || null, tr("navProjects", "Projects")),
            h("button", { role: "tab", "aria-selected": tab === "tools", className: tab === "tools" ? "p" : "", onClick: () => switchTab("tools") }, I.layers || null, tr("navTools", "Studio Hub"))
          ),
          h("div", { className: "top-nav-right" },
            h("button", { className: "sm", onClick: toggleLang, "aria-label": "Toggle English Hindi language", title: "Language: " + (lang === "hi" ? "हिन्दी" : "English") }, lang === "hi" ? "EN" : "हि"),
            h("button", { className: "privacy-pill", onClick: () => setPrivacyOpen(true), title: "Privacy Status, Storage & PIN Lock" }, I.shield || null, h("span", { className: "hide-sm" }, tr("offlinePill", "Offline"))),
            pinHash && h("button", { className: "sm", "aria-label": "Lock studio with PIN", title: "Lock App", onClick: () => { setPinInput(""); setPinErr(""); setAppLocked(true); } }, I.lock || "🔒"),
            h("button", { className: "theme-btn sm", "aria-label": "Switch color theme, current: " + theme, title: "Theme: " + theme, onClick: cycleTheme }, themeIcon || null, themeText)
          )
        )
      ),
      dashPane,

      h("div", { className: "pane" + (tab === "aadhaar" ? "" : " pane-off") },
        h("div", { className: "bar" },
          h("div", { className: "bar-title" },
            h("h1", null, isNormalSub ? "Photo / Normal Print Studio" : "Aadhaar A4 Print Pro"),
            h("small", null, isNormalSub
              ? ((npItems.length ? npItems.length + " photos · " + npRenderPages.length + " A4 " + (npRenderPages.length > 1 ? "pages" : "page") + " (" + npPer + "/pg · " + np.dpi + " DPI)" : "Passport, Stamp, 4×6 & Full-page studio") + (passN.textOnly ? " · 2nd Pass Text-Only" : ""))
              : (cnt + " cards · " + numPages + " A4 " + (numPages > 1 ? "pages" : "page") + " · Offline local" + (passA.textOnly ? " · 2nd Pass Text-Only" : ""))
            )
          ),
          h("div", { className: "btns" },
            h("input", {
              type: "file", accept: "image/*", multiple: true, hidden: true, ref: multi,
              "aria-label": "Select Aadhaar card photos",
              onChange: e => { const fs = Array.from(e.target.files); e.target.value = ""; addFiles(0, fs, true); }
            }),
            h("input", {
              type: "file", accept: "image/*", multiple: true, hidden: true, ref: npFile,
              "aria-label": "Select Normal print photos",
              onChange: e => { npAdd(e.target.files); e.target.value = ""; }
            }),
            h("input", {
              type: "file", accept: "image/*", capture: "environment", hidden: true, ref: npCam,
              "aria-label": "Capture Normal print photo",
              onChange: e => { npAdd(e.target.files); e.target.value = ""; }
            }),
            h("input", {
              type: "file", accept: "image/*", hidden: true, ref: npRepl,
              "aria-label": "Replace selected Normal print photo",
              onChange: e => {
                const targetIdx = npReplIdx.current;
                npReplIdx.current = -1;
                if (e.target.files && e.target.files.length) npAdd(e.target.files, targetIdx);
                e.target.value = "";
              }
            }),
            !isNormalSub
              ? h("button", { className: hasAny ? "" : "p", onClick: () => multi.current && multi.current.click() }, I.image || null, "Select photos")
              : h(React.Fragment, null,
                  h("button", { className: npItems.length ? "" : "p", onClick: () => npFile.current && npFile.current.click() }, I.image || null, "Photos"),
                  h("button", { "aria-label": "Capture photo from camera", onClick: () => npCam.current && npCam.current.click() }, I.camera || "📷")
                ),
            h("button", { onClick: undo, disabled: !curHist.past.length, "aria-label": "Undo", title: "Undo (Ctrl+Z)" }, I.undo || null, "Undo"),
            h("button", { onClick: redo, disabled: !curHist.future.length, "aria-label": "Redo", title: "Redo (Ctrl+Y)" }, I.redo || "↪"),
            h("button", { onClick: triggerPdfWithSafety, disabled: pdfBusy || (isNormalSub && !canNormalOutput) }, I.pdf || null, pdfBusy ? "PDF..." : "PDF Save"),
            h("button", { className: "p", onClick: triggerPrintWithSafety, disabled: isNormalSub && !canNormalOutput }, I.print || null, "Print"),
            h("button", { className: "danger", onClick: () => isNormalSub ? npClear() : clearAll(), disabled: isNormalSub ? !npItems.length : !hasAny }, "Reset")
          )
        ),

        h("div", { className: "workspace-grid" },
          h("div", { className: "controls-panel" },
            h("div", { className: "ctrl", style: { paddingTop: 2, borderTop: "none" } },
              h("span", { style: { fontWeight: 700, fontSize: 12.5 } }, "Studio Mode:"),
              h("div", { className: "btn-group", role: "tablist", "aria-label": "Aadhaar Studio print mode", style: { flex: 1 } },
                h("button", {
                  role: "tab",
                  "aria-selected": !isNormalSub,
                  className: "sm " + (!isNormalSub ? "p" : ""),
                  style: { flex: 1 },
                  onClick: () => setAadhaarMode("cards")
                }, I.card || null, "ID Cards (85.6mm)"),
                h("button", {
                  role: "tab",
                  "aria-selected": isNormalSub,
                  className: "sm " + (isNormalSub ? "p" : ""),
                  style: { flex: 1 },
                  onClick: () => setAadhaarMode("normal")
                }, I.image || null, "Normal print")
              )
            ),
            h("div", { className: "sec-nav", role: "tablist", "aria-label": "Studio tool sections" },
              h("button", { role: "tab", "aria-selected": secA === "print", className: "sec-pill" + (secA === "print" ? " on" : ""), onClick: () => toggleSecA("print") }, I.gear || null, "Print & Check"),
              h("button", { role: "tab", "aria-selected": secA === "layout", className: "sec-pill" + (secA === "layout" ? " on" : ""), onClick: () => toggleSecA("layout") }, I.pages || null, isNormalSub ? "Layout & Size (" + npItems.length + ")" : "Pages & Size (" + cnt + ")"),
              h("button", { role: "tab", "aria-selected": secA === "card", className: "sec-pill" + (secA === "card" ? " on" : ""), onClick: () => toggleSecA("card") },
                I.card || null, isNormalSub ? (selNpItem ? "Photo " + (selNpIdx + 1) + " Tools" : "Selected Photo") : (sel >= 0 && sel < cnt ? "Card " + (sel + 1) + " Tools" : "Selected Card")
              ),
              h("button", { role: "tab", "aria-selected": secA === "text", className: "sec-pill" + (secA === "text" ? " on" : ""), onClick: () => toggleSecA("text") }, I.edit || null, "Text & Stamps")
            ),

        secA === "print" && h("div", { key: "sec-print", className: "sec-body" },
          renderPassControls(isNormalSub ? "normal" : "aadhaar"),
          h("div", { className: "ctrl" },
            !isNormalSub
              ? h("label", { className: "chk" }, h("input", { type: "checkbox", checked: autoOn, onChange: e => setAutoOn(e.target.checked) }), I.bolt || null, "Auto crop + 180° + order")
              : h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!np.auto, onChange: e => npSet({ auto: e.target.checked }) }), I.bolt || null, "Auto crop"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: bwInkSaver, onChange: e => setBwInkSaver(e.target.checked) }), I.print || null, "B&W Ink-saver"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: cut, onChange: e => setCut(e.target.checked) }), "Cut lines"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: showDate, onChange: e => setShowDate(e.target.checked) }), "Date"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: showRuler100, onChange: e => setShowRuler100(e.target.checked) }), I.ruler || null, "100 mm line"),
            !isNormalSub
              ? h("label", { className: "chk" }, h("input", { type: "checkbox", checked: maskIdPreview, onChange: e => setMaskIdPreview(e.target.checked) }), I.shield || null, "Mask ID Preview")
              : h(React.Fragment, null,
                  h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!np.borderMm, onChange: e => npSet({ borderMm: e.target.checked ? 0.35 : 0 }) }), "Border"),
                  h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!np.whiteBgClean, onChange: e => npSet({ whiteBgClean: e.target.checked }) }), "White BG")
                )
          ),
          h("div", { className: "ctrl" },
            h("button", { className: "sm " + (locked ? "p" : ""), "aria-pressed": locked, onClick: () => setLocked(l => !l) }, locked ? I.lock : I.unlock, locked ? "Drag Locked" : "Drag Lock"),
            !isNormalSub && hasAny && h("button", { className: "sm", onClick: batchCleanAadhaar }, I.bolt || null, "Batch Clean All"),
            !isNormalSub && hasAny && h("button", { className: "sm", onClick: pairAllFrontBack }, I.swap || null, "Pair Front/Back"),
            isNormalSub && npItems.length > 0 && h("button", { className: "sm", onClick: npBatchCleanAll }, I.bolt || null, "Batch Clean All"),
            isNormalSub && npItems.length > 0 && h("button", { className: "sm", onClick: npFillSheet, title: "Fill page grid with copies of selected photo" }, I.dup || null, "Fill Page (" + npPer + ")"),
            ((!isNormalSub && hasAny) || (isNormalSub && npItems.length > 0)) && h("button", { className: "sm", onClick: () => enqueueActivePrintJob(isNormalSub ? "normal" : "aadhaar") }, I.plus || "+", " Queue Print"),
            totalHistSteps > 0 && h("button", { className: "sm danger", onClick: clearPrivacyHistory, title: "Shared shop privacy: clear Undo photo history" }, I.trash || null, "Clear Undo")
          ),
          showDate && h("div", { className: "ctrl" },
            h("span", null, "Date:"),
            h("button", { className: "sm " + (dateMode === "auto" ? "p" : ""), "aria-pressed": dateMode === "auto", onClick: () => setDateMode("auto") }, "Auto (" + today + ")"),
            h("button", { className: "sm " + (dateMode === "custom" ? "p" : ""), "aria-pressed": dateMode === "custom", onClick: () => { setDateMode("custom"); if (!customDate) setCustomDate(today); } }, "Custom"),
            dateMode === "custom" && h(React.Fragment, null,
              h("input", {
                type: "date",
                "aria-label": "Pick custom date",
                value: toIsoDate(customDate),
                style: { flex: "1 1 130px", minWidth: 0 },
                onChange: e => { const dmy = fromIsoDate(e.target.value); if (dmy) setCustomDate(dmy); }
              }),
              h("input", {
                type: "text",
                "aria-label": "Custom date text",
                maxLength: 32,
                value: customDate,
                placeholder: today,
                style: { flex: "1 1 115px", minWidth: 0 },
                onChange: e => setCustomDate(e.target.value)
              })
            )
          ),
          h("div", { className: "ctrl" },
            h("label", { htmlFor: "cal-mm-inp", style: { flex: "1 1 100%" } }, "Print scale check (100 mm line kitni aayi?):"),
            h("div", { className: "cal-stepper" },
              h("button", { className: "sm", "aria-label": "Decrease measured mm", onClick: () => { const v = r1(Math.max(75, calMm - 0.5)); setCalMm(v); setCalDraft(String(v)); updateActiveProfile({ calMm: v }); } }, "−"),
              h("input", {
                id: "cal-mm-inp",
                type: "number", min: 75, max: 115, step: 0.5,
                value: calDraft,
                style: { width: 72 },
                onChange: e => {
                  setCalDraft(e.target.value);
                  const parsed = parseFloat(e.target.value);
                  if (isFinite(parsed) && parsed >= 75 && parsed <= 115) {
                    setCalMm(parsed);
                    updateActiveProfile({ calMm: parsed });
                  }
                },
                onBlur: commitCalInput,
                onKeyDown: e => { if (e.key === "Enter") commitCalInput(); }
              }),
              h("span", null, "mm"),
              h("button", { className: "sm", "aria-label": "Increase measured mm", onClick: () => { const v = r1(Math.min(115, calMm + 0.5)); setCalMm(v); setCalDraft(String(v)); updateActiveProfile({ calMm: v }); } }, "+")
            ),
            calMm !== 100 && h("button", { className: "sm", onClick: () => { setCalMm(100); setCalDraft("100"); updateActiveProfile({ calMm: 100 }); } }, "100 mm reset"),
            h("span", { className: "note" }, calMm !== 100 ? "Print scale: " + Math.round(10000 / calMm) + "% · " : "", "Best: ", h("strong", { style: { display: "inline-flex", alignItems: "center", gap: 3 } }, I.pdf || null, "PDF Save"), " use karein!")
          ),
          h("div", { className: "ctrl", style: { flexDirection: "column", alignItems: "stretch", gap: 6 } },
            h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 } },
              h("label", { className: "pdf-field" },
                h("span", null, "Printer:"),
                h("select", { "aria-label": "Quick Printer Profile", value: activeProfile.id, onChange: e => selectActiveProfileById(e.target.value) },
                  printerState.profiles.map(p => h("option", { key: p.id, value: p.id }, p.name))
                )
              ),
              h("div", { className: "btn-group", role: "group", "aria-label": "A4 Orientation" },
                h("button", { className: "sm " + (!isLandscape ? "p" : ""), "aria-pressed": !isLandscape, onClick: () => updateActiveProfile({ orient: "portrait" }) }, "Portrait"),
                h("button", { className: "sm " + (isLandscape ? "p" : ""), "aria-pressed": isLandscape, onClick: () => updateActiveProfile({ orient: "landscape" }) }, "Landscape")
              )
            ),
            h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 } },
              h("label", { className: "pdf-field" },
                h("span", null, "Shift X:"),
                h("input", {
                  type: "number", "aria-label": "Quick Offset X mm", min: -30, max: 30, step: 0.5, style: { width: 58 },
                  value: activeProfile.offsetXMm,
                  onChange: e => updateActiveProfile({ offsetXMm: num(parseFloat(e.target.value), -30, 30, 0) })
                })
              ),
              h("label", { className: "pdf-field" },
                h("span", null, "Shift Y:"),
                h("input", {
                  type: "number", "aria-label": "Quick Offset Y mm", min: -30, max: 30, step: 0.5, style: { width: 58 },
                  value: activeProfile.offsetYMm,
                  onChange: e => updateActiveProfile({ offsetYMm: num(parseFloat(e.target.value), -30, 30, 0) })
                })
              ),
              h("label", { className: "pdf-field", title: "ON = printer margin se bahar jaane par warning. OFF = card jitna chaho bada/zoom karo" },
                h("input", { type: "checkbox", "aria-label": "Safe area check", checked: safeCheck, onChange: e => toggleSafeCheck(e.target.checked) }),
                h("span", null, "Safe check")
              ),
              h("label", { className: "pdf-field" },
                h("span", null, "Safe mm:"),
                h("input", {
                  type: "number", "aria-label": "Quick Uniform Safe Margin mm", min: 0, max: 40, step: 0.5, style: { width: 54 },
                  value: safeMargins.left,
                  onChange: e => { const m = num(parseFloat(e.target.value), 0, 40, 5); updateActiveProfile({ safeMargins: { top: m, right: m, bottom: m, left: m } }); }
                })
              ),
              h("button", { className: "sm", onClick: () => ensureAndPrintTestSheet("calibration", false) }, I.ruler || null, "Test Sheet"),
              h("button", { className: "sm", onClick: () => ensureAndPrintTestSheet("calibration", true) }, I.pdf || null, "Test PDF")
            )
          ),
          (!isNormalSub || npItems.length > 0) && h("div", { className: "ctrl" },
            h("span", null, "Print mein rakhein:"),
            !isNormalSub
              ? Array.from({ length: cnt }, (_, i) => h("label", { key: i, className: "chk" },
                  h("input", {
                    type: "checkbox",
                    checked: show[i],
                    onChange: e => {
                      const v = e.target.checked;
                      commitA(d => ({ ...d, show: d.show.map((x, j) => j === i ? v : x) }));
                    }
                  }),
                  String(i + 1)
                ))
              : npItems.map((it, i) => h("label", { key: it.uid || i, className: "chk" },
                  h("input", {
                    type: "checkbox",
                    checked: !it.hidden,
                    onChange: e => npCommitItem(i, { hidden: !e.target.checked })
                  }),
                  String(i + 1)
                ))
          )
        ),

        secA === "layout" && h("div", { key: isNormalSub ? "sec-layout-n" : "sec-layout", className: "sec-body" },
          isNormalSub ? normalLayoutEl : h(React.Fragment, null,
          h("div", { className: "ctrl" },
            h("span", { style: { flex: "1 1 100%" } }, "Cards / Sheet Presets (85.6 × 54 mm):"),
            h("div", { className: "preset-grid" },
              [2, 4, 6, 8].map(numC => h("button", {
                key: numC,
                className: "preset-btn " + (cnt === numC && Math.abs(bw - BW0) < 0.2 ? "p" : ""),
                disabled: sizeLock,
                onClick: () => applyAadhaarSheetPreset(numC)
              }, h("span", null, numC + " Cards"), h("small", null, (numC / 2) + (numC === 2 ? " pair" : " pairs"))))
            )
          ),
          h("div", { className: "ctrl" },
            h("span", null, "Kitne box:"),
            h("div", { className: "cal-stepper" },
              h("button", { className: "sm", "aria-label": "Decrease box count", onClick: () => commitA(d => cnt > 1 ? { ...d, n: cnt - 1 } : d), disabled: cnt <= 1 || sizeLock }, "−"),
              h("b", null, cnt),
              h("button", { className: "sm", "aria-label": "Increase box count", onClick: () => commitA(d => cnt < MAXN ? { ...d, n: cnt + 1 } : d), disabled: cnt >= MAXN || sizeLock }, "+")
            ),
            h("button", { className: "sm", onClick: () => commitA(d => cnt < MAXN ? { ...d, n: Math.min(MAXN, cnt + perPage) } : d), disabled: cnt >= MAXN || sizeLock }, "+1 Page (" + perPage + ")"),
            h("button", { className: "sm", onClick: () => commitA(d => { const target = Math.min(MAXN, Math.max(perPage, Math.ceil(cnt / perPage) * perPage)); return target === d.n ? d : { ...d, n: target }; }), disabled: sizeLock || cnt >= MAXN }, "Page bharo"),
            h("span", { className: "note" }, "(" + perPage + "/page, max " + MAXN + " boxes)")
          ),
          h("div", { className: "ctrl" },
            h("span", null, "Card size:"),
            h("button", { className: "sm", "aria-label": "Decrease card width", onClick: () => bumpBw(-0.5), disabled: sizeLock }, "−"),
            h("input", { "aria-label": "Card width in mm", type: "range", min: 40, max: 190, step: 0.5, value: bw, disabled: sizeLock, onChange: e => setBw(+e.target.value) }),
            h("button", { className: "sm", "aria-label": "Increase card width", onClick: () => bumpBw(0.5), disabled: sizeLock }, "+"),
            h("span", { style: { fontWeight: 600 } }, r1(bw) + " × " + r1(bh) + " mm"),
            h("button", { className: "sm", onClick: () => setBw(BW0), disabled: sizeLock }, "Asli (85.6)"),
            h("button", { className: "sm " + (sizeLock ? "p" : ""), "aria-pressed": sizeLock, onClick: () => setSizeLock(v => !v) }, sizeLock ? I.lock : I.unlock, "Size Lock")
          ),
          h("div", { className: "ctrl" },
            h("div", { className: "ctrl-row-full" },
              h("span", null, "Gap L-R: " + r1(gx) + " mm"),
              h("input", { "aria-label": "Horizontal gap mm", type: "range", min: 0, max: 20, step: 0.5, value: gx, disabled: sizeLock, onChange: e => setGx(+e.target.value) })
            ),
            h("div", { className: "ctrl-row-full" },
              h("span", null, "Gap U-D: " + r1(gy) + " mm"),
              h("input", { "aria-label": "Vertical gap mm", type: "range", min: 0, max: 30, step: 0.5, value: gy, disabled: sizeLock, onChange: e => setGy(+e.target.value) })
            ),
            h("div", { className: "ctrl-row-full" },
              h("span", null, "Margin: " + r1(mx) + " mm"),
              h("input", { "aria-label": "Side margin mm", type: "range", min: 0, max: 30, step: 0.5, value: mx, disabled: sizeLock, onChange: e => setMx(+e.target.value) })
            )
          ),
          h("div", { className: "ctrl" },
            h("button", { className: "sm", disabled: sizeLock, onClick: () => { setGx(GAP); setGy(GAP); setMx(5); } }, "Default gap"),
            h("button", { className: "sm", onClick: () => commitA(d => ({ ...d, items: d.items.map(x => x ? { ...x, dx: 0, dy: 0 } : x) })) }, "Sab cards center (0,0)"),
            h("button", { className: "sm danger", onClick: () => { if (window.confirm("Saari settings default par aa jayengi. Theek hai?")) resetSettings(); } }, "Saari settings default")
          )
          )
        ),

        secA === "card" && h("div", { key: isNormalSub ? "sec-card-n" : "sec-card", className: "sec-body" },
          isNormalSub ? (
            selNpItem ? (() => {
              const npDim = getNpBoxDim(selNpItem);
              const npSized = (selNpItem.boxScale && selNpItem.boxScale !== 1) || selNpItem.dw || selNpItem.dh;
              return h(React.Fragment, null,
                h("div", { className: "ctrl" },
                  h("b", { style: { minWidth: "auto" } }, "Photo #" + (selNpIdx + 1) + ":"),
                  h("div", { className: "nudge-pad" },
                    h("button", { "aria-label": "Nudge photo 0.5 mm Left", title: "0.5 mm Left", onClick: () => nudgeNormal(selNpIdx, -0.5, 0) }, I.arrowL || "←"),
                    h("button", { "aria-label": "Nudge photo 0.5 mm Up", title: "0.5 mm Up", onClick: () => nudgeNormal(selNpIdx, 0, -0.5) }, I.arrowU || "↑"),
                    h("button", { "aria-label": "Nudge photo 0.5 mm Down", title: "0.5 mm Down", onClick: () => nudgeNormal(selNpIdx, 0, 0.5) }, I.arrowD || "↓"),
                    h("button", { "aria-label": "Nudge photo 0.5 mm Right", title: "0.5 mm Right", onClick: () => nudgeNormal(selNpIdx, 0.5, 0) }, I.arrowR || "→")
                  ),
                  h("span", { className: "note" }, "0.5 mm (" + r1(selNpItem.dx || 0) + ", " + r1(selNpItem.dy || 0) + ")"),
                  (selNpItem.dx || selNpItem.dy) ? h("button", { className: "sm", onClick: () => npCommitItem(selNpIdx, { dx: 0, dy: 0 }) }, "Center") : null,
                  npItems.length > 1 && h("button", { className: "sm", onClick: () => npSwapAdjacent(selNpIdx) }, I.swap || null, "Swap ↔")
                ),
                h("div", { className: "ctrl" },
                  h("button", { className: "sm p", onClick: () => smartAutoCutNormal(selNpIdx) }, I.bolt || null, "Smart Auto Cut"),
                  h("button", { className: "sm", onClick: () => { setEditAuto(false); setEditNormal(selNpIdx); } }, I.crop || null, "Crop / 4 Kone"),
                  h("button", { className: "sm", onClick: () => { setEditAuto(true); setEditNormal(selNpIdx); } }, I.sparkle || null, "Saaf karo"),
                  h("button", { className: "sm", onClick: smartEnhanceNormal }, I.sparkle || null, "Smart Enhance"),
                  (selNpItem.orig && (selNpItem.src !== selNpItem.orig || selNpItem.fx || selNpItem.enhSrc || selNpItem.p || selNpItem.rot)) && h("button", {
                    className: "sm",
                    onClick: () => revertOriginalNormal(selNpIdx)
                  }, I.undo || null, "Revert Original"),
                  h("button", { className: "sm", onClick: () => npRotate(selNpIdx) }, I.rotR || null, "90°"),
                  h("button", { className: "sm", onClick: () => commitN(d => ({ ...d, npItems: d.npItems.map((x, j) => j === selNpIdx ? { ...x, rot: ((x.rot || 0) + 180) % 360 } : x) })) }, I.flip180 || null, "180°"),
                  h("button", { className: "sm", onClick: () => npDup(selNpIdx) }, I.dup || "+", "Duplicate"),
                  h("button", { className: "sm", disabled: inlineOcrBusy, onClick: () => runInlineStudioOcr("n", (bwInkSaver && selNpItem.bwSrc) ? selNpItem.bwSrc : (!bwInkSaver && selNpItem.enhSrc) ? selNpItem.enhSrc : (np.auto && selNpItem.fx) ? selNpItem.fx : selNpItem.src, selNpItem.rot || 0, false) }, I.scan || null, inlineOcrBusy ? "OCR Running..." : "OCR Extract Text"),
                  h("button", { className: "sm danger", onClick: () => npRemove(selNpIdx) }, I.close || null, "Remove")
                ),
                h("div", { className: "ctrl" },
                  h("div", { className: "cal-stepper" },
                    h("span", null, "W:"),
                    h("button", { className: "sm", "aria-label": "Decrease selected photo width", disabled: sizeLock, onClick: () => npBumpSize(selNpIdx, -1, 0) }, "−"),
                    h("span", { style: { fontWeight: 600 } }, npDim.w + " mm"),
                    h("button", { className: "sm", "aria-label": "Increase selected photo width", disabled: sizeLock, onClick: () => npBumpSize(selNpIdx, 1, 0) }, "+")
                  ),
                  !npDim.lockedAspect ? h("div", { className: "cal-stepper" },
                    h("span", null, "H:"),
                    h("button", { className: "sm", "aria-label": "Decrease selected photo height", disabled: sizeLock, onClick: () => npBumpSize(selNpIdx, 0, -1) }, "−"),
                    h("span", { style: { fontWeight: 600 } }, npDim.h + " mm"),
                    h("button", { className: "sm", "aria-label": "Increase selected photo height", disabled: sizeLock, onClick: () => npBumpSize(selNpIdx, 0, 1) }, "+")
                  ) : h("span", { className: "note" }, "× " + npDim.h + " mm"),
                  h("label", { className: "chk" },
                    h("input", {
                      type: "checkbox",
                      checked: npDim.lockedAspect,
                      onChange: e => {
                        const lockedNext = e.target.checked;
                        if (lockedNext) {
                          npCommitItem(selNpIdx, { aspectLock: true, dh: 0 });
                        } else {
                          const sc = (selNpItem.boxScale && selNpItem.boxScale > 0) ? selNpItem.boxScale : 1;
                          npCommitItem(selNpIdx, { aspectLock: false, dh: r1(npDim.h - nch * sc) });
                        }
                      }
                    }),
                    "Aspect Lock"
                  ),
                  npSized ? h("button", { className: "sm", disabled: sizeLock, onClick: () => npCommitItem(selNpIdx, { boxScale: 1, dw: 0, dh: 0 }) }, "Reset Size") : null,
                  selNpItem.boxRot ? h("button", { className: "sm", onClick: () => npCommitItem(selNpIdx, { boxRot: 0 }) }, "⟳ " + selNpItem.boxRot + "° (0°)") : null
                ),
                h("div", { className: "ctrl" },
                  h("span", null, "Zoom " + Math.round((selNpItem.zoom || 1) * 100) + "%"),
                  h("input", { type: "range", min: 0.5, max: 3, step: 0.05, value: selNpItem.zoom || 1, onChange: e => npPatchItem(selNpIdx, { zoom: +e.target.value }) }),
                  h("span", null, "X"),
                  h("input", { type: "range", min: -0.4, max: 0.4, step: 0.02, value: selNpItem.ox || 0, onChange: e => npPatchItem(selNpIdx, { ox: +e.target.value }) }),
                  h("span", null, "Y"),
                  h("input", { type: "range", min: -0.4, max: 0.4, step: 0.02, value: selNpItem.oy || 0, onChange: e => npPatchItem(selNpIdx, { oy: +e.target.value }) }),
                  ((selNpItem.zoom || 1) !== 1 || selNpItem.ox || selNpItem.oy) && h("button", { className: "sm", onClick: () => npPatchItem(selNpIdx, { zoom: 1, ox: 0, oy: 0 }) }, "Reset Pan")
                ),
                selNpItem.enhMsg && h("div", { className: "note", role: "status", style: { fontWeight: 600, color: selNpItem.enhStatus === "rejected" || selNpItem.cropRejected ? "var(--danger)" : "var(--accent)" } }, selNpItem.enhMsg)
              );
            })() : h("div", { className: "ctrl" },
              h("span", { className: "note" }, "Photo upload karein aur kisi photo box par tap karein — yahan 0.5 mm ↑↓←→ sarkane, Pinch/Size W×H, Swap, 4 Kone Crop, Saaf karo (Enhance), 90°/180°, Zoom aur Pan controls milenge.")
            )
          ) : (
            selItem ? h(React.Fragment, null,
              h("div", { className: "ctrl" },
                h("b", { style: { minWidth: "auto" } }, nameOf(sel) + ":"),
                h("div", { className: "nudge-pad" },
                  h("button", { "aria-label": "Nudge 0.5 mm Left", title: "0.5 mm Left", onClick: () => nudgeCard(sel, -0.5, 0) }, I.arrowL || "←"),
                  h("button", { "aria-label": "Nudge 0.5 mm Up", title: "0.5 mm Up", onClick: () => nudgeCard(sel, 0, -0.5) }, I.arrowU || "↑"),
                  h("button", { "aria-label": "Nudge 0.5 mm Down", title: "0.5 mm Down", onClick: () => nudgeCard(sel, 0, 0.5) }, I.arrowD || "↓"),
                  h("button", { "aria-label": "Nudge 0.5 mm Right", title: "0.5 mm Right", onClick: () => nudgeCard(sel, 0.5, 0) }, I.arrowR || "→")
                ),
                h("span", { className: "note" }, "0.5 mm (" + r1(selItem.dx || 0) + ", " + r1(selItem.dy || 0) + ")"),
                (selItem.dx || selItem.dy) ? h("button", { className: "sm", onClick: () => setSlot(sel, { ...selItem, dx: 0, dy: 0 }) }, "Center") : null,
                h("button", { className: "sm", onClick: () => swapPair(sel) }, I.swap || null, "Aage-Peeche")
              ),
              h("div", { className: "ctrl" },
                h("button", { className: "sm p", onClick: () => smartAutoCutAadhaar(sel) }, I.bolt || null, "Smart Auto Cut"),
                h("button", { className: "sm", onClick: () => { setEditAuto(false); setEdit(sel); } }, I.crop || null, "Crop / 4 Kone"),
                h("button", { className: "sm", onClick: () => { setEditAuto(true); setEdit(sel); } }, I.sparkle || null, "Saaf karo"),
                (selItem.orig && (selItem.src !== selItem.orig || selItem.p || selItem.rot)) && h("button", {
                  className: "sm",
                  onClick: () => revertOriginalAadhaar(sel)
                }, I.undo || null, "Revert Original"),
                h("button", { className: "sm", onClick: () => setSlot(sel, { ...selItem, rot: ((selItem.rot || 0) + 90) % 360 }) }, I.rotR || null, "90°"),
                h("button", { className: "sm", onClick: () => setSlot(sel, { ...selItem, rot: ((selItem.rot || 0) + 180) % 360 }) }, I.flip180 || null, "180°"),
                h("div", { className: "cal-stepper" },
                  h("span", null, "Size:"),
                  h("button", { className: "sm", "aria-label": "Decrease selected card width", disabled: sizeLock, onClick: () => bumpDw(sel, -0.5) }, "−"),
                  h("span", { style: { fontWeight: 600 } }, r1(bw + (dw[sel] || 0)) + " mm"),
                  h("button", { className: "sm", "aria-label": "Increase selected card width", disabled: sizeLock, onClick: () => bumpDw(sel, 0.5) }, "+")
                ),
                dw[sel] ? h("button", { className: "sm", disabled: sizeLock, onClick: () => commitA(d => ({ ...d, dw: d.dw.map((x, j) => j === sel ? 0 : x) })) }, "Box jaisa") : null,
                selItem.boxRot ? h("button", { className: "sm", onClick: () => setSlot(sel, { ...selItem, boxRot: 0 }) }, "⟳ " + selItem.boxRot + "° (0°)") : null,
                h("button", { className: "sm", disabled: inlineOcrBusy, onClick: () => runInlineStudioOcr("a", selItem.src, selItem.rot || 0, false) }, I.scan || null, inlineOcrBusy ? "OCR Running..." : "OCR Extract Text"),
                h("button", { className: "sm danger", onClick: () => setSlot(sel, null, "Card " + (sel + 1) + " hataya gaya") }, I.close || null, "Remove")
              ),
              selItem.enhMsg && h("div", { className: "note", role: "status", style: { fontWeight: 600, color: selItem.enhStatus === "rejected" || selItem.cropRejected ? "var(--danger)" : "var(--accent)" } }, selItem.enhMsg)
            ) : h("div", { className: "ctrl" },
              h("span", { className: "note" }, "Kisi bhi card photo par tap karein — yahan 0.5 mm ↑↓←→ sarkane, Aage↔Peeche swap, 4 Kone aur size ke button dikhenge.")
            )
          ),
          inlineOcr && inlineOcr.mode === (isNormalSub ? "n" : "a") && h("div", { className: "studio-panel", style: { marginTop: 8 } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 } },
              h("div", { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
                h("strong", { style: { fontSize: 12.5 } }, "Offline OCR Result (" + (inlineOcr.mode === "n" ? "Normal Document" : "Aadhaar Card") + ")"),
                inlineOcr.confidence > 0 && h("span", { className: "studio-badge ok" }, "~" + inlineOcr.confidence + "% conf" + (inlineOcr.usedDeskew ? (" · Deskew " + inlineOcr.usedDeskew + "°") : "") + (inlineOcr.usedRetry ? " · AI-Cleaned" : "")),
                inlineOcr.docType && inlineOcr.docType !== "Document" && h("span", { className: "studio-badge ok" }, inlineOcr.docType)
              ),
              h("div", { className: "btns" },
                h("select", {
                  "aria-label": "Inline OCR Language",
                  value: inlineOcr.lang,
                  onChange: e => {
                    const nl = e.target.value;
                    setInlineOcrLang(nl);
                    try { localStorage.setItem("aadhaarPrint.ocrLang", nl); } catch (er) {}
                    runInlineStudioOcr(inlineOcr.mode, inlineOcr.src, inlineOcr.rot, false, nl);
                  }
                },
                  h("option", { value: "hin+eng" }, "Hindi + English"),
                  h("option", { value: "hin" }, "Hindi"),
                  h("option", { value: "eng" }, "English")
                ),
                h("button", { className: "sm", disabled: inlineOcrBusy, onClick: () => runInlineStudioOcr(inlineOcr.mode, inlineOcr.src, inlineOcr.rot, true, inlineOcr.lang) }, I.refresh || null, "Retry OCR"),
                h("button", { className: "sm", onClick: () => setInlineOcr(null) }, "Close")
              )
            ),
            inlineOcr.error && h("div", { className: "note", role: "alert", style: { color: "var(--danger)", fontWeight: 600 } }, inlineOcr.error),
            Array.isArray(inlineOcr.fields) && inlineOcr.fields.length > 0 && h("div", { className: "btns", style: { marginTop: 4, marginBottom: 4 } },
              inlineOcr.fields.map((fld, fi) => h("button", {
                key: fi,
                className: "sm",
                title: "Click to copy " + fld.label,
                onClick: () => { try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(fld.value).catch(() => {}); } catch (e) {} showToast("Copied " + fld.label + ": " + fld.value, false); }
              }, fld.label + ": " + fld.value))
            ),
            h("textarea", {
              rows: 3,
              "aria-label": "Inline extracted OCR text",
              value: inlineOcr.text || "",
              placeholder: inlineOcrBusy ? "Recognizing text offline..." : "Edit extracted text here before inserting or copying...",
              onChange: e => {
                const v = e.target.value;
                const nextFields = (window.AdahScanner && typeof window.AdahScanner.extractSmartFields === "function")
                  ? window.AdahScanner.extractSmartFields(v)
                  : null;
                setInlineOcr(c => c ? { ...c, text: v, fields: nextFields ? nextFields.items : c.fields, docType: nextFields ? nextFields.docType : c.docType } : c);
              }
            }),
            h("div", { className: "btns" },
              h("button", {
                className: "sm",
                disabled: !(inlineOcr.text || "").trim(),
                onClick: () => {
                  if (window.AdahScanner && typeof window.AdahScanner.cleanOcrText === "function") {
                    const cleaned = window.AdahScanner.cleanOcrText(inlineOcr.text);
                    setInlineOcr(c => c ? { ...c, text: cleaned } : c);
                  }
                }
              }, "Clean Format"),
              h("button", {
                className: "sm",
                disabled: !(inlineOcr.text || "").trim(),
                onClick: () => { try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inlineOcr.text).catch(() => {}); showToast("OCR text copied ✓", false); } catch (e) {} }
              }, "Copy Text"),
              h("button", {
                className: "sm p",
                disabled: !(inlineOcr.text || "").trim(),
                onClick: () => handleOcrSendText(inlineOcr.text, inlineOcr.mode)
              }, "+ Add to Print Sheet")
            )
          )
        ),

        secA === "text" && textSectionBody,
        isNormalSub && np.auto && npItems.some(x => x.fx === undefined) && h("div", { className: "busy-bar", role: "status" }, "Auto crop + clean ho raha hai..."),
        isNormalSub && normalThumbsEl
          ),

          h("div", { className: "canvas-stage" },
            oobInfo.hasWarnings && h("div", { className: "oob-banner", role: "alert" },
              h("span", null, I.warn || "⚠", " ", oobInfo.warnings.length + " item(s) extend outside " + safeMargins.left + "/" + safeMargins.top + "/" + safeMargins.right + "/" + safeMargins.bottom + " mm printable area (", oobInfo.warnings.slice(0, 2).map(w => w.label).join(", "), oobInfo.warnings.length > 2 ? "…" : "", ")."),
              h("button", { className: "sm p", onClick: clampOutOfBounds }, "Move Inside Safe Area")
            ),
            !isNormalSub ? h(React.Fragment, null,
              !hasAny && !passA.textOnly && h("div", { className: "onboard" },
                h("div", { className: "onboard-head" },
                  h("h2", null, "Kaise shuru karein"),
                  h("span", { className: "brand-badge" }, "100% Offline & Private")
                ),
                h("div", { className: "onboard-steps" },
                  h("span", null, "1. Select photos / Camera dabayein"),
                  h("span", null, "2. Auto-crop, 180° & Aage–Peeche check karein"),
                  h("span", null, "3. Exact size ke liye PDF Save ya Print karein")
                )
              ),
              statEl,
              h("div", { className: "stage" }, aadhaarPagesEl),
              h("div", { className: "hint" }, "Card ko ungli se khiskayein ya tap karke 0.5 mm nudge use karein. Do ungli se pinch karke chhota-bada karein, double-tap se Crop kholein.")
            ) : h(React.Fragment, null,
              npItems.length === 0 && !passN.textOnly && h("div", { className: "onboard" },
                h("div", { className: "onboard-head" },
                  h("h2", null, "Photo / Normal Print Studio"),
                  h("span", { className: "brand-badge" }, "Aadhaar Tools Integrated")
                ),
                h("div", { className: "onboard-steps" },
                  h("span", null, "1. Photos ya Camera chunein"),
                  h("span", null, "2. 1 ungli se box chunein/khiskayein, 2 ungli pinch se resize karein"),
                  h("span", null, "3. Full Print ya 2nd Pass Text-Only Print / PDF karein")
                )
              ),
              statEl,
              normalPagesEl,
              h("div", { className: "hint" }, "Kisi photo par 1 ungli se tap/drag karein, 2 ungli pinch se sirf chuni hui photo ya text resize karein, double-tap se 4-Kone Crop kholein.")
            )
          )
        )
      ),

      h("div", { className: "pane" + (tab === "pdf" ? "" : " pane-off") },
        pdfMounted && (
          pdfReady && window.AdahPdfEditor && window.AdahPdfEditor.PdfEditorApp
            ? h(window.AdahPdfEditor.PdfEditorApp, null)
            : pdfErr
              ? h("div", { className: "err-fallback" },
                  h("h2", null, "PDF Editor Load Error"),
                  h("p", null, pdfErr),
                  h("button", { className: "p", onClick: () => setPdfTry(t => t + 1) }, "↻ Retry")
                )
              : (tab === "pdf" && h("div", { className: "onboard", style: { textAlign: "center", padding: "24px" } },
                  h("h2", null, "Loading PDF Editor Engine..."),
                  h("p", { className: "note", style: { margin: 0 } }, "Loading local vector PDF & rendering modules (~1.9 MB once, cached for offline use).")
                ))
        )
      ),

      h("div", { className: "pane" + (tab === "scanner" ? "" : " pane-off") },
        tab === "scanner" && (
          studioMods.scanner && window.AdahScanner && window.AdahScanner.ScannerStudio
            ? h(window.AdahScanner.ScannerStudio, {
                onSendTextToStudio: handleOcrSendText,
                onSendToAadhaar: async (scanUrl, name) => {
                  try {
                    const res = await fetch(scanUrl);
                    const blob = await res.blob();
                    const ownUrl = URL.createObjectURL(blob);
                    const limitN = Math.max(1, layRef.current.n || 4);
                    const emptySlot = docARef.current.items.slice(0, limitN).findIndex(x => !x);
                    const targetIdx = emptySlot >= 0 ? emptySlot : Math.max(0, Math.min(limitN - 1, sel >= 0 ? sel : 0));
                    setSlot(targetIdx, { uid: St.makeUid("a"), src: ownUrl, orig: ownUrl, name: name || "scan.jpg", rot: 0, dx: 0, dy: 0 }, "Scanned page added to Card #" + (targetIdx + 1) + " ✓");
                    switchTab("aadhaar-cards");
                  } catch (e) {}
                },
                onSendToPhoto: async (scanUrl, name) => {
                  try {
                    const res = await fetch(scanUrl);
                    const blob = await res.blob();
                    const ownUrl = URL.createObjectURL(blob);
                    commitN(d => ({ ...d, npItems: d.npItems.concat([{ uid: St.makeUid("n"), src: ownUrl, orig: ownUrl, fx: ownUrl, name: name || "scan.jpg", rot: 0, dx: 0, dy: 0 }]) }));
                    switchTab("normal");
                    showToast("Scanned page added to Normal Print ✓", true);
                  } catch (e) {}
                }
              })
            : h("div", { className: "onboard", style: { textAlign: "center", padding: "24px" } }, h("h2", null, "Loading Scanner & OCR Module..."))
        )
      ),

      h("div", { className: "pane" + (tab === "print" ? "" : " pane-off") },
        tab === "print" && (
          studioMods.print && window.AdahPrintMgr && window.AdahPrintMgr.PrintManagerStudio
            ? h(window.AdahPrintMgr.PrintManagerStudio, {
                activeSourceLabel: filledCards > 0 ? "Aadhaar Cards (" + filledCards + ")" : (npItems.length > 0 ? "Photo Studio (" + npItems.length + ")" : "Blank / Sheet"),
                activeModule: isNormalSub ? "normal" : "aadhaar",
                calMm,
                onChangeCalMm: v => { setCalMm(v); setCalDraft(String(v)); },
                onPrintDirect: triggerPrintWithSafety,
                onDownloadActivePdf: triggerPdfWithSafety,
                onPrintCanvasSheet: printCanvasSheet
              })
            : h("div", { className: "onboard", style: { textAlign: "center", padding: "24px" } }, h("h2", null, "Loading Print Manager..."))
        )
      ),

      h("div", { className: "pane" + (tab === "projects" ? "" : " pane-off") },
        tab === "projects" && (
          studioMods.projects && window.AdahProjects && window.AdahProjects.ProjectsStudio
            ? h(window.AdahProjects.ProjectsStudio, {
                currentSnapshot: currentStudioSnapshot,
                onApplySettings: applyStudioSettings,
                onClearSessionData: wipeAllSessionData
              })
            : h("div", { className: "onboard", style: { textAlign: "center", padding: "24px" } }, h("h2", null, "Loading IndexedDB Projects Studio..."))
        )
      ),

      h("div", { className: "pane" + (tab === "tools" ? "" : " pane-off") },
        tab === "tools" && (
          studioMods.tools && window.AdahStudioHub && window.AdahStudioHub.StudioHubApp
            ? h(window.AdahStudioHub.StudioHubApp, { onApplySettings: applyStudioSettings })
            : h("div", { className: "onboard", style: { textAlign: "center", padding: "24px" } }, h("h2", null, "Loading All-in-One Studio Hub..."))
        )
      ),
      ver,

      privacyOpen && h("div", {
        className: "pdf-modal-back",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": "Privacy, Storage & App Lock",
        onClick: e => { if (e.target === e.currentTarget) setPrivacyOpen(false); }
      },
        h("div", { className: "pdf-modal" },
          h("h3", null, I.shield || null, " Privacy, Storage & Security"),
          h("div", { className: "note" }, "All image cropping, Aadhaar alignment, PDF editing, scanning, and export run 100% locally in your browser. Zero uploads, zero telemetry, SVG files blocked."),
          h("table", { className: "kv-table" },
            h("tbody", null,
              h("tr", null, h("th", null, "Network Policy"), h("td", null, h("span", { className: "studio-badge ok" }, "Offline / Zero Uploads"))),
              h("tr", null, h("th", null, "Browser Storage"), h("td", null, storageEst ? ((storageEst.usage / 1048576).toFixed(2) + " MB used") : "Checking...")),
              h("tr", null, h("th", null, "Session Memory"), h("td", null, filledCards + " card(s) · " + npItems.length + " photo(s) · " + totalHistSteps + " undo state(s)"))
            )
          ),
          h("div", { className: "ctrl" },
            h("button", { className: "sm", onClick: () => checkUpdate(true) }, I.refresh || null, "Check SW Cache"),
            h("button", { className: "sm", onClick: clearTempSwCache }, "Clear Temp Cache"),
            h("button", { className: "sm danger", onClick: () => { if (window.confirm("Wipe active photos & undo buffers?")) wipeAllSessionData(); } }, I.trash || null, "Clear Session Data")
          ),
          h("form", {
            className: "ctrl",
            style: { flexDirection: "column", alignItems: "stretch" },
            onSubmit: async e => {
              e.preventDefault();
              if (pinNewInput.trim().length < 4) return;
              const hVal = await hashPin(pinNewInput.trim());
              try { localStorage.setItem("aadhaarPrint.pinHash", hVal); } catch (er) {}
              setPinHash(hVal);
              setPinNewInput("");
              showToast("Local PIN App Lock enabled ✓", false);
            }
          },
            h("input", { type: "text", name: "username", autoComplete: "username", value: "studio-pin-setup", readOnly: true, hidden: true }),
            h("strong", { style: { fontSize: 13 } }, "Optional Local PIN App Lock (4–8 digits, SHA-256)"),
            h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
              h("input", {
                type: "password", autoComplete: "new-password", inputMode: "numeric", maxLength: 12,
                placeholder: pinHash ? "Enter new PIN to change" : "Set PIN (min 4 digits)",
                value: pinNewInput,
                style: { flex: 1, minWidth: 140 },
                onChange: e => setPinNewInput(e.target.value)
              }),
              h("button", {
                type: "submit",
                className: "sm p",
                disabled: pinNewInput.trim().length < 4
              }, pinHash ? "Update PIN" : "Enable Lock"),
              pinHash && h("button", {
                type: "button",
                className: "sm danger",
                onClick: () => {
                  try { localStorage.removeItem("aadhaarPrint.pinHash"); localStorage.removeItem("aadhaarPrint.pinSalt"); } catch (e) {}
                  setPinHash("");
                  setAppLocked(false);
                  setPinFails(0);
                  setPinLockUntil(0);
                  showToast("PIN App Lock removed", false);
                }
              }, "Disable Lock")
            )
          ),
          h("div", { className: "edr", style: { justifyContent: "flex-end" } },
            h("button", { className: "p", onClick: () => setPrivacyOpen(false) }, "Close")
          )
        )
      ),

      appLocked && pinHash && h("div", { className: "lock-screen", role: "dialog", "aria-modal": "true", "aria-label": "App Locked" },
        h("form", {
          className: "lock-card",
          onSubmit: async e => {
            e.preventDefault();
            const now = Date.now();
            if (pinLockUntil > now) {
              const sec = Math.ceil((pinLockUntil - now) / 1000);
              setPinErr("Too many failed attempts. Wait " + sec + "s before retrying.");
              return;
            }
            const rawPin = pinInput.trim();
            const isV3 = pinHash.startsWith("v3:");
            const hTry = await hashPin(rawPin, !isV3);
            if (hTry === pinHash) {
              setAppLocked(false);
              setPinInput("");
              setPinErr("");
              setPinFails(0);
              setPinLockUntil(0);
            } else {
              const nf = pinFails + 1;
              setPinFails(nf);
              if (nf >= 5) {
                setPinLockUntil(now + 15000);
                setPinErr("5 incorrect PIN attempts — locked for 15 seconds.");
              } else {
                setPinErr("Incorrect PIN. Try again (" + nf + "/5).");
              }
            }
          }
        },
          h("div", { style: { fontSize: 28 } }, I.lock || "🔒"),
          h("input", { type: "text", name: "username", autoComplete: "username", value: "studio-pin-unlock", readOnly: true, hidden: true }),
          h("h2", { style: { margin: 0 } }, "Studio Locked"),
          h("p", { className: "note", style: { margin: 0 } }, "Enter your local PIN to access documents."),
          pinErr && h("div", { className: "alert-bar" }, pinErr),
          h("input", {
            type: "password", autoComplete: "current-password", inputMode: "numeric", autoFocus: true,
            placeholder: "Enter PIN", value: pinInput,
            onChange: e => setPinInput(e.target.value)
          }),
          h("button", { type: "submit", className: "p" }, "Unlock Studio"),
          h("button", {
            type: "button", className: "sm danger",
            onClick: () => {
              if (window.confirm("Forgot PIN? Wipe active session data & remove PIN lock?")) {
                wipeAllSessionData();
                try { localStorage.removeItem("aadhaarPrint.pinHash"); } catch (e) {}
                setPinHash("");
                setAppLocked(false);
                setPinErr("");
              }
            }
          }, "Forgot PIN? Wipe & Reset")
        )
      ),

      toast && h("div", { className: "toast", role: "status", "aria-live": "polite" },
        h("span", null, toast.msg),
        toast.canUndo && curHist.past.length > 0 && h("button", { onClick: undo }, I.undo || null, "Undo")
      ),

      edit >= 0 && edit < cnt && items[edit] && h(Editor, {
        key: (items[edit].uid || edit) + (editAuto ? "a" : "n"),
        auto: editAuto,
        item: items[edit],
        onCancel: () => setEdit(-1),
        onDone: v => {
          setSlot(edit, { ...items[edit], ...v, bwSrc: undefined, rot: 0 });
          if (v && (v.enhStatus === "retried" || v.enhStatus === "rejected" || v.cropRejected)) {
            showToast(v.cropRejected ? v.cropMsg : v.enhMsg, true);
          }
          setEdit(-1);
        }
      }),

      editNormal >= 0 && editNormal < npItems.length && npItems[editNormal] && (() => {
        const edDim = getNpBoxDim(npItems[editNormal]);
        return h(Editor, {
          key: "np-" + (npItems[editNormal].uid || editNormal) + (editAuto ? "a" : "n"),
          auto: editAuto,
          aspectRatio: edDim.w / Math.max(8, edDim.h),
          item: npItems[editNormal],
          onCancel: () => setEditNormal(-1),
          onDone: v => {
            commitN(d => ({
              ...d,
              npItems: d.npItems.map((x, j) => j === editNormal ? { ...x, ...v, bwSrc: undefined, fx: null, enhSrc: undefined, rot: 0 } : x)
            }));
            setEditNormal(-1);
            showToast((v && (v.enhStatus === "retried" || v.enhStatus === "rejected" || v.cropRejected))
              ? (v.cropRejected ? v.cropMsg : v.enhMsg)
              : "Photo crop & enhance updated ✓", true);
          }
        });
      })(),

      safePrintModal && h("div", {
        className: "modal-scrim",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": "Printable Area Warning",
        onClick: e => { if (e.target === e.currentTarget) setSafePrintModal(null); }
      },
        h("div", { className: "modal-box" },
          h("h3", { style: { margin: 0, display: "flex", alignItems: "center", gap: 8 } }, I.warn || "⚠", "Printable Area Warning"),
          h("p", { className: "note", style: { margin: 0, fontSize: 13 } },
            (safePrintModal.warnings || []).length + " object(s) extend into the configured " +
            safeMargins.left + "/" + safeMargins.top + "/" + safeMargins.right + "/" + safeMargins.bottom + " mm printer margin and may clip on paper:"
          ),
          h("ul", { style: { margin: "2px 0", paddingLeft: 18, fontSize: 12.5 } },
            (safePrintModal.warnings || []).slice(0, 5).map(w => h("li", { key: w.id },
              h("strong", null, w.label), ": ",
              Object.entries(w.edges).filter(([, v]) => v > 0).map(([k, v]) => k + " +" + v + "mm").join(", ")
            ))
          ),
          h("div", { className: "btns", style: { justifyContent: "flex-end", flexWrap: "wrap" } },
            h("button", { className: "sm", onClick: () => setSafePrintModal(null) }, "Cancel"),
            h("button", {
              className: "sm p",
              onClick: () => {
                const act = safePrintModal.action;
                clampOutOfBounds();
                setSafePrintModal(null);
                setTimeout(() => { act === "pdf" ? handleSavePdf() : window.print(); }, 40);
              }
            }, "Move Inside Safe Area"),
            h("button", {
              className: "sm danger",
              onClick: () => {
                const act = safePrintModal.action;
                setSafePrintModal(null);
                act === "pdf" ? handleSavePdf() : window.print();
              }
            }, "Continue & Print Anyway")
          )
        )
      ),

      h("div", { id: "pm-test-print-sheet", "aria-hidden": "true" },
        testPrintSrc && h("img", { src: testPrintSrc, alt: "" })
      )
    );
  }

  const rootEl = document.getElementById("root");
  const appNode = St.ErrorBoundary ? h(St.ErrorBoundary, null, h(App)) : h(App);
  ReactDOM.createRoot(rootEl).render(appNode);
})(window);
