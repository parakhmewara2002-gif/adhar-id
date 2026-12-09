(function (root) {
  "use strict";

  const React = root.React;
  const Core = root.AdahPdfCore;
  const Viewer = root.AdahPdfViewer;
  const Annot = root.AdahPdfAnnot;
  const Loader = root.AdahPdfLoader;
  const ImgOps = root.AdahImg;
  const I = (root.AdahState && root.AdahState.I) || {};
  const calm = () => !!(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const h = React.createElement;
  const { useState, useRef, useEffect, useCallback, memo } = React;

  let pageUidSeq = 1;
  const nextPageId = () => "pg_" + Date.now().toString(36) + "_" + (pageUidSeq++);
  const nextSrcId = () => "src_" + Date.now().toString(36) + "_" + (pageUidSeq++);

  const PdfPageCard = memo(function PdfPageCard({
    page, pageIdx, totalPages, pdfJsDoc, zoomScale, fitMode, containerW, containerH,
    tool, toolStyle, selectedAnnotId, searchHits, isActivePage,
    onActivatePage, onSelectAnnot, onAddAnnot, onBeginAnnotChange, onUpdateAnnot, onDeleteAnnot,
    onRotatePage, onDuplicatePage, onDeletePage, onInsertBlankAfter
  }) {
    const canvasRef = useRef(null);
    const wrapRef = useRef(null);
    const cancelRef = useRef({ cancelled: false, task: null });
    const [visible, setVisible] = useState(pageIdx < 2);
    const [rendering, setRendering] = useState(false);

    const oddRot = ((page.rotation || 0) % 180 + 180) % 180 !== 0;
    const uprightW = oddRot ? page.heightPt : page.widthPt;
    const uprightH = oddRot ? page.widthPt : page.heightPt;

    let effectiveScale = zoomScale;
    const maxW = Math.max(200, (containerW || 360) - 52);
    const maxH = Math.max(300, (containerH || 560) - 40);
    if (fitMode === "width") {
      effectiveScale = (maxW / uprightW) * zoomScale;
    } else if (fitMode === "page") {
      effectiveScale = Math.min(maxW / uprightW, maxH / uprightH) * zoomScale;
    }
    effectiveScale = Math.max(0.25, Math.min(3.5, effectiveScale));
    const cssW = Math.max(120, Math.round(uprightW * effectiveScale));
    const cssH = Math.max(160, Math.round(uprightH * effectiveScale));

    // Lazy visibility observation (evicts canvas memory if far offscreen on large PDFs)
    useEffect(() => {
      const el = wrapRef.current;
      if (!el || typeof IntersectionObserver !== "function") { setVisible(true); return; }
      const io = new IntersectionObserver(entries => {
        const hit = entries[0] && entries[0].isIntersecting;
        setVisible(hit);
        if (!hit && totalPages > 12 && canvasRef.current) {
          canvasRef.current.width = 0;
          canvasRef.current.height = 0;
        }
      }, { rootMargin: "420px 0px" });
      io.observe(el);
      return () => io.disconnect();
    }, [totalPages]);

    useEffect(() => {
      if (!visible || !canvasRef.current) return;
      const c = canvasRef.current;
      if (page.isBlank) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        c.width = Math.round(cssW * dpr);
        c.height = Math.round(cssH * dpr);
        c.style.width = cssW + "px";
        c.style.height = cssH + "px";
        const ctx = c.getContext("2d", { alpha: false });
        ctx.fillStyle = page.blankColor || "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        return;
      }
      if (!pdfJsDoc) return;

      cancelRef.current.cancelled = true;
      if (cancelRef.current.task && cancelRef.current.task.cancel) {
        try { cancelRef.current.task.cancel(); } catch (e) {}
      }
      const curCancel = { cancelled: false, task: null };
      cancelRef.current = curCancel;
      setRendering(true);

      const delay = (zoomScale !== 1 || fitMode === "manual") ? 45 : 0;
      const timer = setTimeout(() => {
        if (curCancel.cancelled) return;
        Viewer.renderPageToCanvas(pdfJsDoc, page.sourcePageIndex + 1, c, effectiveScale, page.rotation || 0, curCancel)
          .then(() => { if (!curCancel.cancelled) setRendering(false); })
          .catch(() => { if (!curCancel.cancelled) setRendering(false); });
      }, delay);

      return () => {
        clearTimeout(timer);
        curCancel.cancelled = true;
        if (curCancel.task && curCancel.task.cancel) {
          try { curCancel.task.cancel(); } catch (e) {}
        }
      };
    }, [visible, pdfJsDoc, page.isBlank, page.blankColor, page.sourcePageIndex, page.rotation, effectiveScale, cssW, cssH, zoomScale, fitMode]);

    // Release canvas memory on unmount
    useEffect(() => () => {
      if (canvasRef.current) { canvasRef.current.width = 0; canvasRef.current.height = 0; }
    }, []);

    return h("div", {
      ref: wrapRef,
      id: "pdf-pg-" + page.id,
      className: "pdf-page-wrap" + (isActivePage ? " active" : ""),
      onPointerDown: () => onActivatePage(pageIdx)
    },
      h("div", { className: "pdf-page-bar" },
        h("span", null, "Page " + (pageIdx + 1) + " / " + totalPages + " (" + Math.round(uprightW / Core.MM_TO_PT) + "×" + Math.round(uprightH / Core.MM_TO_PT) + " mm)"),
        h("div", { className: "btns" },
          h("button", { className: "sm", title: "Rotate 90°", "aria-label": "Rotate page " + (pageIdx + 1), onClick: () => onRotatePage(pageIdx, 90) }, I.rotR || "⟳"),
          h("button", { className: "sm", title: "Duplicate page", "aria-label": "Duplicate page " + (pageIdx + 1), onClick: () => onDuplicatePage(pageIdx) }, I.dup || "⧉"),
          h("button", { className: "sm", title: "Insert blank page after", "aria-label": "Insert blank page after " + (pageIdx + 1), onClick: () => onInsertBlankAfter(pageIdx) }, "+Blank"),
          h("button", { className: "sm danger", title: "Delete page", "aria-label": "Delete page " + (pageIdx + 1), disabled: totalPages <= 1, onClick: () => onDeletePage(pageIdx) }, I.close || "✕")
        )
      ),
      h("div", { className: "pdf-canvas-stage", style: { width: cssW + "px", height: cssH + "px" } },
        h("canvas", { ref: canvasRef, className: "pdf-page-canvas" }),
        rendering && h("div", { className: "pdf-page-spinner", role: "status" }, "Rendering..."),
        h(Annot.AnnotationLayer, {
          pageW: cssW,
          pageH: cssH,
          pagePtW: uprightW,
          annots: page.annotations || [],
          tool,
          toolStyle,
          selectedId: selectedAnnotId,
          searchHits,
          onSelect: id => { onActivatePage(pageIdx); onSelectAnnot(id); },
          onAdd: item => onAddAnnot(pageIdx, item),
          onBeginChange: onBeginAnnotChange,
          onUpdate: (id, patch) => onUpdateAnnot(pageIdx, id, patch),
          onDelete: id => onDeleteAnnot(pageIdx, id)
        })
      )
    );
  });

  const PdfEditorApp = memo(function PdfEditorApp() {
    const [hist, setHist] = useState({
      past: [],
      present: { sources: {}, pages: [] },
      future: []
    });
    const doc = hist.present;
    const pdfJsDocsRef = useRef({});
    const thumbCacheRef = useRef({});
    const [thumbs, setThumbs] = useState({});

    const [activePage, setActivePage] = useState(0);
    const [selectedPages, setSelectedPages] = useState(() => new Set());
    const [showThumbs, setShowThumbs] = useState(true);
    const [zoomScale, setZoomScale] = useState(1);
    const [fitMode, setFitMode] = useState("width"); // 'width' | 'page' | 'manual'
    const [tool, setTool] = useState("select");
    const [selectedAnnotId, setSelectedAnnotId] = useState(null);
    const [toolStyle, setToolStyle] = useState({
      color: "#1d4ed8",
      highlightColor: "#facc15",
      fontSize: 16,
      fontFamily: "sans",
      bold: false,
      italic: false,
      align: "left",
      strokeWidth: 2.5,
      opacity: 1,
      bgColor: ""
    });

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchResults, setSearchResults] = useState({ hitsByPage: {}, totalMatches: 0, totalChars: 0, activeFlatIdx: -1, flatList: [], searched: false });

    const [pwdPrompt, setPwdPrompt] = useState(null); // { fileName, bytes, mode: 'open'|'merge', pwdInput, err }
    const [sigOpen, setSigOpen] = useState(false);
    const [stampOpen, setStampOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [splitOpen, setSplitOpen] = useState(false);
    const [metaOpen, setMetaOpen] = useState(false);
    const [batchOpen, setBatchOpen] = useState(false);
    const [batchOp, setBatchOp] = useState("compress-medium");
    const [batchWmText, setBatchWmText] = useState("CONFIDENTIAL");
    const [batchResults, setBatchResults] = useState([]);
    const [insertAfterPage, setInsertAfterPage] = useState(0);
    const [splitRanges, setSplitRanges] = useState("1-1");
    const [blankSizeKey, setBlankSizeKey] = useState("a4");

    const [exportOpts, setExportOpts] = useState({
      pageSize: "keep",
      customWmm: 210,
      customHmm: 297,
      orientation: "auto",
      scaleMode: "fit",
      marginMm: 0,
      pageRange: "all",
      compression: { mode: "lossless" },
      watermark: { enabled: false, text: "CONFIDENTIAL", size: 44, opacity: 0.22, angle: 40, color: "#64748b" },
      pageNumbers: { enabled: false, format: "1 / N", position: "bottom-center", startAt: 1, size: 10, color: "#334155" },
      password: { enabled: false, userPassword: "", ownerPassword: "" },
      metadata: { title: "", author: "", subject: "" },
      imgExportFmt: "jpeg",
      imgExportDpi: 150
    });

    const [busyMsg, setBusyMsg] = useState("");
    const [errMsg, setErrMsg] = useState("");
    const [modalErr, setModalErr] = useState("");
    const [closingModal, setClosingModal] = useState("");
    const [toastMsg, setToastMsg] = useState("");
    const [viewportBox, setViewportBox] = useState(() => ({
      w: document.documentElement.clientWidth,
      h: Math.max(360, document.documentElement.clientHeight - 240)
    }));

    const openInp = useRef(null), mergeInp = useRef(null), insertPdfInp = useRef(null), batchPdfInp = useRef(null), imgPdfInp = useRef(null), insertImgInp = useRef(null);
    const dragThumbIdx = useRef(-1);
    const toastTimer = useRef(0), closeModalTimer = useRef(0);
    const knownAnnotBlobs = useRef(new Set());

    const closeModalAnim = useCallback((kind, fn) => {
      clearTimeout(closeModalTimer.current);
      if (calm()) { setClosingModal(""); fn(); return; }
      setClosingModal(kind);
      closeModalTimer.current = setTimeout(() => {
        setClosingModal("");
        fn();
      }, 140);
    }, []);

    const toast = useCallback(m => {
      clearTimeout(toastTimer.current);
      setToastMsg(m);
      toastTimer.current = setTimeout(() => setToastMsg(""), 4000);
    }, []);

    useEffect(() => {
      const onResize = () => setViewportBox({
        w: document.documentElement.clientWidth,
        h: Math.max(360, document.documentElement.clientHeight - 240)
      });
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }, []);

    // GC unused PDF.js documents, thumbnail caches, and annotation blob URLs across undo/redo stacks
    useEffect(() => {
      const activeSrcIds = new Set();
      const activeBlobs = new Set();
      const scanDoc = d => {
        if (!d) return;
        Object.keys(d.sources || {}).forEach(id => activeSrcIds.add(id));
        (d.pages || []).forEach(pg => {
          (pg.annotations || []).forEach(a => {
            if (a && typeof a.src === "string" && a.src.startsWith("blob:")) {
              activeBlobs.add(a.src);
              knownAnnotBlobs.current.add(a.src);
            }
          });
        });
      };
      scanDoc(hist.present);
      hist.past.forEach(scanDoc);
      hist.future.forEach(scanDoc);

      Object.keys(pdfJsDocsRef.current).forEach(id => {
        if (!activeSrcIds.has(id)) {
          const d = pdfJsDocsRef.current[id];
          try { if (d && d.destroy) d.destroy(); } catch (e) {}
          delete pdfJsDocsRef.current[id];
        }
      });
      knownAnnotBlobs.current.forEach(u => {
        if (!activeBlobs.has(u)) {
          try { URL.revokeObjectURL(u); } catch (e) {}
          knownAnnotBlobs.current.delete(u);
        }
      });
    }, [hist]);

    // Cleanup PDF.js docs, timers & annotation blob URLs on unmount
    useEffect(() => () => {
      clearTimeout(toastTimer.current);
      clearTimeout(closeModalTimer.current);
      Object.values(pdfJsDocsRef.current).forEach(d => { try { if (d && d.destroy) d.destroy(); } catch (e) {} });
      knownAnnotBlobs.current.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    }, []);

    const commitDoc = useCallback(updater => {
      setHist(h0 => {
        const next = typeof updater === "function" ? updater(h0.present) : updater;
        if (!next || next === h0.present) return h0;
        return { past: h0.past.slice(-29).concat([h0.present]), present: next, future: [] };
      });
    }, []);

    const patchDoc = useCallback(updater => {
      setHist(h0 => {
        const next = typeof updater === "function" ? updater(h0.present) : updater;
        return (!next || next === h0.present) ? h0 : { ...h0, present: next };
      });
    }, []);

    const pushSnapshot = useCallback(() => {
      setHist(h0 => ({ past: h0.past.slice(-29).concat([h0.present]), present: h0.present, future: [] }));
    }, []);

    const undo = useCallback(() => {
      setHist(h0 => {
        if (!h0.past.length) return h0;
        const prev = h0.past[h0.past.length - 1];
        return { past: h0.past.slice(0, -1), present: prev, future: [h0.present].concat(h0.future).slice(0, 30) };
      });
    }, []);

    const redo = useCallback(() => {
      setHist(h0 => {
        if (!h0.future.length) return h0;
        const nxt = h0.future[0];
        return { past: h0.past.concat([h0.present]).slice(-30), present: nxt, future: h0.future.slice(1) };
      });
    }, []);

    // Generate lightweight thumbnails lazily
    useEffect(() => {
      let alive = true;
      doc.pages.forEach(pg => {
        const key = pg.id + ":" + (pg.rotation || 0);
        if (pg.isBlank || thumbCacheRef.current[key]) return;
        const pdfJsDoc = pdfJsDocsRef.current[pg.sourceId];
        if (!pdfJsDoc) return;
        thumbCacheRef.current[key] = "pending";
        Viewer.renderThumbnailDataUrl(pdfJsDoc, pg.sourcePageIndex + 1, pg.rotation || 0, 120)
          .then(url => {
            if (!alive) return;
            thumbCacheRef.current[key] = url;
            setThumbs(t => ({ ...t, [key]: url }));
          })
          .catch(() => { delete thumbCacheRef.current[key]; });
      });
      return () => { alive = false; };
    }, [doc.pages]);

    const loadPdfBytes = async (bytes, fileName, mode, password, insertPos) => {
      setErrMsg("");
      setBusyMsg("Opening " + (fileName || "PDF") + "...");
      try {
        const meta = await Core.inspectPdfBytes(bytes, password);
        const pdfJsDoc = await Viewer.openPdfJsDoc(bytes, password);
        const srcId = nextSrcId();
        pdfJsDocsRef.current[srcId] = pdfJsDoc;

        const newPages = meta.pagesMeta.map(pm => ({
          id: nextPageId(),
          sourceId: srcId,
          sourcePageIndex: pm.sourcePageIndex,
          widthPt: pm.widthPt,
          heightPt: pm.heightPt,
          rotation: 0,
          isBlank: false,
          annotations: []
        }));

        if (mode === "open" || !doc.pages.length) {
          try {
            Object.values(pdfJsDocsRef.current || {}).forEach(oldDoc => {
              if (oldDoc && oldDoc !== pdfJsDoc && typeof oldDoc.destroy === "function") {
                try { oldDoc.destroy(); } catch (er) {}
              }
            });
          } catch (er) {}
          pdfJsDocsRef.current = { [srcId]: pdfJsDoc };
          // Old pages point at destroyed documents, so undo history starts fresh
          setHist({ past: [], present: { sources: { [srcId]: { bytes, password, name: fileName, metadata: meta.metadata } }, pages: newPages }, future: [] });
          setActivePage(0);
          setSelectedPages(new Set());
          setSelectedAnnotId(null);
          setSearchResults({ hitsByPage: {}, totalMatches: 0, totalChars: 0, activeFlatIdx: -1, flatList: [], searched: false });
          thumbCacheRef.current = {};
          setThumbs({});
          if (meta.metadata) {
            setExportOpts(o => ({
              ...o,
              metadata: {
                title: meta.metadata.title || "",
                author: meta.metadata.author || "",
                subject: meta.metadata.subject || ""
              }
            }));
          }
        } else if (mode === "insert") {
          const at = Math.max(0, Math.min(doc.pages.length, typeof insertPos === "number" ? insertPos : activePage + 1));
          commitDoc(d => {
            const nextPages = d.pages.slice();
            nextPages.splice(at, 0, ...newPages);
            return {
              sources: { ...d.sources, [srcId]: { bytes, password, name: fileName, metadata: meta.metadata } },
              pages: nextPages
            };
          });
        } else {
          commitDoc(d => ({
            sources: { ...d.sources, [srcId]: { bytes, password, name: fileName, metadata: meta.metadata } },
            pages: d.pages.concat(newPages)
          }));
        }
        if (pwdPrompt) closeModalAnim("pwd", () => setPwdPrompt(null));
        else setPwdPrompt(null);
        toast((mode === "insert" ? "Inserted " : mode === "merge" ? "Merged " : "Opened ") + newPages.length + " pages ✓");
      } catch (err) {
        if (err && (err.code === "PASSWORD_REQUIRED" || err.code === "INCORRECT_PASSWORD")) {
          setPwdPrompt({
            fileName,
            bytes,
            mode,
            insertPos,
            pwdInput: "",
            err: err.code === "INCORRECT_PASSWORD" ? "Incorrect password. Try again." : ""
          });
        } else {
          setErrMsg((err && err.message) || "Invalid or corrupt PDF file.");
        }
      } finally {
        setBusyMsg("");
      }
    };

    const handlePdfFiles = async (fileList, mode, insertPos) => {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (typeof f.size === "number" && f.size > 120 * 1024 * 1024) {
          setErrMsg("PDF file '" + (f.name || "file") + "' exceeds 120 MB safety limit.");
          continue;
        }
        const m = (i === 0 && (mode === "open" || mode === "insert")) ? mode : "merge";
        const buf = new Uint8Array(await f.arrayBuffer());
        await loadPdfBytes(buf, f.name, m, "", insertPos);
      }
    };

    const handleImagesToPdf = async fileList => {
      const raw = Array.from(fileList || []);
      if (!raw.length) return;
      const files = raw.filter(ImgOps.isImg).slice(0, 60);
      if (!files.length) {
        setErrMsg("Only raster images (JPG, PNG, WebP) are supported. SVG is blocked.");
        return;
      }
      setBusyMsg("Converting images to PDF...");
      try {
        const items = [];
        for (const f of files) {
          const dec = await ImgOps.decodeImageFile(f);
          if (dec.ok) {
            const res = await fetch(dec.src);
            const bytes = new Uint8Array(await res.arrayBuffer());
            URL.revokeObjectURL(dec.src);
            items.push({ bytes });
          }
        }
        if (!items.length) throw new Error("No valid raster images could be decoded.");
        const pdfBytes = await Core.imagesToPdfBytes(items, { pageSize: "a4", orientation: "auto", marginMm: 10, scaleMode: "fit" });
        await loadPdfBytes(pdfBytes, "images-to-pdf.pdf", doc.pages.length ? "merge" : "open", "");
      } catch (err) {
        setErrMsg(err.message || "Images to PDF failed");
      } finally {
        setBusyMsg("");
      }
    };

    const createBlankDocument = () => {
      const preset = Core.PAGE_PRESETS[blankSizeKey] || Core.PAGE_PRESETS.a4;
      const blankPg = {
        id: nextPageId(),
        sourceId: null,
        sourcePageIndex: -1,
        widthPt: preset.w,
        heightPt: preset.h,
        rotation: 0,
        isBlank: true,
        blankColor: "#ffffff",
        annotations: []
      };
      commitDoc({ sources: {}, pages: [blankPg] });
      setActivePage(0);
      toast("New blank PDF created");
    };

    // Page operations
    const rotatePage = (idx, deg) => commitDoc(d => ({
      ...d,
      pages: d.pages.map((p, i) => i === idx ? { ...p, rotation: ((p.rotation || 0) + deg + 360) % 360 } : p)
    }));

    const duplicatePage = idx => commitDoc(d => {
      const src = d.pages[idx];
      if (!src) return d;
      const copy = {
        ...src,
        id: nextPageId(),
        annotations: (src.annotations || []).map(a => ({ ...a, id: Annot.nextAnnotId() }))
      };
      const next = d.pages.slice();
      next.splice(idx + 1, 0, copy);
      return { ...d, pages: next };
    });

    const deletePage = idx => commitDoc(d => {
      if (d.pages.length <= 1) return d;
      return { ...d, pages: d.pages.filter((_, i) => i !== idx) };
    });

    const insertBlankAfter = idx => {
      const ref = doc.pages[idx];
      const w = ref ? ref.widthPt : Core.PAGE_PRESETS.a4.w;
      const hPt = ref ? ref.heightPt : Core.PAGE_PRESETS.a4.h;
      const blankPg = {
        id: nextPageId(),
        sourceId: null,
        sourcePageIndex: -1,
        widthPt: w,
        heightPt: hPt,
        rotation: 0,
        isBlank: true,
        blankColor: "#ffffff",
        annotations: []
      };
      commitDoc(d => {
        const next = d.pages.slice();
        next.splice(idx + 1, 0, blankPg);
        return { ...d, pages: next };
      });
    };

    const movePage = (fromIdx, toIdx) => {
      if (fromIdx === toIdx || toIdx < 0 || toIdx >= doc.pages.length) return;
      commitDoc(d => {
        const next = d.pages.slice();
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return { ...d, pages: next };
      });
      setActivePage(toIdx);
    };

    // Annotation CRUD
    const addAnnot = (pageIdx, item) => {
      commitDoc(d => ({
        ...d,
        pages: d.pages.map((p, i) => i === pageIdx ? { ...p, annotations: (p.annotations || []).concat([item]) } : p)
      }));
      setSelectedAnnotId(item.id);
      if (item.type === "text") setTool("select");
    };

    const updateAnnot = (pageIdx, id, patch) => {
      patchDoc(d => ({
        ...d,
        pages: d.pages.map((p, i) => i === pageIdx ? {
          ...p,
          annotations: (p.annotations || []).map(a => a.id === id ? { ...a, ...patch } : a)
        } : p)
      }));
    };

    const commitAnnotUpdate = (pageIdx, id, patch) => {
      commitDoc(d => ({
        ...d,
        pages: d.pages.map((p, i) => i === pageIdx ? {
          ...p,
          annotations: (p.annotations || []).map(a => a.id === id ? { ...a, ...patch } : a)
        } : p)
      }));
    };

    const deleteAnnot = (pageIdx, id) => {
      commitDoc(d => ({
        ...d,
        pages: d.pages.map((p, i) => i === pageIdx ? {
          ...p,
          annotations: (p.annotations || []).filter(a => a.id !== id)
        } : p)
      }));
      setSelectedAnnotId(null);
    };

    const insertImageAnnot = async file => {
      if (!file || !doc.pages.length) return;
      if (!ImgOps.isImg(file)) {
        setErrMsg("Only raster images (JPG, PNG, WebP) are supported. SVG is blocked.");
        return;
      }
      const dec = await ImgOps.decodeImageFile(file);
      if (!dec.ok) { setErrMsg("Image open nahi ho paayi."); return; }
      const ratio = dec.img.naturalHeight / Math.max(1, dec.img.naturalWidth);
      const res = await fetch(dec.src);
      const bytes = new Uint8Array(await res.arrayBuffer());
      URL.revokeObjectURL(dec.src);
      const w = 0.28;
      const hNorm = Math.min(0.45, w * ratio * 0.72);
      addAnnot(activePage, {
        id: Annot.nextAnnotId(),
        type: "image",
        x: 0.35, y: 0.35, w, h: hNorm,
        src: URL.createObjectURL(new Blob([bytes], { type: file.type || "image/png" })),
        bytes,
        opacity: 1
      });
      setTool("select");
    };

    // Search text across PDF pages
    const runSearch = async () => {
      const q = searchQuery.trim();
      if (!q || !doc.pages.length) {
        setSearchResults({ hitsByPage: {}, totalMatches: 0, totalChars: 0, activeFlatIdx: -1, flatList: [], searched: false });
        return;
      }
      setBusyMsg("Searching text...");
      try {
        const hitsByPage = {};
        const flatList = [];
        let totalChars = 0;
        for (let i = 0; i < doc.pages.length; i++) {
          const pg = doc.pages[i];
          if (pg.isBlank) continue;
          const pdfDoc = pdfJsDocsRef.current[pg.sourceId];
          if (!pdfDoc) continue;
          const res = await Viewer.extractPageSearchHits(pdfDoc, pg.sourcePageIndex + 1, pg.rotation || 0, q);
          totalChars += res.textCount;
          if (res.matches.length) {
            hitsByPage[pg.id] = res.matches;
            res.matches.forEach((_, mIdx) => flatList.push({ pageId: pg.id, pageIdx: i, matchIdx: mIdx }));
          }
        }
        setSearchResults({
          hitsByPage,
          totalMatches: flatList.length,
          totalChars,
          activeFlatIdx: flatList.length ? 0 : -1,
          flatList,
          searched: true,
          searchedQuery: q
        });
        if (flatList.length) {
          setActivePage(flatList[0].pageIdx);
          const el = document.getElementById("pdf-pg-" + flatList[0].pageId);
          if (el) el.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "center" });
        }
      } catch (err) {
        setErrMsg("Search error: " + (err.message || err));
      } finally {
        setBusyMsg("");
      }
    };

    const jumpMatch = delta => {
      if (!searchResults.flatList.length) return;
      const nextIdx = (searchResults.activeFlatIdx + delta + searchResults.flatList.length) % searchResults.flatList.length;
      const hit = searchResults.flatList[nextIdx];
      setSearchResults(s => ({ ...s, activeFlatIdx: nextIdx }));
      setActivePage(hit.pageIdx);
      const el = document.getElementById("pdf-pg-" + hit.pageId);
      if (el) el.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "center" });
    };

    // Export / Extract / Split / Pages->Images / Print
    const downloadBytes = (bytes, filename, mime) => {
      const blob = new Blob([bytes], { type: mime || "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    };

    const buildRenderPageJpegFn = () => async (pIdx, dpi, quality) => {
      const pg = doc.pages[pIdx];
      const blob = await Viewer.renderCompositePageBlob(
        pdfJsDocsRef.current, pg, dpi, "image/jpeg", quality, Annot.drawAnnotationsTo2dCanvas
      );
      return new Uint8Array(await blob.arrayBuffer());
    };

    const handleBatchPdfs = async fileList => {
      const files = Array.from(fileList || []).slice(0, 25);
      if (!files.length) return;
      setModalErr("");
      setBatchResults([]);
      setBusyMsg("Batch processing " + files.length + " PDF(s)...");
      try {
        if (batchOp === "merge") {
          const sources = {};
          const pages = [];
          let totalOrig = 0;
          for (let fIdx = 0; fIdx < files.length; fIdx++) {
            const f = files[fIdx];
            const bytes = new Uint8Array(await f.arrayBuffer());
            totalOrig += bytes.length;
            const meta = await Core.inspectPdfBytes(bytes, "");
            const sid = "bsrc_" + fIdx;
            sources[sid] = { bytes, password: "", name: f.name };
            meta.pagesMeta.forEach(pm => pages.push({
              id: "bpg_" + fIdx + "_" + pm.sourcePageIndex,
              sourceId: sid, sourcePageIndex: pm.sourcePageIndex,
              widthPt: pm.widthPt, heightPt: pm.heightPt, rotation: 0, isBlank: false, annotations: []
            }));
          }
          const outBytes = await Core.buildEditedPdf({ sources, pages }, { compression: { mode: "lossless" } });
          const st = Core.getCompressionStats(totalOrig, outBytes.length);
          downloadBytes(outBytes, "batch-merged-" + files.length + "-files.pdf", "application/pdf");
          setBatchResults([{ name: "Merged (" + files.length + " files, " + pages.length + " pages)", orig: st.origBytes, out: st.outBytes, pct: st.reductionPct, ok: true }]);
          toast("Batch merged " + files.length + " PDFs ✓");
          return;
        }
        const results = [];
        const compMode = batchOp === "compress-low" ? "low" : batchOp === "compress-medium" ? "medium" : "lossless";
        for (let fIdx = 0; fIdx < files.length; fIdx++) {
          const f = files[fIdx];
          setBusyMsg("Batch " + (fIdx + 1) + "/" + files.length + ": " + f.name);
          try {
            const bytes = new Uint8Array(await f.arrayBuffer());
            const meta = await Core.inspectPdfBytes(bytes, "");
            let jsDoc = null;
            if (compMode !== "lossless") jsDoc = await Viewer.openPdfJsDoc(bytes, "");
            try {
              const sid = "b_" + fIdx;
              const tmpDoc = {
                sources: { [sid]: { bytes, password: "", name: f.name } },
                pages: meta.pagesMeta.map(pm => ({
                  id: "bp_" + pm.sourcePageIndex, sourceId: sid, sourcePageIndex: pm.sourcePageIndex,
                  widthPt: pm.widthPt, heightPt: pm.heightPt, rotation: 0, isBlank: false, annotations: []
                }))
              };
              const outBytes = await Core.buildEditedPdf(tmpDoc, {
                compression: { mode: compMode },
                watermark: batchOp === "watermark" ? { enabled: true, text: batchWmText || "CONFIDENTIAL", size: 42, opacity: 0.25, angle: 40, color: "#64748b" } : { enabled: false },
                renderPageJpeg: jsDoc ? async (pIdx, dpi, quality) => {
                  const blob = await Viewer.renderCompositePageBlob({ [sid]: jsDoc }, tmpDoc.pages[pIdx], dpi, "image/jpeg", quality);
                  return new Uint8Array(await blob.arrayBuffer());
                } : null
              });
              const st = Core.getCompressionStats(bytes.length, outBytes.length);
              const outName = f.name.replace(/\.pdf$/i, "") + "-" + batchOp + ".pdf";
              downloadBytes(outBytes, outName, "application/pdf");
              results.push({ name: f.name, orig: st.origBytes, out: st.outBytes, pct: st.reductionPct, ok: true });
            } finally {
              if (jsDoc && jsDoc.destroy) try { jsDoc.destroy(); } catch (er) {}
            }
          } catch (fileErr) {
            results.push({ name: f.name, orig: f.size, out: 0, pct: 0, ok: false, err: fileErr.message || "Failed" });
          }
        }
        setBatchResults(results);
        toast("Batch processed " + results.filter(r => r.ok).length + "/" + files.length + " PDF(s) ✓");
      } catch (err) {
        setModalErr((err && err.message) || "Batch processing failed.");
      } finally {
        setBusyMsg("");
      }
    };

    const handleExportPdf = async () => {
      if (!doc.pages.length) return;
      if (exportOpts.password.enabled && !String(exportOpts.password.userPassword || "").trim()) {
        setModalErr("Please enter an Open Password or uncheck Password Protect.");
        return;
      }
      setBusyMsg("Exporting PDF...");
      setErrMsg("");
      setModalErr("");
      try {
        const opts = {
          ...exportOpts,
          password: (exportOpts.password.enabled && exportOpts.password.userPassword)
            ? { userPassword: exportOpts.password.userPassword, ownerPassword: exportOpts.password.ownerPassword }
            : null,
          renderPageJpeg: buildRenderPageJpegFn(),
          onProgress: (p, tot) => setBusyMsg("Exporting PDF page " + p + "/" + tot + "...")
        };
        const outBytes = await Core.buildEditedPdf(doc, opts);
        const origTotalBytes = Object.values(doc.sources || {}).reduce((acc, s) => acc + ((s && s.bytes && s.bytes.length) || 0), 0);
        const stats = Core.getCompressionStats ? Core.getCompressionStats(origTotalBytes, outBytes.length) : null;
        downloadBytes(outBytes, "edited-document-" + new Date().toISOString().slice(0, 10) + ".pdf", "application/pdf");
        closeModalAnim("export", () => { setExportOpen(false); setModalErr(""); });
        const diffNote = (stats && stats.origBytes > 0)
          ? (stats.savedBytes > 0 ? (" · -" + stats.reductionPct + "% from " + Loader.formatBytes(stats.origBytes)) : (" · was " + Loader.formatBytes(stats.origBytes)))
          : "";
        toast("PDF saved (" + Loader.formatBytes(outBytes.length) + diffNote + ") ✓");
      } catch (err) {
        setModalErr((err && err.message) || "PDF export failed.");
      } finally {
        setBusyMsg("");
      }
    };

    const handleExtractSelected = async () => {
      const idxs = Array.from(selectedPages).sort((a, b) => a - b);
      if (!idxs.length) return;
      const rangeStr = idxs.map(i => i + 1).join(",");
      setBusyMsg("Extracting selected pages...");
      try {
        const outBytes = await Core.buildEditedPdf(doc, { pageRange: rangeStr, compression: { mode: "lossless" } });
        downloadBytes(outBytes, "extracted-pages.pdf", "application/pdf");
        toast("Extracted " + idxs.length + " pages ✓");
      } catch (err) {
        setErrMsg(err.message || "Extract failed");
      } finally {
        setBusyMsg("");
      }
    };

    const handleSplitExport = async () => {
      const list = splitRanges.split(";").map(s => s.trim()).filter(Boolean);
      if (!list.length) { setModalErr("Enter semicolon-separated page ranges (e.g. 1-2; 3-4)."); return; }
      setBusyMsg("Splitting PDF...");
      setModalErr("");
      try {
        const parts = await Core.splitPdfByRanges(doc, list, { compression: { mode: "lossless" } });
        parts.forEach((pt, i) => downloadBytes(pt.bytes, "split-part-" + (i + 1) + ".pdf", "application/pdf"));
        closeModalAnim("split", () => { setSplitOpen(false); setModalErr(""); });
        toast("Split into " + parts.length + " PDF files ✓");
      } catch (err) {
        setModalErr(err.message || "Split failed");
      } finally {
        setBusyMsg("");
      }
    };

    const handlePagesToImages = async () => {
      if (!doc.pages.length) return;
      setBusyMsg("Exporting pages as images...");
      setModalErr("");
      try {
        const indices = Core.parsePageRange(exportOpts.pageRange || "all", doc.pages.length);
        const fmt = exportOpts.imgExportFmt === "png" ? "image/png" : "image/jpeg";
        const ext = exportOpts.imgExportFmt === "png" ? "png" : "jpg";
        for (let i = 0; i < indices.length; i++) {
          const pIdx = indices[i];
          setBusyMsg("Rendering image " + (i + 1) + "/" + indices.length + "...");
          const blob = await Viewer.renderCompositePageBlob(
            pdfJsDocsRef.current, doc.pages[pIdx], exportOpts.imgExportDpi || 150, fmt, 0.9, Annot.drawAnnotationsTo2dCanvas
          );
          downloadBytes(new Uint8Array(await blob.arrayBuffer()), "page-" + (pIdx + 1) + "." + ext, fmt);
        }
        toast("Exported " + indices.length + " page image(s) ✓");
      } catch (err) {
        setModalErr(err.message || "Image export failed");
      } finally {
        setBusyMsg("");
      }
    };

    const handlePrintPdf = async () => {
      if (!doc.pages.length) return;
      setBusyMsg("Preparing crisp print preview...");
      try {
        // Export edited vector/composite PDF into a Blob URL and print via hidden iframe for exact physical scale
        const outBytes = await Core.buildEditedPdf(doc, {
          ...exportOpts,
          password: null,
          compression: { mode: "lossless" }
        });
        const blob = new Blob([outBytes], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const iframe = document.createElement("iframe");
        iframe.style.position = "fixed";
        iframe.style.right = "0";
        iframe.style.bottom = "0";
        iframe.style.width = "1px";
        iframe.style.height = "1px";
        iframe.style.opacity = "0";
        iframe.style.pointerEvents = "none";
        iframe.style.border = "0";
        const fallbackTimer = setTimeout(() => setBusyMsg(""), 8000);
        iframe.onload = () => {
          clearTimeout(fallbackTimer);
          setBusyMsg("");
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (e) {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          setTimeout(() => { iframe.remove(); URL.revokeObjectURL(url); }, 60000);
        };
        iframe.onerror = () => {
          clearTimeout(fallbackTimer);
          setBusyMsg("");
          iframe.remove();
          URL.revokeObjectURL(url);
          setErrMsg("Print preview failed to load");
        };
        iframe.src = url;
        document.body.appendChild(iframe);
      } catch (err) {
        setBusyMsg("");
        setErrMsg(err.message || "Print preview failed");
      }
    };

    useEffect(() => {
      const onKey = e => {
        if (e.key === "Escape") {
          if (pwdPrompt) { e.preventDefault(); closeModalAnim("pwd", () => setPwdPrompt(null)); return; }
          if (splitOpen) { e.preventDefault(); closeModalAnim("split", () => { setSplitOpen(false); setModalErr(""); }); return; }
          if (exportOpen) { e.preventDefault(); closeModalAnim("export", () => { setExportOpen(false); setModalErr(""); }); return; }
          if (metaOpen) { e.preventDefault(); closeModalAnim("meta", () => setMetaOpen(false)); return; }
          if (batchOpen) { e.preventDefault(); closeModalAnim("batch", () => setBatchOpen(false)); return; }
          if (stampOpen) { e.preventDefault(); setStampOpen(false); return; }
        }
        if (pwdPrompt || splitOpen || exportOpen || sigOpen || metaOpen || batchOpen) return;
        const tag = (e.target && e.target.tagName) || "";
        const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable);
        if (typing) return;
        if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
          e.preventDefault();
          if (e.key.toLowerCase() === "y" || e.shiftKey) redo();
          else undo();
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && selectedAnnotId) {
          e.preventDefault();
          deleteAnnot(activePage, selectedAnnotId);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [pwdPrompt, splitOpen, exportOpen, sigOpen, metaOpen, batchOpen, stampOpen, selectedAnnotId, activePage, undo, redo, closeModalAnim]);

    // Active selected annotation object for contextual inspector
    const activePageObj = doc.pages[activePage] || null;
    const selectedAnnot = (activePageObj && selectedAnnotId)
      ? (activePageObj.annotations || []).find(a => a.id === selectedAnnotId) || null
      : null;

    const TOOLS = [
      { id: "select", label: "Select", icon: I.select },
      { id: "text", label: "T+ Text", icon: I.textType || I.edit },
      { id: "highlight", label: "Highlight", icon: I.highlight },
      { id: "underline", label: "U Under", icon: I.underline },
      { id: "strike", label: "S Strike", icon: I.strike },
      { id: "draw", label: "Draw", icon: I.edit },
      { id: "rect", label: "Rect", icon: I.rect },
      { id: "circle", label: "Circle", icon: I.circle },
      { id: "arrow", label: "Arrow", icon: I.arrowDiag }
    ];
    const curAnnotType = selectedAnnot ? selectedAnnot.type : tool;
    const isColorAnnot = ["text", "highlight", "underline", "strike", "draw", "rect", "circle", "arrow"].includes(curAnnotType);
    const isStrokeAnnot = ["draw", "rect", "circle", "arrow", "underline", "strike"].includes(curAnnotType);
    const isOpacityAnnot = ["stamp", "signature", "image", "highlight", "rect", "circle", "draw"].includes(curAnnotType);

    return h("div", { className: "pdf-ed-shell" },
      h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, ref: openInp, onChange: e => { handlePdfFiles(e.target.files, "open"); e.target.value = ""; } }),
      h("input", { type: "file", accept: "application/pdf,.pdf", multiple: true, hidden: true, ref: mergeInp, onChange: e => { handlePdfFiles(e.target.files, "merge"); e.target.value = ""; } }),
      h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, ref: insertPdfInp, onChange: e => { handlePdfFiles(e.target.files, "insert", insertAfterPage); e.target.value = ""; } }),
      h("input", { type: "file", accept: "application/pdf,.pdf", multiple: true, hidden: true, ref: batchPdfInp, onChange: e => { handleBatchPdfs(e.target.files); e.target.value = ""; } }),
      h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, ref: imgPdfInp, onChange: e => { handleImagesToPdf(e.target.files); e.target.value = ""; } }),
      errMsg && h("div", { className: "alert-bar", role: "alert" },
        h("span", null, I.warn || "!", " ", errMsg),
        h("button", { className: "sm", onClick: () => setErrMsg("") }, "OK")
      ),
      busyMsg && h("div", { className: "busy-bar", role: "status" }, busyMsg),

      // Main Document Toolbar
      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "PDF Editor Pro"),
          h("small", null, doc.pages.length ? doc.pages.length + " pages · 100% Local & Vector-preserving" : "Import PDF, Merge, Annotate, Reorder & Encrypt")
        ),
        doc.pages.length > 0 && h("div", { className: "btns" },
          h("button", { className: "p", onClick: () => openInp.current && openInp.current.click() }, I.folder || null, "Open PDF"),
          h("button", { onClick: () => mergeInp.current && mergeInp.current.click() }, I.plus || null, "Merge PDFs"),
          h("button", { onClick: () => imgPdfInp.current && imgPdfInp.current.click() }, I.image || null, "Img to PDF"),
          h("span", { className: "btn-sep", "aria-hidden": "true" }),
          h("button", { onClick: undo, disabled: !hist.past.length, "aria-label": "Undo PDF edit", title: "Undo (Ctrl+Z)" }, I.undo || "↩"),
          h("button", { onClick: redo, disabled: !hist.future.length, "aria-label": "Redo PDF edit", title: "Redo (Ctrl+Y)" }, I.redo || "↪"),
          h("span", { className: "btn-sep", "aria-hidden": "true" }),
          h("button", { className: "sm", onClick: () => setSearchOpen(s => !s), "aria-pressed": searchOpen }, I.search || null, "Search"),
          h("button", { className: "sm", onClick: () => setShowThumbs(s => !s), "aria-pressed": showThumbs }, I.pages || null, "Pages"),
          h("span", { className: "btn-sep", "aria-hidden": "true" }),
          h("button", { onClick: () => { setModalErr(""); setExportOpen(true); } }, I.gear || null, "Export / Tools"),
          h("button", { className: "p", onClick: handlePrintPdf }, I.print || null, "Print")
        )
      ),

      // Zoom + Search Sub-bar
      doc.pages.length > 0 && h("div", { className: "nui pdf-view-bar" },
        h("div", { className: "cal-stepper" },
          h("button", { className: "sm", "aria-label": "Zoom out", onClick: () => { setFitMode("manual"); setZoomScale(z => Math.max(0.4, +(z - 0.15).toFixed(2))); } }, I.minus || "−"),
          h("span", { style: { minWidth: 42, textAlign: "center", fontWeight: 600 } }, Math.round(zoomScale * 100) + "%"),
          h("button", { className: "sm", "aria-label": "Zoom in", onClick: () => { setFitMode("manual"); setZoomScale(z => Math.min(3, +(z + 0.15).toFixed(2))); } }, I.plus || "+")
        ),
        h("div", { className: "btn-group" },
          h("button", { className: "sm " + (fitMode === "width" ? "p" : ""), onClick: () => { setFitMode("width"); setZoomScale(1); } }, "Fit Width"),
          h("button", { className: "sm " + (fitMode === "page" ? "p" : ""), onClick: () => { setFitMode("page"); setZoomScale(1); } }, "Fit Page")
        ),
        h("span", { className: "btn-sep", "aria-hidden": "true" }),
        h("button", { className: "sm", onClick: () => { setModalErr(""); setSplitOpen(true); } }, I.split || null, "Split"),
        h("button", { className: "sm", onClick: () => { setInsertAfterPage(activePage + 1); insertPdfInp.current && insertPdfInp.current.click(); }, title: "Insert PDF pages after current page (" + (activePage + 1) + ")" }, I.plus || null, "Insert After Pg " + (activePage + 1)),
        h("button", { className: "sm", onClick: () => setMetaOpen(true), title: "Inspect PDF Metadata & Size" }, I.info || null, "Info"),
        h("button", { className: "sm", onClick: () => { setModalErr(""); setBatchOpen(true); }, title: "Batch Compress / Merge / Watermark multiple PDFs" }, I.layers || null, "Batch PDFs"),
        selectedPages.size > 0 && h("button", { className: "sm p", onClick: handleExtractSelected }, I.extract || null, "Extract (" + selectedPages.size + ")")
      ),

      searchOpen && h("div", { className: "ctrl pdf-subbar" },
        h("input", {
          type: "text",
          "aria-label": "Search text inside PDF",
          placeholder: "Search text in PDF...",
          value: searchQuery,
          style: { flex: 1, minWidth: 150 },
          onChange: e => setSearchQuery(e.target.value),
          onKeyDown: e => { if (e.key === "Enter") runSearch(); }
        }),
        h("button", { className: "sm p", onClick: runSearch }, "Find"),
        searchResults.totalMatches > 0 && h(React.Fragment, null,
          h("span", { className: "note" }, (searchResults.activeFlatIdx + 1) + "/" + searchResults.totalMatches),
          h("button", { className: "sm", "aria-label": "Previous match", onClick: () => jumpMatch(-1) }, I.prev || "◀"),
          h("button", { className: "sm", "aria-label": "Next match", onClick: () => jumpMatch(1) }, I.next || "▶")
        ),
        searchResults.searched && searchResults.searchedQuery === searchQuery.trim() && searchResults.totalMatches === 0 && searchResults.totalChars === 0 && h("span", { className: "note" }, "No extractable text (scanned/image PDF)."),
        searchResults.searched && searchResults.searchedQuery === searchQuery.trim() && searchResults.totalMatches === 0 && searchResults.totalChars > 0 && h("span", { className: "note" }, "0 matches found."),
        h("button", { className: "sm", "aria-label": "Close search", onClick: () => setSearchOpen(false) }, I.close || "×")
      ),

      // Annotation Floating Liquid Glass Tool Dock
      doc.pages.length > 0 && h("div", { className: "pdf-tool-dock", role: "toolbar", "aria-label": "PDF annotation tools" },
        TOOLS.map((t, idx) => h(React.Fragment, { key: t.id },
          (idx === 1 || idx === 5) && h("span", { className: "dock-sep", "aria-hidden": "true" }),
          h("button", {
            className: "sec-pill" + (tool === t.id ? " on" : ""),
            "aria-pressed": tool === t.id,
            onClick: () => setTool(t.id)
          }, t.icon || null, t.label)
        )),
        h("span", { className: "dock-sep", "aria-hidden": "true" }),
        h("button", { className: "sec-pill", onClick: () => setSigOpen(true) }, I.signature || I.edit || null, "Signature"),
        h("button", { className: "sec-pill", onClick: () => setStampOpen(s => !s) }, I.stamp || null, "Stamp"),
        h("button", { className: "sec-pill", onClick: () => insertImgInp.current && insertImgInp.current.click() }, I.image || null, "Image"),
        h("input", { type: "file", accept: "image/*", hidden: true, ref: insertImgInp, onChange: e => { if (e.target.files[0]) insertImageAnnot(e.target.files[0]); e.target.value = ""; } })
      ),

      stampOpen && h("div", { className: "ctrl pdf-subbar" },
        h("span", { className: "note" }, "Insert stamp:"),
        Annot.STAMPS_LIST.map(st => h("button", {
          key: st.label,
          className: "sm",
          style: { color: st.color, fontWeight: 700 },
          onClick: () => {
            const url = Annot.makeStampDataUrl(st.label, st.color);
            addAnnot(activePage, { id: Annot.nextAnnotId(), type: "stamp", x: 0.3, y: 0.25, w: 0.28, h: 0.08, src: url, opacity: 0.92 });
            setStampOpen(false);
            setTool("select");
          }
        }, st.label)),
        h("button", { className: "sm", "aria-label": "Close stamps", style: { marginLeft: "auto" }, onClick: () => setStampOpen(false) }, I.close || "×")
      ),

      // Empty State vs 3-Region Studio Workspace Layout
      doc.pages.length === 0 ? h("div", { className: "onboard" },
        h("div", { className: "onboard-head" },
          h("h2", null, "Professional Vector PDF Editor"),
          h("span", { className: "brand-badge" }, "100% Local · Vector")
        ),
        h("p", { className: "note", style: { margin: 0 } }, "Open PDFs from your device, merge multiple files, convert images to PDF, reorder/rotate pages, annotate, compress, and password-protect locally."),
        h("div", { className: "btns pdf-empty-actions", style: { marginTop: 6 } },
          h("button", { className: "p", onClick: () => openInp.current && openInp.current.click() }, I.folder || null, "Open PDF"),
          h("button", { onClick: () => imgPdfInp.current && imgPdfInp.current.click() }, I.image || null, "Images to PDF"),
          h("select", { "aria-label": "Blank PDF page size", value: blankSizeKey, onChange: e => setBlankSizeKey(e.target.value) },
            h("option", { value: "a4" }, "A4 Blank"),
            h("option", { value: "a5" }, "A5 Blank"),
            h("option", { value: "letter" }, "Letter Blank")
          ),
          h("button", { onClick: createBlankDocument }, I.pdf || null, "New Blank PDF"),
          h("button", { onClick: () => { setModalErr(""); setBatchOpen(true); } }, I.layers || null, "Batch PDFs")
        )
      ) : h("div", { className: "pdf-workspace" },
        // Thumbnails / Page Manager Rail
        showThumbs && h("div", { className: "pdf-thumb-rail", "aria-label": "Page thumbnails and reorder" },
          doc.pages.map((pg, idx) => {
            const key = pg.id + ":" + (pg.rotation || 0);
            const tUrl = thumbs[key];
            const isSel = selectedPages.has(idx);
            return h("div", {
              key: pg.id,
              className: "pdf-thumb-item" + (idx === activePage ? " active" : ""),
              draggable: true,
              onDragStart: () => { dragThumbIdx.current = idx; },
              onDragOver: e => e.preventDefault(),
              onDrop: () => {
                if (dragThumbIdx.current >= 0 && dragThumbIdx.current !== idx) movePage(dragThumbIdx.current, idx);
                dragThumbIdx.current = -1;
              },
              onClick: () => {
                setActivePage(idx);
                const el = document.getElementById("pdf-pg-" + pg.id);
                if (el) el.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
              }
            },
              h("div", { className: "pdf-thumb-top" },
                h("input", {
                  type: "checkbox",
                  "aria-label": "Select page " + (idx + 1),
                  checked: isSel,
                  onClick: e => e.stopPropagation(),
                  onChange: e => {
                    const chk = e.target.checked;
                    setSelectedPages(prev => {
                      const next = new Set(prev);
                      if (chk) next.add(idx); else next.delete(idx);
                      return next;
                    });
                  }
                }),
                h("span", null, String(idx + 1))
              ),
              pg.isBlank
                ? h("div", { className: "pdf-thumb-blank" }, "Blank")
                : (tUrl ? h("img", { src: tUrl, alt: "Page " + (idx + 1) + " thumbnail" }) : h("div", { className: "pdf-thumb-blank" }, "...")),
              h("div", { className: "pdf-thumb-mv", onClick: e => e.stopPropagation() },
                h("button", { className: "sm", "aria-label": "Move page up", disabled: idx === 0, onClick: () => movePage(idx, idx - 1) }, I.arrowU || "↑"),
                h("button", { className: "sm", "aria-label": "Move page down", disabled: idx === doc.pages.length - 1, onClick: () => movePage(idx, idx + 1) }, I.arrowD || "↓")
              )
            );
          })
        ),

        // Main Pages Viewport
        h("div", { className: "pdf-pages-col" },
          doc.pages.map((pg, idx) => h(PdfPageCard, {
            key: pg.id,
            page: pg,
            pageIdx: idx,
            totalPages: doc.pages.length,
            pdfJsDoc: pg.isBlank ? null : pdfJsDocsRef.current[pg.sourceId],
            zoomScale,
            fitMode,
            containerW: viewportBox.w - (showThumbs && viewportBox.w > 720 ? 180 : 0) - (viewportBox.w > 1120 && (tool !== "select" || selectedAnnot) ? 300 : 0),
            containerH: viewportBox.h,
            tool,
            toolStyle,
            selectedAnnotId,
            searchHits: searchResults.hitsByPage[pg.id] || null,
            isActivePage: idx === activePage,
            onActivatePage: setActivePage,
            onSelectAnnot: setSelectedAnnotId,
            onAddAnnot: addAnnot,
            onBeginAnnotChange: pushSnapshot,
            onUpdateAnnot: updateAnnot,
            onDeleteAnnot: deleteAnnot,
            onRotatePage: rotatePage,
            onDuplicatePage: duplicatePage,
            onDeletePage: deletePage,
            onInsertBlankAfter: insertBlankAfter
          }))
        ),

        // Right Properties Panel (contextual inspector on desktop, inline bar on <=1120px)
        (tool !== "select" || selectedAnnot) && h("div", { className: "pdf-props-panel", "aria-label": "Annotation properties" },
          h("div", { className: "pdf-props-head" },
            h("span", null, selectedAnnot ? ("Selected: " + selectedAnnot.type) : ("Tool: " + tool)),
            selectedAnnot && h("button", { className: "sm", "aria-label": "Deselect annotation", onClick: () => setSelectedAnnotId(null) }, I.close || "×")
          ),
          selectedAnnot && selectedAnnot.type === "text" && h("div", { className: "prop-group" },
            h("span", { className: "prop-label" }, "Text"),
            h("textarea", {
              rows: 3,
              "aria-label": "Edit text overlay",
              value: selectedAnnot.text,
              style: { width: "100%" },
              onFocus: pushSnapshot,
              onChange: e => updateAnnot(activePage, selectedAnnot.id, { text: e.target.value })
            }),
            h("span", { className: "note" }, "Overlay text; original embedded PDF text stays intact.")
          ),
          isColorAnnot && h("div", { className: "prop-group" },
            h("span", { className: "prop-label" }, "Color"),
            h("div", { className: "prop-row" },
              ["#000000", "#1d4ed8", "#b91c1c", "#15803d", "#facc15"].map(c => h("button", {
                key: c,
                className: "swatch" + (((selectedAnnot ? selectedAnnot.color : toolStyle.color) === c) ? " on" : ""),
                style: { backgroundColor: c },
                "aria-label": "Color " + c,
                onClick: () => {
                  if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { color: c });
                  else setToolStyle(s => ({ ...s, color: c, highlightColor: c }));
                }
              }))
            )
          ),
          curAnnotType === "text" && h(React.Fragment, null,
            h("div", { className: "prop-group" },
              h("span", { className: "prop-label" }, "Font & Size"),
              h("div", { className: "prop-row" },
                h("select", {
                  "aria-label": "Font family",
                  style: { flex: 1 },
                  value: selectedAnnot ? (selectedAnnot.fontFamily || "sans") : toolStyle.fontFamily,
                  onChange: e => {
                    const v = e.target.value;
                    if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { fontFamily: v });
                    else setToolStyle(s => ({ ...s, fontFamily: v }));
                  }
                }, h("option", { value: "sans" }, "Sans"), h("option", { value: "serif" }, "Serif"), h("option", { value: "mono" }, "Mono")),
                h("div", { className: "cal-stepper" },
                  h("button", {
                    className: "sm",
                    onClick: () => {
                      const cur = selectedAnnot ? (selectedAnnot.fontSize || 16) : toolStyle.fontSize;
                      const nxt = Math.max(8, cur - 2);
                      if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { fontSize: nxt });
                      else setToolStyle(s => ({ ...s, fontSize: nxt }));
                    }
                  }, "A−"),
                  h("span", { style: { minWidth: 34, textAlign: "center", fontWeight: 600 } }, (selectedAnnot ? (selectedAnnot.fontSize || 16) : toolStyle.fontSize) + "pt"),
                  h("button", {
                    className: "sm",
                    onClick: () => {
                      const cur = selectedAnnot ? (selectedAnnot.fontSize || 16) : toolStyle.fontSize;
                      const nxt = Math.min(72, cur + 2);
                      if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { fontSize: nxt });
                      else setToolStyle(s => ({ ...s, fontSize: nxt }));
                    }
                  }, "A+")
                )
              )
            ),
            h("div", { className: "prop-group" },
              h("span", { className: "prop-label" }, "Style & Align"),
              h("div", { className: "prop-row" },
                h("div", { className: "btn-group" },
                  h("button", {
                    className: "sm " + ((selectedAnnot ? selectedAnnot.bold : toolStyle.bold) ? "p" : ""),
                    onClick: () => {
                      const nxt = !(selectedAnnot ? selectedAnnot.bold : toolStyle.bold);
                      if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { bold: nxt });
                      else setToolStyle(s => ({ ...s, bold: nxt }));
                    }
                  }, "B"),
                  h("button", {
                    className: "sm " + ((selectedAnnot ? selectedAnnot.italic : toolStyle.italic) ? "p" : ""),
                    onClick: () => {
                      const nxt = !(selectedAnnot ? selectedAnnot.italic : toolStyle.italic);
                      if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { italic: nxt });
                      else setToolStyle(s => ({ ...s, italic: nxt }));
                    }
                  }, "I"),
                  ["left", "center", "right"].map(al => h("button", {
                    key: al,
                    className: "sm " + ((selectedAnnot ? (selectedAnnot.align || "left") : toolStyle.align) === al ? "p" : ""),
                    onClick: () => {
                      if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { align: al });
                      else setToolStyle(s => ({ ...s, align: al }));
                    }
                  }, al[0].toUpperCase()))
                ),
                selectedAnnot && h("button", {
                  className: "sm " + (selectedAnnot.bgColor ? "p" : ""),
                  onClick: () => commitAnnotUpdate(activePage, selectedAnnot.id, { bgColor: selectedAnnot.bgColor ? "" : "#ffffff" })
                }, "White BG")
              )
            )
          ),
          isStrokeAnnot && h("div", { className: "prop-group" },
            h("span", { className: "prop-label" }, "Stroke"),
            h("div", { className: "prop-row" },
              [1.5, 2.5, 4].map(sw => {
                const curSw = selectedAnnot ? (selectedAnnot.strokeWidth || 2.5) : toolStyle.strokeWidth;
                return h("button", {
                  key: sw,
                  className: "sm " + (Math.abs(curSw - sw) < 0.2 ? "p" : ""),
                  onClick: () => {
                    if (selectedAnnot) commitAnnotUpdate(activePage, selectedAnnot.id, { strokeWidth: sw });
                    else setToolStyle(s => ({ ...s, strokeWidth: sw }));
                  }
                }, sw + "px");
              })
            )
          ),
          isOpacityAnnot && h("div", { className: "prop-group" },
            h("span", { className: "prop-label" }, "Opacity: " + Math.round(((selectedAnnot ? (selectedAnnot.opacity ?? 1) : (curAnnotType === "highlight" ? 0.35 : 1))) * 100) + "%"),
            h("input", {
              type: "range",
              "aria-label": "Annotation opacity",
              min: 0.2,
              max: 1,
              step: 0.05,
              value: selectedAnnot ? (selectedAnnot.opacity ?? 1) : (curAnnotType === "highlight" ? 0.35 : 1),
              onPointerDown: pushSnapshot,
              onChange: e => {
                const op = +e.target.value;
                if (selectedAnnot) updateAnnot(activePage, selectedAnnot.id, { opacity: op });
              }
            })
          ),
          selectedAnnot && h("div", { className: "prop-footer" },
            h("button", { className: "sm danger", onClick: () => deleteAnnot(activePage, selectedAnnot.id) }, I.trash || null, "Delete")
          )
        )
      ),

      // Password Unlock Prompt
      pwdPrompt && h("div", { className: "pdf-modal-back" + (closingModal === "pwd" ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "Unlock password-protected PDF" },
        h("form", {
          className: "pdf-modal",
          onSubmit: e => { e.preventDefault(); loadPdfBytes(pwdPrompt.bytes, pwdPrompt.fileName, pwdPrompt.mode, pwdPrompt.pwdInput, pwdPrompt.insertPos); }
        },
          h("input", { type: "text", name: "username", autoComplete: "username", value: pwdPrompt.fileName || "pdf-document", readOnly: true, hidden: true }),
          h("h3", null, I.lock || null, " Password Required"),
          h("p", { className: "note" }, "Enter password to open: " + pwdPrompt.fileName),
          pwdPrompt.err && h("p", { style: { color: "var(--danger)", fontSize: 13 } }, pwdPrompt.err),
          h("input", {
            type: "password",
            autoComplete: "current-password",
            "aria-label": "PDF Password",
            placeholder: "PDF password...",
            value: pwdPrompt.pwdInput,
            onChange: e => setPwdPrompt(p => ({ ...p, pwdInput: e.target.value }))
          }),
          h("div", { className: "edr", style: { justifyContent: "flex-end" } },
            h("button", { type: "button", onClick: () => closeModalAnim("pwd", () => setPwdPrompt(null)) }, "Cancel"),
            h("button", { type: "submit", className: "p" }, "Unlock")
          )
        )
      ),

      // Signature Pad Modal
      sigOpen && h(Annot.SignatureModal, {
        onCancel: () => setSigOpen(false),
        onSave: url => {
          addAnnot(activePage, { id: Annot.nextAnnotId(), type: "signature", x: 0.35, y: 0.72, w: 0.28, h: 0.09, src: url, opacity: 1 });
          setSigOpen(false);
          setTool("select");
        }
      }),

      // Split Modal
      splitOpen && h("div", { className: "pdf-modal-back" + (closingModal === "split" ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "Split PDF by page ranges", onClick: e => { if (e.target === e.currentTarget) closeModalAnim("split", () => { setSplitOpen(false); setModalErr(""); }); } },
        h("div", { className: "pdf-modal" },
          h("h3", null, I.split || null, " Split PDF by Ranges"),
          modalErr && h("div", { className: "alert-bar", role: "alert" }, h("span", null, modalErr), h("button", { className: "sm", onClick: () => setModalErr("") }, "OK")),
          h("p", { className: "note" }, "Total pages: " + doc.pages.length + ". Separate output files with semicolons (e.g. 1-2; 3-" + doc.pages.length + ")."),
          h("input", { type: "text", value: splitRanges, onChange: e => setSplitRanges(e.target.value), "aria-label": "Split page ranges" }),
          h("div", { className: "edr", style: { justifyContent: "flex-end" } },
            h("button", { onClick: () => closeModalAnim("split", () => { setSplitOpen(false); setModalErr(""); }) }, "Cancel"),
            h("button", { className: "p", onClick: handleSplitExport }, "Split & Download")
          )
        )
      ),

      // Export / Compression / Watermark / Page Numbers / Password / Pages-to-Images Modal
      exportOpen && h("div", { className: "pdf-modal-back" + (closingModal === "export" ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "PDF Export and Utilities", onClick: e => { if (e.target === e.currentTarget) closeModalAnim("export", () => { setExportOpen(false); setModalErr(""); }); } },
        h("form", {
          className: "pdf-modal",
          onSubmit: e => { e.preventDefault(); handleExportPdf(); }
        },
          h("h3", null, I.gear || null, " PDF Utilities, Compression & Export"),
          modalErr && h("div", { className: "alert-bar", role: "alert" }, h("span", null, modalErr), h("button", { type: "button", className: "sm", onClick: () => setModalErr("") }, "OK")),

          h("div", { className: "ctrl" },
            h("div", { className: "pdf-field", style: { flex: "1 1 170px" } },
              h("span", null, "Page Size:"),
              h("select", { value: exportOpts.pageSize, onChange: e => setExportOpts(o => ({ ...o, pageSize: e.target.value })) },
                h("option", { value: "keep" }, "Original / Mixed Sizes"),
                h("option", { value: "a4" }, "A4 (210×297 mm)"),
                h("option", { value: "a5" }, "A5 (148×210 mm)"),
                h("option", { value: "letter" }, "Letter (8.5×11 in)"),
                h("option", { value: "custom" }, "Custom (mm)")
              )
            ),
            h("div", { className: "pdf-field", style: { flex: "1 1 125px" } },
              h("span", null, "Orient:"),
              h("select", { value: exportOpts.orientation, onChange: e => setExportOpts(o => ({ ...o, orientation: e.target.value })) },
                h("option", { value: "auto" }, "Auto"),
                h("option", { value: "portrait" }, "Portrait"),
                h("option", { value: "landscape" }, "Landscape")
              )
            ),
            exportOpts.pageSize === "custom" && h("div", { className: "pdf-subinputs" },
              h("input", { type: "number", min: 40, max: 1000, value: exportOpts.customWmm, "aria-label": "Custom width mm", onChange: e => setExportOpts(o => ({ ...o, customWmm: +e.target.value })) }),
              h("input", { type: "number", min: 40, max: 1000, value: exportOpts.customHmm, "aria-label": "Custom height mm", onChange: e => setExportOpts(o => ({ ...o, customHmm: +e.target.value })) })
            )
          ),

          h("div", { className: "ctrl" },
            h("div", { className: "pdf-field", style: { flex: "1 1 100px" } },
              h("span", null, "Range:"),
              h("input", { type: "text", value: exportOpts.pageRange, placeholder: "all or 1-3,5", onChange: e => setExportOpts(o => ({ ...o, pageRange: e.target.value })) })
            ),
            h("div", { className: "pdf-field", style: { flex: "1 1 110px" } },
              h("span", null, "Scale:"),
              h("select", { value: exportOpts.scaleMode, onChange: e => setExportOpts(o => ({ ...o, scaleMode: e.target.value })) },
                h("option", { value: "fit" }, "Fit"),
                h("option", { value: "actual" }, "Actual (100%)"),
                h("option", { value: "fill" }, "Fill")
              )
            ),
            h("div", { className: "pdf-field", style: { flex: "0 1 115px" } },
              h("span", null, "Margin:"),
              h("input", { type: "number", min: 0, max: 50, value: exportOpts.marginMm, "aria-label": "Export margin mm", onChange: e => setExportOpts(o => ({ ...o, marginMm: Math.max(0, +e.target.value) })) })
            )
          ),

          h("div", { className: "ctrl" },
            h("div", { className: "pdf-field", style: { flex: "1 1 100%" } },
              h("span", null, "Compression:"),
              h("select", { value: exportOpts.compression.mode, onChange: e => setExportOpts(o => ({ ...o, compression: { mode: e.target.value } })) },
                h("option", { value: "lossless" }, "Lossless Vector (Preserves Text/Vectors)"),
                h("option", { value: "high" }, "High Quality (180 DPI Image)"),
                h("option", { value: "medium" }, "Balanced Scan (130 DPI Image)"),
                h("option", { value: "low" }, "Compact Smallest (88 DPI Image)")
              )
            )
          ),

          h("div", { className: "ctrl" },
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: exportOpts.watermark.enabled, onChange: e => setExportOpts(o => ({ ...o, watermark: { ...o.watermark, enabled: e.target.checked } })) }),
              "Watermark"
            ),
            exportOpts.watermark.enabled && h("div", { className: "pdf-subinputs" },
              h("input", { type: "text", value: exportOpts.watermark.text, placeholder: "Watermark text", onChange: e => setExportOpts(o => ({ ...o, watermark: { ...o.watermark, text: e.target.value } })) }),
              h("input", { type: "number", min: 14, max: 120, value: exportOpts.watermark.size, style: { flex: "0 1 82px" }, "aria-label": "Watermark size", onChange: e => setExportOpts(o => ({ ...o, watermark: { ...o.watermark, size: +e.target.value } })) })
            )
          ),

          h("div", { className: "ctrl" },
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: exportOpts.pageNumbers.enabled, onChange: e => setExportOpts(o => ({ ...o, pageNumbers: { ...o.pageNumbers, enabled: e.target.checked } })) }),
              "Page Numbers"
            ),
            exportOpts.pageNumbers.enabled && h("div", { className: "pdf-subinputs" },
              h("select", { value: exportOpts.pageNumbers.format, onChange: e => setExportOpts(o => ({ ...o, pageNumbers: { ...o.pageNumbers, format: e.target.value } })) },
                h("option", { value: "1" }, "1"),
                h("option", { value: "1 / N" }, "1 / N"),
                h("option", { value: "Page 1 of N" }, "Page 1 of N")
              ),
              h("select", { value: exportOpts.pageNumbers.position, onChange: e => setExportOpts(o => ({ ...o, pageNumbers: { ...o.pageNumbers, position: e.target.value } })) },
                h("option", { value: "bottom-center" }, "Bottom Center"),
                h("option", { value: "bottom-right" }, "Bottom Right"),
                h("option", { value: "bottom-left" }, "Bottom Left"),
                h("option", { value: "top-right" }, "Top Right")
              )
            )
          ),

          h("div", { className: "ctrl" },
            h("label", { className: "chk" },
              h("input", { type: "checkbox", checked: exportOpts.password.enabled, onChange: e => setExportOpts(o => ({ ...o, password: { ...o.password, enabled: e.target.checked } })) }),
              I.lock || null, "Password Protect PDF"
            ),
            exportOpts.password.enabled && h("div", { className: "pdf-subinputs" },
              h("input", { type: "text", name: "username", autoComplete: "username", value: "pdf-encryption", readOnly: true, hidden: true }),
              h("input", { type: "password", autoComplete: "new-password", placeholder: "Open Password", value: exportOpts.password.userPassword, onChange: e => setExportOpts(o => ({ ...o, password: { ...o.password, userPassword: e.target.value } })) }),
              h("input", { type: "password", autoComplete: "new-password", placeholder: "Owner Password (optional)", value: exportOpts.password.ownerPassword, onChange: e => setExportOpts(o => ({ ...o, password: { ...o.password, ownerPassword: e.target.value } })) })
            )
          ),

          h("div", { className: "ctrl" },
            h("span", { style: { flex: "1 1 100%", fontSize: 12.5, color: "var(--muted)" } }, "Pages → Images:"),
            h("select", { style: { flex: "1 1 80px" }, value: exportOpts.imgExportFmt, onChange: e => setExportOpts(o => ({ ...o, imgExportFmt: e.target.value })) },
              h("option", { value: "jpeg" }, "JPG"),
              h("option", { value: "png" }, "PNG")
            ),
            h("select", { style: { flex: "1 1 95px" }, value: exportOpts.imgExportDpi, onChange: e => setExportOpts(o => ({ ...o, imgExportDpi: +e.target.value })) },
              h("option", { value: 100 }, "100 DPI"),
              h("option", { value: 150 }, "150 DPI"),
              h("option", { value: 200 }, "200 DPI")
            ),
            h("button", { type: "button", className: "sm", style: { flex: "1 1 120px" }, onClick: handlePagesToImages }, I.image || null, "Export Images")
          ),

          h("div", { className: "edr", style: { justifyContent: "space-between", marginTop: 6 } },
            h("button", { type: "button", onClick: () => closeModalAnim("export", () => { setExportOpen(false); setModalErr(""); }) }, "Close"),
            h("button", { type: "submit", className: "p" }, I.save || null, "Save Modified PDF")
          )
        )
      ),

      metaOpen && h("div", { className: "pdf-modal-back" + (closingModal === "meta" ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "PDF Metadata Inspector" },
        (() => {
          const srcs = Object.values(doc.sources || {});
          const firstMeta = (srcs[0] && srcs[0].metadata) || {};
          const totalBytes = srcs.reduce((a, s) => a + ((s && s.bytes && s.bytes.length) || 0), 0);
          const curPg = doc.pages[activePage];
          return h("div", { className: "pdf-modal" },
            h("h3", null, I.info || null, " Document Metadata & Inspector"),
            h("table", { className: "kv-table" },
              h("tbody", null,
                h("tr", null, h("th", null, "Sources"), h("td", null, srcs.length ? srcs.map(s => s.name || "document.pdf").join(", ") : "Blank Document")),
                h("tr", null, h("th", null, "Total Size"), h("td", null, totalBytes ? Loader.formatBytes(totalBytes) : "Generated / Blank")),
                h("tr", null, h("th", null, "Page Count"), h("td", null, String(doc.pages.length))),
                curPg && h("tr", null, h("th", null, "Active Page Size"), h("td", null, Math.round(curPg.widthPt / Core.MM_TO_PT) + " × " + Math.round(curPg.heightPt / Core.MM_TO_PT) + " mm (" + Math.round(curPg.widthPt) + " × " + Math.round(curPg.heightPt) + " pt)")),
                h("tr", null, h("th", null, "Creator / Producer"), h("td", null, [firstMeta.creator, firstMeta.producer].filter(Boolean).join(" · ") || "—")),
                h("tr", null, h("th", null, "Password Unlock"), h("td", null, srcs.some(s => s.password) ? "Unlocked with user password" : "Not encrypted / Open"))
              )
            ),
            h("div", { className: "ctrl" },
              h("div", { className: "pdf-field", style: { flex: "1 1 100%" } },
                h("span", null, "Export Title:"),
                h("input", { type: "text", value: exportOpts.metadata.title, placeholder: firstMeta.title || "Document Title", onChange: e => setExportOpts(o => ({ ...o, metadata: { ...o.metadata, title: e.target.value } })) })
              ),
              h("div", { className: "pdf-field", style: { flex: "1 1 100%" } },
                h("span", null, "Author:"),
                h("input", { type: "text", value: exportOpts.metadata.author, placeholder: firstMeta.author || "Author", onChange: e => setExportOpts(o => ({ ...o, metadata: { ...o.metadata, author: e.target.value } })) })
              )
            ),
            h("div", { className: "ctrl" },
              h("div", { className: "pdf-field", style: { flex: "1 1 100%" } },
                h("span", null, "Insert PDF After Pg:"),
                h("input", { type: "number", min: 0, max: doc.pages.length, value: insertAfterPage, onChange: e => setInsertAfterPage(Math.max(0, Math.min(doc.pages.length, +e.target.value || 0))) }),
                h("button", { type: "button", className: "sm p", onClick: () => { setMetaOpen(false); insertPdfInp.current && insertPdfInp.current.click(); } }, I.plus || "+", " Choose PDF")
              )
            ),
            h("div", { className: "edr", style: { justifyContent: "flex-end" } },
              h("button", { type: "button", className: "p", onClick: () => closeModalAnim("meta", () => setMetaOpen(false)) }, "Close")
            )
          );
        })()
      ),

      batchOpen && h("div", { className: "pdf-modal-back" + (closingModal === "batch" ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-label": "Batch PDF Processor" },
        h("div", { className: "pdf-modal" },
          h("h3", null, I.layers || null, " Batch PDF Processing"),
          modalErr && h("div", { className: "alert-bar", role: "alert" }, h("span", null, modalErr)),
          h("div", { className: "ctrl" },
            h("div", { className: "pdf-field", style: { flex: "1 1 100%" } },
              h("span", null, "Operation:"),
              h("select", { value: batchOp, onChange: e => setBatchOp(e.target.value) },
                h("option", { value: "compress-medium" }, "Batch Compress (130 DPI Balanced)"),
                h("option", { value: "compress-low" }, "Batch Compact (88 DPI Smallest)"),
                h("option", { value: "merge" }, "Batch Merge All Selected into One PDF"),
                h("option", { value: "watermark" }, "Batch Add Vector Watermark")
              )
            )
          ),
          batchOp === "watermark" && h("div", { className: "ctrl" },
            h("input", { type: "text", value: batchWmText, placeholder: "Watermark text", style: { flex: 1 }, onChange: e => setBatchWmText(e.target.value) })
          ),
          h("div", { className: "ctrl" },
            h("button", { type: "button", className: "p", onClick: () => batchPdfInp.current && batchPdfInp.current.click() }, I.folder || null, "Select PDF Files & Run Locally")
          ),
          batchResults.length > 0 && h("div", { style: { display: "flex", flexDirection: "column", gap: 6 } },
            batchResults.map((r, idx) => h("div", { key: idx, className: "batch-row" },
              h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, r.name),
              r.ok
                ? h("span", { className: "studio-badge ok" }, Loader.formatBytes(r.orig) + " → " + Loader.formatBytes(r.out) + " (" + (r.pct >= 0 ? "-" + r.pct : "+" + Math.abs(r.pct)) + "%)")
                : h("span", { className: "studio-badge blocked" }, r.err || "Failed")
            ))
          ),
          h("div", { className: "edr", style: { justifyContent: "flex-end" } },
            h("button", { type: "button", onClick: () => closeModalAnim("batch", () => setBatchOpen(false)) }, "Close")
          )
        )
      ),

      toastMsg && h("div", { className: "toast", role: "status" }, toastMsg)
    );
  });

  root.AdahPdfEditor = { PdfEditorApp };
})(typeof window !== "undefined" ? window : globalThis);
