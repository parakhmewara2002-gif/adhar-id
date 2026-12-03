# Security & Vulnerability Audit Report — Aadhaar Print Pro V2 Studio

**Audit Timestamp:** `2026-12-03T05:09:28Z`  
**Audit Methodologies Used (Installed locally from GitHub into `/root/.gemini/config/skills/`):**
1. `anthropics/skills` — `webapp-testing/SKILL.md` (Playwright SPA lifecycle & reconnaissance checks)
2. `songjianyang/xss-audit` — `SKILL.md` (14-layer React/JS/DOM/URL/Prototype Pollution/SVG/CSP XSS checklist)
3. `cloudflare/security-audit-skill` — `SKILL.md` (Trust boundary tracing & verified smallest-fix validation)

**Audit Scope:** All workspace application files (`index.html`, `sw.js`, `manifest.webmanifest`, `styles.css`, and all modules in `js/`). Pre-bundled third-party libraries (`js/react.bundle.js`, `js/vendor/pdf-lib.min.js`, `js/vendor/pdf.min.js`, `js/vendor/pdf.worker.min.js`) were audited at their integration boundaries (CSP, `isEvalSupported`, script loading).

---

## Executive Summary

| Severity | Found & Fixed | Status |
|---|---|---|
| **Critical** | `0` | — |
| **High** | `1` (Template JSON external tracking/exfiltration & SVG URI injection + Backup Checksum Enforcement) | **FIXED & TESTED** |
| **Medium** | `4` (Missing strict CSP + inline SW script; SVG/HTML MIME/extension spoofing; JSON `__proto__`/constructor pollution & unvalidated settings injection; PDF.js eval codegen enabled) | **FIXED & TESTED** |
| **Low / Defense-in-Depth** | `4` (ZIP Slip traversal names; QR/Barcode SVG XML/attribute sanitization; Worker/ImgOps non-local URL boundary; PIN Lock per-install salt/brute-force cooldown + `window.open` `noopener,noreferrer` & blob URL leaks) | **FIXED & TESTED** |

---

## Detailed Findings & Remediations

