// @ts-check
/**
 * Minecraft-style modular spline Chunk Streaming & LOD builder + 6-plane frustum culler.
 * Splits the closed-loop highway into 12 chunks (~109 m each) with 3 tiers:
 *  - NEAR (active + ahead within ~255 m, 1 behind): full road/seawall/gravel shoulder,
 *    craggy cliffs, W-beam rail, 3D boulders (cliff base + riprap), posts, lamps, chevrons, trees/bushes.
 *  - MID/FAR (visible up to ~740 m): decimated road & hill silhouette + sparse distant pines.
 *  - CULLED (behind camera or outside frustum): 0 draw calls.
 * Also builds global coastal landmarks: Central Headland massif & Arched Coastal Viaduct bridge.
 */

import { ROAD_HALF_WIDTH } from './road.js';

export const CHUNK_COUNT = 12;

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function writeBasisMat(out, offset, x, y, z, rx, ry, rz, ux, uy, uz, fx, fy, fz, sx, sy, sz) {
  out[offset + 0] = rx * sx; out[offset + 1] = ry * sx; out[offset + 2] = rz * sx; out[offset + 3] = 0;
  out[offset + 4] = ux * sy; out[offset + 5] = uy * sy; out[offset + 6] = uz * sy; out[offset + 7] = 0;
  out[offset + 8] = fx * sz; out[offset + 9] = fy * sz; out[offset + 10] = fz * sz; out[offset + 11] = 0;
  out[offset + 12] = x; out[offset + 13] = y; out[offset + 14] = z; out[offset + 15] = 1;
}

function computeNormals(verts, indices) {
  const vCount = verts.length / 8;
  for (let i = 0; i < vCount; i++) {
    verts[i * 8 + 3] = 0; verts[i * 8 + 4] = 0; verts[i * 8 + 5] = 0;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 8, ib = indices[i + 1] * 8, ic = indices[i + 2] * 8;
    const abx = verts[ib] - verts[ia], aby = verts[ib + 1] - verts[ia + 1], abz = verts[ib + 2] - verts[ia + 2];
    const acx = verts[ic] - verts[ia], acy = verts[ic + 1] - verts[ia + 1], acz = verts[ic + 2] - verts[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    verts[ia + 3] += nx; verts[ia + 4] += ny; verts[ia + 5] += nz;
    verts[ib + 3] += nx; verts[ib + 4] += ny; verts[ib + 5] += nz;
    verts[ic + 3] += nx; verts[ic + 4] += ny; verts[ic + 5] += nz;
  }
  for (let i = 0; i < vCount; i++) {
    const b = i * 8;
    const len = Math.hypot(verts[b + 3], verts[b + 4], verts[b + 5]) || 1;
    verts[b + 3] /= len; verts[b + 4] /= len; verts[b + 5] /= len;
  }
}

/** Build a sculpted angular-but-grounded coastal boulder mesh (subdivided octahedron-like strata rock). */
export function buildBoulderGeometry() {
  const t = (1 + Math.sqrt(5)) * 0.5;
  const baseV = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  // 1x midpoint subdivision for realistic natural coastal boulder silhouettes (80 tris)
  const verts = baseV.map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  });
  const midCache = new Map();
  const mid = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (midCache.has(key)) return midCache.get(key);
    const pa = verts[a], pb = verts[b];
    const mx = (pa[0] + pb[0]) * 0.5, my = (pa[1] + pb[1]) * 0.5, mz = (pa[2] + pb[2]) * 0.5;
    const l = Math.hypot(mx, my, mz) || 1;
    const idx = verts.length;
    verts.push([mx / l, my / l, mz / l]);
    midCache.set(key, idx);
    return idx;
  };
  const subFaces = [];
  for (const [a, b, c] of faces) {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    subFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
  }
  const sculpted = verts.map(([x, y, z]) => {
    const crag = 0.80 + 0.22 * noise2(x * 2.4 + 3.1, z * 2.4 + y * 1.9);
    const flatBase = y < -0.35 ? -0.35 + (y + 0.35) * 0.25 : y;
    return [x * crag * 1.05, flatBase * crag * 0.72, z * crag * 1.15];
  });
  const v = [], idx = [];
  for (const [ia, ib, ic] of subFaces) {
    const a = sculpted[ia], b = sculpted[ib], c = sculpted[ic];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const base = v.length / 8;
    v.push(
      a[0], a[1], a[2], nx, ny, nz, 0, 0,
      b[0], b[1], b[2], nx, ny, nz, 1, 0,
      c[0], c[1], c[2], nx, ny, nz, 0.5, 1,
    );
    idx.push(base, base + 1, base + 2);
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}

