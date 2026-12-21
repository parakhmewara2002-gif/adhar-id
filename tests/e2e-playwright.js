"use strict";

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

function resolvePlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_PATH) candidates.push(process.env.PLAYWRIGHT_PATH);

  const searchPaths = [ROOT, __dirname, process.cwd()];
  if (process.env.NODE_PATH) {
    process.env.NODE_PATH.split(path.delimiter).filter(Boolean).forEach(p => searchPaths.push(p));
  }
  try {
    const npmGlobal = execFileSync("npm", ["root", "-g"], { encoding: "utf8", timeout: 3000 }).trim();
    if (npmGlobal) searchPaths.push(npmGlobal);
  } catch (e) {}

  const dynamicRoots = [
    path.join(os.homedir(), ".local", "lib", "node_modules"),
    path.join(os.homedir(), "node_modules"),
    path.resolve(path.dirname(process.execPath), "..", "lib", "node_modules")
  ];
  dynamicRoots.forEach(dir => {
    searchPaths.push(dir);
    try {
      if (fs.existsSync(dir)) {
        for (const entry of fs.readdirSync(dir)) {
          searchPaths.push(path.join(dir, entry, "node_modules"));
        }
      }
    } catch (e) {}
  });

  for (const pkg of ["playwright-core", "playwright"]) {
    try {
      const resolved = require.resolve(pkg, { paths: searchPaths });
      candidates.push(resolved);
    } catch (e) {}
  }

  for (const cand of candidates) {
    try {
      const mod = require(cand);
      if (mod && mod.chromium) {
        return { chromium: mod.chromium, resolvedPath: cand };
      }
    } catch (e) {}
  }
  throw new Error("Playwright not found. Run `npm install` or set PLAYWRIGHT_PATH.");
}

const { chromium, resolvedPath: PW_RESOLVED } = resolvePlaywright();

const ARTIFACT_DIR = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.join(ROOT, "tests", "e2e-output");
const SHOT_DIR = path.join(ARTIFACT_DIR, "screenshots");
const PHASE = process.env.E2E_PHASE || "latest";

fs.mkdirSync(path.join(SHOT_DIR, PHASE), { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml"
};

function startServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = path.resolve(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        return res.end("Forbidden");
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end("Not Found");
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
        res.end(data);
      });
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ srv, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findChromium() {
  const envVars = ["CHROME_BIN", "PUPPETEER_EXECUTABLE_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  for (const k of envVars) {
    if (process.env[k] && fs.existsSync(process.env[k])) return process.env[k];
  }
  const bins = ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "msedge"];
  for (const bin of bins) {
    try {
      const p = execFileSync("which", [bin], { encoding: "utf8", timeout: 2000 }).trim();
      if (p && fs.existsSync(p)) return p;
    } catch (e) {}
  }
  return undefined; // Let Playwright fall back to its managed browser if installed
}

function makeTinyPngBuffer() {
  const zlib = require("zlib");
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.slice(4, 8 + data.length)), 8 + data.length);
    return out;
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < 4; y++) {
    rows.push(0);
    for (let x = 0; x < 4; x++) rows.push(30, 120, 220);
  }
  const raw = Buffer.from(rows);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function generateTestFixtures(page) {
  const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));

  // 1. Multi-page mixed vector PDF (A4 + Letter + Rotated 90deg page)
  const d1 = await PDFLib.PDFDocument.create();
  const p1 = d1.addPage([595.28, 841.89]);
  p1.drawText("Synthetic Invoice Document - Page 1", { x: 40, y: 780, size: 18 });
  p1.drawText("SearchTargetAlpha line two for search test.", { x: 40, y: 740, size: 12 });
  const p2 = d1.addPage([612, 792]);
  p2.drawText("Letter Landscape/Portrait Page 2 - SearchTargetAlpha", { x: 40, y: 730, size: 15 });
  const p3 = d1.addPage([595.28, 841.89]);
  p3.setRotation(PDFLib.degrees(90));
  p3.drawText("Rotated 90 Deg Page 3", { x: 60, y: 500, size: 16 });
  const vectorPdfBytes = Buffer.from(await d1.save());

  // 2. Second PDF for Merge
  const d2 = await PDFLib.PDFDocument.create();
  const mp = d2.addPage([419.53, 595.28]); // A5
  mp.drawText("Merged A5 Appendix Page", { x: 30, y: 540, size: 14 });
  const mergePdfBytes = Buffer.from(await d2.save());

  // 3. Encrypted PDF
  const d3 = await PDFLib.PDFDocument.create();
  d3.addPage([595.28, 841.89]).drawText("Secret Encrypted Page", { x: 50, y: 760, size: 16 });
  d3.encrypt({ userPassword: "pass123", ownerPassword: "owner123", permissions: { printing: "highResolution", modifying: true, copying: true } });
  const encPdfBytes = Buffer.from(await d3.save());

  // 4. Scanned image-only PDF (no extractable text)
  const d4 = await PDFLib.PDFDocument.create();
  const pngEmb = await d4.embedPng(makeTinyPngBuffer());
  const sp = d4.addPage([595.28, 841.89]);
  sp.drawImage(pngEmb, { x: 50, y: 200, width: 495, height: 400 });
  const scannedPdfBytes = Buffer.from(await d4.save());

  // 5. Synthetic Front & Back Aadhaar-like test images (generated via Chromium canvas)
  const imgs = await page.evaluate(async () => {
    function makeCardCanvas(type, tiltedDeg, flip180) {
      const c = document.createElement("canvas");
      c.width = 900; c.height = 650;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#262b33";
      ctx.fillRect(0, 0, c.width, c.height);

      ctx.save();
      ctx.translate(450, 325);
      ctx.rotate(((tiltedDeg + (flip180 ? 180 : 0)) * Math.PI) / 180);
      const cw = 540, ch = 340;
      ctx.fillStyle = "#f7f8fa";
      ctx.fillRect(-cw / 2, -ch / 2, cw, ch);

      // Saffron & green header bands
      ctx.fillStyle = "#f58220";
      ctx.fillRect(-cw / 2 + 16, -ch / 2 + 14, cw - 32, 18);
      ctx.fillStyle = "#138808";
      ctx.fillRect(-cw / 2 + 16, -ch / 2 + 38, cw - 32, 16);

      if (type === "front") {
        // Synthetic portrait box
        ctx.fillStyle = "#d99b78";
        ctx.fillRect(-cw / 2 + 24, -ch / 2 + 78, 125, 160);
        ctx.fillStyle = "#1f2937";
        ctx.font = "bold 20px sans-serif";
        ctx.fillText("SYNTHETIC TEST CARD", -cw / 2 + 170, -ch / 2 + 105);
        ctx.font = "16px sans-serif";
        ctx.fillText("Name: Test User (Demo)", -cw / 2 + 170, -ch / 2 + 140);
        ctx.fillText("DOB: 01/01/1990", -cw / 2 + 170, -ch / 2 + 170);
        ctx.fillText("0000 0000 0000", -cw / 2 + 170, -ch / 2 + 230);
      } else {
        // Back side: text left, QR grid right
        ctx.fillStyle = "#1f2937";
        ctx.font = "16px sans-serif";
        ctx.fillText("Address: 123 Demo Street", -cw / 2 + 24, -ch / 2 + 100);
        ctx.fillText("Sample City - 000000", -cw / 2 + 24, -ch / 2 + 130);
        ctx.fillText("0000 0000 0000", -cw / 2 + 24, -ch / 2 + 230);
        const qx = cw / 2 - 180, qy = -ch / 2 + 75;
        for (let r = 0; r < 14; r++) {
          for (let col = 0; col < 14; col++) {
            if (((r * 7 + col * 13) ^ (r & col)) & 1) {
              ctx.fillStyle = "#111";
              ctx.fillRect(qx + col * 11, qy + r * 11, 10, 10);
            }
          }
        }
      }
      ctx.fillStyle = "#d62828";
      ctx.fillRect(-cw / 2 + 16, ch / 2 - 34, cw - 32, 10);
      ctx.restore();
      return c.toDataURL("image/png").split(",")[1];
    }

    async function makeWebpBase64() {
      const c = document.createElement("canvas");
      c.width = 400; c.height = 300;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(0, 0, 400, 300);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 28px sans-serif";
      ctx.fillText("WEBP PHOTO", 90, 155);
      return c.toDataURL("image/webp").split(",")[1];
    }

    return {
      frontPng: makeCardCanvas("front", 8, false),
      backPng: makeCardCanvas("back", -6, true),
      webp: await makeWebpBase64()
    };
  });

  const fixDir = path.join(ARTIFACT_DIR, "fixtures");
  fs.mkdirSync(fixDir, { recursive: true });
  const files = {
    frontPng: path.join(fixDir, "synthetic-front.png"),
    backPng: path.join(fixDir, "synthetic-back-180.png"),
    photoWebp: path.join(fixDir, "photo-test.webp"),
    photoPng: path.join(fixDir, "photo-tiny.png"),
    badSvg: path.join(fixDir, "evil.svg"),
    corruptPdf: path.join(fixDir, "corrupt.pdf"),
    vectorPdf: path.join(fixDir, "vector-mixed.pdf"),
    mergePdf: path.join(fixDir, "merge-a5.pdf"),
    encPdf: path.join(fixDir, "encrypted.pdf"),
    scannedPdf: path.join(fixDir, "scanned.pdf")
  };
  fs.writeFileSync(files.frontPng, Buffer.from(imgs.frontPng, "base64"));
  fs.writeFileSync(files.backPng, Buffer.from(imgs.backPng, "base64"));
  fs.writeFileSync(files.photoWebp, Buffer.from(imgs.webp, "base64"));
  fs.writeFileSync(files.photoPng, makeTinyPngBuffer());
  fs.writeFileSync(files.badSvg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(files.corruptPdf, Buffer.from("NOT_A_PDF_HEADER_CORRUPT"));
  fs.writeFileSync(files.vectorPdf, vectorPdfBytes);
  fs.writeFileSync(files.mergePdf, mergePdfBytes);
  fs.writeFileSync(files.encPdf, encPdfBytes);
  fs.writeFileSync(files.scannedPdf, scannedPdfBytes);
  return files;
}

