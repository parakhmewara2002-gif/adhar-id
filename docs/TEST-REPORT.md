# Test & Verification Report — Aadhaar Print Pro V2 Studio

**Execution Timestamp:** `2026-12-03T11:28:02Z`  
**Environment:** Node `v22.23.5`, `linux/arm64`, Chromium `142.0.7444.59` (`/usr/bin/chromium`, software rendering), `playwright-core`.

---

## Summary Result Matrix

| Suite / Check | Status | Executed / Result | Notes |
|---|---|---|---|
| **JavaScript Syntax Checks (`node --check`)** | **PASS** | `0` errors across `sw.js`, `js/*.js`, and `tests/*.js` | Executed cleanly prior to final packaging |
| **Unit & Module Test Suite (`tests/run-tests.js`)** | **PASS** | `17 / 17` test sections passed | Includes Section `6e` (Self-Aware Over-Zoom, Over-Cut, Tilt Recovery & Photo Enhancer Safety), Section `6f` (`Security Hardening`), and Section `6g` (Bundled Offline OCR, AI Illumination Normalization & Smart Field Extraction) |
| **Playwright Chromium E2E (`tests/e2e-playwright.js`)** | **PASS** | `23 / 23` scenarios passed (`0` failed) | `failedRequests: []`, `externalRequests: []`, `canvasWarns: 0`, `domPwdWarns: 0`, `helveticaWarns: 0` (`tessConfigWarns: 8` benign upstream `hin.traineddata` v3 config parameter notices) |
| **Bundled Offline Hindi/English OCR + AI Scanner** | **PASS (VERIFIED OFFLINE)** | Real `tesseract.js@7.0.0` + `tesseract-core-lstm` + `hin`/`eng` `.traineddata.gz` executed under `context.setOffline(true)` after full SW reload | See [OCR-TEST-REPORT.md](file:///workspace/docs/OCR-TEST-REPORT.md) (`S23`: Hindi, English, mixed Hindi+English, Aadhaar UI, Normal Doc UI, blurry, rotated 90°, upside-down 180° rescue, shadowed/8°-tilted AI deskew + Smart Fields extraction, init error recovery) |
| **Physical Hardware Printer Alignment / Feed Check** | **BLOCKED (No Hardware)** | No physical printer attached in container (`lpstat` N/A) | Calibration profiles, X/Y offsets, Landscape PDF, Safe Margins warning & Feed Guide SVG/PDF verified in `S20`; physical paper calibration requires real printer |
| **100+ Large Batch UI Loop** | **PARTIAL / NOT RUN IN E2E** | Chunked memory-safe sequential loop implemented (`AdahBatchLab`) & ZIP/Quality unit-tested | Not stressed with 100+ real camera JPEGs inside headless CI container |

---

## Detailed Offline Unit Test Output (`node /workspace/tests/run-tests.js`)

1. `PASS: CV: hullOf non-mutating and safe on 0/1/2 points`
2. `PASS: CV: detectCard tilted 16 deg & near-45 deg`
3. `PASS: CV: detectCard glare, diagonal shadow, neutral shadow, similar bg, hand overlap, 3-edge closeup`
4. `PASS: CV: hollow C-shape rejection (solidity guard)`
5. `PASS: CV: perspective warp preserves caller quad correspondence & portrait aspect`
6. `PASS: CV: 180-deg + Front/Back classification (Color & B&W) + small-dim guard`
7. `PASS: ImgOps: SVG rejected, HEIC detected, embedded JPEG skips EXIF thumbnail`
8. `PASS: ImgOps: enhancePixels handles alpha=0 without black halo & lifts inkSaver paper white`
9. `PASS: PDF: buildPdfFromJpegs multi-page structure, MediaBox, xref offsets, invalid JPEG rejection`
10. `PASS: PDF: exportAadhaarPdf resets textAlign=left after centered date/label & wraps long continuous text`
11. `PASS: State: validation, separate history, undo/redo, blob GC`
12. `PASS: PWA & Architecture: sw.js assets exist, cache prefix scoped, index.html scripts ordered`
13. `PASS: PDF Editor: corrupt detection, mixed sizes, merge, reorder, rotate, split, annotations, encryption`
14. `PASS: Studio: Face region, Photo Presets, Metadata/Compression Stats, Print CSS, Projects CRUD & PIN hash` (also exercises `AdahCodes`, `AdahPrintMgr.calculatePrintCost`, `AdahBatchLab.buildZipArchive` & `analyzeImageQualityPixels`, `AdahI18n`, `AdahTemplates`, `AdahStudioHub.computeSha256Hex`)
15. `PASS: Photo Enhancer & Auto Cut: adaptive tuning, pixel validation, retry/fallback & quad safety`
16. `PASS: Security: Prototype pollution, SVG spoof, URI schemes, XML/Zip slip, CSP & PDF.js eval guard`
17. `PASS: Offline OCR: bundled Tesseract core, hin/eng .traineddata.gz models, licenses & init failure handling`

`ALL_TESTS_PASSED: 17`  
`V2_TIMINGS_MS: {"detectCard240":119.94,"warpPerspective1200x757":56.77,"enhance1200x757":271.52,"analyzeCard240":1.64,"pdfAssemble4Pages":1.71}`

---

## Detailed Playwright Chromium E2E Scenarios (`E2E_PHASE=studio node /workspace/tests/e2e-playwright.js`)

1. `PASS [S1]` Startup, lazy PDF check, PWA manifest & SW registration (`4837ms`) — `loadMs: 1654`, `fcp: 1384`, `cachedCount: 31`, `cacheKeys: ["aadhaar-print-v2-core"]`; verified `Normal print` removed from top `.tabs-seg` and housed inside Aadhaar Studio
2. `PASS [S2]` Responsive breakpoints (320, 360, 390, 412, 768, 1280, landscape) (`1563ms`) — `checked: 7`
3. `PASS [S3]` Security: SVG rejected on Aadhaar & Normal Print (`1253ms`) — verified alert rejection in both `ID Cards (85.6mm)` and `Normal print` sub-modes
4. `PASS [S4]` Aadhaar Print full workflow (import, auto-crop, 180 flip, order, 4-corner, enhance, text, PDF) (`11337ms`) — `pdfSize: 234189`
5. `PASS [S5]` Normal Photo Print inside Aadhaar Studio (`6070ms`) — `normalPdfSize: 185125`, `hasDate: true`, `hasRuler100: true`, `editorApplied: true` (aspect-aware 4-Corner Loupe `<Editor>` applied directly on Normal Print photo)
6. `PASS [S6]` PDF Editor Pro lazy load, corrupt/encrypted PDF, search, annotations, merge, split, export & reopen (`23881ms`) — `lazyMs: 1224`, `hitCount: 2`, `exportedSize: 99396`
7. `PASS [S7]` Offline reload, cache isolation, reduced motion & Blob GC check (`2440ms`) — `hasUnrelated: true`, `blobs: { created: 0, revoked: 0, live: 0 }`
8. `PASS [S9]` Exhaustive control coverage (`16737ms`) — `buttons: 122`, `inputs: 70`, `extractedSize: 707`, `pageImgSize: 6530`
9. `PASS [S11]` Animation QA + CDP layout/paint profiling (`14716ms`) — `pureAnimStats.avgMs: 22.76`, `normalFrameStats.avgMs: 21.53`, `frameStats.avgMs: 20.69`, `longTasks: 13`, `layoutCount: 147`, `scrollW: 390 === clientW: 390`
10. `PASS [S12]` Mobile touch emulation (`360px`, `390px`, `412px`) (`11670ms`) — all zero horizontal overflow (`scrollW === clientW`)
11. `PASS [S13]` Studio Upgrades: Aadhaar 8-Up/Batch & Photo Print Passport/Tone/DPI (`4067ms`) — `slots: 8`, `dpiBadge: "367 DPI · Studio"`
12. `PASS [S14]` PDF Editor Pro: Metadata Inspector & Batch PDF Modal (`2250ms`) — `metaOk: true`, `batchModalOk: true`
13. `PASS [S15]` Lazy Studio Modules: Scanner/OCR, Print Manager, Projects & PIN App Lock (`7841ms`) — `scannerOk: true`, `printScaleVal: "0.9804"`, `projectsOk: true`, `pinLockOk: true`
14. `PASS [S16]` Extended Studio Hub, Print Queue, Cost Calculator & Hindi/English i18n (`3920ms`) — `hiHero: "आधार प्रिंट प्रो स्टूडियो"`, `barcodeSvgOk: true`, `templateOk: true`, `qualityLabOk: true`, `backupShaOk: true`
15. `PASS [S17]` Second Pass Print / Text-Only Reprint workflow (`10781ms`) — `suggested: "aadhaar-cards-2026-12-03-text-only.pdf"`, `txlTransform: "translate(1mm, 0mm)"`, `slotVis: "hidden"`, `cellVis: "hidden"`, `txVis: "visible"`, `box3Vis: {"count":4,"vis":"visible"}`, `withoutBoxScreen: {"slotVis":"hidden","txVis":"visible"}`, `textOnlyPdfSize: 55751`; verified independent per-mode state, `With Boxes` / `Without Box` removed from Normal Print 2nd Pass, and 0-photo blank-sheet **With Boxes (`4 Boxes`)** & **Without Box** preserved in Aadhaar Print
16. `PASS [S18]` Mobile touch selection, 2-finger pinch resize (photo & text) & Normal Print editing tool parity (`5501ms`) — verified 1-finger tap, 1-finger drag, 2-finger pinch resize on `.ncell-box`, `.tx`, and `.slot.has` without affecting sibling boxes or page zoom (`vvScale === 1`)
17. `PASS [S19]` Desktop mouse click/drag/handle resize/rotate & keyboard inline text editing (`7249ms`) — verified `1280×860` non-touch mouse workflow (`S19`)
18. `PASS [S20]` Smart Calibration, Landscape PDF, Ghost Opacity, Safe Area Warning, Feed Guide & Hindi/Eng OCR (`10524ms`) — verified ghost opacity CSS `--ghost-opacity: 0.6`, Paper Reinsertion Diagram (`Face-UP`, `bottom-first`), Landscape A4 (`297mm 210mm`, `--print-ox: 2.5mm`, `--print-oy: -1.5mm`) + `-text-only.pdf` download, Printable Area `.oob-warn` detection + pre-print warning modal + `Move Inside Safe Area` clamp resolution, Print Manager error correction calibration + `printer-calibration-portrait.pdf` export
19. `PASS [S21]` Smart Auto Cut (Normal/Aadhaar/Cut Marks) & Live Photo Enhancer Preview (`10201ms`) — verified corner `.cut-tick` trim marks (`cutTicksCount: 16`, `slotCutTicks: 8`), live pixel-exact `Smart Enhance` preview swap (`enhUpdated: true`), `<Editor>` `Smart Enhance` + `Saturation` + `Split Compare` + `Done`, real Chromium Canvas/Blob pixel validation (`darkOk: true` [`darkLuma: 82.4`], `transOk: true`, `overOk: true`, `grayOk: true`, `exifInfo: {"w":60,"h":120}`), self-aware over-zoom backoff & 10° tilt straightening in Chromium, and `Revert Original`
21. `PASS [S22]` Extreme security audit (CSP, spoofed SVG, tampered backup, external URL template, worker scheme, PIN lockout, multi-module stress) (`6100ms`)
22. `PASS [S23]` Bundled Offline OCR: hin, eng, hin+eng, Aadhaar/Normal UI, blur/rot/lowres, error recovery & offline restart (`27805ms`) — verified `hinText: "नमस्ते भारत\nआधार सेवा"`, `mixText: "नाम: अमित शर्मा\nName: Amit Sharma"`, `engOk`, `blurOk`, `lowResOk`, `rot90Ok`, shadowed+8°-tilted AI deskew + Smart Fields (`Aadhaar No.`, `DOB / Date`, `PIN Code`), upside-down 180° orientation rescue, `initFailHandled`, `aadhaarOcrOk`, `normalOcrOk` under `context.setOffline(true)` after SW reload
23. `PASS [S10]` Performance metrics (`12ms`) — `mem: { usedMB: 10.87, totalMB: 44.86 }`
24. `PASS [S8]` Zero console errors, page errors, rendering warnings, and external requests (`1ms`) — `failedRequests: []`, `canvasWarns: 0`, `domPwdWarns: 0`, `helveticaWarns: 0` (`tessConfigWarns: 8`)

---

## Screenshot Inventory (`tests/e2e-output/screenshots/studio/`)

29 verified screenshots captured on `2026-12-02` covering Light/Dark dashboard, mobile `360px`/`412px` touch views, Aadhaar import/crop/4-corner/text/ruler, Photo Studio Passport sheet, PDF Editor Pro search/annotations/metadata modal, Scanner/OCR, Print Manager, Projects Studio, Studio Hub QR/Barcodes, Template Designer, Second Pass Text-Only Reprint (`27-second-pass-text-only.png`), Mobile Touch + Pinch (`28-normal-pinch-select.png`), and Desktop Mouse Handles + Inline Text Edit (`29-desktop-mouse-handles.png`).
