(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahTemplates = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useRef, useMemo } = React || {};
  const St = root.AdahState || {};
  const PDF = root.AdahPDF;
  const ImgOps = root.AdahImg;
  const I = St.I || {};

  const TPL_KEY = "aadhaarPrint.templatesV2";

  const PRESET_SPECS = {
    "id-land": { label: "ID Card Landscape (85.6×54 mm)", wMm: 85.6, hMm: 54 },
    "id-port": { label: "ID Card Portrait (54×85.6 mm)", wMm: 54, hMm: 85.6 },
    "photo-4x6": { label: "4×6 Card (102×152 mm)", wMm: 102, hMm: 152 },
    a4: { label: "A4 Sheet Template (210×297 mm)", wMm: 210, hMm: 297 },
    custom: { label: "Custom Size (mm)", wMm: 85.6, hMm: 54 }
  };

  function makeStarterTemplate() {
    return {
      id: "tpl_starter_auth",
      name: "Authorized Staff Badge (Custom)",
      preset: "id-land",
      wMm: 85.6,
      hMm: 54,
      bg: "#ffffff",
      accentBar: "#1d4ed8",
      borderColor: "#cbd5e1",
      front: [
        { id: "el_header", type: "shape", x: 0, y: 0, w: 100, h: 20, fill: "#1d4ed8", stroke: "none", radius: 0 },
        { id: "el_org", type: "text", x: 5, y: 5, w: 90, h: 12, text: "ORGANIZATION / SHOP STAFF PASS", fontSize: 13, color: "#ffffff", bold: true },
        { id: "el_photo", type: "photo", x: 6, y: 26, w: 25, h: 60, src: "", label: "Staff Photo" },
        { id: "el_name", type: "text", x: 35, y: 28, w: 60, h: 12, text: "Employee Name", fontSize: 14, color: "#0f172a", bold: true },
        { id: "el_role", type: "text", x: 35, y: 46, w: 60, h: 12, text: "Role / Department · ID #001", fontSize: 11, color: "#475569", bold: false },
        { id: "el_qr", type: "qr", x: 74, y: 56, w: 20, h: 36, payload: "STAFF-ID-001", fg: "#0f172a" }
      ],
      back: [
        { id: "el_b1", type: "text", x: 8, y: 14, w: 84, h: 20, text: "AUTHORIZED VISITOR / STAFF PASS\nIssued for local workplace identification only.", fontSize: 11, color: "#0f172a", bold: false },
        { id: "el_b2", type: "text", x: 8, y: 65, w: 84, h: 16, text: "Emergency Contact: +91-00000-00000", fontSize: 10, color: "#475569", bold: true }
      ]
    };
  }

  function loadTemplates() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(TPL_KEY) : null;
      if (!raw) return [makeStarterTemplate()];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) && arr.length ? arr : [makeStarterTemplate()];
    } catch (e) {
      return [makeStarterTemplate()];
    }
  }

  function saveTemplates(arr) {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(TPL_KEY, JSON.stringify(arr)); } catch (e) {}
  }

  function snapCoord(v, snapOn) {
    return snapOn ? Math.round(v / 2) * 2 : +v.toFixed(1);
  }

  function renderTemplateCanvas(tpl, side, wPx, hPx, codesApi, loadedImgMap) {
    const c = document.createElement("canvas");
    c.width = wPx; c.height = hPx;
    const ctx = c.getContext("2d");
    ctx.fillStyle = tpl.bg || "#ffffff";
    ctx.fillRect(0, 0, wPx, hPx);

    const els = (side === "back" ? tpl.back : tpl.front) || [];
    for (const el of els) {
      const x = (el.x / 100) * wPx, y = (el.y / 100) * hPx;
      const w = (el.w / 100) * wPx, hEl = (el.h / 100) * hPx;
      if (el.type === "shape") {
        if (el.fill && el.fill !== "none") {
          ctx.fillStyle = el.fill;
          ctx.fillRect(x, y, w, hEl);
        }
        if (el.stroke && el.stroke !== "none") {
          ctx.strokeStyle = el.stroke;
          ctx.lineWidth = Math.max(1.5, wPx * 0.004);
          ctx.strokeRect(x, y, w, hEl);
        }
      } else if (el.type === "photo") {
        ctx.save();
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(x, y, w, hEl);
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = Math.max(1, wPx * 0.003);
        ctx.strokeRect(x, y, w, hEl);
        const im = (loadedImgMap && loadedImgMap.get(el.id)) || el._imgEl;
        if (im) {
          ctx.drawImage(im, x, y, w, hEl);
        } else {
          ctx.fillStyle = "#475569";
          ctx.font = Math.round(wPx * 0.025) + "px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(el.label || "PHOTO", x + w / 2, y + hEl / 2);
        }
        ctx.restore();
      } else if (el.type === "qr") {
        let drawn = false;
        if (codesApi && typeof codesApi.encodeQrMatrix === "function") {
          try {
            const q = codesApi.encodeQrMatrix(el.payload || "ID", "M");
            const s = Math.min(w, hEl);
            const cell = s / q.size;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(x, y, s, s);
            ctx.fillStyle = el.fg || "#0f172a";
            for (let r = 0; r < q.size; r++) {
              for (let col = 0; col < q.size; col++) {
                if (q.matrix[r][col]) ctx.fillRect(x + col * cell, y + r * cell, Math.ceil(cell), Math.ceil(cell));
              }
            }
            drawn = true;
          } catch (er) {}
        }
        if (!drawn) {
          ctx.strokeStyle = "#0f172a";
          ctx.strokeRect(x, y, w, hEl);
        }
      } else if (el.type === "text" && el.text) {
        ctx.save();
        ctx.fillStyle = el.color || "#0f172a";
        const pxSz = Math.max(10, Math.round((el.fontSize || 12) * (wPx / 320)));
        ctx.font = (el.bold ? "bold " : "") + pxSz + "px system-ui, 'Noto Sans Devanagari', sans-serif";
        ctx.textBaseline = "top";
        const lines = String(el.text).split(/\r?\n/);
        lines.forEach((ln, li) => ctx.fillText(ln, x, y + li * pxSz * 1.25, w));
        ctx.restore();
      }
    }
    if (tpl.borderColor && tpl.borderColor !== "none") {
      ctx.strokeStyle = tpl.borderColor;
      ctx.lineWidth = Math.max(1.5, wPx * 0.004);
      ctx.strokeRect(1, 1, wPx - 2, hPx - 2);
    }
    return c;
  }

  function sanitizeImportedTemplate(raw) {
    const obj = St.sanitizeJsonValue ? St.sanitizeJsonValue(raw) : raw;
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || !Array.isArray(obj.front)) return null;
    const clampN = (v, lo, hi, d) => (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
    const safeColor = (c, d) => /^#[0-9a-f]{3,8}$/i.test(String(c || "")) ? String(c) : d;
    const isSafeSrc = s => St.isSafeLocalImageSrc ? St.isSafeLocalImageSrc(s) : (typeof s === "string" && /^blob:/i.test(s));
    const allowedTypes = new Set(["shape", "text", "photo", "qr"]);
    const seenIds = new Set();
    const normEl = (el, idx) => {
      if (!el || typeof el !== "object" || !allowedTypes.has(el.type)) return null;
      let eid = typeof el.id === "string" && el.id ? el.id.slice(0, 40) : ("el_" + idx);
      while (seenIds.has(eid)) eid += "_" + idx;
      seenIds.add(eid);
      const base = {
        id: eid,
        type: el.type,
        x: clampN(el.x, 0, 95, 10),
        y: clampN(el.y, 0, 95, 10),
        w: clampN(el.w, 5, 100, 30),
        h: clampN(el.h, 5, 100, 20)
      };
      if (el.type === "shape") {
        base.fill = el.fill === "none" ? "none" : safeColor(el.fill, "#dbeafe");
        base.stroke = el.stroke === "none" ? "none" : safeColor(el.stroke, "none");
      } else if (el.type === "text") {
        base.text = typeof el.text === "string" ? el.text.slice(0, 400) : "";
        base.fontSize = clampN(el.fontSize, 6, 48, 12);
        base.color = safeColor(el.color, "#0f172a");
        base.bold = !!el.bold;
      } else if (el.type === "photo") {
        base.src = isSafeSrc(el.src) ? el.src : "";
        base.label = typeof el.label === "string" ? el.label.slice(0, 40) : "Photo";
      } else if (el.type === "qr") {
        base.payload = typeof el.payload === "string" ? el.payload.slice(0, 300) : "ID";
        base.fg = safeColor(el.fg, "#0f172a");
      }
      return base;
    };
    return {
      id: typeof obj.id === "string" && obj.id ? obj.id.slice(0, 48) : ("tpl_" + Date.now().toString(36)),
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 60) : "Imported Template",
      preset: PRESET_SPECS[obj.preset] ? obj.preset : "custom",
      wMm: clampN(obj.wMm, 30, 250, 85.6),
      hMm: clampN(obj.hMm, 30, 320, 54),
      bg: safeColor(obj.bg, "#ffffff"),
      accentBar: safeColor(obj.accentBar, "#1d4ed8"),
      borderColor: obj.borderColor === "none" ? "none" : safeColor(obj.borderColor, "#cbd5e1"),
      front: obj.front.slice(0, 40).map(normEl).filter(Boolean),
      back: (Array.isArray(obj.back) ? obj.back : []).slice(0, 40).map(normEl).filter(Boolean)
    };
  }

  function TemplateDesignerStudio() {
    const [savedList, setSavedList] = useState(loadTemplates);
    const [hist, setHist] = useState(() => St.createHistory(savedList[0] || makeStarterTemplate()));
    const tpl = hist.present;
    const [side, setSide] = useState("front");
    const [selId, setSelId] = useState(() => (tpl.front[0] && tpl.front[0].id) || "");
    const [snapGrid, setSnapGrid] = useState(true);
    const [showGuides, setShowGuides] = useState(true);
    const [cardsPerSheet, setCardsPerSheet] = useState(4);
    const [includeBackOnSheet, setIncludeBackOnSheet] = useState(true);
    const [msg, setMsg] = useState("");
    const stageRef = useRef(null);
    const photoInp = useRef(null);
    const importJsonInp = useRef(null);

    const commitTpl = updater => setHist(h0 => St.commitHistory(h0, updater));
    const patchTpl = updater => setHist(h0 => St.patchHistory(h0, updater));
    const undo = () => setHist(St.undoHistory);
    const redo = () => setHist(St.redoHistory);

    const elements = tpl[side] || [];
    const selEl = elements.find(e => e.id === selId) || null;

    const addElement = type => {
      const id = "el_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5);
      const base = type === "text"
        ? { id, type: "text", x: 12, y: 35, w: 60, h: 15, text: "Custom Label", fontSize: 13, color: "#0f172a", bold: false }
        : type === "shape"
          ? { id, type: "shape", x: 10, y: 20, w: 40, h: 25, fill: "#dbeafe", stroke: "#2563eb" }
          : type === "qr"
            ? { id, type: "qr", x: 68, y: 52, w: 22, h: 38, payload: "https://example.org", fg: "#0f172a" }
            : { id, type: "photo", x: 10, y: 25, w: 26, h: 55, src: "", label: "Photo" };
      commitTpl(cur => ({ ...cur, [side]: (cur[side] || []).concat([base]) }));
      setSelId(id);
    };

    const updateSel = patch => {
      if (!selId) return;
      commitTpl(cur => ({
        ...cur,
        [side]: (cur[side] || []).map(el => el.id === selId ? { ...el, ...patch } : el)
      }));
    };

    const moveLayer = delta => {
      if (!selId) return;
      commitTpl(cur => {
        const arr = (cur[side] || []).slice();
        const idx = arr.findIndex(e => e.id === selId);
        const nxt = idx + delta;
        if (idx < 0 || nxt < 0 || nxt >= arr.length) return cur;
        [arr[idx], arr[nxt]] = [arr[nxt], arr[idx]];
        return { ...cur, [side]: arr };
      });
    };

    const deleteSel = () => {
      if (!selId) return;
      commitTpl(cur => ({ ...cur, [side]: (cur[side] || []).filter(e => e.id !== selId) }));
      setSelId("");
    };

    const saveCurrentTemplate = () => {
      const nextList = [tpl].concat(savedList.filter(t => t.id !== tpl.id)).slice(0, 20);
      setSavedList(nextList);
      saveTemplates(nextList);
      setMsg("Template '" + tpl.name + "' saved locally ✓");
    };

    const duplicateTemplate = () => {
      const copy = { ...tpl, id: "tpl_" + Date.now().toString(36), name: (tpl.name + " Copy").slice(0, 48) };
      const nextList = [copy].concat(savedList).slice(0, 20);
      setSavedList(nextList);
      saveTemplates(nextList);
      commitTpl(() => copy);
      setMsg("Template duplicated.");
    };

    const exportSheetPdf = async () => {
      if (!PDF) return;
      setMsg("Rendering sheet PDF...");
      const pxPerMm = 10; // 254 DPI A4
      const c = document.createElement("canvas");
      c.width = 2100; c.height = 2970;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);

      const loadedImgMap = new Map();
      const prepSide = async sKey => {
        const arr = tpl[sKey] || [];
        for (const el of arr) {
          if (el.type === "photo" && el.src && ImgOps && (!St.isSafeLocalImageSrc || St.isSafeLocalImageSrc(el.src))) {
            try { loadedImgMap.set(el.id, await ImgOps.loadHtmlImage(el.src)); } catch (e) {}
          }
        }
      };
      await prepSide("front");
      if (includeBackOnSheet) await prepSide("back");

      const cwPx = Math.round(tpl.wMm * pxPerMm);
      const chPx = Math.round(tpl.hMm * pxPerMm);
      const frontCanvas = renderTemplateCanvas(tpl, "front", cwPx, chPx, root.AdahCodes, loadedImgMap);
      const backCanvas = includeBackOnSheet ? renderTemplateCanvas(tpl, "back", cwPx, chPx, root.AdahCodes, loadedImgMap) : null;

      const margin = 80, gap = 60;
      const cols = Math.max(1, Math.floor((c.width - 2 * margin + gap) / (cwPx + gap)));
      const perRowStartX = (c.width - (cols * cwPx + (cols - 1) * gap)) / 2;
      const totalSlots = includeBackOnSheet ? cardsPerSheet * 2 : cardsPerSheet;

      for (let i = 0; i < totalSlots; i++) {
        const col = i % cols, row = Math.floor(i / cols);
        const x = perRowStartX + col * (cwPx + gap);
        const y = 120 + row * (chPx + gap);
        if (y + chPx > c.height - 40) break;
        const srcC = (includeBackOnSheet && i % 2 === 1) ? backCanvas : frontCanvas;
        ctx.drawImage(srcC, x, y);
      }

      const jpg = await new Promise(r => c.toBlob(r, "image/jpeg", 0.93));
      const pdfBytes = await PDF.buildPdfFromJpegs([{ width: c.width, height: c.height, jpegBytes: new Uint8Array(await jpg.arrayBuffer()) }]);
      PDF.downloadPdfBytes(pdfBytes, (tpl.name || "template").toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-sheet.pdf");
      setMsg("Exported exact-scale A4 sheet PDF ✓");
    };

    const startElDrag = (e, el) => {
      if (!stageRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      setSelId(el.id);
      const rect = stageRef.current.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, ox = el.x, oy = el.y;
      let pushed = false;
      const onMove = ev => {
        if (!pushed) { setHist(St.pushSnapshotHistory); pushed = true; }
        const dxPct = ((ev.clientX - sx) / Math.max(1, rect.width)) * 100;
        const dyPct = ((ev.clientY - sy) / Math.max(1, rect.height)) * 100;
        const nx = Math.max(0, Math.min(95, snapCoord(ox + dxPct, snapGrid)));
        const ny = Math.max(0, Math.min(95, snapCoord(oy + dyPct, snapGrid)));
        patchTpl(cur => ({
          ...cur,
          [side]: (cur[side] || []).map(x => x.id === el.id ? { ...x, x: nx, y: ny } : x)
        }));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

    const aspectStyle = useMemo(() => ({
      width: "100%",
      maxWidth: 440,
      aspectRatio: tpl.wMm + " / " + tpl.hMm,
      position: "relative",
      background: tpl.bg || "#ffffff",
      border: "1.5px solid " + (tpl.borderColor || "#cbd5e1"),
      borderRadius: 8,
      overflow: "hidden",
      margin: "0 auto",
      boxShadow: "var(--paper-shadow)"
    }), [tpl.wMm, tpl.hMm, tpl.bg, tpl.borderColor]);

    return h("div", { className: "studio-panel" },
      h("input", {
        type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif", hidden: true, ref: photoInp,
        onChange: async e => {
          const f = e.target.files[0]; e.target.value = "";
          if (!f || !ImgOps || !selId) return;
          const okRaster = ImgOps.isSafeRasterFile ? await ImgOps.isSafeRasterFile(f) : ImgOps.isImg(f);
          if (!okRaster) { setMsg("Only safe raster images (JPG, PNG, WebP) allowed."); return; }
          const u = URL.createObjectURL(f);
          updateSel({ src: u });
        }
      }),
      h("input", {
        type: "file", accept: "application/json,.json", hidden: true, ref: importJsonInp,
        onChange: async e => {
          const f = e.target.files[0]; e.target.value = "";
          if (!f) return;
          if (f.size > 2 * 1024 * 1024) { setMsg("Template JSON too large."); return; }
          try {
            const safeTpl = sanitizeImportedTemplate(JSON.parse(await f.text()));
            if (!safeTpl) { setMsg("Invalid template JSON schema."); return; }
            commitTpl(() => safeTpl);
            setMsg("Template imported (sanitized) ✓");
          } catch (er) { setMsg("JSON parse failed."); }
        }
      }),

      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
        h("div", null,
          h("strong", null, "Template Studio & Authorized Custom ID Designer"),
          h("div", { className: "note" }, "Blank & authorized custom organization/event badges only — never forge government IDs.")
        ),
        h("div", { className: "btns" },
          h("button", { className: "sm", onClick: undo, disabled: !hist.past.length }, I.undo || "Undo"),
          h("button", { className: "sm", onClick: redo, disabled: !hist.future.length }, I.redo || "Redo"),
          h("button", { className: "sm", onClick: saveCurrentTemplate }, I.save || null, "Save"),
          h("button", { className: "sm", onClick: duplicateTemplate }, I.dup || null, "Duplicate"),
          h("button", { className: "sm p", onClick: exportSheetPdf }, I.pdf || null, "Export Sheet PDF")
        )
      ),

      msg && h("div", { className: "busy-bar", role: "status" }, msg),

      h("div", { className: "ctrl", style: { borderTop: "none" } },
        h("label", { className: "pdf-field" },
          h("span", null, "Load:"),
          h("select", {
            value: tpl.id,
            onChange: e => {
              const found = savedList.find(x => x.id === e.target.value);
              if (found) commitTpl(() => found);
            }
          }, savedList.map(t => h("option", { key: t.id, value: t.id }, t.name)))
        ),
        h("label", { className: "pdf-field" },
          h("span", null, "Preset:"),
          h("select", {
            value: tpl.preset || "custom",
            onChange: e => {
              const spec = PRESET_SPECS[e.target.value];
              commitTpl(c => ({ ...c, preset: e.target.value, wMm: spec ? spec.wMm : c.wMm, hMm: spec ? spec.hMm : c.hMm }));
            }
          }, Object.keys(PRESET_SPECS).map(k => h("option", { key: k, value: k }, PRESET_SPECS[k].label)))
        ),
        h("div", { className: "btn-group" },
          h("button", { className: "sm " + (side === "front" ? "p" : ""), onClick: () => setSide("front") }, "Front"),
          h("button", { className: "sm " + (side === "back" ? "p" : ""), onClick: () => setSide("back") }, "Back")
        ),
        h("label", { className: "chk" }, h("input", { type: "checkbox", checked: snapGrid, onChange: e => setSnapGrid(e.target.checked) }), "Snap Grid"),
        h("label", { className: "chk" }, h("input", { type: "checkbox", checked: showGuides, onChange: e => setShowGuides(e.target.checked) }), "Center Guides")
      ),

      h("div", { className: "ctrl" },
        h("button", { className: "sm", onClick: () => addElement("text") }, "+ Text"),
        h("button", { className: "sm", onClick: () => addElement("photo") }, "+ Photo Box"),
        h("button", { className: "sm", onClick: () => addElement("shape") }, "+ Shape"),
        h("button", { className: "sm", onClick: () => addElement("qr") }, "+ QR Block"),
        h("button", { className: "sm", onClick: () => {
          const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: "application/json" });
          const u = URL.createObjectURL(blob);
          const a = document.createElement("a"); a.href = u; a.download = "template.json"; a.click();
          setTimeout(() => URL.revokeObjectURL(u), 5000);
        } }, "Export JSON"),
        h("button", { className: "sm", onClick: () => importJsonInp.current && importJsonInp.current.click() }, "Import JSON"),
        h("label", { className: "pdf-field", style: { flex: "0 1 130px" } },
          h("span", null, "Sheet Qty:"),
          h("input", { type: "number", min: 1, max: 10, value: cardsPerSheet, onChange: e => setCardsPerSheet(Math.max(1, Math.min(10, +e.target.value || 1))) })
        ),
        h("label", { className: "chk" }, h("input", { type: "checkbox", checked: includeBackOnSheet, onChange: e => setIncludeBackOnSheet(e.target.checked) }), "Pair Front+Back")
      ),

      h("div", { className: "scanner-grid" },
        h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
          h("label", { className: "pdf-field" }, h("span", null, "Name:"), h("input", { type: "text", value: tpl.name, onChange: e => commitTpl(c => ({ ...c, name: e.target.value })) })),
          h("div", { className: "ctrl" },
            h("span", null, "BG:"), h("input", { type: "color", value: tpl.bg || "#ffffff", onChange: e => commitTpl(c => ({ ...c, bg: e.target.value })) }),
            h("span", null, "W mm:"), h("input", { type: "number", min: 30, max: 250, value: tpl.wMm, style: { width: 64 }, onChange: e => commitTpl(c => ({ ...c, wMm: +e.target.value || 85.6 })) }),
            h("span", null, "H mm:"), h("input", { type: "number", min: 30, max: 320, value: tpl.hMm, style: { width: 64 }, onChange: e => commitTpl(c => ({ ...c, hMm: +e.target.value || 54 })) })
          ),
          selEl ? h("div", { className: "studio-panel" },
            h("strong", { style: { fontSize: 12.5 } }, "Selected Layer (" + selEl.type.toUpperCase() + ")"),
            selEl.type === "text" && h("textarea", { rows: 2, value: selEl.text || "", onChange: e => updateSel({ text: e.target.value }) }),
            selEl.type === "qr" && h("input", { type: "text", value: selEl.payload || "", placeholder: "QR payload", onChange: e => updateSel({ payload: e.target.value }) }),
            selEl.type === "photo" && h("button", { className: "sm p", onClick: () => photoInp.current && photoInp.current.click() }, "Upload Photo into Box"),
            h("div", { className: "ctrl" },
              h("span", null, "W%:"), h("input", { type: "number", min: 5, max: 100, value: Math.round(selEl.w), style: { width: 56 }, onChange: e => updateSel({ w: +e.target.value || 20 }) }),
              h("span", null, "H%:"), h("input", { type: "number", min: 5, max: 100, value: Math.round(selEl.h), style: { width: 56 }, onChange: e => updateSel({ h: +e.target.value || 15 }) }),
              selEl.type === "text" && h("input", { type: "color", value: selEl.color || "#0f172a", onChange: e => updateSel({ color: e.target.value }) }),
              selEl.type === "shape" && h("input", { type: "color", value: selEl.fill || "#dbeafe", onChange: e => updateSel({ fill: e.target.value }) })
            ),
            h("div", { className: "btns" },
              h("button", { className: "sm", onClick: () => moveLayer(-1) }, "Back ↓"),
              h("button", { className: "sm", onClick: () => moveLayer(1) }, "Front ↑"),
              h("button", { className: "sm danger", onClick: deleteSel }, "Delete Layer")
            )
          ) : h("span", { className: "note" }, "Click or drag any element on the canvas to reposition and edit.")
        ),

        h("div", { ref: stageRef, style: aspectStyle, onClick: () => setSelId("") },
          showGuides && h("div", { style: { position: "absolute", left: "50%", top: 0, bottom: 0, borderLeft: "1px dashed rgba(37,99,235,.4)", pointerEvents: "none" } }),
          showGuides && h("div", { style: { position: "absolute", top: "50%", left: 0, right: 0, borderTop: "1px dashed rgba(37,99,235,.4)", pointerEvents: "none" } }),
          elements.map(el => {
            const isSel = el.id === selId;
            const common = {
              key: el.id,
              onPointerDown: e => startElDrag(e, el),
              style: {
                position: "absolute",
                left: el.x + "%",
                top: el.y + "%",
                width: el.w + "%",
                height: el.h + "%",
                cursor: "move",
                touchAction: "none",
                outline: isSel ? "2px dashed #2563eb" : undefined,
                boxSizing: "border-box"
              }
            };
            if (el.type === "shape") {
              return h("div", { ...common, style: { ...common.style, background: el.fill || "transparent", border: el.stroke && el.stroke !== "none" ? ("1.5px solid " + el.stroke) : undefined } });
            }
            if (el.type === "photo") {
              const safeSrc = (el.src && (!St.isSafeLocalImageSrc || St.isSafeLocalImageSrc(el.src))) ? el.src : "";
              return h("div", { ...common, style: { ...common.style, background: "#e2e8f0", border: "1px solid #94a3b8", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, overflow: "hidden" } },
                safeSrc ? h("img", { src: safeSrc, alt: "Template photo", style: { width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" } }) : (el.label || "PHOTO")
              );
            }
            if (el.type === "qr") {
              return h("div", { ...common, style: { ...common.style, background: "#fff", border: "1px solid #0f172a", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 700 } }, "QR: " + (el.payload || "").slice(0, 10));
            }
            return h("div", {
              ...common,
              style: {
                ...common.style,
                color: el.color || "#0f172a",
                fontSize: (el.fontSize || 12) + "px",
                fontWeight: el.bold ? 700 : 500,
                whiteSpace: "pre-wrap",
                lineHeight: 1.2
              }
            }, el.text || "");
          })
        )
      )
    );
  }

  return {
    PRESET_SPECS,
    makeStarterTemplate,
    sanitizeImportedTemplate,
    TemplateDesignerStudio
  };
});
