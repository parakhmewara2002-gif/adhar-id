# Architecture Report — Aadhaar Print Pro V2 Studio

**Audit Timestamp:** `2026-12-02T04:12:20Z`  
**Zero-Build UMD + React 18 Architecture:** No bundler step required; every script loads cleanly via UMD factories supporting both Browser globals and Node `require()` / `vm` automated tests.

---

## 1. Script Loading & Lazy Module Graph

### Boot Path (`index.html` — Eager Core)
Loaded via `<script defer>` in strict order (`tests/run-tests.js` asserts exact order):
1. `js/react.bundle.js` — Bundled React 18 + ReactDOM
2. `js/cv.js` (`AdahCV`) — Otsu thresholding, morphological closing, convex hull, minimum rotated rect, homography perspective solver & warp, `analyzeCard` (side + 180° flip), `detectFaceRegion`
3. `js/image-ops.js` (`AdahImg`) — Raster validation (SVG blocked), HEIC EXIF JPEG extractor, bounded `boxBlur`, `enhancePixels` (bright/contrast/saturation/sharpness/whiteBG/Ink-saver), `resolvePhotoGrid` presets
4. `js/worker-client.js` (`AdahWorker` -> `js/worker.js`) — Concurrency-bounded (`MAX_CONCURRENCY = 2`) OffscreenCanvas Web Worker queue with synchronous fallback
5. `js/pdf.js` (`AdahPDF`) — 150/254/300 DPI canvas sheet compositor, physical 100mm ruler drawer, raw multi-page `buildPdfFromJpegs` vector-stream assembler
6. `js/state.js` (`AdahState`) — Multi-tab `MAX_HIST = 25` undo/redo stacks, SVG UI icons & dashboard illustrations, Blob URL collector, `ErrorBoundary`
7. `js/i18n.js` (`AdahI18n`) — Centralized `en` / `hi` translation dictionary & persistent preference
8. `js/editor.js` (`AdahEditor`) — 4-corner perspective editor modal with circular magnifier loupe, Split Before/After compare slider, Face Box guide overlay, quick Clean presets
9. `js/pdf-loader.js` (`AdahPdfLoader`) — On-demand parallel loader (`ensurePdfEngines()`, `ensureModule(src)`) guaranteeing **0 vendor fetches on startup** (`S1`)
10. `js/app.js` — Main React shell integrating Home Dashboard, Aadhaar Studio, Photo Print Studio, Privacy/SW/Storage modal, PIN Lock Screen, Session Recovery, and lazy-loaded tab containers

### On-Demand Lazy Modules (`AdahPdfLoader`)
Fetched ONLY when the user opens the corresponding tab/module (pre-cached in `sw.js` `ASSETS` list of **31 files** for offline reliability):
- **PDF Editor Pro** (`ensurePdfEngines()`): `js/vendor/pdf-lib.min.js`, `js/vendor/pdf.min.js`, `js/vendor/pdf.worker.min.js`, `js/pdf-core.js`, `js/pdf-viewer.js`, `js/pdf-annotations.js`, `js/pdf-editor.js`
- **Document Scanner & Offline OCR** (`ensureModule("./js/ocr-scanner.js")`): `AdahScanner`
- **Print Manager, Job Queue & Cost Calculator** (`ensureModule("./js/print-manager.js")`): `AdahPrintMgr`
- **Projects DB (IndexedDB)** (`ensureModule("./js/projects-db.js")`): `AdahProjects`
- **Studio Hub** (`ensureModule("./js/studio-hub.js")`): `AdahStudioHub`, which in turn lazy-loads sub-tabs on demand:
  - `js/qr-barcode.js` (`AdahCodes`)
  - `js/templates-studio.js` (`AdahTemplates`)
  - `js/batch-quality.js` (`AdahBatchLab`)

---

## 2. Storage & State Boundaries

- **Volatile Session Memory (React State + Object URLs):** Aadhaar card images, Photo Print images, Scanner pages, Batch queue blobs — actively reference-tracked and auto-revoked on undo eviction or tab unmount (`collectAllHistoryBlobs` + `blobsRef`).
- **`localStorage` (`aadhaarPrint.*`):** Lightweight preferences only (`settings`, `stamps`, `lang`, `printerProfiles`, `printQueue`, `costRates`, `templatesV2`, `docLibrary` metadata index, `savedSignatures` opt-in, `pinHash` SHA-256).
- **IndexedDB (`aadhaar_studio_v2`):** Named layout preset projects (`projects` store) & crash recovery (`autosave` store), falling back cleanly to `localStorage` if IndexedDB is blocked.
- **Cache Storage (`sw.js`):** Scoped prefix `"aadhaar-print-v2-"`, active cache `"aadhaar-print-v2-core"` (`31` pre-cached assets verified). Cache deletions only purge `"aadhaar-print-v2-*"`, leaving unrelated origin caches untouched (`S7`).
