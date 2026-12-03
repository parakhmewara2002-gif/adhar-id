# Security & Privacy Report — Aadhaar Print Pro V2 Studio

**Audit Timestamp:** `2026-12-02T04:12:20Z`

---

## 1. Local-Only Processing & Zero Network Leakage
- **Zero External Requests Verified:** Playwright E2E scenario `S8` records `externalRequests: []` (`0` third-party/cloud requests) across all 16 end-to-end flows covering Aadhaar cropping, Photo Studio, PDF editing/encryption, OCR/Scanner, Print Manager, Projects, QR/Barcodes, Templates, Quality Lab, and Backups.
- **No Cloud OCR / Telemetry:** `js/ocr-scanner.js` queries `window.TextDetector` locally; when unavailable, OCR explicitly displays **Blocked: No Local OCR Model** and never sends document imagery to any external endpoint.

## 2. File Input & XSS Hardening
- **Strict SVG Rejection (`ImgOps.isImg`):** Rejects `image/svg+xml` MIME types and `.svg`/`.svgz` extensions across Aadhaar import, Photo Print, PDF image insertion, Templates, and Smart Batch (`S3` verified).
- **PDF Header & Structural Validation (`PdfCore.inspectPdfBytes`):** Verifies binary `%PDF-` signature within the first 1024 bytes before passing buffers to `pdf-lib` / `pdf.js`; rejects corrupted payloads with structured `INVALID_PDF` error (`S6` & `run-tests.js`).
- **Authorized Password Protection (`pdf-lib` + DOM Form Discipline):** Supports encrypting exported PDFs and unlocking password-protected PDFs interactively (`S6`). All password inputs live inside `<form>` elements with hidden accessible `username` fields (`domPwdWarns: 0` in `S8`).
- **Unicode & Devanagari Text Safety:** Non-WinAnsi text is rendered cleanly via an isolated offscreen canvas PNG rather than raw unescaped font injection into PDF content streams.

## 3. Data Privacy, Storage Hygiene & App Lock
- **Sensitive Image Non-Retention:** `ProjectsStudio` (`js/projects-db.js`), `DocumentManagerPanel`, and `BackupRestorePanel` (`js/studio-hub.js`) persist **settings/templates/metadata only** (`excludesSensitiveIdentityImages: true` in signed JSON backups verified in `S16`), never storing raw Aadhaar card photos in `localStorage` backups or unencrypted IndexedDB tables.
- **Signed Backup Validation (`SHA-256`):** Backups embed `sha256` over the serialized `data` object and verify schema (`AdhaarStudioBackupV2`) + hash prior to displaying the Selective Restore preview.
- **Optional Local PIN App Lock:** Uses `crypto.subtle.digest("SHA-256", "adah_pin_salt_v2:" + pin)` (verified in `run-tests.js` and full incorrect-PIN -> correct-PIN flow in `S15`). Includes an explicit "Forgot PIN? Wipe & Reset" escape path that clears volatile session data before removing the PIN hash.
- **ID Strip Mask Preview (`Mask ID Preview`):** Optional `XXXX XXXX XXXX` visual overlay in Aadhaar Studio lets operators conceal bottom 12-digit strips during shared screen checks.
- **1-Click Privacy Controls:** `Offline` pill modal provides storage usage visibility (`navigator.storage.estimate()`), Undo buffer purge (`Clear Undo`), SW temp cache cleanup, and full active session wipe.

## 4. Dependency Audit
- Zero runtime CDN `<script>` / `<link>` dependencies.
- Only local vendored libraries in `js/vendor/` (`pdf-lib.min.js`, `pdf.min.js`, `pdf.worker.min.js`) and local React bundle (`js/react.bundle.js`). Development dependency `playwright-core` is in `devDependencies` (`package.json`) and excluded from deployment ZIP (`Adah-idpdf-v2-final.zip`) and `sw.js`.