function appendBox(v, idx, cx, cy, cz, sx, sy, sz) {
  const faces = [
    { n: [0, 0, 1], u: [1, 0, 0], w: [0, 1, 0] },
    { n: [0, 0, -1], u: [-1, 0, 0], w: [0, 1, 0] },
    { n: [1, 0, 0], u: [0, 0, -1], w: [0, 1, 0] },
    { n: [-1, 0, 0], u: [0, 0, 1], w: [0, 1, 0] },
    { n: [0, 1, 0], u: [1, 0, 0], w: [0, 0, -1] },
    { n: [0, -1, 0], u: [1, 0, 0], w: [0, 0, 1] },
  ];
  const corners = [
    [-0.5, -0.5, 0, 0], [0.5, -0.5, 1, 0], [0.5, 0.5, 1, 1], [-0.5, 0.5, 0, 1],
  ];
  for (const f of faces) {
    const base = v.length / 8;
    for (const [cu, cw, u, uv] of corners) {
      v.push(
        cx + (f.n[0] * 0.5 + f.u[0] * cu + f.w[0] * cw) * sx,
        cy + (f.n[1] * 0.5 + f.u[1] * cu + f.w[1] * cw) * sy,
        cz + (f.n[2] * 0.5 + f.u[2] * cu + f.w[2] * cw) * sz,
        f.n[0], f.n[1], f.n[2], u, uv
      );
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** Build terrain slice for one chunk (right cliffs tucked seamlessly onto gravel shoulder + left riprap boulders). */
function buildChunkTerrainSlice(road, startIdx, endIdx, step, collectExtras, rand) {
  const n = road.sampleCount;
  const sampleIndices = [];
  for (let i = startIdx; i < endIdx; i += step) sampleIndices.push(i);
  sampleIndices.push(endIdx);
  const rings = sampleIndices.length;

  // Starts at lat = 8.45, rise = 0.04 (overlapping solidly atop gravel shoulder 8.65..11.2 -> ZERO void!)
  const hillOffsets = step <= 2
    ? [
      { lat: 8.45, rise: -0.02 },
      { lat: 10.6, rise: 2.35 },
      { lat: 13.8, rise: 5.75 },
      { lat: 17.8, rise: 8.85 },
      { lat: 24.0, rise: 12.6 },
      { lat: 34.0, rise: 16.5 },
      { lat: 50.0, rise: 19.6 },
      { lat: 70.0, rise: 14.5 },
    ]
    : [
      { lat: 8.45, rise: -0.02 },
      { lat: 14.5, rise: 6.2 },
      { lat: 26.0, rise: 13.5 },
      { lat: 48.0, rise: 19.2 },
      { lat: 70.0, rise: 14.0 },
    ];
  const hCols = hillOffsets.length;
  const hillV = new Float32Array(rings * hCols * 8);
  const hillI = new Uint32Array((rings - 1) * (hCols - 1) * 6);

  /** @type {number[]} */
  const foliage = [];
  /** @type {number[]} */
  const boulders = [];

  let hp = 0;
  for (let r = 0; r < rings; r++) {
    const rawI = sampleIndices[r];
    const idx = rawI % n;
    const sVal = rawI >= n ? road.totalLength : road.s[idx];
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];

    for (let c = 0; c < hCols; c++) {
      const ho = hillOffsets[c];
      const wx = px + rx * ho.lat;
      const wz = pz + rz * ho.lat;
      const n1 = noise2(wx * 0.08, wz * 0.08);
      const n2 = noise2(wx * 0.24, wz * 0.24);
      const n3 = noise2(wx * 0.50, wz * 0.50);
      // Keep column 0 firmly stitched at road height; sculpt crags on columns 1..mid
      const crag = c === 0 ? 0
        : c <= 4 && step <= 2 ? (n1 - 0.45) * 4.2 + (n2 - 0.5) * 2.4 + (n3 - 0.5) * 1.0
        : (n1 - 0.45) * 5.2;
      const wy = py + ho.rise + crag;

      hillV[hp++] = wx; hillV[hp++] = wy; hillV[hp++] = wz;
      hillV[hp++] = 0; hillV[hp++] = 1; hillV[hp++] = 0;
      hillV[hp++] = c / (hCols - 1);
      hillV[hp++] = sVal;

      if (collectExtras && r < rings - 1) {
        // 3D boulders nestled cleanly behind guardrail at cliff foot (never overlapping rail at 8.05 m!)
        if (c === 1 && r % 3 === 0 && rand() < 0.72) {
          const bs = 0.90 + rand() * 1.05;
          boulders.push(
            wx + rx * (0.9 + rand() * 1.5) + (rand() - 0.5) * 1.4,
            py + 0.25 + rand() * 0.55 + bs * 0.18,
            wz + rz * (0.9 + rand() * 1.5) + (rand() - 0.5) * 1.4,
            bs * 1.25, bs * (0.62 + rand() * 0.30), bs * (0.95 + rand() * 0.45),
            rand() * 6.28
          );
        }
        // Mediterranean umbrella stone pines (0), Italian cypresses (1), & scrub bushes (2)
        if (c >= 2 && c <= 6 && rand() < (c === 2 ? 0.24 : c === 3 ? 0.34 : 0.28)) {
          const rType = rand();
          const fType = c >= 4
            ? (rType < 0.44 ? 0 : rType < 0.72 ? 1 : 2)
            : (rType < 0.16 ? 0 : rType < 0.32 ? 1 : 2);
          const hScale = fType === 0 ? 6.2 + rand() * 4.8
            : fType === 1 ? 6.8 + rand() * 5.2
            : 1.8 + rand() * 1.9;
          const widthMul = fType === 0 ? 0.90 + rand() * 0.22
            : fType === 1 ? 0.56 + rand() * 0.12
            : 1.05 + rand() * 0.30;
          foliage.push(
            wx + (rand() - 0.5) * 2.2,
            wy - (fType === 2 ? 0.52 : 0.80),
            wz + (rand() - 0.5) * 2.2,
            hScale, fType, rand(), widthMul, rand() * Math.PI * 2
          );
        }
      } else if (!collectExtras && r < rings - 1 && c === 3 && rand() < 0.48) {
        // Distant MID-LOD pine & cypress silhouettes
        const fType = rand() < 0.60 ? 0 : 1;
        foliage.push(wx, wy - 0.85, wz, fType === 0 ? 7.2 + rand() * 4.0 : 8.0 + rand() * 4.5, fType, rand(), fType === 0 ? 0.95 : 0.58, rand() * 6.28);
      }
    }
  }
  let hi = 0;
  for (let r = 0; r < rings - 1; r++) {
    const r0 = r * hCols, r1 = (r + 1) * hCols;
    for (let c = 0; c < hCols - 1; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      hillI[hi++] = a; hillI[hi++] = b; hillI[hi++] = e;
      hillI[hi++] = a; hillI[hi++] = e; hillI[hi++] = d;
    }
  }
  computeNormals(hillV, hillI);

  // Left shoreline riprap rock shelf hugging seawall base into ocean
  const ripCols = 3;
  const ripV = new Float32Array(rings * ripCols * 8);
  const ripI = new Uint32Array((rings - 1) * (ripCols - 1) * 6);
  let rp = 0;
  for (let r = 0; r < rings; r++) {
    const rawI = sampleIndices[r];
    const idx = rawI % n;
    const sVal = rawI >= n ? road.totalLength : road.s[idx];
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];
    for (let c = 0; c < ripCols; c++) {
      const lat = -(8.4 + c * 3.8);
      const wx = px + rx * lat, wz = pz + rz * lat;
      const bump = (noise2(wx * 0.25, wz * 0.25) - 0.35) * 1.9;
      const wy = c === 0 ? Math.min(py * 0.25, 1.45) + bump * 0.3 : c === 1 ? 0.65 + bump : -1.2;
      ripV[rp++] = wx; ripV[rp++] = wy; ripV[rp++] = wz;
      ripV[rp++] = 0; ripV[rp++] = 1; ripV[rp++] = 0;
      ripV[rp++] = -1.0;
      ripV[rp++] = sVal;

      if (collectExtras && c === 1 && r < rings - 1 && r % 4 === 0 && rand() < 0.78) {
        const bs = 1.15 + rand() * 1.25;
        boulders.push(wx - rx * (0.4 + rand() * 1.2), 0.15 + rand() * 0.35, wz - rz * (0.4 + rand() * 1.2), bs * 1.35, bs * 0.58, bs * 1.05, rand() * 6.28);
      }
    }
  }
  let ri = 0;
  for (let r = 0; r < rings - 1; r++) {
    const r0 = r * ripCols, r1 = (r + 1) * ripCols;
    for (let c = 0; c < ripCols - 1; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      ripI[ri++] = a; ripI[ri++] = e; ripI[ri++] = b;
      ripI[ri++] = a; ripI[ri++] = d; ripI[ri++] = e;
    }
  }
  computeNormals(ripV, ripI);

  // Merge right cliff + left riprap into 1 draw per chunk
  const terrainV = new Float32Array(hillV.length + ripV.length);
  terrainV.set(hillV, 0);
  terrainV.set(ripV, hillV.length);
  const off = hillV.length / 8;
  const terrainI = new Uint32Array(hillI.length + ripI.length);
  terrainI.set(hillI, 0);
  for (let k = 0; k < ripI.length; k++) terrainI[hillI.length + k] = ripI[k] + off;

  // Build boulder mat4 array
  const boulderMats = new Float32Array((boulders.length / 7) * 16);
  for (let k = 0; k < boulders.length / 7; k++) {
    const b = k * 7;
    const ca = Math.cos(boulders[b + 6]), sa = Math.sin(boulders[b + 6]);
    writeBasisMat(
      boulderMats, k * 16,
      boulders[b], boulders[b + 1], boulders[b + 2],
      ca, 0, -sa, 0, 1, 0, sa, 0, ca,
      boulders[b + 3], boulders[b + 4], boulders[b + 5]
    );
  }

  return {
    vertices: terrainV,
    indices: terrainI,
    foliageData: new Float32Array(foliage),
    foliageCount: foliage.length / 8,
    boulderMats,
    boulderCount: boulders.length / 7,
  };
}

/** Build right W-beam guardrail slice for a chunk. */
function buildRailSlice(road, startIdx, endIdx) {
  const n = road.sampleCount;
  const railLat = ROAD_HALF_WIDTH + 1.05; // 8.05 m right on gravel shoulder curb
  const rings = (endIdx - startIdx) + 1;
  const railV = new Float32Array(rings * 4 * 8);
  const railI = new Uint32Array((rings - 1) * 3 * 6);
  const prof = [
    { lat: railLat, dy: 0.42, nDir: -1, u: 0 },
    { lat: railLat, dy: 0.80, nDir: -1, u: 1 },
    { lat: railLat + 0.14, dy: 0.80, nDir: 0, u: 0.5 },
    { lat: railLat + 0.14, dy: 0.42, nDir: 1, u: 0 },
  ];
  let p = 0;
  for (let r = 0; r < rings; r++) {
    const idx = (startIdx + r) % n;
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];
    for (let c = 0; c < 4; c++) {
      const pr = prof[c];
      railV[p++] = px + rx * pr.lat;
      railV[p++] = py + pr.dy;
      railV[p++] = pz + rz * pr.lat;
      if (pr.nDir === 0) { railV[p++] = 0; railV[p++] = 1; railV[p++] = 0; }
      else { railV[p++] = rx * pr.nDir; railV[p++] = 0.1; railV[p++] = rz * pr.nDir; }
      railV[p++] = pr.u;
      railV[p++] = road.s[idx];
    }
  }
  let ri = 0;
  for (let r = 0; r < rings - 1; r++) {
    const r0 = r * 4, r1 = (r + 1) * 4;
    for (let c = 0; c < 3; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      railI[ri++] = a; railI[ri++] = b; railI[ri++] = e;
      railI[ri++] = a; railI[ri++] = e; railI[ri++] = d;
    }
  }
  return { vertices: railV, indices: railI };
}

