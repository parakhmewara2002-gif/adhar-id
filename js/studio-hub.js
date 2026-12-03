(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahStudioHub = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useEffect, useRef } = React || {};
  const Loader = root.AdahPdfLoader;
  const ImgOps = root.AdahImg;
  const St = root.AdahState || {};
  const I = St.I || {};

  const DOCLIB_KEY = "aadhaarPrint.docLibrary";
  const SIGS_KEY = "aadhaarPrint.savedSignatures";
  const BACKUP_HIST_KEY = "aadhaarPrint.backupHistory";

  function loadArr(key) {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
      const p = raw ? JSON.parse(raw) : [];
      return Array.isArray(p) ? p : [];
    } catch (e) { return []; }
  }

  function saveArr(key, arr) {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(arr)); } catch (e) {}
  }

  async function computeSha256Hex(str) {
    const s = String(str || "");
    if (root.crypto && root.crypto.subtle && typeof TextEncoder !== "undefined") {
      const dig = await root.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
      return Array.from(new Uint8Array(dig)).map(b => b.toString(16).padStart(2, "0")).join("");
    }
    let h1 = 2166136261;
    for (let i = 0; i < s.length; i++) { h1 ^= s.charCodeAt(i); h1 = Math.imul(h1, 16777619); }
    return "fnv_" + (h1 >>> 0).toString(16);
  }

  function formatSize(b) {
    if (!b || b < 1024) return (b || 0) + " B";
    if (b < 1048576) return (b / 1024).toFixed(1) + " KB";
    return (b / 1048576).toFixed(2) + " MB";
  }

  // ===== DOCUMENT MANAGER COMPONENT (NO INDEFINITE SENSITIVE FILE RETENTION) =====
  function DocumentManagerPanel() {
    const [docs, setDocs] = useState(() => loadArr(DOCLIB_KEY));
    const [q, setQ] = useState("");
    const [cat, setCat] = useState("all");
    const [favOnly, setFavOnly] = useState(false);
    const [sortBy, setSortBy] = useState("date");
    const [msg, setMsg] = useState("");
    const addInp = useRef(null);

    const addLocalMetadataDocs = files => {
      const arr = Array.from(files || []).slice(0, 30);
      if (!arr.length) return;
      const dups = [];
      const next = docs.slice();
      for (const f of arr) {
        const isDup = next.some(d => d.name === f.name && d.size === f.size);
        if (isDup) dups.push(f.name);
        const ext = (f.name.split(".").pop() || "file").toUpperCase();
        const autoCat = ext === "PDF" ? "PDF" : /aadhaar|card/i.test(f.name) ? "Aadhaar" : "Photo";
        next.unshift({
          id: "doc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
          name: f.name,
          size: f.size,
          format: ext,
          category: autoCat,
          tags: [],
          fav: false,
          addedAt: Date.now()
        });
      }
      const trimmed = next.slice(0, 60);
      setDocs(trimmed);
      saveArr(DOCLIB_KEY, trimmed);
      setMsg("Cataloged " + arr.length + " metadata entry(ies)" + (dups.length ? (" (duplicate detected: " + dups.join(", ") + ")") : "") + ". Raw files stay in user disk / volatile RAM.");
    };

    const filtered = docs.filter(d => {
      if (cat !== "all" && d.category !== cat) return false;
      if (favOnly && !d.fav) return false;
      if (q.trim() && !(d.name || "").toLowerCase().includes(q.trim().toLowerCase()) && !(d.tags || []).join(" ").toLowerCase().includes(q.trim().toLowerCase())) return false;
      return true;
    }).sort((a, b) => sortBy === "name" ? a.name.localeCompare(b.name) : sortBy === "size" ? b.size - a.size : (b.addedAt || 0) - (a.addedAt || 0));

    return h("div", { className: "studio-panel" },
      h("input", { type: "file", multiple: true, hidden: true, ref: addInp, onChange: e => { addLocalMetadataDocs(e.target.files); e.target.value = ""; } }),
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
        h("div", null,
          h("strong", null, "Private Document Library (Metadata Index)"),
          h("div", { className: "note" }, "Tracks names, categories, tags & sizes cleanly without retaining sensitive identity file payloads indefinitely.")
        ),
        h("div", { className: "btns" },
          h("button", { className: "sm p", onClick: () => addInp.current && addInp.current.click() }, I.folder || null, "Catalog Files"),
          docs.length > 0 && h("button", { className: "sm danger", onClick: () => { if (root.confirm("Purge all cataloged entries?")) { setDocs([]); saveArr(DOCLIB_KEY, []); } } }, "Purge Index")
        )
      ),
      msg && h("div", { className: "busy-bar", role: "status" }, msg),
      h("div", { className: "ctrl", style: { borderTop: "none" } },
        h("input", { type: "text", placeholder: "Search documents or tags...", value: q, style: { flex: 1, minWidth: 160 }, onChange: e => setQ(e.target.value) }),
        h("select", { value: cat, onChange: e => setCat(e.target.value) },
          ["all", "Aadhaar", "Photo", "PDF", "Scan", "Template"].map(c => h("option", { key: c, value: c }, c === "all" ? "All Categories" : c))
        ),
        h("select", { value: sortBy, onChange: e => setSortBy(e.target.value) },
          h("option", { value: "date" }, "Newest"), h("option", { value: "name" }, "Name"), h("option", { value: "size" }, "Size")
        ),
        h("label", { className: "chk" }, h("input", { type: "checkbox", checked: favOnly, onChange: e => setFavOnly(e.target.checked) }), "★ Favorites")
      ),
      filtered.length === 0
        ? h("span", { className: "note" }, "No document metadata records match your filter.")
        : filtered.map(d => h("div", { key: d.id, className: "batch-row" },
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", { style: { fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, d.fav ? "★ " : "", d.name),
              h("div", { className: "note" }, d.category + " · " + d.format + " · " + formatSize(d.size) + ((d.tags && d.tags.length) ? (" · Tags: " + d.tags.join(", ")) : ""))
            ),
            h("div", { className: "btns" },
              h("button", { className: "sm", onClick: () => {
                const next = docs.map(x => x.id === d.id ? { ...x, fav: !x.fav } : x);
                setDocs(next); saveArr(DOCLIB_KEY, next);
              } }, d.fav ? "Unstar" : "★"),
              h("button", { className: "sm", onClick: () => {
                const tag = root.prompt("Add comma tags:", (d.tags || []).join(", "));
                if (tag !== null) {
                  const next = docs.map(x => x.id === d.id ? { ...x, tags: tag.split(",").map(s => s.trim()).filter(Boolean) } : x);
                  setDocs(next); saveArr(DOCLIB_KEY, next);
                }
              } }, "Tags"),
              h("button", { className: "sm", onClick: () => {
                const nm = root.prompt("Rename document record:", d.name);
                if (nm && nm.trim()) {
                  const next = docs.map(x => x.id === d.id ? { ...x, name: nm.trim() } : x);
                  setDocs(next); saveArr(DOCLIB_KEY, next);
                }
              } }, "Rename"),
              h("button", { className: "sm danger", onClick: () => {
                if (root.confirm("Delete index record '" + d.name + "'?")) {
                  const next = docs.filter(x => x.id !== d.id);
                  setDocs(next); saveArr(DOCLIB_KEY, next);
                }
              } }, "✕")
            )
          ))
    );
  }

  // ===== SIGNATURE & WATERMARK STUDIO =====
  function SignatureWatermarkPanel() {
    const [sigs, setSigs] = useState(() => loadArr(SIGS_KEY));
    const [consentSave, setConsentSave] = useState(false);
    const [inkColor, setInkColor] = useState("#0f172a");
    const [wmSrc, setWmSrc] = useState("");
    const [wmText, setWmText] = useState("CONFIDENTIAL");
    const [wmOpacity, setWmOpacity] = useState(0.28);
    const [wmAngle, setWmAngle] = useState(-32);
    const [wmTiled, setWmTiled] = useState(true);
    const [wmOutUrl, setWmOutUrl] = useState("");
    const sigCanvasRef = useRef(null);
    const drawingRef = useRef(false);
    const wmInp = useRef(null);
    const wmPreviewCanvas = useRef(null);

    const drawPt = (e, move) => {
      const c = sigCanvasRef.current;
      if (!c) return;
      const rect = c.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width;
      const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height;
      const ctx = c.getContext("2d");
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (!move) { ctx.beginPath(); ctx.moveTo(x, y); }
      else { ctx.lineTo(x, y); ctx.stroke(); }
    };

    const saveOrExportSig = () => {
      const c = sigCanvasRef.current;
      if (!c) return;
      const url = c.toDataURL("image/png");
      if (consentSave) {
        const next = [{ id: "sg_" + Date.now().toString(36), url, ts: Date.now() }].concat(sigs).slice(0, 8);
        setSigs(next);
        saveArr(SIGS_KEY, next);
      }
      const a = document.createElement("a"); a.href = url; a.download = "signature-transparent.png";
      document.body.appendChild(a); a.click(); a.remove();
    };

    const renderWatermark = async srcOverride => {
      const src = srcOverride || wmSrc;
      if (!src || !ImgOps || !wmPreviewCanvas.current) return;
      const im = await ImgOps.loadHtmlImage(src);
      const c = wmPreviewCanvas.current;
      const sc = Math.min(1, 1000 / Math.max(im.naturalWidth, im.naturalHeight));
      c.width = Math.max(16, Math.round(im.naturalWidth * sc));
      c.height = Math.max(16, Math.round(im.naturalHeight * sc));
      const ctx = c.getContext("2d");
      ctx.drawImage(im, 0, 0, c.width, c.height);
      if (wmText.trim()) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(0.9, wmOpacity));
        ctx.fillStyle = inkColor;
        const fSz = Math.max(18, Math.round(c.width * 0.055));
        ctx.font = "bold " + fSz + "px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const rad = (wmAngle * Math.PI) / 180;
        if (wmTiled) {
          const stepX = Math.max(140, c.width / 2.4), stepY = Math.max(110, c.height / 3);
          for (let y = stepY * 0.5; y < c.height + stepY; y += stepY) {
            for (let x = stepX * 0.5; x < c.width + stepX; x += stepX) {
              ctx.save(); ctx.translate(x, y); ctx.rotate(rad); ctx.fillText(wmText, 0, 0); ctx.restore();
            }
          }
        } else {
          ctx.translate(c.width / 2, c.height / 2); ctx.rotate(rad); ctx.fillText(wmText, 0, 0);
        }
        ctx.restore();
      }
      setWmOutUrl(c.toDataURL("image/png"));
    };

    return h("div", { className: "pm-grid" },
      h("div", { className: "studio-panel" },
        h("strong", null, "Transparent Signature Pad"),
        h("canvas", {
          ref: sigCanvasRef,
          width: 440, height: 150,
          className: "sig-canvas",
          onPointerDown: e => { drawingRef.current = true; drawPt(e, false); },
          onPointerMove: e => { if (drawingRef.current) drawPt(e, true); },
          onPointerUp: () => { drawingRef.current = false; },
          onPointerLeave: () => { drawingRef.current = false; }
        }),
        h("div", { className: "ctrl", style: { borderTop: "none" } },
          h("span", null, "Ink:"), h("input", { type: "color", value: inkColor, onChange: e => setInkColor(e.target.value) }),
          h("label", { className: "chk" }, h("input", { type: "checkbox", checked: consentSave, onChange: e => setConsentSave(e.target.checked) }), "Consent: save locally"),
          h("button", { className: "sm", onClick: () => { const c = sigCanvasRef.current; if (c) c.getContext("2d").clearRect(0, 0, c.width, c.height); } }, "Clear"),
          h("button", { className: "sm p", onClick: saveOrExportSig }, "Download PNG")
        ),
        sigs.length > 0 && h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
          sigs.map(sg => h("div", { key: sg.id, style: { border: "1px solid var(--line)", borderRadius: 8, padding: 4, background: "#fff", display: "flex", gap: 4, alignItems: "center" } },
            h("img", { src: sg.url, alt: "Saved sig", style: { height: 28 } }),
            h("button", { className: "sm danger", onClick: () => { const n = sigs.filter(x => x.id !== sg.id); setSigs(n); saveArr(SIGS_KEY, n); } }, "✕")
          ))
        )
      ),

      h("div", { className: "studio-panel" },
        h("input", {
          type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif", hidden: true, ref: wmInp,
          onChange: async e => {
            const f = e.target.files[0]; e.target.value = "";
            if (!f || !ImgOps) return;
            const okRaster = ImgOps.isSafeRasterFile ? await ImgOps.isSafeRasterFile(f) : ImgOps.isImg(f);
            if (!okRaster) return;
            const u = URL.createObjectURL(f);
            if (wmSrc && wmSrc.startsWith("blob:")) try { URL.revokeObjectURL(wmSrc); } catch (er) {}
            setWmSrc(u);
            renderWatermark(u);
          }
        }),
        h("strong", null, "Image & Proof Watermark Studio"),
        h("div", { className: "ctrl", style: { borderTop: "none" } },
          h("button", { className: "sm p", onClick: () => wmInp.current && wmInp.current.click() }, I.image || null, "Load Image"),
          h("input", { type: "text", value: wmText, placeholder: "Watermark text", style: { flex: 1 }, onChange: e => setWmText(e.target.value) }),
          h("label", { className: "chk" }, h("input", { type: "checkbox", checked: wmTiled, onChange: e => setWmTiled(e.target.checked) }), "Tile Pattern")
        ),
        h("div", { className: "ctrl" },
          h("span", null, "Opacity: " + Math.round(wmOpacity * 100) + "%"),
          h("input", { type: "range", min: 0.08, max: 0.85, step: 0.04, value: wmOpacity, onChange: e => setWmOpacity(+e.target.value) }),
          h("span", null, "Angle: " + wmAngle + "°"),
          h("input", { type: "range", min: -80, max: 80, step: 2, value: wmAngle, onChange: e => setWmAngle(+e.target.value) }),
          wmSrc && h("button", { className: "sm", onClick: () => renderWatermark() }, "Apply")
        ),
        h("canvas", { ref: wmPreviewCanvas, style: { width: "100%", maxHeight: 190, objectFit: "contain", background: "var(--surface2)", borderRadius: 8 } }),
        wmOutUrl && h("a", { href: wmOutUrl, download: "watermarked.png", className: "sm p", style: { alignSelf: "flex-end", textDecoration: "none", padding: "6px 12px", borderRadius: 8 } }, "Download Watermarked PNG")
      )
    );
  }

  // ===== BACKUP & RESTORE MANAGER (EXCLUDES SENSITIVE ID DOCUMENTS BY DEFAULT) =====
  function BackupRestorePanel({ onApplySettings }) {
    const [selKeys, setSelKeys] = useState({ settings: true, stamps: true, templates: true, printerProfiles: true, costRates: true, docIndex: false });
    const [previewData, setPreviewData] = useState(null);
    const [restoreSel, setRestoreSel] = useState({ settings: true, stamps: true, templates: true, printerProfiles: true, costRates: true });
    const [hist, setHist] = useState(() => loadArr(BACKUP_HIST_KEY));
    const [msg, setMsg] = useState("");
    const fileInp = useRef(null);

    const readLs = k => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : null; } catch (e) { return null; } };

    const handleExportBackup = async () => {
      const data = {};
      if (selKeys.settings) data.settings = readLs("aadhaarPrint.settings");
      if (selKeys.stamps) data.stamps = readLs("aadhaarPrint.stamps");
      if (selKeys.templates) data.templates = readLs("aadhaarPrint.templatesV2");
      if (selKeys.printerProfiles) data.printerProfiles = readLs("aadhaarPrint.printerProfiles");
      if (selKeys.costRates) data.costRates = readLs("aadhaarPrint.costRates");
      if (selKeys.docIndex) data.docIndex = readLs(DOCLIB_KEY);

      const serializedData = JSON.stringify(data);
      const sha256 = await computeSha256Hex(serializedData);
      const envelope = {
        app: "AdhaarStudioBackupV2",
        schemaVersion: 2,
        createdAt: new Date().toISOString(),
        excludesSensitiveIdentityImages: true,
        sha256,
        data
      };
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
      const u = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = u; a.download = "adah-studio-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 8000);

      const rec = { id: "bk_" + Date.now(), ts: envelope.createdAt, sha256: sha256.slice(0, 12), sections: Object.keys(data).filter(k => data[k] !== null) };
      const nh = [rec].concat(hist).slice(0, 10);
      setHist(nh); saveArr(BACKUP_HIST_KEY, nh);
      setMsg("Signed backup exported locally (SHA-256: " + rec.sha256 + "...). Zero identity photos included.");
    };

    const handleInspectBackup = async file => {
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        setMsg("Backup rejected: file exceeds 5 MB limit.");
        return;
      }
      try {
        const rawParsed = JSON.parse(await file.text());
        const parsed = St.sanitizeJsonValue ? St.sanitizeJsonValue(rawParsed) : rawParsed;
        if (!parsed || parsed.app !== "AdhaarStudioBackupV2" || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
          setMsg("Backup rejected: invalid schema header.");
          return;
        }
        const check = await computeSha256Hex(JSON.stringify(parsed.data));
        const integrityOk = check === parsed.sha256;
        setPreviewData({ parsed, integrityOk, name: file.name });
        setMsg(integrityOk ? "Backup archive validated ✓ (SHA-256 verified). Review sections below to restore." : "Warning: checksum mismatch (file modified externally) — restore blocked.");
      } catch (e) {
        setMsg("Failed to parse JSON backup file.");
      }
    };

    const handleApplyRestore = () => {
      if (!previewData) return;
      if (!previewData.integrityOk) {
        setMsg("Restore blocked: SHA-256 checksum verification failed.");
        return;
      }
      if (!root.confirm("Apply selected backup sections onto current local settings?")) return;
      const d = (St.sanitizeJsonValue ? St.sanitizeJsonValue(previewData.parsed.data) : previewData.parsed.data) || {};
      if (restoreSel.settings && d.settings && typeof d.settings === "object" && !Array.isArray(d.settings)) {
        try { localStorage.setItem("aadhaarPrint.settings", JSON.stringify(d.settings)); } catch (e) {}
        if (typeof onApplySettings === "function") onApplySettings(d.settings);
      }
      if (restoreSel.stamps && Array.isArray(d.stamps)) saveArr("aadhaarPrint.stamps", d.stamps.slice(0, 16));
      if (restoreSel.templates && Array.isArray(d.templates)) saveArr("aadhaarPrint.templatesV2", d.templates.slice(0, 20));
      if (restoreSel.printerProfiles && Array.isArray(d.printerProfiles)) saveArr("aadhaarPrint.printerProfiles", d.printerProfiles.slice(0, 20));
      if (restoreSel.costRates && d.costRates && typeof d.costRates === "object" && !Array.isArray(d.costRates)) {
        try { localStorage.setItem("aadhaarPrint.costRates", JSON.stringify(d.costRates)); } catch (e) {}
      }
      setMsg("Selective restore completed ✓");
      setPreviewData(null);
    };

    return h("div", { className: "studio-panel" },
      h("input", { type: "file", accept: "application/json,.json", hidden: true, ref: fileInp, onChange: e => { handleInspectBackup(e.target.files[0]); e.target.value = ""; } }),
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
        h("div", null,
          h("strong", null, "Backup & Selective Restore Manager"),
          h("div", { className: "note" }, "Exports SHA-256 verified JSON workspace backups locally (never includes Aadhaar card photos or automatic cloud uploads).")
        ),
        h("div", { className: "btns" },
          h("button", { className: "sm p", onClick: handleExportBackup }, I.save || null, "Export Backup JSON"),
          h("button", { className: "sm", onClick: () => fileInp.current && fileInp.current.click() }, I.folder || null, "Inspect / Restore JSON")
        )
      ),
      msg && h("div", { className: "busy-bar", role: "status" }, msg),
      h("div", { className: "ctrl", style: { borderTop: "none" } },
        Object.keys(selKeys).map(k => h("label", { key: k, className: "chk" },
          h("input", { type: "checkbox", checked: selKeys[k], onChange: e => setSelKeys(s => ({ ...s, [k]: e.target.checked })) }),
          k
        ))
      ),
      previewData && h("div", { className: "studio-panel" },
        h("strong", null, "Restore Preview: " + previewData.name + (previewData.integrityOk ? " (Checksum OK)" : " (Modified Checksum)")),
        h("div", { className: "ctrl", style: { borderTop: "none" } },
          Object.keys(restoreSel).map(k => previewData.parsed.data[k] ? h("label", { key: k, className: "chk" },
            h("input", { type: "checkbox", checked: restoreSel[k], onChange: e => setRestoreSel(s => ({ ...s, [k]: e.target.checked })) }),
            "Restore " + k
          ) : null)
        ),
        h("div", { className: "btns" },
          h("button", { className: "sm p", disabled: !previewData.integrityOk, onClick: handleApplyRestore }, "Confirm & Restore Selected"),
          h("button", { className: "sm", onClick: () => setPreviewData(null) }, "Cancel")
        )
      ),
      hist.length > 0 && h("div", { className: "note" }, "Recent Manual Backups: " + hist.slice(0, 3).map(x => new Date(x.ts).toLocaleDateString() + " (" + x.sha256 + ")").join(" · "))
    );
  }

  // ===== UNIFIED STUDIO HUB SHELL (LAZY-LOADS SUB-MODULES ON DEMAND) =====
  function StudioHubApp({ onApplySettings }) {
    const [toolTab, setToolTab] = useState("codes");
    const [loadedMods, setLoadedMods] = useState(() => ({
      codes: !!(root.AdahCodes && root.AdahCodes.QrBarcodeStudio),
      templates: !!(root.AdahTemplates && root.AdahTemplates.TemplateDesignerStudio),
      batch: !!(root.AdahBatchLab && root.AdahBatchLab.BatchAndQualityStudio)
    }));

    useEffect(() => {
      if (!Loader || typeof Loader.ensureModule !== "function") return;
      const map = { codes: "./js/qr-barcode.js", templates: "./js/templates-studio.js", batch: "./js/batch-quality.js" };
      const src = map[toolTab];
      if (!src || loadedMods[toolTab]) return;
      let alive = true;
      Loader.ensureModule(src).then(() => {
        if (alive) setLoadedMods(m => ({ ...m, [toolTab]: true }));
      }).catch(() => {});
      return () => { alive = false; };
    }, [toolTab, loadedMods]);

    return h("div", { className: "studio-shell" },
      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "All-in-One Studio Hub"),
          h("small", null, "QR & Barcodes · Templates & ID Designer · Smart Batch & Quality Lab · Doc Index · Sign/Watermark · Backup")
        )
      ),
      h("div", { className: "sec-nav", role: "tablist", "aria-label": "Studio Hub Modules" },
        [
          ["codes", "QR & Barcodes"],
          ["templates", "Templates & ID Designer"],
          ["batch", "Smart Batch & Quality Lab"],
          ["docs", "Document Library"],
          ["sig", "Signature & Watermark"],
          ["backup", "Backup & Restore"]
        ].map(([id, label]) => h("button", {
          key: id,
          role: "tab",
          "aria-selected": toolTab === id,
          className: "sec-pill" + (toolTab === id ? " on" : ""),
          onClick: () => setToolTab(id)
        }, label))
      ),

      toolTab === "codes" && (loadedMods.codes && root.AdahCodes ? h(root.AdahCodes.QrBarcodeStudio) : h("div", { className: "onboard" }, "Loading QR & Barcode Engine...")),
      toolTab === "templates" && (loadedMods.templates && root.AdahTemplates ? h(root.AdahTemplates.TemplateDesignerStudio) : h("div", { className: "onboard" }, "Loading Template & ID Designer...")),
      toolTab === "batch" && (loadedMods.batch && root.AdahBatchLab ? h(root.AdahBatchLab.BatchAndQualityStudio) : h("div", { className: "onboard" }, "Loading Batch & Quality Lab...")),
      toolTab === "docs" && h(DocumentManagerPanel),
      toolTab === "sig" && h(SignatureWatermarkPanel),
      toolTab === "backup" && h(BackupRestorePanel, { onApplySettings })
    );
  }

  return {
    computeSha256Hex,
    StudioHubApp
  };
});
