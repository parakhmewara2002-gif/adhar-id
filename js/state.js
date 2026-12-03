(function (root, factory) {
  const api = factory(root.React);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahState = api;
})(typeof window !== "undefined" ? window : globalThis, function (React) {
  "use strict";

  const MAXN = 80;
  const MAX_HIST = 25;
  const LS_KEY = "aadhaarPrint.settings";
  const STAMPS_KEY = "aadhaarPrint.stamps";

  const DEFAULT_STAMPS = [
    { id: "s1", t: "Self Attested", font: "sans", color: "#000000", sz: 12, b: true },
    { id: "s2", t: "True Copy", font: "serif", color: "#1d4ed8", sz: 12, b: true },
    { id: "s3", t: "Only for KYC", font: "sans", color: "#b91c1c", sz: 11, b: true }
  ];

  let uidSeq = 1;
  function makeUid(prefix) {
    return (prefix || "u") + "_" + Date.now().toString(36) + "_" + (uidSeq++);
  }

  const BAD_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  function sanitizeJsonValue(val, depth) {
    const d = depth || 0;
    if (d > 16 || val === undefined) return undefined;
    if (val === null || typeof val === "boolean" || typeof val === "string") return val;
    if (typeof val === "number") return isFinite(val) ? val : null;
    if (Array.isArray(val)) {
      const arr = [];
      for (let i = 0; i < val.length; i++) {
        const cleaned = sanitizeJsonValue(val[i], d + 1);
        if (cleaned !== undefined) arr.push(cleaned);
      }
      return arr;
    }
    if (typeof val === "object") {
      const out = {};
      for (const k of Object.keys(val)) {
        if (BAD_JSON_KEYS.has(k)) continue;
        const cleaned = sanitizeJsonValue(val[k], d + 1);
        if (cleaned !== undefined) out[k] = cleaned;
      }
      return out;
    }
    return undefined;
  }

  function isSafeLocalImageSrc(src) {
    if (typeof src !== "string") return false;
    const s = src.trim();
    if (!s || s.length > 8 * 1024 * 1024) return false;
    if (/[\x00-\x1f\x7f]/.test(s)) return false;
    if (/^blob:/i.test(s)) return true;
    return /^data:image\/(png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=]+$/i.test(s);
  }

  function num(v, lo, hi, d) {
    return (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
  }

  function loadSettings(storage) {
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!st) return {};
      const raw = st.getItem(LS_KEY);
      if (!raw) return {};
      const parsed = sanitizeJsonValue(JSON.parse(raw));
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveSettings(obj, storage) {
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!st) return true;
      st.setItem(LS_KEY, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  }

  function validateStamp(x) {
    if (!x || typeof x !== "object" || Array.isArray(x)) return null;
    if (typeof x.t !== "string" || !x.t.trim()) return null;
    const validFont = ["sans", "serif", "mono", "display"].includes(x.font) ? x.font : "sans";
    const validColor = /^#[0-9a-f]{3,8}$/i.test(String(x.color || "")) ? x.color : "#000000";
    return {
      id: typeof x.id === "string" && x.id ? x.id : makeUid("st"),
      t: x.t.slice(0, 60),
      font: validFont,
      color: validColor,
      sz: num(x.sz, 6, 72, 12),
      b: !!x.b
    };
  }

  function loadStamps(storage) {
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!st) return DEFAULT_STAMPS;
      const raw = st.getItem(STAMPS_KEY);
      if (!raw) return DEFAULT_STAMPS;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return DEFAULT_STAMPS;
      return arr.map(validateStamp).filter(Boolean).slice(0, 16);
    } catch (e) {
      return DEFAULT_STAMPS;
    }
  }

  function saveStamps(arr, storage) {
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (!st) return true;
      st.setItem(STAMPS_KEY, JSON.stringify(arr));
      return true;
    } catch (e) {
      return false;
    }
  }

  const blankItems = (len = MAXN) => Array(len).fill(null);
  const blankShow = (len = MAXN) => Array(len).fill(true);
  const blankDw = (len = MAXN) => Array(len).fill(0);

  function createHistory(initialState) {
    return { past: [], present: initialState, future: [] };
  }

  function commitHistory(h0, updater, replace) {
    const next = typeof updater === "function" ? updater(h0.present) : updater;
    if (!next || next === h0.present) return h0;
    if (replace) return { ...h0, present: next };
    const past = h0.past.slice(-(MAX_HIST - 1));
    past.push(h0.present);
    return { past, present: next, future: [] };
  }

  function patchHistory(h0, updater) {
    const next = typeof updater === "function" ? updater(h0.present) : updater;
    return (!next || next === h0.present) ? h0 : { ...h0, present: next };
  }

  function pushSnapshotHistory(h0) {
    const past = h0.past.slice(-(MAX_HIST - 1));
    past.push(h0.present);
    return { past, present: h0.present, future: [] };
  }

  function undoHistory(h0) {
    if (!h0.past.length) return h0;
    const prev = h0.past[h0.past.length - 1];
    return {
      past: h0.past.slice(0, -1),
      present: prev,
      future: [h0.present].concat(h0.future).slice(0, MAX_HIST)
    };
  }

  function redoHistory(h0) {
    if (!h0.future.length) return h0;
    const nxt = h0.future[0];
    return {
      past: h0.past.concat([h0.present]).slice(-MAX_HIST),
      present: nxt,
      future: h0.future.slice(1)
    };
  }

  function collectBlobUrlsFromState(state) {
    const urls = new Set();
    if (!state) return urls;
    (state.items || []).forEach(it => {
      if (!it) return;
      [it.src, it.orig, it.bwSrc, it.croppedSrc, it.lastValidSrc].forEach(u => {
        if (typeof u === "string" && u.startsWith("blob:")) urls.add(u);
      });
    });
    (state.npItems || []).forEach(it => {
      if (!it) return;
      [it.src, it.orig, it.fx, it.bwSrc, it.enhSrc, it.croppedSrc, it.lastValidSrc].forEach(u => {
        if (typeof u === "string" && u.startsWith("blob:")) urls.add(u);
      });
    });
    return urls;
  }

  function collectAllHistoryBlobs(histObj) {
    const urls = new Set();
    if (!histObj) return urls;
    collectBlobUrlsFromState(histObj.present).forEach(u => urls.add(u));
    (histObj.past || []).forEach(s => collectBlobUrlsFromState(s).forEach(u => urls.add(u)));
    (histObj.future || []).forEach(s => collectBlobUrlsFromState(s).forEach(u => urls.add(u)));
    return urls;
  }

  function buildErrorBoundary() {
    if (!React) return null;
    const h = React.createElement;
    class ErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { hasError: false, errMsg: "" };
      }
      static getDerivedStateFromError(error) {
        return { hasError: true, errMsg: error && error.message ? error.message : "Unexpected UI error" };
      }
      render() {
        if (this.state.hasError) {
          return h("div", { className: "err-fallback", role: "alert" },
            h("h2", null, "Kuch technical error aa gaya"),
            h("p", null, this.state.errMsg),
            h("div", { className: "btns" },
              h("button", { className: "p", onClick: () => location.reload() }, "App Reload karein"),
              h("button", {
                onClick: () => {
                  try { localStorage.removeItem(LS_KEY); localStorage.removeItem(STAMPS_KEY); } catch (e) {}
                  location.reload();
                }
              }, "Settings reset & Reload")
            )
          );
        }
        return this.props.children;
      }
    }
    return ErrorBoundary;
  }

  function buildIcons() {
    if (!React) return {};
    const h = React.createElement;
    const ico = (paths, vb) => h("svg", {
      className: "ico",
      width: 16,
      height: 16,
      viewBox: vb || "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true"
    }, paths);
    const P = (d, extra) => h("path", { d, ...(extra || {}) });
    const C = (cx, cy, r) => h("circle", { cx, cy, r });
    const R = (x, y, w, h2, rx) => h("rect", { x, y, width: w, height: h2, rx: rx || 0 });
    const L = (x1, y1, x2, y2) => h("line", { x1, y1, x2, y2 });
    return {
      undo: ico([P("M9 14L4 9l5-5"), P("M4 9h10.5a5.5 5.5 0 0 1 0 11H11")]),
      redo: ico([P("M15 14l5-5-5-5"), P("M20 9H9.5a5.5 5.5 0 0 0 0 11H13")]),
      rotL: ico([P("M3 12a9 9 0 1 0 3-6.7L3 8"), P("M3 3v5h5")]),
      rotR: ico([P("M21 12a9 9 0 1 1-3-6.7L21 8"), P("M21 3v5h-5")]),
      flip180: ico([P("M7 4v16"), P("M4 7l3-3 3 3"), P("M17 20V4"), P("M14 17l3 3 3-3")]),
      swap: ico([P("M16 3l4 4-4 4"), P("M20 7H4"), P("M8 21l-4-4 4-4"), P("M4 17h16")]),
      crop: ico([P("M6 2v14a2 2 0 0 0 2 2h14"), P("M18 22V8a2 2 0 0 0-2-2H2")]),
      quad: ico([P("M4 6l16-2-2 16-14-2z"), C(4, 6, 1.5), C(20, 4, 1.5), C(18, 20, 1.5), C(4, 18, 1.5)]),
      sparkle: ico([P("M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"), P("M5 3v4M3 5h4M19 17v4M17 19h4")]),
      bolt: ico([P("M13 2L4 14h7l-1 8 9-12h-7z")]),
      image: ico([R(3, 3, 18, 18, 2), C(8.5, 8.5, 1.5), P("M21 15l-5-5L5 21")]),
      camera: ico([P("M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"), C(12, 13, 4)]),
      close: ico([L(18, 6, 6, 18), L(6, 6, 18, 18)]),
      trash: ico([P("M3 6h18"), P("M8 6V4h8v2"), P("M19 6l-1 14H6L5 6")]),
      pdf: ico([P("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"), P("M14 2v6h6"), L(8, 13, 16, 13), L(8, 17, 13, 17)]),
      print: ico([P("M6 9V2h12v7"), P("M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"), R(6, 14, 12, 8, 1)]),
      search: ico([C(11, 11, 7), L(21, 21, 16.65, 16.65)]),
      pages: ico([R(8, 2, 12, 16, 2), P("M4 6v14a2 2 0 0 0 2 2h10")]),
      gear: ico([C(12, 12, 3), P("M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z")]),
      arrowL: ico([L(19, 12, 5, 12), P("M12 19l-7-7 7-7")]),
      arrowR: ico([L(5, 12, 19, 12), P("M12 5l7 7-7 7")]),
      arrowU: ico([L(12, 19, 12, 5), P("M5 12l7-7 7 7")]),
      arrowD: ico([L(12, 5, 12, 19), P("M19 12l-7 7-7-7")]),
      prev: ico([P("M15 18l-6-6 6-6")]),
      next: ico([P("M9 18l6-6-6-6")]),
      plus: ico([L(12, 5, 12, 19), L(5, 12, 19, 12)]),
      minus: ico([L(5, 12, 19, 12)]),
      check: ico([P("M20 6L9 17l-5-5")]),
      lock: ico([R(3, 11, 18, 11, 2), P("M7 11V7a5 5 0 0 1 10 0v4")]),
      unlock: ico([R(3, 11, 18, 11, 2), P("M7 11V7a5 5 0 0 1 9.9-1")]),
      card: ico([R(2, 5, 20, 14, 2), L(2, 10, 22, 10)]),
      edit: ico([P("M12 20h9"), P("M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z")]),
      ruler: ico([R(2, 7, 20, 10, 1), L(6, 7, 6, 11), L(10, 7, 10, 10), L(14, 7, 14, 11), L(18, 7, 18, 10)]),
      sun: ico([C(12, 12, 4), P("M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41")]),
      moon: ico([P("M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z")]),
      autoTheme: ico([C(12, 12, 9), P("M12 3v18a9 9 0 0 0 0-18z", { fill: "currentColor", stroke: "none" })]),
      refresh: ico([P("M23 4v6h-6"), P("M1 20v-6h6"), P("M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15")]),
      save: ico([P("M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"), P("M17 21v-8H7v8"), P("M7 3v5h8")]),
      folder: ico([P("M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z")]),
      dup: ico([R(9, 9, 13, 13, 2), P("M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1")]),
      extract: ico([P("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"), P("M17 8l-5-5-5 5"), L(12, 3, 12, 15)]),
      split: ico([P("M16 3h5v5"), L(4, 20, 21, 3), P("M21 16v5h-5"), L(15, 15, 21, 21), L(4, 4, 9, 9)]),
      select: ico([P("M4 4l7 17 2.5-6.5L20 12z")]),
      highlight: ico([P("M9 11l-6 6v3h9l3-3"), P("M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4")]),
      rect: ico([R(3, 5, 18, 14, 1)]),
      circle: ico([C(12, 12, 8)]),
      arrowDiag: ico([L(5, 19, 19, 5), P("M9 5h10v10")]),
      stamp: ico([P("M5 20h14"), P("M6 17h12v-2a3 3 0 0 0-3-3H9a3 3 0 0 0-3 3v2z"), P("M10 12V7a2 2 0 1 1 4 0v5")]),
      textType: ico([P("M4 7V4h16v3"), L(12, 4, 12, 20), L(9, 20, 15, 20)]),
      underline: ico([P("M6 4v7a6 6 0 0 0 12 0V4"), L(4, 20, 20, 20)]),
      strike: ico([P("M16 4H9a3 3 0 0 0-2.83 4"), P("M14 12a4 4 0 0 1 0 8H6"), L(4, 12, 20, 12)]),
      signature: ico([P("M3 17c3.5-3.5 5-7 7-7s2 4 4 4 3-3 5-5"), L(3, 21, 21, 21)]),
      warn: ico([P("M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"), L(12, 9, 12, 13), L(12, 17, 12.01, 17)]),
      home: ico([P("M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z")]),
      shield: ico([P("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"), P("M9 12l2 2 4-4")]),
      scan: ico([P("M4 7V4h3M17 4h3v3M4 17v3h3M17 20h3v-3"), L(4, 12, 20, 12)]),
      sliders: ico([L(4, 21, 4, 14), L(4, 10, 4, 3), L(12, 21, 12, 12), L(12, 8, 12, 3), L(20, 21, 20, 16), L(20, 12, 20, 3), L(1, 14, 7, 14), L(9, 8, 15, 8), L(17, 16, 23, 16)]),
      info: ico([C(12, 12, 9), L(12, 16, 12, 12), L(12, 8, 12.01, 8)]),
      layers: ico([P("M12 2L2 7l10 5 10-5-10-5z"), P("M2 17l10 5 10-5"), P("M2 12l10 5 10-5")]),
      compare: ico([R(3, 4, 18, 16, 2), L(12, 2, 12, 22)]),
      arrowRightSm: ico([L(5, 12, 19, 12), P("M13 6l6 6-6 6")]),
      layout1: ico([R(4, 3, 16, 18, 2), R(7, 6, 10, 12, 1)]),
      layout2: ico([R(4, 3, 16, 18, 2), R(7, 5.5, 10, 5.5, 1), R(7, 13, 10, 5.5, 1)]),
      layout4: ico([R(4, 3, 16, 18, 2), R(6.5, 6, 4.5, 5, 0.8), R(13, 6, 4.5, 5, 0.8), R(6.5, 13, 4.5, 5, 0.8), R(13, 13, 4.5, 5, 0.8)]),
      logo: h("svg", {
        className: "ico", width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true"
      },
        h("defs", null,
          h("linearGradient", { id: "adahLogoG", x1: "0", y1: "0", x2: "0", y2: "1" },
            h("stop", { offset: "0%", stopColor: "#60a5fa" }),
            h("stop", { offset: "55%", stopColor: "#2563eb" }),
            h("stop", { offset: "100%", stopColor: "#1d4ed8" })
          )
        ),
        h("rect", { x: 2, y: 2, width: 20, height: 20, rx: 6, fill: "url(#adahLogoG)" }),
        h("rect", { x: 2.5, y: 2.5, width: 19, height: 19, rx: 5.5, stroke: "rgba(255,255,255,0.28)", strokeWidth: 1 }),
        h("rect", { x: 5.5, y: 6.5, width: 13, height: 11, rx: 2, stroke: "#fff", strokeWidth: 1.7 }),
        h("circle", { cx: 9, cy: 11, r: 1.3, fill: "#fff" }),
        h("line", { x1: 12, y1: 10.2, x2: 16, y2: 10.2, stroke: "#fff", strokeWidth: 1.6, strokeLinecap: "round" }),
        h("line", { x1: 12, y1: 13.4, x2: 15.2, y2: 13.4, stroke: "#fff", strokeWidth: 1.6, strokeLinecap: "round" })
      )
    };
  }

  function buildIllustrations() {
    if (!React) return {};
    const h = React.createElement;
    return {
      aadhaar: h("svg", { viewBox: "0 0 200 112", className: "ws-illus", "aria-hidden": "true" },
        h("defs", null,
          h("linearGradient", { id: "gAad", x1: "0", y1: "0", x2: "1", y2: "1" },
            h("stop", { offset: "0%", stopColor: "#3b82f6", stopOpacity: "0.20" }),
            h("stop", { offset: "100%", stopColor: "#06b6d4", stopOpacity: "0.07" })
          )
        ),
        h("rect", { x: 0, y: 0, width: 200, height: 112, rx: 14, fill: "url(#gAad)" }),
        h("path", { d: "M16 26V18h8M96 18h8v8M16 70v8h8", stroke: "var(--accent)", strokeWidth: 1.6, strokeLinecap: "round", opacity: 0.45, fill: "none" }),
        h("rect", { x: 20, y: 21, width: 78, height: 50, rx: 8, fill: "var(--surface)", stroke: "var(--line)", strokeWidth: 1.3 }),
        h("rect", { x: 26, y: 27, width: 66, height: 3.5, rx: 1.75, fill: "#f97316" }),
        h("rect", { x: 26, y: 32.5, width: 66, height: 3, rx: 1.5, fill: "#16a34a" }),
        h("rect", { x: 26, y: 40, width: 20, height: 24, rx: 4, fill: "var(--surface2)" }),
        h("circle", { cx: 36, cy: 48, r: 4, fill: "var(--muted)", opacity: 0.7 }),
        h("path", { d: "M29.5 61.5c.8-3.8 3.2-5.5 6.5-5.5s5.7 1.7 6.5 5.5", fill: "var(--muted)", opacity: 0.55 }),
        h("rect", { x: 51, y: 42, width: 36, height: 4, rx: 2, fill: "var(--muted)", opacity: 0.7 }),
        h("rect", { x: 51, y: 49, width: 26, height: 3.5, rx: 1.75, fill: "var(--muted)", opacity: 0.45 }),
        h("rect", { x: 51, y: 58, width: 34, height: 4, rx: 2, fill: "var(--accent)", opacity: 0.85 }),
        h("rect", { x: 104, y: 36, width: 78, height: 50, rx: 8, fill: "var(--surface)", stroke: "var(--accent-border)", strokeWidth: 1.4 }),
        h("rect", { x: 110, y: 42, width: 66, height: 3.5, rx: 1.75, fill: "#f97316" }),
        h("rect", { x: 110, y: 47.5, width: 66, height: 3, rx: 1.5, fill: "#16a34a" }),
        h("rect", { x: 111, y: 56, width: 31, height: 4, rx: 2, fill: "var(--muted)", opacity: 0.65 }),
        h("rect", { x: 111, y: 63, width: 25, height: 3.5, rx: 1.75, fill: "var(--muted)", opacity: 0.45 }),
        h("rect", { x: 111, y: 72, width: 29, height: 3.5, rx: 1.75, fill: "var(--accent)", opacity: 0.75 }),
        h("rect", { x: 149, y: 54, width: 24, height: 24, rx: 4, fill: "var(--surface2)", stroke: "var(--line)", strokeWidth: 0.9 }),
        h("path", { d: "M152 57h7v7h-7zm11 0h7v7h-7zm-11 11h7v7h-7z", fill: "var(--text)", opacity: 0.75 }),
        h("rect", { x: 163, y: 68, width: 5, height: 5, rx: 1, fill: "var(--accent)" }),
        h("circle", { cx: 100, cy: 48, r: 9, fill: "var(--accent)" }),
        h("path", { d: "M96 48h8m-3-3l3 3-3 3", stroke: "#fff", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" })
      ),
      photo: h("svg", { viewBox: "0 0 200 112", className: "ws-illus", "aria-hidden": "true" },
        h("defs", null,
          h("linearGradient", { id: "gPho", x1: "0", y1: "0", x2: "1", y2: "1" },
            h("stop", { offset: "0%", stopColor: "#8b5cf6", stopOpacity: "0.20" }),
            h("stop", { offset: "100%", stopColor: "#ec4899", stopOpacity: "0.07" })
          )
        ),
        h("rect", { x: 0, y: 0, width: 200, height: 112, rx: 14, fill: "url(#gPho)" }),
        h("rect", { x: 48, y: 17, width: 84, height: 80, rx: 8, fill: "var(--surface2)", stroke: "var(--line)", strokeWidth: 1.1 }),
        h("rect", { x: 56, y: 13, width: 88, height: 84, rx: 9, fill: "var(--surface)", stroke: "var(--line)", strokeWidth: 1.4 }),
        h("rect", { x: 63, y: 20, width: 35, height: 33, rx: 5, fill: "rgba(139,92,246,0.18)" }),
        h("circle", { cx: 74, cy: 30, r: 4, fill: "#8b5cf6" }),
        h("path", { d: "M66 49l9-10 7 7 5-5 8 8v3H66z", fill: "#7c3aed", opacity: 0.78 }),
        h("rect", { x: 102, y: 20, width: 35, height: 33, rx: 5, fill: "rgba(236,72,153,0.16)" }),
        h("circle", { cx: 119.5, cy: 32, r: 5.5, fill: "#ec4899", opacity: 0.85 }),
        h("path", { d: "M109 49c1.5-6 5.5-8.5 10.5-8.5s9 2.5 10.5 8.5", fill: "#f43f5e", opacity: 0.65 }),
        h("rect", { x: 63, y: 57, width: 35, height: 33, rx: 5, fill: "rgba(59,130,246,0.16)" }),
        h("path", { d: "M65 80c6-5 12 4 18-1s8-4 12 1v8H65z", fill: "#2563eb", opacity: 0.68 }),
        h("circle", { cx: 88, cy: 67, r: 3.5, fill: "#38bdf8" }),
        h("rect", { x: 102, y: 57, width: 35, height: 33, rx: 5, fill: "rgba(16,185,129,0.16)" }),
        h("path", { d: "M119.5 64c6 4 9 11 4 19-4-2-8-2-8 0-5-8-2-15 4-19z", fill: "#10b981", opacity: 0.78 }),
        h("rect", { x: 132, y: 76, width: 40, height: 18, rx: 9, fill: "var(--surface)", stroke: "var(--line)", strokeWidth: 1.2 }),
        h("text", { x: 152, y: 88, textAnchor: "middle", fontSize: 8.5, fontWeight: 700, fill: "var(--accent)", fontFamily: "system-ui, sans-serif" }, "4-UP A4")
      ),
      pdf: h("svg", { viewBox: "0 0 200 112", className: "ws-illus", "aria-hidden": "true" },
        h("defs", null,
          h("linearGradient", { id: "gPdf", x1: "0", y1: "0", x2: "1", y2: "1" },
            h("stop", { offset: "0%", stopColor: "#0ea5e9", stopOpacity: "0.20" }),
            h("stop", { offset: "100%", stopColor: "#14b8a6", stopOpacity: "0.07" })
          ),
          h("linearGradient", { id: "gPdfBadge", x1: "0", y1: "0", x2: "1", y2: "1" },
            h("stop", { offset: "0%", stopColor: "#38bdf8" }),
            h("stop", { offset: "100%", stopColor: "#2563eb" })
          )
        ),
        h("rect", { x: 0, y: 0, width: 200, height: 112, rx: 14, fill: "url(#gPdf)" }),
        h("rect", { x: 48, y: 18, width: 68, height: 78, rx: 8, fill: "var(--surface2)", stroke: "var(--line)", strokeWidth: 1.2 }),
        h("rect", { x: 68, y: 13, width: 74, height: 84, rx: 9, fill: "var(--surface)", stroke: "var(--accent-border)", strokeWidth: 1.5 }),
        h("rect", { x: 78, y: 24, width: 52, height: 5, rx: 2.5, fill: "var(--text)", opacity: 0.82 }),
        h("rect", { x: 78, y: 34, width: 42, height: 4, rx: 2, fill: "var(--muted)", opacity: 0.5 }),
        h("rect", { x: 78, y: 42, width: 50, height: 11, rx: 3.5, fill: "#facc15", fillOpacity: 0.28, stroke: "#eab308", strokeOpacity: 0.6, strokeWidth: 1 }),
        h("rect", { x: 78, y: 58, width: 34, height: 3.5, rx: 1.75, fill: "var(--muted)", opacity: 0.45 }),
        h("path", { d: "M80 78c8-8 14 4 22-4s10 4 18-2", stroke: "var(--accent)", strokeWidth: 2.2, fill: "none", strokeLinecap: "round" }),
        h("circle", { cx: 146, cy: 76, r: 14, fill: "url(#gPdfBadge)" }),
        h("path", { d: "M141 76l3.5 3.5 7-7", stroke: "#fff", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" })
      )
    };
  }

  return {
    MAXN,
    MAX_HIST,
    LS_KEY,
    STAMPS_KEY,
    DEFAULT_STAMPS,
    makeUid,
    num,
    sanitizeJsonValue,
    isSafeLocalImageSrc,
    loadSettings,
    saveSettings,
    loadStamps,
    saveStamps,
    blankItems,
    blankShow,
    blankDw,
    createHistory,
    commitHistory,
    patchHistory,
    pushSnapshotHistory,
    undoHistory,
    redoHistory,
    collectBlobUrlsFromState,
    collectAllHistoryBlobs,
    I: buildIcons(),
    ILLUS: buildIllustrations(),
    ErrorBoundary: buildErrorBoundary()
  };
});
