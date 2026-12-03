(function (root) {
  "use strict";

  const React = root.React;
  const h = React.createElement;
  const { useState, useRef, useEffect, useCallback } = React;

  const STAMPS_LIST = [
    { label: "APPROVED", color: "#15803d" },
    { label: "VERIFIED", color: "#1d4ed8" },
    { label: "CONFIDENTIAL", color: "#b91c1c" },
    { label: "PAID", color: "#0f766e" },
    { label: "DRAFT", color: "#64748b" }
  ];

  let annotUidSeq = 1;
  const nextAnnotId = () => "an_" + Date.now().toString(36) + "_" + (annotUidSeq++);

  function makeStampDataUrl(label, color) {
    const c = document.createElement("canvas");
    c.width = 440; c.height = 130;
    const ctx = c.getContext("2d");
    ctx.strokeStyle = color || "#15803d";
    ctx.fillStyle = color || "#15803d";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 424, 114);
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 408, 98);
    ctx.font = "900 44px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 220, 67);
    const url = c.toDataURL("image/png");
    c.width = 0; c.height = 0;
    return url;
  }

  // Shared 2D canvas renderer for annotations (used in composite JPEG compression, Print & PDF->Image export)
  async function drawAnnotationsTo2dCanvas(ctx, w, h, annots) {
    if (!annots || !annots.length) return;
    for (const a of annots) {
      ctx.save();
      ctx.globalAlpha = typeof a.opacity === "number" ? a.opacity : 1;
      const col = a.color || "#000000";
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      const x = (a.x || 0) * w, y = (a.y || 0) * h;
      const aw = (a.w || 0.2) * w, ah = (a.h || 0.05) * h;
      const scaleF = w / 595.28;

      if (a.type === "highlight") {
        ctx.globalAlpha = typeof a.opacity === "number" ? a.opacity : 0.35;
        ctx.fillRect(x, y, aw, ah);
      } else if (a.type === "underline") {
        ctx.lineWidth = Math.max(1.5, (a.strokeWidth || 2) * scaleF);
        ctx.beginPath(); ctx.moveTo(x, y + ah); ctx.lineTo(x + aw, y + ah); ctx.stroke();
      } else if (a.type === "strike") {
        ctx.lineWidth = Math.max(1.5, (a.strokeWidth || 2) * scaleF);
        ctx.beginPath(); ctx.moveTo(x, y + ah / 2); ctx.lineTo(x + aw, y + ah / 2); ctx.stroke();
      } else if (a.type === "rect") {
        ctx.lineWidth = Math.max(1.5, (a.strokeWidth || 2) * scaleF);
        if (a.fillColor) {
          ctx.save();
          ctx.globalAlpha = (a.opacity || 1) * 0.25;
          ctx.fillStyle = a.fillColor;
          ctx.fillRect(x, y, aw, ah);
          ctx.restore();
        }
        ctx.strokeRect(x, y, aw, ah);
      } else if (a.type === "circle") {
        ctx.lineWidth = Math.max(1.5, (a.strokeWidth || 2) * scaleF);
        ctx.beginPath();
        ctx.ellipse(x + aw / 2, y + ah / 2, Math.max(2, aw / 2), Math.max(2, ah / 2), 0, 0, Math.PI * 2);
        if (a.fillColor) {
          ctx.save();
          ctx.globalAlpha = (a.opacity || 1) * 0.25;
          ctx.fillStyle = a.fillColor;
          ctx.fill();
          ctx.restore();
        }
        ctx.stroke();
      } else if (a.type === "line" || a.type === "arrow") {
        const x1 = (a.x1 !== undefined ? a.x1 : a.x) * w;
        const y1 = (a.y1 !== undefined ? a.y1 : a.y) * h;
        const x2 = (a.x2 !== undefined ? a.x2 : (a.x + a.w)) * w;
        const y2 = (a.y2 !== undefined ? a.y2 : (a.y + a.h)) * h;
        const sw = Math.max(1.5, (a.strokeWidth || 2.5) * scaleF);
        ctx.lineWidth = sw;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (a.type === "arrow") {
          const ang = Math.atan2(y2 - y1, x2 - x1);
          const hl = Math.max(10, sw * 4.2);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 + hl * Math.cos(ang + Math.PI * 0.82), y2 + hl * Math.sin(ang + Math.PI * 0.82));
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 + hl * Math.cos(ang - Math.PI * 0.82), y2 + hl * Math.sin(ang - Math.PI * 0.82));
          ctx.stroke();
        }
      } else if (a.type === "draw" && Array.isArray(a.points) && a.points.length >= 2) {
        ctx.lineWidth = Math.max(1.5, (a.strokeWidth || 2.5) * scaleF);
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.beginPath();
        a.points.forEach((pt, idx) => idx === 0 ? ctx.moveTo(pt[0] * w, pt[1] * h) : ctx.lineTo(pt[0] * w, pt[1] * h));
        ctx.stroke();
      } else if (a.type === "text" && a.text) {
        const fpx = Math.max(8, (a.fontSize || 16) * scaleF);
        const fam = a.fontFamily === "serif" ? "Georgia, serif"
          : a.fontFamily === "mono" ? '"Courier New", monospace'
          : 'system-ui, -apple-system, "Noto Sans Devanagari", sans-serif';
        ctx.font = (a.italic ? "italic " : "") + (a.bold ? "700 " : "400 ") + fpx + "px " + fam;
        const maxTextW = Math.max(20, aw - 6 * scaleF);
        const wrapped = [];
        for (const para of String(a.text).split(/\r?\n/)) {
          if (!para) { wrapped.push(""); continue; }
          let line = "";
          for (const word of para.split(" ")) {
            const test = line ? line + " " + word : word;
            if (ctx.measureText(test).width <= maxTextW) line = test;
            else {
              if (line) { wrapped.push(line); line = ""; }
              if (ctx.measureText(word).width <= maxTextW) line = word;
              else {
                let chunk = "";
                for (const ch of Array.from(word)) {
                  if (ctx.measureText(chunk + ch).width > maxTextW && chunk) { wrapped.push(chunk); chunk = ch; }
                  else chunk += ch;
                }
                line = chunk;
              }
            }
          }
          if (line) wrapped.push(line);
        }
        const lh = fpx * 1.25;
        const boxH = Math.max(ah, wrapped.length * lh + 6 * scaleF);
        if (a.bgColor) {
          ctx.save(); ctx.fillStyle = a.bgColor; ctx.fillRect(x, y, aw, boxH); ctx.restore();
        }
        ctx.fillStyle = col;
        ctx.textBaseline = "top";
        ctx.textAlign = a.align === "center" ? "center" : a.align === "right" ? "right" : "left";
        const drawX = a.align === "center" ? x + aw / 2 : a.align === "right" ? x + aw - 3 * scaleF : x + 3 * scaleF;
        wrapped.forEach((ln, idx) => {
          ctx.fillText(ln, drawX, y + 3 * scaleF + idx * lh);
        });
      } else if ((a.type === "image" || a.type === "signature" || a.type === "stamp") && a.src) {
        try {
          const im = await new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = a.src;
          });
          ctx.drawImage(im, x, y, aw, ah);
        } catch (e) {}
      }
      ctx.restore();
    }
  }

  function SignatureModal({ onSave, onCancel }) {
    const I = (root.AdahState && root.AdahState.I) || {};
    const cvRef = useRef(null);
    const drawing = useRef(false);
    const leavingRef = useRef(false);
    const exitT = useRef(0);
    const onCancelRef = useRef(onCancel); onCancelRef.current = onCancel;
    const [leaving, setLeaving] = useState(false);
    const [hasInk, setHasInk] = useState(false);
    const [penColor, setPenColor] = useState("#0f172a");
    const [penSize, setPenSize] = useState(3);
    const [typedName, setTypedName] = useState("");
    const [sigMode, setSigMode] = useState("draw");

    const exitModal = useCallback(fn => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      clearTimeout(exitT.current);
      const reduced = !!(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      if (reduced) { fn(); return; }
      setLeaving(true);
      exitT.current = setTimeout(fn, 140);
    }, []);

    useEffect(() => () => clearTimeout(exitT.current), []);

    useEffect(() => {
      const c = cvRef.current;
      if (!c) return;
      c.width = 480; c.height = 180;
      setHasInk(false);
    }, [sigMode]);

    useEffect(() => {
      const onKey = e => { if (e.key === "Escape") { e.preventDefault(); exitModal(() => onCancelRef.current()); } };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [exitModal]);

    const ptOf = e => {
      const r = cvRef.current.getBoundingClientRect();
      return [(e.clientX - r.left) * (480 / r.width), (e.clientY - r.top) * (180 / r.height)];
    };

    const down = e => {
      if (sigMode !== "draw") return;
      e.preventDefault();
      drawing.current = true;
      setHasInk(true);
      const ctx = cvRef.current.getContext("2d");
      ctx.strokeStyle = penColor;
      ctx.lineWidth = penSize;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      const [x, y] = ptOf(e);
      ctx.beginPath(); ctx.moveTo(x, y);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {}
    };
    const move = e => {
      if (!drawing.current) return;
      const ctx = cvRef.current.getContext("2d");
      const [x, y] = ptOf(e);
      ctx.lineTo(x, y);
      ctx.stroke();
    };
    const up = () => { drawing.current = false; };
    const clearSig = () => {
      if (!cvRef.current) return;
      cvRef.current.getContext("2d").clearRect(0, 0, 480, 180);
      setHasInk(false);
    };

    const handleSave = () => {
      if (sigMode === "type") {
        if (!typedName.trim()) return;
        const c = document.createElement("canvas");
        c.width = 480; c.height = 140;
        const ctx = c.getContext("2d");
        ctx.fillStyle = penColor;
        ctx.font = 'italic 700 54px Georgia, "Times New Roman", serif';
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(typedName.trim(), 240, 72);
        const url = c.toDataURL("image/png");
        c.width = 0; c.height = 0;
        exitModal(() => onSave(url));
      } else {
        if (!cvRef.current || !hasInk) return;
        const url = cvRef.current.toDataURL("image/png");
        exitModal(() => onSave(url));
      }
    };

    const canSave = sigMode === "type" ? !!typedName.trim() : hasInk;

    return h("div", { className: "pdf-modal-back" + (leaving ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "Create signature", onClick: e => { if (e.target === e.currentTarget) exitModal(() => onCancelRef.current()); } },
      h("div", { className: "pdf-modal" },
        h("h3", null, I.signature || I.edit || null, " Signature Pad"),
        h("div", { className: "ed-tabs" },
          h("button", { className: sigMode === "draw" ? "p sm" : "sm", onClick: () => setSigMode("draw") }, I.edit || null, "Draw Signature"),
          h("button", { className: sigMode === "type" ? "p sm" : "sm", onClick: () => setSigMode("type") }, I.textType || null, "Type Signature")
        ),
        sigMode === "draw"
          ? h("canvas", {
              ref: cvRef,
              className: "sig-canvas",
              onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up
            })
          : h(React.Fragment, null,
              h("input", {
                type: "text",
                placeholder: "Type full name for cursive signature...",
                value: typedName,
                onChange: e => setTypedName(e.target.value),
                style: { width: "100%", fontStyle: "italic", fontFamily: "Georgia, serif", fontSize: 18 }
              }),
              h("div", { className: "sig-preview", style: { color: penColor } }, typedName.trim() || "Signature Preview")
            ),
        h("div", { className: "ctrl" },
          h("span", { className: "note" }, "Ink:"),
          ["#0f172a", "#1d4ed8", "#b91c1c"].map(col => h("button", {
            key: col,
            className: "swatch" + (penColor === col ? " on" : ""),
            style: { backgroundColor: col },
            "aria-label": "Signature color " + col,
            onClick: () => setPenColor(col)
          })),
          sigMode === "draw" && h(React.Fragment, null,
            h("span", null, "Pen:"),
            h("input", { "aria-label": "Signature pen thickness", type: "range", min: 1.5, max: 7, step: 0.5, value: penSize, onChange: e => setPenSize(+e.target.value), style: { flex: "1 1 70px", minWidth: 70 } }),
            h("button", { className: "sm", style: { marginLeft: "auto" }, onClick: clearSig }, "Clear")
          )
        ),
        h("div", { className: "edr", style: { justifyContent: "flex-end" } },
          h("button", { onClick: () => exitModal(() => onCancelRef.current()) }, "Cancel"),
          h("button", { className: "p", disabled: !canSave, onClick: handleSave }, I.check || null, " Insert Signature")
        )
      )
    );
  }

  function AnnotationLayer({
    pageW, pageH, pagePtW, annots, tool, toolStyle, selectedId,
    searchHits, onSelect, onAdd, onBeginChange, onUpdate, onDelete
  }) {
    const layerRef = useRef(null);
    const dragRef = useRef(null);
    const [draftShape, setDraftShape] = useState(null);

    const toNorm = (clientX, clientY) => {
      const r = layerRef.current.getBoundingClientRect();
      return [
        Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))),
        Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)))
      ];
    };

    const startLayerPointer = e => {
      if (tool === "select") {
        if (e.target === layerRef.current) onSelect(null);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const [nx, ny] = toNorm(e.clientX, e.clientY);

      if (tool === "text") {
        const item = {
          id: nextAnnotId(),
          type: "text",
          x: Math.min(0.75, nx),
          y: Math.min(0.92, ny),
          w: 0.28,
          h: 0.06,
          text: "New Text",
          fontSize: toolStyle.fontSize || 16,
          fontFamily: toolStyle.fontFamily || "sans",
          color: toolStyle.color || "#000000",
          bold: !!toolStyle.bold,
          italic: !!toolStyle.italic,
          align: toolStyle.align || "left",
          opacity: toolStyle.opacity ?? 1
        };
        onAdd(item);
        return;
      }

      if (tool === "draw") {
        const draft = {
          id: nextAnnotId(),
          type: "draw",
          points: [[nx, ny]],
          color: toolStyle.color || "#1d4ed8",
          strokeWidth: toolStyle.strokeWidth || 2.5,
          opacity: toolStyle.opacity ?? 1
        };
        dragRef.current = { kind: "draw", draft };
        setDraftShape(draft);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {}
        return;
      }

      if (["highlight", "underline", "strike", "rect", "circle", "line", "arrow"].includes(tool)) {
        const draft = {
          id: nextAnnotId(),
          type: tool,
          x: nx, y: ny, w: 0.01, h: 0.01,
          x1: nx, y1: ny, x2: nx, y2: ny,
          color: tool === "highlight" ? (toolStyle.highlightColor || "#facc15") : (toolStyle.color || "#1d4ed8"),
          strokeWidth: toolStyle.strokeWidth || 2.5,
          opacity: tool === "highlight" ? 0.38 : (toolStyle.opacity ?? 1)
        };
        dragRef.current = { kind: "shape", sx: nx, sy: ny, draft };
        setDraftShape(draft);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {}
      }
    };

    const moveLayerPointer = e => {
      const dr = dragRef.current;
      if (!dr) return;
      const [nx, ny] = toNorm(e.clientX, e.clientY);
      if (dr.kind === "draw") {
        const pts = dr.draft.points;
        const last = pts[pts.length - 1];
        if (Math.hypot(nx - last[0], ny - last[1]) > 0.004) {
          dr.draft = { ...dr.draft, points: pts.concat([[nx, ny]]) };
          setDraftShape(dr.draft);
        }
      } else if (dr.kind === "shape") {
        const x = Math.min(dr.sx, nx), y = Math.min(dr.sy, ny);
        const w = Math.max(0.015, Math.abs(nx - dr.sx));
        const h = Math.max(0.012, Math.abs(ny - dr.sy));
        dr.draft = { ...dr.draft, x, y, w, h, x2: nx, y2: ny };
        setDraftShape(dr.draft);
      } else if (dr.kind === "move") {
        const dx = nx - dr.sx, dy = ny - dr.sy;
        if (!dr.moved && Math.hypot(dx, dy) > 0.003) {
          dr.moved = true;
          if (onBeginChange) onBeginChange();
        }
        if (!dr.moved) return;
        const orig = dr.orig;
        const clamp01 = v => Math.max(0, Math.min(1, v));
        if (orig.type === "line" || orig.type === "arrow") {
          const minDx = -Math.min(orig.x1, orig.x2), maxDx = 1 - Math.max(orig.x1, orig.x2);
          const minDy = -Math.min(orig.y1, orig.y2), maxDy = 1 - Math.max(orig.y1, orig.y2);
          const cdx = Math.max(minDx, Math.min(maxDx, dx));
          const cdy = Math.max(minDy, Math.min(maxDy, dy));
          onUpdate(orig.id, { x1: orig.x1 + cdx, y1: orig.y1 + cdy, x2: orig.x2 + cdx, y2: orig.y2 + cdy });
        } else if (orig.type === "draw") {
          let pMinX = 1, pMaxX = 0, pMinY = 1, pMaxY = 0;
          orig.points.forEach(p => { if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0]; if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1]; });
          const cdx = Math.max(-pMinX, Math.min(1 - pMaxX, dx));
          const cdy = Math.max(-pMinY, Math.min(1 - pMaxY, dy));
          onUpdate(orig.id, { points: orig.points.map(p => [clamp01(p[0] + cdx), clamp01(p[1] + cdy)]) });
        } else {
          onUpdate(orig.id, {
            x: Math.max(0, Math.min(1 - (orig.w || 0.05), orig.x + dx)),
            y: Math.max(0, Math.min(1 - (orig.h || 0.02), orig.y + dy))
          });
        }
      } else if (dr.kind === "resize") {
        if (!dr.moved) {
          dr.moved = true;
          if (onBeginChange) onBeginChange();
        }
        const orig = dr.orig;
        const nw = Math.max(0.03, Math.min(1 - orig.x, nx - orig.x));
        const nh = Math.max(0.02, Math.min(1 - orig.y, ny - orig.y));
        onUpdate(orig.id, { w: nw, h: nh });
      }
    };

    const upLayerPointer = () => {
      const dr = dragRef.current;
      dragRef.current = null;
      if (!dr) return;
      if (dr.kind === "draw" && dr.draft.points.length >= 2) {
        onAdd(dr.draft);
      } else if (dr.kind === "shape") {
        const d = dr.draft;
        const dist = (d.type === "line" || d.type === "arrow") ? Math.hypot(d.x2 - d.x1, d.y2 - d.y1) : Math.hypot(d.w, d.h);
        if (dist > 0.02) onAdd(d);
      }
      setDraftShape(null);
    };

    const startAnnotMove = (e, a) => {
      if (tool !== "select") return;
      e.preventDefault();
      e.stopPropagation();
      onSelect(a.id);
      const [nx, ny] = toNorm(e.clientX, e.clientY);
      dragRef.current = { kind: "move", sx: nx, sy: ny, orig: a, moved: false };
      try { layerRef.current.setPointerCapture(e.pointerId); } catch (er) {}
    };

    const startAnnotResize = (e, a) => {
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = { kind: "resize", orig: a, moved: false };
      try { layerRef.current.setPointerCapture(e.pointerId); } catch (er) {}
    };

    const pxScale = pageW / Math.max(1, pagePtW || 595.28);
    const allItems = draftShape ? annots.concat([draftShape]) : annots;

    const svgItems = [];
    const domItems = [];

    allItems.forEach(a => {
      const isSel = a.id === selectedId;
      if (a.type === "draw" && Array.isArray(a.points)) {
        const ptsAttr = a.points.map(p => (p[0] * pageW).toFixed(1) + "," + (p[1] * pageH).toFixed(1)).join(" ");
        let bx0 = pageW, bx1 = 0, by0 = pageH, by1 = 0;
        if (isSel) {
          a.points.forEach(p => {
            const px = p[0] * pageW, py = p[1] * pageH;
            if (px < bx0) bx0 = px; if (px > bx1) bx1 = px;
            if (py < by0) by0 = py; if (py > by1) by1 = py;
          });
        }
        svgItems.push(h("g", {
          key: a.id,
          style: { pointerEvents: tool === "select" ? "stroke" : "none", cursor: tool === "select" ? "move" : "crosshair" },
          onPointerDown: e => startAnnotMove(e, a)
        },
          h("polyline", {
            points: ptsAttr,
            fill: "none",
            stroke: a.color || "#1d4ed8",
            strokeWidth: Math.max(1.5, (a.strokeWidth || 2.5) * pxScale),
            strokeLinecap: "round",
            strokeLinejoin: "round",
            opacity: a.opacity ?? 1
          }),
          isSel && h("rect", { className: "sel-ring", x: Math.max(0, bx0 - 4), y: Math.max(0, by0 - 4), width: Math.max(10, bx1 - bx0 + 8), height: Math.max(10, by1 - by0 + 8), rx: 3 })
        ));
      } else if (a.type === "line" || a.type === "arrow") {
        const x1 = (a.x1 !== undefined ? a.x1 : a.x) * pageW;
        const y1 = (a.y1 !== undefined ? a.y1 : a.y) * pageH;
        const x2 = (a.x2 !== undefined ? a.x2 : (a.x + a.w)) * pageW;
        const y2 = (a.y2 !== undefined ? a.y2 : (a.y + a.h)) * pageH;
        const sw = Math.max(1.5, (a.strokeWidth || 2.5) * pxScale);
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const hl = Math.max(10, sw * 4.2);
        svgItems.push(h("g", {
          key: a.id,
          opacity: a.opacity ?? 1,
          style: { pointerEvents: tool === "select" ? "stroke" : "none", cursor: tool === "select" ? "move" : "crosshair" },
          onPointerDown: e => startAnnotMove(e, a)
        },
          h("line", { x1, y1, x2, y2, stroke: a.color || "#1d4ed8", strokeWidth: sw, strokeLinecap: "round" }),
          a.type === "arrow" && h("path", {
            d: `M ${x2} ${y2} L ${x2 + hl * Math.cos(ang + Math.PI * 0.82)} ${y2 + hl * Math.sin(ang + Math.PI * 0.82)} M ${x2} ${y2} L ${x2 + hl * Math.cos(ang - Math.PI * 0.82)} ${y2 + hl * Math.sin(ang - Math.PI * 0.82)}`,
            stroke: a.color || "#1d4ed8", strokeWidth: sw, strokeLinecap: "round", fill: "none"
          }),
          isSel && h("rect", { className: "sel-ring", x: Math.min(x1, x2) - 4, y: Math.min(y1, y2) - 4, width: Math.max(10, Math.abs(x2 - x1) + 8), height: Math.max(10, Math.abs(y2 - y1) + 8), rx: 3 })
        ));
      } else if (a.type === "rect" || a.type === "circle" || a.type === "highlight" || a.type === "underline" || a.type === "strike") {
        const styleBox = {
          left: (a.x * 100) + "%",
          top: (a.y * 100) + "%",
          width: (a.w * 100) + "%",
          height: (a.h * 100) + "%",
          opacity: a.opacity ?? 1
        };
        let innerStyle = {};
        if (a.type === "highlight") innerStyle = { backgroundColor: a.color || "#facc15" };
        else if (a.type === "underline") innerStyle = { borderBottom: `${Math.max(2, (a.strokeWidth || 2) * pxScale)}px solid ${a.color || "#b91c1c"}` };
        else if (a.type === "strike") innerStyle = { background: `linear-gradient(transparent 46%, ${a.color || "#b91c1c"} 46%, ${a.color || "#b91c1c"} 54%, transparent 54%)` };
        else if (a.type === "rect") innerStyle = { border: `${Math.max(1.5, (a.strokeWidth || 2) * pxScale)}px solid ${a.color || "#1d4ed8"}`, backgroundColor: a.fillColor ? a.fillColor : "transparent" };
        else if (a.type === "circle") innerStyle = { border: `${Math.max(1.5, (a.strokeWidth || 2) * pxScale)}px solid ${a.color || "#1d4ed8"}`, borderRadius: "999px", backgroundColor: a.fillColor ? a.fillColor : "transparent" };

        domItems.push(h("div", {
          key: a.id,
          className: "pdf-annot-box" + (isSel ? " sel" : ""),
          tabIndex: 0,
          role: "button",
          "aria-label": a.type + " annotation",
          style: { ...styleBox, ...innerStyle, pointerEvents: tool === "select" ? "auto" : "none" },
          onPointerDown: e => startAnnotMove(e, a),
          onKeyDown: e => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onDelete(a.id); } }
        }, isSel && h("div", { className: "pdf-resize-h", onPointerDown: e => startAnnotResize(e, a) })));
      } else if (a.type === "text") {
        const fpx = Math.max(8, (a.fontSize || 16) * pxScale);
        const fam = a.fontFamily === "serif" ? "Georgia, serif"
          : a.fontFamily === "mono" ? '"Courier New", monospace'
          : 'system-ui, -apple-system, "Noto Sans Devanagari", sans-serif';
        domItems.push(h("div", {
          key: a.id,
          className: "pdf-annot-box pdf-annot-txt" + (isSel ? " sel" : ""),
          tabIndex: 0,
          role: "button",
          "aria-label": "Text annotation: " + (a.text || ""),
          style: {
            left: (a.x * 100) + "%",
            top: (a.y * 100) + "%",
            width: (a.w * 100) + "%",
            minHeight: (a.h * 100) + "%",
            fontSize: fpx + "px",
            fontFamily: fam,
            fontWeight: a.bold ? 700 : 400,
            fontStyle: a.italic ? "italic" : "normal",
            textAlign: a.align || "left",
            color: a.color || "#000000",
            backgroundColor: a.bgColor || "transparent",
            opacity: a.opacity ?? 1,
            pointerEvents: tool === "select" ? "auto" : "none"
          },
          onPointerDown: e => startAnnotMove(e, a),
          onKeyDown: e => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onDelete(a.id); } }
        }, a.text || "Text", isSel && h("div", { className: "pdf-resize-h", onPointerDown: e => startAnnotResize(e, a) })));
      } else if (a.type === "image" || a.type === "signature" || a.type === "stamp") {
        domItems.push(h("div", {
          key: a.id,
          className: "pdf-annot-box" + (isSel ? " sel" : ""),
          tabIndex: 0,
          role: "button",
          "aria-label": a.type + " annotation",
          style: {
            left: (a.x * 100) + "%",
            top: (a.y * 100) + "%",
            width: (a.w * 100) + "%",
            height: (a.h * 100) + "%",
            opacity: a.opacity ?? 1,
            pointerEvents: tool === "select" ? "auto" : "none"
          },
          onPointerDown: e => startAnnotMove(e, a),
          onKeyDown: e => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onDelete(a.id); } }
        },
          h("img", { src: a.src, alt: a.type, draggable: false, style: { width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" } }),
          isSel && h("div", { className: "pdf-resize-h", onPointerDown: e => startAnnotResize(e, a) })
        ));
      }
    });

    return h("div", {
      ref: layerRef,
      className: "pdf-annot-layer" + (tool !== "select" ? " drawing" : ""),
      onPointerDown: startLayerPointer,
      onPointerMove: moveLayerPointer,
      onPointerUp: upLayerPointer,
      onPointerCancel: upLayerPointer
    },
      (searchHits || []).map((m, idx) => h("div", {
        key: "hit_" + idx,
        className: "pdf-search-hit",
        style: { left: (m.x * 100) + "%", top: (m.y * 100) + "%", width: (m.w * 100) + "%", height: (m.h * 100) + "%" }
      })),
      svgItems.length > 0 && h("svg", {
        className: "pdf-annot-svg",
        viewBox: `0 0 ${Math.max(1, pageW)} ${Math.max(1, pageH)}`,
        preserveAspectRatio: "none"
      }, svgItems),
      domItems
    );
  }

  root.AdahPdfAnnot = {
    STAMPS_LIST,
    nextAnnotId,
    makeStampDataUrl,
    drawAnnotationsTo2dCanvas,
    SignatureModal,
    AnnotationLayer
  };
})(typeof window !== "undefined" ? window : globalThis);