### 1. External Tracking URI / SVG URI Injection in Template JSON & Unenforced Backup Checksum (**High**)
- **Locations:** [js/templates-studio.js](file:///workspace/js/templates-studio.js), [js/studio-hub.js](file:///workspace/js/studio-hub.js)
- **Trust Boundary Violated:** Untrusted JSON files imported locally into Template Designer rendered `<img src={el.src}>` without URL protocol validation, allowing an imported `template.json` containing `https://...`, `data:image/svg+xml`, or `javascript:` URIs to issue external network requests or violate SVG isolation. Additionally, `BackupRestorePanel` computed `integrityOk = (check === parsed.sha256)` on imported backup archives but still allowed applying tampered sections when `integrityOk` was `false`.
- **Fix Implemented:** Added `AdahState.isSafeLocalImageSrc()` allowing only `blob:` and raster `data:image/(png|jpeg|webp|gif|bmp|avif);base64,...` URLs; enforced strict schema + URL + dimension/color clamping inside `AdahTemplates.sanitizeImportedTemplate()` and `<img src>` rendering; blocked restoring altered backups (`!previewData.integrityOk`) in `BackupRestorePanel`.
- **Verification:** Proven in `tests/run-tests.js` Section `6f` and `tests/e2e-playwright.js` `S22`.

### 2. Missing Content-Security-Policy (`script-src 'self'`) & PDF.js Eval Evaluation (**Medium**)
- **Locations:** [index.html](file:///workspace/index.html), [js/sw-register.js](file:///workspace/js/sw-register.js), [sw.js](file:///workspace/sw.js#L19), [js/pdf-viewer.js](file:///workspace/js/pdf-viewer.js#L52)
- **Boundary:** Browser script execution & untrusted PDF stream evaluation. `index.html` lacked a CSP policy and used an inline `<script>` for service worker registration; `openPdfJsDoc()` left PDF.js `isEvalSupported` at its default (`true`), enabling dynamic `Function()` evaluation on untrusted PDF streams.
- **Fix Implemented:** Moved SW registration to [js/sw-register.js](file:///workspace/js/sw-register.js) (pre-cached in [sw.js](file:///workspace/sw.js)), enforced `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self';">`, restricted SW caching to `netRes.type === "basic" || netRes.type === "default"`, and set `isEvalSupported: false` in `openPdfJsDoc()`.

### 3. Spoofed SVG / HTML Content Sniffing Bypass (**Medium**)
- **Locations:** [js/image-ops.js](file:///workspace/js/image-ops.js#L38-L105), [js/templates-studio.js](file:///workspace/js/templates-studio.js), [js/studio-hub.js](file:///workspace/js/studio-hub.js), [js/qr-barcode.js](file:///workspace/js/qr-barcode.js)
- **Boundary:** Untrusted user-selected files with `.png` / `image/png` MIME containing `<svg>`, `<?xml>`, `<!DOCTYPE html>`, `<script>`, or `<iframe>` headers bypassed extension/MIME-only `ImgOps.isImg()`.
- **Fix Implemented:** Added `ImgOps.sniffUnsafeTextHeader()` + `ImgOps.isSafeRasterFile()` and enforced header content sniffing inside `decodeImageFile()`, Template Studio photo uploads, Studio Hub watermark uploads, and QR Logo uploads.

### 4. Prototype Pollution & Unclamped Settings Ingestion Across JSON Parsers (**Medium**)
- **Locations:** [js/state.js](file:///workspace/js/state.js), [js/projects-db.js](file:///workspace/js/projects-db.js), [js/ocr-scanner.js](file:///workspace/js/ocr-scanner.js), [js/app.js](file:///workspace/js/app.js)
- **Boundary:** `JSON.parse()` outputs from files/`localStorage` flowed into object spreads and `localStorage` persistence without stripping `"__proto__"`, `"constructor"`, or `"prototype"` or clamping imported layout parameters (`np.per = 0`, huge coordinates, invalid colors).
- **Fix Implemented:** Implemented canonical `AdahState.sanitizeJsonValue()` across `loadSettings()`, `autosaveDraft`, `applyStudioSettings()` (strictly clamping `np` fields and `textsA`/`textsN` schemas), `projects-db.js`, `ocr-scanner.js`, `templates-studio.js`, and `studio-hub.js`.

### 5. Defense-in-Depth & Functional Bug Fixes (**Low**)
- **Worker & Image Loader URL Scheme Guard ([js/worker.js](file:///workspace/js/worker.js), [js/image-ops.js](file:///workspace/js/image-ops.js)):** `decodeUrlToBitmap()` and `loadHtmlImage()` allowlist only `blob:`, safe raster `data:image/*;base64,`, and exact same-origin URLs, throwing `"disallowed_url_scheme"` on external hosts/SVG URIs.
- **ZIP Slip Path Traversal & Collision Defense ([js/batch-quality.js](file:///workspace/js/batch-quality.js)):** `sanitizeZipEntryName()` strips `..`, leading `/`, backslashes, and control bytes inside `buildZipArchive()`, and deduplicates colliding entry names.
- **QR / Barcode SVG XML Attribute & Text Escaping ([js/qr-barcode.js](file:///workspace/js/qr-barcode.js)):** Enforced `safeHexColor()` (`#rrggbb`) and full XML entity escaping (`escapeXml()`) in `buildCodeSvgString()`.
- **PIN Lock Brute-Force Cooldown & Per-Install Salt ([js/app.js](file:///workspace/js/app.js)):** Added per-install `aadhaarPrint.pinSalt` with 64-round iterated SHA-256 hashing (`v3:` prefix with backward-compatible legacy check), 5-attempt 15-second cooldown lockout, and clean blob/PDF.js proxy disposal (`oldDoc.destroy()` in [js/pdf-editor.js](file:///workspace/js/pdf-editor.js), `120 MB` PDF upload size cap, `noopener,noreferrer` on print popup fallback, and blob URL cleanup across `qr-barcode.js`, `studio-hub.js`, `templates-studio.js`).

---

## Remaining Architecture Notes / Inherent Browser Boundaries
- Client-side App Lock PIN protects casual local access in a shared browser session; any browser-stored lock on a single-origin client cannot defend against a user with local DevTools/OS filesystem access. Sensitive identity photos intentionally remain only in volatile in-memory `blob:` URLs unless explicitly exported/printed by the user.
- `style-src 'self' 'unsafe-inline'` remains in CSP because React inline `style` objects (`h("div", { style: ... })`) are used pervasively for exact millimeter positioning on A4 canvases; `script-src` is strictly `'self'`.
