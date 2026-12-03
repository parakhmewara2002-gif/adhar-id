# Aadhaar Print Pro V2 — Offline Document, Photo & Printing Studio

**Aadhaar Print Pro V2** is a privacy-first, 100% offline-capable web application (PWA) for precision ID card cropping/printing, studio photo layouts, local vector PDF editing, document scanning, QR/barcode sheet printing, custom ID/sheet template design, and batch image/PDF workflows.

All processing runs **locally on your device** — zero cloud uploads, zero telemetry, SVG uploads blocked/sanitized, and service worker pre-caching across all 31 application assets.

---

## Core Studio Workspaces

1. **Aadhaar Card Studio (`js/cv.js`, `js/editor.js`, `js/app.js`)**:
   - Deterministic CV front/back & 180° orientation detection, 4-corner perspective warp with magnifier loupe, face/portrait box guide (`detectFaceRegion`), Split Before/After compare slider, 2/4/6/8 cards-per-sheet presets (`85.6 × 54 mm`), 0.5 mm arrow nudge, snap guides, optional `XXXX XXXX XXXX` ID preview masking, B&W Ink-saver, 100 mm physical ruler calibration, text/stamps (including Devanagari/Hindi), independent **Second Pass / Text-Only Reprint** mode (`passA` with `0.5 mm` shift alignment & optional Date), and 254 DPI PDF export.
2. **Photo Print Studio (`js/image-ops.js`, `js/pdf.js`, `js/app.js`)**:
   - Presets for A4 grids (`1/2/4-Up`), Passport (`35 × 45 mm`), `2 × 2 inch`, Stamp (`25 × 30 mm`), `4 × 6`, `5 × 7`, and custom `W × H mm` with aspect ratio lock, zoom/pan crop, brightness/contrast/saturation/sharpness, white-BG cleanup / background fill color, borders, resolution DPI readout badge, independent **Second Pass / Text-Only Reprint** mode (`passN` with `0.5 mm` shift alignment), and `150 / 254 / 300 DPI` PDF export.
3. **PDF Editor Pro (`js/pdf-core.js`, `js/pdf-viewer.js`, `js/pdf-annotations.js`, `js/pdf-editor.js`, lazy-loaded via `js/pdf-loader.js`)**:
   - Open, merge, split, extract, reorder, rotate, duplicate, insert pages at exact position, insert blank pages, annotations (text, highlight, underline, strike, shapes, arrows, freehand, images, stamps, signature pad), text search, 4 compression presets with size-reduction %, metadata inspector/editor, password encrypt & authorized unlock, PDF-to-images, images-to-PDF, and Batch PDF processor.
4. **Scanner & Offline OCR (`js/ocr-scanner.js`, lazy-loaded)**:
   - Live `getUserMedia` / camera file import, automatic document edge cleanup (`Original`, `Doc Clean`, `Grayscale`, `B&W High-Contrast`), honest offline OCR capability probe (`window.TextDetector` / local JSON map; explicitly reports **Blocked** when unavailable without cloud downloads), editable text layer, and Searchable PDF generation.
5. **Print Manager, Job Queue & Cost Calculator (`js/print-manager.js`, lazy-loaded)**:
   - Saved printer profiles, paper sizes (`A4`, `A5`, `A6`, `4×6`, custom), portrait/landscape, calibrated `100%` actual vs fit vs custom scale, grayscale/color print CSS, 100 mm calibration wizard, central priority Print Job Queue, job history + 1-click Repeat, and Print Cost Calculator (estimated paper/ink/service/profit).
6. **Projects, Autosave, Privacy & PIN Lock (`js/projects-db.js`, `js/app.js`)**:
   - IndexedDB (`aadhaar_studio_v2`) layout presets, JSON settings import/export, session recovery banner on dirty closure, storage estimate, SW cache inspector/clear, 1-click session data wipe, and optional local SHA-256 PIN App Lock.
7. **All-in-One Studio Hub (`js/studio-hub.js`, `js/qr-barcode.js`, `js/templates-studio.js`, `js/batch-quality.js`, lazy-loaded)** + **Hindi / English i18n (`js/i18n.js`)**:
   - **QR & Barcode Studio**: Pure-JS ISO V1–V6 QR encoder (`L/M/Q/H`, URL/Text/Wi-Fi/vCard/Email/Phone, colors, logo contrast/scannability check) + validated `Code 128`, `Code 39`, `EAN-13`, `EAN-8`, `UPC-A` with SVG/PNG/A4 Sheet PDF export.
   - **Template & Custom ID Designer**: Blank/authorized custom card/sheet layout editor with drag-drop, snap-to-grid, center guides, layers, Front/Back toggle, undo/redo, JSON export/import, and A4 sheet PDF export.
   - **Smart Batch Studio & Quality Lab**: Low-memory sequential chunked batch resize/rotate/clean/ZIP/PDF exporter (`buildZipArchive`), plus Quality Lab distinguishing **measured** metrics (resolution, DPI, luminance, spread) from **heuristic** CV sharpness/blank/front-back scores.
   - **Document Library, Transparent Signature/Watermark Studio & SHA-256 Signed Backup/Restore**.

---

## Local Verification Commands

```bash
# 1. JS syntax validation across all modules, service worker & test suites
for f in sw.js js/*.js tests/*.js; do node --check "$f" || exit 1; done

# 2. Offline Node VM & module unit test suite (14 test suites)
node /workspace/tests/run-tests.js

# 3. Full Chromium Playwright E2E suite (S1-S17, desktop + mobile touch + offline PWA + CDP metrics)
E2E_PHASE=studio node /workspace/tests/e2e-playwright.js
```

---

## Backup, Migration & Recovery Instructions

1. **Before Upgrading**: Open **Studio Hub → Backup & Restore**, check the sections to preserve (`settings`, `stamps`, `templates`, `printerProfiles`, `costRates`), and click **Export Backup JSON**. Note: Sensitive raw Aadhaar card photos are intentionally **never** included in JSON backups or IndexedDB project presets.
2. **Migrating to Another Device / Browser**: Serve this static folder offline or install as a PWA, open **Studio Hub → Backup & Restore → Inspect / Restore JSON**, verify the `SHA-256` integrity status in the Restore Preview, and select which settings sections to restore.
3. **Recovery After Service Worker / Cache Update**: Open **Offline → Check SW Cache** or **Clear Temp Cache**, then reload once online; if `aadhaarPrint.dirtySession === "1"` after accidental browser closure, click **Restore Draft** in the top banner to recover unsaved layout/text settings.
4. **Forgotten PIN Lock Recovery**: Click **Forgot PIN? Wipe & Reset** on the lock screen to clear volatile session data and remove `aadhaarPrint.pinHash`.
