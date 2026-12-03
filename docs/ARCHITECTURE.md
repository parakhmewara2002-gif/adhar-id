# Aadhaar Print Pro V2 — Architecture Documentation

## Dependency Map

```
index.html
 ├── manifest.webmanifest
 ├── sw.js                    (Scoped offline cache + update notifier across all 23 runtime assets)
 ├── styles.css               (Design tokens, light/dark themes, transform/opacity motion, PDF Editor UI, print CSS)
 └── js/
      ├── Startup Eager Modules
      │    ├── react.bundle.js     (React 18.2.0 + ReactDOM 18.2.0 UMD)
      │    ├── cv.js               (AdahCV: Multi-Otsu, chroma/edge masks, IRLS quad, homography, 180° & side classifier)
      │    ├── image-ops.js        (AdahImg: Pure pixel enhancePixels, drawCard, HEIC/EXIF-safe decodeImageFile, Blob helpers)
      │    ├── worker.js           (Dedicated Web Worker running cv.js + image-ops.js off main thread)
      │    ├── worker-client.js    (AdahWorker: Bounded queue MAX_CONCURRENCY=2 with automatic main-thread fallback)
      │    ├── pdf.js              (AdahPDF: 254 DPI A4 renderer + Blob-based PDF 1.4 binary serializer for Aadhaar/Normal)
      │    ├── state.js            (AdahState: ErrorBoundary, validated localStorage, per-tab history, blob GC)
      │    ├── editor.js           (AdahEditor: Accessible modal Editor, 4-corner perspective + loupe, Worker export)
      │    ├── pdf-loader.js       (AdahPdfLoader: On-demand sequential loader for PDF Editor + vendor engines)
      │    └── app.js              (Main shell: Aadhaar multi-page, Normal Print, lazy-mounted PDF Editor Pro tab)
      │
      └── Lazy-Loaded PDF Editor Modules (fetched only on first visit to 📝 PDF Editor)
           ├── vendor/pdf-lib.min.js      (@cantoo/pdf-lib@2.11.1 — vector manipulation, Form XObject merge/split, RC4/AES encryption)
           ├── vendor/pdf.min.js          (pdfjs-dist@3.11.174 — PDF parsing, text extraction & viewport rendering)
           ├── vendor/pdf.worker.min.js   (pdfjs-dist@3.11.174 Web Worker for off-thread PDF page decoding)
           ├── pdf-core.js                (AdahPdfCore: inspect, corrupt/password guards, range parser, vector export, compression, watermark, page numbers, img2pdf)
           ├── pdf-viewer.js              (AdahPdfViewer: Bounded RenderQueue MAX=2, page & thumbnail canvas rendering, search hit extraction, raster export)
           ├── pdf-annotations.js         (AdahPdfAnnot: Overlay layer, text/highlight/underline/strike/draw/rect/circle/arrow/signature/stamp/image, SignatureModal)
           └── pdf-editor.js              (AdahPdfEditor: PdfEditorApp, IntersectionObserver lazy PdfPageCard + offscreen canvas eviction, undo/redo, page rail)
```

## Key Architectural Principles

1. **Zero-Bloat Startup via Lazy PDF Loading (`js/pdf-loader.js` -> `js/app.js`)**:
   - Aadhaar Print and Normal Print boot immediately without downloading or parsing `pdf-lib.min.js`, `pdf.min.js`, or `pdf.worker.min.js`.
   - Clicking `📝 PDF Editor` invokes `AdahPdfLoader.ensurePdfEngines()`, which loads vendor libraries and PDF Editor modules once and mounts `AdahPdfEditor.PdfEditorApp` while preserving open document state across tab switches.
2. **Vector Preservation & Honest Overlay Semantics (`js/pdf-core.js`)**:
   - Page copy/reorder/rotate/merge/split/extract embed source pages via `@cantoo/pdf-lib` Form XObjects with explicit `0° / 90° / 180° / 270°` placement geometry, preserving original vector text, fonts, and vector graphics unless the user selects rasterized compression (`high` 180 DPI, `medium` 130 DPI, or `low` 88 DPI).
   - Adding text creates editable overlay annotations (WinAnsi uses native vector Helvetica/Times/Courier; Devanagari/Unicode scripts fall back cleanly to 3× transparent PNG overlays). The UI explicitly notes that existing embedded PDF text is preserved rather than edited in place.
3. **Off-Thread & Memory-Bounded Processing (`js/worker-client.js`, `js/pdf-viewer.js`)**:
   - Card CV/image processing runs in `Worker` (`MAX_CONCURRENCY = 2`); PDF decoding runs in `pdf.worker.min.js` with `RenderQueue(2)` concurrency cap.
   - `PdfPageCard` uses `IntersectionObserver` (`rootMargin: 420px`) and resets offscreen `<canvas>` buffers (`width = 0; height = 0`) when total pages exceed 12, preventing mobile WebView OOM on large PDFs.
   - Cropped card images live as `blob:` ObjectURLs swept by `collectAllHistoryBlobs`; large PDFs pass `Uint8Array`/`ArrayBuffer` and `Blob` URLs without whole-file Base64 conversion.
4. **100% Local Privacy & Offline PWA (`sw.js`)**:
   - Zero cloud uploads, zero third-party requests, and zero tracking. `sw.js` pre-caches all 23 runtime assets (including `js/vendor/*` and `js/pdf-*.js`) under scoped `aadhaar-print-v2-*` caches.