/** Build global landmarks: Central headland massif + Western bay headland + Distant coastal viaduct/overpass bridge. */
function buildGlobalLandmarks() {
  const buildHill = (mCx, mCz, rx, rz, hPeak, mRings, mSegs) => {
    const mVerts = new Float32Array((mRings + 1) * (mSegs + 1) * 8);
    const mIdx = new Uint32Array(mRings * mSegs * 6);
    let mp = 0;
    for (let r = 0; r <= mRings; r++) {
      const t = r / mRings;
      for (let s = 0; s <= mSegs; s++) {
        const ang = (s / mSegs) * Math.PI * 2;
        const wx = mCx + Math.cos(ang) * (14 + t * rx);
        const wz = mCz + Math.sin(ang) * (14 + t * rz);
        const nVal = noise2(wx * 0.022, wz * 0.022) * 14 + noise2(wx * 0.065, wz * 0.065) * 5;
        const wy = Math.pow(1 - t, 1.15) * hPeak + nVal * (1 - t * 0.65) + 1.0 - t * 4.0;
        mVerts[mp++] = wx; mVerts[mp++] = wy; mVerts[mp++] = wz;
        mVerts[mp++] = 0; mVerts[mp++] = 1; mVerts[mp++] = 0;
        mVerts[mp++] = -1; mVerts[mp++] = 0;
      }
    }
    let mi = 0;
    for (let r = 0; r < mRings; r++) {
      for (let s = 0; s < mSegs; s++) {
        const a = r * (mSegs + 1) + s, b = a + 1, d = a + (mSegs + 1), e = d + 1;
        mIdx[mi++] = a; mIdx[mi++] = e; mIdx[mi++] = d;
        mIdx[mi++] = a; mIdx[mi++] = b; mIdx[mi++] = e;
      }
    }
    computeNormals(mVerts, mIdx);
    return { v: mVerts, i: mIdx };
  };

  // Merge central mountain massif (safely >= 40 m inside loop!) + distant western bay headland (grounds left end of viaduct!)
  const mainHill = buildHill(138, -32, 78, 108, 42, 10, 28);
  const westCape = buildHill(-250, -340, 118, 128, 36, 8, 22);
  const mVerts = new Float32Array(mainHill.v.length + westCape.v.length);
  mVerts.set(mainHill.v, 0);
  mVerts.set(westCape.v, mainHill.v.length);
  const vOff = mainHill.v.length / 8;
  const mIdx = new Uint32Array(mainHill.i.length + westCape.i.length);
  mIdx.set(mainHill.i, 0);
  for (let k = 0; k < westCape.i.length; k++) mIdx[mainHill.i.length + k] = westCape.i[k] + vOff;

  // 2. Distant Arched Coastal Viaduct / Overpass Bridge sweeping between western cape and coastal hills
  const v = [], idx = [];
  const spans = 12;
  const spanLen = 29;
  const deckY = 19.0;
  const bridgeX0 = -215;
  const bridgeZ0 = -315;
  for (let i = 0; i < spans; i++) {
    const cx = bridgeX0 + i * spanLen + spanLen * 0.5;
    const cz = bridgeZ0 + Math.sin(i * 0.28) * 18;
    // Main concrete bridge deck
    appendBox(v, idx, cx, deckY, cz, spanLen + 1.0, 2.2, 8.5);
    // Side parapet walls
    appendBox(v, idx, cx, deckY + 1.45, cz + 3.9, spanLen + 1.0, 0.95, 0.7);
    appendBox(v, idx, cx, deckY + 1.45, cz - 3.9, spanLen + 1.0, 0.95, 0.7);
    // Subtle tapered deck girder haunches
    appendBox(v, idx, bridgeX0 + i * spanLen + 5.2, deckY - 1.5, cz, 7.2, 1.3, 6.2);
    appendBox(v, idx, bridgeX0 + (i + 1) * spanLen - 5.2, deckY - 1.5, cz, 7.2, 1.3, 6.2);
    // Tall viaduct concrete piers plunging cleanly into ocean/land
    const pierX = bridgeX0 + i * spanLen;
    const pierZ = bridgeZ0 + Math.sin((i - 0.5) * 0.28) * 18;
    appendBox(v, idx, pierX, (deckY - 1.5) * 0.5 - 2.0, pierZ, 3.0, deckY + 3.5, 6.0);
    appendBox(v, idx, pierX, deckY - 1.6, pierZ, 6.4, 1.4, 7.6);
  }
  appendBox(v, idx, bridgeX0 + spans * spanLen, (deckY - 1.5) * 0.5 - 2.0, bridgeZ0 + Math.sin(spans * 0.28) * 18, 3.2, deckY + 3.5, 6.2);

  return {
    headland: { vertices: mVerts, indices: mIdx },
    viaduct: { vertices: new Float32Array(v), indices: new Uint32Array(idx) },
  };
}