async function run() {
  const { srv, url } = await startServer();
  const exe = findChromium();
  const launchOpts = {
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  };
  if (exe) launchOpts.executablePath = exe;
  const browser = await chromium.launch(launchOpts);
  const browserVer = browser.version();

  const results = [];
  const consoleLogs = [];
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const externalRequests = [];
  const requestedUrls = [];
  const downloads = [];
  const buttonInventory = [];

  const shot = async (page, name) => {
    const p = path.join(SHOT_DIR, PHASE, `${name}.png`);
    await page.screenshot({ path: p, fullPage: false });
    return p;
  };

  const recordTest = async (id, name, fn) => {
    const t0 = Date.now();
    try {
      const info = await fn();
      results.push({ id, name, status: "PASS", ms: Date.now() - t0, info: info || "" });
      console.log(`PASS [${id}] ${name} (${Date.now() - t0}ms)`, info ? JSON.stringify(info) : "");
    } catch (err) {
      results.push({ id, name, status: "FAIL", ms: Date.now() - t0, error: err && err.stack ? err.stack : String(err) });
      console.error(`FAIL [${id}] ${name}:`, err && err.message ? err.message : err);
    }
  };

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });

    // Instrument URL.createObjectURL / revokeObjectURL & window.print before app loads
    await context.addInitScript(() => {
      window.__e2ePrints = 0;
      window.print = () => { window.__e2ePrints++; };
      const origCreate = URL.createObjectURL.bind(URL);
      const origRevoke = URL.revokeObjectURL.bind(URL);
      window.__blobStats = { created: 0, revoked: 0, live: new Set() };
      URL.createObjectURL = obj => {
        const u = origCreate(obj);
        window.__blobStats.created++;
        window.__blobStats.live.add(u);
        return u;
      };
      URL.revokeObjectURL = u => {
        if (window.__blobStats.live.has(u)) {
          window.__blobStats.revoked++;
          window.__blobStats.live.delete(u);
        }
        return origRevoke(u);
      };
    });

    const tessConfigWarns = [];
    const page = await context.newPage();
    page.on("console", msg => {
      const txt = msg.text();
      consoleLogs.push({ type: msg.type(), text: txt });
      if (msg.type() === "error") {
        // Tesseract.js-core (Tesseract 5 WASM) emits benign C++ stderr notices for 2 legacy v3 config keys inside upstream hin.traineddata
        if (/^Warning: Parameter not found: (classify_misfit_junk_penalty|merge_fragments_in_matrix)$/.test(txt)) {
          tessConfigWarns.push(txt);
        } else {
          consoleErrors.push(txt);
        }
      }
    });
    page.on("pageerror", err => pageErrors.push(err.message || String(err)));
    page.on("requestfailed", req => failedRequests.push({ url: req.url(), err: req.failure() ? req.failure().errorText : "failed" }));
    page.on("request", req => {
      const u = req.url();
      if (!u.startsWith(url) && !u.startsWith("blob:") && !u.startsWith("data:")) {
        externalRequests.push(u);
      }
    });
    page.on("dialog", async d => {
      await d.accept();
    });

    page.on("response", res => {
      requestedUrls.push({ url: res.url().replace(url, ""), status: res.status() });
      if (res.status() >= 400) failedRequests.push({ url: res.url(), status: res.status() });
    });

    // S1: Startup, Lazy Loading, Performance, PWA Manifest & SW
    await recordTest("S1", "Startup, lazy PDF check, PWA manifest & SW registration", async () => {
      const tNav0 = Date.now();
      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForSelector(".tabs");
      const loadMs = Date.now() - tNav0;

      // Verify vendor PDF libraries were NOT eagerly fetched on startup
      const eagerVendor = requestedUrls.filter(r => r.url.includes("/vendor/") || r.url.includes("pdf-editor"));
      assert.strictEqual(eagerVendor.length, 0, "PDF vendor/editor modules must not load eagerly: " + JSON.stringify(eagerVendor));

      // Wait briefly for SW to register and cache
      const swState = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return { supported: false };
        const reg = await navigator.serviceWorker.ready;
        const keys = await caches.keys();
        const cache = keys.length ? await caches.open(keys[0]) : null;
        const cachedUrls = cache ? (await cache.keys()).map(r => new URL(r.url).pathname) : [];
        const nav = performance.getEntriesByType("navigation")[0];
        const paints = performance.getEntriesByType("paint");
        return {
          supported: true,
          active: !!reg.active,
          cacheKeys: keys,
          cachedCount: cachedUrls.length,
          fcp: paints.find(p => p.name === "first-contentful-paint")?.startTime || null,
          domInteractive: nav ? nav.domInteractive : null,
          loadEventEnd: nav ? nav.loadEventEnd : null
        };
      });

      assert(swState.active, "ServiceWorker active");
      assert(swState.cachedCount >= 22, "Expected >=22 cached PWA assets, got " + swState.cachedCount);

      // Theme cycling check on Home Dashboard
      await page.waitForSelector(".dash-shell");
      const themeBtn = page.locator(".theme-btn");
      await themeBtn.click(); // auto -> light
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "light");
      await shot(page, "01-dashboard-light-mobile");
      await themeBtn.click(); // light -> dark
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
      await shot(page, "02-dashboard-dark-mobile");
      await themeBtn.click(); // dark -> auto

      // Capture 1280x800 desktop Home Dashboard
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(100);
      await shot(page, "15-desktop-home-dashboard");
      await page.setViewportSize({ width: 390, height: 844 });

      // Assert "Normal print" is NOT in the outside top navigation bar anymore
      const topNormalCount = await page.locator('.tabs-seg button[role="tab"]', { hasText: /Normal print/i }).count();
      assert.strictEqual(topNormalCount, 0, "Normal print must be removed from top nav and housed inside Aadhaar Studio");

      // Open Aadhaar Studio from Dashboard card CTA
      await page.getByRole("button", { name: /Open Aadhaar Studio/i }).click();
      await page.waitForSelector(".pane:not(.pane-off) .stage");
      assert.strictEqual(await page.locator('.pane:not(.pane-off) [role="tab"]', { hasText: /Normal print/i }).count(), 1, "Normal print mode switch must exist inside Aadhaar Studio");

      return { loadMs, ...swState };
    });

    const fixtures = await generateTestFixtures(page);

    // S2: Responsive Breakpoints & Overflow Audit
    await recordTest("S2", "Responsive breakpoints (320, 360, 390, 412, 768, 1280, landscape)", async () => {
      const viewports = [
        { name: "320x568", w: 320, h: 568 },
        { name: "360x780", w: 360, h: 780 },
        { name: "390x844", w: 390, h: 844 },
        { name: "412x915", w: 412, h: 915 },
        { name: "768x1024", w: 768, h: 1024 },
        { name: "1280x800", w: 1280, h: 800 },
        { name: "640x360-land", w: 640, h: 360 }
      ];
      const issues = [];
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.w, height: vp.h });
        await page.waitForTimeout(80);
        const m = await page.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth
        }));
        if (m.scrollW > m.innerW + 1) {
          issues.push(`${vp.name}: horizontal overflow scrollW=${m.scrollW} > innerW=${m.innerW}`);
        }
        if (vp.name === "360x780" || vp.name === "1280x800") {
          await shot(page, `03-resp-${vp.name}`);
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
      assert.strictEqual(issues.length, 0, "Responsive overflow issues: " + issues.join("; "));
      return { checked: viewports.length };
    });

    // S3: Security — SVG upload rejection
    await recordTest("S3", "Security: SVG rejected on Aadhaar & Normal Print", async () => {
      const fileInp = page.getByLabel("Select Aadhaar card photos");
      await fileInp.setInputFiles(fixtures.badSvg);
      await page.waitForSelector(".alert-bar");
      const alertTxt = await page.locator(".alert-bar").innerText();
      assert(alertTxt.includes("SVG"), "SVG rejection alert expected, got: " + alertTxt);
      await page.locator(".alert-bar button").click();

      // Switch inside Aadhaar Studio to Normal print sub-mode and verify SVG rejection there too
      await page.getByRole("tab", { name: /Normal print/i }).click();
      await page.getByLabel("Select Normal print photos").setInputFiles(fixtures.badSvg);
      await page.waitForSelector(".alert-bar");
      const npAlertTxt = await page.locator(".alert-bar").innerText();
      assert(npAlertTxt.includes("SVG"), "Normal print SVG rejection alert expected, got: " + npAlertTxt);
      await page.locator(".alert-bar button").click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      return { alertTxt, npAlertTxt };
    });

    // S4: Aadhaar Print Full E2E Workflow
    await recordTest("S4", "Aadhaar Print full workflow (import, auto-crop, 180 flip, order, 4-corner, enhance, text, PDF)", async () => {
      // Import Back (180-flipped) first, Front second — Auto-order should place Front in Slot 0 and Back in Slot 1!
      const fileInp = page.locator('input[type="file"][multiple]').first();
      await fileInp.setInputFiles([fixtures.backPng, fixtures.frontPng]);
      await page.waitForFunction(() => document.querySelectorAll(".slot.has img").length >= 2, { timeout: 15000 });
      await page.waitForSelector(".busy-bar", { state: "detached", timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(300);
      await shot(page, "04-aadhaar-imported-autocrop");

      // Check toast/slots
      const slotCount = await page.locator(".slot.has").count();
      assert.strictEqual(slotCount, 2, "Expected 2 filled slots");

      // Measure scaled .tools button touch target size on 390px mobile!
      const toolBox = await page.locator(".slot.has .tools button").first().boundingBox();

      // Click Print & Check section controls
      await page.getByRole("tab", { name: /Print & Check/i }).click();
      await page.locator('label.chk:has-text("100 mm line") input').check();
      assert.strictEqual(await page.locator(".ruler100").count(), 1, "100mm calibration ruler should render");
      await page.getByRole("button", { name: "Custom", exact: true }).click();
      await page.locator('input[aria-label="Custom date text"]').fill("27/11/2026");

      // Open Crop / 4 Kone Editor on Slot 0
      await page.getByRole("tab", { name: /Card 1 Tools|Selected Card/i }).click();
      await page.getByRole("button", { name: /Crop \/ 4 Kone/i }).click();
      await page.waitForSelector(".ed");
      await shot(page, "05-aadhaar-editor-crop");

      // Test tilt, zoom, enhance, label, and 4-corner mode inside the modal dialog
      const edDlg = page.locator(".ed");
      await edDlg.getByRole("button", { name: "Rotate right 90 degrees" }).click();
      await edDlg.getByRole("button", { name: "Undo" }).click();
      await edDlg.getByRole("tab", { name: /4 Kone/i }).click();
      await edDlg.locator('canvas[aria-label*="4-corner"]').waitFor();
      await shot(page, "06-aadhaar-editor-4corner");

      // Test corner nudge & drag corner (checks loupe)
      const qBox = await edDlg.locator('canvas[aria-label*="4-corner"]').boundingBox();
      await page.mouse.move(qBox.x + qBox.width * 0.2, qBox.y + qBox.height * 0.2);
      await edDlg.getByRole("button", { name: "TR" }).click();
      await edDlg.getByRole("button", { name: "Move corner right" }).click();
      await edDlg.getByRole("button", { name: /Preview dekhein/i }).click();
      await edDlg.locator("#ed-card-label").fill("Test User Front");
      await edDlg.getByRole("button", { name: /Done/i }).click();
      await page.waitForSelector(".ed", { state: "detached" });

      // Text & Stamps (Devanagari + long wrapping + stamp save)
      await page.getByRole("tab", { name: /Text & Stamps/i }).click();
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.locator('textarea[aria-label="Text content"]').fill("आधार प्रिंट Test LongLineWithoutSpaces_ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234567890");
      await page.getByRole("button", { name: /Stamp save/i }).click();
      await shot(page, "07-aadhaar-with-text-ruler");

      // Verify text box does NOT overflow .sheet horizontally
      const txBounds = await page.evaluate(() => {
        const tx = document.querySelector(".tx");
        const sheet = document.querySelector(".sheet");
        if (!tx || !sheet) return null;
        return { txR: tx.getBoundingClientRect().right, sheetR: sheet.getBoundingClientRect().right };
      });
      assert(txBounds && txBounds.txR <= txBounds.sheetR + 2, "Text box must wrap inside sheet: " + JSON.stringify(txBounds));

      // Export Aadhaar PDF & inspect downloaded bytes!
      const [dl] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /PDF Save/i }).click()
      ]);
      const dlPath = await dl.path();
      const pdfBytes = fs.readFileSync(dlPath);
      const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
      const parsed = await PDFLib.PDFDocument.load(pdfBytes);
      assert.strictEqual(parsed.getPageCount(), 1, "Aadhaar PDF should have 1 A4 page");
      const sz = parsed.getPage(0).getSize();
      assert(Math.abs(sz.width - 595.28) < 1 && Math.abs(sz.height - 841.89) < 1, "Aadhaar PDF must be A4");

      // Print trigger
      await page.getByRole("button", { name: "Print", exact: true }).click();
      assert(await page.evaluate(() => window.__e2ePrints >= 1), "window.print() triggered");

      // Verify card tool buttons are tap-friendly (>= 26px after counter-scaling)
      assert(toolBox && toolBox.width >= 26 && toolBox.height >= 26, "Card tool buttons should be >=26px, got " + JSON.stringify(toolBox));

      return { pdfSize: pdfBytes.length, toolButtonScreenBox: toolBox, txBounds };
    });

    // S5: Normal / Photo Print inside Aadhaar Studio (using Aadhaar features on Normal photos)
    await recordTest("S5", "Normal Photo Print inside Aadhaar Studio (layout, Date, 100mm ruler, 4-Corner Editor, PDF)", async () => {
      if (await page.locator(".ed").count()) await page.keyboard.press("Escape");
      await page.waitForSelector(".ed", { state: "detached" }).catch(() => {});
      await page.getByRole("tab", { name: /Normal print/i }).click();
      await page.getByLabel("Select Normal print photos").setInputFiles([fixtures.frontPng, fixtures.photoWebp, fixtures.photoPng]);
      await page.waitForFunction(() => document.querySelectorAll(".thumbs .thumb").length === 3);

      // Layout & Size sub-section (4/page + Fill)
      await page.getByRole("tab", { name: /Layout & Size/i }).click();
      await page.getByRole("button", { name: "4 per page" }).click();
      await page.getByRole("button", { name: "Fill", exact: true }).click();

      // Print & Check sub-section: Auto crop + Date + 100mm line + Calibration check (Aadhaar features available in Normal Print!)
      await page.getByRole("tab", { name: /Print & Check/i }).click();
      await page.locator('.pane:not(.pane-off) label.chk:has-text("Auto crop") input').check();
      await page.locator('.pane:not(.pane-off) label.chk:has-text("Date") input').check();
      await page.locator('.pane:not(.pane-off) label.chk:has-text("100 mm line") input').check();
      await page.waitForSelector(".npage .dt");
      await page.waitForSelector(".npage .ruler100");

      // Selected Photo tools: open Aadhaar 4-Corner Perspective Editor directly on a Normal photo!
      await page.getByRole("tab", { name: /Photo 1 Tools|Selected Photo/i }).click();
      await page.getByRole("button", { name: /Crop \/ 4 Kone/i }).click();
      const edDlg = page.locator(".ed");
      await edDlg.waitFor();
      await edDlg.getByRole("tab", { name: /4 Kone/i }).click();
      await edDlg.getByRole("button", { name: /Done/i }).click();
      await edDlg.waitFor({ state: "detached" });

      await page.waitForTimeout(500);
      await shot(page, "08-normal-print-4up");

      const [dl] = await Promise.all([
        page.waitForEvent("download"),
        page.locator('.pane:not(.pane-off)').getByRole("button", { name: /PDF Save/i }).click()
      ]);
      const pdfBytes = fs.readFileSync(await dl.path());
      const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
      const parsed = await PDFLib.PDFDocument.load(pdfBytes);
      assert.strictEqual(parsed.getPageCount(), 1, "3 photos at 4-per-page should yield 1 page");
      return { normalPdfSize: pdfBytes.length, hasDate: true, hasRuler100: true, editorApplied: true };
    });

    // S6: PDF Editor Pro Complete E2E Workflow
    await recordTest("S6", "PDF Editor Pro lazy load, corrupt/encrypted PDF, search, annotations, merge, split, export & reopen", async () => {
      const tLazy0 = Date.now();
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      await page.waitForSelector(".pdf-ed-shell", { timeout: 15000 });
      const lazyMs = Date.now() - tLazy0;
      await shot(page, "09-pdf-editor-empty");

      // 1. Corrupt PDF rejection
      const openPdfInp = page.locator('.pdf-ed-shell input[accept*="pdf"]').first();
      await openPdfInp.setInputFiles(fixtures.corruptPdf);
      await page.waitForSelector(".pdf-ed-shell .alert-bar");
      const corruptMsg = await page.locator(".pdf-ed-shell .alert-bar").innerText();
      assert(corruptMsg.includes("%PDF-") || corruptMsg.toLowerCase().includes("invalid"), "Corrupt PDF alert: " + corruptMsg);
      await page.locator(".pdf-ed-shell .alert-bar button").click();

      // 2. Encrypted PDF unlock (wrong password then right password)
      await openPdfInp.setInputFiles(fixtures.encPdf);
      await page.waitForSelector('input[aria-label="PDF Password"]');
      await page.locator('input[aria-label="PDF Password"]').fill("wrong");
      await page.getByRole("button", { name: "Unlock" }).click();
      await page.waitForSelector('text=Incorrect password');
      await page.locator('input[aria-label="PDF Password"]').fill("pass123");
      await page.getByRole("button", { name: "Unlock" }).click();
      await page.waitForSelector(".pdf-page-wrap");

      // 3. Scanned PDF search message check (wait for new page ID so encPdf doesn't alias length===1)
      const prevPgId = await page.locator(".pdf-page-wrap").first().getAttribute("id");
      await openPdfInp.setInputFiles(fixtures.scannedPdf);
      await page.waitForFunction(oldId => {
        const els = document.querySelectorAll(".pdf-page-wrap");
        return els.length === 1 && els[0].id !== oldId && !document.querySelector(".busy-bar");
      }, prevPgId, { timeout: 10000 });
      await page.getByRole("button", { name: /Search/i }).click();
      await page.locator('input[aria-label="Search text inside PDF"]').fill("Invoice");
      await page.getByRole("button", { name: "Find", exact: true }).click();
      await page.waitForSelector('text=No extractable text');

      // 4. Open 3-page mixed vector PDF & test search hits
      await openPdfInp.setInputFiles(fixtures.vectorPdf);
      await page.waitForFunction(() => document.querySelectorAll(".pdf-page-wrap").length === 3);
      await page.locator('input[aria-label="Search text inside PDF"]').fill("SearchTargetAlpha");
      await page.getByRole("button", { name: "Find", exact: true }).click();
      await page.waitForSelector(".pdf-search-hit");
      const hitCount = await page.locator(".pdf-search-hit").count();
      assert(hitCount >= 2, "Expected >=2 search highlights, got " + hitCount);

      // 5. Zoom & Thumbnails
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.getByRole("button", { name: "Fit Page" }).click();
      await page.getByRole("button", { name: "Fit Width" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".pdf-thumb-item img").length === 3, { timeout: 10000 });
      await shot(page, "10-pdf-editor-loaded-search");

      // 6. Annotations: Text (long + Devanagari), Rect, Highlight, Draw, Signature, Stamp, Image
      await page.getByRole("button", { name: /T\+ Text/i }).click();
      const annotLayer = page.locator(".pdf-annot-layer").first();
      await annotLayer.scrollIntoViewIfNeeded();
      const stageBox = await annotLayer.boundingBox();
      await page.mouse.click(stageBox.x + 60, stageBox.y + 80);
      await page.waitForSelector('textarea[aria-label="Edit text overlay"]');
      await page.locator('textarea[aria-label="Edit text overlay"]').fill("Edited PDF Overlay Text With Wrapping Test हिंदी पाठ LongWord_ABCDEFGHIJKLMNOPQRSTUVWXYZ");
      await page.getByRole("button", { name: "B", exact: true }).click();
      await page.getByRole("button", { name: "White BG" }).click();

      // Rect & Highlight & Draw
      await page.getByRole("button", { name: "Rect", exact: true }).click();
      await page.mouse.move(stageBox.x + 40, stageBox.y + 160);
      await page.mouse.down();
      await page.mouse.move(stageBox.x + 150, stageBox.y + 220, { steps: 5 });
      await page.mouse.up();

      await page.getByRole("button", { name: "Draw", exact: true }).click();
      await page.mouse.move(stageBox.x + 50, stageBox.y + 250);
      await page.mouse.down();
      await page.mouse.move(stageBox.x + 180, stageBox.y + 280, { steps: 6 });
      await page.mouse.up();

      // Signature modal (type + insert)
      await page.getByRole("button", { name: "Signature", exact: true }).click();
      await page.waitForSelector('.pdf-modal:has-text("Signature Pad")');
      await page.getByRole("button", { name: "Type Signature" }).click();
      await page.locator('input[placeholder*="cursive signature"]').fill("Test Signer");
      await page.getByRole("button", { name: /Insert Signature/i }).click();

      // Stamp
      await page.getByRole("button", { name: "Stamp", exact: true }).click();
      await page.getByRole("button", { name: "APPROVED" }).click();

      // Undo & Redo
      await page.getByRole("button", { name: "Undo PDF edit" }).click();
      await page.getByRole("button", { name: "Redo PDF edit" }).click();
      await shot(page, "11-pdf-editor-annotated");

      // 7. Page operations: Rotate, Duplicate, Insert Blank, Reorder, Merge, Split
      await page.locator('button[aria-label="Rotate page 1"]').click();
      await page.locator('button[aria-label="Duplicate page 1"]').click();
      await page.locator('button[aria-label="Insert blank page after 1"]').click();
      const mergeInp = page.locator('.pdf-ed-shell input[accept*="pdf"][multiple]').first();
      await mergeInp.setInputFiles(fixtures.mergePdf);
      await page.waitForFunction(() => document.querySelectorAll(".pdf-page-wrap").length === 6);

      // Split PDF test (1-2; 3-6)
      await page.getByRole("button", { name: "Split", exact: true }).click();
      await page.locator('input[aria-label="Split page ranges"]').fill("1-2; 3-6");
      const [splitDl] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Split & Download" }).click()
      ]);
      const splitBytes = fs.readFileSync(await splitDl.path());
      const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
      const splitParsed = await PDFLib.PDFDocument.load(splitBytes);
      assert(splitParsed.getPageCount() >= 2, "Split PDF must have pages");

      // 8. Export PDF (with Watermark, Page Numbers, Password) & Re-open to verify!
      await page.getByRole("button", { name: /Export \/ Tools/i }).click();
      await page.waitForSelector('.pdf-modal:has-text("PDF Utilities")');
      await page.locator('label.chk:has-text("Watermark") input').check();
      await page.locator('label.chk:has-text("Page Numbers") input').check();
      await page.locator('label.chk:has-text("Password Protect PDF") input').check();
      await page.locator('input[placeholder="Open Password"]').fill("out999");

      const [dlOut] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /Save Modified PDF/i }).click()
      ]);
      const outPath = await dlOut.path();
      const outBytes = fs.readFileSync(outPath);

      // Re-open the exported encrypted PDF into PDF Editor!
      await openPdfInp.setInputFiles(outPath);
      await page.waitForSelector('input[aria-label="PDF Password"]');
      await page.locator('input[aria-label="PDF Password"]').fill("out999");
      await page.getByRole("button", { name: "Unlock" }).click();
      await page.waitForSelector('input[aria-label="PDF Password"]', { state: "detached", timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll(".pdf-page-wrap").length === 6);
      await page.waitForTimeout(250);
      await shot(page, "12-pdf-editor-reopened-export");

      // Test PDF Editor Print button (blob iframe creation)
      await page.getByRole("button", { name: "Print", exact: true }).click();
      await page.waitForTimeout(400);

      // Check SVG icons rendered cleanly (excluding color swatch buttons)
      const blankIcons = await page.evaluate(() => {
        const bad = [];
        document.querySelectorAll("button").forEach(b => {
          if (b.offsetParent === null || b.classList.contains("swatch")) return;
          const txt = (b.innerText || "").trim();
          const hasSvg = !!b.querySelector("svg.ico");
          if (!txt && !hasSvg) bad.push(b.getAttribute("aria-label") || b.outerHTML.slice(0, 60));
        });
        return bad;
      });
      assert.strictEqual(blankIcons.length, 0, "Buttons missing visible text/SVG icon: " + JSON.stringify(blankIcons));

      // Capture 1280x800 desktop studio screenshots of PDF Editor & Aadhaar split workspace
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(150);
      await shot(page, "13-desktop-pdf-editor");
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.waitForTimeout(150);
      await shot(page, "14-desktop-aadhaar-studio");
      await page.setViewportSize({ width: 390, height: 844 });

      return { lazyMs, hitCount, exportedSize: outBytes.length };
    });

    // S7: Offline PWA Mode + Cache Isolation + Reduced Motion
    await recordTest("S7", "Offline reload, cache isolation, reduced motion & Blob GC check", async () => {
      // Seed an unrelated app cache on same origin to ensure sw.js never deletes it
      await page.evaluate(async () => {
        const c = await caches.open("unrelated-other-app-v1");
        await c.put("/unrelated.txt", new Response("keep-me"));
      });

      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(".tabs");

      // Switch to PDF Editor while completely offline!
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      await page.waitForSelector(".pdf-ed-shell", { timeout: 15000 });
      await page.getByRole("button", { name: /New Blank PDF/i }).click();
      await page.waitForSelector(".pdf-page-wrap");

      const cacheCheck = await page.evaluate(async () => {
        const keys = await caches.keys();
        return {
          hasUnrelated: keys.includes("unrelated-other-app-v1"),
          keys,
          blobs: window.__blobStats ? { created: window.__blobStats.created, revoked: window.__blobStats.revoked, live: window.__blobStats.live.size } : null
        };
      });
      assert(cacheCheck.hasUnrelated, "Unrelated origin cache must be preserved!");
      await context.setOffline(false);

      // Reduced motion check + spinner clamp
      await page.emulateMedia({ reducedMotion: "reduce" });
      const rmMetrics = await page.evaluate(() => {
        const tabBtn = document.querySelector(".tabs button");
        const busyAfter = getComputedStyle(document.createElement("div")).animationIterationCount;
        return {
          transitionDuration: getComputedStyle(tabBtn).transitionDuration,
          animationDuration: getComputedStyle(tabBtn).animationDuration,
          defaultIter: busyAfter
        };
      });
      assert(parseFloat(rmMetrics.transitionDuration) <= 0.002, "Reduced motion clamps transitionDuration");
      return { ...cacheCheck, rmMetrics };
    });

    // S9: Remaining Interactive Controls, Stress Test & Button Coverage
    await recordTest("S9", "Exhaustive control coverage (Pages & Size, Img->PDF, Pages->Images, Extract, Delete key, rapid stress)", async () => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();

      // Pages & Size controls
      await page.getByRole("tab", { name: /Pages & Size/i }).click();
      await page.getByRole("button", { name: "Increase box count" }).click();
      await page.getByRole("button", { name: "Decrease box count" }).click();
      await page.getByRole("button", { name: /\+1 Page/i }).click();
      await page.getByRole("button", { name: /Page bharo/i }).click();
      await page.getByRole("button", { name: "Asli (85.6)" }).click();
      await page.getByRole("button", { name: "Size Lock" }).click();
      await page.getByRole("button", { name: "Size Lock" }).click();
      await page.getByRole("button", { name: "Default gap" }).click();
      await page.getByRole("button", { name: /Sab cards center/i }).click();

      // Print & Check: Drag Lock + Clear Undo
      await page.getByRole("tab", { name: /Print & Check/i }).click();
      await page.getByRole("button", { name: /Drag Lock/i }).click();
      await page.getByRole("button", { name: /Drag Locked/i }).click();

      // Toast centering & rapid slot rotate / remove + undo animation stability
      const rotateBtn = page.locator('.slot.has .tools button[title="Rotate 90°"]').first();
      if (await rotateBtn.count()) {
        await rotateBtn.click({ force: true });
        await rotateBtn.click({ force: true });
      }
      const clearBtn = page.locator('.slot.has .tools button[title="Remove"]').first();
      if (await clearBtn.count()) {
        await clearBtn.click({ force: true });
        await page.waitForSelector(".toast");
        const toastCenterDiff = await page.evaluate(() => {
          const t = document.querySelector(".toast");
          if (!t) return null;
          const r = t.getBoundingClientRect();
          return Math.abs((r.left + r.width / 2) - window.innerWidth / 2);
        });
        assert(toastCenterDiff !== null && toastCenterDiff <= 4, "Toast must remain horizontally centered during entrance: diff=" + toastCenterDiff);
        await page.locator(".toast button").click(); // undo restore immediately
      }

      // Rapid tab + mode + undo/redo stress test
      for (let k = 0; k < 5; k++) {
        await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
        await page.getByRole("tab", { name: /Normal print/i }).click();
        await page.getByRole("tab", { name: /ID Cards/i }).click();
        await page.getByRole("tab", { name: /PDF Editor/i }).click();
      }

      // PDF Editor: Img->PDF, Extract, Pages->Images, Delete key on selected annotation
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      const imgPdfInp = page.locator('.pdf-ed-shell input[accept="image/*"][multiple]').first();
      await imgPdfInp.setInputFiles([fixtures.frontPng, fixtures.photoWebp]);
      await page.waitForFunction(() => document.querySelectorAll(".pdf-page-wrap").length >= 2);

      // Draw Circle & Arrow, then delete via Delete key
      await page.getByRole("button", { name: "Circle", exact: true }).click();
      const circleLayer = page.locator(".pdf-annot-layer").first();
      await circleLayer.scrollIntoViewIfNeeded();
      const box = await circleLayer.boundingBox();
      await page.mouse.move(box.x + 50, box.y + 50);
      await page.mouse.down();
      await page.mouse.move(box.x + 130, box.y + 110, { steps: 4 });
      await page.mouse.up();
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await page.locator(".pdf-annot-box").first().click();
      await page.keyboard.press("Delete");
      assert.strictEqual(await page.locator(".pdf-annot-box").count(), 0, "Selected annotation removed via Delete key");

      // Select page 1 checkbox & Extract
      await page.locator('.pdf-thumb-item input[type="checkbox"]').first().check();
      const [extDl] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /Extract \(1\)/i }).click()
      ]);
      const extBytes = fs.readFileSync(await extDl.path());
      const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
      const extDoc = await PDFLib.PDFDocument.load(extBytes);
      assert.strictEqual(extDoc.getPageCount(), 1, "Extracted PDF has 1 page");

      // Pages -> Images (PNG)
      await page.getByRole("button", { name: /Export \/ Tools/i }).click();
      await page.locator('.pdf-modal select').last().selectOption("100");
      const [imgDl] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /Export Images/i }).click()
      ]);
      const imgBuf = fs.readFileSync(await imgDl.path());
      assert(imgBuf.length > 500, "Exported page image non-empty");
      await page.keyboard.press("Escape");
      await page.waitForSelector(".pdf-modal", { state: "detached" });

      // Count total interactive controls across the DOM
      const counts = await page.evaluate(() => ({
        buttons: document.querySelectorAll("button").length,
        inputs: document.querySelectorAll("input, select, textarea").length
      }));
      return { ...counts, extractedSize: extBytes.length, pageImgSize: imgBuf.length };
    });

    // S11: Global Motion System, CDP Profiling & Interruption Safety
    await recordTest("S11", "Animation QA + CDP layout/paint profiling (tabs, zoom, undo, modals & reduced motion)", async () => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const cdp = await context.newCDPSession(page);
      await cdp.send("Performance.enable");
      const getPerfMap = async () => {
        const { metrics } = await cdp.send("Performance.getMetrics");
        return Object.fromEntries(metrics.map(m => [m.name, m.value]));
      };
      const m0 = await getPerfMap();

      // Phase A00: Pure Modal & Panel Animation Settling (measures pure compositor transition pacing)
      await page.evaluate(() => {
        window.__pureSamples = [];
        window.__pureRun = true;
        let prev = performance.now();
        const step = now => {
          window.__pureSamples.push(now - prev);
          prev = now;
          if (window.__pureRun) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      await page.getByRole("button", { name: /Export \/ Tools/i }).click();
      await page.waitForSelector(".pdf-modal");
      await page.waitForTimeout(260);
      await page.keyboard.press("Escape");
      await page.waitForSelector(".pdf-modal", { state: "detached", timeout: 3000 });
      await page.waitForTimeout(180);
      const pureAnimStats = await page.evaluate(() => {
        window.__pureRun = false;
        const s = (window.__pureSamples || []).slice(1);
        const sorted = s.slice().sort((a, b) => a - b);
        const sum = s.reduce((a, b) => a + b, 0);
        const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
        const max = sorted.length ? sorted[sorted.length - 1] : 0;
        return {
          frames: s.length,
          avgMs: +(sum / Math.max(1, s.length)).toFixed(2),
          p95Ms: +p95.toFixed(2),
          maxMs: +max.toFixed(2)
        };
      });

      // Phase A0: Normal Interactive Pacing (natural click -> 280ms animation settle across tabs & pills)
      await page.evaluate(() => {
        window.__normSamples = [];
        window.__normRun = true;
        let prev = performance.now();
        const step = now => {
          window.__normSamples.push(now - prev);
          prev = now;
          if (window.__normRun) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      await page.getByRole("tab", { name: /Home/i }).click();
      await page.waitForTimeout(280);
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.waitForTimeout(280);
      await page.getByRole("tab", { name: /Pages & Size/i }).click();
      await page.waitForTimeout(220);
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      await page.waitForTimeout(280);
      const normalFrameStats = await page.evaluate(() => {
        window.__normRun = false;
        const s = (window.__normSamples || []).slice(1);
        const sorted = s.slice().sort((a, b) => a - b);
        const sum = s.reduce((a, b) => a + b, 0);
        const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
        const max = sorted.length ? sorted[sorted.length - 1] : 0;
        return {
          frames: s.length,
          avgMs: +(sum / Math.max(1, s.length)).toFixed(2),
          p95Ms: +p95.toFixed(2),
          maxMs: +max.toFixed(2)
        };
      });

      // Phase A: Stress Burst UI Transition & Animation rAF Pacing (tabs, zoom, undo/redo, bottom sheet modal)
      await page.evaluate(() => {
        window.__animSamples = [];
        window.__animRunning = true;
        window.__longTasks = 0;
        if (typeof PerformanceObserver === "function") {
          try {
            const po = new PerformanceObserver(list => { window.__longTasks += list.getEntries().length; });
            po.observe({ entryTypes: ["longtask"] });
            window.__animPO = po;
          } catch (e) {}
        }
        let prev = performance.now();
        function step(now) {
          window.__animSamples.push(now - prev);
          prev = now;
          if (window.__animRunning) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
      });

      // 1. Rapid tab & sub-mode switches across workspaces
      for (let i = 0; i < 4; i++) {
        await page.getByRole("tab", { name: /Home/i }).click();
        await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
        await page.getByRole("tab", { name: /Normal print/i }).click();
        await page.getByRole("tab", { name: /ID Cards/i }).click();
        await page.getByRole("tab", { name: /PDF Editor/i }).click();
      }

      // 2. Rapid Zoom & Undo/Redo in PDF Editor
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.getByRole("button", { name: "Zoom out" }).click();
      await page.getByRole("button", { name: "Fit Page" }).click();
      await page.getByRole("button", { name: "Fit Width" }).click();
      await page.getByRole("button", { name: "Undo PDF edit" }).click();
      await page.getByRole("button", { name: "Redo PDF edit" }).click();

      // 3. Mobile bottom sheet modal animation open & close (Export / Tools) + screenshot
      await page.getByRole("button", { name: /Export \/ Tools/i }).click();
      await page.waitForSelector(".pdf-modal");
      await page.waitForTimeout(280);
      const sheetBox = await page.evaluate(() => {
        const r = document.querySelector(".pdf-modal").getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, vh: window.innerHeight };
      });
      assert(sheetBox.top >= 0 && sheetBox.bottom <= sheetBox.vh + 1, "Mobile bottom sheet clipped outside viewport: " + JSON.stringify(sheetBox));
      await shot(page, "16-mobile-pdf-sheet");
      await page.keyboard.press("Escape");
      await page.waitForSelector(".pdf-modal", { state: "detached", timeout: 3000 });
      await page.getByRole("button", { name: "Split", exact: true }).click();
      await page.waitForSelector(".pdf-modal");
      await page.locator('.pdf-modal-back button:has-text("Cancel")').click();
      await page.waitForSelector(".pdf-modal", { state: "detached", timeout: 3000 });

      const uiFrameStats = await page.evaluate(() => {
        window.__animRunning = false;
        if (window.__animPO) { try { window.__animPO.disconnect(); } catch (e) {} }
        const s = (window.__animSamples || []).slice(1);
        const sorted = s.slice().sort((a, b) => a - b);
        const sum = s.reduce((a, b) => a + b, 0);
        const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
        const max = sorted.length ? sorted[sorted.length - 1] : 0;
        const over50 = s.filter(x => x > 50).length;
        return {
          frames: s.length,
          avgMs: +(sum / Math.max(1, s.length)).toFixed(2),
          p95Ms: +p95.toFixed(2),
          maxMs: +max.toFixed(2),
          framesOver50ms: over50,
          longTasks: window.__longTasks || 0
        };
      });

      const m1 = await getPerfMap();
      const cdpDeltas = {
        layoutCount: Math.round((m1.LayoutCount || 0) - (m0.LayoutCount || 0)),
        recalcStyleCount: Math.round((m1.RecalcStyleCount || 0) - (m0.RecalcStyleCount || 0)),
        layoutDurationMs: +(((m1.LayoutDuration || 0) - (m0.LayoutDuration || 0)) * 1000).toFixed(2),
        scriptDurationMs: +(((m1.ScriptDuration || 0) - (m0.ScriptDuration || 0)) * 1000).toFixed(2)
      };
      await cdp.detach().catch(() => {});

      // Phase B: Repeated Editor modal open/rotate/exit + orientation flip stress (never stuck in .ed.out)
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      const firstEditBtn = page.locator('.slot.has .tools button[title="Crop / 4 Kone"]').first();
      if (await firstEditBtn.count()) {
        for (let m = 0; m < 3; m++) {
          await firstEditBtn.click({ force: true });
          await page.waitForSelector(".ed", { timeout: 5000 });
          await page.getByRole("button", { name: /Rotate right 90 degrees/i }).click();
          if (m === 0) await page.keyboard.press("Escape");
          else if (m === 1) await page.getByRole("button", { name: "Cancel" }).click();
          else {
            await page.setViewportSize({ width: 844, height: 390 });
            await page.getByRole("button", { name: "Cancel" }).click();
          }
          await page.waitForSelector(".ed", { state: "detached", timeout: 3000 });
        }
      }

      await page.setViewportSize({ width: 390, height: 844 });
      const overflowCheck = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        stuckEd: document.querySelectorAll(".ed, .pdf-modal").length
      }));
      assert(overflowCheck.scrollW <= overflowCheck.clientW + 1, "Horizontal overflow after transitions: " + JSON.stringify(overflowCheck));
      assert.strictEqual(overflowCheck.stuckEd, 0, "No stuck overlays after rapid closes");

      // Phase C: Reduced-motion verification
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedMetrics = await page.evaluate(() => {
        const htmlStyle = getComputedStyle(document.documentElement);
        const btnStyle = getComputedStyle(document.querySelector(".tabs button[role='tab']"));
        return {
          scrollBehavior: htmlStyle.scrollBehavior,
          btnTransition: btnStyle.transitionDuration,
          btnAnim: btnStyle.animationDuration,
          btnIter: btnStyle.animationIterationCount
        };
      });
      assert.strictEqual(reducedMetrics.scrollBehavior, "auto", "Reduced motion disables smooth scrolling");
      assert(parseFloat(reducedMetrics.btnTransition) <= 0.002, "Reduced motion clamps transitionDuration");
      await page.emulateMedia({ reducedMotion: "no-preference" });

      return { pureAnimStats, normalFrameStats, frameStats: uiFrameStats, cdpDeltas, overflowCheck, reducedMetrics };
    });

    // S12: Mobile Android Chrome Emulation (360px, 390px, 412px, hasTouch, Frame Pacing & Touch Editor)
    await recordTest("S12", "Mobile touch emulation (360, 390, 412px): touch pacing, overflow & editor latency", async () => {
      const mobileResults = [];
      for (const width of [360, 390, 412]) {
        const height = width === 360 ? 800 : width === 390 ? 844 : 915;
        const mCtx = await browser.newContext({
          viewport: { width, height },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 2
        });
        const mPage = await mCtx.newPage();
        await mPage.goto(url, { waitUntil: "domcontentloaded" });
        await mPage.waitForSelector(".dash-shell");
        await mPage.getByRole("tab", { name: /Aadhaar cards/i }).tap();
        const tImport0 = Date.now();
        await mPage.locator('.pane:not(.pane-off) input[type="file"][multiple]').first().setInputFiles([fixtures.frontPng]);
        await mPage.waitForFunction(() => document.querySelectorAll(".slot.has").length >= 1);
        const importMs = Date.now() - tImport0;

        // Measure touch frame pacing across section switches & Editor open/rotate/close
        await mPage.evaluate(() => {
          window.__mFrames = [];
          window.__mRun = true;
          let prev = performance.now();
          const tick = now => {
            window.__mFrames.push(now - prev);
            prev = now;
            if (window.__mRun) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });

        await mPage.getByRole("tab", { name: /Pages & Size/i }).tap();
        await mPage.getByRole("tab", { name: /Print & Check/i }).tap();

        const tEd0 = Date.now();
        await mPage.locator('.slot.has .tools button[title="Crop / 4 Kone"]').first().click({ force: true });
        await mPage.waitForSelector(".ed .edc");
        const edOpenMs = Date.now() - tEd0;
        await mPage.getByRole("button", { name: /Rotate right 90 degrees/i }).tap();
        await mPage.getByRole("button", { name: "Cancel" }).tap();
        await mPage.waitForSelector(".ed", { state: "detached" });

        const metrics = await mPage.evaluate(() => {
          window.__mRun = false;
          const s = (window.__mFrames || []).slice(1);
          const sorted = s.slice().sort((a, b) => a - b);
          const avg = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
          const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
          const max = sorted.length ? sorted[sorted.length - 1] : 0;
          return {
            scrollW: document.documentElement.scrollWidth,
            clientW: document.documentElement.clientWidth,
            frames: s.length,
            avgMs: +avg.toFixed(2),
            p95Ms: +p95.toFixed(2),
            maxMs: +max.toFixed(2)
          };
        });
        assert(metrics.scrollW <= metrics.clientW + 1, `Mobile ${width}px overflow: ${JSON.stringify(metrics)}`);
        if (width === 360 || width === 412) {
          await mPage.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
          await mPage.screenshot({ path: path.join(SHOT_DIR, PHASE, width === 360 ? "17-mobile-360-touch.png" : "18-mobile-412-touch.png") });
        }
        mobileResults.push({ width, height, importMs, edOpenMs, ...metrics });
        await mCtx.close();
      }
      return { mobileResults };
    });

    // S13: Advanced Aadhaar Presets & Photo Print Studio (Passport preset, DPI badge, Tone & Fill Page)
    await recordTest("S13", "Studio Upgrades: Aadhaar 8-Up/Batch & Photo Print Passport/Tone/DPI", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      const layoutTab = page.getByRole("tab", { name: /Pages & Size/i });
      if ((await layoutTab.getAttribute("aria-selected")) !== "true") {
        await layoutTab.click();
      }
      await page.locator(".pane:not(.pane-off) .preset-btn", { hasText: "8 Cards" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".slot").length === 8);

      // Verify Editor Split Compare & Face Box toggle on existing card
      const editBtn = page.locator('.slot.has .tools button[title="Crop / 4 Kone"]').first();
      if (await editBtn.count()) {
        await editBtn.click();
        await page.waitForSelector(".ed .edc");
        await page.getByRole("button", { name: /Face Box/i }).click();
        await page.getByRole("button", { name: /Split Compare/i }).click();
        await page.getByRole("button", { name: "Cancel" }).click();
        await page.waitForSelector(".ed", { state: "detached" });
      }

      // Photo Print Studio presets, DPI badge & Fill Page inside Aadhaar Studio
      await page.getByRole("tab", { name: /Normal print/i }).click();
      if ((await page.locator(".pane:not(.pane-off) .thumbs .thumb").count()) === 0) {
        await page.getByLabel("Select Normal print photos").setInputFiles([fixtures.frontPng]);
        await page.waitForSelector(".pane:not(.pane-off) .thumbs .thumb");
      }
      const npLayoutTab = page.getByRole("tab", { name: /Layout & Size/i });
      if ((await npLayoutTab.getAttribute("aria-selected")) !== "true") {
        await npLayoutTab.click();
      }
      await page.locator(".pane:not(.pane-off) .preset-btn", { hasText: "Passport" }).click();
      const dpiBadge = await page.locator(".pane:not(.pane-off) .studio-badge").first().textContent();
      assert(dpiBadge && dpiBadge.includes("DPI"), "Photo studio displays DPI badge: " + dpiBadge);
      await page.getByRole("button", { name: /Fill Page/i }).click();
      const dlPromise = page.waitForEvent("download");
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /PDF Save/i }).click();
      const dl = await dlPromise;
      const dlPath = await dl.path();
      assert(fs.statSync(dlPath).size > 2000, "Passport sheet PDF exported");
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "19-photo-studio-passport.png") });
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      return { slots: 8, dpiBadge };
    });

    // S14: PDF Editor Pro Utilities (Metadata Inspector, Insert PDF after pg 1, Batch Modal)
    await recordTest("S14", "PDF Editor Pro: Metadata Inspector & Batch PDF Modal", async () => {
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      await page.waitForSelector(".pdf-ed-shell");
      await page.getByRole("button", { name: /^Info$/i }).click();
      await page.waitForSelector(".pdf-modal");
      const metaText = await page.locator(".pdf-modal").textContent();
      assert(metaText.includes("Page Count") && metaText.includes("Active Page Size"), "Metadata modal renders details");
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "20-pdf-metadata-modal.png") });
      await page.locator(".pdf-modal").getByRole("button", { name: "Close" }).click();
      await page.waitForSelector(".pdf-modal", { state: "detached" });

      await page.getByRole("button", { name: /Batch PDFs/i }).click();
      await page.waitForSelector(".pdf-modal");
      const batchHeading = await page.locator(".pdf-modal h3").textContent();
      assert(batchHeading.includes("Batch PDF Processing"), "Batch PDF modal opened");
      await page.locator(".pdf-modal").getByRole("button", { name: "Close" }).click();
      await page.waitForSelector(".pdf-modal", { state: "detached" });
      return { metaOk: true, batchModalOk: true };
    });

    // S15: Document Scanner & OCR, Print Manager Calibration Wizard, Projects Studio & Privacy PIN Lock
    await recordTest("S15", "Lazy Studio Modules: Scanner/OCR, Print Manager, Projects & PIN App Lock", async () => {
      // 1. Scanner & Offline OCR (lazy-loaded on click)
      await page.getByRole("tab", { name: /^Scanner$/i }).click();
      await page.waitForFunction(() => !!(window.AdahScanner && window.AdahScanner.ScannerStudio));
      await page.waitForSelector(".pane:not(.pane-off) .studio-shell");
      await page.locator('.pane:not(.pane-off) input[type="file"][multiple]').first().setInputFiles([fixtures.frontPng]);
      await page.waitForSelector(".pane:not(.pane-off) .scan-page-card");
      await page.getByRole("button", { name: /B&W High-Contrast/i }).click();
      const ta = page.locator('.pane:not(.pane-off) textarea').first();
      await ta.fill("Offline Verification Sample Document Row 1");
      await page.getByRole("button", { name: /Run Offline OCR/i }).click();
      const dlScan = page.waitForEvent("download");
      await page.getByRole("button", { name: /Save Searchable PDF/i }).click();
      const scanPdf = await dlScan;
      assert(fs.statSync(await scanPdf.path()).size > 1500, "Searchable scan PDF exported");
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "21-scanner-ocr-studio.png") });

      // 2. Print Manager & 100mm Calibration Wizard
      await page.getByRole("tab", { name: /Print Mgr/i }).click();
      await page.waitForFunction(() => !!(window.AdahPrintMgr && window.AdahPrintMgr.PrintManagerStudio));
      await page.waitForSelector(".pane:not(.pane-off) .studio-shell");
      await page.getByRole("button", { name: /Start Calibration Wizard/i }).click();
      const calInp = page.getByLabel(/Measured 100mm length/i);
      await calInp.fill("102");
      await page.getByRole("button", { name: /Apply Calibration/i }).click();
      const printScaleVal = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--print-scale").trim());
      assert(Math.abs(parseFloat(printScaleVal) - 100 / 102) < 0.01, "Calibration wizard updates --print-scale: " + printScaleVal);
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "22-print-manager.png") });

      // 3. Projects Studio (IndexedDB Save)
      await page.getByRole("tab", { name: /^Projects$/i }).click();
      await page.waitForFunction(() => !!(window.AdahProjects && window.AdahProjects.ProjectsStudio));
      await page.waitForSelector(".pane:not(.pane-off) .studio-shell");
      await page.locator('.pane:not(.pane-off) input[type="text"]').first().fill("Shop Preset Alpha");
      await page.getByRole("button", { name: /Save Project Preset/i }).click();
      await page.waitForSelector(".pane:not(.pane-off) .project-card");
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "23-projects-studio.png") });

      // 4. Privacy Modal & Local PIN App Lock lifecycle
      await page.locator(".privacy-pill").click();
      await page.waitForSelector(".pdf-modal");
      await page.locator(".pdf-modal input[type='password']").fill("4321");
      await page.getByRole("button", { name: /Enable Lock/i }).click();
      await page.locator(".pdf-modal").getByRole("button", { name: "Close" }).click();
      await page.waitForSelector(".pdf-modal", { state: "detached" });

      await page.getByRole("button", { name: /Lock studio with PIN/i }).click();
      await page.waitForSelector(".lock-screen");
      await page.locator(".lock-screen input[type='password']").fill("0000");
      await page.getByRole("button", { name: /Unlock Studio/i }).click();
      await page.waitForSelector(".lock-screen .alert-bar");
      await page.locator(".lock-screen input[type='password']").fill("4321");
      await page.getByRole("button", { name: /Unlock Studio/i }).click();
      await page.waitForSelector(".lock-screen", { state: "detached" });

      // Disable PIN lock cleanly after verification
      await page.locator(".privacy-pill").click();
      await page.waitForSelector(".pdf-modal");
      await page.getByRole("button", { name: /Disable Lock/i }).click();
      await page.locator(".pdf-modal").getByRole("button", { name: "Close" }).click();
      await page.waitForSelector(".pdf-modal", { state: "detached" });
      await page.getByRole("tab", { name: /^Home$/i }).click();
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "24-home-studio-upgraded.png") });

      return { scannerOk: true, printScaleVal, projectsOk: true, pinLockOk: true };
    });

    // S16: Extended Studio Hub (QR & Barcodes, Templates, Batch/Quality, Doc Library, Sign/Watermark, Backup), Print Queue/Cost & Hindi/English i18n
    await recordTest("S16", "Extended Studio Hub, Print Queue, Cost Calculator & Hindi/English i18n", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      // Verify Hindi toggle -> UI switches cleanly -> switch back to English
      await page.getByRole("button", { name: /Toggle English Hindi language/i }).click();
      const hiHero = await page.locator(".dash-hero h1").textContent();
      assert(hiHero && hiHero.includes("आधार"), "Hindi translation applied: " + hiHero);
      await page.getByRole("button", { name: /Toggle English Hindi language/i }).click();

      // Print Manager Queue & Cost Calculator
      await page.getByRole("tab", { name: /Print Mgr/i }).click();
      await page.getByRole("button", { name: /Queue Active Job/i }).click();
      await page.waitForSelector(".pane:not(.pane-off) .batch-row");

      // Open Studio Hub (lazy-loaded)
      await page.getByRole("tab", { name: /Studio Hub/i }).click();
      await page.waitForFunction(() => !!(window.AdahStudioHub && window.AdahStudioHub.StudioHubApp));
      await page.waitForFunction(() => !!(window.AdahCodes && window.AdahCodes.QrBarcodeStudio));
      await page.getByRole("button", { name: "Barcode Generator" }).click();
      await page.getByLabel("Barcode data").fill("590123412345");
      const dlSvg = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export SVG" }).click();
      const svgFile = await dlSvg;
      assert(fs.statSync(await svgFile.path()).size > 200, "Barcode SVG exported cleanly");
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "25-studio-hub-qr-barcode.png") });

      await page.getByRole("tab", { name: /Templates & ID Designer/i }).click();
      await page.waitForFunction(() => !!(window.AdahTemplates && window.AdahTemplates.TemplateDesignerStudio));
      await page.getByRole("button", { name: "+ Text" }).click();
      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "26-studio-hub-templates.png") });

      await page.getByRole("tab", { name: /Smart Batch & Quality Lab/i }).click();
      await page.waitForFunction(() => !!(window.AdahBatchLab && window.AdahBatchLab.BatchAndQualityStudio));
      await page.getByRole("button", { name: "Image Quality & CV Lab" }).click();
      await page.locator('.pane:not(.pane-off) input[type="file"]').last().setInputFiles([fixtures.frontPng]);
      await page.waitForSelector(".pane:not(.pane-off) .kv-table");

      await page.getByRole("tab", { name: /Backup & Restore/i }).click();
      const dlBk = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export Backup JSON" }).click();
      const bkFile = await dlBk;
      const bkJson = JSON.parse(fs.readFileSync(await bkFile.path(), "utf8"));
      assert.strictEqual(bkJson.app, "AdhaarStudioBackupV2");
      assert.strictEqual(bkJson.excludesSensitiveIdentityImages, true);

      return { hiHero, barcodeSvgOk: true, templateOk: true, qualityLabOk: true, backupShaOk: !!bkJson.sha256 };
    });

    // S17: Second Pass Print / Text-Only Reprint (dimmed preview guide, hidden cards on print, shift nudge, text-only PDF)
    await recordTest("S17", "Second Pass Print / Text-Only Reprint workflow", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      const printTab = page.getByRole("tab", { name: /Print & Check/i });
      if ((await printTab.getAttribute("aria-selected")) !== "true") await printTab.click();

      // Ensure at least one card and one text overlay exist
      if ((await page.locator(".slot.has").count()) === 0) {
        await page.getByLabel("Select Aadhaar card photos").setInputFiles([fixtures.frontPng]);
        await page.waitForSelector(".slot.has");
      }
      await page.getByRole("tab", { name: /Text & Stamps/i }).click();
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("SECOND PASS SHOP STAMP · दूसरा पास");
      await page.getByRole("tab", { name: /Print & Check/i }).click();

      // Enable Text-Only Reprint (2nd Pass) on Aadhaar
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Text-Only Reprint \(2nd Pass\)/i }).click();
      await page.waitForSelector(".sheet.pass-text-only");

      // Shift X by +1.0 mm (2 clicks x 0.5mm)
      const shiftRightBtn = page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Shift text pass right 0\.5mm/i });
      await shiftRightBtn.click();
      await shiftRightBtn.click();

      const txlTransform = await page.locator(".sheet.pass-text-only .txl").first().evaluate(el => el.style.transform);
      assert(txlTransform.includes("1mm"), "Text layer shifted by +1mm on screen preview: " + txlTransform);

      // Verify print media hides card slots & keeps text visible
      await page.emulateMedia({ media: "print" });
      const printStyles = await page.evaluate(() => {
        const slot = document.querySelector(".sheet.pass-text-only .slot");
        const tx = document.querySelector(".sheet.pass-text-only .tx");
        return {
          slotVis: slot ? getComputedStyle(slot).visibility : null,
          txVis: tx ? getComputedStyle(tx).visibility : null
        };
      });
      await page.emulateMedia({ media: "screen" });
      assert.strictEqual(printStyles.slotVis, "hidden", "Slots must be hidden under print media in text-only mode");
      assert.strictEqual(printStyles.txVis, "visible", "Text box must remain visible under print media");

      await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "27-second-pass-text-only.png") });

      const dlPromise = page.waitForEvent("download");
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /PDF Save/i }).click();
      const dl = await dlPromise;
      const suggested = dl.suggestedFilename();
      assert(suggested.includes("-text-only.pdf"), "Filename indicates text-only pass: " + suggested);
      const pdfBytes = fs.readFileSync(await dl.path());
      const PDFLib = require(path.join(ROOT, "js/vendor/pdf-lib.min.js"));
      const docCheck = await PDFLib.PDFDocument.load(pdfBytes);
      assert(docCheck.getPageCount() >= 1, "Aadhaar text-only pass PDF valid");

      // Verify Normal Print sub-mode is INDEPENDENTLY still in Pass 1 while ID Cards mode is in Text-Only mode
      await page.getByRole("tab", { name: /Normal print/i }).click();
      if ((await page.locator(".ncell").count()) === 0) {
        await page.getByLabel("Select Normal print photos").setInputFiles([fixtures.frontPng]);
        await page.waitForSelector(".ncell");
      }
      const normalWasIndependent = await page.evaluate(() => !document.querySelector(".npage.pass-text-only"));
      assert(normalWasIndependent, "Normal Print pass mode must stay independent from Aadhaar");

      // Now enable Text-Only Reprint in Normal Print independently & verify With Boxes / Without Box are REMOVED from Normal Print
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Text-Only Reprint \(2nd Pass\)/i }).click();
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /\+ Add Text/i }).click();
      await page.locator(".pane:not(.pane-off)").getByLabel("Text content").fill("NORMAL PASS 2 TEXT");
      await page.waitForSelector(".npage.pass-text-only");
      const npWithBoxesCount = await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /With Boxes/i }).count();
      const npWithoutBoxCount = await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Without Box/i }).count();
      assert.strictEqual(npWithBoxesCount, 0, "Normal Print 2nd Pass must NOT display With Boxes button");
      assert.strictEqual(npWithoutBoxCount, 0, "Normal Print 2nd Pass must NOT display Without Box button");
      await page.emulateMedia({ media: "print" });
      const npPrintVis = await page.evaluate(() => {
        const cell = document.querySelector(".npage.pass-text-only .ncell");
        const tx = document.querySelector(".npage.pass-text-only .tx");
        return { cellVis: cell ? getComputedStyle(cell).visibility : null, txVis: tx ? getComputedStyle(tx).visibility : null };
      });
      await page.emulateMedia({ media: "screen" });
      assert.strictEqual(npPrintVis.cellVis, "hidden", "Normal photo cells hidden under print media in text-only mode");
      assert.strictEqual(npPrintVis.txVis, "visible", "Normal text overlay stays visible under print media");

      const dlNpPromise = page.waitForEvent("download");
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /PDF Save/i }).click();
      const dlNp = await dlNpPromise;
      assert(dlNp.suggestedFilename().includes("-text-only.pdf"), "Normal text-only PDF filename valid");

      // Also verify Aadhaar 2nd Pass with 0 uploaded photos: 4 Boxes (With Boxes) AND Without Box
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /^Reset$/i }).click();
      await page.waitForFunction(() => document.querySelectorAll(".slot.has").length === 0);
      const printTabA = page.getByRole("tab", { name: /Print & Check/i });
      if ((await printTabA.getAttribute("aria-selected")) !== "true") await printTabA.click();
      await page.getByRole("button", { name: "4 Boxes" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".sheet.pass-text-only.pass-with-boxes .slot.empty.pass-guide-box").length === 4);
      const blankOnboardHidden = await page.evaluate(() => !document.querySelector(".pane:not(.pane-off) .onboard"));
      assert(blankOnboardHidden, "Onboarding banner hidden in 2nd Pass even with 0 photos");
      await page.getByRole("button", { name: "+ Box 3" }).click();
      await page.getByLabel("Text content").fill("BOX 3 SECOND PASS");
      const box3Vis = await page.evaluate(() => {
        const slots = document.querySelectorAll(".sheet.pass-text-only.pass-with-boxes .slot");
        return { count: slots.length, vis: slots[2] ? getComputedStyle(slots[2]).visibility : null };
      });
      assert.strictEqual(box3Vis.count, 4, "4 guide boxes shown in 2nd pass With Boxes mode");
      assert.strictEqual(box3Vis.vis, "visible", "Guide boxes visible on screen in With Boxes mode");

      if ((await printTabA.getAttribute("aria-selected")) !== "true") await printTabA.click();
      await page.getByRole("button", { name: "Without Box" }).click();
      await page.waitForSelector(".sheet.pass-text-only.pass-no-boxes");
      const withoutBoxScreen = await page.evaluate(() => {
        const s = document.querySelector(".sheet.pass-text-only.pass-no-boxes .slot");
        const tx = document.querySelector(".sheet.pass-text-only.pass-no-boxes .tx");
        return { slotVis: s ? getComputedStyle(s).visibility : null, txVis: tx ? getComputedStyle(tx).visibility : null };
      });
      assert.strictEqual(withoutBoxScreen.slotVis, "hidden", "Card boxes hidden on screen in Without Box mode");
      assert.strictEqual(withoutBoxScreen.txVis, "visible", "Text remains visible on screen in Without Box mode");
      const dlNoBoxProm = page.waitForEvent("download");
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /PDF Save/i }).click();
      const dlNoBox = await dlNoBoxProm;
      assert(dlNoBox.suggestedFilename().includes("-text-only.pdf"), "Without-box 2nd pass PDF exported with 0 photos");
      await page.getByRole("button", { name: /With Boxes/i }).click();

      // Switch back cleanly to Pass 1 in both sub-modes
      const printTabN = page.getByRole("tab", { name: /Print & Check/i });
      if ((await printTabN.getAttribute("aria-selected")) !== "true") await printTabN.click();
      await page.getByRole("tab", { name: /Normal print/i }).click();
      if ((await printTabN.getAttribute("aria-selected")) !== "true") await printTabN.click();
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Full Print \(Pass 1\)/i }).click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      if ((await printTabN.getAttribute("aria-selected")) !== "true") await printTabN.click();
      await page.locator(".pane:not(.pane-off)").getByRole("button", { name: /Full Print \(Pass 1\)/i }).click();
      await page.waitForFunction(() => !document.querySelector(".pass-text-only"));
      return { suggested, txlTransform, printStyles, npPrintVis, box3Vis, withoutBoxScreen, textOnlyPdfSize: pdfBytes.length };
    });

    // S18: One-Finger Selection, Drag, Two-Finger Pinch Resize & Aadhaar Editing Tool Parity in Normal Print
    await recordTest("S18", "Mobile touch selection, 2-finger pinch resize (photo & text) & Normal Print editing tool parity", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /Normal print/i }).click();

      // Clear any previous items so we start cleanly with 4 boxes on page 1
      const resetBtn = page.locator(".pane:not(.pane-off)").getByRole("button", { name: /^Reset$/i });
      if (await resetBtn.isEnabled()) await resetBtn.click();

      await page.getByRole("tab", { name: /Layout & Size/i }).click();
      await page.getByRole("button", { name: "4 per page" }).click();

      await page.getByLabel("Select Normal print photos").setInputFiles([
        fixtures.frontPng, fixtures.backPng, fixtures.frontPng, fixtures.backPng
      ]);
      await page.waitForFunction(() => document.querySelectorAll(".ncell").length === 4, { timeout: 15000 });

      // Ensure Scroll / Canvas ready and add 2 text boxes on Normal Print
      await page.getByRole("tab", { name: /Text & Stamps/i }).click();
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("TOP LABEL PINCH");
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("SECOND TEXT STAY SAME");

      // Helper to dispatch synthetic 1-finger tap, 1-finger drag, and 2-finger pinch inside Chromium
      const touchHelpersOk = await page.evaluate(() => {
        window.__testTouchTap = sel => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const t = new Touch({ identifier: 1, target: el, clientX: cx, clientY: cy, pageX: cx, pageY: cy });
          el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
          el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t] }));
          return true;
        };
        window.__testTouchDrag = (sel, dxPx, dyPx) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
          const t0 = new Touch({ identifier: 1, target: el, clientX: x0, clientY: y0, pageX: x0, pageY: y0 });
          const t1 = new Touch({ identifier: 1, target: el, clientX: x0 + dxPx, clientY: y0 + dyPx, pageX: x0 + dxPx, pageY: y0 + dyPx });
          el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [t0], targetTouches: [t0], changedTouches: [t0] }));
          el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [t1], targetTouches: [t1], changedTouches: [t1] }));
          el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t1] }));
          return true;
        };
        window.__testPinch = (sel, ratio) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const half0 = 24, half1 = half0 * ratio;
          const s0 = new Touch({ identifier: 10, target: el, clientX: cx - half0, clientY: cy, pageX: cx - half0, pageY: cy });
          const s1 = new Touch({ identifier: 11, target: el, clientX: cx + half0, clientY: cy, pageX: cx + half0, pageY: cy });
          const m0 = new Touch({ identifier: 10, target: el, clientX: cx - half1, clientY: cy, pageX: cx - half1, pageY: cy });
          const m1 = new Touch({ identifier: 11, target: el, clientX: cx + half1, clientY: cy, pageX: cx + half1, pageY: cy });
          el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [s0, s1], targetTouches: [s0, s1], changedTouches: [s1] }));
          el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [m0, m1], targetTouches: [m0, m1], changedTouches: [m0, m1] }));
          el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [m0, m1] }));
          return true;
        };
        window.__getNpRects = () => {
          const pg = document.querySelector(".npage")?.getBoundingClientRect() || { left: 0, top: 0 };
          return Array.from(document.querySelectorAll(".ncell .ncell-box")).map(el => {
            const r = el.getBoundingClientRect();
            return { x: +(r.left - pg.left).toFixed(2), y: +(r.top - pg.top).toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
          });
        };
        return true;
      });
      assert(touchHelpersOk);

      const rects0 = await page.evaluate(() => window.__getNpRects());
      assert.strictEqual(rects0.length, 4, "4 Normal print boxes rendered");

      // 1. One-finger tap selects ONLY Box #2
      await page.evaluate(() => window.__testTouchTap('.ncell[data-ni="1"] .ncell-box'));
      const selAfterTap1 = await page.evaluate(() => ({
        npSelCount: document.querySelectorAll(".ncell.sel").length,
        npSelNi: document.querySelector(".ncell.sel")?.getAttribute("data-ni"),
        txSelCount: document.querySelectorAll(".tx.sel").length
      }));
      assert.strictEqual(selAfterTap1.npSelCount, 1, "Only 1 photo box selected");
      assert.strictEqual(selAfterTap1.npSelNi, "1", "Box #2 selected exclusively");
      assert.strictEqual(selAfterTap1.txSelCount, 0, "Text box selection cleared when photo box selected");

      // 2. One-finger drag shifts ONLY Box #2
      await page.evaluate(() => window.__testTouchDrag('.ncell[data-ni="1"] .ncell-box', 18, 12));
      const rectsAfterDrag = await page.evaluate(() => window.__getNpRects());
      assert(Math.abs(rectsAfterDrag[1].x - rects0[1].x) > 8, "Box #2 moved horizontally by 1-finger drag");
      assert(Math.abs(rectsAfterDrag[0].x - rects0[0].x) < 0.6 && Math.abs(rectsAfterDrag[2].x - rects0[2].x) < 0.6 && Math.abs(rectsAfterDrag[3].x - rects0[3].x) < 0.6, "Other 3 boxes stayed in exact position after drag");

      // 3. Two-finger pinch OUT enlarges ONLY Box #2 while preserving aspect ratio & not scaling page
      await page.evaluate(() => window.__testPinch('.ncell[data-ni="1"] .ncell-box', 1.4));
      const afterPinchOut = await page.evaluate(() => ({
        rects: window.__getNpRects(),
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        vvScale: window.visualViewport ? window.visualViewport.scale : 1
      }));
      assert(afterPinchOut.rects[1].w > rectsAfterDrag[1].w * 1.25, "Pinch-out enlarged Box #2: " + rectsAfterDrag[1].w + " -> " + afterPinchOut.rects[1].w);
      const arBefore = rectsAfterDrag[1].w / rectsAfterDrag[1].h;
      const arAfter = afterPinchOut.rects[1].w / afterPinchOut.rects[1].h;
      assert(Math.abs(arAfter - arBefore) < 0.04, "Aspect ratio preserved on Normal box pinch resize");
      for (const siblingIdx of [0, 2, 3]) {
        assert(Math.abs(afterPinchOut.rects[siblingIdx].w - rects0[siblingIdx].w) < 0.6, "Sibling #" + siblingIdx + " width unchanged");
        assert(Math.abs(afterPinchOut.rects[siblingIdx].h - rects0[siblingIdx].h) < 0.6, "Sibling #" + siblingIdx + " height unchanged");
        assert(Math.abs(afterPinchOut.rects[siblingIdx].x - rects0[siblingIdx].x) < 0.6, "Sibling #" + siblingIdx + " x unchanged");
        assert(Math.abs(afterPinchOut.rects[siblingIdx].y - rects0[siblingIdx].y) < 0.6, "Sibling #" + siblingIdx + " y unchanged");
      }
      assert(afterPinchOut.scrollW <= afterPinchOut.innerW + 1, "No horizontal overflow after box pinch resize");
      assert(Math.abs(afterPinchOut.vvScale - 1) < 0.02, "Page viewport scale remained 1.0 during box pinch");

      // 4. Two-finger pinch IN shrinks ONLY Box #2
      await page.evaluate(() => window.__testPinch('.ncell[data-ni="1"] .ncell-box', 0.72));
      const afterPinchIn = await page.evaluate(() => window.__getNpRects());
      assert(afterPinchIn[1].w < afterPinchOut.rects[1].w * 0.85, "Pinch-in shrunk Box #2 cleanly");

      // 5. Select Box #4 with 1 finger -> pinch resize ONLY Box #4 while Box #2 remains untouched
      await page.evaluate(() => window.__testTouchTap('.ncell[data-ni="3"] .ncell-box'));
      const sel4 = await page.evaluate(() => document.querySelector(".ncell.sel")?.getAttribute("data-ni"));
      assert.strictEqual(sel4, "3", "One-finger tap switched selection exclusively to Box #4");
      await page.evaluate(() => window.__testPinch('.ncell[data-ni="3"] .ncell-box', 1.35));
      const afterBox4Pinch = await page.evaluate(() => window.__getNpRects());
      assert(afterBox4Pinch[3].w > afterPinchIn[3].w * 1.2, "Box #4 enlarged independently by 2-finger pinch");
      assert(Math.abs(afterBox4Pinch[1].w - afterPinchIn[1].w) < 0.6, "Previously resized Box #2 kept exact size while pinching Box #4");

      await shot(page, "28-normal-pinch-select");

      // 6. Tap text box #1 -> select exclusively & 2-finger pinch scales font size cleanly without changing text box #2
      const txBefore = await page.evaluate(() => Array.from(document.querySelectorAll(".npage .tx")).map(el => ({
        text: el.textContent,
        sz: parseFloat(el.style.fontSize)
      })));
      await page.evaluate(() => window.__testTouchTap('.npage .tx'));
      const selTxState = await page.evaluate(() => ({
        txSelCount: document.querySelectorAll(".npage .tx.sel").length,
        npSelCount: document.querySelectorAll(".ncell.sel").length
      }));
      assert.strictEqual(selTxState.txSelCount, 1, "Only tapped text box selected");
      assert.strictEqual(selTxState.npSelCount, 0, "Photo box deselected when text box tapped");
      await page.evaluate(() => window.__testPinch('.npage .tx', 1.5));
      const txAfter = await page.evaluate(() => Array.from(document.querySelectorAll(".npage .tx")).map(el => parseFloat(el.style.fontSize)));
      assert(txAfter[0] > txBefore[0].sz + 3, "Selected text font size increased via 2-finger pinch: " + txBefore[0].sz + " -> " + txAfter[0]);
      assert.strictEqual(txAfter[1], txBefore[1].sz, "Second text box font size remained unchanged");

      // 7. Verify Aadhaar editing tools available in Normal Print & Aadhaar-only tools excluded
      await page.evaluate(() => window.__testTouchTap('.ncell[data-ni="0"] .ncell-box'));
      const toolCheck = await page.evaluate(() => {
        const panel = document.querySelector(".controls-panel")?.innerText || "";
        return {
          hasNudge: !!document.querySelector('button[aria-label="Nudge photo 0.5 mm Left"]'),
          hasSwap: panel.includes("Swap"),
          hasWidthStepper: !!document.querySelector('button[aria-label="Increase selected photo width"]'),
          hasCrop: panel.includes("Crop / 4 Kone"),
          hasClean: panel.includes("Saaf karo"),
          hasInlineTools: document.querySelectorAll(".ncell .tools button").length >= 4,
          excludedPresets85: panel.includes("85.6 × 54"),
          excludedMaskId: panel.includes("Mask ID Preview"),
          excludedPairFrontBack: panel.includes("Pair Front/Back")
        };
      });
      assert(toolCheck.hasNudge && toolCheck.hasSwap && toolCheck.hasWidthStepper && toolCheck.hasCrop && toolCheck.hasClean && toolCheck.hasInlineTools,
        "Normal Print exposes full compatible Aadhaar editing tools: " + JSON.stringify(toolCheck));
      assert(!toolCheck.excludedPresets85 && !toolCheck.excludedMaskId && !toolCheck.excludedPairFrontBack,
        "Aadhaar-specific features must NOT appear in Normal Print: " + JSON.stringify(toolCheck));

      await page.getByRole("tab", { name: /Print & Check/i }).click();
      const printParity = await page.evaluate(() => {
        const txt = document.querySelector(".controls-panel")?.innerText || "";
        return txt.includes("Drag Lock") && txt.includes("Batch Clean All") && txt.includes("Print mein rakhein");
      });
      assert(printParity, "Normal Print Print & Check includes Drag Lock, Batch Clean All & Print mein rakhein toggles");

      // 8. Also test 1-finger tap + 2-finger pinch resize on Aadhaar Cards mode
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      if ((await page.locator(".slot.has").count()) < 2) {
        await page.getByLabel("Select Aadhaar card photos").setInputFiles([fixtures.frontPng, fixtures.backPng]);
        await page.waitForFunction(() => document.querySelectorAll(".slot.has").length >= 2, { timeout: 15000 });
      }
      const cardRects0 = await page.evaluate(() => Array.from(document.querySelectorAll(".slot.has")).map(el => {
        const r = el.getBoundingClientRect();
        return { i: el.getAttribute("data-i"), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
      }));
      await page.evaluate(() => window.__testTouchTap('.slot.has[data-i="1"]'));
      await page.evaluate(() => window.__testPinch('.slot.has[data-i="1"]', 1.25));
      const cardRects1 = await page.evaluate(() => Array.from(document.querySelectorAll(".slot.has")).map(el => {
        const r = el.getBoundingClientRect();
        return { i: el.getAttribute("data-i"), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
      }));
      assert(cardRects1[1].w > cardRects0[1].w * 1.15, "Aadhaar Card #2 enlarged via 2-finger pinch");
      assert(Math.abs(cardRects1[0].w - cardRects0[0].w) < 0.6, "Aadhaar Card #1 kept exact size");

      await page.setViewportSize({ width: 1280, height: 860 });
      return { rects0, afterPinchOut: afterPinchOut.rects[1], txBefore, txAfter, toolCheck };
    });

    // S19: Desktop PC Mouse & Keyboard Support (no touch/pinch required)
    await recordTest("S19", "Desktop mouse click/drag/handle resize/rotate & keyboard inline text editing", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /Normal print/i }).click();

      const resetBtn = page.locator(".pane:not(.pane-off)").getByRole("button", { name: /^Reset$/i });
      if (await resetBtn.isEnabled()) await resetBtn.click();

      await page.getByRole("tab", { name: /Layout & Size/i }).click();
      await page.getByRole("button", { name: "4 per page" }).click();
      await page.getByLabel("Select Normal print photos").setInputFiles([
        fixtures.frontPng, fixtures.backPng, fixtures.frontPng, fixtures.backPng
      ]);
      await page.waitForFunction(() => document.querySelectorAll(".ncell").length === 4, { timeout: 15000 });

      // Add 2 text overlays in Normal Print for desktop mouse/keyboard tests
      await page.getByRole("tab", { name: /Text & Stamps/i }).click();
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("DESKTOP TEXT 1");
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("STATIC TEXT 2");
      await page.evaluate(() => {
        const txs = document.querySelectorAll(".npage .tx");
        if (txs[1]) txs[1].scrollIntoView({ block: "nearest", behavior: "instant" });
      });

      const rects0 = await page.evaluate(() => window.__getNpRects());
      const box2Center = await page.evaluate(() => {
        const el = document.querySelector('.ncell[data-ni="1"] .ncell-box');
        el.scrollIntoView({ block: "center", behavior: "instant" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width * 0.42, y: r.top + r.height * 0.55 };
      });

      // 1. Left mouse click selects ONLY Box #2 & shows 8 resize handles + 1 rotation handle
      await page.mouse.click(box2Center.x, box2Center.y);
      const selMouse = await page.evaluate(() => ({
        npSelCount: document.querySelectorAll(".ncell.sel").length,
        npSelNi: document.querySelector(".ncell.sel")?.getAttribute("data-ni"),
        handles: document.querySelectorAll(".ncell.sel .rh").length,
        rotHandles: document.querySelectorAll(".ncell.sel .rh-rot").length
      }));
      assert.strictEqual(selMouse.npSelCount, 1, "Left click selects only 1 box");
      assert.strictEqual(selMouse.npSelNi, "1", "Box #2 selected via left mouse click");
      assert.strictEqual(selMouse.handles, 8, "All 8 corner & side handles visible on selected box");
      assert.strictEqual(selMouse.rotHandles, 1, "Rotation handle visible on selected box");

      // 2. Left mouse drag moves ONLY Box #2 inward toward sheet center
      await page.mouse.move(box2Center.x, box2Center.y);
      await page.mouse.down();
      await page.mouse.move(box2Center.x - 20, box2Center.y + 16, { steps: 6 });
      await page.mouse.up();
      const rectsAfterMouseDrag = await page.evaluate(() => window.__getNpRects());
      assert(Math.abs(rectsAfterMouseDrag[1].x - rects0[1].x) > 10, "Mouse drag moved Box #2");
      for (const idx of [0, 2, 3]) {
        assert(Math.abs(rectsAfterMouseDrag[idx].x - rects0[idx].x) < 0.8 && Math.abs(rectsAfterMouseDrag[idx].y - rects0[idx].y) < 0.8, "Sibling #" + idx + " stayed fixed during mouse move");
      }

      // 3. Mouse drag SW corner handle resizes ONLY Box #2 proportionally
      const swPos = await page.evaluate(() => {
        const h = document.querySelector('.ncell[data-ni="1"] .rh-sw');
        h.scrollIntoView({ block: "center", behavior: "instant" });
        const r = h.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.move(swPos.x, swPos.y);
      await page.mouse.down();
      await page.mouse.move(swPos.x - 32, swPos.y + 44, { steps: 6 });
      await page.mouse.up();
      const rectsAfterHandleResize = await page.evaluate(() => window.__getNpRects());
      assert(rectsAfterHandleResize[1].w > rectsAfterMouseDrag[1].w + 15, "Mouse SW handle enlarged Box #2: " + rectsAfterMouseDrag[1].w + " -> " + rectsAfterHandleResize[1].w);
      for (const idx of [0, 2, 3]) {
        assert(Math.abs(rectsAfterHandleResize[idx].w - rects0[idx].w) < 0.8 && Math.abs(rectsAfterHandleResize[idx].h - rects0[idx].h) < 0.8, "Sibling #" + idx + " size unchanged during mouse handle resize");
      }

      // 4. Uncheck Aspect Lock & drag West side handle to resize width independently
      await page.getByRole("checkbox", { name: /Aspect Lock/i }).uncheck();
      const wPos = await page.evaluate(() => {
        const h = document.querySelector('.ncell[data-ni="1"] .rh-w');
        h.scrollIntoView({ block: "center", behavior: "instant" });
        const r = h.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const wBeforeSide = rectsAfterHandleResize[1].w, hBeforeSide = rectsAfterHandleResize[1].h;
      await page.mouse.move(wPos.x, wPos.y);
      await page.mouse.down();
      await page.mouse.move(wPos.x - 30, wPos.y, { steps: 5 });
      await page.mouse.up();
      const rectsAfterSide = await page.evaluate(() => window.__getNpRects());
      assert(rectsAfterSide[1].w > wBeforeSide + 15 && Math.abs(rectsAfterSide[1].h - hBeforeSide) < 1.0, "West side handle changed width without altering height when Aspect Lock off: " + JSON.stringify({ before: { w: wBeforeSide, h: hBeforeSide }, after: rectsAfterSide[1] }));

      // 5. Mouse click & drag Rotation Handle rotates ONLY Box #2
      const rotPos = await page.evaluate(() => {
        const rh = document.querySelector('.ncell[data-ni="1"] .rh-rot');
        rh.scrollIntoView({ block: "center", behavior: "instant" });
        const r = rh.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(rotPos.x, rotPos.y);
      const tfRotState = await page.evaluate(() => ({
        tf2: document.querySelector('.ncell[data-ni="1"] .ncell-box').style.transform,
        tf1: document.querySelector('.ncell[data-ni="0"] .ncell-box').style.transform
      }));
      assert(tfRotState.tf2.includes("rotate(90deg)"), "Rotation handle click stepped Box #2 rotation to 90deg: " + tfRotState.tf2);
      assert(!(tfRotState.tf1 || "").includes("rotate("), "Sibling Box #1 remained unrotated");

      // 6. Desktop left click on Text box -> handle resize -> double-click inline keyboard editing
      const tx1Pt = await page.evaluate(() => {
        const t = document.querySelector(".npage .tx");
        t.scrollIntoView({ block: "center", behavior: "instant" });
        const r = t.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(tx1Pt.x, tx1Pt.y);
      const txBeforeState = await page.evaluate(() => {
        const list = Array.from(document.querySelectorAll(".npage .tx"));
        const selEl = document.querySelector(".npage .tx.sel");
        return {
          selIdx: list.indexOf(selEl),
          sizes: list.map(el => parseFloat(el.style.fontSize))
        };
      });
      assert(txBeforeState.selIdx >= 0, "Clicked text box became selected");
      assert.strictEqual(await page.locator(".npage .tx.sel .rh").count(), 8, "Selected text box displays 8 resize handles");
      const txSe = await page.evaluate(() => {
        const h = document.querySelector(".npage .tx.sel .rh-se");
        h.scrollIntoView({ block: "center", behavior: "instant" });
        const r = h.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.move(txSe.x, txSe.y);
      await page.mouse.down();
      await page.mouse.move(txSe.x + 28, txSe.y + 28, { steps: 5 });
      await page.mouse.up();
      const txSizes = await page.evaluate(() => Array.from(document.querySelectorAll(".npage .tx")).map(el => parseFloat(el.style.fontSize)));
      assert(txSizes[txBeforeState.selIdx] > txBeforeState.sizes[txBeforeState.selIdx], "Mouse corner handle resized ONLY selected text box font size: " + JSON.stringify({ selIdx: txBeforeState.selIdx, before: txBeforeState.sizes, after: txSizes }));
      for (let ti = 0; ti < txSizes.length; ti++) {
        if (ti !== txBeforeState.selIdx) assert.strictEqual(txSizes[ti], txBeforeState.sizes[ti], "Sibling text #" + ti + " font size unchanged");
      }

      const tx1RePt = await page.evaluate(() => {
        const r = document.querySelector(".npage .tx.sel").getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.dblclick(tx1RePt.x, tx1RePt.y);
      await page.waitForSelector(".npage .tx.editing .tx-inline");
      await page.keyboard.press("End");
      await page.keyboard.type(" WIN_EDIT");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".npage .tx.editing"));
      const txTxt = await page.locator(".npage .tx.sel").innerText();
      assert(txTxt.includes("WIN_EDIT"), "Inline keyboard typing edited selected text directly on canvas: " + txTxt);

      // 7. Capture desktop handles screenshot cleanly
      const box2Cur = await page.evaluate(() => {
        const el = document.querySelector('.ncell[data-ni="1"] .ncell-box');
        el.scrollIntoView({ block: "center", behavior: "instant" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width * 0.45, y: r.top + r.height * 0.55 };
      });
      await page.mouse.click(box2Cur.x, box2Cur.y);
      await shot(page, "29-desktop-mouse-handles");

      // 8. Switch to ID Cards -> left click Card #1 -> mouse drag corner handle & rotation handle cleanly
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      if ((await page.locator(".slot.has").count()) < 2) {
        await page.getByLabel("Select Aadhaar card photos").setInputFiles([fixtures.frontPng, fixtures.backPng]);
        await page.waitForFunction(() => document.querySelectorAll(".slot.has").length >= 2, { timeout: 15000 });
      }
      await page.waitForTimeout(320); // Wait for slotIn entrance transform animation to settle
      const c0Center = await page.evaluate(() => {
        const el = document.querySelector('.slot.has[data-i="0"]');
        el.scrollIntoView({ block: "center", behavior: "instant" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width * 0.4, y: r.top + r.height * 0.5, w: r.width };
      });
      const c1Before = await page.evaluate(() => document.querySelector('.slot.has[data-i="1"]').getBoundingClientRect().width);
      await page.mouse.click(c0Center.x, c0Center.y);
      const c0Se = await page.evaluate(() => {
        const h = document.querySelector('.slot.has.sel .rh-se');
        h.scrollIntoView({ block: "center", behavior: "instant" });
        const r = h.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.move(c0Se.x, c0Se.y);
      await page.mouse.down();
      await page.mouse.move(c0Se.x + 25, c0Se.y + 16, { steps: 5 });
      await page.mouse.up();
      const cWidthsAfter = await page.evaluate(() => ({
        w0: document.querySelector('.slot.has[data-i="0"]').getBoundingClientRect().width,
        w1: document.querySelector('.slot.has[data-i="1"]').getBoundingClientRect().width
      }));
      assert(cWidthsAfter.w0 > c0Center.w + 10, "Aadhaar Card #1 enlarged via mouse SE handle: " + JSON.stringify({ wBefore: c0Center.w, c0Se, cWidthsAfter }));
      assert(Math.abs(cWidthsAfter.w1 - c1Before) < 0.8, "Aadhaar Card #2 kept exact size: " + JSON.stringify({ c1Before, w1After: cWidthsAfter.w1 }));

      return { selMouse, rectsAfterSide: rectsAfterSide[1], txSizes, txTxt, cWidthsAfter };
    });

    // S20: Smart Calibration Profiles, Landscape, Second Pass Ghost Opacity, Safe Area Warning, Feed Guide & Offline OCR
    await recordTest("S20", "Smart Calibration, Landscape PDF, Ghost Opacity, Safe Area Warning, Feed Guide & Hindi/Eng OCR", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /Normal print/i }).click();
      await page.getByRole("tab", { name: /Print & Check/i }).click();

      // 1. Enable 2nd Pass Text-Only + adjust Ghost Preview Opacity slider + verify Paper Reinsertion Guide SVG & persistence
      await page.getByRole("button", { name: /Text-Only Reprint/i }).click();
      const ghostSlider = page.getByLabel("Ghost preview opacity");
      await ghostSlider.fill("0.6");
      await ghostSlider.dispatchEvent("change");
      const ghostVar = await page.evaluate(() => document.querySelector(".npage")?.style.getPropertyValue("--ghost-opacity"));
      assert(Math.abs(parseFloat(ghostVar) - 0.6) < 0.05, "Ghost opacity CSS var updated: " + ghostVar);

      await page.getByRole("button", { name: /Paper Reinsertion Guide/i }).click();
      await page.getByLabel("Inline tray feed side").selectOption("face-up");
      await page.getByLabel("Inline tray feed edge").selectOption("bottom-first");
      const feedSvgTxt = await page.evaluate(() => document.querySelector(".feed-diagram")?.innerText || "");
      assert(feedSvgTxt.includes("Face-UP") && feedSvgTxt.includes("BOTTOM edge"), "Paper Reinsertion Guide updated: " + feedSvgTxt);

      // 2. Switch Printer Orientation to Landscape & adjust Offset X/Y mm
      await page.getByRole("button", { name: /^Landscape$/i }).click();
      await page.getByLabel("Quick Offset X mm").fill("2.5");
      await page.getByLabel("Quick Offset Y mm").fill("-1.5");
      const hasLandCss = await page.evaluate(() => !!document.querySelector(".npage.landscape"));
      assert(hasLandCss, "Normal sheet switched to Landscape orientation");
      const calStyle = await page.evaluate(() => document.getElementById("adah-print-cfg")?.textContent || "");
      assert(calStyle.includes("297mm 210mm") && calStyle.includes("--print-ox: 2.5mm") && calStyle.includes("--print-oy: -1.5mm"),
        "Calibration CSS variables applied: " + calStyle);

      // Verify Second Pass PDF export succeeds with valid Landscape MediaBox in text-only mode
      const dlLandProm = page.waitForEvent("download");
      await page.getByRole("button", { name: /PDF Save/i }).click();
      const dlLand = await dlLandProm;
      assert(dlLand.suggestedFilename().includes("-text-only.pdf"), "Landscape text-only PDF downloaded: " + dlLand.suggestedFilename());

      // Switch back to Portrait so safe-area test uses standard 210x297 margins
      await page.getByRole("button", { name: /^Portrait$/i }).click();

      // 3. Printable Area Safe Margin Warning + Move Inside Safe Area
      await page.getByLabel("Safe area check").check();
      await page.getByRole("tab", { name: /Text & Stamps/i }).click();
      await page.getByRole("button", { name: /\+ Naya Text/i }).click();
      await page.getByLabel("Text content").fill("Border Clip Test");
      // Move selected text left to x=0mm inside 5mm safe margin
      const moveLeftBtn = page.getByLabel("Move text left");
      for (let k = 0; k < 20; k++) await moveLeftBtn.click();
      await page.waitForSelector(".oob-banner", { timeout: 4000 });
      const oobFlag = await page.evaluate(() => document.querySelectorAll(".tx.oob-warn").length);
      assert(oobFlag >= 1, "Out-of-bounds text flagged with .oob-warn");

      // Non-blocking Print confirmation modal shows options when OOB exists
      await page.getByRole("button", { name: /^Print$/i }).click();
      await page.waitForSelector(".modal-box", { timeout: 4000 });
      const modalTxt = await page.evaluate(() => document.querySelector(".modal-box")?.innerText || "");
      assert(modalTxt.includes("Printable Area Warning") && modalTxt.includes("Continue & Print Anyway"),
        "Pre-print safe area modal rendered: " + modalTxt);
      await page.getByRole("button", { name: /^Cancel$/i }).click();

      // Auto-clamp Move Inside Safe Area resolves warning
      await page.getByRole("button", { name: /Move Inside Safe Area/i }).click();
      await page.waitForSelector(".oob-banner", { state: "detached", timeout: 4000 });

      // 4. Print Manager Calibration Wizard (Error Correction) & Calibration Test PDF
      await page.getByRole("tab", { name: /Print Mgr/i }).click();
      await page.waitForSelector(".pm-grid", { timeout: 6000 });
      await page.getByRole("button", { name: /Start Calibration Wizard/i }).click();
      await page.getByLabel("Measured Shift Err X mm").fill("1.0");
      await page.getByLabel("Measured Shift Err Y mm").fill("0.5");
      await page.getByRole("button", { name: /Apply Calibration/i }).click();
      const dlCalProm = page.waitForEvent("download");
      await page.getByRole("button", { name: /Download Calibration PDF/i }).click();
      const dlCal = await dlCalProm;
      assert(dlCal.suggestedFilename().includes("printer-calibration"), "Calibration test PDF generated: " + dlCal.suggestedFilename());

      // 5. Scanner Offline Hindi/English OCR status honesty & send Hindi+English text into Normal Print
      await page.getByRole("tab", { name: /Scanner/i }).click();
      await page.waitForSelector("select[aria-label='OCR Language']", { timeout: 6000 });
      await page.getByLabel("OCR Language").selectOption("hin+eng");
      const ocrBadge = await page.evaluate(() => document.querySelector(".pane:not(.pane-off) .studio-badge")?.innerText || "");
      assert(ocrBadge.includes("Bundled Offline Ready") || ocrBadge.includes("Ready"), "Bundled OCR Ready status shown: " + ocrBadge);
      await page.locator('.pane:not(.pane-off) input[type="file"]').first().setInputFiles([fixtures.frontPng]);
      await page.waitForSelector(".pane:not(.pane-off) textarea", { timeout: 10000 });
      await page.locator(".pane:not(.pane-off) textarea").fill("नमस्ते India 100%");
      await page.getByRole("button", { name: /→ Normal Text Box/i }).click();
      await page.waitForSelector(".tx", { timeout: 6000 });
      const importedTxt = await page.evaluate(() => Array.from(document.querySelectorAll(".tx")).map(el => el.innerText).join(" "));
      assert(importedTxt.includes("नमस्ते"), "Hindi+English OCR text transferred cleanly into Normal Print box: " + importedTxt);

      return { ghostVar, oobResolved: true, calPdf: dlCal.suggestedFilename(), importedTxt };
    });

    // S21: Smart Auto Cut + Live Photo Enhancer (Normal Print, Aadhaar Print & Editor)
    await recordTest("S21", "Smart Auto Cut (Normal/Aadhaar/Cut Marks) & Live Photo Enhancer Preview", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /Normal print/i }).click();
      await page.getByRole("tab", { name: /Print & Check/i }).click();
      // Turn Full Print back on so photos & cut marks are visible
      await page.getByRole("button", { name: /Full Print/i }).click();
      const cutTicksCount = await page.locator(".ncell.cut .cut-tick").count();
      assert(cutTicksCount >= 4, "Corner cut trim ticks rendered when Cut lines enabled: " + cutTicksCount);

      // 1. Live Photo Enhancer Preview (Smart Enhance -> triggers rendered enhSrc blob!)
      const srcBeforeEnh = await page.locator(".ncell img").first().getAttribute("src");
      await page.getByRole("tab", { name: /Layout & Size/i }).click();
      await page.getByRole("button", { name: /Smart Enhance/i }).click();
      await page.waitForFunction((prev) => {
        const img = document.querySelector(".ncell img");
        return img && img.getAttribute("src") !== prev && getComputedStyle(img).filter === "none";
      }, srcBeforeEnh, { timeout: 10000 });
      const srcAfterEnh = await page.locator(".ncell img").first().getAttribute("src");
      assert(srcAfterEnh && srcAfterEnh !== srcBeforeEnh, "Live pixel-exact Smart Enhance updated Normal Print preview");

      // 2. 1-click Smart Auto Cut on Selected Normal Print Photo + Self-Correcting Tilt & Over-Zoom checks
      await page.getByRole("tab", { name: /Photo \d+ Tools|Selected Photo/i }).click();
      await page.getByRole("button", { name: /Smart Auto Cut/i }).click();
      await page.waitForSelector(".toast", { timeout: 10000 });

      // 2b. Verify self-aware geometry correction fixes tilted photo + over-zoom in real Chromium
      const smartGeoE2E = await page.evaluate(async () => {
        const mkTiltedBlob = (deg, w = 320, h = 210) => new Promise(resolve => {
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#f2f4f8";
          ctx.fillRect(0, 0, w, h);
          ctx.save();
          ctx.translate(w / 2, h / 2);
          ctx.rotate(deg * Math.PI / 180);
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = "#1e3a8a";
          ctx.lineWidth = 4;
          ctx.fillRect(-115, -72, 230, 144);
          ctx.strokeRect(-115, -72, 230, 144);
          ctx.fillStyle = "#0f172a";
          for (let row = -45; row <= 40; row += 22) {
            ctx.fillRect(-35, row, 125, 8);
          }
          ctx.fillStyle = "#334155";
          ctx.fillRect(-95, -45, 48, 68);
          ctx.restore();
          c.toBlob(b => resolve(new File([b], "tilted-card.png", { type: "image/png" })), "image/png");
        });
        const file = await mkTiltedBlob(10);
        const dec = await window.AdahImg.decodeImageFile(file);
        const autoRes = window.AdahImg.smartAutoCutParams(dec.img, 0, "smart");
        const safeZoomRes = window.AdahImg.renderCanvasWithSafetySync(
          dec.img,
          { rot: 0, zoom: 2.4, ang: 0, ox: 0.2, oy: 0.2, enh: { ...window.AdahImg.ENH_OFF, on: false } },
          false, 320, 210,
          { validateCrop: true, autoCorrectGeometry: true }
        );
        const tiltRes = window.AdahImg.renderCanvasWithSafetySync(
          dec.img,
          { rot: 0, zoom: 1, ang: 0, ox: 0, oy: 0, enh: { ...window.AdahImg.ENH_OFF, on: false } },
          false, 320, 210,
          { validateCrop: true, autoCorrectGeometry: true }
        );
        if (dec.src) URL.revokeObjectURL(dec.src);
        return {
          autoAng: autoRes.p.ang,
          autoFixes: autoRes.geoFixes || [],
          zoomAfter: safeZoomRes.p.zoom,
          zoomFixes: safeZoomRes.geoFixes || [],
          tiltAng: tiltRes.p.ang,
          tiltFixes: tiltRes.geoFixes || []
        };
      });
      assert(smartGeoE2E.zoomFixes.includes("overzoom_fixed") && smartGeoE2E.zoomAfter < 2.4, "Chromium Smart Auto Cut fixed over-zoom: " + JSON.stringify(smartGeoE2E));
      assert(smartGeoE2E.tiltFixes.includes("tilt_fixed") && Math.abs(smartGeoE2E.tiltAng + 10) <= 3, "Chromium Smart Auto Cut straightened 10 deg tilted card: " + JSON.stringify(smartGeoE2E));

      // 3. Open <Editor> -> verify Smart Enhance + Saturation slider + Before/After + Done validation
      await page.getByRole("button", { name: /Crop \/ 4 Kone/i }).click();
      const edDlg = page.locator(".ed");
      await edDlg.waitFor();
      await edDlg.getByRole("button", { name: /Smart Enhance/i }).click();
      await edDlg.getByLabel("Saturation").waitFor({ timeout: 4000 });
      await edDlg.getByRole("button", { name: /Split Compare/i }).click();
      await edDlg.getByLabel("Before after split slider").waitFor({ timeout: 3000 });
      await edDlg.getByRole("button", { name: /Done/i }).click();
      await edDlg.waitFor({ state: "detached" });

      // 3b. Real Chromium Canvas Pixel Verification (Dark PNG, Transparent PNG, Overexposed, Grayscale, EXIF Orientation=6 JPEG)
      const pixelReport = await page.evaluate(async () => {
        const makeCanvasBlob = (w, h, drawFn, mime = "image/png", name = "test.png") => new Promise(resolve => {
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          drawFn(ctx, w, h);
          c.toBlob(b => resolve(new File([b], name, { type: mime })), mime, 0.92);
        });
        const measureBlobUrl = async url => {
          const im = new Image();
          im.src = url;
          await new Promise((res, rej) => { im.onload = res; im.onerror = rej; });
          const c = document.createElement("canvas");
          c.width = Math.min(200, im.naturalWidth);
          c.height = Math.min(200, im.naturalHeight);
          const ctx = c.getContext("2d");
          ctx.drawImage(im, 0, 0, c.width, c.height);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          return { w: im.naturalWidth, h: im.naturalHeight, stats: window.AdahImg.measurePixelStats(d, c.width, c.height) };
        };

        // Dark PNG
        const darkFile = await makeCanvasBlob(180, 120, (ctx, w, h) => {
          ctx.fillStyle = "rgb(28,32,38)";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "rgb(52,58,64)";
          ctx.fillRect(40, 30, 100, 60);
        }, "image/png", "dark.png");
        const decDark = await window.AdahImg.decodeImageFile(darkFile);
        const enhDark = window.AdahImg.analyzeQualityAndEnhanceParams(decDark.img).params;
        const safeDark = await window.AdahImg.renderStudioPhotoWithSafety(decDark.src, enhDark);
        const darkMeas = await measureBlobUrl(safeDark.outUrl);
        URL.revokeObjectURL(decDark.src); URL.revokeObjectURL(safeDark.outUrl);

        // Transparent PNG (outer transparent border + colored subject)
        const transFile = await makeCanvasBlob(180, 120, ctx => {
          ctx.clearRect(0, 0, 180, 120);
          ctx.fillStyle = "rgb(190,115,75)";
          ctx.fillRect(45, 25, 90, 70);
        }, "image/png", "transparent.png");
        const decTrans = await window.AdahImg.decodeImageFile(transFile);
        const enhTrans = window.AdahImg.analyzeQualityAndEnhanceParams(decTrans.img).params;
        const safeTrans = await window.AdahImg.renderStudioPhotoWithSafety(decTrans.src, enhTrans);
        const transMeas = await measureBlobUrl(safeTrans.outUrl);
        URL.revokeObjectURL(decTrans.src); URL.revokeObjectURL(safeTrans.outUrl);

        // Overexposed + Grayscale
        const overFile = await makeCanvasBlob(180, 120, (ctx, w, h) => {
          ctx.fillStyle = "rgb(246,240,232)";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "rgb(205,198,190)";
          ctx.fillRect(40, 30, 80, 60);
        }, "image/png", "over.png");
        const decOver = await window.AdahImg.decodeImageFile(overFile);
        const enhOver = window.AdahImg.analyzeQualityAndEnhanceParams(decOver.img).params;
        const safeOver = await window.AdahImg.renderStudioPhotoWithSafety(decOver.src, enhOver);
        const overMeas = await measureBlobUrl(safeOver.outUrl);
        URL.revokeObjectURL(decOver.src); URL.revokeObjectURL(safeOver.outUrl);

        const grayFile = await makeCanvasBlob(180, 120, (ctx, w, h) => {
          ctx.fillStyle = "rgb(170,170,170)";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "rgb(80,80,80)";
          ctx.fillRect(30, 20, 90, 80);
        }, "image/png", "gray.png");
        const decGray = await window.AdahImg.decodeImageFile(grayFile);
        const enhGray = window.AdahImg.analyzeQualityAndEnhanceParams(decGray.img).params;
        const safeGray = await window.AdahImg.renderStudioPhotoWithSafety(decGray.src, enhGray);
        const grayMeas = await measureBlobUrl(safeGray.outUrl);
        URL.revokeObjectURL(decGray.src); URL.revokeObjectURL(safeGray.outUrl);

        // EXIF Orientation=6 (rotate 90 CW: raw 120x60 -> displayed 60x120 portrait!)
        const exifRawBlob = await new Promise(resolve => {
          const c = document.createElement("canvas");
          c.width = 120; c.height = 60;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "rgb(40,110,180)";
          ctx.fillRect(0, 0, 120, 60);
          c.toBlob(resolve, "image/jpeg", 0.9);
        });
        const rawBytes = new Uint8Array(await exifRawBlob.arrayBuffer());
        // Build APP1 Exif segment with TIFF little-endian Orientation=6 (exact length = 2 + 32 = 34 = 0x0022)
        const app1 = new Uint8Array([
          0xFF, 0xE1, 0x00, 0x22,
          0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
          0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
          0x01, 0x00,
          0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
          0x00, 0x00, 0x00, 0x00
        ]);
        const withExif = new Uint8Array(rawBytes.length + app1.length);
        withExif.set(rawBytes.slice(0, 2), 0);
        withExif.set(app1, 2);
        withExif.set(rawBytes.slice(2), 2 + app1.length);
        const exifFile = new File([withExif], "exif-rot6.jpg", { type: "image/jpeg" });
        const decExif = await window.AdahImg.decodeImageFile(exifFile);
        const exifInfo = decExif.ok ? { w: decExif.img.naturalWidth, h: decExif.img.naturalHeight } : null;
        if (decExif.src) URL.revokeObjectURL(decExif.src);

        return {
          darkOk: safeDark.ok && darkMeas.stats.lumaMean > 32 && darkMeas.stats.blackRatio < 0.05,
          darkLuma: darkMeas.stats.lumaMean,
          transOk: safeTrans.ok && transMeas.stats.blackRatio === 0 && transMeas.stats.whiteRatio > 0.35,
          overOk: safeOver.ok && enhOver.bright < 0 && overMeas.stats.lumaMean <= 238,
          grayOk: safeGray.ok && enhGray.sat === 1 && grayMeas.stats.meanChroma < 3,
          exifInfo
        };
      });
      assert(pixelReport.darkOk, "Chromium Dark PNG lifted cleanly without black crush: " + JSON.stringify(pixelReport));
      assert(pixelReport.transOk, "Chromium Transparent PNG composites on white without black border: " + JSON.stringify(pixelReport));
      assert(pixelReport.overOk, "Chromium Overexposed PNG avoids brightening");
      assert(pixelReport.grayOk, "Chromium Grayscale PNG stays monochrome");
      assert(pixelReport.exifInfo && pixelReport.exifInfo.h > pixelReport.exifInfo.w, "Chromium EXIF Orientation=6 decoded upright as portrait: " + JSON.stringify(pixelReport.exifInfo));

      // 3c. Verify Revert Original button works in Normal Print Photo Tools
      const npToolsTab = page.getByRole("tab", { name: /Photo \d+ Tools|Selected Photo/i });
      if ((await npToolsTab.getAttribute("aria-selected")) !== "true") await npToolsTab.click();
      await page.getByRole("button", { name: /Revert Original/i }).click();
      await page.waitForSelector(".toast", { timeout: 6000 });

      // 4. Switch to Aadhaar Card mode -> test 1-click Smart Auto Cut + Smart Enhance + Revert Original on Card #1
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      if ((await page.locator(".slot.has").count()) < 1) {
        await page.getByLabel("Select Aadhaar card photos").setInputFiles([fixtures.frontPng]);
        await page.waitForSelector(".slot.has", { timeout: 15000 });
      }
      await page.locator('.slot.has[data-i="0"]').click();
      const cardTabBtn = page.getByRole("tab", { name: /Card \d+ Tools|Selected Card/i });
      if ((await cardTabBtn.getAttribute("aria-selected")) !== "true") await cardTabBtn.click();
      await page.getByRole("button", { name: /Smart Auto Cut/i }).click();
      await page.waitForSelector(".toast", { timeout: 10000 });
      const slotCutTicks = await page.locator(".slot.cut .cut-tick").count();
      assert(slotCutTicks >= 4, "Aadhaar Card slot renders corner cut trim ticks: " + slotCutTicks);
      await page.getByRole("button", { name: /Revert Original/i }).click();
      await page.waitForSelector(".toast", { timeout: 6000 });

      return { cutTicksCount, slotCutTicks, enhUpdated: srcAfterEnh !== srcBeforeEnh, pixelReport };
    });

    // S22: Extreme Full-App Security Audit, Adversarial Payloads, Worker/CSP Boundary & Cross-Module Stress
    await recordTest("S22", "Extreme security audit (CSP, spoofed SVG, tampered backup, external URL template, worker scheme, PIN lockout, multi-module stress)", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });

      // 1. Strict CSP & Zero Inline Scripts
      const cspState = await page.evaluate(() => {
        const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        const inlineScripts = Array.from(document.scripts).filter(s => !s.getAttribute("src")).length;
        return { csp: meta ? meta.getAttribute("content") : "", inlineScripts };
      });
      assert(cspState.csp.includes("script-src 'self'") && cspState.inlineScripts === 0, "Strict CSP active with 0 inline scripts: " + JSON.stringify(cspState));

      // 2. Spoofed SVG disguised as image/png rejected across Aadhaar Cards & Normal Print
      await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
      await page.getByRole("tab", { name: /ID Cards/i }).click();
      const spoofSvgPayload = {
        name: "spoof-xss.png",
        mimeType: "image/png",
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="window.__xss=1"><script>window.__xss=1</script></svg>')
      };
      await page.getByLabel("Select Aadhaar card photos").setInputFiles([spoofSvgPayload]);
      await page.waitForSelector(".alert-bar", { timeout: 6000 });
      await page.locator(".alert-bar button").first().click();

      await page.getByRole("tab", { name: /Normal print/i }).click();
      await page.getByLabel("Select Normal print photos").setInputFiles([spoofSvgPayload]);
      await page.waitForSelector(".alert-bar", { timeout: 6000 });
      await page.locator(".alert-bar button").first().click();

      const xssFlag = await page.evaluate(() => !!window.__xss);
      assert.strictEqual(xssFlag, false, "No SVG script execution occurred");

      // 3. Corrupt HTML disguised as fake.pdf rejected safely in PDF Editor Pro
      await page.getByRole("tab", { name: /PDF Editor/i }).click();
      const fakePdf = { name: "fake-xss.pdf", mimeType: "application/pdf", buffer: Buffer.from("<!DOCTYPE html><script>alert(1)</script>") };
      await page.locator('.pane:not(.pane-off) input[type="file"][accept*="pdf"]').first().setInputFiles([fakePdf]);
      await page.waitForSelector(".pane:not(.pane-off) .alert-bar", { timeout: 6000 });

      // 4. Studio Hub: Malicious Template JSON (external tracking URL + SVG URI + prototype pollution) & Tampered SHA-256 Backup Blocking
      await page.getByRole("tab", { name: /Studio Hub/i }).click();
      await page.getByRole("tab", { name: /Templates & ID Designer/i }).click();
      await page.waitForSelector('button:has-text("Import JSON")', { timeout: 6000 });
      const evilTplJson = {
        name: "evil-tpl.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({
          __proto__: { pollutedTest: 1 },
          name: "Adversarial Template",
          wMm: 9999,
          hMm: 54,
          front: [
            { id: "p_ext", type: "photo", x: 5, y: 10, w: 30, h: 40, src: "https://attacker.invalid/leak.png" },
            { id: "p_svg", type: "photo", x: 40, y: 10, w: 30, h: 40, src: "data:image/svg+xml;base64,PHN2Zy8+" },
            { id: "t_xss", type: "text", x: 10, y: 60, w: 70, h: 20, text: "<img src=x onerror=alert(1)>" }
          ]
        }))
      };
      await page.locator('.pane:not(.pane-off) input[type="file"][accept*="json"]').first().setInputFiles([evilTplJson]);
      await page.waitForFunction(() => (document.body.innerText || "").includes("Template imported"), { timeout: 6000 });
      const tplDomCheck = await page.evaluate(() => ({
        polluted: ({}).pollutedTest === 1,
        badImgs: document.querySelectorAll('.pane:not(.pane-off) img[src*="attacker.invalid"], .pane:not(.pane-off) img[src*="svg+xml"]').length
      }));
      assert.strictEqual(tplDomCheck.polluted, false, "No prototype pollution from imported JSON");
      assert.strictEqual(tplDomCheck.badImgs, 0, "External HTTP & SVG URIs stripped from Template DOM");

      // Tampered Backup SHA-256 JSON must disable restore
      await page.getByRole("tab", { name: /Backup & Restore/i }).click();
      await page.waitForSelector('button:has-text("Inspect / Restore JSON")', { timeout: 6000 });
      const tamperedBackup = {
        name: "tampered-backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({
          app: "AdhaarStudioBackupV2",
          schemaVersion: 2,
          sha256: "0000000000000000deadbeef",
          data: { settings: { bw: 99, theme: "dark" } }
        }))
      };
      await page.locator('.pane:not(.pane-off) input[type="file"][accept*="json"]').first().setInputFiles([tamperedBackup]);
      await page.waitForSelector('button:has-text("Confirm & Restore Selected")', { timeout: 6000 });
      const restoreBtnDisabled = await page.getByRole("button", { name: /Confirm & Restore Selected/i }).isDisabled();
      assert.strictEqual(restoreBtnDisabled, true, "Tampered SHA-256 backup restore button is blocked");

      // 5. Web Worker & ImgOps URL scheme boundary rejects disallowed external URLs strictly with 0 network leaks
      const workerBlocked = await page.evaluate(async () => {
        try {
          await window.AdahWorker.bakeDoc("https://attacker.invalid/secret.jpg", false, "smart");
          return false;
        } catch (e) {
          return true;
        }
      });
      assert.strictEqual(workerBlocked, true, "Disallowed external image URL rejected strictly by Worker & ImgOps");

      // 6. PIN Brute-Force Cooldown Lockout + Reset
      await page.locator(".privacy-pill").click();
      await page.waitForSelector(".pdf-modal", { timeout: 5000 });
      await page.locator('.pdf-modal input[type="password"]').fill("9876");
      await page.locator('.pdf-modal button[type="submit"]').click();
      await page.locator(".pdf-modal").getByRole("button", { name: /^Close$/i }).click();
      await page.waitForSelector(".pdf-modal", { state: "detached" });

      await page.getByRole("button", { name: /Lock studio with PIN/i }).click();
      await page.waitForSelector(".lock-screen", { timeout: 5000 });
      for (let attempt = 1; attempt <= 5; attempt++) {
        await page.locator('.lock-screen input[type="password"]').fill("000" + attempt);
        await page.getByRole("button", { name: /Unlock Studio/i }).click();
      }
      const lockErr = await page.locator(".lock-screen .alert-bar").textContent();
      assert(lockErr && /locked for 15 seconds/i.test(lockErr), "5 wrong PIN attempts triggered brute-force cooldown: " + lockErr);

      // Wipe & reset cleanly via Forgot PIN flow (global dialog handler accepts confirm) so remaining checks see unlocked clean app
      await page.getByRole("button", { name: /Forgot PIN\? Wipe & Reset/i }).click();
      await page.waitForSelector(".lock-screen", { state: "detached", timeout: 6000 });

      // 7. Rapid Cross-Tab Sanity Stress (Home -> Aadhaar -> Scanner -> Print Mgr -> Projects -> Studio Hub -> Home)
      for (const tabRx of [/^Aadhaar cards/i, /^Scanner$/i, /^Print Mgr$/i, /^Projects$/i, /^Studio Hub$/i, /^Home$/i]) {
        await page.getByRole("tab", { name: tabRx }).click();
      }

      return { cspOk: true, spoofRejected: true, fakePdfRejected: true, tplSanitized: tplDomCheck, restoreBlocked: restoreBtnDisabled, pinLockoutMsg: lockErr };
    });

    // S23: Fully Bundled Offline OCR (Hindi, English, Mixed, Aadhaar, Normal Doc, Blurry, Rotated, Low-Res, Init Error, Offline Reload)
    await recordTest("S23", "Bundled Offline OCR: hin, eng, hin+eng, Aadhaar/Normal UI, blur/rot/lowres, error recovery & offline restart", async () => {
      await page.setViewportSize({ width: 1280, height: 860 });

      // Wait until Service Worker has pre-cached bundled OCR assets for true offline execution
      await page.waitForFunction(async () => {
        if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return false;
        const c = await caches.open("aadhaar-print-v2-core");
        const keys = await c.keys();
        return keys.some(r => r.url.includes("hin.traineddata.gz")) && keys.some(r => r.url.includes("eng.traineddata.gz"));
      }, { timeout: 25000 });

      // Disconnect internet completely (offline mode!) and reload app to prove post-restart offline OCR
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(".top-nav", { timeout: 10000 });

      try {
        // Generate synthetic real-world printed text PNG fixtures inside Chromium (Noto Sans Devanagari + Sans)
        const docImgs = await page.evaluate(async () => {
          const mkDoc = async (w, h, drawFn, name) => {
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = "#111111";
            drawFn(ctx, w, h);
            const blob = await new Promise(res => c.toBlob(res, "image/png"));
            return new Promise(res => {
              const fr = new FileReader();
              fr.onload = () => res({ name, dataUrl: fr.result });
              fr.readAsDataURL(blob);
            });
          };

          const eng = await mkDoc(900, 320, ctx => {
            ctx.font = "bold 44px sans-serif";
            ctx.fillText("Name: Rajesh Kumar", 60, 120);
            ctx.fillText("ID: 4829 1029 3847", 60, 200);
          }, "eng-doc.png");

          const hin = await mkDoc(920, 320, ctx => {
            ctx.font = "bold 48px 'Noto Sans Devanagari', sans-serif";
            ctx.fillText("नमस्ते भारत", 70, 125);
            ctx.fillText("आधार सेवा", 70, 215);
          }, "hin-doc.png");

          const mixed = await mkDoc(960, 340, ctx => {
            ctx.font = "bold 44px 'Noto Sans Devanagari', sans-serif";
            ctx.fillText("नाम: अमित शर्मा", 60, 120);
            ctx.font = "bold 42px sans-serif";
            ctx.fillText("Name: Amit Sharma", 60, 210);
          }, "mixed-doc.png");

          const aadhaarCard = await mkDoc(1000, 620, ctx => {
            ctx.fillStyle = "#e2e8f0";
            ctx.fillRect(40, 40, 920, 540);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(55, 55, 890, 510);
            ctx.fillStyle = "#111111";
            ctx.font = "bold 34px sans-serif";
            ctx.fillText("GOVERNMENT OF INDIA", 260, 120);
            ctx.font = "bold 42px sans-serif";
            ctx.fillText("Ramesh Verma", 260, 220);
            ctx.font = "36px sans-serif";
            ctx.fillText("DOB: 05/04/1990", 260, 300);
          }, "aadhaar-ocr.png");

          const normalDoc = await mkDoc(840, 420, ctx => {
            ctx.font = "bold 42px sans-serif";
            ctx.fillText("INVOICE 2026", 80, 130);
            ctx.fillText("Total: Rs 450", 80, 220);
          }, "normal-invoice.png");

          const blurry = await mkDoc(900, 260, ctx => {
            ctx.filter = "blur(1.4px)";
            ctx.font = "bold 48px sans-serif";
            ctx.fillText("CLEAR RECEIPT 789", 70, 150);
          }, "blurry-doc.png");

          const lowres = await mkDoc(280, 90, ctx => {
            ctx.font = "bold 20px sans-serif";
            ctx.fillText("LOW RES TEST 99", 20, 55);
          }, "lowres-doc.png");

          const rot90 = await mkDoc(300, 820, ctx => {
            ctx.save();
            ctx.translate(150, 410);
            ctx.rotate(-Math.PI / 2);
            ctx.font = "bold 44px sans-serif";
            ctx.fillText("ROTATED PAGE 90", -200, 15);
            ctx.restore();
          }, "rot90-doc.png");

          const shadowedTilted = await mkDoc(920, 440, (ctx, w, h) => {
            const g = ctx.createLinearGradient(0, 0, w, h);
            g.addColorStop(0, "#646972");
            g.addColorStop(0.55, "#b4bcc6");
            g.addColorStop(1, "#f4f6f9");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.rotate(8 * Math.PI / 180);
            ctx.fillStyle = "#111827";
            ctx.font = "bold 40px sans-serif";
            ctx.fillText("SMART ID 4829 1029 3847", -260, -25);
            ctx.fillText("DOB: 05/04/1990 PIN 302001", -260, 45);
            ctx.restore();
          }, "shadow-tilt.png");

          const upsideDown = await mkDoc(840, 260, (ctx, w, h) => {
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.rotate(Math.PI);
            ctx.font = "bold 44px sans-serif";
            ctx.fillText("UPSIDE DOWN 2026", -220, 15);
            ctx.restore();
          }, "upside-180.png");

          return { eng, hin, mixed, aadhaarCard, normalDoc, blurry, lowres, rot90, shadowedTilted, upsideDown };
        });

        const toFilePayload = (d, mime = "image/png") => ({
          name: d.name,
          mimeType: mime,
          buffer: Buffer.from(d.dataUrl.split(",")[1], "base64")
        });

        // A. Direct UI E2E on Scanner Tab (Offline post-reload!) for Hindi, English & Mixed + Copy + Searchable PDF
        await page.getByRole("tab", { name: /^Scanner$/i }).click();
        await page.waitForFunction(() => !!(window.AdahScanner && window.AdahScanner.ScannerStudio), { timeout: 10000 });
        const scanBadge = await page.locator(".pane:not(.pane-off) .studio-badge").first().textContent();
        assert(scanBadge && scanBadge.includes("Bundled Offline Ready"), "Scanner shows Bundled Offline Ready offline: " + scanBadge);

        // Run real offline Hindi OCR via UI
        await page.getByLabel("OCR Language").selectOption("hin");
        await page.locator('.pane:not(.pane-off) input[type="file"][multiple]').first().setInputFiles([toFilePayload(docImgs.hin)]);
        await page.waitForSelector(".pane:not(.pane-off) .scan-page-card", { timeout: 10000 });
        await page.getByRole("button", { name: /^Run Offline OCR$/i }).click();
        await page.waitForFunction(() => {
          const ta = document.querySelector(".pane:not(.pane-off) textarea");
          return ta && /[\u0900-\u097F]/.test(ta.value);
        }, { timeout: 35000 });
        const hinText = await page.locator(".pane:not(.pane-off) textarea").inputValue();
        assert(/[\u0900-\u097F]/.test(hinText), "Hindi Devanagari recognized offline: " + hinText);

        // Run real Mixed Hindi+English OCR cleanly
        const mixRes = await page.evaluate(async (mUrl) => {
          return window.AdahScanner.runOfflineOcrOnSource(mUrl, "hin+eng");
        }, docImgs.mixed.dataUrl);
        assert(mixRes.ok && /[\u0900-\u097F]/.test(mixRes.text) && /Amit|Sharma/i.test(mixRes.text), "Mixed Hindi+English recognized offline: " + JSON.stringify(mixRes));

        // Run real Edge Cases offline: Blurry, Low-Res Upscaled, Rotated 90deg, Shadowed+Tilted (AI Deskew+Shadow Clean), Upside-Down 180° Rescue & Init Failure Recovery
        const edgeResults = await page.evaluate(async ({ eng, blurry, lowres, rot90, shadowedTilted, upsideDown }) => {
          const engR = await window.AdahScanner.runOfflineOcrOnSource(eng.dataUrl, "eng");
          const blurR = await window.AdahScanner.runOfflineOcrOnSource(blurry.dataUrl, "eng", { enhanceMode: "enhanced" });
          const lowR = await window.AdahScanner.runOfflineOcrOnSource(lowres.dataUrl, "eng");
          const rotR = await window.AdahScanner.runOfflineOcrOnSource(rot90.dataUrl, "eng", { rotateDeg: 90 });
          const shTiltR = await window.AdahScanner.runOfflineOcrOnSource(shadowedTilted.dataUrl, "eng");
          const up180R = await window.AdahScanner.runOfflineOcrOnSource(upsideDown.dataUrl, "eng");
          const failR = await window.AdahScanner.runOfflineOcrOnSource(eng.dataUrl, "eng", {
            forceReinit: true,
            tesseract: { OEM: { LSTM_ONLY: 1 }, createWorker: async () => { throw new Error("Simulated offline init failure"); } }
          });
          // Verify recovery cleanly after init failure using real bundled worker
          const recovR = await window.AdahScanner.runOfflineOcrOnSource(eng.dataUrl, "eng", { forceReinit: true });
          return { engR, blurR, lowR, rotR, shTiltR, up180R, failR, recovR };
        }, docImgs);

        assert(edgeResults.engR.ok && /Rajesh|Kumar/i.test(edgeResults.engR.text), "English OCR offline: " + edgeResults.engR.text);
        assert(edgeResults.blurR.ok && /RECEIPT|789/i.test(edgeResults.blurR.text), "Blurry image OCR offline: " + edgeResults.blurR.text);
        assert(edgeResults.lowR.ok && /LOW|TEST|99/i.test(edgeResults.lowR.text), "Low-res upscaled OCR offline: " + edgeResults.lowR.text);
        assert(edgeResults.rotR.ok && /ROTATED|PAGE|90/i.test(edgeResults.rotR.text), "Rotated 90deg OCR offline: " + edgeResults.rotR.text);
        assert(edgeResults.shTiltR.ok && /SMART|4829|1990|302001/i.test(edgeResults.shTiltR.text) && edgeResults.shTiltR.fields && edgeResults.shTiltR.fields.length >= 2, "Shadowed & tilted 8deg OCR auto-deskews, cleans & extracts smart fields offline: " + JSON.stringify(edgeResults.shTiltR));
        assert(edgeResults.up180R.ok && /UPSIDE|DOWN|2026/i.test(edgeResults.up180R.text), "Upside-down 180deg OCR auto-rescues orientation offline: " + JSON.stringify(edgeResults.up180R));
        assert(!edgeResults.failR.ok && edgeResults.failR.status === "INIT_FAILED" && edgeResults.failR.text === "", "Init failure returns clear failure without fake output");
        assert(edgeResults.recovR.ok && /Rajesh|Kumar/i.test(edgeResults.recovR.text), "Worker recovers cleanly after init failure");

        // Also test Scanner AI Fix (Cut+Tilt) button & Smart Fields UI directly on shadowed/tilted scan
        await page.locator('.pane:not(.pane-off) input[type="file"][multiple]').first().setInputFiles([toFilePayload(docImgs.shadowedTilted)]);
        await page.waitForFunction(() => document.querySelectorAll(".pane:not(.pane-off) .scan-page-card").length >= 2, { timeout: 10000 });
        await page.getByLabel("OCR Language").selectOption("eng");
        await page.getByRole("button", { name: /^Run Offline OCR$/i }).click();
        await page.waitForFunction(() => {
          const panel = document.querySelector(".pane:not(.pane-off)");
          return panel && /Aadhaar No\.|DOB|PIN Code/i.test(panel.innerText || "");
        }, { timeout: 35000 });

        // B. Aadhaar Print UI OCR Integration Offline
        await page.getByRole("tab", { name: /Aadhaar cards/i }).click();
        await page.getByRole("tab", { name: /ID Cards/i }).click();
        const resetA = page.locator(".pane:not(.pane-off)").getByRole("button", { name: /^Reset$/i });
        if (await resetA.isEnabled()) await resetA.click();
        await page.getByLabel("Select Aadhaar card photos").setInputFiles([toFilePayload(docImgs.aadhaarCard)]);
        await page.waitForSelector(".slot.has", { timeout: 10000 });
        await page.locator('.slot.has[data-i="0"]').click();
        const cardTabBtn = page.getByRole("tab", { name: /Card \d+ Tools|Selected Card/i });
        if ((await cardTabBtn.getAttribute("aria-selected")) !== "true") await cardTabBtn.click();
        await page.getByRole("button", { name: /OCR Extract Text/i }).click();
        await page.waitForFunction(() => {
          const ta = document.querySelector('textarea[aria-label="Inline extracted OCR text"]');
          return ta && /Ramesh|Verma|INDIA/i.test(ta.value);
        }, { timeout: 30000 });
        const aOcrVal = await page.getByLabel("Inline extracted OCR text").inputValue();
        await page.getByLabel("Inline extracted OCR text").fill(aOcrVal + " [Edited]");
        await page.getByRole("button", { name: /\+ Add to Print Sheet/i }).click();
        await page.waitForFunction(() => Array.from(document.querySelectorAll(".sheet .tx")).some(e => /Edited/.test(e.innerText)), { timeout: 5000 });

        // C. Normal Print UI OCR Integration Offline (Ordinary Document, Zero Aadhaar Restrictions)
        await page.getByRole("tab", { name: /Normal print/i }).click();
        const resetN = page.locator(".pane:not(.pane-off)").getByRole("button", { name: /^Reset$/i });
        if (await resetN.isEnabled()) await resetN.click();
        await page.getByLabel("Select Normal print photos").setInputFiles([toFilePayload(docImgs.normalDoc)]);
        await page.waitForSelector(".ncell", { timeout: 10000 });
        await page.locator('.ncell[data-ni="0"]').click();
        const npToolsBtn = page.getByRole("tab", { name: /Photo \d+ Tools|Selected Photo/i });
        if ((await npToolsBtn.getAttribute("aria-selected")) !== "true") await npToolsBtn.click();
        await page.getByRole("button", { name: /OCR Extract Text/i }).click();
        await page.waitForFunction(() => {
          const ta = document.querySelector('textarea[aria-label="Inline extracted OCR text"]');
          return ta && /INVOICE|2026|450/i.test(ta.value);
        }, { timeout: 30000 });
        await page.getByRole("button", { name: /Copy Text/i }).click();
        await page.getByRole("button", { name: /\+ Add to Print Sheet/i }).click();
        await page.waitForFunction(() => Array.from(document.querySelectorAll(".npage .tx")).some(e => /INVOICE|450/i.test(e.innerText)), { timeout: 5000 });

        await page.screenshot({ path: path.join(SHOT_DIR, PHASE, "30-offline-ocr-bundled.png") });

        return {
          hinText: hinText.slice(0, 60),
          mixText: mixRes.text.slice(0, 60),
          engOk: true,
          blurOk: true,
          lowResOk: true,
          rot90Ok: true,
          initFailHandled: true,
          aadhaarOcrOk: true,
          normalOcrOk: true
        };
      } finally {
        await context.setOffline(false);
      }
    });

    // S10: Performance Metrics & Memory Check
    await recordTest("S10", "Performance metrics (heap, long tasks, paint timings)", async () => {
      const perf = await page.evaluate(() => {
        const mem = performance.memory ? {
          usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(2),
          totalMB: +(performance.memory.totalJSHeapSize / 1048576).toFixed(2)
        } : null;
        return {
          mem,
          adahPerf: window.__ADAH_PERF__ || null,
          blobStats: window.__blobStats ? {
            created: window.__blobStats.created,
            revoked: window.__blobStats.revoked,
            live: window.__blobStats.live.size
          } : null
        };
      });
      return perf;
    });

    // Summary checks for console errors, page errors, rendering warnings & external requests
    await recordTest("S8", "Zero console errors, page errors, rendering warnings, and external requests", async () => {
      assert.strictEqual(consoleErrors.length, 0, "Console errors: " + JSON.stringify(consoleErrors) + " | Failed requests: " + JSON.stringify(failedRequests));
      assert.strictEqual(pageErrors.length, 0, "Page errors: " + JSON.stringify(pageErrors));
      assert.strictEqual(externalRequests.length, 0, "External requests: " + JSON.stringify(externalRequests));
      const canvasWarns = consoleLogs.filter(l => l.text.includes("willReadFrequently"));
      const domPwdWarns = consoleLogs.filter(l => l.text.includes("Password field is not contained in a form") || l.text.includes("Password forms should have"));
      const helveticaWarns = consoleLogs.filter(l => l.text.includes("Cannot load system font") || l.text.includes("fetchStandardFontData"));
      assert.strictEqual(canvasWarns.length, 0, "Canvas2D willReadFrequently warnings: " + JSON.stringify(canvasWarns));
      assert.strictEqual(domPwdWarns.length, 0, "DOM password form warnings: " + JSON.stringify(domPwdWarns));
      assert.strictEqual(helveticaWarns.length, 0, "Helvetica system font warnings: " + JSON.stringify(helveticaWarns));
      return {
        failedRequests,
        totalConsoleMessages: consoleLogs.length,
        tessConfigWarns: tessConfigWarns.length,
        canvasWarns: canvasWarns.length,
        domPwdWarns: domPwdWarns.length,
        helveticaWarns: helveticaWarns.length
      };
    });

  } finally {
    await browser.close();
    srv.close();
  }

  const report = {
    phase: PHASE,
    timestamp: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      browserVersion: browserVer,
      executablePath: exe || "playwright-managed",
      playwrightPackage: path.basename(path.dirname(PW_RESOLVED))
    },
    results,
    consoleCount: consoleLogs.length,
    consoleErrors,
    pageErrors,
    networkRequestsCount: requestedUrls.length,
    failedRequests,
    externalRequests
  };
  fs.writeFileSync(path.join(ARTIFACT_DIR, `e2e-${PHASE}.json`), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(ARTIFACT_DIR, `console-${PHASE}.json`), JSON.stringify(consoleLogs, null, 2));
  fs.writeFileSync(path.join(ARTIFACT_DIR, `network-${PHASE}.json`), JSON.stringify(requestedUrls, null, 2));
  const fails = results.filter(r => r.status === "FAIL");
  console.log(`\nE2E SUMMARY (${PHASE}): ${results.length - fails.length}/${results.length} passed, ${fails.length} failed`);
  if (fails.length) process.exitCode = 1;
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
