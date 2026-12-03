# Real-Device & Physical Printer Test Plan — Aadhaar Print Pro V2

**Status:** **BLOCKED FOR PHYSICAL EXECUTION IN CONTAINER** (No USB/ADB Android device `adb` or physical printer `lpstat` attached in this Linux sandbox). Do **not** treat desktop Chromium touch emulation (`S12`) as physical hardware sign-off.

---

## 1. Remote Debugging & PWA Setup

### Android (Mid-Range Snapdragon / MediaTek, 3–4 GB RAM, Android 11–14)
1. Enable **Developer Options → USB Debugging** on the Android test phone.
2. Connect via USB and run `adb devices` -> verify device listed.
3. Open Chrome on Android, serve the clean deployment package (`Adah-idpdf-v2-final.zip`) over HTTPS or `http://localhost:<port>` via `adb reverse tcp:8080 tcp:8080`.
4. Open `chrome://inspect/#devices` on host desktop and inspect the Android tab (**Performance**, **Memory**, **Application → Service Workers**, **Network**).
5. Install the PWA (`Add to Home Screen`), switch Airplane Mode ON, force-close & cold-launch the PWA icon to verify **31 pre-cached assets** load offline without network errors.

### Desktop (Windows / macOS / Linux Chrome & Edge)
1. Open Chrome DevTools **Performance** profiler (60 Hz / 120 Hz physical display).
2. Test mouse drag, wheel zoom, drag-and-drop file import, and `Ctrl+Z`/`Ctrl+Y` keyboard shortcuts.

---

## 2. Physical Scale & Printer Calibration Verification Checklist

- [ ] **Step 1 (Raw 100% Scale Test)**: In **Aadhaar Studio**, enable **100 mm line**, import 4 sample non-personal test fixtures, save PDF (`PDF Save`), and print from Acrobat/Chrome PDF Viewer with **"Actual Size / 100%"** (Fit/Shrink disabled).
- [ ] **Step 2 (Physical Ruler Check)**: Measure the printed calibration bar with a metal millimeter ruler. Expected: `100.0 mm ± 0.5 mm`. Measure card frame: expected `85.6 mm × 54.0 mm`.
- [ ] **Step 3 (Calibration Wizard Compensated Test)**: If direct browser `window.print()` prints at `102 mm` or `98 mm`, open **Print Mgr → Start Calibration Wizard**, enter actual measured `mm`, apply calibration (`--print-scale`), re-print via browser dialog, and re-measure card dimensions (`85.6 × 54 mm`).
- [ ] **Step 4 (Photo Studio Passport Cut Test)**: Print Passport (`35 × 45 mm`) preset PDF and verify grid cell dimensions on paper (`35.0 × 45.0 mm`).
- [ ] **Step 5 (QR & Barcode Physical Camera Scan)**: Export Sheet PDF from **Studio Hub → QR & Barcodes** (`QR v1-6` + `EAN-13` + `Code 128`), print on A4 paper, and verify scanning using a real phone camera scanner app (`QR` + `EAN-13` decode accuracy).

---

## 3. Target Device Capture Log Template

Record real measurements directly below when physical testing is conducted:

| Device Model & OS | Browser & Version | Viewport / DPR | Touch Latency & Visual Smoothness | Measured 100 mm Bar | Card Size (mm) | Pass / Fail |
|---|---|---|---|---|---|---|
| *(Unverified in container)* | — | — | — | — | — | **BLOCKED (No Device)** |
