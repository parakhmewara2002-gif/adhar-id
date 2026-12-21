(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahCV = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function otsuRange(hist, nStart, nEnd) {
    let n = 0, sum = 0;
    for (let i = nStart; i <= nEnd; i++) { n += hist[i]; sum += i * hist[i]; }
    if (!n) return (nStart + nEnd) >> 1;
    let sB = 0, wB = 0, best = -1, bt = (nStart + nEnd) >> 1;
    for (let t = nStart; t <= nEnd; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = n - wB;
      if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; bt = t; }
    }
    return bt;
  }

  function otsuT(g) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    return otsuRange(hist, 0, 255);
  }

  function fillHoles(m, w, h, outBuf) {
    const n = w * h;
    const vis = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;
    const seed = idx => { if (!m[idx] && !vis[idx]) { vis[idx] = 1; stack[sp++] = idx; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) {
      const k = stack[--sp], x = k % w, y = (k / w) | 0;
      if (x > 0) seed(k - 1);
      if (x < w - 1) seed(k + 1);
      if (y > 0) seed(k - w);
      if (y < h - 1) seed(k + w);
    }
    const out = outBuf || new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = vis[i] ? 0 : 1;
    return out;
  }

  function boxBlurGray(src, w, h, r, outBuf) {
    const rr = Math.max(0, r | 0);
    const out = outBuf || new Uint8ClampedArray(w * h);
    if (rr === 0) { out.set(src.subarray(0, w * h)); return out; }
    const tmp = new Float32Array(w * h);
    const k = 1 / (2 * rr + 1);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let a = 0;
      for (let x = -rr; x <= rr; x++) a += src[o + clamp(x, 0, w - 1)];
      tmp[o] = a * k;
      for (let x = 1; x < w; x++) {
        a += src[o + Math.min(w - 1, x + rr)] - src[o + Math.max(0, x - rr - 1)];
        tmp[o + x] = a * k;
      }
    }
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let y = -rr; y <= rr; y++) a += tmp[clamp(y, 0, h - 1) * w + x];
      out[x] = a * k;
      for (let y = 1; y < h; y++) {
        a += tmp[Math.min(h - 1, y + rr) * w + x] - tmp[Math.max(0, y - rr - 1) * w + x];
        out[y * w + x] = a * k;
      }
    }
    return out;
  }

  function morph(m, w, h, grow, outBuf) {
    const o = outBuf || new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : w - 1;
        let hit = grow ? 0 : 1;
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const v = m[row + xx];
            if (grow) {
              if (v) { hit = 1; break; }
            } else {
              if (!v) { hit = 0; break; }
            }
          }
          if (grow ? hit : !hit) break;
        }
        o[y * w + x] = hit;
      }
    }
    return o;
  }

  function hullOf(rawPts) {
    if (!rawPts || !rawPts.length) return [];
    if (rawPts.length === 1) return [rawPts[0].slice()];
    const pts = rawPts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
      lo.push(p);
    }
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
      up.push(p);
    }
    up.pop();
    lo.pop();
    const out = lo.concat(up);
    return out.length ? out : [pts[0].slice()];
  }

  function polyArea(H) {
    if (!H || H.length < 3) return 0;
    let a = 0;
    for (let i = 0; i < H.length; i++) {
      const p = H[i], q = H[(i + 1) % H.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  }

  function minRect(H) {
    if (!H || H.length < 3) return { cx: 0, cy: 0, L: 0, S: 0, ang: 0, area: 0 };
    let best = null;
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length];
      const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const c = Math.cos(th), s = Math.sin(th);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let j = 0; j < H.length; j++) {
        const p = H[j];
        const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c;
        if (u < x0) x0 = u; if (u > x1) x1 = u;
        if (v < y0) y0 = v; if (v > y1) y1 = v;
      }
      const w = x1 - x0, hh = y1 - y0, area = w * hh;
      if (!best || area < best.area) best = { area, th, x0, x1, y0, y1, w, hh, c, s };
    }
    const mu = (best.x0 + best.x1) / 2, mv = (best.y0 + best.y1) / 2;
    const cx = mu * best.c - mv * best.s, cy = mu * best.s + mv * best.c;
    let L = best.w, S = best.hh, ang = best.th;
    if (S > L) { const t = L; L = S; S = t; ang += Math.PI / 2; }
    while (ang > Math.PI / 2) ang -= Math.PI;
    while (ang <= -Math.PI / 2) ang += Math.PI;
    return { cx, cy, L, S, ang, area: best.area };
  }

  function distPtSeg(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const len2 = vx * vx + vy * vy;
    if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  }

  function fitLineIRLS(pts, scaleRef) {
    if (!pts || pts.length < 2) return null;
    const huber = Math.max(1.2, (scaleRef || 200) * 0.008);
    const wts = new Float64Array(pts.length).fill(1);
    let a = 0, b = 1, c = 0;
    for (let it = 0; it < 4; it++) {
      let sw = 0, mx = 0, my = 0;
      for (let i = 0; i < pts.length; i++) {
        sw += wts[i]; mx += wts[i] * pts[i][0]; my += wts[i] * pts[i][1];
      }
      if (sw <= 1e-6) return null;
      mx /= sw; my /= sw;
      let sxx = 0, syy = 0, sxy = 0;
      for (let i = 0; i < pts.length; i++) {
        const dx = pts[i][0] - mx, dy = pts[i][1] - my, w = wts[i];
        sxx += w * dx * dx; syy += w * dy * dy; sxy += w * dx * dy;
      }
      const tr = sxx + syy, df = sxx - syy;
      const eig = 0.5 * (tr - Math.sqrt(df * df + 4 * sxy * sxy));
      let nx = sxy, ny = eig - sxx;
      if (Math.abs(nx) + Math.abs(ny) < 1e-9) { nx = eig - syy; ny = sxy; }
      const nrm = Math.hypot(nx, ny);
      if (nrm < 1e-9) return null;
      nx /= nrm; ny /= nrm;
      a = nx; b = ny; c = -(nx * mx + ny * my);
      for (let i = 0; i < pts.length; i++) {
        const d = Math.abs(a * pts[i][0] + b * pts[i][1] + c);
        wts[i] = d <= huber ? 1 : huber / d;
      }
    }
    return [a, b, c];
  }

  function intersectLines(L1, L2) {
    if (!L1 || !L2) return null;
    const det = L1[0] * L2[1] - L2[0] * L1[1];
    if (Math.abs(det) < 1e-4) return null;
    const x = (L1[1] * L2[2] - L2[1] * L1[2]) / det;
    const y = (L2[0] * L1[2] - L1[0] * L2[2]) / det;
    return [x, y];
  }

  function orderQuad(pts) {
    if (!pts || pts.length !== 4) return pts;
    let cx = 0, cy = 0;
    for (let i = 0; i < 4; i++) { cx += pts[i][0]; cy += pts[i][1]; }
    cx /= 4; cy /= 4;
    const sorted = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    // Ensure clockwise in screen coordinates (Y down)
    const cross = (sorted[1][0] - sorted[0][0]) * (sorted[3][1] - sorted[0][1]) -
                  (sorted[1][1] - sorted[0][1]) * (sorted[3][0] - sorted[0][0]);
    const cw = cross >= 0 ? sorted : [sorted[0], sorted[3], sorted[2], sorted[1]];
    // Choose top-left corner unambiguously: minimum Euclidean distance to upper-left quadrant (-inf,-inf) -> min (x + y) with tie-break by smaller y
    let tl = 0, bestKey = 1e18;
    for (let i = 0; i < 4; i++) {
      const k = cw[i][0] + cw[i][1] + cw[i][1] * 1e-4;
      if (k < bestKey) { bestKey = k; tl = i; }
    }
    return [cw[tl], cw[(tl + 1) % 4], cw[(tl + 2) % 4], cw[(tl + 3) % 4]];
  }

  function isConvexQuad(q) {
    if (!q || q.length !== 4) return false;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cr) < 1e-3) return false;
      const s = cr > 0 ? 1 : -1;
      if (!sign) sign = s;
      else if (sign !== s) return false;
    }
    return true;
  }

  function extractQuad(H, allPts, w, h) {
    if (!H || H.length < 4) return null;
    const simp = H.slice();
    while (simp.length > 4) {
      let minA = 1e18, idx = 0;
      for (let i = 0; i < simp.length; i++) {
        const a = simp[(i - 1 + simp.length) % simp.length], b = simp[i], c = simp[(i + 1) % simp.length];
        const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
        if (ar < minA) { minA = ar; idx = i; }
      }
      simp.splice(idx, 1);
    }
    const rough = orderQuad(simp);
    const tol = Math.max(3, 0.032 * Math.min(w, h));
    const bins = [[], [], [], []];
    for (let i = 0; i < allPts.length; i++) {
      const p = allPts[i];
      let bi = -1, bd = tol, secondD = tol;
      for (let s = 0; s < 4; s++) {
        const a = rough[s], b = rough[(s + 1) % 4];
        const d = distPtSeg(p[0], p[1], a[0], a[1], b[0], b[1]);
        if (d < bd) { secondD = bd; bd = d; bi = s; }
        else if (d < secondD) { secondD = d; }
      }
      // Exclude ambiguous rounded-corner points close to two adjacent chords
      if (bi >= 0 && secondD - bd > 1.0) bins[bi].push(p);
    }
    const scaleRef = Math.min(w, h);
    const lines = bins.map(b => b.length >= 5 ? fitLineIRLS(b, scaleRef) : null);
    if (lines.some(l => !l)) return rough;
    const refined = [];
    for (let i = 0; i < 4; i++) {
      const inter = intersectLines(lines[(i + 3) % 4], lines[i]);
      if (!inter || inter[0] < -0.15 * w || inter[0] > 1.15 * w || inter[1] < -0.15 * h || inter[1] > 1.15 * h) {
        return rough;
      }
      refined.push(inter);
    }
    const q = orderQuad(refined);
    return isConvexQuad(q) ? q : rough;
  }

  function sobelMag(g, w, h) {
    const mag = new Uint8ClampedArray(w * h);
    for (let y = 1; y < h - 1; y++) {
      const r0 = (y - 1) * w, r1 = y * w, r2 = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        const gx = -g[r0 + x - 1] + g[r0 + x + 1] - 2 * g[r1 + x - 1] + 2 * g[r1 + x + 1] - g[r2 + x - 1] + g[r2 + x + 1];
        const gy = -g[r0 + x - 1] - 2 * g[r0 + x] - g[r0 + x + 1] + g[r2 + x - 1] + 2 * g[r2 + x] + g[r2 + x + 1];
        mag[r1 + x] = Math.min(255, (Math.abs(gx) + Math.abs(gy)) >> 2);
      }
    }
    return mag;
  }

  function quadEdgeSupport(q, mag, w, h) {
    let sideHits = 0, totalSamples = 0, hits = 0;
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      if (len < 6) continue;
      const nx = -dy / len, ny = dx / len;
      let sHit = 0;
      const steps = 16;
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const px = a[0] + dx * t, py = a[1] + dy * t;
        let peak = 0;
        for (let off = -2; off <= 2; off++) {
          const sx = Math.round(px + nx * off), sy = Math.round(py + ny * off);
          if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 1) {
            const v = mag[sy * w + sx];
            if (v > peak) peak = v;
          }
        }
        totalSamples++;
        if (peak >= 18) { hits++; sHit++; }
      }
      if (sHit >= 5) sideHits++;
    }
    if (!totalSamples) return 0;
    return clamp((hits / totalSamples) * 0.7 + (sideHits / 4) * 0.3, 0, 1);
  }

  function computeSkew(q) {
    const d0 = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
    const d1 = Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]);
    const d2 = Math.hypot(q[3][0] - q[2][0], q[3][1] - q[2][1]);
    const d3 = Math.hypot(q[0][0] - q[3][0], q[0][1] - q[3][1]);
    const wDiff = Math.abs(d0 - d2) / Math.max(1, d0, d2);
    const hDiff = Math.abs(d1 - d3) / Math.max(1, d1, d3);
    let maxAngErr = 0;
    for (let i = 0; i < 4; i++) {
      const p0 = q[i], p1 = q[(i + 1) % 4], p2 = q[(i + 2) % 4];
      const ax = p0[0] - p1[0], ay = p0[1] - p1[1];
      const bx = p2[0] - p1[0], by = p2[1] - p1[1];
      const den = Math.hypot(ax, ay) * Math.hypot(bx, by);
      if (den > 1e-4) {
        const cosA = clamp((ax * bx + ay * by) / den, -1, 1);
        maxAngErr = Math.max(maxAngErr, Math.abs(Math.PI / 2 - Math.acos(cosA)));
      }
    }
    return { wAvg: (d0 + d2) / 2, hAvg: (d1 + d3) / 2, skew: Math.max(wDiff, hDiff, maxAngErr / 0.6) };
  }

  function evalMask(m, w, h, prior, mag, bestRef, scratch) {
    const n = w * h;
    const lab = scratch.lab;
    const stack = scratch.stack;
    lab.fill(0);
    const areas = [0];
    let nl = 0;
    for (let i = 0; i < n; i++) {
      if (!m[i] || lab[i]) continue;
      nl++;
      let sp = 0, ar = 0;
      stack[sp++] = i;
      lab[i] = nl;
      while (sp) {
        const k = stack[--sp];
        ar++;
        const x = k % w, y = (k / w) | 0;
        if (x > 0 && m[k - 1] && !lab[k - 1]) { lab[k - 1] = nl; stack[sp++] = k - 1; }
        if (x < w - 1 && m[k + 1] && !lab[k + 1]) { lab[k + 1] = nl; stack[sp++] = k + 1; }
        if (y > 0 && m[k - w] && !lab[k - w]) { lab[k - w] = nl; stack[sp++] = k - w; }
        if (y < h - 1 && m[k + w] && !lab[k + w]) { lab[k + w] = nl; stack[sp++] = k + w; }
      }
      areas.push(ar);
    }

    const big = new Array(nl + 1);
    let anyBig = false;
    for (let l = 1; l <= nl; l++) {
      if (areas[l] >= 0.04 * n && areas[l] <= 0.90 * n) {
        anyBig = true;
        big[l] = {
          rmin: new Int32Array(h).fill(1e9), rmax: new Int32Array(h).fill(-1),
          cmin: new Int32Array(w).fill(1e9), cmax: new Int32Array(w).fill(-1),
          area: areas[l]
        };
      }
    }
    if (!anyBig) return;

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const b = big[lab[row + x]];
        if (!b) continue;
        if (x < b.rmin[y]) b.rmin[y] = x;
        if (x > b.rmax[y]) b.rmax[y] = x;
        if (y < b.cmin[x]) b.cmin[x] = y;
        if (y > b.cmax[x]) b.cmax[x] = y;
      }
    }

    for (let l = 1; l <= nl; l++) {
      const b = big[l];
      if (!b) continue;
      const pts = [], seen = new Set();
      const add = (x, y) => {
        const k = x * 100000 + y;
        if (!seen.has(k)) { seen.add(k); pts.push([x, y]); }
      };
      for (let y = 0; y < h; y++) if (b.rmax[y] >= 0) { add(b.rmin[y], y); add(b.rmax[y], y); }
      for (let x = 0; x < w; x++) if (b.cmax[x] >= 0) { add(x, b.cmin[x]); add(x, b.cmax[x]); }
      if (pts.length < 8) continue;
      const H = hullOf(pts);
      if (H.length < 4) continue;
      const r = minRect(H);
      if (r.S < 0.14 * Math.min(w, h) || r.area <= 0) continue;
      const hArea = polyArea(H);
      if (hArea <= 0) continue;
      // Solidity check prevents hollow C/L shapes from winning
      const solidity = clamp(b.area / hArea, 0, 1);
      if (solidity < 0.65) continue;

      const q = extractQuad(H, pts, w, h);
      const qArea = q ? polyArea(q) : r.area;
      const rectness = clamp(hArea / r.area, 0, 1);
      // Penalize inscribed polygons whose quad is smaller than hull
      const quadness = qArea > 0 ? clamp(Math.min(hArea, qArea) / Math.max(hArea, qArea), 0, 1) : rectness;
      const shapeFit = Math.max(rectness, quadness) * (0.5 + 0.5 * solidity);
      if (shapeFit < 0.72) continue;

      const sk = q ? computeSkew(q) : { wAvg: r.L, hAvg: r.S, skew: 0 };
      const L_est = Math.max(sk.wAvg, sk.hAvg), S_est = Math.max(1, Math.min(sk.wAvg, sk.hAvg));
      const ratio = q && sk.skew > 0.04 ? (L_est / S_est) : (r.L / r.S);
      const af = qArea / n;
      if (af >= 0.94) continue;
      const asp = prior
        ? Math.exp(-0.5 * Math.pow(Math.log(ratio / prior) / 0.25, 2))
        : (ratio <= 2.4 ? 1 : Math.exp(-(ratio - 2.4)));

      let mnx = 1e9, mxx = -1, mny = 1e9, mxy = -1;
      for (let y = 0; y < h; y++) if (b.rmax[y] >= 0) {
        if (b.rmin[y] < mnx) mnx = b.rmin[y];
        if (b.rmax[y] > mxx) mxx = b.rmax[y];
        if (y < mny) mny = y;
        if (y > mxy) mxy = y;
      }
      const touches = (mnx <= 1) + (mxx >= w - 2) + (mny <= 1) + (mxy >= h - 2);
      const pen = (prior ? [1, 0.92, 0.74, 0.52, 0] : [1, 0.78, 0.45, 0.2, 0])[touches];
      if (pen <= 0) continue;

      const edgeSup = (q && mag) ? quadEdgeSupport(q, mag, w, h) : 0.6;
      const score = Math.pow(shapeFit, 2.5) * (0.45 + 0.55 * edgeSup) * asp * pen * Math.sqrt(Math.min(af, 0.88));
      if (!bestRef.best || score > bestRef.best.score) {
        bestRef.best = { ...r, quad: q, skew: sk.skew, score, rectness, quadness, solidity, edgeSup };
      }
    }
  }

  function medianBorderColor(rgba, w, h) {
    const rs = [], gs = [], bs = [];
    const step = Math.max(1, Math.floor(Math.max(w, h) / 48));
    const push = (x, y) => {
      const i = 4 * (y * w + x);
      rs.push(rgba[i]); gs.push(rgba[i + 1]); bs.push(rgba[i + 2]);
    };
    for (let x = 0; x < w; x += step) { push(x, 0); push(x, 1); push(x, h - 2); push(x, h - 1); }
    for (let y = 2; y < h - 2; y += step) { push(0, y); push(1, y); push(w - 2, y); push(w - 1, y); }
    rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
    const m = rs.length >> 1;
    return [rs[m] || 0, gs[m] || 0, bs[m] || 0];
  }

  function borderSkinMask(rgba, w, h) {
    const n = w * h;
    const isSkin = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (r > 90 && g > 38 && b > 18 && (mx - mn) > 15 && r > g && r > b && Math.abs(r - g) > 12) {
        const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
        if (cb >= 74 && cb <= 132 && cr >= 132 && cr <= 178) isSkin[i] = 1;
      }
    }
    const vis = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;
    const seed = idx => { if (isSkin[idx] && !vis[idx]) { vis[idx] = 1; stack[sp++] = idx; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) {
      const k = stack[--sp], x = k % w, y = (k / w) | 0;
      if (x > 0) seed(k - 1);
      if (x < w - 1) seed(k + 1);
      if (y > 0) seed(k - w);
      if (y < h - 1) seed(k + w);
    }
    return vis;
  }

  function edgeEnclosedMask(mag, w, h) {
    const n = w * h;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += mag[i];
    const th = Math.max(22, (sum / n) * 2.1);
    let ed = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (mag[i] > th) ed[i] = 1;
    ed = morph(ed, w, h, true);
    const out = new Uint8Array(n), stack = new Int32Array(n);
    let sp = 0;
    const seed = idx => { if (!ed[idx] && !out[idx]) { out[idx] = 1; stack[sp++] = idx; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) {
      const k = stack[--sp], x = k % w, y = (k / w) | 0;
      if (x > 0) seed(k - 1);
      if (x < w - 1) seed(k + 1);
      if (y > 0) seed(k - w);
      if (y < h - 1) seed(k + w);
    }
    const inside = new Uint8Array(n);
    for (let i = 0; i < n; i++) inside[i] = out[i] ? 0 : 1;
    return morph(morph(inside, w, h, false), w, h, true);
  }

  // Separates the held/placed object from its surroundings by learning the colours of
  // the centre versus the border, then fits the tightest four-sided outline around it.
  function segmentSubjectQuad(rgba, w, h, mag) {
    const n = w * h;
    const bin = new Uint16Array(n);
    for (let i = 0; i < n; i++) bin[i] = ((rgba[4 * i] >> 4) << 8) | ((rgba[4 * i + 1] >> 4) << 4) | (rgba[4 * i + 2] >> 4);
    let mask = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      mask[y * w + x] = (x > w * 0.18 && x < w * 0.82 && y > h * 0.18 && y < h * 0.82) ? 1 : 0;
    }
    const border = (x, y) => x < w * 0.06 || x > w * 0.94 || y < h * 0.04 || y > h * 0.96;
    const prob = new Float32Array(n);
    for (let it = 0; it < 6; it++) {
      const fg = new Float32Array(4096), bg = new Float32Array(4096);
      let nf = 0, nb = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]) { fg[bin[i]]++; nf++; }
        else if (it > 0 || border(x, y)) { bg[bin[i]]++; nb++; }
      }
      if (!nf || !nb) return null;
      for (let i = 0; i < n; i++) {
        const a = fg[bin[i]] / nf, b = bg[bin[i]] / nb;
        prob[i] = a / (a + b + 1e-9);
      }
      const smooth = boxBlurGray(prob, w, h, Math.max(1, Math.round(w / 120)), new Float32Array(n));
      for (let i = 0; i < n; i++) mask[i] = smooth[i] > 0.5 ? 1 : 0;
    }
    // Opening removes thin bridges (fingers, shelf lines), then keep the largest region
    let tmp = new Uint8Array(n), open = new Uint8Array(n);
    morph(mask, w, h, false, tmp); morph(tmp, w, h, false, open);
    morph(open, w, h, false, tmp); morph(tmp, w, h, true, open);
    morph(open, w, h, true, tmp); morph(tmp, w, h, true, open);
    const seen = new Uint8Array(n), stack = new Int32Array(n);
    let best = null;
    for (let i = 0; i < n; i++) {
      if (!open[i] || seen[i]) continue;
      let sp = 0;
      const px = [];
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        const k = stack[--sp];
        px.push(k);
        const x = k % w;
        for (const j of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
          if (j >= 0 && j < n && open[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
        }
      }
      if (!best || px.length > best.length) best = px;
    }
    if (!best || best.length < n * 0.12 || best.length > n * 0.92) return null;
    const tol = Math.max(1.5, w / 120);
    // Fit one straight line to each side; points from fingers or background leaks are outvoted
    const left = new Array(h).fill(w), right = new Array(h).fill(-1), top = new Array(w).fill(h), bottom = new Array(w).fill(-1);
    for (const k of best) {
      const x = k % w, y = (k / w) | 0;
      if (x < left[y]) left[y] = x;
      if (x > right[y]) right[y] = x;
      if (y < top[x]) top[x] = y;
      if (y > bottom[x]) bottom[x] = y;
    }
    // Each side is returned as [slope, offset] of position = slope * along + offset
    const side = (arr, empty) => {
      const used = [];
      for (let i = 0; i < arr.length; i++) if (arr[i] !== empty) used.push([i, arr[i]]);
      if (used.length < 20) return null;
      const cut = Math.round(used.length * 0.08);
      const pts = used.slice(cut, used.length - cut);
      const m = pts.length;
      let pick = null, votes = -1;
      for (let i = 0; i < 300; i++) {
        const p = pts[(i * 37) % m], q = pts[(i * 91 + (m >> 1)) % m];
        if (Math.abs(p[0] - q[0]) < m * 0.2) continue;
        const sl = (q[1] - p[1]) / (q[0] - p[0]), off = p[1] - sl * p[0];
        if (Math.abs(sl) > 0.6) continue;
        let v = 0;
        for (const t of pts) if (Math.abs(t[1] - sl * t[0] - off) <= tol) v++;
        if (v > votes) { votes = v; pick = [sl, off]; }
      }
      if (!pick || votes < m * 0.3) return null;
      let sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
      for (const t of pts) {
        if (Math.abs(t[1] - pick[0] * t[0] - pick[1]) > tol) continue;
        sx += t[0]; sy += t[1]; sxx += t[0] * t[0]; sxy += t[0] * t[1]; c++;
      }
      const sl = (c * sxy - sx * sy) / Math.max(1e-9, c * sxx - sx * sx);
      return [sl, (sy - sl * sx) / c];
    };
    const L = side(left, w), R = side(right, -1), T = side(top, h), B = side(bottom, -1);
    if (!L || !R || !T || !B) return null;
    // x = a*y + b meets y = c*x + d
    const meet = (v, z) => {
      const y = (z[0] * v[1] + z[1]) / (1 - z[0] * v[0]);
      return [clamp(v[0] * y + v[1], 0, w - 1), clamp(y, 0, h - 1)];
    };
    const quad = [meet(L, T), meet(R, T), meet(R, B), meet(L, B)];
    if (!isConvexQuad(quad)) return null;
    const area = polyArea(quad);
    if (area < n * 0.12 || area > n * 0.94) return null;
    const fill = Math.min(area, best.length) / Math.max(area, best.length);
    if (fill < 0.8) return null;
    const sk = computeSkew(quad);
    return { ...minRect(hullOf(quad)), quad, skew: sk.skew, score: fill, rectness: fill, quadness: fill, solidity: fill, edgeSup: quadEdgeSupport(quad, mag, w, h) };
  }

  function detectCard(input, w, h, prior) {
    if (!input || w < 8 || h < 8) return null;
    if (prior === undefined) prior = 1.585;
    const n = w * h;
    const isRGBA = input.length === n * 4;
    const g0 = new Uint8ClampedArray(n);
    if (isRGBA) {
      for (let i = 0; i < n; i++) g0[i] = 0.299 * input[4 * i] + 0.587 * input[4 * i + 1] + 0.114 * input[4 * i + 2];
    } else if (input.length >= n) {
      g0.set(input.subarray(0, n));
    } else {
      return null;
    }

    const g = boxBlurGray(g0, w, h, 1);
    const mag = sobelMag(g, w, h);
    const scratch = { lab: new Int32Array(n), stack: new Int32Array(n) };
    const mA = new Uint8Array(n), mB = new Uint8Array(n), mC = new Uint8Array(n);
    const bestRef = { best: null };
    const thresh = prior ? 0.24 : 0.28;

    // Strategy 1: Multi-level Otsu (global + shadowed/bright sub-thresholds + closing for glare)
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[g[i]]++;
    const tGlobal = otsuRange(hist, 0, 255);
    const tLow = otsuRange(hist, 0, Math.max(10, tGlobal));
    const tHigh = otsuRange(hist, Math.min(245, tGlobal), 255);
    const tMid = otsuRange(hist, Math.min(240, tLow), Math.max(tLow + 2, tGlobal));
    const thresholds = [tGlobal];
    [tLow, tMid, tHigh].forEach(th => {
      if (thresholds.every(x => Math.abs(x - th) > 10)) thresholds.push(th);
    });

    for (let ti = 0; ti < thresholds.length; ti++) {
      const th = thresholds[ti];
      for (let pol = 0; pol < 2; pol++) {
        if (ti > 0 && pol === 0) continue;
        for (let i = 0; i < n; i++) mA[i] = (pol ? g[i] > th : g[i] <= th) ? 1 : 0;
        morph(mA, w, h, false, mB);
        morph(mB, w, h, true, mC);
        evalMask(mC, w, h, prior, mag, bestRef, scratch);
        if (bestRef.best && bestRef.best.score > 0.62) return bestRef.best;
        morph(mC, w, h, true, mA);
        morph(mA, w, h, false, mB);
        fillHoles(mB, w, h, mC);
        evalMask(mC, w, h, prior, mag, bestRef, scratch);
      }
    }

    // Strategy 2: Large-scale illumination-normalized + hole fill (handles uneven shadows)
    const rBg = Math.max(12, Math.round(Math.min(w, h) / 4));
    const bg = boxBlurGray(g, w, h, rBg);
    const norm = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) norm[i] = clamp(128 + g[i] - bg[i], 0, 255);
    const tNorm = otsuT(norm);
    for (let pol = 0; pol < 2; pol++) {
      for (let i = 0; i < n; i++) mA[i] = (pol ? norm[i] > Math.max(tNorm, 134) : norm[i] <= Math.min(tNorm, 122)) ? 1 : 0;
      morph(mA, w, h, true, mB);
      morph(mB, w, h, false, mA);
      morph(mA, w, h, false, mB);
      morph(mB, w, h, true, mA);
      fillHoles(mA, w, h, mC);
      evalMask(mC, w, h, prior, mag, bestRef, scratch);
    }

    // Strategy 3: Border RGB distance + shadow-invariant Chromaticity distance + border-skin suppression
    if (isRGBA) {
      const [bgR, bgG, bgB] = medianBorderColor(input, w, h);
      const mSum = Math.max(20, bgR + bgG + bgB);
      const mrn = bgR / mSum, mgn = bgG / mSum, mbn = bgB / mSum;
      const dist = new Uint8ClampedArray(n);
      const chDist = new Uint8ClampedArray(n);
      for (let i = 0; i < n; i++) {
        const R = input[4 * i], G = input[4 * i + 1], B = input[4 * i + 2];
        dist[i] = Math.min(255, Math.round(Math.hypot(R - bgR, G - bgG, B - bgB) * 0.7));
        const s = Math.max(20, R + G + B);
        chDist[i] = Math.min(255, Math.round(Math.hypot(R / s - mrn, G / s - mgn, B / s - mbn) * 450));
      }
      const bSkin = borderSkinMask(input, w, h);
      let skinCount = 0;
      for (let i = 0; i < n; i++) if (bSkin[i]) skinCount++;

      [dist, chDist].forEach(dMap => {
        const tCol = Math.max(16, otsuT(dMap));
        for (let i = 0; i < n; i++) mA[i] = dMap[i] > tCol ? 1 : 0;
        morph(mA, w, h, true, mB);
        morph(mB, w, h, false, mA);
        morph(mA, w, h, false, mB);
        morph(mB, w, h, true, mA);
        fillHoles(mA, w, h, mC);
        evalMask(mC, w, h, prior, mag, bestRef, scratch);

        if (skinCount > n * 0.015) {
          for (let i = 0; i < n; i++) mA[i] = (mC[i] && !bSkin[i]) ? 1 : 0;
          morph(mA, w, h, false, mB);
          morph(mB, w, h, true, mC);
          evalMask(mC, w, h, prior, mag, bestRef, scratch);
        }
      });
    }

    // Strategy 4: Edge-barrier enclosed region (when card & table have near-identical color)
    const enc = edgeEnclosedMask(mag, w, h);
    evalMask(enc, w, h, prior, mag, bestRef, scratch);

    const found = (bestRef.best && bestRef.best.score >= thresh) ? bestRef.best : null;
    // Prefer the colour-separated outline when the threshold result is weak and its edges fit worse
    if (isRGBA && (!found || found.score < 0.5)) {
      const seg = segmentSubjectQuad(input, w, h, mag);
      if (seg && seg.edgeSup >= 0.55 && (!found || seg.edgeSup > found.edgeSup + 0.05 || (seg.solidity >= 0.93 && found.solidity < 0.93))) return seg;
    }
    return found;
  }

  function paramsFromRect(r, w, h, iw, ih) {
    const W = 1200, H = 757, kx = iw / w, ky = ih / h;
    const c = Math.cos(r.ang), sAng = Math.sin(r.ang);
    // Scale anisotropic kx, ky properly along major/minor axes
    const L = r.L * Math.hypot(c * kx, sAng * ky);
    const S = r.S * Math.hypot(-sAng * kx, c * ky);
    const th = -r.ang * 180 / Math.PI;
    let rot = 0, ang = th;
    if (th > 45) { rot = 1; ang = th - 90; }
    else if (th < -45) { rot = 3; ang = th + 90; }
    const odd = rot % 2 !== 0;
    const a = odd ? ih : iw, b = odd ? iw : ih, base = Math.min(W / a, H / b);
    const s = Math.min(W / Math.max(1, L), H / Math.max(1, S)) * 0.99;
    const vx = r.cx * kx - iw / 2, vy = r.cy * ky - ih / 2, t = th * Math.PI / 180;
    const ux = s * (vx * Math.cos(t) - vy * Math.sin(t));
    const uy = s * (vx * Math.sin(t) + vy * Math.cos(t));
    const p = { rot, ang, zoom: clamp(s / base, 0.5, 2.2), ox: clamp(-ux / W, -0.45, 0.45), oy: clamp(-uy / H, -0.45, 0.45) };

    if (r.quad && r.skew > 0.055) {
      let qn = r.quad.map(([x, y]) => [clamp(x / w, 0, 1), clamp(y / h, 0, 1)]);
      const dTop = Math.hypot((qn[1][0] - qn[0][0]) * iw, (qn[1][1] - qn[0][1]) * ih);
      const dLeft = Math.hypot((qn[3][0] - qn[0][0]) * iw, (qn[3][1] - qn[0][1]) * ih);
      if (dLeft > dTop * 1.15) {
        qn = [qn[3], qn[0], qn[1], qn[2]];
      }
      p.quad = qn;
      p.rot = 0;
      p.ang = 0;
      p.zoom = 1;
      p.ox = 0;
      p.oy = 0;
    }
    return p;
  }

  function paramsUpright(r, w, h, iw, ih) {
    const kx = iw / w, ky = ih / h;
    let a = r.ang * 180 / Math.PI, Wr = r.L * kx, Hr = r.S * ky;
    if (Math.abs(a) > 45) { a = a > 0 ? a - 90 : a + 90; const t = Wr; Wr = Hr; Hr = t; }
    const m = Math.min(1, 2000 / Math.max(Wr, Hr));
    let W = Math.max(16, Math.round(Wr * m)), H = Math.max(16, Math.round(Hr * m));
    const th = -a, t = th * Math.PI / 180, s = m * 0.99, base = Math.min(W / iw, H / ih);
    const vx = r.cx * kx - iw / 2, vy = r.cy * ky - ih / 2;
    const ux = s * (vx * Math.cos(t) - vy * Math.sin(t));
    const uy = s * (vx * Math.sin(t) + vy * Math.cos(t));
    const p = { rot: 0, ang: th, zoom: clamp(s / base, 0.5, 2.2), ox: clamp(-ux / W, -0.45, 0.45), oy: clamp(-uy / H, -0.45, 0.45) };
    if (r.quad && r.skew > 0.055) {
      const qn = orderQuad(r.quad).map(([x, y]) => [clamp(x / w, 0, 1), clamp(y / h, 0, 1)]);
      const dTop = Math.hypot((qn[1][0] - qn[0][0]) * iw, (qn[1][1] - qn[0][1]) * ih);
      const dBot = Math.hypot((qn[2][0] - qn[3][0]) * iw, (qn[2][1] - qn[3][1]) * ih);
      const dLft = Math.hypot((qn[3][0] - qn[0][0]) * iw, (qn[3][1] - qn[0][1]) * ih);
      const dRgt = Math.hypot((qn[2][0] - qn[1][0]) * iw, (qn[2][1] - qn[1][1]) * ih);
      const qW = (dTop + dBot) / 2, qH = (dLft + dRgt) / 2;
      const qk = Math.min(1, 2000 / Math.max(16, qW, qH));
      W = Math.max(16, Math.round(qW * qk));
      H = Math.max(16, Math.round(qH * qk));
      p.quad = qn;
      p.ang = 0;
      p.zoom = 1;
      p.ox = 0;
      p.oy = 0;
    }
    return { W, H, p };
  }

  // Normalize destination coords to [0,1] for numerically well-conditioned homography DLT
  function solveHomography(srcPts, dstPts) {
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (let i = 0; i < 4; i++) {
      if (dstPts[i][0] < minX) minX = dstPts[i][0];
      if (dstPts[i][0] > maxX) maxX = dstPts[i][0];
      if (dstPts[i][1] < minY) minY = dstPts[i][1];
      if (dstPts[i][1] > maxY) maxY = dstPts[i][1];
    }
    const sx = 1 / Math.max(1, maxX - minX);
    const sy = 1 / Math.max(1, maxY - minY);

    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const px = srcPts[i][0], py = srcPts[i][1];
      const dx = (dstPts[i][0] - minX) * sx, dy = (dstPts[i][1] - minY) * sy;
      A.push([dx, dy, 1, 0, 0, 0, -px * dx, -px * dy]);
      b.push(px);
      A.push([0, 0, 0, dx, dy, 1, -py * dx, -py * dy]);
      b.push(py);
    }
    const N = 8;
    for (let col = 0; col < N; col++) {
      let piv = col, best = Math.abs(A[col][col]);
      for (let r = col + 1; r < N; r++) {
        if (Math.abs(A[r][col]) > best) { best = Math.abs(A[r][col]); piv = r; }
      }
      if (piv !== col) {
        const tr = A[col]; A[col] = A[piv]; A[piv] = tr;
        const tb = b[col]; b[col] = b[piv]; b[piv] = tb;
      }
      const div = A[col][col];
      if (Math.abs(div) < 1e-10) return null;
      for (let c = col; c < N; c++) A[col][c] /= div;
      b[col] /= div;
      for (let r = 0; r < N; r++) {
        if (r === col) continue;
        const f = A[r][col];
        if (!f) continue;
        for (let c = col; c < N; c++) A[r][c] -= f * A[col][c];
        b[r] -= f * b[col];
      }
    }
    // Transform normalized dst coords back to pixel dst coords: u_n = (u - minX)*sx
    const h0n = b[0] * sx, h1n = b[1] * sy, h2n = b[2] - h0n * minX - h1n * minY;
    const h3n = b[3] * sx, h4n = b[4] * sy, h5n = b[5] - h3n * minX - h4n * minY;
    const h6n = b[6] * sx, h7n = b[7] * sy, h8n = 1 - h6n * minX - h7n * minY;
    if (Math.abs(h8n) < 1e-8) return null;
    return [h0n / h8n, h1n / h8n, h2n / h8n, h3n / h8n, h4n / h8n, h5n / h8n, h6n / h8n, h7n / h8n];
  }

  // Preserves caller's quad correspondence by default so portrait rotations & manual drags are never overridden
  function warpPerspectivePixels(srcData, sw, sh, dstW, dstH, quadPx, rotQuarters, autoOrder) {
    const q = (autoOrder ? orderQuad(quadPx) : quadPx).slice();
    const rot = ((rotQuarters || 0) % 4 + 4) % 4;
    const dstCorners = [
      [0, 0],
      [dstW - 1, 0],
      [dstW - 1, dstH - 1],
      [0, dstH - 1]
    ];
    const dstMapped = [
      dstCorners[rot],
      dstCorners[(rot + 1) % 4],
      dstCorners[(rot + 2) % 4],
      dstCorners[(rot + 3) % 4]
    ];
    const H = solveHomography(q, dstMapped);
    const out = new Uint8ClampedArray(dstW * dstH * 4);
    out.fill(255);
    if (!H) return out;
    const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
    for (let y = 0; y < dstH; y++) {
      let rx = h1 * y + h2, ry = h4 * y + h5, rd = h7 * y + 1;
      const rowOut = y * dstW * 4;
      for (let x = 0; x < dstW; x++) {
        const den = rd;
        if (Math.abs(den) > 1e-6) {
          const sx = rx / den, sy = ry / den;
          if (sx >= 0 && sx <= sw - 1 && sy >= 0 && sy <= sh - 1) {
            const x0 = sx | 0, y0 = sy | 0;
            const x1 = x0 + 1 < sw ? x0 + 1 : x0;
            const y1 = y0 + 1 < sh ? y0 + 1 : y0;
            const fx = sx - x0, fy = sy - y0;
            const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
            const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
            const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
            const o = rowOut + x * 4;
            out[o] = w00 * srcData[i00] + w10 * srcData[i10] + w01 * srcData[i01] + w11 * srcData[i11];
            out[o + 1] = w00 * srcData[i00 + 1] + w10 * srcData[i10 + 1] + w01 * srcData[i01 + 1] + w11 * srcData[i11 + 1];
            out[o + 2] = w00 * srcData[i00 + 2] + w10 * srcData[i10 + 2] + w01 * srcData[i01 + 2] + w11 * srcData[i11 + 2];
            out[o + 3] = 255;
          }
        }
        rx += h0; ry += h3; rd += h6;
      }
    }
    return out;
  }

  function analyzeCard(rgba, w, h) {
    if (!rgba || w < 8 || h < 8) {
      return { upsideDown: false, upsideScore: 0, side: "unknown", frontScore: 0, backScore: 0, confidence: 0 };
    }
    const n = w * h;
    const g = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) {
      g[i] = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
    }

    function regionStats(x0f, x1f, y0f, y1f) {
      const x0 = clamp(Math.floor(x0f * w), 1, w - 2), x1 = clamp(Math.ceil(x1f * w), x0 + 1, w - 1);
      const y0 = clamp(Math.floor(y0f * h), 1, h - 2), y1 = clamp(Math.ceil(y1f * h), y0 + 1, h - 1);
      let cnt = 0, sum = 0, sumSq = 0, dark = 0, saffron = 0, green = 0, red = 0, skin = 0, chromaSum = 0, bwTrans = 0;
      for (let y = y0; y < y1; y++) {
        let prevDark = g[y * w + x0] < 135;
        for (let x = x0; x < x1; x++) {
          const i = y * w + x, p = 4 * i;
          const R = rgba[p], G = rgba[p + 1], B = rgba[p + 2], L = g[i];
          cnt++;
          sum += L; sumSq += L * L;
          const isD = L < 135;
          if (isD) dark++;
          if (x > x0 && isD !== prevDark) bwTrans++;
          prevDark = isD;
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          chromaSum += (mx - mn);
          if (R > G + 22 && R > B + 45 && G > 65) saffron++;
          if (G > R + 10 && G > B + 12 && G > 60) green++;
          if (R > G + 40 && R > B + 40 && G < 130) red++;
          if (R > 85 && G > 40 && B > 20 && (mx - mn) > 15 && R > G && R > B) skin++;
        }
      }
      const denom = Math.max(1, cnt);
      const mean = sum / denom;
      const std = Math.sqrt(Math.max(0, sumSq / denom - mean * mean));
      return {
        mean, std,
        darkRate: dark / denom,
        saffronRate: saffron / denom,
        greenRate: green / denom,
        redRate: red / denom,
        skinRate: skin / denom,
        chroma: chromaSum / denom,
        transRate: bwTrans / denom
      };
    }

    const topBand = regionStats(0.05, 0.95, 0.03, 0.23);
    const botBand = regionStats(0.05, 0.95, 0.77, 0.97);
    const leftPhoto = regionStats(0.05, 0.34, 0.22, 0.78);
    const rightPhoto = regionStats(0.66, 0.95, 0.22, 0.78);
    const leftHalf = regionStats(0.05, 0.48, 0.18, 0.80);
    const rightHalf = regionStats(0.52, 0.95, 0.18, 0.80);
    const qrRight = regionStats(0.56, 0.94, 0.20, 0.82);
    const qrLeft = regionStats(0.06, 0.44, 0.18, 0.80);

    // Symmetrical central text region for Shirorekha asymmetry (avoids edge QR/photo interference)
    let shiroNormal = 0, shiroFlipped = 0;
    const tx0 = Math.floor(0.26 * w), tx1 = Math.floor(0.74 * w);
    const ty0 = Math.floor(0.14 * h), ty1 = Math.floor(0.86 * h);
    const rowDark = new Float32Array(h);
    for (let y = ty0; y < ty1; y++) {
      let d = 0;
      for (let x = tx0; x < tx1; x++) if (g[y * w + x] < 135) d++;
      rowDark[y] = d / Math.max(1, tx1 - tx0);
    }
    let y = ty0;
    while (y < ty1) {
      if (rowDark[y] > 0.025) {
        const start = y;
        while (y < ty1 && rowDark[y] > 0.025) y++;
        const len = y - start;
        if (len >= 5 && len <= h * 0.15) {
          const third = Math.max(1, Math.floor(len / 3));
          let topD = 0, botD = 0;
          for (let k = 0; k < third; k++) {
            topD += rowDark[start + k];
            botD += rowDark[y - 1 - k];
          }
          topD /= third; botD /= third;
          if (topD > botD * 1.12) shiroNormal += (topD - botD);
          else if (botD > topD * 1.12) shiroFlipped += (botD - topD);
        }
      } else {
        y++;
      }
    }

    const topTri = Math.min(topBand.saffronRate, 0.06) + Math.min(topBand.greenRate, 0.06);
    const botTri = Math.min(botBand.saffronRate, 0.06) + Math.min(botBand.greenRate, 0.06);
    const triDelta = (botTri - topTri) * 28;

    const grayPhoto = st => clamp((228 - st.mean) / 70, 0, 1.2) * (1 - clamp(st.transRate / 0.11, 0, 0.85));
    const photoScoreL = leftPhoto.skinRate * 2.5 + clamp((leftPhoto.chroma - 12) / 30, 0, 1) * 0.5 + grayPhoto(leftPhoto) * 1.35 - leftPhoto.transRate * 3;
    const photoScoreR = rightPhoto.skinRate * 2.5 + clamp((rightPhoto.chroma - 12) / 30, 0, 1) * 0.5 + grayPhoto(rightPhoto) * 1.35 - rightPhoto.transRate * 3;
    const photoDelta = (photoScoreR - photoScoreL) * 1.4;

    const qrScoreR = qrRight.transRate * (1 - clamp(qrRight.chroma / 40, 0, 0.8));
    const qrScoreL = qrLeft.transRate * (1 - clamp(qrLeft.chroma / 40, 0, 0.8));
    const qrDelta = (qrScoreL - qrScoreR) * 10;

    const shiroDelta = (shiroFlipped - shiroNormal) * 5;
    const upsideScore = triDelta + shiroDelta + (photoDelta > 0.25 && qrDelta > -0.2 ? photoDelta : 0) + (qrDelta > 0.35 && photoDelta < 0.2 ? qrDelta : 0);
    const upsideDown = upsideScore > 0.85;

    const fPhoto = upsideDown ? rightPhoto : leftPhoto;
    const bQr = upsideDown ? qrLeft : qrRight;
    const fOther = upsideDown ? leftHalf : rightHalf;
    const fTop = upsideDown ? botBand : topBand;
    const fBot = upsideDown ? topBand : botBand;

    const frontScore =
      clamp(fPhoto.skinRate * 4, 0, 1.5) +
      clamp((fPhoto.chroma - 8) / 25, 0, 1.0) +
      grayPhoto(fPhoto) * 1.1 +
      clamp((fTop.saffronRate + fTop.greenRate) * 12, 0, 1.2) -
      clamp(bQr.transRate * 5, 0, 1.4);

    const backScore =
      clamp(bQr.transRate * 8, 0, 2.2) * (1 - clamp(bQr.chroma / 45, 0, 0.75)) +
      clamp(fOther.transRate * 2, 0, 0.6) +
      clamp(fBot.redRate * 8, 0, 0.6) -
      clamp(fPhoto.skinRate * 3, 0, 1.0);

    const diff = frontScore - backScore;
    let side = "unknown";
    if (diff > 0.35) side = "front";
    else if (diff < -0.35) side = "back";

    const faceRegion = detectFaceRegion(rgba, w, h, side, upsideDown);

    return {
      upsideDown,
      upsideScore,
      side,
      frontScore,
      backScore,
      confidence: clamp(Math.abs(diff) / 1.5, 0, 1),
      faceRegion
    };
  }

  /**
   * Non-destructive portrait / photo region localization inside an upright or normalized card.
   * Returns normalized box coordinates [0..1] for operator alignment and crop guides only.
   */
  function detectFaceRegion(rgba, w, h, sideHint, upsideDown) {
    if (!rgba || w < 16 || h < 16) return { found: false, x: 0, y: 0, w: 0, h: 0, confidence: 0 };
    const xStart = upsideDown ? Math.floor(w * 0.62) : Math.floor(w * 0.04);
    const xEnd = upsideDown ? Math.floor(w * 0.96) : Math.floor(w * 0.38);
    const yStart = Math.floor(h * 0.18);
    const yEnd = Math.floor(h * 0.84);
    let sx = 0, sy = 0, cnt = 0, minX = xEnd, maxX = xStart, minY = yEnd, maxY = yStart;
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const p = 4 * (y * w + x);
        const R = rgba[p], G = rgba[p + 1], B = rgba[p + 2];
        const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
        if (R > 75 && G > 35 && B > 18 && (mx - mn) > 12 && R >= G && R > B) {
          sx += x; sy += y; cnt++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const area = Math.max(1, (xEnd - xStart) * (yEnd - yStart));
    const skinDensity = cnt / area;
    if (sideHint === "back" || cnt < Math.max(12, area * 0.045)) {
      return { found: false, x: 0, y: 0, w: 0, h: 0, confidence: 0 };
    }
    const padX = Math.max(2, (maxX - minX) * 0.22);
    const padY = Math.max(2, (maxY - minY) * 0.28);
    const bx0 = clamp((minX - padX) / w, 0.03, 0.92);
    const by0 = clamp((minY - padY * 1.1) / h, 0.12, 0.82);
    const bx1 = clamp((maxX + padX) / w, bx0 + 0.08, 0.97);
    const by1 = clamp((maxY + padY * 1.3) / h, by0 + 0.15, 0.90);
    return {
      found: true,
      x: Number(bx0.toFixed(3)),
      y: Number(by0.toFixed(3)),
      w: Number((bx1 - bx0).toFixed(3)),
      h: Number((by1 - by0).toFixed(3)),
      confidence: Number(clamp(skinDensity * 3.2, 0.25, 0.98).toFixed(2))
    };
  }

  /**
   * Validates 4 normalized [0..1] quad vertices for convexity, minimum area, edge lengths,
   * interior angles (>=28 deg) and aspect sanity so degenerate crops are rejected before warp.
   */
  function validateQuad(quadNorm, imgW, imgH, targetRatio) {
    if (!Array.isArray(quadNorm) || quadNorm.length !== 4) {
      return { ok: false, reason: "invalid_quad_length" };
    }
    const iw = Math.max(1, Number(imgW) || 100);
    const ih = Math.max(1, Number(imgH) || 100);
    for (let i = 0; i < 4; i++) {
      const pt = quadNorm[i];
      if (!pt || pt.length < 2 || !isFinite(pt[0]) || !isFinite(pt[1])) {
        return { ok: false, reason: "non_finite_vertex" };
      }
      if (pt[0] < -0.05 || pt[0] > 1.05 || pt[1] < -0.05 || pt[1] > 1.05) {
        return { ok: false, reason: "vertex_out_of_bounds" };
      }
    }
    const pts = quadNorm.map(([x, y]) => [x * iw, y * ih]);
    // Check convexity via cross products
    let sign = 0;
    const edgeLens = [];
    for (let i = 0; i < 4; i++) {
      const a = pts[i], b = pts[(i + 1) % 4], c = pts[(i + 2) % 4];
      const abx = b[0] - a[0], aby = b[1] - a[1];
      const bcx = c[0] - b[0], bcy = c[1] - b[1];
      const len = Math.hypot(abx, aby);
      edgeLens.push(len);
      if (len < Math.min(iw, ih) * 0.08) return { ok: false, reason: "edge_too_short" };
      const cross = abx * bcy - aby * bcx;
      if (Math.abs(cross) < 1e-4) return { ok: false, reason: "collinear_edges" };
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return { ok: false, reason: "non_convex_quad" };
      // Check interior angle between -ab and bc using dot product
      const lenBc = Math.hypot(bcx, bcy);
      const cosA = clamp((-abx * bcx - aby * bcy) / Math.max(1e-6, len * lenBc), -1, 1);
      const deg = Math.acos(cosA) * 180 / Math.PI;
      if (deg < 28 || deg > 152) return { ok: false, reason: "extreme_corner_angle" };
    }
    const areaPx = polyArea(pts);
    const areaFrac = areaPx / (iw * ih);
    if (areaFrac < 0.075) return { ok: false, reason: "crop_too_small" };
    const topW = (edgeLens[0] + edgeLens[2]) / 2;
    const sideH = (edgeLens[1] + edgeLens[3]) / 2;
    const asp = Math.max(topW, sideH) / Math.max(1, Math.min(topW, sideH));
    if (asp > 4.2) return { ok: false, reason: "extreme_aspect_ratio" };
    if (targetRatio && targetRatio > 0) {
      const quadR = topW / Math.max(1, sideH);
      const relOf = t => Math.max(quadR / t, t / Math.max(0.1, quadR));
      // Card portrait (khada) ya landscape (lamba) dono chalte hain; sirf bahut lambi/patli strip reject.
      const rel = Math.min(relOf(targetRatio), relOf(1 / targetRatio));
      if (rel > 3.2) return { ok: false, reason: "aspect_mismatch" };
    }
    return { ok: true, areaFrac: Number(areaFrac.toFixed(3)), aspect: Number((topW / Math.max(1, sideH)).toFixed(3)) };
  }

  /**
   * Estimates dominant horizontal/vertical tilt angle in [-32..+32] degrees via Sobel edge orientation folding.
   * Positive angleDeg means content is tilted clockwise; straightenDeg = -angleDeg rotates canvas upright.
   */
  function estimateTiltAngle(rgba, w, h) {
    if (!rgba || w < 24 || h < 24 || rgba.length < w * h * 4) {
      return { angleDeg: 0, straightenDeg: 0, confidence: 0, edgeCount: 0 };
    }
    let g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    // Pre-smooth with 5x5 blur so aliased/staircased digital edges resolve true continuous slope
    g = boxBlurGray(g, w, h, 2);
    const bins = new Float32Array(181); // -45.0 to +45.0 in 0.5 deg bins
    const step = (w > 260 || h > 260) ? 2 : 1;
    let edgeCount = 0;
    for (let y = 4; y < h - 4; y += step) {
      const r = y * w;
      for (let x = 4; x < w - 4; x += step) {
        const i = r + x;
        const gx = (g[i + 1 - w] + 2 * g[i + 1] + g[i + 1 + w]) - (g[i - 1 - w] + 2 * g[i - 1] + g[i - 1 + w]);
        const gy = (g[i - 1 + w] + 2 * g[i + w] + g[i + 1 + w]) - (g[i - 1 - w] + 2 * g[i - w] + g[i + 1 - w]);
        const mag = Math.hypot(gx, gy);
        if (mag < 16) continue;
        edgeCount++;
        // Edge tangent perpendicular to gradient
        let a = Math.atan2(gx, -gy) * 180 / Math.PI;
        a = ((a + 45) % 90 + 90) % 90 - 45;
        const bi = clamp(Math.round((a + 45) * 2), 0, 180);
        bins[bi] += mag;
      }
    }
    if (edgeCount < 80) {
      return { angleDeg: 0, straightenDeg: 0, confidence: 0, edgeCount };
    }
    // 5-tap circular-free local smoothing
    const sm = new Float32Array(181);
    const nonZero = [];
    for (let b = 0; b <= 180; b++) {
      const v =
        (b > 1 ? bins[b - 2] * 0.10 : 0) +
        (b > 0 ? bins[b - 1] * 0.22 : 0) +
        bins[b] * 0.36 +
        (b < 180 ? bins[b + 1] * 0.22 : 0) +
        (b < 179 ? bins[b + 2] * 0.10 : 0);
      sm[b] = v;
      if (v > 0) nonZero.push(v);
    }
    nonZero.sort((a, b) => a - b);
    const med = nonZero.length ? nonZero[Math.floor(nonZero.length * 0.5)] : 1;

    // Search peak inside [-30 deg .. +30 deg] -> bins [30..150]
    let bestBin = 90, bestVal = -1;
    for (let b = 30; b <= 150; b++) {
      if (sm[b] > bestVal) { bestVal = sm[b]; bestBin = b; }
    }
    const peakDeg = Number(((bestBin / 2) - 45).toFixed(1));
    const ratio = bestVal / Math.max(1, med);
    const confidence = Number((clamp((ratio - 1.35) / 2.6, 0, 1) * clamp(edgeCount / 160, 0, 1)).toFixed(3));
    const shouldFix = Math.abs(peakDeg) >= 1.5 && Math.abs(peakDeg) <= 28 && confidence >= 0.40;
    return {
      angleDeg: shouldFix ? peakDeg : 0,
      straightenDeg: shouldFix ? Number((-peakDeg).toFixed(1)) : 0,
      rawPeakDeg: peakDeg,
      confidence,
      edgeCount
    };
  }

  return {
    otsuT,
    boxBlurGray,
    morph,
    hullOf,
    polyArea,
    minRect,
    orderQuad,
    validateQuad,
    estimateTiltAngle,
    detectCard,
    paramsFromRect,
    paramsUpright,
    solveHomography,
    warpPerspectivePixels,
    detectFaceRegion,
    analyzeCard
  };
});