function concatMatrices(list) {
  let total = 0;
  for (const a of list) total += a.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const a of list) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

/** Build modular world chunks + shoreline foam + global landmarks + batched instanced prop buffers. */
export function buildChunkedWorld(road) {
  const n = road.sampleCount;
  const rand = makeRng(20261226);
  const perChunk = Math.floor(n / CHUNK_COUNT);
  const railLat = ROAD_HALF_WIDTH + 1.05;

  // Global shoreline foam ribbon (single draw call)
  const foamCols = 4;
  const foamVerts = new Float32Array((n + 1) * foamCols * 5);
  const foamIdx = new Uint32Array(n * (foamCols - 1) * 6);
  const foamDists = [8.5, 16.5, 32.0, 56.0];
  let fp = 0;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const sVal = i === n ? road.totalLength : road.s[idx];
    for (let c = 0; c < foamCols; c++) {
      const lat = -foamDists[c];
      foamVerts[fp++] = road.px[idx] + road.rx[idx] * lat;
      foamVerts[fp++] = 0.08 - c * 0.014;
      foamVerts[fp++] = road.pz[idx] + road.rz[idx] * lat;
      foamVerts[fp++] = c / (foamCols - 1);
      foamVerts[fp++] = sVal;
    }
  }
  let fi = 0;
  for (let i = 0; i < n; i++) {
    const r0 = i * foamCols, r1 = (i + 1) * foamCols;
    for (let c = 0; c < foamCols - 1; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      foamIdx[fi++] = a; foamIdx[fi++] = e; foamIdx[fi++] = b;
      foamIdx[fi++] = a; foamIdx[fi++] = d; foamIdx[fi++] = e;
    }
  }

  /** @type {Array<any>} */
  const chunks = [];
  const allPosts = [], allLamps = [], allChevs = [], allBoulders = [];

  for (let ci = 0; ci < CHUNK_COUNT; ci++) {
    const startIdx = ci * perChunk;
    const endIdx = ci === CHUNK_COUNT - 1 ? n : (ci + 1) * perChunk;

    // Bounding sphere centered near roadway and generously padded so curves never pop out
    let cx = 0, cy = 0, cz = 0;
    const span = endIdx - startIdx;
    for (let i = startIdx; i < endIdx; i++) {
      const idx = i % n;
      cx += road.px[idx] + road.rx[idx] * 8;
      cy += road.py[idx] + 4;
      cz += road.pz[idx] + road.rz[idx] * 8;
    }
    cx /= span; cy /= span; cz /= span;
    let maxR = 65;
    for (let i = startIdx; i < endIdx; i += 2) {
      const idx = i % n;
      const d = Math.hypot(road.px[idx] - cx, road.py[idx] - cy, road.pz[idx] - cz) + 85;
      if (d > maxR) maxR = d;
    }

    const roadHi = road.buildSliceMesh(startIdx, endIdx, 1);
    const roadLo = road.buildSliceMesh(startIdx, endIdx, 4);
    const terrainHi = buildChunkTerrainSlice(road, startIdx, endIdx, 2, true, rand);
    const terrainLo = buildChunkTerrainSlice(road, startIdx, endIdx, 4, false, rand);

    // Per-chunk roadside props (collected into global single-draw instanced arrays too!)
    const posts = [];
    const lamps = [];
    const chevrons = [];
    for (let i = startIdx; i < endIdx; i++) {
      if (i % 2 === 0) posts.push(i);
      if (i % 22 === 4) lamps.push(i);
      if (i % 7 === 0 && Math.abs(road.getCurvatureAt(i % n)) > 0.0045) chevrons.push(i);
    }

    const postMats = new Float32Array(posts.length * 16);
    for (let k = 0; k < posts.length; k++) {
      const idx = posts[k] % n;
      writeBasisMat(postMats, k * 16,
        road.px[idx] + road.rx[idx] * (railLat + 0.12), road.py[idx] + 0.36, road.pz[idx] + road.rz[idx] * (railLat + 0.12),
        road.rx[idx], 0, road.rz[idx], 0, 1, 0, -road.tx[idx], -road.ty[idx], -road.tz[idx], 0.11, 0.88, 0.11);
    }

    const lampMats = new Float32Array(lamps.length * 16);
    for (let k = 0; k < lamps.length; k++) {
      const idx = lamps[k] % n;
      writeBasisMat(lampMats, k * 16,
        road.px[idx] - road.rx[idx] * (ROAD_HALF_WIDTH + 1.15), road.py[idx] + 1.05, road.pz[idx] - road.rz[idx] * (ROAD_HALF_WIDTH + 1.15),
        road.rx[idx], 0, road.rz[idx], 0, 1, 0, -road.tx[idx], 0, -road.tz[idx], 1, 1, 1);
    }

    const chevronMats = new Float32Array(chevrons.length * 16);
    for (let k = 0; k < chevrons.length; k++) {
      const idx = chevrons[k] % n;
      writeBasisMat(chevronMats, k * 16,
        road.px[idx] + road.rx[idx] * (railLat + 0.55), road.py[idx] + 1.48, road.pz[idx] + road.rz[idx] * (railLat + 0.55),
        road.rx[idx], 0, road.rz[idx], 0, 1, 0, -road.tx[idx], 0, -road.tz[idx], 1, 1, 1);
    }

    allPosts.push(postMats);
    allLamps.push(lampMats);
    allChevs.push(chevronMats);
    allBoulders.push(terrainHi.boulderMats);

    chunks.push({
      id: ci,
      startIdx,
      endIdx,
      cx, cy, cz,
      radius: maxR,
      roadHi,
      roadLo,
      terrainHi,
      terrainLo,
      postCount: posts.length,
      lampCount: lamps.length,
      chevronCount: chevrons.length,
      boulderCount: terrainHi.boulderCount,
      foliageHi: terrainHi.foliageData, foliageHiCount: terrainHi.foliageCount,
      foliageLo: terrainLo.foliageData, foliageLoCount: terrainLo.foliageCount,
    });
  }

  const postMats = concatMatrices(allPosts);
  const lampMats = concatMatrices(allLamps);
  const chevronMats = concatMatrices(allChevs);
  const boulderMats = concatMatrices(allBoulders);

  return {
    chunks,
    perChunk,
    sampleCount: n,
    globalRail: buildRailSlice(road, 0, n),
    globalProps: {
      postMats, postCount: postMats.length / 16,
      lampMats, lampCount: lampMats.length / 16,
      chevronMats, chevronCount: chevronMats.length / 16,
      boulderMats, boulderCount: boulderMats.length / 16,
    },
    foam: { vertices: foamVerts, indices: foamIdx },
    landmarks: buildGlobalLandmarks(),
  };
}

