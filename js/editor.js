(function (root) {
  "use strict";

  const React = root.React;
  const ImgOps = root.AdahImg;
  const WorkerClient = root.AdahWorker;
  const I = (root.AdahState && root.AdahState.I) || {};

  const h = React.createElement;
  const { useState, useRef, useEffect, useCallback } = React;
  const ENH_OFF = ImgOps.ENH_OFF;
  const calm = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const DEFAULT_QUAD = [[0.08, 0.12], [0.92, 0.12], [0.92, 0.88], [0.08, 0.88]];
  const CORNER_NAMES = ["TL", "TR", "BR", "BL"];

  function Editor({ item, auto, aspectRatio, onDone, onCancel }) {
    const ratio = (typeof aspectRatio === "number" && aspectRatio > 0.15 && aspectRatio < 6) ? aspectRatio : (85.6 / 54);
    const outW = ratio >= 1 ? 1200 : Math.max(360, Math.round(1200 * ratio));
    const outH = ratio >= 1 ? Math.max(360, Math.round(1200 / ratio)) : 1200;
    const [img, setImg] = useState(null);
    const q4 = n => ((n % 4) + 4) % 4;
    const initP = () => {
      if (item.p) return { ...item.p, rot: q4(item.p.rot + (item.rot || 0) / 90) };
      return { rot: q4((item.rot || 0) / 90), zoom: 1, ang: 0, ox: 0, oy: 0 };
    };

    const [p, setP] = useState(initP);
    const [mode, setMode] = useState(() => (item.p && item.p.quad) ? "quad" : "crop");
    const [quad, setQuad] = useState(() => (item.p && item.p.quad) ? item.p.quad.map(pt => pt.slice()) : DEFAULT_QUAD.map(pt => pt.slice()));
    const [useQuad, setUseQuad] = useState(() => !!(item.p && item.p.quad));
    const [activeCorner, setActiveCorner] = useState(0);
    const [dragCorner, setDragCorner] = useState(-1);
    const [label, setLabel] = useState(item.label || "");
    const [leaving, setLeaving] = useState(false);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState("");
    const [edHist, setEdHist] = useState([]);
    const [splitOn, setSplitOn] = useState(false);
    const [splitPct, setSplitPct] = useState(50);
    const [showFaceBox, setShowFaceBox] = useState(false);
    const [faceBox, setFaceBox] = useState(item.faceRegion || null);
    const calcVp = () => {
      const cw = document.documentElement.clientWidth;
      const ch = document.documentElement.clientHeight;
      const maxCanvasH = ch < 520 ? Math.max(120, ch - 165) : Math.round(ch * 0.44);
      const fwByW = Math.min(cw - 24, 620);
      const fwByH = Math.round(maxCanvasH * ratio);
      const fw = Math.max(180, (ch < 520 || ratio < 1.15) ? Math.min(fwByW, fwByH) : fwByW);
      return {
        fw,
        fh: Math.round(fw / ratio),
        quadH: Math.min(Math.round(fw * 0.80), maxCanvasH, 400)
      };
    };
    const [vp, setVp] = useState(calcVp);

    const tw = useRef(0), twTo = useRef(null), exitTimerRef = useRef(0);
    const leavingRef = useRef(false);
    const onCancelRef = useRef(onCancel); onCancelRef.current = onCancel;
    const savingRef = useRef(false); savingRef.current = saving;
    const pRef = useRef(p); pRef.current = p;
    const quadRef = useRef(quad); quadRef.current = quad;
    const modeRef = useRef(mode); modeRef.current = mode;
    const dragCornerRef = useRef(-1);
    const dragPtrIdRef = useRef(null);
    const modalRef = useRef(null);
    const prevFocusRef = useRef(null);
    const cv = useRef(null);
    const qcv = useRef(null);
    const loupeRef = useRef(null);

    const pushEdUndo = useCallback(() => {
      setEdHist(st => st.slice(-14).concat([{
        p: { ...pRef.current, enh: pRef.current.enh ? { ...pRef.current.enh } : undefined },
        quad: quadRef.current.map(pt => pt.slice()),
        useQuad
      }]));
    }, [useQuad]);

    const popEdUndo = useCallback(() => {
      setEdHist(st => {
        if (!st.length) return st;
        const prev = st[st.length - 1];
        setP(prev.p);
        setQuad(prev.quad);
        setUseQuad(prev.useQuad);
        return st.slice(0, -1);
      });
    }, []);

    const stopTw = () => {
      cancelAnimationFrame(tw.current);
      const t = twTo.current;
      if (t) {
        twTo.current = null;
        pRef.current = { ...pRef.current, ...t };
        setP(q => ({ ...q, ...t }));
      }
    };

    const exit = useCallback(fn => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      cancelAnimationFrame(tw.current);
      clearTimeout(exitTimerRef.current);
      if (calm()) { fn(); return; }
      setLeaving(true);
      exitTimerRef.current = setTimeout(fn, 155);
    }, []);

    // Separate unmount-only cleanup for exit timeout so setLeaving(true) never cancels its own close callback
    useEffect(() => () => clearTimeout(exitTimerRef.current), []);

    // Accessibility: focus management, focus trap, Escape close & viewport resize listener
    useEffect(() => {
      prevFocusRef.current = document.activeElement;
      const onResize = () => setVp(calcVp());
      const onKey = e => {
        if (e.key === "Escape") { e.preventDefault(); if (!savingRef.current) exit(onCancelRef.current); return; }
        if (e.key === "Tab" && modalRef.current) {
          const focusables = modalRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]');
          if (!focusables.length) return;
          const first = focusables[0], last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      };
      window.addEventListener("resize", onResize);
      window.addEventListener("orientationchange", onResize);
      window.addEventListener("keydown", onKey);
      const focusTimer = setTimeout(() => {
        if (modalRef.current && !leavingRef.current) {
          const firstBtn = modalRef.current.querySelector("button");
          if (firstBtn) firstBtn.focus();
        }
      }, 40);
      return () => {
        clearTimeout(focusTimer);
        cancelAnimationFrame(tw.current);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("orientationchange", onResize);
        window.removeEventListener("keydown", onKey);
        if (prevFocusRef.current && typeof prevFocusRef.current.focus === "function") {
          try { prevFocusRef.current.focus(); } catch (er) {}
        }
      };
    }, [exit]);

    useEffect(() => {
      if (auto && !(item.p && item.p.enh && item.p.enh.on)) {
        setP(q => ({ ...q, enh: { ...ENH_OFF, on: true } }));
      }
    }, []);

    useEffect(() => {
      let alive = true;
      const im = new Image();
      im.onload = () => {
        if (!alive) return;
        setImg(im);
        if (auto && !(item.p && item.p.enh && item.p.enh.on) && ImgOps && ImgOps.analyzeQualityAndEnhanceParams) {
          const res = ImgOps.analyzeQualityAndEnhanceParams(im, { allowWhiteBg: false });
          setP(q => ({ ...q, enh: res.params }));
          setMsg("Smart Photo Enhancer (" + res.metrics.verdict + "): Sharp " + res.params.sharp + ", Contrast " + res.params.contrast);
        }
      };
      im.onerror = () => {
        if (alive) setMsg("Ye photo khul nahi paayi (agar HEIC hai to phone mein Screenshot/JPEG banayein).");
      };
      im.src = item.orig || item.src;
      return () => { alive = false; };
    }, [item.orig, item.src, auto]);

    // Standard/warped preview canvas (defer heavy enhance pass by 1 frame so modal/slider stays responsive)
    useEffect(() => {
      if (!img || !cv.current || mode !== "crop") return;
      const dpr = (p.enh && p.enh.on) ? 1 : Math.min(2, window.devicePixelRatio || 1);
      const c = cv.current;
      c.width = vp.fw * dpr; c.height = vp.fh * dpr;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      const effP = useQuad ? { ...p, quad } : { ...p, quad: null };
      const drawFullOrSplit = () => {
        if (splitOn && effP.enh && effP.enh.on && !effP.peek) {
          const sx = Math.round(c.width * Math.max(0.05, Math.min(0.95, splitPct / 100)));
          ctx.save();
          ctx.beginPath(); ctx.rect(0, 0, sx, c.height); ctx.clip();
          ImgOps.drawCard(ctx, img, c.width, c.height, { ...effP, enh: null, peek: true }, true, false);
          ctx.restore();
          ctx.save();
          ctx.beginPath(); ctx.rect(sx, 0, c.width - sx, c.height); ctx.clip();
          ImgOps.drawCard(ctx, img, c.width, c.height, effP, true, false);
          ctx.restore();
          ctx.save();
          ctx.strokeStyle = "#2563eb";
          ctx.lineWidth = 2 * dpr;
          ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, c.height); ctx.stroke();
          ctx.fillStyle = "rgba(15,23,42,.75)";
          ctx.fillRect(6 * dpr, 6 * dpr, 38 * dpr, 16 * dpr);
          ctx.fillRect(c.width - 44 * dpr, 6 * dpr, 38 * dpr, 16 * dpr);
          ctx.fillStyle = "#fff";
          ctx.font = "bold " + Math.round(10 * dpr) + "px system-ui, sans-serif";
          ctx.fillText("Asli", 12 * dpr, 18 * dpr);
          ctx.fillText("Clean", c.width - 39 * dpr, 18 * dpr);
          ctx.restore();
        } else {
          ImgOps.drawCard(ctx, img, c.width, c.height, effP, true, false);
        }
        if (showFaceBox && window.AdahCV && window.AdahCV.detectFaceRegion) {
          try {
            const probe = ctx.getImageData(0, 0, c.width, c.height);
            const fb = window.AdahCV.detectFaceRegion(probe.data, c.width, c.height, item.side, false);
            setFaceBox(fb && fb.found ? fb : null);
            if (fb && fb.found) {
              ctx.save();
              ctx.strokeStyle = "#10b981";
              ctx.lineWidth = 2 * dpr;
              ctx.setLineDash([5 * dpr, 3 * dpr]);
              ctx.strokeRect(fb.x * c.width, fb.y * c.height, fb.w * c.width, fb.h * c.height);
              ctx.fillStyle = "#059669";
              ctx.fillRect(fb.x * c.width, Math.max(0, fb.y * c.height - 15 * dpr), 64 * dpr, 15 * dpr);
              ctx.fillStyle = "#fff";
              ctx.font = "bold " + Math.round(9.5 * dpr) + "px system-ui, sans-serif";
              ctx.fillText("Photo Box", fb.x * c.width + 4 * dpr, Math.max(11 * dpr, fb.y * c.height - 4 * dpr));
              ctx.restore();
            }
          } catch (er) {}
        }
      };

      if (effP.enh && effP.enh.on && !effP.peek) {
        ImgOps.drawCard(ctx, img, c.width, c.height, { ...effP, enh: null, peek: true }, true, false);
        const raf = requestAnimationFrame(() => {
          if (cv.current === c) drawFullOrSplit();
        });
        return () => cancelAnimationFrame(raf);
      }
      drawFullOrSplit();
    }, [img, p, mode, useQuad, quad, vp, splitOn, splitPct, showFaceBox, item.side]);

    const getQuadLayout = useCallback(im => {
      const pad = 16;
      const aw = vp.fw - pad * 2, ah = vp.quadH - pad * 2;
      const s = Math.min(aw / im.naturalWidth, ah / im.naturalHeight);
      const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
      const ox = (vp.fw - dw) / 2, oy = (vp.quadH - dh) / 2;
      return { s, dw, dh, ox, oy };
    }, [vp]);

    // 4-Corner canvas + touch magnifier loupe
    useEffect(() => {
      if (!img || !qcv.current || mode !== "quad") return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = qcv.current;
      c.width = vp.fw * dpr; c.height = vp.quadH * dpr;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = "#181a1f";
      ctx.fillRect(0, 0, vp.fw, vp.quadH);
      const { dw, dh, ox, oy } = getQuadLayout(img);
      ctx.drawImage(img, ox, oy, dw, dh);

      const pts = quad.map(([nx, ny]) => [ox + nx * dw, oy + ny * dh]);
      ctx.fillStyle = "rgba(0,0,0,0.40)";
      ctx.beginPath();
      ctx.rect(0, 0, vp.fw, vp.quadH);
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[3][0], pts[3][1]);
      ctx.lineTo(pts[2][0], pts[2][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.closePath();
      ctx.fill("evenodd");

      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      pts.forEach(([x, y], idx) => idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
      ctx.closePath();
      ctx.stroke();

      pts.forEach(([x, y], idx) => {
        const isDrag = idx === dragCorner;
        const isSel = idx === activeCorner;
        ctx.fillStyle = isDrag ? "#f59e0b" : isSel ? "#2563eb" : "#1d4ed8";
        ctx.beginPath();
        ctx.arc(x, y, isDrag ? 13 : isSel ? 11.5 : 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = isSel ? 2.6 : 2;
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 9px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(CORNER_NAMES[idx], x, y);
      });
      ctx.restore();

      if (dragCorner >= 0 && loupeRef.current) {
        const lc = loupeRef.current;
        lc.width = 96 * dpr; lc.height = 96 * dpr;
        const lctx = lc.getContext("2d");
        const [nx, ny] = quad[dragCorner];
        const sx = nx * img.naturalWidth, sy = ny * img.naturalHeight;
        const cropR = Math.max(40, Math.min(img.naturalWidth, img.naturalHeight) * 0.08);
        lctx.save();
        lctx.beginPath();
        lctx.arc(lc.width / 2, lc.height / 2, lc.width / 2, 0, Math.PI * 2);
        lctx.clip();
        lctx.fillStyle = "#111";
        lctx.fillRect(0, 0, lc.width, lc.height);
        lctx.drawImage(img, sx - cropR, sy - cropR, cropR * 2, cropR * 2, 0, 0, lc.width, lc.height);
        lctx.strokeStyle = "rgba(255,60,60,0.9)";
        lctx.lineWidth = 1.5 * dpr;
        lctx.beginPath();
        lctx.moveTo(lc.width / 2, 0); lctx.lineTo(lc.width / 2, lc.height);
        lctx.moveTo(0, lc.height / 2); lctx.lineTo(lc.width, lc.height / 2);
        lctx.stroke();
        lctx.restore();
      }
    }, [img, mode, quad, dragCorner, activeCorner, vp, getQuadLayout]);

    // Standard crop canvas touch/mouse gestures
    useEffect(() => {
      const c = cv.current;
      if (!c || mode !== "crop") return;
      let g = null;
      const upd = f => setP(q => ({ ...q, ...f }));
      const tp = e => Array.from(e.touches).map(t => ({ x: t.clientX, y: t.clientY }));
      const begin = pts => {
        stopTw();
        const q = pRef.current;
        if (pts.length >= 2) {
          const a = pts[0], b = pts[1];
          g = { k: 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, a: Math.atan2(b.y - a.y, b.x - a.x), zoom: q.zoom, ang: q.ang };
        } else if (pts.length === 1) {
          g = { k: 1, x: pts[0].x, y: pts[0].y, ox: q.ox, oy: q.oy };
        } else g = null;
      };
      const mv = pts => {
        if (!g) return;
        if (g.k === 2 && pts.length >= 2) {
          const a = pts[0], b = pts[1], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
          const an = Math.atan2(b.y - a.y, b.x - a.x);
          let ang = g.ang + (an - g.a) * 180 / Math.PI;
          ang = ((ang + 540) % 360) - 180;
          // Wrap large pinch rotations into 90-deg rot + [-45,45] fine tilt to stay synced with slider
          let dRot = 0;
          while (ang > 45) { ang -= 90; dRot++; }
          while (ang <= -45) { ang += 90; dRot--; }
          if (dRot) {
            g.ang -= dRot * 90;
            upd({ rot: q4(pRef.current.rot + dRot), zoom: Math.max(0.2, Math.min(8, g.zoom * d / g.d)), ang });
          } else {
            upd({ zoom: Math.max(0.2, Math.min(8, g.zoom * d / g.d)), ang });
          }
        } else if (g.k === 1 && pts.length === 1) {
          upd({ ox: g.ox + (pts[0].x - g.x) / vp.fw, oy: g.oy + (pts[0].y - g.y) / vp.fh });
        }
      };
      const ts = e => { e.preventDefault(); begin(tp(e)); };
      const tm = e => {
        e.preventDefault();
        if (g && !g.pushed) { g.pushed = true; pushEdUndo(); }
        mv(tp(e));
      };
      const te = e => { e.preventDefault(); if (!e.touches.length) g = null; else begin(tp(e)); };
      const md = e => {
        begin([{ x: e.clientX, y: e.clientY }]);
        const m = ev => {
          if (g && !g.pushed && Math.hypot(ev.clientX - g.x, ev.clientY - g.y) > 2) {
            g.pushed = true;
            pushEdUndo();
          }
          mv([{ x: ev.clientX, y: ev.clientY }]);
        };
        const u = () => { g = null; window.removeEventListener("mousemove", m); window.removeEventListener("mouseup", u); };
        window.addEventListener("mousemove", m); window.addEventListener("mouseup", u);
      };
      const wh = e => { e.preventDefault(); upd({ zoom: Math.max(0.2, Math.min(8, pRef.current.zoom * (e.deltaY < 0 ? 1.08 : 0.93))) }); };
      c.addEventListener("touchstart", ts, { passive: false });
      c.addEventListener("touchmove", tm, { passive: false });
      c.addEventListener("touchend", te, { passive: false });
      c.addEventListener("touchcancel", te, { passive: false });
      c.addEventListener("mousedown", md);
      c.addEventListener("wheel", wh, { passive: false });
      return () => {
        c.removeEventListener("touchstart", ts); c.removeEventListener("touchmove", tm);
        c.removeEventListener("touchend", te); c.removeEventListener("touchcancel", te);
        c.removeEventListener("mousedown", md); c.removeEventListener("wheel", wh);
      };
    }, [mode, vp, pushEdUndo]);

    // 4-Corner pointer handling using refs & pointerId tracking
    const quadPointer = {
      onPointerDown: e => {
        if (!img || !qcv.current || modeRef.current !== "quad") return;
        if (dragCornerRef.current >= 0) return;
        e.preventDefault();
        const rect = qcv.current.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        const { dw, dh, ox, oy } = getQuadLayout(img);
        let best = -1, bestD = 42;
        quadRef.current.forEach(([nx, ny], idx) => {
          const d = Math.hypot(px - (ox + nx * dw), py - (oy + ny * dh));
          if (d < bestD) { bestD = d; best = idx; }
        });
        if (best >= 0) {
          pushEdUndo();
          dragCornerRef.current = best;
          dragPtrIdRef.current = e.pointerId;
          setActiveCorner(best);
          setDragCorner(best);
          setUseQuad(true);
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
        }
      },
      onPointerMove: e => {
        const dc = dragCornerRef.current;
        if (dc < 0 || e.pointerId !== dragPtrIdRef.current || !img || !qcv.current) return;
        const rect = qcv.current.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        const { dw, dh, ox, oy } = getQuadLayout(img);
        const nx = Math.max(0, Math.min(1, (px - ox) / dw));
        const ny = Math.max(0, Math.min(1, (py - oy) / dh));
        setQuad(old => old.map((pt, idx) => idx === dc ? [nx, ny] : pt));
      },
      onPointerUp: e => {
        if (e.pointerId !== dragPtrIdRef.current) return;
        dragCornerRef.current = -1;
        dragPtrIdRef.current = null;
        setDragCorner(-1);
      },
      onPointerCancel: e => {
        if (e.pointerId !== dragPtrIdRef.current) return;
        dragCornerRef.current = -1;
        dragPtrIdRef.current = null;
        setDragCorner(-1);
      }
    };

    const r1 = x => Math.round(x * 10) / 10;
    const baseS = r => {
      const od = r % 2 !== 0, iw = od ? img.naturalHeight : img.naturalWidth, ih = od ? img.naturalWidth : img.naturalHeight;
      return Math.min(vp.fw / iw, vp.fh / ih);
    };
    const tween = (from, to, dur) => {
      cancelAnimationFrame(tw.current); twTo.current = to;
      const keys = Object.keys(to), t0 = performance.now();
      const step = now => {
        const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3), o = {};
        keys.forEach(k => { o[k] = from[k] + (to[k] - from[k]) * e; });
        setP(q => ({ ...q, ...o }));
        if (t < 1) tw.current = requestAnimationFrame(step); else twTo.current = null;
      };
      tw.current = requestAnimationFrame(step);
    };

    const spin = d => {
      if (!img) return;
      pushEdUndo();
      const q = pRef.current, nr = (q.rot + (d > 0 ? 1 : 3)) % 4;
      if (calm() || useQuad) return setP(x => ({ ...x, rot: nr }));
      const from = { zoom: baseS(q.rot) * q.zoom / baseS(nr), ang: q.ang - d * 90 };
      setP(x => ({ ...x, rot: nr, ...from }));
      tween(from, { zoom: q.zoom, ang: q.ang }, 260);
    };

    const flip180 = () => {
      if (!img) return;
      pushEdUndo();
      setP(x => ({ ...x, rot: (x.rot + 2) % 4 }));
    };

    const reset = () => {
      pushEdUndo();
      setUseQuad(false);
      setQuad(DEFAULT_QUAD.map(pt => pt.slice()));
      const q = pRef.current;
      const blankP = x => ({ rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: null, enh: x.enh });
      if (!img || calm()) return setP(blankP);
      const tot = q.rot * 90 + q.ang, a0 = ((tot + 540) % 360) - 180;
      const from = { zoom: baseS(q.rot) * q.zoom / baseS(0), ang: a0, ox: q.ox, oy: q.oy };
      setP(x => ({ ...x, rot: 0, quad: null, ...from }));
      tween(from, { zoom: 1, ang: 0, ox: 0, oy: 0 }, 280);
    };

    const goTo = (t, dur) => {
      const q = pRef.current;
      if (!img || calm()) return setP(x => ({ ...x, ...t }));
      let a0 = q.rot * 90 + q.ang - t.rot * 90;
      a0 = t.ang + ((((a0 - t.ang) + 540) % 360) - 180);
      const from = { zoom: baseS(q.rot) * q.zoom / baseS(t.rot), ang: a0, ox: q.ox, oy: q.oy };
      setP(x => ({ ...x, rot: t.rot, ...from }));
      tween(from, { zoom: t.zoom, ang: t.ang, ox: t.ox, oy: t.oy }, dur);
    };

    const autoFit = () => {
      if (!img) return;
      let res = null;
      const enhArg = (p.enh && p.enh.on) ? p.enh : "smart";
      try {
        res = ImgOps.smartAutoCutParams
          ? ImgOps.smartAutoCutParams(img, ratio, enhArg)
          : ImgOps.autoAnalyzeParamsOnly(img, enhArg);
      } catch (e) { res = null; }
      if (!res || !res.detected) {
        setMsg("Edge / kinara clear nahi mila — haath se seedha karein ya '4 Kone' set karein.");
        return null;
      }
      pushEdUndo();
      setMsg((res.flipped180 ? "Smart Auto Cut + 180° seedha ✓" : "Smart Auto Cut lag gaya ✓") + (res.enhMetrics ? (" · " + res.enhMetrics.verdict) : ""));
      stopTw();
      const rp = res.p;
      if (rp.quad) {
        setQuad(rp.quad.map(pt => pt.slice()));
        setUseQuad(true);
        setP(q => ({ ...q, ...rp, enh: rp.enh || { ...(q.enh || ENH_OFF), on: true } }));
      } else {
        setUseQuad(false);
        if (modeRef.current === "quad") setMode("crop");
        setP(q => ({ ...q, quad: null, enh: rp.enh || { ...(q.enh || ENH_OFF), on: true } }));
        goTo({ rot: rp.rot, ang: rp.ang, zoom: rp.zoom, ox: rp.ox, oy: rp.oy }, 320);
      }
      return res;
    };

    // Current crop without enhancement, so analysis looks at what will actually be printed
    const viewCanvas = view => {
      const c = document.createElement("canvas");
      c.width = 480; c.height = Math.max(24, Math.round(480 / ratio));
      ImgOps.drawCard(c.getContext("2d", { willReadFrequently: true }), img, c.width, c.height,
        { ...view, enh: null, peek: true }, false, false);
      return c;
    };

    const analyze = () => ImgOps.analyzeQualityAndEnhanceParams(
      viewCanvas({ ...pRef.current, quad: useQuad ? quadRef.current : null }), { allowWhiteBg: false });

    const tiltFix = view => {
      if (!window.AdahCV || !window.AdahCV.estimateTiltAngle) return 0;
      const c = viewCanvas(view);
      const x = Math.round(c.width * 0.1), y = Math.round(c.height * 0.1);
      const w = c.width - 2 * x, h2 = c.height - 2 * y;
      const t = window.AdahCV.estimateTiltAngle(c.getContext("2d").getImageData(x, y, w, h2).data, w, h2);
      return t.straightenDeg || 0;
    };

    const autoStraighten = () => {
      if (!img) return;
      stopTw();
      const d = tiltFix({ ...pRef.current, quad: null });
      if (!d) { setMsg("Photo seedhi lag rahi hai (ya kinare saaf nahi hain)."); return; }
      pushEdUndo();
      setP(q => ({ ...q, ang: Math.max(-45, Math.min(45, r1(q.ang + d))) }));
      setMsg("Auto Seedha: " + r1(d) + "° ghumaya ✓");
    };

    const smartFix = () => {
      if (!img) return;
      stopTw();
      const cut = autoFit();
      let view, straight = 0;
      if (cut) {
        view = { ...cut.p, quad: cut.p.quad || null };
      } else {
        pushEdUndo();
        view = { ...pRef.current, quad: useQuad ? quadRef.current : null };
        if (!useQuad) {
          straight = tiltFix(view);
          if (straight) {
            view.ang = Math.max(-45, Math.min(45, r1(view.ang + straight)));
            setP(q => ({ ...q, ang: view.ang }));
          }
        }
      }
      const res = ImgOps.analyzeQualityAndEnhanceParams(viewCanvas(view), { allowWhiteBg: false });
      setP(q => ({ ...q, enh: res.params }));
      const warn = [];
      if (Math.max(img.naturalWidth, img.naturalHeight) < 900) warn.push("resolution kam hai");
      if (res.metrics.sharpnessScore < 7.5) warn.push("photo dhundhli hai");
      setMsg("AI Smart Fix ✓ " + (cut ? "crop + " : (straight ? "seedha + " : "kinara nahi mila, ")) + res.metrics.verdict +
        (warn.length ? " · Dhyan dein: " + warn.join(", ") + ", ho sake to dobara photo lein" : ""));
    };

    // One-tap presets keep their look but adjust to how dark or bright this photo is
    const applyPreset = base => {
      pushEdUndo();
      const a = img ? analyze().params : null;
      setE(a ? {
        ...base,
        bright: a.bright < 0 ? a.bright : Math.max(base.bright, a.bright),
        shadowGamma: a.shadowGamma
      } : base);
    };

    const nudgeActiveCorner = (dx, dy) => {
      pushEdUndo();
      setUseQuad(true);
      setQuad(old => old.map((pt, idx) => idx === activeCorner
        ? [Math.max(0, Math.min(1, pt[0] + dx)), Math.max(0, Math.min(1, pt[1] + dy))]
        : pt));
    };

    const en = p.enh || null;
    const setE = f => setP(q => ({ ...q, enh: { ...(q.enh || ENH_OFF), ...f } }));

    const fill = () => {
      if (!img) return;
      pushEdUndo();
      if (useQuad) { setP(x => ({ ...x, zoom: 1, ox: 0, oy: 0, ang: 0 })); return; }
      const odd = p.rot % 2 !== 0;
      const iw = odd ? img.naturalHeight : img.naturalWidth, ih = odd ? img.naturalWidth : img.naturalHeight;
      const a = vp.fw / iw, b = vp.fh / ih;
      const to = { zoom: Math.max(a, b) / Math.min(a, b), ox: 0, oy: 0 }, q = pRef.current;
      if (calm()) return setP(x => ({ ...x, ...to }));
      tween({ zoom: q.zoom, ox: q.ox, oy: q.oy }, to, 260);
    };

    const done = async () => {
      if (!img) return exit(onCancel);
      if (saving) return;
      setSaving(true);
      try {
        const effP = { ...p, quad: useQuad ? quad : null, peek: false };
        const srcOrig = item.orig || item.src;
        const safeRes = (WorkerClient && WorkerClient.renderCardSafe)
          ? await WorkerClient.renderCardSafe(srcOrig, img, effP, false, outW, outH)
          : await ImgOps.renderCardWithSafety(img, effP, false, outW, outH, { validateCrop: !!useQuad, targetRatio: ratio });
        const out = {
          src: safeRes.outUrl || item.src,
          orig: srcOrig,
          p: safeRes.p || effP,
          faceRegion: faceBox,
          label: label.trim().slice(0, 60),
          enhStatus: safeRes.enhStatus || "applied",
          enhMsg: safeRes.enhMsg || "",
          cropRejected: !!safeRes.cropRejected,
          cropMsg: safeRes.cropMsg || ""
        };
        exit(() => onDone(out));
      } catch (e) {
        setMsg("Save karne mein dikkat aayi: " + (e && e.message ? e.message : "unknown"));
        setSaving(false);
      }
    };

    const loupePos = (dragCorner >= 0 && img) ? (() => {
      const { dw, dh, ox, oy } = getQuadLayout(img);
      const [nx, ny] = quad[dragCorner];
      const cx = ox + nx * dw, cy = oy + ny * dh;
      const left = cx > vp.fw / 2 ? 12 : vp.fw - 108;
      const top = cy > vp.quadH / 2 ? 12 : vp.quadH - 108;
      return { left, top };
    })() : null;

    return h("div", {
      ref: modalRef,
      className: "ed" + (leaving ? " out" : ""),
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "ed-title",
      onPointerDown: stopTw,
      onClick: e => { if (e.target === e.currentTarget && !savingRef.current) exit(onCancelRef.current); }
    },
      h("div", { className: "ed-card" },
        h("h2", { id: "ed-title", className: "sr-only" }, "Card Crop and Perspective Editor"),
      h("div", { className: "ed-tabs", role: "tablist", "aria-label": "Editor mode" },
        h("button", { role: "tab", "aria-selected": mode === "crop", className: mode === "crop" ? "p" : "", onClick: () => setMode("crop") }, I.crop || null, "Seedha / Zoom"),
        h("button", { role: "tab", "aria-selected": mode === "quad", className: mode === "quad" ? "p" : "", onClick: () => { setMode("quad"); setUseQuad(true); } }, I.quad || null, "4 Kone (Perspective)")
      ),
      mode === "crop"
        ? h("div", { className: "edh" }, "Ek ungli se khiskayein, do ungli se zoom/ghoomayein. Laal lines se kinare milayein.")
        : h("div", { className: "edh" }, "Trapezium / tirchhi photo ke liye neele 4 konon (TL, TR, BR, BL) ko card ke konon par rakhein, phir 'Preview' ya 'Done' dabayein."),

      mode === "crop"
        ? h("canvas", { ref: cv, className: "edc", "aria-label": "Card crop preview canvas", style: { width: vp.fw, height: vp.fh, opacity: img ? 1 : 0 } })
        : h("div", { className: "edc-wrap", style: { width: vp.fw, height: vp.quadH } },
            h("canvas", { ref: qcv, className: "edc", "aria-label": "4-corner perspective adjustment canvas", style: { width: vp.fw, height: vp.quadH, opacity: img ? 1 : 0 }, ...quadPointer }),
            dragCorner >= 0 && h("canvas", { ref: loupeRef, className: "loupe", "aria-hidden": "true", style: loupePos })
          ),

      h("div", { className: "ed-scroll" },
      h("div", { className: "edr" },
        h("button", { className: "p", style: { flex: 1 }, disabled: !img, onClick: smartFix }, I.sparkle || null, "AI Smart Fix (sab ek saath)")
      ),
      mode === "quad" && h(React.Fragment, null,
        h("div", { className: "edr" },
          h("button", { className: "p", onClick: () => setMode("crop") }, I.check || null, "Preview dekhein"),
          h("button", { onClick: autoFit }, I.bolt || null, "Auto 4 Kone")
        ),
        h("div", { className: "edr" },
          h("button", { className: "sm", onClick: () => { pushEdUndo(); setQuad(DEFAULT_QUAD.map(pt => pt.slice())); setUseQuad(true); } }, "Kone reset"),
          h("button", { className: "sm", onClick: () => { pushEdUndo(); setUseQuad(false); setMode("crop"); } }, "4 Kone hatao")
        ),
        h("div", { className: "edr" },
          h("span", null, "Corner nudge:"),
          h("div", { className: "btn-group" },
            CORNER_NAMES.map((nm, idx) => h("button", {
              key: nm,
              className: "sm " + (activeCorner === idx ? "p" : ""),
              "aria-pressed": activeCorner === idx,
              onClick: () => setActiveCorner(idx)
            }, nm))
          ),
          h("div", { className: "nudge-pad" },
            h("button", { "aria-label": "Move corner left", title: "Left", onClick: () => nudgeActiveCorner(-0.008, 0) }, I.arrowL || "←"),
            h("button", { "aria-label": "Move corner up", title: "Up", onClick: () => nudgeActiveCorner(0, -0.008) }, I.arrowU || "↑"),
            h("button", { "aria-label": "Move corner down", title: "Down", onClick: () => nudgeActiveCorner(0, 0.008) }, I.arrowD || "↓"),
            h("button", { "aria-label": "Move corner right", title: "Right", onClick: () => nudgeActiveCorner(0.008, 0) }, I.arrowR || "→")
          )
        )
      ),

      mode === "crop" && h(React.Fragment, null,
        h("div", { className: "edr" },
          h("span", null, "Tedha: " + r1(p.ang) + "°"),
          h("button", { className: "sm", "aria-label": "Decrease tilt angle", onClick: () => { pushEdUndo(); setP(q => ({ ...q, ang: Math.max(-45, r1(q.ang - 0.5)) })); } }, "−"),
          h("input", { "aria-label": "Tilt angle degrees", type: "range", min: -45, max: 45, step: 0.1, value: Math.max(-45, Math.min(45, p.ang)), onPointerDown: pushEdUndo, onChange: e => { const v = +e.target.value; setP(q => ({ ...q, ang: v })); } }),
          h("button", { className: "sm", "aria-label": "Increase tilt angle", onClick: () => { pushEdUndo(); setP(q => ({ ...q, ang: Math.min(45, r1(q.ang + 0.5)) })); } }, "+")
        ),
        h("div", { className: "edr" },
          h("span", null, "Zoom: " + Math.round(p.zoom * 100) + "%"),
          h("input", { "aria-label": "Zoom percentage", type: "range", min: 0.2, max: 8, step: 0.01, value: Math.max(0.2, Math.min(8, p.zoom)), onPointerDown: pushEdUndo, onChange: e => { const v = +e.target.value; setP(q => ({ ...q, zoom: v })); } })
        ),
        h("div", { className: "edr" },
          h("button", { "aria-label": "Rotate left 90 degrees", onClick: () => spin(-1) }, I.rotL || null, "−90°"),
          h("button", { "aria-label": "Rotate right 90 degrees", onClick: () => spin(1) }, I.rotR || null, "+90°"),
          h("button", { "aria-label": "Flip 180 degrees", onClick: flip180 }, I.flip180 || null, "180°"),
          h("button", { onClick: fill }, "Box bhar do")
        ),
        h("div", { className: "edr" },
          h("button", { onClick: autoFit }, I.bolt || null, "Auto crop"),
          h("button", { onClick: autoStraighten }, "Auto Seedha"),
          h("button", { onClick: reset }, "Reset"),
          h("button", { onClick: popEdUndo, disabled: !edHist.length }, I.undo || null, "Undo")
        )
      ),

      msg && h("div", { className: "note", role: "status", style: { maxWidth: 640, width: "100%", color: "var(--accent)", fontWeight: 600 } }, msg),

      h("div", { className: "enh" },
        h("div", { className: "edr" },
          h("label", { className: "chk" },
            h("input", { type: "checkbox", checked: !!(en && en.on), onChange: e => { pushEdUndo(); const v = e.target.checked; setP(q => ({ ...q, enh: { ...(q.enh || ENH_OFF), on: v } })); } }),
            I.sparkle || null, "Saaf karo (blur kam, print ke liye)"
          ),
          img && ImgOps && ImgOps.analyzeQualityAndEnhanceParams && h("button", {
            className: "sm p",
            onClick: () => {
              pushEdUndo();
              const res = ImgOps.analyzeQualityAndEnhanceParams(img, { allowWhiteBg: false });
              setE(res.params);
              setMsg("Smart Quality (" + res.metrics.verdict + "): Sharp " + res.params.sharp + ", Contrast " + res.params.contrast);
            }
          }, I.sparkle || null, "Smart Enhance"),
          en && en.on && h("button", {
            onMouseDown: () => setP(q => ({ ...q, peek: true })),
            onMouseUp: () => setP(q => ({ ...q, peek: false })),
            onMouseLeave: () => setP(q => ({ ...q, peek: false })),
            onTouchStart: () => setP(q => ({ ...q, peek: true })),
            onTouchEnd: () => setP(q => ({ ...q, peek: false })),
            onTouchCancel: () => setP(q => ({ ...q, peek: false })),
            onKeyDown: e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setP(q => ({ ...q, peek: true })); } },
            onKeyUp: () => setP(q => ({ ...q, peek: false })),
            onBlur: () => setP(q => ({ ...q, peek: false }))
          }, "Asli dekhein (dabaye rakhein)"),
          en && en.on && h("button", {
            className: "sm " + (splitOn ? "p" : ""),
            "aria-pressed": splitOn,
            onClick: () => setSplitOn(v => !v)
          }, I.compare || null, "Split Compare"),
          h("button", {
            className: "sm " + (showFaceBox ? "p" : ""),
            "aria-pressed": showFaceBox,
            onClick: () => setShowFaceBox(v => !v)
          }, "Face Box")
        ),
        splitOn && en && en.on && h("div", { className: "edr" },
          h("span", null, "Before / After: " + splitPct + "%"),
          h("input", { "aria-label": "Before after split slider", type: "range", min: 5, max: 95, step: 1, value: splitPct, onChange: e => setSplitPct(+e.target.value) })
        ),
        showFaceBox && h("div", { className: "note", role: "status" },
          faceBox && faceBox.found
            ? ("Portrait detected (" + Math.round(faceBox.w * 100) + "%×" + Math.round(faceBox.h * 100) + "% · conf " + Math.round(faceBox.confidence * 100) + "%) — pixels preserved.")
            : "No portrait skin box detected on this side (normal for Back/QR side)."
        ),
        en && en.on && h("div", { className: "enhin" },
          h("div", { className: "edr" },
            img && ImgOps && ImgOps.analyzeQualityAndEnhanceParams && h("button", {
              className: "sm p",
              onClick: () => {
                pushEdUndo();
                const res = ImgOps.analyzeQualityAndEnhanceParams(img);
                setE(res.params);
                setMsg("Smart Quality (" + res.metrics.verdict + "): Sharp " + res.params.sharp + ", Contrast " + res.params.contrast);
              }
            }, "Smart Quality"),
            h("button", { className: "sm", onClick: () => applyPreset({ ...ENH_OFF, on: true, sharp: 2.0, contrast: 1.18, bright: 4, whiteBgClean: false, gray: false, inkSaver: false }) }, "Doc Clean"),
            h("button", { className: "sm", onClick: () => applyPreset({ ...ENH_OFF, on: true, sharp: 2.4, contrast: 1.24, bright: 8, whiteBgClean: true, gray: false, inkSaver: false }) }, "White BG+"),
            h("button", { className: "sm", onClick: () => applyPreset({ ...ENH_OFF, on: true, sharp: 2.0, contrast: 1.30, bright: 8, gray: true, inkSaver: true }) }, "B&W Print")
          ),
          h("div", { className: "edr" }, h("span", null, "Sharp: " + en.sharp.toFixed(1)),
            h("input", { "aria-label": "Sharpness", type: "range", min: 0, max: 4, step: 0.1, value: en.sharp, onPointerDown: pushEdUndo, onChange: e => setE({ sharp: +e.target.value }) })),
          h("div", { className: "edr" }, h("span", null, "Blur kitna:"),
            h("select", { "aria-label": "Blur radius level", value: en.level, onChange: e => { pushEdUndo(); setE({ level: +e.target.value }); } },
              h("option", { value: 0 }, "Halka"), h("option", { value: 1 }, "Medium"), h("option", { value: 2 }, "Zyada"))),
          h("div", { className: "edr" }, h("span", null, "Contrast: " + en.contrast.toFixed(2)),
            h("input", { "aria-label": "Contrast", type: "range", min: 0.7, max: 2, step: 0.01, value: en.contrast, onPointerDown: pushEdUndo, onChange: e => setE({ contrast: +e.target.value }) })),
          h("div", { className: "edr" }, h("span", null, "Roshni: " + Math.round(en.bright)),
            h("input", { "aria-label": "Brightness", type: "range", min: -60, max: 60, step: 1, value: en.bright, onPointerDown: pushEdUndo, onChange: e => setE({ bright: +e.target.value }) })),
          h("div", { className: "edr" }, h("span", null, "Color (Sat): " + (typeof en.sat === "number" ? en.sat : 1).toFixed(2)),
            h("input", { "aria-label": "Saturation", type: "range", min: 0, max: 2, step: 0.05, value: typeof en.sat === "number" ? en.sat : 1, onPointerDown: pushEdUndo, onChange: e => setE({ sat: +e.target.value }) })),
          h("div", { className: "edr" },
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!en.gray, onChange: e => { pushEdUndo(); setE({ gray: e.target.checked }); } }), "Black & white"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!en.inkSaver, onChange: e => { pushEdUndo(); setE({ inkSaver: e.target.checked, gray: e.target.checked ? true : en.gray }); } }), "Ink-saver (safed background)"),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: !!en.auto, onChange: e => { pushEdUndo(); setE({ auto: e.target.checked }); } }), "Auto levels"),
            h("button", { className: "sm", onClick: () => { pushEdUndo(); setE({ ...ENH_OFF, on: true }); } }, "Auto preset"))
        ),
        h("div", { className: "edr" },
          h("label", { htmlFor: "ed-card-label", style: { minWidth: 86, fontSize: 13 } }, "Label:"),
          h("input", { id: "ed-card-label", type: "text", maxLength: 60, style: { flex: 1 }, placeholder: "Optional: card ke neeche chhapega (jaise Papa - Aage)", value: label, onChange: e => setLabel(e.target.value) })
        ),
        h("div", { className: "note" }, "Label card ke bahar neeche chhapta hai. Photo 100% aapke phone par hi process hoti hai.")
      )
      ),

      h("div", { className: "ed-footer" },
        h("button", { onClick: () => exit(onCancel), disabled: saving }, "Cancel"),
        h("button", {
          className: "sm",
          disabled: saving,
          onClick: () => {
            pushEdUndo();
            setUseQuad(false);
            setQuad(DEFAULT_QUAD.map(pt => pt.slice()));
            setP({ rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, quad: null, enh: { ...ENH_OFF, on: false } });
            setMsg("Reverted crop & enhancement to original image ✓");
          }
        }, "Revert Original"),
        h("button", { className: "p", onClick: done, disabled: saving }, I.check || null, saving ? "Saving..." : "Done")
      )
      )
    );
  }

  root.AdahEditor = { Editor };
})(typeof window !== "undefined" ? window : globalThis);
