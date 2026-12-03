# Performance Report — Aadhaar Print Pro V2 Studio

**Audit Timestamp:** `2026-12-02T04:12:20Z`  
**Test Environment:** Node `v22.23.5`, Chromium `142.0.7444.59` (`linux/arm64`, software SwiftShader/Skia compositing — physical 60Hz GPU FPS cannot be claimed from software Chromium emulation).

---

## 1. Optimization Architecture Preserved Across Studio Expansion

1. **Zero Boot Bloat via Granular Lazy Loading (`js/pdf-loader.js`):**
   - Adding Scanner/OCR, Print Manager, Projects DB, QR/Barcodes, Template Designer, Batch/Quality Lab, Document Index, Signature/Watermark, and Backup added **0 KB to eager vendor payload** on boot — only lightweight `js/i18n.js` (`< 3.5 KB`) was added to boot; all 7 heavy/secondary feature bundles load strictly on first tab click (`S1` passes eager vendor check).
2. **Opaque Surface Fast-Path (`styles.css`):**
   - Maintained opaque `--surface` / `--surface2` / `--surface-nav` backgrounds instead of continuous `backdrop-filter: blur(...)` layers across cards and scrolling rails.
   - `will-change: transform, opacity` remains scoped strictly to transient overlays (`.ed-card`, `.pdf-modal`).
3. **Worker Offloading & Chunked Memory Control:**
   - CV/warp/enhancement jobs queue through `AdahWorker` (`MAX_CONCURRENCY = 2`) with `OffscreenCanvas`.
   - `AdahBatchLab` processes large multi-image batches sequentially one image at a time and revokes decoded `blob:` URLs immediately in `finally`, avoiding simultaneous full-resolution decode spikes.
4. **Mobile Touch Viewport Efficiency (`<= 480px`):**
   - Replaced cramped multi-row wrapping on small phones (`360px`–`412px`) with a single `36px`-tall scrollable horizontal pill bar (`.tabs-seg`) so document controls stay accessible above the fold with zero text collision (`scrollWidth === clientWidth = 360` / `390` / `412`).

---

## 2. Measured Timings (Observed — `2026-12-02T04:12:20Z`)

### Node CPU Core Timings (`tests/run-tests.js`)
| Operation | Observed Time |
|---|---:|
| `detectCard` (`240×180` sample) | `127.98 ms` |
| `warpPerspectivePixels` (`1200×757` full card) | `108.20 ms` |
| `enhancePixels` (`1200×757` Ink-Saver) | `227.29 ms` |
| `analyzeCard` (`240×151` orientation/side) | `1.64 ms` |
| `buildPdfFromJpegs` (4× A4 JPEG pages) | `2.25 ms` |

### Chromium Software Compositing Benchmarks (`tests/e2e-playwright.js`, `E2E_PHASE=studio`)
| Metric | Baseline (Pre-Studio Redesign Audit) | Current Full Studio Build | Notes |
|---|---:|---:|---|
| Boot Load (`loadMs` / `FCP`) | `~1390 ms` / `~1180 ms` | `1375 ms` / `1124 ms` (`domInteractive: 170.1 ms`) | Even faster despite +6 new Studio tabs |
| PDF Editor Lazy Load (`lazyMs`) | `1174 ms` | `1382 ms` | Vector engines loaded once & SW cached (`31` total assets) |
| Animation QA Pure Loop (`avgMs` / `p95`) | `22.57 ms` / `50 ms` | `25.55 ms` / `50.1 ms` | Software headless Chromium (`no /dev/dri`) |
| UI Stress Frame Stats (`avgMs` / `longTasks`) | `22.34 ms` / `6` long tasks | `22.87 ms` / `6` long tasks | Identical low long-task budget |
| CDP `layoutCount` | `86` | `84` | Improved (`86 -> 84`) during transition/modal stress |
| Mobile `360×800` touch (`scrollW` / `edOpenMs` / `avgMs`) | `360px` / `~250ms` / `~27.9ms` | `360px` / `537ms` / `33.59ms` | Zero horizontal overflow (`scrollW === clientW`) |
| Mobile `390×844` touch (`scrollW` / `edOpenMs` / `avgMs`) | `390px` / `~326ms` / `~33.9ms` | `390px` / `322ms` / `31.90ms` | Zero horizontal overflow (`scrollW === clientW`) |
| Mobile `412×915` touch (`scrollW` / `edOpenMs` / `avgMs`) | `412px` / `~294ms` / `~32.5ms` | `412px` / `442ms` / `45.48ms` | Zero horizontal overflow (`scrollW === clientW`) |
| Heap Memory (`S10`) | `14.09 / 22.89 MB` | `25.40 / 31.71 MB` | After loading ALL 16 studio scenarios incl. Scanner, PrintMgr, Projects, QR, Templates, Batch/Quality |

> [!NOTE]
> Headless container Chromium uses CPU rasterization without hardware GPU compositing. Physical hardware 60 FPS (`<= 16.67 ms` average frame time) requires verification on target mid-range Android & desktop devices per [REAL-DEVICE-TEST-PLAN.md](file:///workspace/docs/REAL-DEVICE-TEST-PLAN.md).