/**
 * Extract 6 normalized frustum planes (Gribb-Hartmann) from column-major viewProj into Float32Array(24).
 * Zero allocations per frame!
 * @param {Float32Array} vp
 * @param {Float32Array} out24
 */
export function extractFrustumPlanes(vp, out24) {
  const m00 = vp[0], m01 = vp[4], m02 = vp[8], m03 = vp[12];
  const m10 = vp[1], m11 = vp[5], m12 = vp[9], m13 = vp[13];
  const m20 = vp[2], m21 = vp[6], m22 = vp[10], m23 = vp[14];
  const m30 = vp[3], m31 = vp[7], m32 = vp[11], m33 = vp[15];

  const write = (idx, a, b, c, d) => {
    const inv = 1 / (Math.hypot(a, b, c) || 1);
    out24[idx] = a * inv; out24[idx + 1] = b * inv; out24[idx + 2] = c * inv; out24[idx + 3] = d * inv;
  };
  write(0,  m30 + m00, m31 + m01, m32 + m02, m33 + m03); // Left
  write(4,  m30 - m00, m31 - m01, m32 - m02, m33 - m03); // Right
  write(8,  m30 + m10, m31 + m11, m32 + m12, m33 + m13); // Bottom
  write(12, m30 - m10, m31 - m11, m32 - m12, m33 - m13); // Top
  write(16, m30 + m20, m31 + m21, m32 + m22, m33 + m23); // Near
  write(20, m30 - m20, m31 - m21, m32 - m22, m33 - m23); // Far
}

/** @param {Float32Array} planes24 @param {number} x @param {number} y @param {number} z @param {number} r */
export function sphereInFrustum(planes24, x, y, z, r) {
  for (let i = 0; i < 24; i += 4) {
    if (planes24[i] * x + planes24[i + 1] * y + planes24[i + 2] * z + planes24[i + 3] < -r) {
      return false;
    }
  }
  return true;
}
