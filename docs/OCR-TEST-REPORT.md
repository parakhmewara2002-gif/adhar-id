# Offline OCR Implementation & Test Report — Aadhaar Print Pro V2 Studio

**Execution Timestamp:** `2026-12-03T06:59:38Z`  
**Environment:** Node `v22.23.5` (`linux/arm64`), Chromium `142.0.7444.59` headless with `context.setOffline(true)` and Service Worker offline reload.

---

## 1. Selected Offline OCR Engine & Bundled Assets

Engine selected: **`tesseract.js@7.0.0` (`OEM.LSTM_ONLY`)** backed by **`tesseract.js-core@6.1.2` (`tesseract-core-lstm.wasm.js`)** and quantized integer LSTM traineddata models **`4.0.0_best_int`** (`eng` + `hin`).

| Asset | Purpose | File Path | Size | License |
|---|---|---|---|---|
| `tesseract.min.js` | Lazy-loaded OCR browser client API | [js/vendor/ocr/tesseract.min.js](file:///workspace/js/vendor/ocr/tesseract.min.js) | `61.5 KB` | Apache-2.0 |
| `worker.min.js` | Dedicated local Web Worker runtime (`workerBlobURL: false`) | [js/vendor/ocr/worker.min.js](file:///workspace/js/vendor/ocr/worker.min.js) | `108.7 KB` | Apache-2.0 |
| `tesseract-core-lstm.wasm.js` | Universal LSTM-only WebAssembly engine (no SIMD mismatch) | [js/vendor/ocr/tesseract-core-lstm.wasm.js](file:///workspace/js/vendor/ocr/tesseract-core-lstm.wasm.js) | `3.7 MB` | Apache-2.0 |
| `eng.traineddata.gz` | English LSTM model (`@tesseract.js-data/eng` `4.0.0_best_int`) | [js/vendor/ocr/tessdata/eng.traineddata.gz](file:///workspace/js/vendor/ocr/tessdata/eng.traineddata.gz) | `2.8 MB` | MIT / Apache-2.0 |
| `hin.traineddata.gz` | Hindi Devanagari LSTM model (`@tesseract.js-data/hin` `4.0.0_best_int`) | [js/vendor/ocr/tessdata/hin.traineddata.gz](file:///workspace/js/vendor/ocr/tessdata/hin.traineddata.gz) | `1.3 MB` | MIT / Apache-2.0 |
| Attribution & Licenses | Third-party notices, SHA-256 inventory & full license texts | [js/vendor/ocr/licenses/THIRD-PARTY-OCR-NOTICES.md](file:///workspace/js/vendor/ocr/licenses/THIRD-PARTY-OCR-NOTICES.md) | `32 KB` (folder) | Apache-2.0 / MIT |

**Total Bundled OCR Asset Footprint:** `8.1 MB` (`~8.9 MB` app-only release ZIP total including PDF Editor + Offline OCR).  
**Offline & Lazy Strategy:** `tesseract.min.js`, worker, WASM core, and `hin`/`eng` traineddata are NEVER loaded on initial startup; [pdf-loader.js](file:///workspace/js/pdf-loader.js) lazy-loads `tesseract.min.js` on demand, and [sw.js](file:///workspace/sw.js) pre-caches all 38 PWA assets (including OCR core & models) for instant zero-network execution across restarts. Zero CDN URLs are used (`workerBlobURL: false`, `cacheMethod: "none"`, local same-origin `workerPath`, `corePath`, `langPath`).

---

## 2. Architecture, Memory & Cross-Module Integration

- **Shared Singleton Worker & Queue ([js/ocr-scanner.js](file:///workspace/js/ocr-scanner.js)):** Maintains a single reused Tesseract worker (`ensureBundledOcrWorker()`), switches languages in-place (`worker.reinitialize()`), serializes concurrent jobs cleanly, exposes `terminateOfflineOcrWorker()` (called on session wipe), and zeros temporary canvases immediately after recognition.
- **Adaptive Preprocessing & Auto-Retry (`prepareOcrCanvas`):** Upscales low-resolution inputs (`maxDim < 750px -> up to 1500px`), clamps huge camera photos (`<= 2000px`) to protect low-RAM Android devices, applies rotation (`rotateDeg`), composites transparent PNGs over `#ffffff`, and automatically retries with an enhanced grayscale unsharp contrast pass if blurry or dim input returns empty or `< 42%` confidence.
- **Scanner Studio (`js/ocr-scanner.js`):** Reports `Bundled Offline Ready (hin, eng)`, displays live progress %, offers `Run Offline OCR` + `Retry Enhanced OCR`, editable text box, `Copy Text`, `→ Aadhaar Text Box`, `→ Normal Text Box`, and `Save Searchable PDF`.
- **Aadhaar Print & Normal Print ([js/app.js](file:///workspace/js/app.js)):** Both `Card Tools` (Aadhaar Print) and `Photo Tools` (Normal Print) include a single `OCR Extract Text` button backed by `AdahScanner.runOfflineOcrOnSource()`, displaying a shared responsive inline OCR panel with language switcher (`Hindi + English`, `Hindi`, `English`), `Retry OCR`, editable textarea, `Copy Text`, and `+ Add to Print Sheet` — with Normal Print kept completely free of Aadhaar-specific constraints.

---

## 3. Offline Test Results (`17/17` Unit + `S23` Chromium Offline E2E)

Executed with `context.setOffline(true)` after Service Worker pre-caching (`38` cached assets) AND full `page.reload()` restart:

| Test Case | Mode / Condition | Result | Observed Evidence |
|---|---|---|---|
| **Bundled Assets, Gzip & Init Failure** (`run-tests.js` Section `6g`) | Node offline check | **PASS** | All 5 OCR assets + 3 license files verified on disk; `eng.traineddata` (`>2MB` raw) and `hin.traineddata` (`>1MB` raw) decompressed cleanly; mock WASM init failure returns `status: "INIT_FAILED"`, `text: ""`, clear error |
| **Hindi Printed Text** (`S23`) | Offline UI (`hin`, after reload) | **PASS** | Recognized `"नमस्ते भारत\nआधार सेवा"` verbatim (`[\u0900-\u097F]`) |
| **English Printed Text** (`S23`) | Offline (`eng`, after reload) | **PASS** | Recognized `"Name: Rajesh Kumar"` cleanly |
| **Mixed Hindi + English** (`S23`) | Offline (`hin+eng`) | **PASS** | Recognized `"नाम: अमित शर्मा\nName: Amit Sharma"` verbatim |
| **Aadhaar Card UI OCR -> Sheet Text** (`S23`) | Offline Aadhaar `ID Cards` | **PASS** | Extracted `"GOVERNMENT OF INDIA / Ramesh Verma"`, edited inline, inserted onto Aadhaar sheet `.tx` without altering card image |
| **Normal Document UI OCR -> Sheet Text** (`S23`) | Offline `Normal Print` | **PASS** | Extracted `"INVOICE 2026 / Total: Rs 450"`, copied text, inserted onto Normal Print sheet `.tx` with zero Aadhaar fields |
| **Blurry Image** (`S23`) | `blur(1.4px)` canvas | **PASS** | Recognized `"CLEAR RECEIPT 789"` via enhanced preprocessing |
| **Rotated 90° Image** (`S23`) | `rotateDeg: 90` | **PASS** | Extracted `"ROTATED PAGE 90"` cleanly |
| **Low-Resolution Image** (`S23`) | `280×90` tiny bitmap | **PASS** | Automatic upscaling recognized `"LOW RES TEST 99"` |
| **Init Failure & Recovery** (`S23`) | Forced init error -> normal retry | **PASS** | Returned `status: "INIT_FAILED"`, `text: ""`, then next bundled OCR succeeded cleanly |

---

## 4. Remaining Observations / Honest Notes
- Upstream `hin.traineddata` (`4.0.0_best_int`) prints two benign Tesseract 3 legacy parameter notices (`Warning: Parameter not found: classify_misfit_junk_penalty` and `merge_fragments_in_matrix`) via WASM stderr during `hin` initialization; accuracy is unaffected.
- Physical camera capture from a real Android phone lens (`<video>` stream / smartphone photo lighting) and real Android WebView testing remain hardware-dependent and should be smoke-tested on device per [REAL-DEVICE-TEST-PLAN.md](file:///workspace/docs/REAL-DEVICE-TEST-PLAN.md).
