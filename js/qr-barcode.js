(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahCodes = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useRef, useMemo } = React || {};
  const PDF = root.AdahPDF;
  const ImgOps = root.AdahImg;
  const I = (root.AdahState && root.AdahState.I) || {};

  function safeHexColor(c, fallback) {
    return /^#[0-9a-f]{6}$/i.test(String(c || "").trim()) ? String(c).trim() : (fallback || "#000000");
  }

  function escapeXml(str) {
    return String(str || "")
      .replace(/[\x00-\x1f\x7f]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  // ===== GF(256) REED-SOLOMON & ISO/IEC 18004 QR GENERATOR (VERSIONS 1..6, BYTE MODE) =====
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsCompute(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // [ver, ecc]: [totalDataCodewords, ecPerBlock, numBlocksGroup1, dataCodewordsGroup1, alignPos]
  // Covers Version 1..6 (up to 134 UTF-8 bytes at L, 106 at M, 74 at Q, 58 at H)
  const QR_TABLE = {
    1: { L: [19, 7, 1, 19], M: [16, 10, 1, 16], Q: [13, 13, 1, 13], H: [9, 17, 1, 9], align: [] },
    2: { L: [34, 10, 1, 34], M: [28, 16, 1, 28], Q: [22, 22, 1, 22], H: [16, 28, 1, 16], align: [6, 18] },
    3: { L: [55, 15, 1, 55], M: [44, 26, 1, 44], Q: [34, 18, 2, 17], H: [26, 22, 2, 13], align: [6, 22] },
    4: { L: [80, 20, 1, 80], M: [64, 18, 2, 32], Q: [48, 26, 2, 24], H: [36, 16, 4, 9], align: [6, 26] },
    5: { L: [108, 26, 1, 108], M: [86, 24, 2, 43], Q: [62, 18, 2, 15, 2, 16], H: [46, 22, 2, 11, 2, 12], align: [6, 30] },
    6: { L: [136, 18, 2, 68], M: [108, 16, 4, 27], Q: [76, 24, 4, 19], H: [60, 28, 4, 15], align: [6, 34] }
  };

  function encodeQrMatrix(text, eccLevel) {
    const ecc = ["L", "M", "Q", "H"].includes(eccLevel) ? eccLevel : "M";
    const utf8 = typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(String(text || ""))
      : Uint8Array.from(Array.from(String(text || "")).map(c => c.charCodeAt(0) & 255));
    if (!utf8.length) throw new Error("QR payload cannot be empty.");

    let ver = 0;
    for (let v = 1; v <= 6; v++) {
      const cap = QR_TABLE[v][ecc][0];
      // 4 bits mode + 8 bits length = 12 bits + 4 bits terminator = 2 bytes overhead
      if (utf8.length + 2 <= cap) { ver = v; break; }
    }
    if (!ver) throw new Error("Payload too long for V1-V6 offline QR at ECC " + ecc + " (max ~" + (QR_TABLE[6][ecc][0] - 2) + " bytes). Use lower ECC or shorter text.");

    const spec = QR_TABLE[ver][ecc];
    const totalData = spec[0];
    const ecPerBlock = spec[1];
    const bits = [];
    const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushBits(4, 4); // Byte mode indicator
    pushBits(utf8.length, 8);
    for (let i = 0; i < utf8.length; i++) pushBits(utf8[i], 8);
    for (let i = 0; i < 4 && bits.length < totalData * 8; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const pads = [0xec, 0x11];
    let pi = 0;
    while (bits.length < totalData * 8) { pushBits(pads[pi++ % 2], 8); }

    const codewords = new Uint8Array(totalData);
    for (let i = 0; i < totalData; i++) {
      let b = 0;
      for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
      codewords[i] = b;
    }

    const g1Blocks = spec[2], g1Data = spec[3], g2Blocks = spec[4] || 0, g2Data = spec[5] || 0;
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1Blocks; b++) {
      const sl = codewords.slice(offset, offset + g1Data); offset += g1Data;
      dataBlocks.push(sl);
      ecBlocks.push(rsCompute(sl, ecPerBlock));
    }
    for (let b = 0; b < g2Blocks; b++) {
      const sl = codewords.slice(offset, offset + g2Data); offset += g2Data;
      dataBlocks.push(sl);
      ecBlocks.push(rsCompute(sl, ecPerBlock));
    }

    const interleaved = [];
    const maxD = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxD; i++) {
      for (let b = 0; b < dataBlocks.length; b++) if (i < dataBlocks[b].length) interleaved.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) interleaved.push(ecBlocks[b][i]);
    }

    const size = 17 + ver * 4;
    const mods = Array.from({ length: size }, () => new Int8Array(size)); // 0=empty, 1=black, -1=white
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mods[r][c] = dark ? 1 : -1;
      isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setFunc(r, c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }
    setFunc(size - 8, 8, true);

    const align = QR_TABLE[ver].align;
    for (const ar of align) {
      for (const ac of align) {
        if ((ar < 9 && ac < 9) || (ar < 9 && ac >= size - 9) || (ar >= size - 9 && ac < 9)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format strips
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      if (i < 7) setFunc(size - 1 - i, 8, false);
    }

    const bitStream = [];
    for (const cw of interleaved) {
      for (let i = 7; i >= 0; i--) bitStream.push((cw >> i) & 1);
    }
    while (bitStream.length < size * size) bitStream.push(0);

    // Zigzag placement using mask 0 ((r + c) % 2 === 0)
    let bitIdx = 0;
    let dirUp = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = dirUp ? (size - 1 - step) : step;
        for (const dc of [0, -1]) {
          const c = col + dc;
          if (!isFunc[r][c]) {
            const rawBit = bitStream[bitIdx++] || 0;
            const masked = rawBit ^ ((r + c) % 2 === 0 ? 1 : 0);
            mods[r][c] = masked ? 1 : -1;
          }
        }
      }
      dirUp = !dirUp;
    }

    // Format string for ECC + Mask 0 (BCH(15,5) + 0x5412)
    const fmtMap = { L: 0b01000, M: 0b00000, Q: 0b11000, H: 0b10000 };
    let dataFmt = fmtMap[ecc] << 10;
    let rem = dataFmt;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= (0x537 << (i - 10));
    }
    const fmtBits = (dataFmt | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) {
      const bit = !!((fmtBits >> i) & 1);
      setFunc(8, i, bit);
      setFunc(size - 1 - i, 8, bit);
    }
    setFunc(8, 7, !!((fmtBits >> 6) & 1));
    setFunc(size - 7, 8, !!((fmtBits >> 6) & 1));
    setFunc(8, 8, !!((fmtBits >> 7) & 1));
    setFunc(8, size - 8, !!((fmtBits >> 7) & 1));
    setFunc(7, 8, !!((fmtBits >> 8) & 1));
    setFunc(8, size - 7, !!((fmtBits >> 8) & 1));
    for (let i = 9; i <= 14; i++) {
      const bit = !!((fmtBits >> i) & 1);
      setFunc(14 - i, 8, bit);
      setFunc(8, size - 15 + i, bit);
    }

    return {
      version: ver,
      ecc,
      size,
      matrix: mods.map(row => Array.from(row, v => v === 1 ? 1 : 0))
    };
  }

  // ===== STRICT BARCODE ENCODERS (EAN-13, EAN-8, UPC-A, CODE 39, CODE 128B) =====
  const EAN_L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
  const EAN_G = ["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
  const EAN_R = ["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
  const EAN_PARITY = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];

  function computeGtinCheckDigit(digits) {
    let sum = 0;
    const len = digits.length;
    for (let i = 0; i < len; i++) {
      const weight = ((len - i) % 2 === 1) ? 3 : 1;
      sum += Number(digits[i]) * weight;
    }
    return String((10 - (sum % 10)) % 10);
  }

  const CODE39_MAP = {
    "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn", "4": "nnnwwnnnw",
    "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw", "8": "wnnwnnwnn", "9": "nnwwnnwnn",
    "A": "wnnnnwnnw", "B": "nnwnnwnnw", "C": "wnwnnwnnn", "D": "nnnnwwnnw", "E": "wnnnwwnnn",
    "F": "nnwnwwnnn", "G": "nnnnnwwnw", "H": "wnnnnwwnn", "I": "nnwnnwwnn", "J": "nnnnwwwnn",
    "K": "wnnnnnnww", "L": "nnwnnnnww", "M": "wnwnnnnwn", "N": "nnnnwnnww", "O": "wnnnwnnwn",
    "P": "nnwnwnnwn", "Q": "nnnnnnwww", "R": "wnnnnnwwn", "S": "nnwnnnwwn", "T": "nnnnwnwwn",
    "U": "wwnnnnnnw", "V": "nwwnnnnnw", "W": "wwwnnnnnn", "X": "nwnnwnnnw", "Y": "wwnnwnnnn",
    "Z": "nwwnwnnnn", "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "$": "nwnwnwnnn",
    "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn"
  };

  const CODE128_PATTERNS = [
    "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
    "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
    "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
    "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
    "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
    "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
    "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
    "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
    "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
    "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
    "114131","311141","411131","211412","211214","211232","2331112"
  ];

  function encodeBarcode(format, rawInput) {
    const val = String(rawInput || "").trim();
    if (!val) throw new Error("Barcode value cannot be empty.");

    if (format === "EAN-13") {
      if (!/^\d{12,13}$/.test(val)) throw new Error("EAN-13 requires 12 or 13 numeric digits.");
      const base = val.slice(0, 12);
      const chk = computeGtinCheckDigit(base);
      if (val.length === 13 && val[12] !== chk) throw new Error("Invalid EAN-13 check digit (expected " + chk + ").");
      const full = base + chk;
      const parity = EAN_PARITY[Number(full[0])];
      let bits = "101";
      for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(full[i])];
      bits += "01010";
      for (let i = 7; i <= 12; i++) bits += EAN_R[Number(full[i])];
      bits += "101";
      return { format, value: full, bits };
    }

    if (format === "EAN-8") {
      if (!/^\d{7,8}$/.test(val)) throw new Error("EAN-8 requires 7 or 8 numeric digits.");
      const base = val.slice(0, 7);
      const chk = computeGtinCheckDigit(base);
      if (val.length === 8 && val[7] !== chk) throw new Error("Invalid EAN-8 check digit (expected " + chk + ").");
      const full = base + chk;
      let bits = "101";
      for (let i = 0; i < 4; i++) bits += EAN_L[Number(full[i])];
      bits += "01010";
      for (let i = 4; i < 8; i++) bits += EAN_R[Number(full[i])];
      bits += "101";
      return { format, value: full, bits };
    }

    if (format === "UPC-A") {
      if (!/^\d{11,12}$/.test(val)) throw new Error("UPC-A requires 11 or 12 numeric digits.");
      const base = val.slice(0, 11);
      const chk = computeGtinCheckDigit(base);
      if (val.length === 12 && val[11] !== chk) throw new Error("Invalid UPC-A check digit (expected " + chk + ").");
      const full = base + chk;
      let bits = "101";
      for (let i = 0; i < 6; i++) bits += EAN_L[Number(full[i])];
      bits += "01010";
      for (let i = 6; i < 12; i++) bits += EAN_R[Number(full[i])];
      bits += "101";
      return { format, value: full, bits };
    }

    if (format === "Code 39") {
      const upper = val.toUpperCase();
      if (!/^[0-9A-Z\-. $/+%]+$/.test(upper)) throw new Error("Code 39 accepts A-Z, 0-9, and - . $ / + % space only.");
      const wrapped = "*" + upper + "*";
      let bits = "";
      for (let i = 0; i < wrapped.length; i++) {
        const pat = CODE39_MAP[wrapped[i]];
        for (let k = 0; k < pat.length; k++) {
          const isBar = k % 2 === 0;
          const run = pat[k] === "w" ? 3 : 1;
          bits += (isBar ? "1" : "0").repeat(run);
        }
        if (i < wrapped.length - 1) bits += "0";
      }
      return { format, value: upper, bits };
    }

    if (format === "Code 128") {
      for (let i = 0; i < val.length; i++) {
        const code = val.charCodeAt(i);
        if (code < 32 || code > 127) throw new Error("Code 128 Set B supports printable ASCII (32-127) only.");
      }
      const indices = [104]; // Start Code B
      let checkSum = 104;
      for (let i = 0; i < val.length; i++) {
        const cIdx = val.charCodeAt(i) - 32;
        indices.push(cIdx);
        checkSum += cIdx * (i + 1);
      }
      indices.push(checkSum % 103);
      indices.push(106); // Stop
      let bits = "";
      for (const idx of indices) {
        const pat = CODE128_PATTERNS[idx];
        for (let j = 0; j < pat.length; j++) {
          bits += (j % 2 === 0 ? "1" : "0").repeat(Number(pat[j]));
        }
      }
      return { format, value: val, bits };
    }

    throw new Error("Unsupported barcode format: " + format);
  }

  function hexLuminance(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return 0;
    const n = parseInt(m[1], 16);
    const lin = c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  }

  function checkContrastRatio(fgHex, bgHex) {
    const l1 = hexLuminance(fgHex), l2 = hexLuminance(bgHex);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
  }

  function QrBarcodeStudio() {
    const [tabMode, setTabMode] = useState("qr");
    const [qrKind, setQrKind] = useState("url");
    const [qrText, setQrText] = useState("https://example.org");
    const [wifiSsid, setWifiSsid] = useState("PrintShopWiFi");
    const [wifiPass, setWifiPass] = useState("12345678");
    const [wifiSec, setWifiSec] = useState("WPA");
    const [vName, setVName] = useState("Print Studio");
    const [vPhone, setVPhone] = useState("+919000000000");
    const [vEmail, setVEmail] = useState("hello@example.org");
    const [ecc, setEcc] = useState("Q");
    const [fgColor, setFgColor] = useState("#0f172a");
    const [bgColor, setBgColor] = useState("#ffffff");
    const [logoSrc, setLogoSrc] = useState("");
    const [logoScalePct, setLogoScalePct] = useState(18);
    const [barFmt, setBarFmt] = useState("Code 128");
    const [barVal, setBarVal] = useState("STUDIO-2026");
    const [barShowText, setBarShowText] = useState(true);
    const [sheetCount, setSheetCount] = useState(6);
    const [batchText, setBatchText] = useState("");
    const [errMsg, setErrMsg] = useState("");
    const logoInp = useRef(null);

    const effectivePayload = useMemo(() => {
      if (qrKind === "wifi") return `WIFI:T:${wifiSec};S:${wifiSsid};P:${wifiPass};;`;
      if (qrKind === "email") return `mailto:${qrText.trim()}`;
      if (qrKind === "phone") return `tel:${qrText.trim()}`;
      if (qrKind === "vcard") return `BEGIN:VCARD\nVERSION:3.0\nN:${vName}\nTEL:${vPhone}\nEMAIL:${vEmail}\nEND:VCARD`;
      return qrText;
    }, [qrKind, qrText, wifiSsid, wifiPass, wifiSec, vName, vPhone, vEmail]);

    const contrastRatio = checkContrastRatio(fgColor, bgColor);
    const logoWarning = logoSrc && (ecc === "L" || (ecc === "M" && logoScalePct > 14) || logoScalePct > 24)
      ? "Warning: Center logo may impair QR scannability — use ECC Q/H and keep logo <= 20%."
      : "";

    const qrResult = useMemo(() => {
      if (tabMode !== "qr") return null;
      try {
        return { ok: true, data: encodeQrMatrix(effectivePayload, ecc) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }, [tabMode, effectivePayload, ecc]);

    const barResult = useMemo(() => {
      if (tabMode !== "barcode") return null;
      try {
        return { ok: true, data: encodeBarcode(barFmt, barVal) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }, [tabMode, barFmt, barVal]);

    const batchItems = useMemo(() => {
      const lines = batchText.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 24);
      return lines.map(line => {
        try {
          if (tabMode === "qr") return { label: line, ok: true, qr: encodeQrMatrix(line, ecc) };
          return { label: line, ok: true, bar: encodeBarcode(barFmt, line) };
        } catch (e) {
          return { label: line, ok: false, error: e.message };
        }
      });
    }, [batchText, tabMode, ecc, barFmt]);

    const buildCodeSvgString = () => {
      const safeFg = safeHexColor(fgColor, "#0f172a");
      const safeBg = safeHexColor(bgColor, "#ffffff");
      if (tabMode === "qr" && qrResult && qrResult.ok) {
        const q = qrResult.data;
        const qz = 4;
        const dim = q.size + qz * 2;
        let rects = `<rect width="${dim}" height="${dim}" fill="${safeBg}"/>`;
        for (let r = 0; r < q.size; r++) {
          for (let c = 0; c < q.size; c++) {
            if (q.matrix[r][c]) rects += `<rect x="${c + qz}" y="${r + qz}" width="1" height="1" fill="${safeFg}"/>`;
          }
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="320" height="320" shape-rendering="crispEdges">${rects}</svg>`;
      }
      if (tabMode === "barcode" && barResult && barResult.ok) {
        const b = barResult.data;
        const bw = b.bits.length + 20;
        let bars = `<rect width="${bw}" height="90" fill="${safeBg}"/>`;
        for (let i = 0; i < b.bits.length; i++) {
          if (b.bits[i] === "1") bars += `<rect x="${i + 10}" y="8" width="1" height="62" fill="${safeFg}"/>`;
        }
        if (barShowText) {
          bars += `<text x="${bw / 2}" y="83" text-anchor="middle" font-family="monospace" font-size="11" fill="${safeFg}">${escapeXml(b.value)}</text>`;
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bw} 90" width="380" height="120" shape-rendering="crispEdges">${bars}</svg>`;
      }
      return "";
    };

    const renderSingleCanvas = () => {
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      if (tabMode === "qr" && qrResult && qrResult.ok) {
        const q = qrResult.data;
        const scale = 10, qz = 4;
        const dim = (q.size + qz * 2) * scale;
        c.width = dim; c.height = dim;
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, dim, dim);
        ctx.fillStyle = fgColor;
        for (let r = 0; r < q.size; r++) {
          for (let col = 0; col < q.size; col++) {
            if (q.matrix[r][col]) ctx.fillRect((col + qz) * scale, (r + qz) * scale, scale, scale);
          }
        }
        return c;
      }
      if (tabMode === "barcode" && barResult && barResult.ok) {
        const b = barResult.data;
        const mW = 3, pad = 20;
        c.width = b.bits.length * mW + pad * 2;
        c.height = 140;
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = fgColor;
        for (let i = 0; i < b.bits.length; i++) {
          if (b.bits[i] === "1") ctx.fillRect(pad + i * mW, 14, mW, 96);
        }
        if (barShowText) {
          ctx.font = "bold 16px monospace";
          ctx.textAlign = "center";
          ctx.fillText(b.value, c.width / 2, 130);
        }
        return c;
      }
      return null;
    };

    const downloadSvg = () => {
      const svg = buildCodeSvgString();
      if (!svg) return;
      const blob = new Blob([svg], { type: "image/svg+xml" });
      const u = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = u; a.download = (tabMode === "qr" ? "qrcode" : "barcode-" + barFmt.toLowerCase()) + ".svg";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 8000);
    };

    const downloadPng = () => {
      const c = renderSingleCanvas();
      if (!c) return;
      c.toBlob(blob => {
        if (!blob) return;
        const u = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = u; a.download = (tabMode === "qr" ? "qrcode" : "barcode") + ".png";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(u), 8000);
      }, "image/png");
    };

    const downloadSheetPdf = async () => {
      if (!PDF) return;
      const single = renderSingleCanvas();
      if (!single) return;
      const c = document.createElement("canvas");
      c.width = 2100; c.height = 2970; // 254 DPI A4
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      const count = Math.max(1, Math.min(24, sheetCount));
      const cols = tabMode === "qr" ? 3 : 2;
      const pad = 110, gap = 60;
      const cellW = Math.floor((c.width - 2 * pad - (cols - 1) * gap) / cols);
      const cellH = tabMode === "qr" ? cellW : Math.round(cellW * 0.42);
      for (let i = 0; i < count; i++) {
        const col = i % cols, row = Math.floor(i / cols);
        const x = pad + col * (cellW + gap);
        const y = pad + row * (cellH + gap);
        if (y + cellH > c.height - 60) break;
        const sc = Math.min(cellW / single.width, cellH / single.height);
        const dw = single.width * sc, dh = single.height * sc;
        ctx.drawImage(single, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
      }
      const jpgBlob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.93));
      const bytes = await PDF.buildPdfFromJpegs([{ width: c.width, height: c.height, jpegBytes: new Uint8Array(await jpgBlob.arrayBuffer()) }]);
      PDF.downloadPdfBytes(bytes, (tabMode === "qr" ? "qr-sheet" : "barcode-sheet") + ".pdf");
    };

    return h("div", { className: "studio-panel" },
      h("input", {
        type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, ref: logoInp,
        onChange: async e => {
          const f = e.target.files[0]; e.target.value = "";
          if (!f) return;
          if (ImgOps && ImgOps.isSafeRasterFile && !(await ImgOps.isSafeRasterFile(f))) {
            setErrMsg("Only safe raster PNG/JPG/WebP logo images allowed.");
            return;
          }
          const u = URL.createObjectURL(f);
          if (logoSrc && logoSrc.startsWith("blob:")) try { URL.revokeObjectURL(logoSrc); } catch (er) {}
          setLogoSrc(u);
        }
      }),
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 } },
        h("div", { className: "btn-group" },
          h("button", { className: "sm " + (tabMode === "qr" ? "p" : ""), onClick: () => setTabMode("qr") }, "QR Code Studio"),
          h("button", { className: "sm " + (tabMode === "barcode" ? "p" : ""), onClick: () => setTabMode("barcode") }, "Barcode Generator")
        ),
        h("div", { className: "btns" },
          h("button", { className: "sm", onClick: downloadSvg, disabled: !(tabMode === "qr" ? (qrResult && qrResult.ok) : (barResult && barResult.ok)) }, "Export SVG"),
          h("button", { className: "sm", onClick: downloadPng, disabled: !(tabMode === "qr" ? (qrResult && qrResult.ok) : (barResult && barResult.ok)) }, "Export PNG"),
          h("button", { className: "sm p", onClick: downloadSheetPdf, disabled: !(tabMode === "qr" ? (qrResult && qrResult.ok) : (barResult && barResult.ok)) }, "Print Sheet PDF")
        )
      ),

      errMsg && h("div", { className: "alert-bar" }, errMsg),
      contrastRatio < 3 && h("div", { className: "alert-bar" }, "Low contrast (" + contrastRatio + ":1) — choose darker foreground or lighter background for reliable scanning."),
      logoWarning && tabMode === "qr" && h("div", { className: "alert-bar" }, logoWarning),

      tabMode === "qr" ? h("div", { className: "pm-grid" },
        h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
          h("div", { className: "ctrl", style: { borderTop: "none" } },
            h("label", { className: "pdf-field" },
              h("span", null, "Type:"),
              h("select", { value: qrKind, onChange: e => setQrKind(e.target.value) },
                h("option", { value: "url" }, "URL / Plain Text"),
                h("option", { value: "wifi" }, "Wi-Fi Network"),
                h("option", { value: "vcard" }, "vCard Contact"),
                h("option", { value: "email" }, "Email"),
                h("option", { value: "phone" }, "Phone")
              )
            ),
            h("label", { className: "pdf-field" },
              h("span", null, "ECC:"),
              h("select", { value: ecc, onChange: e => setEcc(e.target.value) },
                h("option", { value: "L" }, "L (7%)"),
                h("option", { value: "M" }, "M (15%)"),
                h("option", { value: "Q" }, "Q (25%)"),
                h("option", { value: "H" }, "H (30%)")
              )
            )
          ),
          qrKind === "wifi" ? h("div", { className: "ctrl" },
            h("input", { type: "text", value: wifiSsid, placeholder: "Wi-Fi SSID", onChange: e => setWifiSsid(e.target.value) }),
            h("input", { type: "text", value: wifiPass, placeholder: "Password", onChange: e => setWifiPass(e.target.value) }),
            h("select", { value: wifiSec, onChange: e => setWifiSec(e.target.value) },
              h("option", { value: "WPA" }, "WPA/WPA2"), h("option", { value: "WEP" }, "WEP"), h("option", { value: "nopass" }, "Open")
            )
          ) : qrKind === "vcard" ? h("div", { className: "ctrl" },
            h("input", { type: "text", value: vName, placeholder: "Name", onChange: e => setVName(e.target.value) }),
            h("input", { type: "text", value: vPhone, placeholder: "Phone", onChange: e => setVPhone(e.target.value) }),
            h("input", { type: "text", value: vEmail, placeholder: "Email", onChange: e => setVEmail(e.target.value) })
          ) : h("textarea", { rows: 2, value: qrText, placeholder: "Enter URL, text, phone or email", onChange: e => setQrText(e.target.value) }),

          h("div", { className: "ctrl" },
            h("span", null, "FG:"),
            h("input", { type: "color", value: fgColor, onChange: e => setFgColor(e.target.value) }),
            h("span", null, "BG:"),
            h("input", { type: "color", value: bgColor, onChange: e => setBgColor(e.target.value) }),
            h("span", null, "Copies:"),
            h("input", { type: "number", min: 1, max: 24, value: sheetCount, style: { width: 64 }, onChange: e => setSheetCount(Math.max(1, Math.min(24, +e.target.value || 1))) }),
            h("button", { className: "sm", onClick: () => logoInp.current && logoInp.current.click() }, "Add Logo"),
            logoSrc && h("button", { className: "sm danger", onClick: () => setLogoSrc("") }, "Remove Logo")
          ),
          logoSrc && h("div", { className: "ctrl" },
            h("span", null, "Logo Size: " + logoScalePct + "%"),
            h("input", { type: "range", min: 10, max: 30, value: logoScalePct, onChange: e => setLogoScalePct(+e.target.value) })
          )
        ),

        h("div", { style: { textAlign: "center", padding: 12, background: "var(--surface2)", borderRadius: 12, border: "1px solid var(--line)" } },
          qrResult && qrResult.ok ? (() => {
            const q = qrResult.data;
            const sz = q.size + 8;
            return h("div", { style: { display: "inline-block", position: "relative" } },
              h("svg", { viewBox: "0 0 " + sz + " " + sz, width: 196, height: 196, shapeRendering: "crispEdges", style: { borderRadius: 8 } },
                h("rect", { width: sz, height: sz, fill: bgColor }),
                q.matrix.map((row, r) => row.map((v, col) => v ? h("rect", { key: r + "_" + col, x: col + 4, y: r + 4, width: 1, height: 1, fill: fgColor }) : null))
              ),
              logoSrc && h("img", { src: logoSrc, alt: "Center logo", style: { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", width: logoScalePct + "%", height: logoScalePct + "%", objectFit: "contain", background: bgColor, padding: 2, borderRadius: 4 } }),
              h("div", { className: "note" }, "QR v" + q.version + " (" + q.size + "×" + q.size + ") · ECC " + q.ecc + " · Contrast " + contrastRatio + ":1")
            );
          })() : h("div", { className: "alert-bar" }, (qrResult && qrResult.error) || "Invalid payload")
        )
      ) : h("div", { className: "pm-grid" },
        h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
          h("div", { className: "ctrl", style: { borderTop: "none" } },
            h("label", { className: "pdf-field" },
              h("span", null, "Format:"),
              h("select", { value: barFmt, onChange: e => setBarFmt(e.target.value) },
                ["Code 128", "Code 39", "EAN-13", "EAN-8", "UPC-A"].map(f => h("option", { key: f, value: f }, f))
              )
            ),
            h("label", { className: "chk" }, h("input", { type: "checkbox", checked: barShowText, onChange: e => setBarShowText(e.target.checked) }), "Human Text")
          ),
          h("input", { type: "text", value: barVal, "aria-label": "Barcode data", placeholder: "Enter barcode data", onChange: e => setBarVal(e.target.value) }),
          h("div", { className: "ctrl" },
            h("span", null, "FG:"), h("input", { type: "color", value: fgColor, onChange: e => setFgColor(e.target.value) }),
            h("span", null, "BG:"), h("input", { type: "color", value: bgColor, onChange: e => setBgColor(e.target.value) }),
            h("span", null, "Sheet qty:"),
            h("input", { type: "number", min: 1, max: 24, value: sheetCount, style: { width: 64 }, onChange: e => setSheetCount(Math.max(1, Math.min(24, +e.target.value || 1))) })
          )
        ),
        h("div", { style: { textAlign: "center", padding: 12, background: "var(--surface2)", borderRadius: 12, border: "1px solid var(--line)" } },
          barResult && barResult.ok ? (() => {
            const b = barResult.data;
            const bw = b.bits.length + 20;
            return h(React.Fragment, null,
              h("svg", { viewBox: "0 0 " + bw + " 90", width: "100%", height: 110, shapeRendering: "crispEdges" },
                h("rect", { width: bw, height: 90, fill: bgColor }),
                Array.from(b.bits).map((bit, i) => bit === "1" ? h("rect", { key: i, x: i + 10, y: 8, width: 1, height: 62, fill: fgColor }) : null),
                barShowText && h("text", { x: bw / 2, y: 83, textAnchor: "middle", fontFamily: "monospace", fontSize: 11, fill: fgColor }, b.value)
              ),
              h("div", { className: "note" }, b.format + " · Validated value: " + b.value)
            );
          })() : h("div", { className: "alert-bar" }, (barResult && barResult.error) || "Invalid barcode input")
        )
      ),

      h("div", { className: "ctrl", style: { flexDirection: "column", alignItems: "stretch" } },
        h("strong", { style: { fontSize: 12.5 } }, "Batch Validation & Preview (1 value per line):"),
        h("textarea", { rows: 2, value: batchText, placeholder: "Paste multiple values (one per line) to validate and inspect batch codes...", onChange: e => setBatchText(e.target.value) }),
        batchItems.length > 0 && h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6 } },
          batchItems.map((it, i) => h("span", { key: i, className: "studio-badge " + (it.ok ? "ok" : "blocked") }, it.label + (it.ok ? " ✓" : " (" + it.error + ")")))
        )
      )
    );
  }

  return {
    encodeQrMatrix,
    encodeBarcode,
    checkContrastRatio,
    escapeXml,
    safeHexColor,
    QrBarcodeStudio
  };
});
